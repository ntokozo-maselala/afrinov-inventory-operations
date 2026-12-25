// Stock status: every item's stock on hand (all locations) against its
// Required Stock, graded URGENT / WARNING / OK as the stock workbook's
// URGENCY column does, with the re-order quantity. GET /reports/stock-status.
// The bands are settings (Settings → Inventory).
//
// What is on approved Stores orders is still to come: shown as On order, with
// each order and when it is due, and taken off the re-order quantity, so what
// is already coming isn't ordered twice. Needs re-ordering lists what is still
// short after it; Short, on order and Overdue orders are what to chase.
//
// A buyer ticks items and chooses Order these: a new purchase order opens
// with them filled in, from their last supplier. Items from other suppliers
// stay ticked for the next order.
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { PROCUREMENT_ENABLED } from '../config/features';
import { useApi } from '../hooks/useApi';
import type { StockState } from '../api/types';
import { useStatusBands } from '../hooks/useStatusBands';
import { useIsAdmin, usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Field, Select } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Alert } from '../components/Alert';
import { Icon } from '../components/Icon';
import { StockStatusBadge } from '../components/StockStatusBadge';
import { formatDate, formatQuantityText } from '../lib/format';
import { needsAttention, percentText, type StockStatus as Status } from '../lib/stockStatus';
import { matchesWords } from '../lib/wordSearch';
import { saDay } from '../lib/dates';
import { NoAccess } from '../components/NoAccess';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';
import { DownloadMenu } from '../components/DownloadMenu';
import { downloadReorderList, downloadReorderListPdf } from '../api/exportReorderList';
import { STORES_CATEGORIES } from '../lib/categories';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { orderPath } from '../lib/orderKind';
import { todayInSouthAfrica } from '../lib/rfq';

/** One item, as GET /reports/stock-status returns it. */
export interface StockStatusItem {
  materialId: string;
  sku: string;
  name: string;
  category: string;
  unitOfMeasure: string;
  requiredStock: string;
  onHand: string;
  /** Tools: out on loan, still owned; the status counts it with what is on hand. */
  onLoan?: string;
  /** Held for projects, across every location: not part of on hand. */
  heldForProjects?: string;
  /** Where the item stands, from all its stock lines. */
  stockState?: StockState;
  /** Still to come on approved Stores orders. */
  onOrder?: string;
  /** The Stores orders it is on, soonest due first. */
  orders?: OnOrderLine[];
  /** On Stores orders waiting for approval: shown, never taken off the re-order quantity. */
  awaitingApproval?: string;
  /** Those orders, soonest due first. */
  awaitingOrders?: OnOrderLine[];
  percentOfRequired: number | null;
  status: Status;
  /** Required Stock less what is owned and what is on order. */
  reorderQuantity: string;
  unitCost: string | null;
  locations: Array<{ locationId: string; locationName: string; quantity: string }>;
  /** The supplier of the latest posted goods receipt with this item. */
  lastSupplier: { id: string; name: string; receivedAt: string } | null;
  /** Projects material: its project (Stock status itself lists Stores only). */
  projectNumber?: string | null;
  project?: { name: string | null; status: string } | null;
}

/** One Stores order line still to come in; the order is null for someone who can't open Stores orders. */
export interface OnOrderLine { purchaseOrderId: string | null; number: string | null; outstanding: string; dueDate: string | null }

/** Its orders due before today, still to come. */
const overdueOrders = (r: StockStatusItem, today: string) => (r.orders ?? []).filter((o) => o.dueDate !== null && o.dueDate < today);

const VIEWS: Array<{ value: string; label: string; procurement?: boolean }> = [
  // Short even after what is on order.
  { value: 'attention', label: 'Needs re-ordering' },
  // Short, but on order: to chase, not to order again.
  { value: 'on-order', label: 'Short, on order', procurement: true },
  // Anything on an approved Stores order still to come, whatever its status: in transit.
  { value: 'pending', label: 'Pending orders (in transit)', procurement: true },
  { value: 'overdue', label: 'Overdue orders', procurement: true },
  { value: 'URGENT', label: 'Urgent' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'OK', label: 'OK' },
  { value: 'NOT_SET', label: 'No Required Stock set' },
  // Nothing on hand anywhere: the Dashboard's Out of stock card opens this.
  { value: 'out', label: 'Out of stock' },
  { value: 'all', label: 'All items' },
];

