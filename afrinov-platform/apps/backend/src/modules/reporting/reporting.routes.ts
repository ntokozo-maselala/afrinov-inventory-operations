import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ReportingService, type OnOrderLine, type StockStatusRow } from './reporting.service.js';
import { ReportService } from './report.service.js';
import { parseReportQuery } from './report-query.schema.js';
import { buildInventoryPdf, buildInventoryXlsx } from './report-export.js';
import { buildReorderXlsx, reorderFilename } from './reorder-export.js';
import { ConsumptionService, NO_PROJECT, NO_RECIPIENT, type ConsumptionQuery } from './consumption.service.js';
import { buildConsumptionXlsx, categoryLabel, consumptionFilename } from './consumption-export.js';
import { MonthEndService, type StockReportQuery } from './month-end.service.js';
import { MonthCloseService } from './month-close.service.js';
import { z } from 'zod';
import { buildMonthEndXlsx, monthEndFilename } from './month-end-export.js';
import { ProcurementSavingsService } from './procurement-savings.service.js';
import { buildSavingsXlsx, savingsFilename } from './procurement-savings-export.js';
import { buildSavingsPdf } from './procurement-savings-pdf.js';
import { getStatusBands } from '../../shared/inventory/stock-status.js';
import { SettingsService } from '../settings/settings.service.js';
import { requirePermission, userHasPermission } from '../../shared/authorization.js';
import { PermissionCode } from '../../shared/permissions.js';
import { Errors } from '../../shared/errors.js';

function exportFilename(rangeLabel: string, generatedAt: string, extension: 'xlsx' | 'pdf'): string {
  const range = rangeLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'all-time';
  const date = new Date(generatedAt).toISOString().slice(0, 10);
  return `afrinov-inventory-report-${range}-${date}.${extension}`;
}

/**
 * Stock status as this user may see it: the Stores orders' ids and numbers only
 * for someone who can open Stores orders, as the order routes decide it (order
 * or approve Stores orders; they answer others 404);
 * what is on order and when it is due stays, as it sets the re-order quantity
 * (Qodo, PR #134).
 */
async function forViewer(req: FastifyRequest, rows: StockStatusRow[]): Promise<StockStatusRow[]> {
  if (await userHasPermission(req, PermissionCode.OrderStoresStock) || await userHasPermission(req, PermissionCode.ApproveStoresOrder)) return rows;
  const hide = (o: OnOrderLine): OnOrderLine => ({ ...o, purchaseOrderId: null, number: null });
  return rows.map((r) => ({ ...r, orders: r.orders.map(hide), awaitingOrders: r.awaitingOrders.map(hide) }));
}

/** `procurementEnabled`: what is on approved Stores orders is counted only then (Qodo, PR #134). */
/** A month to close, and why one is opened again (system audit G1). */
export const monthCloseSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
export const monthReopenSchema = z.object({ reason: z.string().trim().min(1).max(500) });

