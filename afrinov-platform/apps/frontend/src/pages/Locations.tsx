import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Button } from '../components/Button';
import { Input, Select, Field, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Drawer, Modal } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ClearFirstDialog } from '../components/ClearFirstDialog';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { Stat } from '../components/Stat';
import { Alert } from '../components/Alert';
import { usePermissions } from '../hooks/usePermissions';
import { api, type ApiError } from '../api/client';
import { formatQuantityText, formatSaDay } from '../lib/format';
import { formatCurrency } from '../lib/currency';
import type { ReportResult } from '../api/reportTypes';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { LOCATION_TYPES, type LocationType } from '../lib/locationTypes';
import { locationAdvice, locationBlockerAction } from '../lib/locationBlockers';

type LocationStatus = 'ACTIVE' | 'INACTIVE';

interface Location {
  id: string;
  name: string;
  code?: string | null;
  type: LocationType;
  active: boolean;
  /** The room or area it stands in: rack D-1 in Main Storeroom. */
  parentId?: string | null;
  parent?: { id: string; name: string; code?: string | null; type: LocationType } | null;
  address?: string | null;
  description?: string | null;
  contactPerson?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
  createdAt?: string;
  updatedAt?: string;
  /** Items with stock above zero here (system audit A4), and how many of them have some held for a project. Absent without the stock reports (F19-8). */
  inventoryCount?: number;
  heldForProjectCount?: number;
  /** A room with locations inside it: the items on it and on them together (F19-4). */
  withinCount?: number;
}

/** A stock line on the location or on one inside it. */
interface LocationStockLine {
  materialId: string;
  sku: string;
  name: string;
  unitOfMeasure: string;
  quantity: string;
  heldForProject: string | null;
  locationId: string;
  locationName: string;
}

interface LocationDetails extends Location {
  dependencyCounts?: {
    /** Locations standing inside this one. */
    locations?: number;
    goodsReceiptLines: number;
    inventoryTransactions: number;
    /** Only for those who see the stock reports. */
    inventoryBalances?: number;
    adjustmentRequests?: number;
    issueRequestLines?: number;
    toolRepairs?: number;
  };
  /** What is on it and on the locations inside it; absent without the stock reports. */
  stock?: LocationStockLine[];
}

const TYPE_OPTIONS = LOCATION_TYPES;

const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
];

const TYPE_LABEL: Record<LocationType, string> = Object.fromEntries(
  TYPE_OPTIONS.map((o) => [o.value, o.label]),
) as Record<LocationType, string>;

const TYPE_FILTER_OPTIONS = [
  { value: '', label: 'All types' },
  ...TYPE_OPTIONS.map((o) => ({ value: o.value, label: o.label })),
];

function statusFor(loc: Location): LocationStatus {
  return loc.active ? 'ACTIVE' : 'INACTIVE';
}

interface LocationFormProps {
  initial?: Partial<Location>;
  /** Every location, to offer the rooms this one can stand in. */
  all: Location[];
  onCancel: () => void;
  onSaved: (msg: string) => void;
  onError: (e: ApiError) => void;
}

