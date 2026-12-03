// A project's budget (ADR-060, D1, D2): the approved Sales RFQ the client took,
// frozen when Sales or the Director accepts it. At cost, excl. VAT and markup:
// labour, material, other costs and delivery as Sales priced them, each
// equipment line times its quantity. The quotation's total excl. VAT is the
// revenue, which only those who see Sales RFQs see as margin.
//
// One budget is current per project. Accepting another approved Sales RFQ of
// the same project supersedes it, with a reason; the old one stays in the
// history. The project's row is held FOR UPDATE, so two acceptances can't both
// become current, and the Sales RFQ's FOR SHARE, so it can't be cancelled while
// it is being accepted (cancelling refuses a current budget's quotation).
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { SalesRfqService } from '../sales/sales-rfq.service.js';

type Tx = Prisma.TransactionClient;
const D = (v: Prisma.Decimal | number | string) => new Prisma.Decimal(v);

export interface AcceptBudgetInput {
  /** The client's order number (D11): kept here once, and a quality plan draft takes it. */
  clientOrderRef?: string | null;
  /** Needed when it supersedes the project's current budget. */
  reason?: string;
}

const BUDGET_INCLUDE = {
  salesRfq: { select: { id: true, number: true, quoteReference: true } },
  acceptedBy: { select: { id: true, name: true } },
  supersededBy: { select: { id: true, name: true } },
  labour: { orderBy: { role: 'asc' } },
} as const;
type BudgetRow = Prisma.ProjectBudgetGetPayload<{ include: typeof BUDGET_INCLUDE }>;

/** A budget as the API shows it. `revenueExVat` is left out unless `withRevenue` (margin is Sales' and management's). */
export function budgetView(b: BudgetRow, withRevenue: boolean) {
  const cost = D(b.labourCost).plus(b.materialCost).plus(b.otherCost).plus(b.deliveryCost);
  return {
    id: b.id,
    projectNumber: b.projectNumber,
    salesRfq: b.salesRfq,
    clientOrderRef: b.clientOrderRef,
    labourCost: b.labourCost.toFixed(2),
    materialCost: b.materialCost.toFixed(2),
    otherCost: b.otherCost.toFixed(2),
    deliveryCost: b.deliveryCost.toFixed(2),
    cost: cost.toFixed(2),
    revenueExVat: withRevenue ? b.revenueExVat.toFixed(2) : null,
    acceptedAt: b.acceptedAt.toISOString(),
    acceptedBy: b.acceptedBy,
    supersededAt: b.supersededAt?.toISOString() ?? null,
    supersededBy: b.supersededBy,
    supersededReason: b.supersededReason,
    labour: b.labour.map((l) => ({ labourRateId: l.labourRateId, role: l.role, hours: l.hours.toFixed(2), cost: l.cost.toFixed(2) })),
  };
}
export type BudgetView = ReturnType<typeof budgetView>;

function cleanText(v: string | null | undefined, max: number, what: string): string | null {
  const t = v?.trim() ?? '';
  if (!t) return null;
  if (t.length > max) throw Errors.validation(`${what} can be at most ${max} characters.`);
  return t;
}

/** The hours and cost each trade is allowed: Σ over the lines of hours × line quantity. */
export function labourByRole(lines: Array<{ quantity: number; labour: Array<{ labourRateId: string; role: string; hours: Prisma.Decimal | number | string; total: string }> }>) {
  const byRate = new Map<string, { labourRateId: string; role: string; hours: Prisma.Decimal; cost: Prisma.Decimal }>();
  for (const line of lines) {
    for (const l of line.labour) {
      const row = byRate.get(l.labourRateId) ?? { labourRateId: l.labourRateId, role: l.role, hours: D(0), cost: D(0) };
      row.hours = row.hours.plus(D(l.hours).times(line.quantity));
      row.cost = row.cost.plus(D(l.total).times(line.quantity));
      byRate.set(l.labourRateId, row);
    }
  }
  return [...byRate.values()];
}

