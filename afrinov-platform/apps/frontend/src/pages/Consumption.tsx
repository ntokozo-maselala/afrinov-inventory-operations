// Stock used: what the store issued in a date range, less returns, valued at
// unit price, by project, by recipient and by item (GET /reports/consumption).
// Replaces the workbook's Stock Report sheets, which showed the whole period
// since the last rollover and never by project. What each person was given,
// issue by issue, is Movements > Issued stock: a recipient's name opens it.
// Items that track use add used up, broken and still out by recipient.
import { useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, FILTER_WIDTH, DATE_WIDTH } from '../components/FilterBar';
import { Field, Input, Select } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { DownloadMenu } from '../components/DownloadMenu';
import { formatNumber } from '../lib/format';
import { formatCurrency } from '../lib/currency';
import { downloadConsumption, downloadConsumptionPdf } from '../api/exportConsumption';
import { NO_PROJECT, NO_RECIPIENT, showsTrackedUse, type ConsumptionItem, type ConsumptionReport } from '../api/reportTypes';
import { CATEGORIES, categoryLabel } from '../lib/categories';
import { monthToDate, notAfter, today as todayIso } from '../lib/dates';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { NoAccess } from '../components/NoAccess';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';

interface Project { projectNumber: string; name?: string | null }
interface Recipient { id: string; name: string; type: string; active: boolean }

const typeLabel = (t: string | null) => (t ? t.charAt(0) + t.slice(1).toLowerCase() : '');

/** Someone without the reports permission is told so, and nothing is read (F14-9). */
export function Consumption() {
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Stock used" action="see stock used" section={reportsFallback(roles)} />;
  }
  return <ConsumptionPage />;
}

/** "R 0,00" says nothing about items with no price: the row says how many it leaves out (F14-3). */
function Unpriced({ n }: { n?: number }) {
  if (!n) return null;
  return <div className="text-xs text-surface-500 font-sans">+ {n} without a price</div>;
}

/** The cost each value used: one, or the lowest and highest when a closed month kept another (F14-1). */
function priceText(i: ConsumptionItem, currency: string): string | null {
  if (i.unitCostMin !== undefined && i.unitCostMax !== undefined) return `${formatCurrency(i.unitCostMin, currency)} – ${formatCurrency(i.unitCostMax, currency)}`;
  return i.unitCost === null ? null : formatCurrency(i.unitCost, currency);
}