function LocationForm({ initial, all, onCancel, onSaved, onError }: LocationFormProps) {
  const [name, setName] = useState(initial?.name ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [type, setType] = useState<LocationType>((initial?.type as LocationType) ?? 'STOREROOM');
  const [active, setActive] = useState(initial?.active ?? true);
  const [parentId, setParentId] = useState(initial?.parentId ?? '');
  // One level, as the server checks: a room is active, not a rack and not inside
  // another; a location that holds others cannot go inside one.
  const rooms = all.filter((l) => l.id !== initial?.id && ((l.active && l.type !== 'RACK' && !l.parentId) || l.id === initial?.parentId));
  const holdsOthers = !!initial?.id && all.some((l) => l.parentId === initial.id);
  // Address and contact fields still exist on the API but are not shown: the
  // store's locations are racks and rooms on one site, not addresses.
  const [description, setDescription] = useState(initial?.description ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation(null);
    setFieldErrors({});
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Location name is required.';
    if (!type) errs.type = 'Location type is required.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setValidation('Please correct the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        // On an edit, an emptied code is taken off.
        code: code.trim() || (initial?.id ? null : undefined),
        type,
        active,
        // On an edit, none takes it out of its room.
        parentId: parentId || (initial?.id ? null : undefined),
        description: description.trim() || undefined,
        notes: notes.trim() || undefined,
      };
      if (initial?.id) {
        await api.patch(`/locations/${initial.id}`, payload);
        onSaved(`Location ${name.trim()} updated.`);
      } else {
        await api.post('/locations', payload);
        onSaved(`Location ${name.trim()} added.`);
      }
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'CONFLICT' && /^Location code ".*" is already in use\.?$/.test(e.message)) {
        setFieldErrors({ code: 'A location with this code already exists.' });
        setValidation('A location with this code already exists.');
      } else if (e.code === 'CONFLICT' && /^Location (name )?".*" already exists\.?$/.test(e.message)) {
        setFieldErrors({ name: 'A location with this name already exists.' });
        setValidation('A location with this name already exists.');
      } else if ((e.code === 'CONFLICT' || e.code === 'VALIDATION_ERROR') && e.message && e.message !== 'Invalid location payload') {
        // A rule the server refused (a room: one level, never a rack, active rooms): its words say why.
        setValidation(e.message);
      } else if (e.code === 'VALIDATION_ERROR') {
        setValidation('Please correct the highlighted fields.');
      } else if (e.code === 'FORBIDDEN') {
        setValidation("You don't have permission to manage locations.");
      } else if (e.code === 'UNAUTHENTICATED') {
        setValidation('Your session has expired. Please sign in again.');
      } else {
        setValidation('Unable to save the location. Please try again.');
      }
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-surface-500">
        Locations identify where stock is held. Add storerooms, racks, shop floor areas, containers, and off-site holdings. A rack is added here with the type Rack, located in the room it stands in, and holds its own stock.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Location name" htmlFor="loc-name" required error={fieldErrors.name}>
          <Input id="loc-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Main Storeroom" invalid={!!fieldErrors.name} required autoComplete="off" />
        </Field>
        <Field label="Location code" htmlFor="loc-code" help="Optional. A short, unique identifier (e.g. WH-A1)." error={fieldErrors.code}>
          <Input id="loc-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. WH-A1" invalid={!!fieldErrors.code} autoComplete="off" />
        </Field>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Location type" htmlFor="loc-type" required error={fieldErrors.type}>
          <Select id="loc-type" value={type} onChange={(e) => setType(e.target.value as LocationType)} invalid={!!fieldErrors.type}>
            {TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="Status" htmlFor="loc-status">
          <Select id="loc-status" value={active ? 'ACTIVE' : 'INACTIVE'} onChange={(e) => setActive(e.target.value === 'ACTIVE')}>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </Select>
        </Field>
      </div>

      <Field
        label="Located in"
        htmlFor="loc-parent"
        help={holdsOthers
          ? 'Other locations stand inside this one, so it cannot go inside another.'
          : 'The room or area it stands in, e.g. rack D-1 in Main Storeroom. Stock stays on this location.'}
      >
        <Select id="loc-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} disabled={holdsOthers}>
          <option value="">Not inside another location</option>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </Select>
      </Field>

      <Field label="Description" htmlFor="loc-desc">
        <Textarea id="loc-desc" rows={2} value={description ?? ''} onChange={(e) => setDescription(e.target.value)} placeholder="Optional. Helps identify the location in lists." />
      </Field>

      <Field label="Notes" htmlFor="loc-notes">
        <Textarea id="loc-notes" rows={2} value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes (visible to authorised users)." />
      </Field>

      {validation && <Alert tone="danger" title="Cannot save">{validation}</Alert>}

      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>{initial?.id ? 'Save location' : 'Add location'}</Button>
      </div>
    </form>
  );
}

