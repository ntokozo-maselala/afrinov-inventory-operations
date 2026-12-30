// Data to check (ADR-048): every default the workbook import applied because
// it could not know better (negative stock taken as 0, the first of two prices,
// an item put in "To be placed", a mapping row changed for the reviewer), kept
// until someone confirms it was right or puts it right. Each says where it was
// in the workbook and links to the screen that fixes it; closing one is once,
// with an optional note, and who and when are kept. Whoever sets prices sees
// the price kinds alone (F22-2); anyone else is told they have no access.
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Button } from '../components/Button';
import { Field, Select, Textarea } from '../components/Field';
import { Modal } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { NoAccess } from '../components/NoAccess';
import { Alert } from '../components/Alert';
import { usePermissions } from '../hooks/usePermissions';
import { Badge } from '../components/Badge';
import { useToast } from '../components/Toast';
import { api, isApiError } from '../api/client';
import { errorToast } from '../lib/errorPresentation';
import { formatDateTime, formatNumber } from '../lib/format';

type Status = 'OPEN' | 'CONFIRMED' | 'FIXED';
const STATUSES: Status[] = ['OPEN', 'CONFIRMED', 'FIXED'];
const STATUS_LABELS: Record<Status, string> = { OPEN: 'To check', CONFIRMED: 'Confirmed', FIXED: 'Fixed' };
/** The most the API sends at once; more than this, and the page says so. */
export const LIST_LIMIT = 1000;

export interface DataException {
  id: string;
  kind: string;
  /** The dry run's words for the kind: what was found, and what to do about it. */
  title: string;
  resolution: string;
  status: Status;
  detail: string;
  sheet: string | null;
  row: number | null;
  productId: string | null;
  itemName: string | null;
  material: { id: string; sku: string; name: string } | null;
  location: { id: string; name: string } | null;
  createdAt: string;
  resolvedAt: string | null;
  resolvedBy: { id: string; name: string } | null;
  resolutionNote: string | null;
}

export interface DataExceptionSummary {
  open: number;
  confirmed: number;
  fixed: number;
  /** Every kind the reader sees, in the order to work through them, with its count in each status. */
  kinds: Array<{ kind: string; title: string; open: number; confirmed: number; fixed: number }>;
  openByKind: Array<{ kind: string; title: string; open: number }>;
}

const countIn = (k: { open: number; confirmed: number; fixed: number }, s: Status) => (s === 'OPEN' ? k.open : s === 'CONFIRMED' ? k.confirmed : k.fixed);

/** A location's own entry on Locations: found by name, with its form open for whoever edits (F22-8). */
export const locationLink = (l: { id: string; name: string }) => `/locations?q=${encodeURIComponent(l.name)}&edit=${encodeURIComponent(l.id)}`;

/** The screen that puts a kind right, beyond the item itself. */
export function fixLink(
  e: Pick<DataException, 'kind' | 'sheet' | 'material'> & { location?: DataException['location'] },
  can: { setPrice?: boolean } = {},
): { to: string; label: string } | null {
  switch (e.kind) {
    case 'NEGATIVE_STOCK':
    case 'STOCK_MISMATCH':
      return { to: '/stock/count', label: 'Count stock' };
    case 'TOOL_COUNT_BLANK':
    case 'TOOL_CHECKED_OUT':
      return { to: '/tools', label: 'Open Tools' };
    case 'ITEM_TO_BE_PLACED':
      // Moved to its shelf by a transfer on Stock (F22-3).
      if (e.material) return { to: `/stock?q=${encodeURIComponent(e.material.sku)}&transfer=${encodeURIComponent(e.material.id)}`, label: 'Transfer it' };
      return { to: '/stock', label: 'Open Stock' };
    case 'MISSING_UNIT_PRICE':
    case 'PRICE_CONFLICT':
      // The item's price, opened at once for whoever may set it (F22-2).
      if (e.material) return can.setPrice ? { to: `/materials/${e.material.id}?price=1`, label: 'Set price' } : { to: `/materials/${e.material.id}`, label: 'Open the item' };
      return null;
    case 'RACK_WITHOUT_ROOM':
      return e.location ? { to: locationLink(e.location), label: 'Open the rack' } : { to: '/locations', label: 'Open Locations' };
    case 'MASTER_DATA_NOT_LISTED':
      if (/project/i.test(e.sheet ?? '')) return { to: '/projects', label: 'Open Projects' };
      if (/supplier/i.test(e.sheet ?? '')) return { to: '/suppliers', label: 'Open Suppliers' };
      return { to: '/recipients', label: 'Open Recipients' };
    default:
      if (e.material) return { to: `/materials/${e.material.id}`, label: 'Open the item' };
      // A note on the Locations sheet of the mapping file is about a place.
      if (e.location) return { to: locationLink(e.location), label: 'Open the location' };
      if (/location/i.test(e.sheet ?? '')) return { to: '/locations', label: 'Open Locations' };
      return null;
  }
}

