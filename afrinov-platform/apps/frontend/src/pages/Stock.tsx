import { useState } from 'react';
import { StockStatusBadge } from '../components/StockStatusBadge';
import { loanText } from '../lib/stockStatus';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Button } from '../components/Button';
import { Field, Select } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Drawer } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { RoleGuard } from '../components/RoleGuard';
import { usePermissions } from '../hooks/usePermissions';
import { formatNumber } from '../lib/format';
import { StockActionForm, type StockActionKind } from '../components/StockActionForm';
import { STORES_CATEGORIES, TOOLS_CATEGORY, categoryLabel, sectionOf } from '../lib/categories';
import type { CatalogueSummary, CurrentStockRow } from '../api/types';
import { balanceKey, isStoresStock } from '../lib/heldFor';
import { ProjectStockNotice } from '../components/LeftoversNotice';
import { locationLabel, type NamedLocation } from '../lib/locations';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { NoAccess } from '../components/NoAccess';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';


const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'URGENT', label: 'Urgent' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'OK', label: 'OK' },
  { value: 'NOT_SET', label: 'No Required Stock' },
  { value: 'out', label: 'None at this location' },
];

// How the lines are ordered: the server sends them in no order a person would choose.
const SORT_OPTIONS = [
  { value: '', label: 'SKU' },
  { value: 'name', label: 'Material' },
  { value: 'location', label: 'Location' },
  { value: 'onhand', label: 'On hand, lowest first' },
  { value: 'status', label: 'Status, most urgent first' },
];
const STATUS_ORDER: Record<string, number> = { URGENT: 0, WARNING: 1, OK: 2, NOT_SET: 3 };
/** Lines shown at a time; more on request, so a long store stays quick to read. */
export const STOCK_PAGE_SIZE = 100;

/**
 * Stock reads the stock report (view:reports). Someone who may not read it
 * (HR, a supervisor) is told so, instead of a list that can never fill.
 */
export function Stock() {
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Stock" action="see the store's stock" section={reportsFallback(roles)} />;
  }
  return <StockView />;
}