export const ProjectBudgetService = {
  /** The project's current budget, or null before the client has ordered. */
  async current(projectNumber: string, tx?: Tx): Promise<BudgetRow | null> {
    return (tx ?? prisma).projectBudget.findFirst({ where: { projectNumber, supersededAt: null }, include: BUDGET_INCLUDE });
  },

  /** Every budget the project has had, the current one first. */
  async history(projectNumber: string): Promise<BudgetRow[]> {
    return prisma.projectBudget.findMany({ where: { projectNumber }, include: BUDGET_INCLUDE, orderBy: [{ acceptedAt: 'desc' }] });
  },

  /**
   * Sales or the Director accepts an approved Sales RFQ as its project's
   * budget, once the client orders. Its figures freeze here.
   *
   * @throws {ApiError} NOT_FOUND; INVALID_STATE unless it is approved and its
   * project open; CONFLICT when it is already a budget; VALIDATION_ERROR for a
   * missing reason when it replaces the current budget.
   */
  async accept(salesRfqId: string, input: AcceptBudgetInput, actorId: string, tx: Tx): Promise<BudgetRow> {
    await tx.$queryRaw`SELECT 1 FROM "sales_rfqs" WHERE "id" = ${salesRfqId} FOR SHARE`;
    const rfq = await tx.salesRfq.findUnique({ where: { id: salesRfqId }, select: { id: true, number: true, status: true, projectNumber: true } });
    if (!rfq) throw Errors.notFound('Sales RFQ');
    await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${rfq.projectNumber} FOR UPDATE`;
    const project = await tx.project.findUniqueOrThrow({ where: { projectNumber: rfq.projectNumber }, select: { status: true, active: true } });
    if (!project.active || project.status === 'COMPLETED' || project.status === 'CANCELLED') {
      throw Errors.invalidState(`Project ${rfq.projectNumber} is closed, so it takes no new budget.`);
    }
    if (rfq.status !== 'APPROVED') {
      throw Errors.invalidState(`${rfq.number} isn't approved, so it can't be the budget: the Director approves the price first.`, { status: rfq.status });
    }
    if (await tx.projectBudget.findUnique({ where: { salesRfqId }, select: { id: true } })) {
      throw Errors.conflict(`${rfq.number} has already been accepted as a budget.`);
    }
    const current = await tx.projectBudget.findFirst({ where: { projectNumber: rfq.projectNumber, supersededAt: null } });
    const reason = cleanText(input.reason, 500, 'The reason');
    if (current && !reason) {
      throw Errors.validation(`Project ${rfq.projectNumber} already has a budget. Say why this quotation replaces it.`);
    }

    const costed = await SalesRfqService.costedIn(salesRfqId, tx);
    const t = costed.totals;
    if (t.totalExVat === null) throw Errors.invalidState(`${rfq.number} has no price yet, so it can't be the budget.`);
    const roles = labourByRole(costed.equipmentLines.map((l) => ({ quantity: l.quantity, labour: l.labour })));

    const now = new Date();
    if (current) {
      await tx.projectBudget.update({ where: { id: current.id }, data: { supersededAt: now, supersededById: actorId, supersededReason: reason } });
    }
    const created = await tx.projectBudget.create({
      data: {
        projectNumber: rfq.projectNumber,
        salesRfqId,
        clientOrderRef: cleanText(input.clientOrderRef, 100, "The client's order number"),
        labourCost: t.labour,
        materialCost: t.material,
        otherCost: t.other,
        deliveryCost: t.delivery,
        revenueExVat: t.totalExVat,
        acceptedAt: now,
        acceptedById: actorId,
        labour: { create: roles.map((r) => ({ labourRateId: r.labourRateId, role: r.role, hours: r.hours, cost: r.cost })) },
      },
      include: BUDGET_INCLUDE,
    });
    await tx.auditLogEntry.create({
      data: {
        actorId, action: 'PROJECT_BUDGET_ACCEPT', entityType: 'ProjectBudget', entityId: created.id,
        before: current ? { supersedes: current.id, salesRfqId: current.salesRfqId } : Prisma.JsonNull,
        after: {
          projectNumber: rfq.projectNumber, salesRfq: rfq.number, clientOrderRef: created.clientOrderRef,
          labourCost: t.labour, materialCost: t.material, otherCost: t.other, deliveryCost: t.delivery, revenueExVat: t.totalExVat,
          labour: roles.map((r) => ({ role: r.role, hours: r.hours.toFixed(2) })), reason,
        } as Prisma.InputJsonValue,
      },
    });
    return created;
  },

  /** Corrects the client's order number on the current budget; the audit log keeps the old one. */
  async setClientOrderRef(projectNumber: string, clientOrderRef: string | null, actorId: string): Promise<BudgetRow> {
    return prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "projects" WHERE "project_number" = ${projectNumber} FOR UPDATE`;
      const current = await tx.projectBudget.findFirst({ where: { projectNumber, supersededAt: null } });
      if (!current) throw Errors.notFound('Budget');
      const ref = cleanText(clientOrderRef, 100, "The client's order number");
      const updated = await tx.projectBudget.update({ where: { id: current.id }, data: { clientOrderRef: ref }, include: BUDGET_INCLUDE });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'PROJECT_BUDGET_ORDER_REF', entityType: 'ProjectBudget', entityId: current.id, before: { clientOrderRef: current.clientOrderRef }, after: { clientOrderRef: ref } },
      });
      return updated;
    });
  },
};