function ConsumptionPage() {
  // The period lives in the address, as on the Stock report; it opens on this month so far.
  const [params, setParams] = useSearchParams();
  const today = useMemo(() => todayIso(), []);
  const fallback = useMemo(() => monthToDate(), []);
  // Neither end goes past today, in an older link too: nothing has happened after it.
  const range = { from: notAfter(params.get('from') ?? fallback.from, today), to: notAfter(params.get('to') ?? fallback.to, today) };
  const problem = !range.from || !range.to ? 'Choose a start and an end date.'
    : range.from > range.to ? 'The start date is after the end date.'
      : null;
  // Every filter lives in the address too, so a reload, Back or a shared link
  // shows the same page (F14-5). The Projects and Recipients pages link here
  // with ?projectNumber= or ?recipientId=.
  const project = params.get('projectNumber') ?? '';
  const category = params.get('category') ?? '';
  const recipient = params.get('recipientId') ?? '';

  /** Changes some of the address's values, keeping the period as shown; an empty value is taken out. */
  function setFilters(values: Partial<Record<'from' | 'to' | 'projectNumber' | 'category' | 'recipientId', string>>) {
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('from', range.from);
      next.set('to', range.to);
      for (const [k, v] of Object.entries(values)) {
        if (v) next.set(k, k === 'from' || k === 'to' ? notAfter(v, today) : v);
        else next.delete(k);
      }
      return next;
    }, { replace: true });
  }
  // The period shown is written into the address on arrival too, so a link
  // copied from a page opened without dates keeps the range it showed.
  useEffect(() => {
    if (!range.from || !range.to || (params.get('from') === range.from && params.get('to') === range.to)) return;
    setParams((p) => {
      const next = new URLSearchParams(p);
      next.set('from', range.from);
      next.set('to', range.to);
      return next;
    }, { replace: true });
  }, [params, range.from, range.to, setParams]);
  const setProject = (v: string) => setFilters({ projectNumber: v });
  const setCategory = (v: string) => setFilters({ category: v });
  const setRecipient = (v: string) => setFilters({ recipientId: v });
  /** Set one end of the period, keeping the other where it is. */
  const setDate = (key: 'from' | 'to', value: string) => setFilters({ [key]: value });

  const query = useMemo(() => {
    const p = new URLSearchParams({ from: range.from, to: range.to });
    if (project) p.set('projectNumber', project);
    if (category) p.set('category', category);
    if (recipient) p.set('recipientId', recipient);
    return p.toString();
  }, [range.from, range.to, project, category, recipient]);
  const report = useApi<ConsumptionReport>(problem ? null : `/reports/consumption?${query}`);
  const projects = useApi<Project[]>('/projects');
  const recipients = useApi<Recipient[]>('/recipients');
  const currency = report.data?.currency ?? 'ZAR';

  const projectLabel = (p: string | null) => {
    if (p === null) return 'No project';
    const name = (projects.data ?? []).find((x) => x.projectNumber === p)?.name;
    return name ? `${p} · ${name}` : p;
  };

  /** The person chosen, by name, for the file's name (F14-6). */
  // From the report when the list of people hasn't come yet.
  const recipientName = !recipient ? undefined : recipient === NO_RECIPIENT ? 'no-recipient'
    : (recipients.data ?? []).find((r) => r.id === recipient)?.name ?? report.data?.byRecipient.find((r) => r.recipientId === recipient)?.name ?? undefined;

  /** The selection in words, for the top of the PDF. */
  const filters = [
    project && `Project: ${projectLabel(project === NO_PROJECT ? null : project)}`,
    recipient && `Issued to: ${recipient === NO_RECIPIENT ? 'Not recorded' : (recipients.data ?? []).find((r) => r.id === recipient)?.name ?? recipient}`,
    category && `Category: ${categoryLabel(category)}`,
  ].filter((f): f is string => !!f);

  const projectColumns: DataTableColumn<ConsumptionReport['byProject'][number]>[] = [
    {
      key: 'project',
      header: 'Project',
      render: (p) => (
        <button type="button" className="btn-link text-left" onClick={() => setProject(p.projectNumber ?? NO_PROJECT)}>
          {projectLabel(p.projectNumber)}
        </button>
      ),
    },
    { key: 'items', header: 'Items', align: 'right', className: 'text-num', render: (p) => formatNumber(p.items), width: '6rem' },
    { key: 'value', header: 'Value', align: 'right', className: 'text-num', render: (p) => <><span className="font-mono">{formatCurrency(p.value, currency)}</span><Unpriced n={p.unpriced} /></>, width: '10rem' },
  ];

  const recipientColumns: DataTableColumn<ConsumptionReport['byRecipient'][number]>[] = [
    {
      key: 'name',
      header: 'Issued to',
      render: (r) => (
        <Link to={`/movements?report=issued&recipientId=${encodeURIComponent(r.recipientId ?? NO_RECIPIENT)}&from=${range.from}&to=${range.to}`} className="btn-link text-left">
          {r.name ?? 'Not recorded'}
        </Link>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => <span className="text-sm text-surface-600">{typeLabel(r.type)}</span>, width: '8rem' },
    { key: 'issues', header: 'Issues', align: 'right', className: 'text-num', render: (r) => formatNumber(r.issues), width: '6rem' },
    { key: 'items', header: 'Items', align: 'right', className: 'text-num', render: (r) => formatNumber(r.items), width: '6rem' },
    { key: 'value', header: 'Value', align: 'right', className: 'text-num', render: (r) => <><span className="font-mono">{formatCurrency(r.value, currency)}</span><Unpriced n={r.unpriced} /></>, width: '10rem' },
  ];
  // Only when someone was issued an item that tracks use; as of now, for the issues in the period.
  const dash = <span className="text-surface-400">—</span>;
  const useColumns: DataTableColumn<ConsumptionReport['byRecipient'][number]>[] = [
    { key: 'usedUp', header: 'Used up', align: 'right', className: 'text-num', render: (r) => (r.usedUp ? formatNumber(r.usedUp) : dash), width: '6rem' },
    { key: 'broken', header: 'Broken', align: 'right', className: 'text-num', render: (r) => (r.broken ? <span className="text-danger-700">{formatNumber(r.broken)}</span> : dash), width: '6rem' },
    { key: 'stillOut', header: 'Still out', align: 'right', className: 'text-num', render: (r) => (r.stillOut ? <span className="font-medium">{formatNumber(r.stillOut)}</span> : dash), width: '6rem' },
  ];
  const tracked = !!report.data && showsTrackedUse(report.data);
  // A link naming a project or person that doesn't exist: the server refuses it (F14-10).
  const unknown = report.error?.code === 'NOT_FOUND' && (!!project || !!recipient);

  return (
    <div>
      <PageHeader
        title="Stock used"
        description="What the store issued in a period, less what came back, at each item's unit price (excl. VAT; a closed month at the cost kept when it was closed): by project, by who it was issued to, and by item. Replaces the workbook's Stock Report and Consumable Box sheets."
        actions={(
          <DownloadMenu
            onDownload={(format) => (format === 'pdf' ? downloadConsumptionPdf(query, filters, recipientName) : downloadConsumption(query, recipientName))}
            disabled={!!problem || !report.data}
          />
        )}
      />

      <FilterBar onClear={project || category || recipient ? () => setFilters({ projectNumber: '', category: '', recipientId: '' }) : undefined}>
        <Field label="From" htmlFor="su-from" className={DATE_WIDTH}>
          <Input id="su-from" type="date" value={range.from} max={range.to && range.to < today ? range.to : today} onChange={(e) => setDate('from', e.target.value)} invalid={!!problem} />
        </Field>
        <Field label="To" htmlFor="su-to" className={DATE_WIDTH}>
          <Input id="su-to" type="date" value={range.to} min={range.from || undefined} max={today} onChange={(e) => setDate('to', e.target.value)} invalid={!!problem} />
        </Field>
        <Field label="Project" htmlFor="su-project" className="w-full sm:w-72">
          <Select id="su-project" value={project} onChange={(e) => setProject(e.target.value)}>
            <option value="">All projects</option>
            <option value={NO_PROJECT}>No project</option>
            {(projects.data ?? []).map((p) => <option key={p.projectNumber} value={p.projectNumber}>{projectLabel(p.projectNumber)}</option>)}
            {project && project !== NO_PROJECT && projects.data && !projects.data.some((p) => p.projectNumber === project) && <option value={project}>{project}</option>}
          </Select>
        </Field>
        <Field label="Issued to" htmlFor="su-recipient" className={FILTER_WIDTH}>
          <Select id="su-recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)}>
            <option value="">Everyone</option>
            <option value={NO_RECIPIENT}>Not recorded</option>
            {(recipients.data ?? []).slice().sort((a, b) => a.name.localeCompare(b.name)).map((r) => (
              <option key={r.id} value={r.id}>{r.name}{r.active ? '' : ' (inactive)'}</option>
            ))}
            {recipient && recipient !== NO_RECIPIENT && recipients.data && !recipients.data.some((r) => r.id === recipient) && <option value={recipient}>Unknown person</option>}
          </Select>
        </Field>
        <Field label="Category" htmlFor="su-category" className={FILTER_WIDTH}>
          <Select id="su-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      {problem && <p className="text-sm text-danger-600 mb-3">{problem}</p>}
      {unknown && (
        <EmptyState
          title={project && project !== NO_PROJECT && projects.data && !projects.data.some((p) => p.projectNumber === project) ? `No project ${project}` : 'No such person or project'}
          description="The link names a project or person that doesn't exist. Pick one from the lists above."
        />
      )}
      {report.error && !report.stale && !unknown && <ErrorState error={report.error} onRetry={report.reload} />}
      {report.stale && <StaleDataNotice error={report.error} onRetry={report.reload} />}

      {report.data && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-label="Totals">
            <div className="surface-card p-4">
              <div className="text-eyebrow">Value used</div>
              <div className="text-h2 font-semibold">{formatCurrency(report.data.total.value, currency)}</div>
              {report.data.total.unpriced > 0 && <div className="text-xs text-surface-500">{report.data.total.unpriced} item{report.data.total.unpriced === 1 ? '' : 's'} without a price not included</div>}
            </div>
            <div className="surface-card p-4">
              <div className="text-eyebrow">Items used</div>
              <div className="text-h2 font-semibold">{formatNumber(report.data.total.items)}</div>
              {/* Only items with use above 0 are counted (F14-4). */}
              {!!report.data.total.negative && <div className="text-xs text-surface-500">{report.data.total.negative} item{report.data.total.negative === 1 ? '' : 's'} with more back than went out</div>}
            </div>
            <div className="surface-card p-4">
              <div className="text-eyebrow">By category</div>
              <ul className="text-sm text-surface-700">
                {report.data.byCategory.length === 0 && <li className="text-surface-400">—</li>}
                {report.data.byCategory.map((c) => <li key={c.category}>{categoryLabel(c.category)}: {formatCurrency(c.value, currency)}{c.unpriced ? <span className="text-xs text-surface-500"> + {c.unpriced} without a price</span> : null}</li>)}
              </ul>
            </div>
          </div>

          {!project && (
            <section aria-label="By project">
              <h2 className="text-h2 text-surface-900 mb-3">By project</h2>
              <DataTable
                ariaLabel="Stock used by project"
                rows={report.data.byProject}
                rowKey={(p) => p.projectNumber ?? NO_PROJECT}
                columns={projectColumns}
                emptyState={<EmptyState title="Nothing issued" description="No stock was issued in this period." />}
              />
            </section>
          )}

          <section aria-label="By recipient">
            <h2 className="text-h2 text-surface-900 mb-3">By who it was issued to</h2>
            <DataTable
              ariaLabel="Stock used by recipient"
              rows={report.data.byRecipient}
              rowKey={(r) => r.recipientId ?? NO_RECIPIENT}
              columns={tracked ? [...recipientColumns, ...useColumns] : recipientColumns}
              emptyState={<EmptyState title="Nothing issued" description="No stock was issued in this period." />}
            />
            {tracked && (
              <p className="text-meta mt-2">
                Used up, broken and still out count items that track use after issue, as of now, for what was issued in this period.
              </p>
            )}
          </section>

          <section aria-label="By item">
            <h2 className="text-h2 text-surface-900 mb-3">{project ? `${projectLabel(project === NO_PROJECT ? null : project)}: by item` : 'By item'}</h2>
            <DataTable
              ariaLabel="Stock used by item"
              rows={report.data.items}
              rowKey={(i) => i.materialId}
              columns={ITEM_COLUMNS(currency)}
              emptyState={<EmptyState title="Nothing issued" description="No stock was issued for this selection in this period." />}
            />
          </section>
        </div>
      )}
    </div>
  );
}

