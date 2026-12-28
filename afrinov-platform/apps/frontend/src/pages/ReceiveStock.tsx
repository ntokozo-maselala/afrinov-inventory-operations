// Receive stock: the one place a delivery to the store is booked, with the
// delivery note or invoice number and the date.
//
// With procurement on, every delivery is against an approved order (Approved
// or Partly received): the store's own, or a project's, whose stock is held
// for that project (Project Material Through the Store Roadmap, Phase 2).
// Choose the order, and its outstanding lines are filled in; the receipt
// credits the order (POST /goods-receipts). A Stores order a delivery
// completes is closed from the confirmation, and one that will receive
// nothing more can be closed with the delivery, with a reason; a project
// order is Procurement's to close. The order's page and Order stock link here
// with ?order=. There is no receipt without an order: the server refuses one too.
//
// With procurement off there are no orders, so a delivery is a counter
// receipt: the supplier and any number of items (POST /stock-receipts).
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { orderPath } from '../lib/orderKind';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Field, Input, Select } from '../components/Field';
import { SearchSelect, type SearchOption } from '../components/SearchSelect';
import { Alert } from '../components/Alert';
import { ErrorState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { Drawer } from '../components/Modal';
import { MaterialForm, type CreatedMaterial } from '../components/MaterialForm';
import { SupplierForm } from '../components/SupplierForm';
import {
  EveryLineInto, OrderReceiptRow, checkReceiptLines, receiptLinesBody, receiptLinesFromOrder,
  type OrderForReceipt, type ReceiptLineDraft,
} from '../components/OrderReceiptLines';
import { useCanManageMaterials, usePermissions } from '../hooks/usePermissions';
import { NoAccess } from '../components/NoAccess';
import { api, type ApiError } from '../api/client';
import type { CurrentStockRow, Material } from '../api/types';
import { PROCUREMENT_ENABLED } from '../config/features';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDate } from '../lib/format';
import { locationLabel } from '../lib/locations';
import { round4 } from '../lib/movementReason';
import { todayInSouthAfrica } from '../lib/rfq';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { PROJECT_RECEIVING_LOCATION, type IssuePrefill } from '../lib/issuePrefill';
import { QuantityInput } from '../components/QuantityInput';
import { useUnits } from '../hooks/useUnits';
import { firstLineQuantityError, readQuantity } from '../lib/quantity';

interface Supplier { id: string; name: string; active: boolean }
interface Location { id: string; name: string; active: boolean; parent?: { name: string } | null }
/** An order waiting for delivery, as GET /purchase-orders/receivable gives it: no prices. */
interface OpenOrder extends OrderForReceipt {
  status: string; projectNumber?: string | null; expectedDeliveryDate?: string | null;
  supplier?: { name: string } | null; project?: { name: string | null } | null;
}
/** The delivery just booked against an order, for the confirmation above the form. */
interface Booked {
  receipt: string; order: { id: string; number: string; projectNumber: string | null }; status: string | null;
  /** A project delivery, for Issue it now: project material goes to the workshop as it arrives. */
  issue?: IssuePrefill;
}

interface Line { key: number; materialId: string; locationId: string; quantity: string }

let nextKey = 1;
const emptyLine = (locationId = ''): Line => ({ key: nextKey++, materialId: '', locationId, quantity: '' });
/** Today in South Africa, as the server reads the delivery date. */
const today = () => todayInSouthAfrica();

function stockText(m: Material, rows: CurrentStockRow[] | undefined): string {
  if (!rows || rows.length === 0) return 'None in stock';
  const total = rows.reduce((a, r) => a + Number(r.quantity), 0);
  return `${total} ${m.unitOfMeasure} in stock · ${rows.map((r) => `${r.locationName} (${r.quantity})`).join(', ')}`;
}

/** Where each item is kept now, most first. If stock fails to load, only the hint is lost. */
function useHeldAt(stock: CurrentStockRow[] | null | undefined) {
  return useMemo(() => {
    const map = new Map<string, CurrentStockRow[]>();
    for (const r of stock ?? []) {
      if (Number(r.quantity) <= 0) continue;
      map.set(r.materialId, [...(map.get(r.materialId) ?? []), r]);
    }
    for (const rows of map.values()) rows.sort((a, b) => Number(b.quantity) - Number(a.quantity));
    return map;
  }, [stock]);
}

