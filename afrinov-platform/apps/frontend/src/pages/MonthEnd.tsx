// Stock report: what management receives, in the stock workbook's own layout
// (Summary and Stock Report sheets per category), with stock as it stood at the
// end of the chosen period: a month, a week or any range of days
// (GET /reports/month-end?from=&to=).
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { Field, Input } from '../components/Field';
import { FilterBar, DATE_WIDTH } from '../components/FilterBar';
import { ErrorState } from '../components/EmptyState';
import { DownloadMenu } from '../components/DownloadMenu';
import { formatNumber, formatSaDay } from '../lib/format';
import { notAfter, today as todayInSA } from '../lib/dates';
import { api, isApiError, type ApiError } from '../api/client';
import { useIsAdmin } from '../hooks/usePermissions';
import { Alert } from '../components/Alert';
import { Button } from '../components/Button';
import { useToast } from '../components/Toast';
import { formatCurrency } from '../lib/currency';
import { downloadMonthEnd, downloadMonthEndPdf } from '../api/exportMonthEnd';
import { heldProjects as projectsHeld } from '../api/reportTypes';
import type { MonthEndReport } from '../api/reportTypes';
import { categoryLabel } from '../lib/categories';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NoAccess } from '../components/NoAccess';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';

/** The month just ended in South Africa (system audit G2): the usual report and the page's default period. */
export function lastMonth(today = todayInSA()): { from: string; to: string } {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  return { from: first, to: last };
}

/** "September 2026" for 2026-09. */
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-ZA', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * How the figures are valued, and, for an Admin, closing a month that is over
 * or opening a closed one again (system audit G1).
 */
function Valuation({ report, onChanged }: { report: MonthEndReport; onChanged: () => void }) {
  const isAdmin = useIsAdmin();
  const toast = useToast();
  const [reopening, setReopening] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const month = report.month;
  const over = !!month && month < todayInSA().slice(0, 7);
  async function run(call: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    try {
      await call();
      toast.success(done);
      setReopening(false);
      setConfirming(false);
      setReason('');
      onChanged();
    } catch (err) {
      setConfirming(false);
      if (isApiError(err) && err.code === 'CONFLICT' && month) {
        // Someone else closed (or opened) it meanwhile: show what stands now, not a stale button (F15-6).
        toast.info(`${monthName(month)} was changed meanwhile`, 'The page now shows it as it stands.');
        onChanged();
      } else {
        setError((err as ApiError).message);
      }
    } finally {
      setBusy(false);
    }
  }
  if (report.closed && month) {
    return (
      <Alert tone="info" title={`${monthName(month)} is closed`} className="mb-4">
        <p>These are the figures kept when it was closed on {formatSaDay(report.closed.closedAt)} by {report.closed.closedBy}: later price changes don&apos;t move them.</p>
        {isAdmin && !reopening && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setReopening(true)}>Open it again</Button>}
        {isAdmin && reopening && (
          <div className="mt-2 space-y-2">
            <Field label="Why it is opened again" htmlFor="me-reopen" required>
              <Input id="me-reopen" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. Invoice prices corrected" />
            </Field>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => { setReopening(false); setError(null); }} disabled={busy}>Cancel</Button>
              <Button size="sm" variant="danger" loading={busy} onClick={() => (reason.trim() ? run(() => api.post(`/month-closes/${month}/reopen`, { reason: reason.trim() }), `${monthName(month)} opened again`) : setError('Say why it is opened again.'))}>Open it again</Button>
            </div>
          </div>
        )}
        {error && <p className="text-sm text-danger-700 mt-1">{error}</p>}
      </Alert>
    );
  }
  // A range over closed months values their stock used at the prices kept then (F15-2).
  const kept = report.keptMonths ?? [];
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 text-sm text-surface-600">
      <span>
        {kept.length > 0
          ? `Stock valued at today's unit prices; stock used in ${kept.map(monthName).join(', ')} at the prices kept when ${kept.length === 1 ? 'it was' : 'they were'} closed.`
          : `Valued at today's unit prices${over ? ': closing the month keeps these figures as they stand.' : '.'}`}
      </span>
      {isAdmin && over && month && (
        <Button size="sm" variant="secondary" loading={busy} onClick={() => { setError(null); setConfirming(true); }}>Close {monthName(month)}</Button>
      )}
      {/* Closing is asked twice: only an Admin can undo it, with a reason (F15-5). */}
      {month && (
        <ConfirmDialog
          open={confirming}
          onClose={() => setConfirming(false)}
          onConfirm={() => run(() => api.post('/month-closes', { month }), `${monthName(month)} closed: its figures are kept`)}
          title={`Close ${monthName(month)}?`}
          description={`Its stock report is kept as it stands, with every unit cost now. Later price changes and late postings won't move ${monthName(month)}'s figures. Only an Admin can open it again, with a reason.`}
          confirmLabel={`Close ${monthName(month)}`}
          loading={busy}
        />
      )}
      {error && <span className="text-danger-700">{error}</span>}
    </div>
  );
}