/** Where it was in the workbook: "Consumables Main, row 30 · P-150". */
export function whereInWorkbook(e: Pick<DataException, 'sheet' | 'row' | 'productId'> & { material?: DataException['material'] }): string {
  const place = [e.sheet, e.row !== null && e.row > 0 ? `row ${e.row}` : null].filter(Boolean).join(', ');
  // A code that is only the item's SKU, already shown above it, isn't repeated (F22-11).
  const code = e.productId && e.material && e.productId.toUpperCase() === e.material.sku.toUpperCase() ? null : e.productId;
  return [place, code].filter(Boolean).join(' · ');
}

export function DataToCheck() {
  // The server refuses anyone else; say so here, rather than show filters over an error (F22-9).
  const { hasPermission } = usePermissions();
  if (!hasPermission('dataChecks:view')) return <NoAccess title="Data to check" action="see what the workbook import left to check" section={{ label: 'Dashboard', to: '/' }} />;
  return <Checks pricesOnly={!hasPermission('dataChecks:manage')} canSetPrice={hasPermission('materials:cost')} />;
}

function Checks({ pricesOnly, canSetPrice }: { pricesOnly: boolean; canSetPrice: boolean }) {
  const [params, setParams] = useSearchParams();
  const status = (STATUSES as string[]).includes(params.get('status') ?? '') ? (params.get('status') as Status) : 'OPEN';
  const kind = params.get('kind') ?? '';
  const choose = (next: { status?: Status; kind?: string }) => {
    const p = new URLSearchParams(params);
    if (next.status !== undefined) { p.set('status', next.status); p.delete('kind'); }
    if (next.kind !== undefined) { if (next.kind) p.set('kind', next.kind); else p.delete('kind'); }
    setParams(p, { replace: true });
  };

  const summary = useApi<DataExceptionSummary>('/data-exceptions/summary');
  // A kind from a link is checked against the kinds first (F22-6): one this page
  // doesn't know is set aside, with a word, and every kind is shown. Until the
  // kinds are known the list waits, unless they could not be loaded.
  const known = summary.data?.kinds;
  const unknownKind = !!kind && !!known && !known.some((k) => k.kind === kind);
  const shownKind = unknownKind ? '' : kind;
  const listPath = kind && !known && !summary.error ? null
    : `/data-exceptions?status=${status}${shownKind ? `&kind=${encodeURIComponent(shownKind)}` : ''}&limit=${LIST_LIMIT}`;
  const list = useApi<DataException[]>(listPath);
  const toast = useToast();
  const [closing, setClosing] = useState<{ row: DataException; as: 'CONFIRMED' | 'FIXED' } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  // One table per kind, in the order the API sends them, each with the dry run's advice.
  const groups = useMemo(() => {
    const byKind = new Map<string, DataException[]>();
    for (const r of list.data ?? []) byKind.set(r.kind, [...(byKind.get(r.kind) ?? []), r]);
    return [...byKind.values()];
  }, [list.data]);

  async function close() {
    if (!closing) return;
    setBusy(true);
    try {
      await api.patch(`/data-exceptions/${closing.row.id}`, { status: closing.as, ...(note.trim() ? { note: note.trim() } : {}) });
      toast.success(closing.as === 'FIXED' ? 'Marked fixed' : 'Confirmed', closing.row.material ? `${closing.row.material.sku}: ${closing.row.title}` : closing.row.title);
      setClosing(null);
      setNote('');
      list.reload();
      summary.reload();
    } catch (err) {
      const { title, description } = errorToast(err);
      // Closed by someone else first: what they said stands, and the note typed here isn't kept (F22-5).
      const noteLost = note.trim() && isApiError(err) && err.code === 'INVALID_STATE';
      toast.error(title, noteLost ? `${description} Your note was not saved.` : description);
      // Closed by someone else, or gone: nothing left to close here.
      if (isApiError(err) && (err.code === 'INVALID_STATE' || err.code === 'NOT_FOUND')) { setClosing(null); setNote(''); }
      // Show the list as it is now.
      list.reload();
      summary.reload();
    } finally {
      setBusy(false);
    }
  }

  const columns: DataTableColumn<DataException>[] = [
    {
      key: 'what', header: 'Item or place',
      render: (r) => (
        <div>
          {r.material
            ? <Link to={`/materials/${r.material.id}`} className="btn-link font-medium">{r.material.sku}</Link>
            : r.location ? <Link to={locationLink(r.location)} className="btn-link font-medium">{r.location.name}</Link> : <span className="font-medium">{r.itemName ?? '—'}</span>}
          {r.material && <div className="text-xs text-surface-500">{r.material.name}</div>}
          {whereInWorkbook(r) && <div className="text-meta">{whereInWorkbook(r)}</div>}
        </div>
      ),
    },
    { key: 'detail', header: 'What was found', render: (r) => <span className="text-sm">{r.detail}</span> },
    {
      key: 'act', header: '', align: 'right',
      render: (r) => {
        const fix = fixLink(r, { setPrice: canSetPrice });
        if (r.status !== 'OPEN') {
          return (
            <div className="text-right">
              <Badge tone={r.status === 'FIXED' ? 'success' : 'neutral'}>{STATUS_LABELS[r.status]}</Badge>
              <div className="text-meta">{r.resolvedBy?.name ?? 'Someone'}{r.resolvedAt ? `, ${formatDateTime(r.resolvedAt)}` : ''}</div>
              {r.resolutionNote && <div className="text-xs text-surface-600">{r.resolutionNote}</div>}
            </div>
          );
        }
        return (
          <div className="flex justify-end flex-wrap gap-2">
            {fix && <Link to={fix.to} className="btn-link text-sm self-center">{fix.label}</Link>}
            <Button size="sm" variant="ghost" onClick={() => { setNote(''); setClosing({ row: r, as: 'CONFIRMED' }); }}>Confirm</Button>
            <Button size="sm" variant="primary" onClick={() => { setNote(''); setClosing({ row: r, as: 'FIXED' }); }}>Mark fixed</Button>
          </div>
        );
      },
    },
  ];

  const counts = summary.data;
  // How many there are of what is shown, to say when the list stops short of them.
  const chosen = shownKind ? counts?.kinds.find((k) => k.kind === shownKind) : undefined;
  const total = counts
    ? shownKind ? (chosen ? countIn(chosen, status) : 0) : countIn(counts, status)
    : null;
  const shown = list.data?.length ?? 0;
  // The kinds with any in the status shown, on every view (F22-7); the chosen
  // kind stays on the list even once none is left, so it can be cleared.
  const kindOptions = (counts?.kinds ?? []).filter((k) => countIn(k, status) > 0 || k.kind === shownKind);
  return (
    <div>
      <PageHeader
        title="Data to check"
        description={pricesOnly
          ? 'Prices the workbook import could not settle. Set the price on the item, then mark it fixed; or confirm the price the import took.'
          : 'What the workbook import could not know, and took a default for. Confirm a default that was right, or put it right on the screen named and mark it fixed.'}
        breadcrumb={[{ label: 'Operations' }, { label: 'Data to check' }]}
        actions={(
          <div className="flex flex-wrap gap-3">
            <Field label="Show" htmlFor="dx-status" className="min-w-40">
              <Select id="dx-status" value={status} onChange={(e) => choose({ status: e.target.value as Status })}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}{counts ? ` (${formatNumber(countIn(counts, s))})` : ''}
                  </option>
                ))}
              </Select>
            </Field>
            {(kindOptions.length > 1 || !!shownKind) && (
              <Field label="Kind" htmlFor="dx-kind" className="min-w-56">
                <Select id="dx-kind" value={shownKind} onChange={(e) => choose({ kind: e.target.value })}>
                  <option value="">All kinds</option>
                  {kindOptions.map((k) => <option key={k.kind} value={k.kind}>{k.title} ({formatNumber(countIn(k, status))})</option>)}
                </Select>
              </Field>
            )}
          </div>
        )}
      />
      {unknownKind && (
        <Alert tone="info" className="mb-4" title="The link asked for a kind of check this page doesn't know, so every kind is shown." />
      )}
      {list.stale && <StaleDataNotice error={list.error} onRetry={list.reload} />}
      {total !== null && shown >= LIST_LIMIT && total > shown && (
        <p role="status" className="text-sm text-surface-600 mb-4">
          Showing the first {formatNumber(shown)} of {formatNumber(total)}. {status !== 'OPEN' ? 'Closed ones are listed by kind and workbook row; the rest stay recorded but are not shown here.' : shownKind ? 'Close some to see the rest.' : 'Choose a kind to see the rest, or close some first.'}
        </p>
      )}
      {list.error && !list.stale
        ? <ErrorState error={list.error} onRetry={list.reload} />
        : (list.loading || !listPath) && !list.data
          ? <DataTable ariaLabel="Data to check" columns={columns} rows={[]} rowKey={(r) => r.id} isLoading />
          : groups.length === 0
            ? shownKind
              ? <EmptyState
                  title={status === 'OPEN' ? 'Nothing of this kind to check' : `Nothing of this kind ${STATUS_LABELS[status].toLowerCase()} yet`}
                  description={status === 'OPEN' ? 'Every one of this kind has been confirmed or fixed.' : undefined}
                  action={<Button variant="secondary" onClick={() => choose({ kind: '' })}>Show all kinds</Button>}
                />
              : <EmptyState title={status === 'OPEN' ? 'Nothing to check' : `Nothing ${STATUS_LABELS[status].toLowerCase()} yet`} description={status === 'OPEN' ? 'Every default the import applied has been confirmed or fixed.' : undefined} />
            : groups.map((rows) => (
              <section key={rows[0]!.kind} className="mb-8" aria-label={rows[0]!.title}>
                <h2 className="text-h2 text-surface-900">{rows[0]!.title} <span className="text-surface-500 font-normal">({formatNumber(rows.length)})</span></h2>
                {rows[0]!.resolution && <p className="text-sm text-surface-500 mt-0.5 mb-3">{rows[0]!.resolution}</p>}
                <DataTable ariaLabel={rows[0]!.title} columns={columns} rows={rows} rowKey={(r) => r.id} />
              </section>
            ))}

      <Modal
        open={!!closing}
        onClose={() => setClosing(null)}
        title={closing?.as === 'FIXED' ? 'Mark this fixed?' : 'Confirm this default?'}
        size="md"
        footer={(
          <>
            <Button variant="ghost" onClick={() => setClosing(null)} disabled={busy}>Cancel</Button>
            <Button variant="primary" onClick={close} loading={busy}>{closing?.as === 'FIXED' ? 'Mark fixed' : 'Confirm'}</Button>
          </>
        )}
      >
        {closing && (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="font-medium">{closing.row.title}</span>
              {closing.row.material ? ` · ${closing.row.material.sku}` : ''}: {closing.row.detail}
            </p>
            <p className="text-sm text-surface-600">
              {closing.as === 'FIXED'
                ? 'Use this once it has been put right on its own screen. It leaves the list, with your name and today\'s date.'
                : 'Use this when the default the import took was right. It leaves the list, with your name and today\'s date.'}
            </p>
            <Field label="Note" htmlFor="dx-note" help="Optional. What was found or done, for whoever looks later.">
              <Textarea id="dx-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
