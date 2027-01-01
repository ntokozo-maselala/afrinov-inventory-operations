// Procurement savings: for each line of a Procurement RFQ sent in a period, what
// suppliers quoted the buyers and what the order was placed at
// (GET /reports/procurement-savings). Sales has no column: a Sales RFQ takes its
// material cost from these same orders. The server works out every
// figure; what can't be compared comes back blank, with a note saying why.
// For whoever sees purchase orders (orders:view), as the RFQs it links to (F16-2).
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, DATE_WIDTH } from '../components/FilterBar';
import { Field, Input, Select } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { DownloadMenu } from '../components/DownloadMenu';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { downloadProcurementSavings, SAVINGS_PDF_AVAILABLE } from '../api/exportProcurementSavings';
import type { SavingsPrice, SavingsReport, SavingsRow } from '../api/reportTypes';
import { formatQuantityText } from '../lib/format';
import { formatMoney } from '../lib/poMoney';
import { monthToDate, notAfter, today as todayIso } from '../lib/dates';
import { NoAccess } from '../components/NoAccess';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';

interface Project { projectNumber: string; name?: string | null }

const dash = <span className="text-surface-400">—</span>;

/** An order not approved yet is shown but not compared: its price can still change (F16-5). */
const NOT_PLACED: Record<string, string> = { DRAFT: 'Draft', PENDING_APPROVAL: 'Waiting for approval' };

/** Every supplier's line total, with the lowest in rand marked. */
function Prices({ prices, lowest }: { prices: SavingsPrice[]; lowest: string | null }) {
  if (prices.length === 0) return dash;
  const marked = prices.findIndex((p) => p.lineTotal === lowest && p.currency === 'ZAR');
  return (
    <ul className="text-sm space-y-0.5 min-w-40">
      {prices.map((p, i) => (
        <li key={`${p.supplier}-${i}`} className={i === marked ? 'font-semibold' : 'text-surface-600'}>
          {p.supplier}: <span className="font-mono">{formatMoney(p.lineTotal, p.currency)}</span>
        </li>
      ))}
    </ul>
  );
}

function Difference({ value, currency }: { value: string | null; currency: string }) {
  if (value === null) return dash;
  // On one line, so a minus sign is never left on its own above the amount.
  return <span className={`font-mono whitespace-nowrap ${Number(value) < 0 ? 'text-danger-700' : ''}`}>{formatMoney(value, currency)}</span>;
}

// One column for the project and its RFQ, and narrower minimums, so the
// difference is on screen at 1440 px without scrolling across (F16-9).
function columns(currency: string): DataTableColumn<SavingsRow>[] {
  return [
    { key: 'rfq', header: 'Project / RFQ', render: (r) => (
      <div className="min-w-32 text-sm">
        <div className="font-mono">{r.projectNumber ?? '—'}</div>
        {r.projectName && <div className="text-meta">{r.projectName}</div>}
        <Link to={`/rfqs/${r.rfqId}`} className="btn-link text-mono text-xs">{r.rfqNumber}</Link>
      </div>
    ) },
    { key: 'material', header: 'Material', render: (r) => (
      <div className="min-w-44">
        <span className="text-mono text-xs">{r.sku}</span> {r.material}
        {r.notes.length > 0 && <ul className="text-xs text-warning-700 mt-1 space-y-0.5">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
      </div>
    ) },
    { key: 'qty', header: 'Qty', align: 'right', className: 'text-num', // The unit outside the monospace font, where "l" reads as "1" (F16-6).
      render: (r) => <span className="whitespace-nowrap"><span className="font-mono">{formatQuantityText(r.quantity)}</span> {r.unitOfMeasure}</span> },
    { key: 'procurement', header: 'Procurement RFQ prices', render: (r) => <Prices prices={r.procurement.prices} lowest={r.procurement.lowest} /> },
    // The order's status is shown whether or not the line has a price (cubic, PR #271).
    { key: 'order', header: 'PO price', align: 'right', render: (r) => {
      const status = r.order && NOT_PLACED[r.order.status];
      if (!r.order?.lineTotal && !status) return dash;
      return (
        <div className="whitespace-nowrap">
          {r.order?.lineTotal ? <span className="font-mono">{formatMoney(r.order.lineTotal, r.order.currency)}</span> : dash}
          {r.order?.lineTotal && <div className="text-meta">{r.order.supplier}</div>}
          {status && <div className="text-xs font-medium text-warning-700">{status}</div>}
        </div>
      );
    } },
    { key: 'discount', header: 'Line discount', align: 'right', render: (r) => (r.order?.discount && Number(r.order.discount) > 0 ? <span className="font-mono">{formatMoney(r.order.discount, r.order.currency)}</span> : dash) },
    { key: 'procurementVsOrder', header: 'Procurement vs PO', align: 'right', render: (r) => <Difference value={r.procurementVsOrder} currency={currency} /> },
  ];
}

/** Someone who can't see purchase orders is told so, and nothing is read (F16-3). */
export function ProcurementSavings() {
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('orders:view')) {
    return <NoAccess title="Procurement savings" action="see procurement savings" section={reportsFallback(roles)} />;
  }
  return <ProcurementSavingsPage />;
}