const TICKED_KEY = 'stockStatus.toOrder';

function readTicked(): string[] {
  try { return JSON.parse(sessionStorage.getItem(TICKED_KEY) ?? '[]') as string[]; } catch { return []; }
}
function saveTicked(ids: string[]) {
  try { sessionStorage.setItem(TICKED_KEY, JSON.stringify(ids)); } catch { /* the ticks just aren't kept */ }
}

/** The ticked items grouped by their last supplier; items never delivered have none. */
interface SupplierGroup { supplierId: string | null; name: string; items: StockStatusItem[] }
function bySupplier(items: StockStatusItem[]): SupplierGroup[] {
  const groups = new Map<string, SupplierGroup>();
  for (const r of items) {
    const key = r.lastSupplier?.id ?? '';
    const g = groups.get(key) ?? { supplierId: r.lastSupplier?.id ?? null, name: r.lastSupplier?.name ?? 'No supplier yet', items: [] };
    g.items.push(r);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => (a.supplierId === null ? 1 : b.supplierId === null ? -1 : a.name.localeCompare(b.name)));
}

/** The day a delivery came in, in South Africa, as the app writes dates: 25 Dec 2026 (F13-9). */
const deliveredOn = (at: string) => formatDate(`${saDay(new Date(at))}T12:00:00`);

/** What the page searches: the code, the name and where it is kept. */
const searchText = (r: StockStatusItem) => `${r.sku} ${r.name} ${r.locations.map((l) => l.locationName).join(' ')}`;

export function StockStatus() {
  // GET /reports/stock-status needs view:reports: someone without it is told so, and nothing is read (F13-8).
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Stock status" action="see stock status" section={reportsFallback(roles)} />;
  }
  return <StockStatusPage />;
}