function ITEM_COLUMNS(currency: string): DataTableColumn<ConsumptionItem>[] {
  return [
    {
      key: 'item',
      header: 'Item',
      render: (i) => (
        <div>
          <Link to={`/materials/${i.materialId}`} className="btn-link">{i.name}</Link>
          <div className="text-xs text-surface-500 font-mono">{i.sku} · {categoryLabel(i.category)}</div>
        </div>
      ),
    },
    { key: 'issued', header: 'Issued', align: 'right', className: 'text-num', render: (i) => formatNumber(i.issued), width: '7rem' },
    { key: 'returned', header: 'Returned', align: 'right', className: 'text-num', render: (i) => (i.returned ? formatNumber(i.returned) : <span className="text-surface-400">—</span>), width: '7rem' },
    {
      key: 'used', header: 'Used', align: 'right', className: 'text-num', width: '8rem',
      render: (i) => (
        <>
          <span className={`font-medium ${i.used < 0 ? 'text-danger-700' : ''}`}>{formatNumber(i.used)} <span className="text-xs text-surface-500 font-sans">{i.unitOfMeasure}</span></span>
          {i.used < 0 && <div className="text-xs text-surface-500 font-sans">Returned from an earlier issue</div>}
        </>
      ),
    },
    {
      key: 'price', header: 'Unit price', align: 'right', className: 'text-num', width: '9rem',
      render: (i) => {
        const text = priceText(i, currency);
        return text === null ? <span className="text-surface-400">—</span> : <span title={i.unitCostMin !== undefined ? 'Valued at more than one cost: a closed month keeps the cost it was closed with' : undefined}>{text}</span>;
      },
    },
    { key: 'value', header: 'Value', align: 'right', className: 'text-num', render: (i) => (i.value === null ? <span className="text-surface-400" title="No unit price">—</span> : <span className="font-mono">{formatCurrency(i.value, currency)}</span>), width: '9rem' },
  ];
}