function ProcurementSavingsPage() {
  // The period lives in the address, as on Stock used; it opens on this month so far.
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => todayIso(), []);
  const fallback = useMemo(() => monthToDate(), []);
  // Neither end goes past today, in an older link too: nothing has happened after it.
  const range = { from: notAfter(params.get('from') ?? fallback.from, today), to: notAfter(params.get('to') ?? fallback.to, today) };
  const problem = !range.from || !range.to ? 'Choose a start and an end date.'
    : range.from > range.to ? 'The start date is after the end date.'
      : null;
  const project = params.get('projectNumber') ?? '';

  function setDate(key: 'from' | 'to', value: string) {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('from', range.from);
      next.set('to', range.to);
      next.set(key, notAfter(value, today));
      return next;
    }, { replace: true });
  }

  /** In the address too, so a reload or a shared link keeps it. */
  function setProject(value: string) {
    setParams((p) => {
      const next = new URLSearchParams(p);
      if (value) next.set('projectNumber', value);
      else next.delete('projectNumber');
      return next;
    }, { replace: true });
  }

  const query = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to });
    if (project) p.set('projectNumber', project);
    return p.toString();
  }, [range.from, range.to, project]);
  const report = useApi<SavingsReport>(problem ? null : `/reports/procurement-savings?${query}`);
  const projects = useApi<Project[]>('/projects');
  const r = report.data;
  const currency = r?.currency ?? 'ZAR';

  const total = r?.total;
  // A link naming a project that doesn't exist: the server refuses it (F16-4).
  const unknown = report.error?.code === 'NOT_FOUND' && !!project;
  const listed = !project || !projects.data || projects.data.some((p) => p.projectNumber === project);
  const money = (value: string | undefined) => <span className="font-mono">{formatMoney(value ?? '0', currency)}</span>;

  return (
    <div>
      <PageHeader
        title="Procurement savings"
        description="What suppliers quoted the buyers, and what the order was placed at. Line totals excl. VAT, quotes at their lowest, quotes and orders before line discounts."
        actions={(
          <DownloadMenu
            label="Download savings report"
            onDownload={(format) => downloadProcurementSavings(query, format)}
            formats={SAVINGS_PDF_AVAILABLE ? ['xlsx', 'pdf'] : ['xlsx']}
            disabled={!!problem || !r}
          />
        )}
      />

      <FilterBar onClear={project ? () => setProject('') : undefined}>
        <Field label="From" htmlFor="ps-from" className={DATE_WIDTH}>
          <Input id="ps-from" type="date" value={range.from} max={range.to && range.to < today ? range.to : today} onChange={(e) => setDate('from', e.target.value)} invalid={!!problem} />
        </Field>
        <Field label="To" htmlFor="ps-to" className={DATE_WIDTH}>
          <Input id="ps-to" type="date" value={range.to} min={range.from || undefined} max={today} onChange={(e) => setDate('to', e.target.value)} invalid={!!problem} />
        </Field>
        <Field label="Project" htmlFor="ps-project" className="w-full sm:w-72">
          <Select id="ps-project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            {(projects.data ?? []).map((p) => <option key={p.projectNumber} value={p.projectNumber}>{p.name ? `${p.projectNumber} · ${p.name}` : p.projectNumber}</option>)}
            {!listed && <option value={project}>{project}</option>}
          </Select>
        </Field>
      </FilterBar>

      {problem && <p className="text-sm text-danger-600 mb-3">{problem}</p>}
      {unknown && (
        <EmptyState
          title={`No project ${project}`}
          description="The link names a project that doesn't exist. Pick one from the list above."
        />
      )}
      {report.error && !report.stale && !unknown && <ErrorState error={report.error} onRetry={report.reload} />}
      {report.stale && <StaleDataNotice error={report.error} onRetry={report.reload} />}

      {r && total && (
        <div className="space-y-3">
          {/* The table is wide, so what it comes to is here without scrolling across to it. */}
          {r.rows.length > 0 && (
            <div className="grid grid-cols-2 gap-3 max-w-xl" aria-label="Totals">
              {[
                ['Procurement vs PO', total.procurementVsOrder],
                ['Line discounts', total.discount],
              ].map(([label, value]) => (
                <div key={label} className="surface-card p-4">
                  <div className="text-eyebrow">{label}</div>
                  <div className="text-h2 font-semibold"><Difference value={value!} currency={currency} /></div>
                </div>
              ))}
            </div>
          )}
          <DataTable
            ariaLabel="Procurement savings"
            rows={r.rows}
            rowKey={(row) => `${row.rfqId}-${row.lineNo}`}
            columns={columns(currency)}
            emptyState={<EmptyState title="Nothing to compare" description="No Procurement RFQ was sent for this selection in this period." />}
            footer={r.rows.length > 0 && (
              <tr className="font-semibold">
                <td colSpan={3}>Total ({total.lines} line{total.lines === 1 ? '' : 's'}, {total.compared} compared)</td>
                <td>{money(total.procurement)}</td>
                <td className="text-right">{money(total.order)}</td>
                <td className="text-right">{money(total.discount)}</td>
                <td className="text-right"><Difference value={total.procurementVsOrder} currency={currency} /></td>
              </tr>
            )}
          />
          <p className="text-meta">
            RFQs count by the day they were sent. The lowest rand price is in bold. A difference is positive where the order is lower. One that can&apos;t be compared is blank and out of the totals, with the reason under the material, so each total adds up the compared lines only. An order not approved yet is shown but not compared.
          </p>
        </div>
      )}
    </div>
  );
}