export async function reportingRoutes(app: FastifyInstance, opts: { procurementEnabled?: boolean } = {}): Promise<void> {
  const orders = !!opts.procurementEnabled;
  // ── Existing per-resource reads (kept for the dashboard / low-stock page)
  app.get('/reports/current-stock', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const q = req.query as Record<string, string | undefined>;
    return ReportingService.currentStock({
      category: q['category'],
      locationId: q['locationId'],
      materialId: q['materialId'],
    });
  });

  app.get('/reports/movement-history', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const q = req.query as Record<string, string | undefined>;
    return ReportingService.movementHistory({
      materialId: q['materialId'],
      type: q['type'],
      from: q['from'],
      to: q['to'],
      projectNumber: q['projectNumber'],
      limit: q['limit'] ? Number(q['limit']) : undefined,
    });
  });

  app.get('/reports/stock-status', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const q = req.query as Record<string, string | undefined>;
    const status = (q['status'] ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    const allowed = ['URGENT', 'WARNING', 'OK', 'NOT_SET'];
    if (status.some((x) => !allowed.includes(x))) throw Errors.validation(`status must be one or more of ${allowed.join(', ')}`);
    const section = q['section'] || undefined;
    if (section && !['STORES', 'PROJECTS', 'ALL'].includes(section)) throw Errors.validation('section must be STORES, PROJECTS or ALL');
    return forViewer(req, await ReportingService.stockStatus({
      status: status as Array<'URGENT' | 'WARNING' | 'OK' | 'NOT_SET'>,
      category: q['category'],
      section: section as 'STORES' | 'PROJECTS' | 'ALL' | undefined,
      includeInactive: q['includeInactive'] === 'true',
      orders,
    }));
  });

  // The stock report: the workbook's Summary and Stock Report sheets, as at the end of
  // ?from..?to (YYYY-MM-DD), or of ?month=YYYY-MM; this month when neither is given.
  /** Pass the period through; validation is deferred to the service. */
  const stockReportQuery = (q: Record<string, string | undefined>): StockReportQuery => ({
    month: q['month'] || undefined, from: q['from'] || undefined, to: q['to'] || undefined,
  });
  app.get('/reports/month-end', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    return MonthEndService.report(stockReportQuery(req.query as Record<string, string | undefined>));
  });
  // Closing a month keeps its figures (system audit G1): an Admin closes one that is over.
  app.get('/month-closes', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    return MonthCloseService.list();
  });
  app.post('/month-closes', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ManageSettings);
    const parsed = monthCloseSchema.safeParse(req.body);
    if (!parsed.success) throw Errors.validation('Name the month to close, as YYYY-MM', parsed.error.flatten());
    const actor = (req as unknown as { user: { id: string } }).user.id;
    return reply.code(201).send(await MonthCloseService.close(parsed.data.month, actor, (month) => MonthEndService.report({ month })));
  });
  app.post('/month-closes/:month/reopen', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ManageSettings);
    const parsed = monthReopenSchema.safeParse(req.body);
    if (!parsed.success) throw Errors.validation('Say why the month is opened again', parsed.error.flatten());
    const actor = (req as unknown as { user: { id: string } }).user.id;
    return MonthCloseService.reopen((req.params as { month: string }).month, parsed.data.reason, actor);
  });
  app.get('/reports/month-end/export', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const report = await MonthEndService.report(stockReportQuery(req.query as Record<string, string | undefined>));
    const buf = await buildMonthEndXlsx(report);
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${monthEndFilename(report)}"`)
      .header('Content-Length', String(buf.length))
      .header('Cache-Control', 'no-store')
      .send(buf);
  });

  // The value of the stock on hand now, per category, and items by status.
  app.get('/reports/stock-value', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    return ReportingService.stockValue();
  });

  // Stock used in a date range, by item, project and category, at unit price.
  const consumptionQuery = (q: Record<string, string | undefined>): ConsumptionQuery => ({
    from: q['from'] ?? '', to: q['to'] ?? '', projectNumber: q['projectNumber'] || undefined, category: q['category'] || undefined,
    recipientId: q['recipientId'] || undefined,
  });
  app.get('/reports/consumption', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    return ConsumptionService.report(consumptionQuery(req.query as Record<string, string | undefined>));
  });
  app.get('/reports/consumption/export', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const q = consumptionQuery(req.query as Record<string, string | undefined>);
    const [report, currency] = await Promise.all([
      ConsumptionService.report(q),
      SettingsService.getValue<string>('general.defaultCurrency'),
    ]);
    // The report has refused an unknown recipient, so a real one has a name, even with nothing issued.
    const recipient = q.recipientId && q.recipientId !== NO_RECIPIENT ? await ConsumptionService.recipientName(q.recipientId) : null;
    const scope = [
      q.projectNumber === NO_PROJECT ? 'Issues with no project' : q.projectNumber ? `Project ${q.projectNumber}` : 'All projects',
      q.category ? `category ${categoryLabel(q.category)}` : null,
      q.recipientId === NO_RECIPIENT ? 'issues with no recipient recorded' : recipient ? `issued to ${recipient}` : null,
    ].filter(Boolean).join(', ');
    const buf = await buildConsumptionXlsx(report, { currency, scope });
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${consumptionFilename(report, q.projectNumber === NO_PROJECT ? 'no-project' : q.projectNumber, { recipient: q.recipientId === NO_RECIPIENT ? 'no-recipient' : recipient ?? undefined, category: q.category })}"`)
      .header('Content-Length', String(buf.length))
      .header('Cache-Control', 'no-store')
      .send(buf);
  });

  // What suppliers quoted the buyers beside what was ordered, so for those who
  // see purchase orders and the RFQs the rows link to, and only with procurement
  // on. Not Sales: they see no supplier's price (F16-2).
  if (orders) {
    const savingsQuery = (req: FastifyRequest) => {
      const q = req.query as Record<string, string | undefined>;
      return { from: q['from'], to: q['to'], projectNumber: q['projectNumber'] || undefined };
    };
    app.get('/reports/procurement-savings', { preHandler: [app.authenticate] }, async (req) => {
      await requirePermission(req, PermissionCode.ViewPurchaseOrder);
      return ProcurementSavingsService.report(savingsQuery(req));
    });
    app.get('/reports/procurement-savings/export', { preHandler: [app.authenticate] }, async (req, reply) => {
      await requirePermission(req, PermissionCode.ViewPurchaseOrder);
      const format = ((req.query as Record<string, string | undefined>)['format'] ?? 'xlsx').toLowerCase();
      if (format !== 'xlsx' && format !== 'pdf') throw Errors.validation('Unsupported export format', { format });
      const q = savingsQuery(req);
      const report = await ProcurementSavingsService.report(q);
      const meta = { scope: q.projectNumber ? `Project ${q.projectNumber}` : 'All projects' };
      const buf = format === 'pdf' ? await buildSavingsPdf(report, meta) : await buildSavingsXlsx(report, meta);
      return reply
        .header('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('Content-Disposition', `attachment; filename="${savingsFilename(report, q.projectNumber, format)}"`)
        .header('Content-Length', String(buf.length))
        .header('Cache-Control', 'no-store')
        .send(buf);
    });
  }

  // The items to re-order (URGENT and WARNING) as an Excel file for the buyer.
  app.get('/reports/reorder-list/export', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const category = (req.query as Record<string, string | undefined>)['category'] || undefined;
    const [graded, bands, currency] = await Promise.all([
      ReportingService.stockStatus({ status: ['URGENT', 'WARNING'], category, orders }),
      getStatusBands(),
      SettingsService.getValue<string>('general.defaultCurrency'),
    ]);
    // What to order: an item whose shortfall is all on order is left out, as on the page (Qodo, PR #134).
    const rows = graded.filter((r) => Number(r.reorderQuantity) > 0);
    const generatedAt = new Date();
    const buf = await buildReorderXlsx(rows, { generatedAt, bands, currency, category });
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="${reorderFilename(generatedAt, category)}"`)
      .header('Content-Length', String(buf.length))
      .header('Cache-Control', 'no-store')
      .send(buf);
  });

  app.get('/reports/low-stock', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    return forViewer(req, await ReportingService.lowStock({ orders }));
  });

  app.get('/reports/project-consumption/:projectNumber', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const projectNumber = (req.params as { projectNumber: string }).projectNumber;
    return ReportingService.projectConsumption(projectNumber);
  });

  // ── New: consolidated inventory report ──────────────────────────────────
  // The single source of truth for the /reports/inventory page. The frontend
  // and the export endpoints consume the same object, so a user viewing the
  // page and a user downloading the file see the same data.
  app.get('/reports/inventory', { preHandler: [app.authenticate] }, async (req) => {
    await requirePermission(req, PermissionCode.ViewReports);
    let query;
    try {
      query = parseReportQuery(req.query);
    } catch (err) {
      throw Errors.validation('Invalid report query', { issues: (err as Error).message });
    }
    return ReportService.inventory(query);
  });

  // XLSX export — the same `ReportService.inventory(...)` result is rendered
  // into a workbook. No second source of truth.
  app.get('/reports/inventory/export', { preHandler: [app.authenticate] }, async (req, reply) => {
    await requirePermission(req, PermissionCode.ViewReports);
    const q = req.query as Record<string, string | undefined>;
    const format = (q['format'] ?? 'xlsx').toLowerCase();
    if (format !== 'xlsx' && format !== 'pdf') {
      throw Errors.validation('Unsupported export format', { format });
    }
    let query;
    try {
      query = parseReportQuery(req.query);
    } catch (err) {
      throw Errors.validation('Invalid report query', { issues: (err as Error).message });
    }
    try {
      const report = await ReportService.inventory(query);
      if (format === 'xlsx') {
        const buf = await buildInventoryXlsx(report);
        return reply
          .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
          .header('Content-Disposition', `attachment; filename="${exportFilename(report.kpis.rangeLabel, report.generatedAt, 'xlsx')}"`)
          .header('Content-Length', String(buf.length))
          .header('Cache-Control', 'no-store')
          .send(buf);
      }

      const buf = await buildInventoryPdf(report);
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', `attachment; filename="${exportFilename(report.kpis.rangeLabel, report.generatedAt, 'pdf')}"`)
        .header('Content-Length', String(buf.length))
        .header('Cache-Control', 'no-store')
        .send(buf);
    } catch (err) {
      req.log.error({ err, format }, 'Inventory report export failed');
      throw err;
    }
  });
}