/** The closed months, newest first, each a link to its kept report (F15-12). */
function ClosedMonths({ months, failed, onOpen, onRetry }: { months: Array<{ month: string }>; failed: boolean; onOpen: (month: string) => void; onRetry: () => void }) {
  const [all, setAll] = useState(false);
  // A list that didn't load says so, rather than reading as "no month is closed".
  if (failed && months.length === 0) {
    return (
      <p role="status" className="text-sm text-warning-700 mb-4">
        The list of closed months could not be loaded.{' '}
        <button type="button" className="btn-link" onClick={onRetry}>Try again</button>
      </p>
    );
  }
  if (months.length === 0) return null;
  // Newest first, the latest year at first; every closed month one click away.
  const sorted = [...months].sort((a, b) => b.month.localeCompare(a.month));
  const shown = all ? sorted : sorted.slice(0, 12);
  return (
    <p className="text-sm text-surface-600 mb-4">
      <span className="font-medium text-surface-800">Closed months: </span>
      {shown.map((m, n) => (
        <span key={m.month}>{n > 0 && ' · '}<button type="button" className="btn-link" onClick={() => onOpen(m.month)}>{monthName(m.month)}</button></span>
      ))}
      {months.length > shown.length && (
        <>{' · '}<button type="button" className="btn-link" onClick={() => setAll(true)}>Show {months.length - shown.length} earlier</button></>
      )}
    </p>
  );
}

/** The last day of a YYYY-MM month. */
const lastDayOf = (month: string) => { const [y, m] = month.split('-').map(Number) as [number, number]; return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

/** "(completed)", or "(active then; completed now)" when it has changed since the end of the period (F15-11). */
function statusNote(p: { status: string | null; statusNow?: string | null }): string {
  const word = (s: string | null | undefined) => (s ? PROJECT_STATUS[s] ?? s.toLowerCase() : '');
  if (!p.status) return '';
  return p.statusNow ? `${word(p.status)} then; ${word(p.statusNow)} now` : word(p.status);
}

/** "R 0,00" says nothing about items with no price: the cell says how many it leaves out (F15-3). */
function Unpriced({ n }: { n?: number }) {
  if (!n) return null;
  return <span className="block text-xs text-warning-700 font-sans">+ {formatNumber(n)} without a price</span>;
}

/**
 * How many closed projects still held stock. Only leftovers move to Stores;
 * stock held for a project is used or moved first (Qodo, PR #143).
 */
function leftoverNote(projects: Array<{ projectNumber: string | null; status: string | null; itemsInStock: number }>): string {
  const waiting = projects.filter((p) => p.projectNumber && (p.status === 'COMPLETED' || p.status === 'CANCELLED') && p.itemsInStock > 0).length;
  if (waiting === 0) return "A completed or cancelled project's leftovers move to Stores.";
  return `${waiting} completed or cancelled project${waiting === 1 ? ' still holds' : 's still hold'} stock in the store: leftovers move to Stores from Project leftovers.`;
}

const PROJECT_STATUS: Record<string, string> = {
  PLANNING: 'planning', ACTIVE: 'active', ON_HOLD: 'on hold', COMPLETED: 'completed', CANCELLED: 'cancelled',
};

/** Someone without the reports permission is told so, and nothing is read (F15-9). */
export function MonthEnd() {
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Stock report" action="see the stock report" section={reportsFallback(roles)} />;
  }
  return <MonthEndPage />;
}