function StockView() {
  const stock = useApi<CurrentStockRow[]>('/reports/current-stock');
  // What Stock can't list: an item with no stock line has no row here (ADR-031).
  const summary = useApi<CatalogueSummary>('/materials/summary');
  // Which room each location stands in: for the Room filter and the Location column.
  const locations = useApi<Array<{ id: string; parentId?: string | null } & NamedLocation>>('/locations');
  // Other pages link here with ?q=, ?category= or ?status= (an item's page sends
  // its SKU). Stock is the store's: Stores items only. Project material goes from
  // the supplier straight to site, so it is never stock on hand; any still in the
  // store from before is listed by project above the table (Stores and
  // Procurement Separation Roadmap). An older ?section=PROJECTS link lands here too.
  const [params, setParams] = useSearchParams();
  // The address follows the filters, so a reload or a shared link shows what is on screen.
  const writeParams = (change: Record<string, string>) => setParams((p) => {
    const next = new URLSearchParams(p);
    for (const [key, value] of Object.entries(change)) {
      if (value) next.set(key, value); else next.delete(key);
    }
    return next;
  }, { replace: true });
  const changeQ = (value: string) => { setQ(value); setShown(STOCK_PAGE_SIZE); writeParams({ q: value }); };
  const changeCategory = (value: string) => { setCategory(value); setShown(STOCK_PAGE_SIZE); writeParams({ category: value }); };
  const changeStatus = (value: string) => { setStatus(value); setShown(STOCK_PAGE_SIZE); writeParams({ status: value }); };
  const sort = SORT_OPTIONS.some((o) => o.value === params.get('sort')) ? params.get('sort')! : '';
  const [shown, setShown] = useState(STOCK_PAGE_SIZE);
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [category, setCategory] = useState(() => (STORES_CATEGORIES.some((c) => c.value === params.get('category')) ? params.get('category')! : ''));
  const [status, setStatus] = useState(() => (STATUS_OPTIONS.some((o) => o.value === params.get('status')) ? params.get('status')! : ''));
  const [chosenAction, setAction] = useState<{ kind: StockActionKind; row: CurrentStockRow } | null>(null);
  const { hasPermission } = usePermissions();
  // A link with ?transfer=<item id> (Data to check's Item with no location, F22-3)
  // opens the transfer of that item's one Stores line, once the stock loads. Read
  // from the address as it is now, and taken out of it once the drawer closes.
  const transferAsked = params.get('transfer');
  const toast = useToast();

  // Rooms with locations inside them; a room's stock includes its racks'.
  const byId = new Map((locations.data ?? []).map((l) => [l.id, l]));
  const rooms = (locations.data ?? []).filter((l) => (locations.data ?? []).some((x) => x.parentId === l.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  // A room from a link stays in force, even one that no longer holds racks: while the
  // locations load the table waits, and if they fail it says so rather than show everything.
  const room = params.get('room') ?? '';
  const roomPending = !!room && !locations.data && !locations.error;
  const inRoom = (locationId: string) => locationId === room || byId.get(locationId)?.parentId === room;
  const placeOf = (r: CurrentStockRow) => { const l = byId.get(r.locationId); return l ? locationLabel(l) : r.locationName; };

  // The store's own stock: Transfer and Adjust move Stores stock, so stock held
  // for a project isn't listed here (Project Material Through the Store Roadmap).
  const stores = (stock.data ?? []).filter((r) => sectionOf(r.category) === 'STORES' && isStoresStock(r));
  const needle = q.trim().toLowerCase();
  // With stock alerts off the server grades nothing: say so, rather than let a status filter find nothing.
  const alertsOff = stores.length > 0 && stores.every((r) => r.stockStatus == null);
  const filtered = stores.filter((r) => {
    if (room && !inRoom(r.locationId)) return false;
    if (category && r.category !== category) return false;
    const qty = Number(r.quantity);
    if (status === 'out' && qty > 0) return false;
    if (status && status !== 'out' && !alertsOff && r.stockStatus !== status) return false;
    if (needle) {
      const hay = `${r.materialSku} ${r.materialName} ${placeOf(r)}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  }).sort(sortBy(sort, placeOf));
  const visible = filtered.slice(0, shown);
  const askedLines = transferAsked && hasPermission('inventory:transfer') ? stores.filter((r) => r.materialId === transferAsked) : [];
  const action = chosenAction ?? (askedLines.length === 1 ? { kind: 'transfer' as const, row: askedLines[0]! } : null);
  const closeAction = () => { setAction(null); if (transferAsked) writeParams({ transfer: '' }); };

  // A line is an item at a location, so an item in two places is two lines.
  const shownItems = new Set(filtered.map((r) => r.materialId));
  const shownTools = new Set(filtered.filter((r) => r.category === TOOLS_CATEGORY).map((r) => r.materialId));
  const lineCount = `${filtered.length} of ${stores.length} lines · ${plural(shownItems.size, 'item')}${shownTools.size > 0 ? `, ${plural(shownTools.size, 'tool')} among them` : ''}`;
  const neverReceived = summary.data?.states.NEVER_RECEIVED ?? 0;

  const activeFilters = (category ? 1 : 0) + (status ? 1 : 0) + (q ? 1 : 0) + (room ? 1 : 0);

  return (
    <div>
      <PageHeader
        title="Stock"
        description="The store's current on-hand quantities across all locations. Source of truth is the inventory transaction ledger. Project material goes straight to site, so it is not stock."
        // Receive, Issue, Return and Count are in the Store menu. On a phone the
        // menu folds into a drawer (below md), so the most frequent action stays
        // one tap away here.
        actions={
          <RoleGuard permission="inventory:issue">
            <Link to="/stock/issue" className="md:hidden">
              <Button variant="primary" size="sm" leadingIcon={<Icon.ArrowRight size={14} />}>Issue stock</Button>
            </Link>
          </RoleGuard>
        }
      />

      <ProjectStockNotice rows={stock.data ?? []} className="mb-4" />

      <FilterBar
        onClear={activeFilters > 0 ? () => { setQ(''); setCategory(''); setStatus(''); setShown(STOCK_PAGE_SIZE); writeParams({ q: '', category: '', status: '', room: '' }); } : undefined}
        count={stock.loading || roomPending ? 'Loading…' : lineCount}
      >
        <SearchField id="stock-search" value={q} onChange={changeQ} placeholder="SKU, material or location…" />
        {(rooms.length > 0 || room) && (
          <Field label="Room" htmlFor="stock-room" className={FILTER_WIDTH}>
            <Select id="stock-room" value={room} onChange={(e) => { setShown(STOCK_PAGE_SIZE); writeParams({ room: e.target.value }); }}>
              <option value="">All rooms</option>
              {rooms.map((r) => <option key={r.id} value={r.id}>{r.name} and its racks</option>)}
              {/* A linked room holding no racks, or not found: keep it shown, so it can be cleared. */}
              {room && !rooms.some((r) => r.id === room) && <option value={room}>{byId.get(room)?.name ?? (locations.data ? 'Unknown room' : 'Loading…')}</option>}
            </Select>
          </Field>
        )}
        <Field label="Category" htmlFor="stock-category" className={FILTER_WIDTH}>
          <Select id="stock-category" value={category} onChange={(e) => changeCategory(e.target.value)}>
            <option value="">All categories</option>
            {STORES_CATEGORIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="Status" htmlFor="stock-status" className={FILTER_WIDTH} help={alertsOff ? 'Stock alerts are off in Settings, so no status is shown.' : undefined}>
          <Select id="stock-status" value={status} onChange={(e) => changeStatus(e.target.value)}>
            {STATUS_OPTIONS.filter((o) => !alertsOff || o.value === '' || o.value === 'out').map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="Sort by" htmlFor="stock-sort" className={FILTER_WIDTH}>
          <Select id="stock-sort" value={sort} onChange={(e) => { setShown(STOCK_PAGE_SIZE); writeParams({ sort: e.target.value }); }}>
            {SORT_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      {neverReceived > 0 && (
        <p className="text-sm text-surface-500 mb-3">
          <Link to="/materials?stock=never" className="btn-link">{plural(neverReceived, 'item')}</Link> never received, so not listed here.
        </p>
      )}

      {stock.error && !stock.stale && <ErrorState error={stock.error} onRetry={stock.reload} />}
      {stock.stale && <StaleDataNotice error={stock.error} onRetry={stock.reload} />}
      {!stock.error && locations.error && !locations.stale && <ErrorState title="Rooms could not be loaded" error={locations.error} onRetry={locations.reload} />}
      {!stock.error && locations.stale && <StaleDataNotice error={locations.error} onRetry={locations.reload} label="Rooms could not be refreshed" />}

      {(!stock.error || stock.stale) && !(room && locations.error && !locations.stale) && (
        <DataTable<CurrentStockRow>
          ariaLabel="Stock lines"
          isLoading={stock.loading || roomPending}
          rowKey={balanceKey}
          rows={visible}
          columns={columns({ placeOf, onAction: (kind, row) => setAction({ kind, row }), canTransfer: hasPermission('inventory:transfer'), canAdjust: hasPermission('inventory:adjust') })}
          emptyState={(
            <EmptyState
              title={activeFilters ? 'No stock matches your filters' : 'No stock yet'}
              description={activeFilters ? 'Try clearing your filters or searching for a different term.' : 'Stock will appear here once you record your first receipt.'}
            />
          )}
        />
      )}

      {filtered.length > visible.length && (
        <div className="flex items-center justify-center gap-3 mt-3 text-sm text-surface-500">
          Showing {formatNumber(visible.length)} of {formatNumber(filtered.length)} lines.
          <Button size="sm" variant="secondary" onClick={() => setShown((n) => n + STOCK_PAGE_SIZE)}>Show {formatNumber(Math.min(STOCK_PAGE_SIZE, filtered.length - visible.length))} more</Button>
        </div>
      )}

      {action && (
        <Drawer
          open
          onClose={closeAction}
          title={actionTitle(action.kind, action.row)}
          description={action.row.materialName + ' · ' + action.row.locationName}
          width="md"
        >
          <StockActionForm
            kind={action.kind}
            row={action.row}
            onDone={() => { closeAction(); stock.reload(); }}
            onError={(err) => toast.error(`${actionTitle(action.kind, action.row)} failed`, err.message)}
            onSuccess={(msg) => toast.success(msg)}
          />
        </Drawer>
      )}

    </div>
  );
}

const plural = (n: number, word: string) => `${formatNumber(n)} ${word}${n === 1 ? '' : 's'}`;

function actionTitle(kind: StockActionKind, row: CurrentStockRow): string {
  return {
    transfer: `Transfer ${row.materialSku}`,
    adjust: `Adjust ${row.materialSku}`,
  }[kind];
}

function columns({ placeOf, onAction, canTransfer, canAdjust }: {
  /** Where a row's stock is: a rack with its room, "D-1 · Main Storeroom". */
  placeOf: (r: CurrentStockRow) => string;
  onAction: (kind: StockActionKind, row: CurrentStockRow) => void;
  canTransfer: boolean;
  canAdjust: boolean;
}): DataTableColumn<CurrentStockRow>[] {
  return [
    { key: 'sku', header: 'SKU', render: (r) => <Link to={`/materials/${r.materialId}`} className="btn-link text-mono">{r.materialSku}</Link>, width: '7rem' },
    { key: 'name', header: 'Material', render: (r) => <span className="line-clamp-2" title={r.materialName}>{r.materialName}</span> },
    { key: 'cat', header: 'Category', render: (r) => <span className="text-meta">{categoryLabel(r.category)}</span>, width: '9rem' },
    { key: 'loc', header: 'Location', render: (r) => placeOf(r), width: '10rem' },
    { key: 'qty', header: 'On hand', align: 'right', className: 'text-num', render: (r) => <span className="font-mono font-medium">{formatNumber(Number(r.quantity))}</span>, width: '6rem' },
    { key: 'uom', header: 'UoM', render: (r) => r.unitOfMeasure, width: '4.5rem' },
    { key: 'reorder', header: 'Required', align: 'right', className: 'text-num', render: (r) => <span className="font-mono text-surface-500">{Number(r.requiredStock) > 0 ? formatNumber(Number(r.requiredStock)) : <span title="No Required Stock is set">—</span>}</span>, width: '6rem' },
    { key: 'status', header: 'Status', render: (r) => statusBadge(r), width: '8rem' },
    // Each button only for those the server lets do it; no column for those who can do neither.
    ...(canTransfer || canAdjust ? [{
      key: 'actions', header: '', align: 'right' as const, width: '11rem',
      render: (r: CurrentStockRow) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {canTransfer && <Button size="sm" variant="secondary" onClick={() => onAction('transfer', r)}>Transfer</Button>}
          {canAdjust && <Button size="sm" variant="ghost" onClick={() => onAction('adjust', r)}>Adjust</Button>}
        </div>
      ),
    }] : []),
  ];
}

/** The order the chosen sort puts lines in; ties go by SKU, then location. */
function sortBy(sort: string, placeOf: (r: CurrentStockRow) => string) {
  const bySku = (a: CurrentStockRow, b: CurrentStockRow) => a.materialSku.localeCompare(b.materialSku, undefined, { numeric: true }) || placeOf(a).localeCompare(placeOf(b));
  return (a: CurrentStockRow, b: CurrentStockRow): number => {
    switch (sort) {
      case 'name': return a.materialName.localeCompare(b.materialName) || bySku(a, b);
      case 'location': return placeOf(a).localeCompare(placeOf(b)) || bySku(a, b);
      case 'onhand': return Number(a.quantity) - Number(b.quantity) || bySku(a, b);
      case 'status': return (STATUS_ORDER[a.stockStatus ?? ''] ?? 4) - (STATUS_ORDER[b.stockStatus ?? ''] ?? 4)
        || (a.percentOfRequired ?? Infinity) - (b.percentOfRequired ?? Infinity) || bySku(a, b);
      default: return bySku(a, b);
    }
  };
}

/** The item's status (its total across locations), the same on each of its rows. */
function statusBadge(r: CurrentStockRow) {
  return <StockStatusBadge status={r.stockStatus} percent={r.percentOfRequired} onLoan={loanText(r.onLoan, r.unitOfMeasure)} />;
}