/** "2 movements and 1 stock line": the records that keep a location from being deleted. */
export function dependencyText(d: NonNullable<LocationDetails['dependencyCounts']>): string {
  const parts = ([
    [d.locations ?? 0, 'location inside it', 'locations inside it'],
    [d.inventoryTransactions, 'movement', 'movements'],
    [d.inventoryBalances ?? 0, 'stock line', 'stock lines'],
    [d.goodsReceiptLines, 'receipt line', 'receipt lines'],
    [d.adjustmentRequests ?? 0, 'write-off or count request', 'write-off or count requests'],
    [d.issueRequestLines ?? 0, 'project issue request line', 'project issue request lines'],
    [d.toolRepairs ?? 0, 'tool repair', 'tool repairs'],
  ] as const).filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
}

function LocationDetailsView({ location, onClose }: { location: LocationDetails; onClose: () => void }) {
  const deps = location.dependencyCounts;
  const total = deps ? Object.values(deps).reduce<number>((a, n) => a + (n ?? 0), 0) : 0;
  const stock = location.stock;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-eyebrow text-surface-500">Location</p>
          <h3 className="text-h3 text-surface-900">{location.name}</h3>
          {location.code && <p className="text-meta">Code: <span className="font-mono">{location.code}</span></p>}
        </div>
        <Badge tone={location.active ? 'success' : 'neutral'} dot>{location.active ? 'Active' : 'Inactive'}</Badge>
      </div>

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
        <div>
          <dt className="text-eyebrow text-surface-500">Type</dt>
          <dd className="text-surface-900">{TYPE_LABEL[location.type] ?? location.type}</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-surface-500">Located in</dt>
          <dd className="text-surface-900">{location.parent?.name ?? <span className="text-surface-300">—</span>}</dd>
        </div>
        {stock && (
          <div>
            <dt className="text-eyebrow text-surface-500">Inventory</dt>
            <dd className="text-surface-900">{stockedText(location)}</dd>
          </div>
        )}
        <div className="sm:col-span-2">
          <dt className="text-eyebrow text-surface-500">Description</dt>
          <dd className="text-surface-900">{location.description || <span className="text-surface-300">—</span>}</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-surface-500">Notes</dt>
          <dd className="text-surface-900">{location.notes || <span className="text-surface-300">—</span>}</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-surface-500">Created</dt>
          <dd className="text-surface-900">{location.createdAt ? formatSaDay(location.createdAt) : <span className="text-surface-300">—</span>}</dd>
        </div>
        <div>
          <dt className="text-eyebrow text-surface-500">Updated</dt>
          <dd className="text-surface-900">{location.updatedAt ? formatSaDay(location.updatedAt) : <span className="text-surface-300">—</span>}</dd>
        </div>
      </dl>

      {stock && stock.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <p className="text-eyebrow text-surface-500">On it{stock.some((l) => l.locationId !== location.id) ? ' and the locations inside it' : ''}</p>
            <Link to={`/stock?room=${encodeURIComponent(location.id)}`} className="btn-link text-sm">See on Stock</Link>
          </div>
          <ul className="divide-y divide-surface-100 text-sm">
            {stock.map((l) => (
              <li key={l.materialId + l.locationId + (l.heldForProject ?? '')} className="flex justify-between gap-3 py-1.5">
                <span>
                  {l.name} <span className="font-mono text-surface-500">{l.sku}</span>
                  {(l.locationId !== location.id || l.heldForProject) && (
                    <span className="block text-meta">{[l.locationId !== location.id ? l.locationName : null, l.heldForProject ? `held for ${l.heldForProject}` : null].filter(Boolean).join(' · ')}</span>
                  )}
                </span>
                <span className="whitespace-nowrap">{formatQuantityText(l.quantity)} {l.unitOfMeasure}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {deps && total > 0 && (
        <Alert tone="info" title="Referenced by other records">
          <p className="text-sm">Other records use this location ({dependencyText(deps)}). {(deps.locations ?? 0) > 0
            ? 'Move the locations inside it out before deleting or deactivating it.'
            : 'Deactivate the location instead of deleting it to preserve history.'}</p>
        </Alert>
      )}

      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="primary" onClick={onClose}>Close</Button>
      </div>
    </div>
  );
}


/**
 * "3 items in stock, 1 of them held for a project", or "Empty" (system audit A4).
 * A room counts the locations inside it too: "Nothing on it; 2 items on the
 * locations inside it" (F19-4).
 */
export function stockedText(l: { inventoryCount?: number; heldForProjectCount?: number; withinCount?: number }): string {
  const n = l.inventoryCount ?? 0;
  const within = l.withinCount;
  const inside = within !== undefined && within > n ? `${within} item${within === 1 ? '' : 's'} with the locations inside it` : null;
  if (n === 0) return inside ? `Nothing on it; ${inside}` : 'Empty';
  const held = l.heldForProjectCount ?? 0;
  return `${n} item${n === 1 ? '' : 's'} in stock${held > 0 ? `, ${held} of them held for ${held === 1 ? 'a project' : 'projects'}` : ''}${inside ? `; ${inside}` : ''}`;
}
export function Locations() {
  const { hasPermission } = usePermissions();
  // How much each place holds is stock information: only for those who see the
  // stock reports, and the server sends it to no one else (F19-8).
  const canSeeStock = hasPermission('reports:view');
  const locations = useApi<Location[]>('/locations');
  // Stock value per location, from the inventory report's by-location totals
  // (worked out over every row, so one row of the item list is enough).
  const report = useApi<ReportResult>(canSeeStock ? '/reports/inventory?range=ALL&stockStatus=ALL&itemStatus=ACTIVE&page=1&pageSize=1' : null);
  const value = useMemo(() => {
    if (!report.data) return null;
    const byId = new Map(report.data.byLocation.map((r) => [r.locationId, r.inventoryValue]));
    const currency = report.data.currency;
    // A room with locations inside it adds theirs to its own (F19-4).
    const inside = new Map<string, string[]>();
    for (const l of locations.data ?? []) if (l.parentId) inside.set(l.parentId, [...(inside.get(l.parentId) ?? []), l.id]);
    return (id: string) => formatCurrency([id, ...(inside.get(id) ?? [])].reduce((a, x) => a + (byId.get(x) ?? 0), 0), currency);
  }, [report.data, locations.data]);
  // Every filter lives in the link (?type=RACK, where the old Racks page now
  // leads; ?q, ?status, ?room): read from it every time, so following a link
  // while already on the page applies it, a reload keeps it, and the view can
  // be shared (F19-6).
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const q = params.get('q') ?? '';
  const setQ = (value: string) => setParam('q', value);
  const typeParam = params.get('type') ?? '';
  const typeFilter = TYPE_OPTIONS.some((o) => o.value === typeParam) ? typeParam : '';
  const setTypeFilter = (value: string) => setParam('type', value);
  const statusParam = params.get('status') ?? '';
  const statusFilter = STATUS_OPTIONS.some((o) => o.value && o.value === statusParam) ? statusParam : '';
  const setStatusFilter = (value: string) => setParam('status', value);
  // A room and the locations inside it.
  const roomFilter = params.get('room') ?? '';
  const setRoomFilter = (value: string) => setParam('room', value);
  const [openDrawer, setDrawer] = useState<{ mode: 'add' } | { mode: 'edit'; location: Location } | null>(null);
  // A link with ?edit=<id> (Data to check's rack rows, F22-8) opens that location's
  // form once it loads: read from the address as it is now, taken out of it on close.
  const editAsked = params.get('edit');
  const [viewing, setViewing] = useState<LocationDetails | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Location | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingStatus, setPendingStatus] = useState<Location | null>(null);
  const [toggling, setToggling] = useState(false);
  const toast = useToast();
  // Viewing is for everyone; adding, editing, (de)activating and deleting need the location permissions.
  const canManage = hasPermission('locations:manage');
  const askedLocation = editAsked && canManage ? (locations.data ?? []).find((l) => l.id === editAsked) : undefined;
  const drawer = openDrawer ?? (askedLocation ? { mode: 'edit' as const, location: askedLocation } : null);
  const closeDrawer = () => { setDrawer(null); if (editAsked) setParam('edit', ''); };

  // The rooms that have locations inside them, for the Room filter.
  const roomOptions = useMemo(() => {
    const data = locations.data ?? [];
    const holding = new Set(data.map((l) => l.parentId).filter((id): id is string => !!id));
    return data.filter((l) => holding.has(l.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [locations.data]);
  // A room that no longer holds anything leaves the filter: it stops applying,
  // rather than hiding locations behind a control that is not shown.
  const activeRoom = roomOptions.some((r) => r.id === roomFilter) ? roomFilter : '';

  const filtered = useMemo(() => {
    if (!locations.data) return [];
    const needle = q.trim().toLowerCase();
    return locations.data.filter((l) => {
      if (typeFilter && l.type !== typeFilter) return false;
      if (statusFilter && statusFor(l) !== statusFilter) return false;
      if (activeRoom && l.id !== activeRoom && l.parentId !== activeRoom) return false;
      if (needle) {
        const hay = `${l.name} ${l.code ?? ''} ${l.description ?? ''} ${l.parent?.name ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [locations.data, q, typeFilter, statusFilter, activeRoom]);
  const filtering = !!(q || typeFilter || statusFilter || activeRoom);
  const clearFilters = () => setParams((p) => {
    const next = new URLSearchParams(p);
    for (const key of ['q', 'type', 'status', 'room']) next.delete(key);
    return next;
  }, { replace: true });

  const stats = useMemo(() => {
    const data = locations.data ?? [];
    const total = data.length;
    const active = data.filter((l) => l.active).length;
    const inactive = total - active;
    // A room counts with what is inside it, as its row shows.
    const withInventory = data.filter((l) => (l.withinCount ?? l.inventoryCount ?? 0) > 0).length;
    return { total, active, inactive, withInventory };
  }, [locations.data]);

  async function openView(id: string) {
    try {
      const details = await api.get<LocationDetails>(`/locations/${id}`);
      setViewing(details);
    } catch (err) {
      toast.error('Could not load location details', (err as ApiError).message);
    }
  }

  async function performDelete() {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api.del(`/locations/${pendingDelete.id}`);
      toast.success(`Location ${pendingDelete.name} deleted.`);
      setPendingDelete(null);
      locations.reload();
    } catch (err) {
      const e = err as ApiError;
      // The answer says why; the dialog would only sit behind it (F19-3).
      if (e.code === 'CONFLICT') {
        setPendingDelete(null);
        toast.error('Cannot delete location', e.message);
      } else {
        toast.error('Could not delete location', e.message);
      }
    } finally {
      setDeleting(false);
    }
  }

  async function performToggleStatus() {
    if (!pendingStatus) return;
    setToggling(true);
    try {
      const next = !pendingStatus.active;
      await api.patch(`/locations/${pendingStatus.id}/status`, { active: next });
      toast.success(`Location ${pendingStatus.name} ${next ? 'activated' : 'deactivated'}.`);
      setPendingStatus(null);
      locations.reload();
    } catch (err) {
      toast.error('Could not update status', (err as ApiError).message);
    } finally {
      setToggling(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Locations"
        description="Manage inventory storage and operational locations."
        actions={canManage && (
          <Button variant="primary" size="sm" leadingIcon={<Icon.Plus size={14} />} onClick={() => setDrawer({ mode: 'add' })}>
            Add location
          </Button>
        )}
      />

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <Stat label="Total locations" value={stats.total} tone="brand" icon={<Icon.Map size={14} />} />
        <Stat label="Active" value={stats.active} tone="success" icon={<Icon.Check size={14} />} />
        <Stat label="Inactive" value={stats.inactive} tone="neutral" icon={<Icon.Minus size={14} />} />
        {canSeeStock && <Stat label="With inventory" value={stats.withInventory} tone="warning" icon={<Icon.Box size={14} />} />}
      </div>
      {!canSeeStock && <p className="text-meta mb-3">What each place holds, and its value, is shown to those who see the stock reports.</p>}

      <FilterBar
        onClear={filtering ? clearFilters : undefined}
        count={locations.loading ? 'Loading…' : `${filtered.length} of ${locations.data?.length ?? 0}`}
      >
        <SearchField id="locations-search" value={q} onChange={setQ} placeholder="Name, code, description…" />
        <Field label="Type" htmlFor="locations-type" className={FILTER_WIDTH}>
          <Select id="locations-type" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            {TYPE_FILTER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <Field label="Status" htmlFor="locations-status" className={FILTER_WIDTH}>
          <Select id="locations-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        {roomOptions.length > 0 && (
          <Field label="Room" htmlFor="locations-room" className={FILTER_WIDTH}>
            <Select id="locations-room" value={activeRoom} onChange={(e) => setRoomFilter(e.target.value)}>
              <option value="">All rooms</option>
              {roomOptions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </Field>
        )}
      </FilterBar>

      {locations.error && !locations.stale && <ErrorState error={locations.error} onRetry={locations.reload} />}
      {locations.stale && <StaleDataNotice error={locations.error} onRetry={locations.reload} />}

      {(!locations.error || locations.stale) && (
        <DataTable<Location>
          ariaLabel="Locations"
          isLoading={locations.loading}
          rowKey={(l) => l.id}
          rows={filtered}
          columns={columns({
            canManage,
            canSeeStock,
            onView: (l) => openView(l.id),
            onEdit: (l) => setDrawer({ mode: 'edit', location: l }),
            onToggleStatus: (l) => setPendingStatus(l),
            onDelete: (l) => setPendingDelete(l),
            value,
          })}
          emptyState={
            <EmptyState
              title={filtering ? 'No locations match your filters' : 'No locations yet'}
              description={filtering ? 'Try clearing your filters.' : 'Create your first location to start organising inventory.'}
              action={!filtering && canManage ? <Button variant="primary" onClick={() => setDrawer({ mode: 'add' })}>Add your first location</Button> : undefined}
            />
          }
        />
      )}

      {drawer && (
        <Drawer
          open
          onClose={closeDrawer}
          title={drawer.mode === 'edit' ? `Edit ${drawer.location.name}` : 'Add location'}
          description={drawer.mode === 'edit' ? 'Update location details and status.' : 'Define a new inventory storage or operational location.'}
          width="lg"
        >
          <LocationForm
            initial={drawer.mode === 'edit' ? drawer.location : undefined}
            all={locations.data ?? []}
            onCancel={closeDrawer}
            onSaved={(msg) => { closeDrawer(); locations.reload(); toast.success(msg); }}
            onError={(err) => toast.error('Could not save location', err.message)}
          />
        </Drawer>
      )}

      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="Location details" size="lg">
          <LocationDetailsView location={viewing} onClose={() => setViewing(null)} />
        </Modal>
      )}

      {pendingDelete && (
        <ConfirmDialog
          open
          onClose={() => setPendingDelete(null)}
          onConfirm={() => void performDelete()}
          title={`Delete ${pendingDelete.name}?`}
          description="Only a location nothing has used can be deleted. If it holds other locations, or has stock, movements, receipts, write-offs, issue requests or tool repairs, or project deliveries are booked to it, the deletion is refused and you are asked to deactivate it instead."
          confirmLabel="Delete"
          destructive
          loading={deleting}
        />
      )}

      {/* System audit A1: a location is closed only once nothing is left on it. */}
      {pendingStatus?.active && (
        <ClearFirstDialog
          onClose={() => setPendingStatus(null)}
          onConfirm={() => void performToggleStatus()}
          title={`Deactivate ${pendingStatus.name}?`}
          description="Nothing is on it. Once deactivated, nothing can be received, moved or counted here; its history stays."
          checkPath={`/locations/${pendingStatus.id}/deactivation-check`}
          blockedIntro="It can't be deactivated yet: stock on an inactive location can't be issued, moved or counted, and a tool lent from it couldn't come back. First deal with:"
          actionFor={(b) => locationBlockerAction(b, pendingStatus.id)}
          advice={locationAdvice}
          confirmLabel="Deactivate"
          loading={toggling}
        />
      )}
      {pendingStatus && !pendingStatus.active && (
        <ConfirmDialog
          open
          onClose={() => setPendingStatus(null)}
          onConfirm={() => void performToggleStatus()}
          title={`Activate ${pendingStatus.name}?`}
          description="Activating makes the location available for new transactions again."
          confirmLabel="Activate"
          loading={toggling}
        />
      )}
    </div>
  );
}

function columns({
  canManage,
  canSeeStock,
  onView,
  onEdit,
  onToggleStatus,
  onDelete,
  value,
}: {
  canManage: boolean;
  /** Whether the Inventory and Value columns are shown (F19-8). */
  canSeeStock: boolean;
  /** Formatted stock value at a location, a room's with what is inside it; null while unknown. */
  value: ((id: string) => string) | null;
  onView: (l: Location) => void;
  onEdit: (l: Location) => void;
  onToggleStatus: (l: Location) => void;
  onDelete: (l: Location) => void;
}): DataTableColumn<Location>[] {
  const all: Array<DataTableColumn<Location> | null> = [
    {
      key: 'name', header: 'Location', render: (l) => (
        <button type="button" className="btn-link text-left" onClick={() => onView(l)}>
          <span className="font-medium">{l.name}</span>
        </button>
      ),
    },
    { key: 'parent', header: 'Located in', render: (l) => l.parent ? l.parent.name : <span className="text-surface-300">—</span>, width: '11rem' },
    { key: 'code', header: 'Code', render: (l) => l.code ? <span className="font-mono">{l.code}</span> : <span className="text-surface-300">—</span>, width: '8rem' },
    { key: 'type', header: 'Type', render: (l) => TYPE_LABEL[l.type] ?? l.type, width: '11rem' },
    { key: 'status', header: 'Status', render: (l) => <Badge tone={l.active ? 'success' : 'neutral'} dot>{l.active ? 'Active' : 'Inactive'}</Badge>, width: '9rem' },
    canSeeStock ? {
      key: 'inventory', header: 'Inventory', align: 'right', width: '7rem',
      render: (l) => l.withinCount !== undefined
        ? <span title={stockedText(l)}><span className="font-mono">{l.withinCount}</span><span className="block text-meta">with what is inside</span></span>
        : <span className="font-mono" title={stockedText(l)}>{l.inventoryCount ?? 0}</span>,
    } : null,
    canSeeStock ? {
      key: 'value', header: 'Value', align: 'right', width: '9rem',
      render: (l) => value ? <span className="font-mono">{value(l.id)}</span> : <span className="text-surface-300">—</span>,
    } : null,
    { key: 'updated', header: 'Updated', render: (l) => l.updatedAt ? <span className="text-meta">{formatSaDay(l.updatedAt)}</span> : <span className="text-surface-300">—</span>, width: '9rem' },
    {
      key: 'actions', header: '', align: 'right', width: canManage ? '16rem' : '5rem',
      render: (l) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="ghost" leadingIcon={<Icon.Eye size={12} />} onClick={() => onView(l)}>View</Button>
          {canManage && (
            <>
              <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => onEdit(l)}>Edit</Button>
              <Button size="sm" variant="ghost" onClick={() => onToggleStatus(l)}>
                {l.active ? 'Deactivate' : 'Activate'}
              </Button>
              <Button size="sm" variant="ghost" leadingIcon={<Icon.Trash size={12} />} onClick={() => onDelete(l)}>Delete</Button>
            </>
          )}
        </div>
      ),
    },
  ];
  return all.filter((c): c is DataTableColumn<Location> => c !== null);
}