function MonthEndPage() {
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => todayInSA(), []);
  const fallback = useMemo(() => lastMonth(), []);
  // Neither end goes past today, in an older link too: nothing has happened after it.
  const range = { from: notAfter(params.get('from') ?? fallback.from, today), to: notAfter(params.get('to') ?? fallback.to, today) };
  const problem = !range.from || !range.to ? 'Choose a start and an end date.'
    : range.from > range.to ? 'The start date is after the end date.'
      : null;
  const report = useApi<MonthEndReport>(problem ? null : `/reports/month-end?from=${range.from}&to=${range.to}`);
  const closes = useApi<Array<{ month: string }>>('/month-closes');
  /** After a close or reopen, both the report and the list of closed months change. */
  const changed = () => { report.reload(); closes.reload(); };
  /** Open a closed month's kept report. */
  const openMonth = (month: string) => setParams((p) => {
    const next = new URLSearchParams(p);
    next.set('from', `${month}-01`);
    next.set('to', lastDayOf(month));
    return next;
  }, { replace: true });

  /** Set one end of the period, keeping the other where it is. */
  function setDate(key: 'from' | 'to', value: string) {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('from', range.from);
      next.set('to', range.to);
      next.set(key, notAfter(value, today));
      return next;
    }, { replace: true });
  }

  const r = report.data;
  const heldProjects = r ? projectsHeld(r) : [];
  return (
    <div>
      <PageHeader
        title="Stock report"
        description="The report management receives, in the stock workbook's own layout: a Summary sheet per category (required, current, value, % of required, re-order quantity, URGENCY) and its Stock Report of stock used, with stock as it stood at the end of the period. Choose the dates; it opens on last month."
        actions={(
          <DownloadMenu
            label="Download stock report"
            onDownload={(format) => (format === 'pdf' ? downloadMonthEndPdf : downloadMonthEnd)(range)}
            disabled={!!problem || !r}
          />
        )}
      />

      <FilterBar
        count={problem ? undefined : range.to >= today
          ? `Stock as it stands now; stock used from ${range.from} to ${range.to}.`
          : `Stock as at the end of ${range.to}; stock used from ${range.from} to ${range.to}.`}
      >
        <Field label="From" htmlFor="me-from" className={DATE_WIDTH}>
          <Input id="me-from" type="date" value={range.from} max={range.to && range.to < today ? range.to : today} onChange={(e) => setDate('from', e.target.value)} invalid={!!problem} />
        </Field>
        <Field label="To" htmlFor="me-to" className={DATE_WIDTH}>
          <Input id="me-to" type="date" value={range.to} min={range.from || undefined} max={today} onChange={(e) => setDate('to', e.target.value)} invalid={!!problem} />
        </Field>
      </FilterBar>

      {problem && <p className="text-sm text-danger-600 mb-3">{problem}</p>}
      {report.error && !report.stale && <ErrorState error={report.error} onRetry={report.reload} />}
      {report.stale && <StaleDataNotice error={report.error} onRetry={report.reload} />}

      {r && <Valuation report={r} onChanged={changed} />}
      {r && <ClosedMonths months={Array.isArray(closes.data) ? closes.data : []} failed={!!closes.error} onOpen={openMonth} onRetry={closes.reload} />}
      {r && (
        <section aria-label="Stock report overview" className="surface-card overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col" className="text-right">Items</th>
                <th scope="col" className="text-right">In stock</th>
                <th scope="col" className="text-right">Stock value</th>
                <th scope="col" className="text-right">Urgent</th>
                <th scope="col" className="text-right">Warning</th>
                <th scope="col" className="text-right">Used in period</th>
              </tr>
            </thead>
            <tbody>
              {r.categories.map((c) => (
                <tr key={c.category}>
                  <td className="font-medium">
                    {categoryLabel(c.category)}
                    {/* Owned but not on the shelf: in the % and re-order, not in stock or value (F15-4). */}
                    {!!c.onLoan && <span className="block text-xs font-normal text-surface-500">{formatNumber(c.onLoan)} on loan: counted towards Required Stock, not in stock or value</span>}
                  </td>
                  <td className="text-right font-mono">{formatNumber(c.items.length)}</td>
                  <td className="text-right font-mono">{formatNumber(c.itemsInStock)}</td>
                  <td className="text-right font-mono">{formatCurrency(c.value, r.currency)}<Unpriced n={c.unpriced} /></td>
                  <td className={`text-right font-mono ${c.urgent ? 'text-danger-600' : ''}`}>{formatNumber(c.urgent)}</td>
                  <td className={`text-right font-mono ${c.warning ? 'text-warning-600' : ''}`}>{formatNumber(c.warning)}</td>
                  <td className="text-right font-mono">{formatCurrency(c.usedValue, r.currency)}<Unpriced n={c.usedUnpriced} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="font-semibold">
                <td>Total</td>
                <td className="text-right font-mono">{formatNumber(r.total.items)}</td>
                <td className="text-right font-mono">{formatNumber(r.total.itemsInStock)}</td>
                <td className="text-right font-mono">{formatCurrency(r.total.value, r.currency)}<Unpriced n={r.total.unpriced} /></td>
                <td className="text-right font-mono">{formatNumber(r.total.urgent)}</td>
                <td className="text-right font-mono">{formatNumber(r.total.warning)}</td>
                <td className="text-right font-mono">{formatCurrency(r.total.usedValue, r.currency)}<Unpriced n={r.total.usedUnpriced} /></td>
              </tr>
            </tfoot>
          </table>
        </section>
      )}
      {/* Only projects with some material in the store are listed: received against their orders, or left from before. */}
      {r && heldProjects.length > 0 && (
        <section aria-labelledby="month-end-projects" className="surface-card overflow-x-auto mt-4">
          <h2 id="month-end-projects" className="text-h3 text-surface-900 px-4 pt-3">Project material still in the store</h2>
          <p className="text-meta px-4">At the end of the period: received against each project&rsquo;s orders and held for it, or left in the store from before. {leftoverNote(heldProjects)}</p>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Project</th>
                <th scope="col" className="text-right">Items</th>
                <th scope="col" className="text-right">In stock</th>
                <th scope="col" className="text-right">Stock value</th>
              </tr>
            </thead>
            <tbody>
              {heldProjects.map((p) => (
                <tr key={p.projectNumber ?? 'none'}>
                  <td className="font-medium">
                    {p.projectNumber ? `${p.projectNumber}${p.name ? ` · ${p.name}` : ''}` : 'No project yet'}
                    {p.status && <span className="text-meta"> ({statusNote(p)})</span>}
                  </td>
                  <td className="text-right font-mono">{formatNumber(p.items)}</td>
                  <td className="text-right font-mono">{formatNumber(p.itemsInStock)}</td>
                  <td className="text-right font-mono">{formatCurrency(p.value, r.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {r && (
        <p className="text-xs text-surface-500 mt-2">
          The download has this overview, then for each category a Summary sheet and a Used sheet, with the workbook&rsquo;s column names; the PDF puts each category on its own page.
        </p>
      )}
    </div>
  );
}