function StockStatusPage() {
  const items = useApi<StockStatusItem[]>('/reports/stock-status');
  const navigate = useNavigate();
  const { hasPermission } = usePermissions();
  // The re-order list is Stores stock, ordered by the store (Stores ordering roadmap).
  const canOrder = PROCUREMENT_ENABLED && hasPermission('stores:order');
  // Opens the orders as the order pages allow: whoever orders or signs Stores orders (F13-5).
  const canOpen = hasPermission('stores:view');
  // Kept for this tab, so the items left after one order are still ticked on return.
  const [tickedIds, setTickedIds] = useState<string[]>(() => (canOrder ? readTicked() : []));
  const [choosing, setChoosing] = useState<SupplierGroup[] | null>(null);
  function setTicked(ids: string[]) { setTickedIds(ids); saveTicked(ids); }
  const ticked = (items.data ?? []).filter((r) => tickedIds.includes(r.materialId));

  function orderFrom(group: SupplierGroup) {
    const ids = group.items.map((r) => r.materialId);
    setTicked(tickedIds.filter((id) => !ids.includes(id)));
    const qs = new URLSearchParams({ ...(group.supplierId ? { supplierId: group.supplierId } : {}), materialIds: ids.join(',') });
    navigate(`/stock/orders/new?${qs.toString()}`);
  }
  function orderTicked() {
    const groups = bySupplier(ticked);
    if (groups.length === 1) orderFrom(groups[0]!);
    else setChoosing(groups);
  }
  const bands = useStatusBands();
  const isAdmin = useIsAdmin();
  const [q, setQ] = useState('');
  const [params] = useSearchParams();
  const views = VIEWS.filter((v) => PROCUREMENT_ENABLED || !v.procurement);
  const [view, setView] = useState(() => (views.some((v) => v.value === params.get('view')) ? params.get('view')! : 'attention'));
  const today = todayInSouthAfrica();
  const [category, setCategory] = useState('');

  // The category and the search narrow everything on the page, the cards with the table (F13-6); Show picks among them.
  const inScope = useMemo(
    () => (items.data ?? []).filter((r) => (!category || r.category === category) && matchesWords(searchText(r), q)),
    [items.data, category, q],
  );
  const counts = useMemo(() => {
    const c: Record<Status, number> = { URGENT: 0, WARNING: 0, OK: 0, NOT_SET: 0 };
    for (const r of inScope) c[r.status]++;
    return c;
  }, [inScope]);

  // What the download would hold: the items still to order after what is on order, in the chosen category if one is.
  const toReorder = (items.data ?? []).filter((r) => needsAttention(r.status) && num(r.reorderQuantity) > 0 && (!category || r.category === category)).length;

  const filtered = useMemo(() => {
    return inScope.filter((r) => {
      if (view === 'attention' && !(needsAttention(r.status) && num(r.reorderQuantity) > 0)) return false;
      if (view === 'on-order' && !(needsAttention(r.status) && num(r.onOrder) > 0)) return false;
      if (view === 'pending' && !(num(r.onOrder) > 0)) return false;
      if (view === 'overdue' && overdueOrders(r, today).length === 0) return false;
      if (view === 'out' && num(r.onHand) > 0) return false;
      if (!['attention', 'on-order', 'pending', 'overdue', 'all', 'out'].includes(view) && r.status !== view) return false;
      return true;
    });
  }, [inScope, view, today]);

  return (
    <div>
      <PageHeader
        title="Stock status"
        description={(
          <>
            Each item&apos;s stock on hand, across all locations, against its Required Stock: urgent below {bands.urgentBelowPercent}%,
            warning below {bands.warningBelowPercent}%, as the stock workbook&apos;s URGENCY column. The bands are
            under {isAdmin ? <Link to="/settings/inventory" className="btn-link">Settings → Inventory</Link> : 'Settings → Inventory'}.
          </>
        )}
        // Ordering is from the ticked items (Order these); receiving is on Receive stock and new orders on Order stock.
        actions={(
          <DownloadMenu
            label="Download re-order list"
            onDownload={(format) => (format === 'pdf' ? downloadReorderListPdf : downloadReorderList)(category || undefined)}
            disabled={!items.data || toReorder === 0}
          />
        )}
      />

      {items.data && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4" aria-label="Items by status">
          {([['URGENT', 'Urgent', 'text-danger-600'], ['WARNING', 'Warning', 'text-warning-600'], ['OK', 'OK', 'text-success-600'], ['NOT_SET', 'Not set', 'text-surface-600']] as const).map(([s, label, tone]) => (
            <button
              key={s}
              type="button"
              onClick={() => setView(s)}
              className={`surface-card p-3 text-left hover:border-brand-300 ${view === s ? 'border-brand-500' : ''}`}
            >
              <div className={`text-2xl font-semibold ${tone}`}>{counts[s]}</div>
              <div className="text-sm text-surface-600">{label}</div>
            </button>
          ))}
        </div>
      )}

      <FilterBar
        onClear={q || view !== 'attention' || category ? () => { setQ(''); setView('attention'); setCategory(''); } : undefined}
        count={items.loading ? 'Loading…' : `${filtered.length} of ${items.data?.length ?? 0}`}
      >
        <SearchField id="ss-search" value={q} onChange={setQ} placeholder="Item, code or location…" />
        <Field label="Show" htmlFor="ss-view" className={FILTER_WIDTH}>
          <Select id="ss-view" value={view} onChange={(e) => setView(e.target.value)}>
            {views.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
          </Select>
        </Field>
        <Field label="Category" htmlFor="ss-category" className={FILTER_WIDTH}>
          <Select id="ss-category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {STORES_CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      {view === 'NOT_SET' && counts.NOT_SET > 0 && (
        <Alert tone="info" title="These items cannot be graded" className="mb-4">
          They have no Required Stock, so there is nothing to compare their stock on hand with. Open an item to set it, or see them
          all on <Link to="/materials?view=no-required" className="btn-link">Materials</Link>.
        </Alert>
      )}

      {canOrder && ticked.length > 0 && (
        <div className="surface-card p-3 mb-4 flex flex-wrap items-center justify-between gap-2" role="region" aria-label="Items to order">
          <span className="text-sm text-surface-700">
            {ticked.length} item{ticked.length === 1 ? '' : 's'} ticked to order
            <button type="button" className="btn-link ml-3" onClick={() => setTicked([])}>Untick all</button>
          </span>
          <Button variant="primary" size="sm" leadingIcon={<Icon.Cart size={14} />} onClick={orderTicked}>Order these</Button>
        </div>
      )}

      {items.error && !items.stale && <ErrorState error={items.error} onRetry={items.reload} />}
      {items.stale && <StaleDataNotice error={items.error} onRetry={items.reload} />}

      {(!items.error || items.stale) && (
        <DataTable
          ariaLabel="Stock status"
          isLoading={items.loading}
          rowKey={(r) => r.materialId}
          rows={filtered}
          columns={columnsFor(canOrder, canOpen, filtered, tickedIds, setTicked, today)}
          emptyState={
            <EmptyState
              title={EMPTY_TITLE[view] ?? 'No items match'}
              description={view === 'attention'
                ? `Every item with a Required Stock has at least ${bands.warningBelowPercent}% of it on hand${PROCUREMENT_ENABLED ? ', or enough on order' : ''}.`
                : view === 'on-order' ? 'Nothing short is on an approved Stores order.'
                  : view === 'pending' ? 'No approved Stores order has anything still to come.'
                  : view === 'overdue' ? 'Every Stores order still to come is due today or later.' : 'Try another filter.'}
            />
          }
        />
      )}

      {choosing && (
        <Modal
          open onClose={() => setChoosing(null)} title="Which supplier?" size="md"
          description="One purchase order is to one supplier. The ticked items were last delivered by these; the rest stay ticked for the next order."
          footer={<Button variant="ghost" onClick={() => setChoosing(null)}>Cancel</Button>}
        >
          <ul className="space-y-2">
            {choosing.map((g) => (
              <li key={g.supplierId ?? 'none'}>
                <button type="button" className="btn-secondary w-full justify-between" onClick={() => { setChoosing(null); orderFrom(g); }}>
                  <span>{g.name}</span>
                  <span className="text-meta">{g.items.length} item{g.items.length === 1 ? '' : 's'}: {g.items.map((r) => r.sku).join(', ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </div>
  );
}

const EMPTY_TITLE: Record<string, string> = {
  attention: 'Nothing needs re-ordering', 'on-order': 'Nothing short is on order', pending: 'Nothing is on order', overdue: 'No overdue orders',
};

/** The table's columns: the tick when the user orders, and On order after On hand when procurement is on. */
function columnsFor(
  canOrder: boolean, canOpen: boolean, shown: StockStatusItem[], tickedIds: string[], setTicked: (ids: string[]) => void, today: string,
): DataTableColumn<StockStatusItem>[] {
  const cols = PROCUREMENT_ENABLED
    ? COLUMNS.flatMap((c) => (c.key === 'onHand' ? [c, onOrderColumn(canOpen, today)] : [c]))
    : COLUMNS;
  return canOrder ? [tickColumn(shown, tickedIds, setTicked), ...cols] : cols;
}

/** An order's name: its number, as a link for whoever can open it, else "An order". */
function orderName(o: OnOrderLine, canOpen: boolean) {
  if (o.number === null || o.purchaseOrderId === null) return 'An order';
  return canOpen ? <Link to={orderPath({ id: o.purchaseOrderId, projectNumber: null })} className="btn-link">{o.number}</Link> : o.number;
}

/**
 * What is still to come, and on which orders, when due; an order past its date is flagged.
 * Orders waiting for approval follow, so the item isn't ordered twice; they aren't counted (F13-4).
 */
function onOrderColumn(canOpen: boolean, today: string): DataTableColumn<StockStatusItem> {
  return {
    key: 'onOrder',
    header: 'On order',
    align: 'right',
    className: 'text-num',
    render: (r) => {
      const orders = r.orders ?? [];
      const waiting = r.awaitingOrders ?? [];
      if (orders.length === 0 && waiting.length === 0) return <span className="text-surface-400">—</span>;
      return (
        <div>
          {orders.length > 0 ? <Qty value={r.onOrder ?? '0'} unit={r.unitOfMeasure} /> : <span className="text-surface-400">—</span>}
          {orders.map((o, i) => {
            const late = o.dueDate !== null && o.dueDate < today;
            return (
              // By position: one order can have two lines of the item due the same day (Qodo, PR #134).
              <div key={i} className={`text-xs ${late ? 'text-danger-600 font-medium' : 'text-surface-500'}`}>
                {orderName(o, canOpen)}
                {orders.length > 1 && ` · ${formatQuantityText(o.outstanding)} ${r.unitOfMeasure}`}
                {o.dueDate && ` · ${late ? 'overdue, was due' : 'due'} ${formatDate(o.dueDate)}`}
              </div>
            );
          })}
          {waiting.map((o, i) => (
            <div key={`w${i}`} className="text-xs text-warning-700 font-medium">
              {orderName(o, canOpen)} · {formatQuantityText(o.outstanding)} {r.unitOfMeasure} waiting approval
            </div>
          ))}
        </div>
      );
    },
    width: '12rem',
  };
}

/** A tick per row, and one in the heading for every row shown. */
function tickColumn(shown: StockStatusItem[], tickedIds: string[], setTicked: (ids: string[]) => void): DataTableColumn<StockStatusItem> {
  const allShown = shown.length > 0 && shown.every((r) => tickedIds.includes(r.materialId));
  return {
    key: 'tick',
    width: '2.5rem',
    header: (
      <input
        type="checkbox" aria-label="Tick every item shown" checked={allShown}
        onChange={() => setTicked(allShown
          ? tickedIds.filter((id) => !shown.some((r) => r.materialId === id))
          : [...new Set([...tickedIds, ...shown.map((r) => r.materialId)])])}
      />
    ),
    render: (r) => (
      <input
        type="checkbox" aria-label={`Order ${r.sku}`} checked={tickedIds.includes(r.materialId)}
        onChange={(e) => setTicked(e.target.checked ? [...tickedIds, r.materialId] : tickedIds.filter((id) => id !== r.materialId))}
      />
    ),
  };
}

const num = (s: string | null | undefined) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
};

/**
 * A quantity with its unit: the figure in the figure font, the unit in the text font, so a litre's "l" never
 * reads as a "1" (F13-1), and every quantity says what it counts (F13-2). The figure is formatted from its
 * digits, so none is lost.
 */
function Qty({ value, unit, strong = false }: { value: string; unit: string; strong?: boolean }) {
  return (
    <span className="whitespace-nowrap">
      <span className={`font-mono${strong ? ' font-medium' : ''}`}>{formatQuantityText(value)}</span>{' '}
      <span className="font-sans text-xs text-surface-500">{unit}</span>
    </span>
  );
}

const COLUMNS: DataTableColumn<StockStatusItem>[] = [
  {
    key: 'item',
    header: 'Item',
    render: (r) => (
      <div>
        <Link to={`/materials/${r.materialId}`} className="btn-link">{r.name}</Link>
        <div className="text-xs text-surface-500 font-mono">{r.sku}</div>
      </div>
    ),
  },
  {
    key: 'locations',
    header: 'Where',
    render: (r) => r.locations.length === 0
      ? <span className="text-surface-400">None on hand</span>
      : <span className="text-sm text-surface-700">{r.locations.map((l) => `${l.locationName} (${formatQuantityText(l.quantity)} ${r.unitOfMeasure})`).join(', ')}</span>,
  },
  {
    key: 'onHand',
    header: 'On hand',
    align: 'right',
    className: 'text-num',
    render: (r) => (
      <div>
        <Qty value={r.onHand} unit={r.unitOfMeasure} />
        {num(r.onLoan ?? '0') > 0 && <div className="text-xs text-surface-500">+{formatQuantityText(r.onLoan!)} {r.unitOfMeasure} checked out</div>}
      </div>
    ),
    width: '8rem',
  },
  {
    key: 'required',
    header: 'Required',
    align: 'right',
    className: 'text-num',
    render: (r) => num(r.requiredStock) > 0
      ? <Qty value={r.requiredStock} unit={r.unitOfMeasure} />
      : <span className="text-surface-400">—</span>,
    width: '7rem',
  },
  {
    key: 'percent',
    header: '% of required',
    align: 'right',
    className: 'text-num',
    render: (r) => r.percentOfRequired === null
      ? <span className="text-surface-400">—</span>
      : <span className="font-mono">{percentText(r.percentOfRequired)}</span>,
    width: '8rem',
  },
  {
    key: 'status',
    header: 'Status',
    render: (r) => (
      <StockStatusBadge
        status={r.status} percent={r.percentOfRequired}
        onLoan={num(r.onLoan ?? '0') > 0 ? `${formatQuantityText(r.onLoan!)} ${r.unitOfMeasure}` : null}
      />
    ),
    width: '7rem',
  },
  {
    key: 'supplier',
    header: 'Last supplier',
    render: (r) => r.lastSupplier
      ? <span className="text-sm text-surface-700" title={`Last delivered ${deliveredOn(r.lastSupplier.receivedAt)}`}>{r.lastSupplier.name}</span>
      : <span className="text-surface-400">—</span>,
  },
  {
    key: 'reorder',
    header: 'Re-order qty',
    align: 'right',
    className: 'text-num',
    render: (r) => num(r.reorderQuantity) > 0
      ? <Qty value={r.reorderQuantity} unit={r.unitOfMeasure} strong />
      : <span className="text-surface-400">—</span>,
    width: '8rem',
  },
];