/** The store's orders and projects' alike: project material comes through the store too. */
const receivable = (o: OpenOrder) => ['APPROVED', 'PARTIALLY_RECEIVED'].includes(o.status);
/** "AFRI-1325 · Plant upgrade" for a project order; null for a Stores order. */
const projectOf = (o: Pick<OpenOrder, 'projectNumber' | 'project'>) =>
  (o.projectNumber ? `${o.projectNumber}${o.project?.name ? ` · ${o.project.name}` : ''}` : null);
const owedLines = (o: OpenOrder) => o.lines.filter((l) => Number(l.receivedQty) < Number(l.orderedQty)).length;

const breadcrumb = [{ label: 'Stock', to: '/stock' }, { label: 'Receive stock' }];
/** The pending choice from an item's link, until the orders have loaded. */
const ITEM_LINK = 'item';

export function ReceiveStock() {
  const { hasPermission } = usePermissions();
  // Reached by a typed or old link: say so rather than offer a form the server would refuse.
  if (!hasPermission('inventory:receive')) return <NoAccess title="Receive stock" action="receive stock" />;
  if (!PROCUREMENT_ENABLED) return <CounterReceipt />;
  // Every delivery is against one of the store's orders, received by those who receive them.
  if (!hasPermission('orders:receive')) return <NoAccess title="Receive stock" action={'receive the store’s orders'} />;
  return <ReceiveAgainstOrder />;
}

// ── Against an approved Stores order ─────────────────────────────────────
function ReceiveAgainstOrder() {
  const locations = useApi<Location[]>('/locations');
  const stock = useApi<CurrentStockRow[]>('/reports/current-stock');
  // Every order this user receives: the store's own, and projects' (a receiving view, no prices).
  const orders = useApi<OpenOrder[]>('/purchase-orders/receivable');
  // Where project deliveries are booked, such as the workshop floor: project
  // material isn't shelved (Project Material Through the Store Roadmap, Phase 4).
  const settings = useApi<Record<string, unknown>>(`/settings/values?keys=${PROJECT_RECEIVING_LOCATION},purchaseOrders.overDeliveryPercent`);
  // How far over the order a line may go, as a fraction of it (system audit A8).
  const overShare = Math.min(Math.max(Number(settings.data?.['purchaseOrders.overDeliveryPercent']) || 0, 0), 100) / 100;
  const toast = useToast();
  const idem = useIdempotencyKey('receive-stock');
  // The units say which items are counted, whose allowance over the order is
  // whole units (F06-1): an order's lines are filled in once they have loaded,
  // or failed (then the server's check stands; cubic, PR #261).
  const { units, error: unitsError, kindOf } = useUnits();
  const unitsReady = !!units || !!unitsError;
  const [params] = useSearchParams();
  const openOrders = useMemo(
    () => (orders.data ?? []).filter(receivable).sort((a, b) => a.number.localeCompare(b.number)),
    [orders.data],
  );
  // An item's page links here with ?materialId=: the list shows the orders
  // still owed that item, until "Show all orders" (Qodo, PR #125).
  const [itemId, setItemId] = useState(() => params.get('materialId'));
  const listed = useMemo(
    () => (itemId ? openOrders.filter((o) => o.lines.some((l) => l.materialId === itemId && Number(l.receivedQty) < Number(l.orderedQty))) : openOrders),
    [openOrders, itemId],
  );
  const itemLine = itemId ? (orders.data ?? []).flatMap((o) => o.lines).find((l) => l.materialId === itemId) : undefined;
  const itemLabel = itemLine ? `${itemLine.material.sku} — ${itemLine.material.name}` : 'this item';
  const [orderId, setOrderId] = useState('');
  const chosenOrder = openOrders.find((o) => o.id === orderId);
  const [deliveryRef, setDeliveryRef] = useState('');
  const [receivedAt, setReceivedAt] = useState(today());
  const [orderLines, setOrderLines] = useState<ReceiptLineDraft[]>([]);
  // A part delivery after which nothing more will come closes the order short, with a reason.
  const [closeShort, setCloseShort] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [booked, setBooked] = useState<Booked | null>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeLocations = useMemo(() => (locations.data ?? []).filter((l) => l.active).sort((a, b) => a.name.localeCompare(b.name)), [locations.data]);
  const heldAt = useHeldAt(stock.data);

  /** Where most of an item is kept now, if that location is still in use. */
  function homeOf(materialId: string): string {
    const home = heldAt.get(materialId)?.[0]?.locationId;
    return home && activeLocations.some((l) => l.id === home) ? home : '';
  }

  // The project receiving location: in use, none set, set but no longer in
  // use, or unknown because the setting couldn't be read. Only "none" lets a
  // project line fall back to where its item is kept; otherwise the storeman
  // chooses, rather than the delivery going somewhere unsaid (Qodo, PR #146).
  const settingsReady = !!settings.data || !!settings.error;
  const projectHome = (() => {
    if (!settings.data) return { state: 'unknown' as const, id: '' };
    const id = settings.data[PROJECT_RECEIVING_LOCATION];
    if (typeof id !== 'string' || id === '') return { state: 'none' as const, id: '' };
    return activeLocations.some((l) => l.id === id) ? { state: 'set' as const, id } : { state: 'unusable' as const, id: '' };
  })();

  /**
   * Chooses the order the delivery is against, filling in its outstanding
   * lines: a project order's into the project receiving location when one is
   * set, any other line where that item is kept.
   */
  function chooseOrder(id: string, order = openOrders.find((o) => o.id === id)) {
    setOrderId(id);
    setCloseShort(false);
    setCloseReason('');
    setError(null);
    const into = (materialId: string) => (!order?.projectNumber || projectHome.state === 'none' ? homeOf(materialId) : projectHome.id);
    setOrderLines(order ? receiptLinesFromOrder(order, overShare, kindOf).map((l) => ({ ...l, locationId: into(l.materialId) })) : []);
  }

  // The order's page and Order stock link here with ?order=: once the orders,
  // locations and stock have loaded, the order is chosen. The link waits for
  // the orders to load: a failure says so, with a retry, rather than that the
  // order has nothing left to receive. An item's link chooses the order when
  // only one is owed that item.
  const [orderPreset, setOrderPreset] = useState(() => params.get('order') ?? (itemId ? ITEM_LINK : null));
  if (orderPreset && orders.data && locations.data && (stock.data || stock.error) && (settings.data || settings.error) && unitsReady) {
    setOrderPreset(null);
    if (orderPreset === ITEM_LINK) {
      if (listed.length === 1) chooseOrder(listed[0]!.id, listed[0]);
    } else {
      const order = openOrders.find((o) => o.id === orderPreset);
      if (order) chooseOrder(order.id, order);
      else setError('That order has nothing left to receive: it may be fully received, closed, not yet approved, or not an order you receive.');
    }
  }

  // A change to the form answers the last refusal: it no longer stays up after the line is fixed (F06-6).
  function changeLine(i: number, patch: Partial<ReceiptLineDraft>) {
    setError(null);
    setOrderLines((ls) => ls.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!chosenOrder) { setError('Choose the order this delivery is against.'); return; }
    if (!deliveryRef.trim()) { setError('Enter the delivery note or invoice number.'); return; }
    const checked = checkReceiptLines(orderLines, true, kindOf);
    if ('problem' in checked) { setError(checked.problem); return; }
    if (closeShort && !closeReason.trim()) { setError('Say why nothing more is coming, to close the order.'); return; }
    const order = chosenOrder;
    setBusy(true);
    let receipt: { number: string };
    try {
      // Recorded and posted in one step, so a failure leaves no unposted receipt.
      const receiptBody = {
        supplierId: order.supplierId, purchaseOrderId: order.id, deliveryRef: deliveryRef.trim(), receivedAt: receivedAt || undefined,
        lines: receiptLinesBody(checked.lines), post: true,
      };
      receipt = await api.post<{ number: string }>('/goods-receipts', receiptBody, { idempotencyKey: idem.keyFor(receiptBody) });
      idem.confirm();
    } catch (err) {
      idem.resolve(err);
      setError((err as ApiError).message);
      setBusy(false);
      return;
    }
    // The delivery is booked: what follows only reads or closes the order, and
    // a failure there is said as such, not as a failed receipt.
    const shortReason = closeShort ? closeReason.trim() : '';
    setDeliveryRef('');
    chooseOrder('');
    orders.reload();
    stock.reload();
    let status: string | null = null;
    // A project order is Procurement's: the store receives it, but neither
    // opens nor closes it, so there is nothing more to read.
    if (order.projectNumber) {
      // One line per item and location, so two receipt lines for the same
      // stock are capped together against what is held (Qodo, PR #146).
      const arrived = new Map<string, { materialId: string; locationId: string; quantity: number }>();
      for (const l of checked.lines) {
        const key = `${l.materialId}|${l.locationId}`;
        const a = arrived.get(key) ?? { materialId: l.materialId, locationId: l.locationId, quantity: 0 };
        a.quantity = round4(a.quantity + readQuantity(l.quantity)); // 0.1 + 0.2 is not 0.3 in floating point
        arrived.set(key, a);
      }
      const issue: IssuePrefill = { projectNumber: order.projectNumber, lines: [...arrived.values()] };
      setBooked({ receipt: receipt.number, order: { id: order.id, number: order.number, projectNumber: order.projectNumber }, status, issue });
      setBusy(false);
      return;
    }
    try {
      status = (await api.get<{ status: string }>(`/purchase-orders/${order.id}`)).status;
      // Nothing more is coming: the order is closed, short with the reason, as Close PO
      // does; also when this delivery completed it, as asked.
      if (shortReason && (status === 'PARTIALLY_RECEIVED' || status === 'RECEIVED')) {
        status = (await api.post<{ status: string }>(`/purchase-orders/${order.id}/close`, { reason: shortReason })).status;
      }
    } catch (err) {
      toast.error(shortReason ? `Received, but ${order.number} could not be closed` : `Received, but ${order.number} could not be refreshed`, (err as ApiError).message);
    } finally {
      setBooked({ receipt: receipt.number, order: { id: order.id, number: order.number, projectNumber: null }, status });
      setBusy(false);
    }
  }

  // A delivery that completed its order: closed from the confirmation, as Close PO does.
  async function closeBookedOrder() {
    if (!booked) return;
    setClosing(true);
    try {
      const closed = await api.post<{ status: string }>(`/purchase-orders/${booked.order.id}/close`, {});
      setBooked({ ...booked, status: closed.status });
      toast.success(`${booked.order.number} closed`);
    } catch (err) {
      toast.error(`Could not close ${booked.order.number}`, (err as ApiError).message);
    } finally {
      setClosing(false);
    }
  }

  // Project material isn't shelved: with a receiving location in use, a project
  // order's lines all go there, so there is no location to choose.
  const fixedHome = !!chosenOrder?.projectNumber && projectHome.state === 'set';
  const fixedHomeName = fixedHome ? activeLocations.find((l) => l.id === projectHome.id)?.name : undefined;
  // The order waits for the receiving location too, so a project order's lines start in the right place.
  const loading = orders.loading || locations.loading || !settingsReady || !unitsReady;
  const nothingToReceive = !!orders.data && openOrders.length === 0;
  // Without the orders, or the locations, there is nothing the form could book (Qodo, PR #125).
  const blocked = (!!locations.error && !locations.data) || (!!orders.error && !orders.data);
  // The chosen order stays in the list, so the select still shows it.
  const choices = chosenOrder && !listed.includes(chosenOrder) ? [chosenOrder, ...listed] : listed;
  const showForm = !blocked && !nothingToReceive && (choices.length > 0 || !orders.data);

  return (
    <div>
      <PageHeader
        title="Receive stock"
        description={'Book a delivery against an approved order, the store’s own or a project’s: choose the order, then what arrived, the delivery note or invoice number and the date. The order is credited with what arrived, and a project order’s stock is held for its project.'}
        breadcrumb={breadcrumb}
      />

      {locations.error && !locations.data && <ErrorState error={locations.error} onRetry={() => locations.reload()} />}
      {orders.error && (
        // Without the store's orders nothing can be received.
        <Alert tone="warning" title={orders.data ? 'The store’s open orders could not be refreshed' : 'The store’s open orders could not be loaded'} className="max-w-4xl mb-4">
          <p>{orders.data ? 'The orders shown may be out of date.' : 'A delivery can’t be booked until they load.'}</p>
          <Button size="sm" variant="secondary" className="mt-2" onClick={() => orders.reload()}>Try again</Button>
        </Alert>
      )}

      {booked && (
        <Alert tone="success" title={`Received on ${booked.receipt} against ${booked.order.number}`} className="max-w-4xl mb-4">
          <div className="space-y-2">
            {booked.order.projectNumber && (
              <p>The stock is held for project {booked.order.projectNumber}. Procurement closes {booked.order.number} once nothing more is to come.</p>
            )}
            {booked.status === 'RECEIVED' && <p>Everything on {booked.order.number} has arrived. Close it once nothing more is to be done on it.</p>}
            {booked.status === 'PARTIALLY_RECEIVED' && <p>The rest of {booked.order.number} stays outstanding for its next delivery.</p>}
            {booked.status === 'CLOSED' && <p>{booked.order.number} is closed.</p>}
            <div className="flex flex-wrap gap-2">
              {booked.status === 'RECEIVED' && (
                <Button size="sm" variant="primary" onClick={() => void closeBookedOrder()} loading={closing}>Close {booked.order.number}</Button>
              )}
              {booked.issue && (
                <Link to="/stock/issue" state={{ issuePrefill: booked.issue }} className="btn-primary btn-sm">Issue it now</Link>
              )}
              {!booked.order.projectNumber && <Link to={orderPath(booked.order)} className="btn-secondary btn-sm">Open {booked.order.number}</Link>}
              <Button size="sm" variant="ghost" onClick={() => setBooked(null)}>Dismiss</Button>
            </div>
          </div>
        </Alert>
      )}

      {/* Without the form, a link to an order that can't be received still says why (Qodo, PR #125). */}
      {error && !showForm && <Alert tone="danger" title="Cannot receive" className="max-w-4xl mb-4">{error}</Alert>}

      {nothingToReceive && (
        <Alert tone="info" title={'No approved orders are waiting for delivery'} className="max-w-4xl mb-4">
          {'Stock comes into the store against an approved order: the store’s own, or a project’s. '}
          <Link to="/stock/orders" className="btn-link">Go to Order stock</Link>
        </Alert>
      )}

      {itemId && !nothingToReceive && !!orders.data && (
        <Alert tone="info" title={listed.length === 0 ? `No approved order is waiting for ${itemLabel}` : `Showing the orders still owed ${itemLabel}`} className="max-w-4xl mb-4">
          <Button size="sm" variant="secondary" onClick={() => setItemId(null)}>Show all orders</Button>
        </Alert>
      )}

      {showForm && (
        <form onSubmit={submit} className="surface-card p-4 space-y-5 max-w-4xl" noValidate>
          {/* The order takes the whole row, so a long supplier or project name isn't cut off (F06-3). */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field
              className="md:col-span-2"
              label="Order" htmlFor="rcv-order" required
              help={chosenOrder
                ? [chosenOrder.supplier?.name && `Supplier: ${chosenOrder.supplier.name}`, projectOf(chosenOrder) && `Held for project ${projectOf(chosenOrder)}`].filter(Boolean).join(' · ') || undefined
                : 'Approved orders still waiting for delivery: the store’s own and projects’.'}
            >
              <Select id="rcv-order" value={orderId} onChange={(e) => chooseOrder(e.target.value)} disabled={loading || !orders.data} invalid={!!error && !orderId}>
                <option value="">{loading ? 'Loading…' : '— choose —'}</option>
                {choices.map((o) => {
                  const owed = owedLines(o);
                  return (
                    <option key={o.id} value={o.id}>
                      {o.number}{o.projectNumber ? ` · for ${projectOf(o)}` : ''}{o.supplier?.name ? ` · ${o.supplier.name}` : ''} · {owed} line{owed === 1 ? '' : 's'} outstanding{o.expectedDeliveryDate ? `, expected ${formatDate(o.expectedDeliveryDate)}` : ''}
                    </option>
                  );
                })}
              </Select>
            </Field>
            <Field label="Delivery note / invoice no." htmlFor="rcv-ref" required>
              <Input id="rcv-ref" value={deliveryRef} onChange={(e) => { setError(null); setDeliveryRef(e.target.value); }} maxLength={120} placeholder="e.g. INV-2041" invalid={!!error && !deliveryRef.trim()} />
            </Field>
            <Field label="Delivery date" htmlFor="rcv-date">
              <Input id="rcv-date" type="date" value={receivedAt} max={today()} onChange={(e) => { setError(null); setReceivedAt(e.target.value); }} />
            </Field>
          </div>

          {chosenOrder && (
            <fieldset className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <legend className="text-h3 text-surface-900">What arrived against {chosenOrder.number}</legend>
                {!fixedHome && <EveryLineInto locations={activeLocations} onChoose={(locationId) => { setError(null); setOrderLines((ls) => ls.map((l) => ({ ...l, locationId }))); }} />}
              </div>
              <p className="text-meta">
                Each line starts at what is still outstanding. Lines left at 0 stay outstanding.
                {fixedHome && ` Booked to ${fixedHomeName}, the project receiving location.`}
              </p>
              {chosenOrder.projectNumber && projectHome.state === 'unusable' && (
                <Alert tone="warning" title="The project receiving location is no longer in use">
                  Choose where each line goes. An administrator can set another under Settings → Inventory.
                </Alert>
              )}
              {chosenOrder.projectNumber && projectHome.state === 'unknown' && (
                <Alert tone="warning" title="The project receiving location couldn’t be loaded">
                  Choose where each line goes. <button type="button" className="btn-link" onClick={() => settings.reload()}>Try again</button>
                </Alert>
              )}
              <div className="space-y-2">
                {orderLines.map((l, i) => (
                  <OrderReceiptRow
                    key={l.purchaseOrderLineId} line={l} index={i} locations={activeLocations} fixedLocation={fixedHome} kind={kindOf(l.unit)}
                    onChange={(patch) => changeLine(i, patch)}
                  />
                ))}
              </div>
              {/* A project order is Procurement's to close. */}
              {!chosenOrder.projectNumber && (
                <label className="flex items-center gap-2 text-sm text-surface-700 pt-1">
                  <input type="checkbox" checked={closeShort} onChange={(e) => { setError(null); setCloseShort(e.target.checked); }} className="h-4 w-4" />
                  Nothing more is coming: close {chosenOrder.number} after this delivery
                </label>
              )}
              {closeShort && !chosenOrder.projectNumber && (
                <Field label="Why nothing more is coming" htmlFor="rcv-close-reason" required help="Kept on the order's Activity, as Close PO keeps it.">
                  <Input id="rcv-close-reason" value={closeReason} onChange={(e) => { setError(null); setCloseReason(e.target.value); }} maxLength={500} invalid={!!error && !closeReason.trim()} />
                </Field>
              )}
            </fieldset>
          )}

          {error && <Alert tone="danger" title="Cannot receive">{error}</Alert>}

          <div className="entry-actions flex justify-end gap-2 py-3 border-t border-surface-200">
            <Link to="/stock"><Button type="button" variant="ghost" disabled={busy}>Back to stock</Button></Link>
            <Button type="submit" variant="primary" loading={busy}>Receive stock</Button>
          </div>
        </form>
      )}
    </div>
  );
}

// ── Counter receipt, with procurement off ─────────────────────────────────
function CounterReceipt() {
  const suppliers = useApi<Supplier[]>('/suppliers');
  const materials = useApi<Material[]>('/materials');
  const locations = useApi<Location[]>('/locations');
  const stock = useApi<CurrentStockRow[]>('/reports/current-stock');
  const [supplierId, setSupplierId] = useState('');
  const [deliveryRef, setDeliveryRef] = useState('');
  const [receivedAt, setReceivedAt] = useState(today());
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addingItem, setAddingItem] = useState(false);
  const canAddItem = useCanManageMaterials();
  // A delivery from a new supplier is booked without leaving the page (ADR-018).
  const [addingSupplier, setAddingSupplier] = useState(false);
  const { hasPermission } = usePermissions();
  const canAddSupplier = hasPermission('suppliers:manage');
  const toast = useToast();
  const idem = useIdempotencyKey('receive-stock');
  const { kindOf } = useUnits();

  const activeSuppliers = useMemo(() => (suppliers.data ?? []).filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name)), [suppliers.data]);
  // A Projects item with no project is refused at the counter, as its stock
  // could never be issued, so it isn't offered (Qodo, PR #132).
  const activeMaterials = useMemo(() => (materials.data ?? [])
    .filter((m) => m.active && !(m.category === 'PROJECT_MATERIAL' && !m.projectNumber))
    .sort((a, b) => a.name.localeCompare(b.name)), [materials.data]);
  const activeLocations = useMemo(() => (locations.data ?? []).filter((l) => l.active).sort((a, b) => a.name.localeCompare(b.name)), [locations.data]);
  const materialById = useMemo(() => new Map(activeMaterials.map((m) => [m.id, m])), [activeMaterials]);
  const heldAt = useHeldAt(stock.data);
  const itemOptions = useMemo<SearchOption[]>(() => activeMaterials.map((m) => ({
    value: m.id,
    label: `${m.name} (${m.sku})`,
    detail: stockText(m, heldAt.get(m.id)),
  })), [activeMaterials, heldAt]);
  // A refresh that failed while the option lists were already loaded is a
  // stale warning, not a blocker: the form stays usable with the last data.
  //
  // Each list is judged on its own. A stale result from one must not conceal a
  // hard failure in another: if any required list has an error and no usable
  // data of its own, that is a blocker, and the form must not render with an
  // empty option list. Only when nothing is blocked does a stale source become
  // a warning.
  const sources = [suppliers, materials, locations];
  const hardError = sources.find((s) => s.error && !s.stale)?.error ?? null;
  const loadFailed = hardError !== null;
  const loadStale = !loadFailed && sources.some((s) => s.stale);
  const loading = suppliers.loading || materials.loading || locations.loading;

  /** Where most of an item is kept now, if that location is still in use. */
  function homeOf(materialId: string): string {
    const home = heldAt.get(materialId)?.[0]?.locationId;
    return home && activeLocations.some((l) => l.id === home) ? home : '';
  }

  // An item's page links here with ?materialId=: once the catalogue, locations
  // and stock have loaded, the first line starts on that item, going where most
  // of it is kept. If stock fails to load, the location is just left to choose.
  const [params] = useSearchParams();
  const [preset, setPreset] = useState(() => params.get('materialId'));
  if (preset && materials.data && locations.data && (stock.data || stock.error)) {
    setPreset(null);
    if (materialById.has(preset)) setLines([{ ...emptyLine(homeOf(preset)), materialId: preset }]);
  }

  function update(key: number, patch: Partial<Line>) {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  // Picking an item fills in where most of it is already kept, if no location is set yet.
  function pickItem(line: Line, materialId: string) {
    const home = homeOf(materialId);
    update(line.key, { materialId, ...(!line.locationId && home ? { locationId: home } : {}) });
  }

  // A new catalogue item goes on the first line without an item, or a new line.
  function itemAdded(m: CreatedMaterial) {
    setAddingItem(false);
    materials.reload();
    toast.success(`${m.sku} added`);
    const blank = lines.find((l) => !l.materialId);
    if (blank) update(blank.key, { materialId: m.id });
    else setLines((ls) => [...ls, { ...emptyLine(ls[ls.length - 1]?.locationId ?? ''), materialId: m.id }]);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const filled = lines.filter((l) => l.materialId || l.quantity);
    if (!supplierId) { setError('Choose the supplier.'); return; }
    if (!deliveryRef.trim()) { setError('Enter the delivery note or invoice number.'); return; }
    if (filled.length === 0) { setError('Add at least one item.'); return; }
    if (filled.some((l) => !l.materialId || !l.locationId)) {
      setError('Every line needs an item, a location and a quantity above zero.');
      return;
    }
    const badQuantity = firstLineQuantityError(filled.map((l) => {
      const unit = materialById.get(l.materialId)?.unitOfMeasure ?? '';
      return { text: l.quantity, kind: kindOf(unit), unit, line: lines.indexOf(l) + 1 };
    }));
    if (badQuantity) { setError(badQuantity); return; }
    setBusy(true);
    try {
      const receiptBody = {
        supplierId,
        deliveryRef: deliveryRef.trim(),
        receivedAt: receivedAt || undefined,
        lines: filled.map((l) => ({ materialId: l.materialId, locationId: l.locationId, quantity: readQuantity(l.quantity) })),
      };
      const result = await api.post<{ number: string }>('/stock-receipts', receiptBody, { idempotencyKey: idem.keyFor(receiptBody) });
      toast.success(`Received ${filled.length} item${filled.length === 1 ? '' : 's'} as ${result.number}`);
      setDeliveryRef('');
      setLines([emptyLine(filled[filled.length - 1]!.locationId)]);
      idem.confirm();
      stock.reload();
    } catch (err) {
      idem.resolve(err);
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PageHeader
        title="Receive stock"
        description="Record a delivery from a supplier: the delivery note or invoice number, and the items received."
        breadcrumb={breadcrumb}
      />

      {loadFailed && <ErrorState error={hardError} onRetry={() => { suppliers.reload(); materials.reload(); locations.reload(); }} />}
      {loadStale && <StaleDataNotice error={sources.find((s) => s.stale)?.error} onRetry={() => { suppliers.reload(); materials.reload(); locations.reload(); }} label="Some lists could not be refreshed" />}

      {!loadFailed && (
        <form onSubmit={submit} className="surface-card p-4 space-y-5 max-w-4xl" noValidate>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="Supplier" htmlFor="rcv-supplier" required>
              <Select id="rcv-supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} disabled={loading} invalid={!!error && !supplierId}>
                <option value="">{loading ? 'Loading…' : '— choose —'}</option>
                {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Delivery note / invoice no." htmlFor="rcv-ref" required>
              <Input id="rcv-ref" value={deliveryRef} onChange={(e) => setDeliveryRef(e.target.value)} maxLength={120} placeholder="e.g. INV-2041" invalid={!!error && !deliveryRef.trim()} />
            </Field>
            <Field label="Delivery date" htmlFor="rcv-date">
              <Input id="rcv-date" type="date" value={receivedAt} max={today()} onChange={(e) => setReceivedAt(e.target.value)} />
            </Field>
          </div>
          {!loading && activeSuppliers.length === 0 && (
            <Alert tone="info" title="No suppliers yet">
              {canAddSupplier
                ? <>Add the supplier of this delivery with <button type="button" className="btn-link" onClick={() => setAddingSupplier(true)}>New supplier</button>.</>
                : 'Ask a store controller or Procurement to add the supplier of this delivery.'}
            </Alert>
          )}
          {!loading && activeSuppliers.length > 0 && (
            <p className="text-xs text-surface-500 -mt-3">
              {canAddSupplier
                ? <>Supplier not listed? <button type="button" className="btn-link" onClick={() => setAddingSupplier(true)}>New supplier</button></>
                : 'Supplier not listed? Ask a store controller or Procurement to add it.'}
            </p>
          )}

          <fieldset className="space-y-3">
            <legend className="text-h3 text-surface-900 mb-2">Items received</legend>
            {lines.map((l, i) => (
              <div key={l.key} className="grid grid-cols-1 sm:grid-cols-[1fr_12rem_8rem_auto] gap-2 items-start">
                <Field
                  label={`Item ${i + 1}`}
                  htmlFor={`rcv-item-${l.key}`}
                  help={materialById.has(l.materialId) ? stockText(materialById.get(l.materialId)!, heldAt.get(l.materialId)) : undefined}
                >
                  <SearchSelect
                    id={`rcv-item-${l.key}`}
                    value={l.materialId}
                    onChange={(v) => pickItem(l, v)}
                    options={itemOptions}
                    placeholder={loading ? 'Loading…' : 'Search by name or code'}
                    noMatchText={canAddItem ? 'No item matches. Use New item below.' : 'No item matches.'}
                    disabled={loading}
                    autoFocus={focusKey === l.key}
                  />
                </Field>
                <Field label="Into location" htmlFor={`rcv-loc-${l.key}`}>
                  <Select id={`rcv-loc-${l.key}`} value={l.locationId} onChange={(e) => update(l.key, { locationId: e.target.value })} disabled={loading}>
                    <option value="">— choose —</option>
                    {activeLocations.map((loc) => <option key={loc.id} value={loc.id}>{locationLabel(loc)}</option>)}
                  </Select>
                </Field>
                <Field label="Quantity" htmlFor={`rcv-qty-${l.key}`}>
                  <QuantityInput id={`rcv-qty-${l.key}`} kind={kindOf(materialById.get(l.materialId)?.unitOfMeasure)} unit={materialById.get(l.materialId)?.unitOfMeasure} value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} />
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`Remove item ${i + 1}`}
                  className="sm:mt-6"
                  onClick={() => setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((x) => x.key !== l.key)))}
                >
                  <Icon.Trash size={14} />
                </Button>
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              leadingIcon={<Icon.Plus size={14} />}
              onClick={() => {
                const line = emptyLine(lines[lines.length - 1]?.locationId ?? '');
                setFocusKey(line.key);
                setLines((ls) => [...ls, line]);
              }}
              disabled={lines.length >= 50}
            >
              Add another item
            </Button>
            <p className="text-xs text-surface-500">
              {canAddItem
                ? <>Item not listed? <button type="button" className="btn-link" onClick={() => setAddingItem(true)}>New item</button></>
                : 'Item not listed? Ask a store controller to add it.'}
            </p>
          </fieldset>

          {error && <Alert tone="danger" title="Cannot receive">{error}</Alert>}

          <div className="entry-actions flex justify-end gap-2 py-3 border-t border-surface-200">
            <Link to="/stock"><Button type="button" variant="ghost" disabled={busy}>Back to stock</Button></Link>
            <Button type="submit" variant="primary" loading={busy}>Receive stock</Button>
          </div>
        </form>
      )}

      {addingItem && (
        <Drawer open onClose={() => setAddingItem(false)} title="New item" description="Add the item to the catalogue as a Stores item, then enter the quantity received on this delivery." width="md">
          {/* A new item here is Stores stock: a new Projects item has no project, so the counter can't take it. */}
          <MaterialForm
            section="STORES"
            fixedBy="Receive stock"
            onCancel={() => setAddingItem(false)}
            onSaved={itemAdded}
            onError={(err) => toast.error('Could not add item', err.message)}
          />
        </Drawer>
      )}

      {addingSupplier && canAddSupplier && (
        <Drawer open onClose={() => setAddingSupplier(false)} title="New supplier" description="Add the supplier, then carry on with this delivery. Names must be unique, ignoring case and spacing." width="md">
          <SupplierForm
            onCancel={() => setAddingSupplier(false)}
            onSaved={(s) => { setAddingSupplier(false); suppliers.reload(); setSupplierId(s.id); }}
            onSuccess={() => toast.success('Supplier added')}
            onError={(err) => toast.error('Could not add supplier', err.message)}
          />
        </Drawer>
      )}
    </div>
  );
}
