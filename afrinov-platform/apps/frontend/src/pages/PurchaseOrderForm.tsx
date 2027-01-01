// The purchase order form, on its own pages rather than in a drawer: the
// order has grown to the template's Inputs sheet (supplier, order and
// delivery information, lines, remarks), which a narrow drawer squeezed, and
// a click outside a drawer threw away what was typed. A page can be linked to
// (/purchase-orders/new, /purchase-orders/:id/edit) and Back works.
//
// New: a buyer can Save draft and come back with the quoted prices, or
// Create & submit for approval in one go. Edit: prices, delivery dates, VAT,
// details and remarks while the order is editable; materials and quantities
// are fixed once raised.
//
// Ordering is split by kind (Stores ordering roadmap). New purchase order is
// Procurement's: for one project, holding that project's material, and + New
// item adds a Projects item for it. Store → Order stock uses the same form in
// its Stores form: no project, and Stores items from the catalogue only. The
// store re-orders what it always stocks, so it has no + New item; a new
// Stores item is added on Materials first. An order's edit page follows its
// kind, as the server does.
//
// The re-order list, a supplier's page and an item's page link to the new
// form with what to order: ?supplierId=…&materialIds=a,b. The supplier and
// lines are filled in, prices from unit cost and quantities up to Required
// Stock where it is set. Without a supplier, the items' last supplier is
// suggested when they share one.
import { useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Field, Input, Select, Textarea } from '../components/Field';
import { Alert } from '../components/Alert';
import { Icon } from '../components/Icon';
import { Skeleton } from '../components/Skeleton';
import { ErrorState } from '../components/EmptyState';
import { NoAccess } from '../components/NoAccess';
import { useToast } from '../components/Toast';
import { api, type ApiError } from '../api/client';
import { useAuth } from '../auth';
import { Drawer } from '../components/Modal';
import { MaterialForm } from '../components/MaterialForm';
import { GROUPS, itemGroupLabels, itemsForProject } from '../lib/projectItems';
import { usePermissions } from '../hooks/usePermissions';
import type { Material } from '../api/types';
import { formatNumber } from '../lib/format';
import { sectionOf, suggestedProject } from '../lib/categories';
import { formatMoney, formatRate, priceLines } from '../lib/poMoney';
import { ORDER_PERMISSION, ORDER_SECTION, kindOfPath, orderKindOf, orderPath } from '../lib/orderKind';
import { QuantityInput } from '../components/QuantityInput';
import { useUnits } from '../hooks/useUnits';
import { firstLineQuantityError, readQuantity } from '../lib/quantity';
import { useIdempotencyKey } from '../lib/idempotency';
import {
  PurchaseOrderDetailsFields, SupplierDetailsFields, checkDetails, detailsBody, draftFromOrder, supplierDetails,
  type OrderDetails, type OrderDetailsDraft,
} from '../components/PurchaseOrderDetailsFields';

const ORDERS = { label: 'Purchase orders', to: '/purchase-orders' };

/** The Material choice that adds an item to the catalogue from its line. */
const NEW_ITEM = '__new_item__';

interface Supplier {
  id: string; name: string; active: boolean; currency?: string; vendorCode?: string | null; paymentTerms?: string | null;
  contactName?: string | null; contactPhone?: string | null; contactEmail?: string | null; address?: string | null;
}
/**
 * A line being typed. `key` stays with the line as others are added or removed;
 * `priceFilled` says its price came from unit cost, not from the buyer.
 */
interface DraftLine { key: number; materialId: string; orderedQty: string; unitPrice: string; priceFilled: boolean; discountPercent: string; deliveryDate: string }

let nextLineKey = 1;
const blankLine = (): DraftLine => ({ key: nextLineKey++, materialId: '', orderedQty: '', unitPrice: '', priceFilled: false, discountPercent: '', deliveryDate: '' });

/**
 * A discount is blank (none) or 0–100%, to 2 places, by the server's rule
 * (procurement.routes.ts): x 100 is a whole number to 6 places, as 4.35 x 100
 * is 434.99999999999994 in floating point.
 */
const badDiscount = (v: string) => {
  if (v.trim() === '') return false;
  const n = Number(v);
  // To 4 places, as a supplier's discount may need (5/18 off is 27.7778%).
  return !(Number.isFinite(n) && n >= 0 && n <= 100 && Number.isInteger(Math.round(n * 10000 * 1e6) / 1e6));
};

/**
 * What a line that was started still lacks, or null. An empty line is only left
 * out of the order; one with something on it is never dropped without a word,
 * as lines can't be added once the order is raised. Its date isn't counted: a
 * line can take one from the others (alignToLatest). A quantity that isn't a
 * usable number is refused by its own check.
 */
export function unfinishedLine(l: { materialId: string; orderedQty: string; unitPrice: string; discountPercent: string }, line: number): string | null {
  const typed = [l.orderedQty, l.unitPrice, l.discountPercent].some((v) => v.trim() !== '');
  if (!l.materialId) return typed ? `Line ${line} has no material. Choose one, or remove the line.` : null;
  return l.orderedQty.trim() === '' ? `Line ${line} has no quantity. Enter one, or remove the line.` : null;
}

/** One opening of the new-item drawer: the line it is for, and which opening it is. */
interface NewItemSession { key: number; session: number }
let nextSession = 1;

/** An item's unit cost as a starting price; a cost of 0 is a price of 0, not none. */
const priceFrom = (cost: string | null | undefined) => (cost != null && cost !== '' ? String(Number(cost)) : '');
/** Unit costs are in rand, so only a rand order starts from them: R100 is not US$100. */
function startingPrice(cost: string | null | undefined, currency: string): Pick<DraftLine, 'unitPrice' | 'priceFilled'> {
  const unitPrice = currency === 'ZAR' ? priceFrom(cost) : '';
  return { unitPrice, priceFilled: unitPrice !== '' };
}
interface ReorderRow { materialId: string; reorderQuantity: string; lastSupplier?: { id: string } | null }

/** An order as the list gives it: enough to see which open orders already hold an item. */
export interface OpenOrder { number: string; status: string; lines: Array<{ materialId: string; orderedQty: string | number }> }

/**
 * The drafts and orders waiting to be signed that already hold an item, and
 * how much each holds (F11-6). Signed orders are counted by what needs
 * ordering already, so they are left out here.
 */
export function openOrdersOf(orders: readonly OpenOrder[], materialId: string): Array<{ number: string; status: string; qty: number }> {
  return orders
    .filter((o) => o.status === 'DRAFT' || o.status === 'PENDING_APPROVAL')
    .map((o) => ({ number: o.number, status: o.status, qty: o.lines.filter((l) => l.materialId === materialId).reduce((a, l) => a + Number(l.orderedQty), 0) }))
    .filter((o) => o.qty > 0);
}

const SETTING_KEYS = [
  'purchaseOrders.vatRate', 'purchaseOrders.deliveryTo', 'purchaseOrders.deliveryAddress', 'purchaseOrders.deliveryCountry',
  'purchaseOrders.deliveryContactName', 'purchaseOrders.deliveryContactPhone',
];

/**
 * A line's delivery date as the form shows it: its own date, or the order's
 * expected delivery when it has none, so the lines follow the order's date
 * until one is changed. Only a date of its own is saved with the line; the
 * rest stay "due on the expected delivery" on the server.
 */
function shownLineDate(own: string, expected: string): string { return own || expected; }
/** What to keep for a line when its date is changed: nothing if it matches the order's. */
function ownLineDate(picked: string, expected: string): string { return picked === expected ? '' : picked; }

/**
 * Keeps the order's expected delivery on its latest line's date. Lines without
 * a date of their own show the expected delivery, so when the latest date
 * changes each keeps the date it showed (it becomes its own), and a line on the
 * latest date follows the order's date again. Changing one line never moves another.
 */
export function alignToLatest(dates: string[], expected: string): { dates: string[]; expected: string } {
  const shown = dates.map((d) => shownLineDate(d, expected));
  const latest = shown.filter(Boolean).sort().at(-1) ?? '';
  if (!latest || latest === expected) return { dates, expected };
  return { dates: shown.map((d) => (d === latest ? '' : d)), expected: latest };
}

// The line columns, in the order of the purchase order template and the
// Manhours and Material workbook: item, units, quantity, unit price, subtotal,
// then the delivery date. Units comes from the item; the subtotal is unit
// price x quantity, before VAT.
const NEW_LINE_GRID = 'grid grid-cols-12 md:grid-cols-[minmax(0,1fr)_4.5rem_6rem_7.5rem_5.5rem_8.5rem_9.5rem_2.5rem] gap-2';
const EDIT_LINE_GRID = 'grid grid-cols-12 md:grid-cols-[minmax(0,1fr)_4.5rem_5rem_7.5rem_5.5rem_8.5rem_9.5rem] gap-2';
/** A read-only cell beside the inputs: the line's units, quantity or subtotal. */
function LineValue({ label, children, align = 'left' }: { label: string; children: React.ReactNode; align?: 'left' | 'right' }) {
  return <output aria-label={label} className={`block py-2 text-sm text-surface-700 truncate ${align === 'right' ? 'text-right font-mono' : ''}`}>{children}</output>;
}

function checkVat(vatRate: string): string | null {
  const rate = Number(vatRate);
  return vatRate.trim() === '' || !Number.isFinite(rate) || rate < 0 || rate > 100 ? 'VAT rate must be between 0 and 100.' : null;
}

/** The buttons at the foot of either form. */
function FormFooter({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2 pt-4 border-t border-surface-200">{children}</div>;
}

// ── New purchase order ──────────────────────────────────────────────────
export function NewPurchaseOrder() { return <NewOrder stores={false} />; }

/** Stores → Order stock → New order: the same form, for Stores items without a project. */
export function NewStockOrder() { return <NewOrder stores />; }

function NewOrder({ stores }: { stores: boolean }) {
  const { hasPermission } = usePermissions();
  if (!hasPermission(stores ? 'stores:order' : 'procurement:manage')) {
    return stores
      ? <NoAccess title="New stock order" action="order stock for the store" section={ORDER_SECTION.stores} />
      : <NoAccess title="New purchase order" action="raise purchase orders" section={ORDERS} ask="a buyer in Procurement" />;
  }
  return <NewPurchaseOrderForm stores={stores} />;
}

/**
 * Renders the new-order form with supplier, Settings and buyer defaults.
 * Saves a draft and optionally submits it; a failed submission opens the saved
 * draft with an error toast, while a failed save leaves the form open.
 */
function NewPurchaseOrderForm({ stores }: { stores: boolean }) {
  const section = stores ? ORDER_SECTION.stores : ORDERS;
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const suppliersReq = useApi<Supplier[]>('/suppliers');
  const materialsReq = useApi<Material[]>('/materials');
  const { kindOf } = useUnits();
  const suppliers = suppliersReq.data ?? [];
  // Items added from an order line, until the catalogue is loaded again.
  const [added, setAdded] = useState<Material[]>([]);
  const catalogue = [...(materialsReq.data ?? []), ...added.filter((a) => !materialsReq.data?.some((m) => m.id === a.id))];
  // A Stores order holds Stores items only, a project order Projects items only:
  // those added for its project, then those with no project yet (ADR-046).
  const materials = catalogue.filter((m) => sectionOf(m.category) === (stores ? 'STORES' : 'PROJECTS'));
  const [supplierId, setSupplierId] = useState('');
  const [notes, setNotes] = useState('');
  const [expected, setExpected] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  // null until the buyer types a rate: then it follows the supplier's currency.
  const [vatOverride, setVatOverride] = useState<string | null>(null);
  const [details, setDetails] = useState<OrderDetailsDraft>(() => ({ ...draftFromOrder({}), afrinovContact: user?.name ?? '' }));
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  // A retry after a dropped connection opens the first draft, not a second (system audit D5).
  const idem = useIdempotencyKey('create-purchase-order');
  const [validation, setValidation] = useState<string | null>(null);
  const settings = useApi<Record<string, unknown>>(`/settings/values?keys=${SETTING_KEYS.join(',')}`);
  const settingRate = Number(settings.data?.['purchaseOrders.vatRate'] ?? 15);
  const supplier = suppliers.find((s) => s.id === supplierId);
  const currency = supplier?.currency ?? 'ZAR';
  const vatRate = vatOverride ?? String(currency === 'ZAR' ? settingRate : 0);
  const preview = priceLines(lines.filter((l) => l.materialId && readQuantity(l.orderedQty) > 0).map((l) => ({ ...l, orderedQty: String(readQuantity(l.orderedQty)) })), Number(vatRate) || 0);
  // The order's project is the buyer's choice; no line fixes it.
  const orderProject = stores ? '' : details.projectNumber;
  // A Stores order offers every Stores item. A project order narrows to its
  // project's items once it has one (ADR-046); until then it offers them all.
  const grouped = !stores && !!orderProject;
  // Each line's own list: another project's item is offered only on the line
  // that holds it now, never on the others, and not once it is changed.
  const lineMaterials = (materialId: string) => (grouped ? itemsForProject(materials, orderProject, new Set([materialId])) : { own: materials, unassigned: [] as Material[], held: [] as Material[] });
  const groups = itemGroupLabels(orderProject);
  // Each row's subtotal, for its Subtotal column (blank until it has a quantity and a price).
  const rowMoney = priceLines(lines.map((l) => ({ ...l, orderedQty: readQuantity(l.orderedQty) > 0 ? readQuantity(l.orderedQty) : 0 })), Number(vatRate) || 0).lines;

  // The delivery block starts from Settings, once they arrive, keeping anything already typed.
  const [deliverySeeded, setDeliverySeeded] = useState(false);
  if (settings.data && !deliverySeeded) {
    setDeliverySeeded(true);
    setDetails((d) => {
      const fill = (k: 'deliveryTo' | 'deliveryAddress' | 'deliveryCountry' | 'deliveryContactName' | 'deliveryContactPhone') =>
        d[k] || String(settings.data?.[`purchaseOrders.${k}`] ?? '');
      return {
        ...d, deliveryTo: fill('deliveryTo'), deliveryAddress: fill('deliveryAddress'), deliveryCountry: fill('deliveryCountry'),
        deliveryContactName: fill('deliveryContactName'), deliveryContactPhone: fill('deliveryContactPhone'),
      };
    });
  }

  /**
   * Selects the supplier, resets the VAT override, and replaces payment terms
   * and supplier details. An unknown or empty id blanks those details. Prices
   * filled in from unit cost go when the order leaves rand and come back when
   * it returns to rand; a price the buyer typed stays.
   */
  function chooseSupplier(id: string) {
    setSupplierId(id);
    setVatOverride(null);
    // Payment terms and the supplier block follow the supplier, as the template looks them up.
    const chosen = suppliers.find((s) => s.id === id);
    setDetails((d) => ({ ...d, paymentTerms: chosen?.paymentTerms ?? '', ...supplierDetails(chosen) }));
    const next = chosen?.currency ?? 'ZAR';
    if ((currency === 'ZAR') === (next === 'ZAR')) return;
    setLines((l) => l.map((row) => {
      if (!row.priceFilled && (next !== 'ZAR' || row.unitPrice.trim() !== '')) return row;
      return { ...row, ...startingPrice(materials.find((m) => m.id === row.materialId)?.unitCost, next) };
    }));
  }
  // What the link asked for, applied once the suppliers, items and (for the
  // quantities) stock status have loaded. Unknown or inactive ones are skipped.
  const [params] = useSearchParams();
  const [preset, setPreset] = useState(() => {
    const ids = (params.get('materialIds') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const sup = params.get('supplierId') ?? '';
    return ids.length > 0 || sup ? { supplierId: sup, materialIds: [...new Set(ids)] } : null;
  });
  const [filledFromLink, setFilledFromLink] = useState(false);
  const reorder = useApi<ReorderRow[]>(preset && preset.materialIds.length > 0 ? '/reports/stock-status' : null);
  // What needs ordering counts only signed orders, so a draft or an order
  // waiting to be signed would be ordered again (F11-6): they are taken off
  // too, and the line says where they are.
  const waiting = useApi<OpenOrder[]>(preset && preset.materialIds.length > 0 ? `/purchase-orders?kind=${stores ? 'stores' : 'projects'}` : null);
  const [alreadyOrdered, setAlreadyOrdered] = useState<Record<string, string>>({});
  // When the other orders couldn't be read, nothing is known about what they
  // hold, so no quantity is filled in: a full shortfall could order it twice.
  const [othersUnchecked, setOthersUnchecked] = useState(false);
  if (preset && suppliersReq.data && materialsReq.data && (preset.materialIds.length === 0 || ((reorder.data || reorder.error) && (waiting.data || waiting.error)))) {
    setPreset(null);
    const asked = (reorder.data ?? []).filter((r) => preset.materialIds.includes(r.materialId));
    const lastSuppliers = [...new Set(asked.map((r) => r.lastSupplier?.id ?? ''))];
    const suggested = preset.supplierId || (lastSuppliers.length === 1 ? lastSuppliers[0]! : '');
    const presetSupplier = suppliers.find((s) => s.id === suggested && s.active);
    if (presetSupplier) chooseSupplier(presetSupplier.id);
    const presetCurrency = presetSupplier?.currency ?? 'ZAR';
    const toOrder = new Map(asked.map((r) => [r.materialId, Number(r.reorderQuantity)]));
    const notes: Record<string, string> = {};
    const unchecked = !!waiting.error;
    setOthersUnchecked(unchecked);
    const presetLines = preset.materialIds
      .map((id) => materials.find((m) => m.id === id && m.active))
      .filter((m): m is Material => !!m)
      .map((m) => {
        if (unchecked) {
          notes[m.id] = 'Other orders could not be checked for this item, so the quantity is left for you: look for a draft or an order waiting to be signed before you fill it in.';
          return { ...blankLine(), materialId: m.id, orderedQty: '', ...startingPrice(m.unitCost, presetCurrency) };
        }
        const open = openOrdersOf(waiting.data ?? [], m.id);
        const held = open.reduce((a, o) => a + o.qty, 0);
        const qty = Math.max(0, Math.round(((toOrder.get(m.id) ?? 0) - held) * 1e4) / 1e4);
        if (held > 0) {
          const where = open.map((o) => `${o.number} (${o.status === 'DRAFT' ? 'draft' : 'waiting to be signed'})`).join(', ');
          notes[m.id] = `${formatNumber(held)} ${m.unitOfMeasure} already on ${where}: ${qty > 0 ? `filled with the ${formatNumber(qty)} still short` : 'nothing more is short'}.`;
        }
        return { ...blankLine(), materialId: m.id, orderedQty: qty > 0 ? String(qty) : '', ...startingPrice(m.unitCost, presetCurrency) };
      });
    setAlreadyOrdered(notes);
    if (presetLines.length > 0) { setLines(presetLines); setFilledFromLink(true); }
    // Ordered from an item's page: its tagged project is suggested, not fixed.
    const hint = stores ? '' : presetLines.map((l) => suggestedProject(materials.find((m) => m.id === l.materialId)!)).find(Boolean);
    if (hint && !details.projectNumber) setDetails((d) => ({ ...d, projectNumber: hint }));
  }

  function addLine() { setLines((l) => [...l, blankLine()]); }
  function updateLine(i: number, patch: Partial<DraftLine>) {
    setLines((l) => l.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  }
  // + New item: material the client needs that isn't in the catalogue yet is
  // added from its line, as a Projects item for the order's project. Not on a
  // stock order: the store orders Stores items already in the catalogue.
  const mayAddItems = usePermissions().hasPermission('materials:create');
  const canAddItem = !stores && mayAddItems;
  // The drawer opening on screen, if any. The ref is what a save that finishes
  // later checks: unless the drawer is still that same opening (not closed,
  // nor closed and opened again), the item stays in the catalogue but goes on no line.
  const [newItemFor, setNewItemFor] = useState<NewItemSession | null>(null);
  const openFor = useRef<NewItemSession | null>(null);
  function openNewItem(key: number) { const s = { key, session: nextSession++ }; openFor.current = s; setNewItemFor(s); }
  // The new item is a Projects item for the order's project, or none yet if the order has none (ADR-046).
  function startNewItem(key: number) {
    openNewItem(key);
  }
  function closeNewItem() { openFor.current = null; setNewItemFor(null); }
  function itemAdded(saved: Material, from: NewItemSession) {
    setAdded((a) => [...a, saved]);
    materialsReq.reload();
    if (openFor.current?.session !== from.session) {
      toast.success(`${saved.sku} added to the catalogue`);
      return;
    }
    closeNewItem();
    // A project order holds Projects items only.
    if (sectionOf(saved.category) !== 'PROJECTS') {
      toast.error(`${saved.sku} added to the catalogue, but not to this order`, 'It is a Stores item, which the store orders from Store → Order stock.');
      return;
    }
    chooseMaterial(from.key, saved.id, saved);
    toast.success(`${saved.sku} added to the catalogue and to the order`);
  }

  function chooseMaterial(key: number, materialId: string, item?: Material) {
    if (materialId === NEW_ITEM) { startNewItem(key); return; }
    // A rand order starts from the item's unit cost; the buyer types the quoted price over it.
    const chosen = item ?? materials.find((m) => m.id === materialId);
    const cost = chosen?.unitCost;
    // The first item tagged with an open project suggests the order's project, until one is chosen.
    const hint = !stores && chosen ? suggestedProject(chosen) : '';
    if (hint && !details.projectNumber) setDetails((d) => ({ ...d, projectNumber: hint }));
    setLines((l) => l.map((row) => {
      if (row.key !== key) return row;
      // A price filled from the item the line held follows the new item; one the buyer typed stays.
      const filled = row.priceFilled || !row.unitPrice.trim();
      return { ...row, materialId, ...(filled ? startingPrice(cost, currency) : {}) };
    }));
  }
  function removeLine(i: number) { applyDates(lines.filter((_, idx) => idx !== i), expected); }
  /**
   * Sets the lines and the expected delivery together, the expected delivery on
   * the latest line's date, and returns what it set. The Expected delivery field
   * calls it once its date is committed (on leaving it, and on saving), not on
   * each keystroke, so a part-typed date never lands on the lines (Qodo, PR #133).
   */
  function applyDates(nextLines: DraftLine[], nextExpected: string) {
    const aligned = alignToLatest(nextLines.map((l) => l.deliveryDate), nextExpected);
    const alignedLines = nextLines.map((l, idx) => ({ ...l, deliveryDate: aligned.dates[idx]! }));
    setLines(alignedLines);
    setExpected(aligned.expected);
    return { lines: alignedLines, expected: aligned.expected };
  }

  async function save(submit: boolean) {
    setValidation(null);
    if (!supplierId) { setValidation('Select a supplier.'); return; }
    if (!stores && !orderProject) { setValidation('Choose the project this order is for.'); return; }
    const dated = applyDates(lines, expected);
    const unfinished = dated.lines.map((l, i) => unfinishedLine(l, i + 1)).find(Boolean);
    if (unfinished) { setValidation(unfinished); return; }
    const validLines = dated.lines.filter((l) => l.materialId && readQuantity(l.orderedQty) > 0);
    if (validLines.length === 0) { setValidation('Add at least one line with a positive quantity.'); return; }
    const badQuantity = firstLineQuantityError(dated.lines.flatMap((l, i) => {
      if (!l.materialId || l.orderedQty.trim() === '') return [];
      const unit = catalogue.find((m) => m.id === l.materialId)?.unitOfMeasure ?? '';
      return [{ text: l.orderedQty, kind: kindOf(unit), unit, line: i + 1 }];
    }));
    if (badQuantity) { setValidation(badQuantity); return; }
    if (validLines.some((l) => l.unitPrice.trim() !== '' && !(Number(l.unitPrice) >= 0))) { setValidation('A unit price must be 0 or more, or left blank.'); return; }
    if (validLines.some((l) => badDiscount(l.discountPercent))) { setValidation('A discount must be between 0% and 100%, to 4 decimals, or left blank.'); return; }
    const problem = checkVat(vatRate) ?? checkDetails(details);
    if (problem) { setValidation(problem); return; }
    setBusy(submit ? 'submit' : 'draft');
    let createdId: string | null = null;
    try {
      const orderBody = {
        supplierId,
        notes: notes.trim() || undefined,
        expectedDeliveryDate: dated.expected || undefined,
        vatRate: Number(vatRate),
        ...detailsBody({ ...details, projectNumber: orderProject }, 'create'),
        lines: validLines.map((l) => ({
          materialId: l.materialId,
          orderedQty: readQuantity(l.orderedQty),
          ...(l.unitPrice.trim() !== '' ? { unitPrice: Number(l.unitPrice) } : {}),
          ...(Number(l.discountPercent) > 0 ? { discountPercent: Number(l.discountPercent) } : {}),
          ...(l.deliveryDate ? { deliveryDate: l.deliveryDate } : {}),
        })),
      };
      const created = await api.post<{ id: string; number: string }>('/purchase-orders', orderBody, { idempotencyKey: idem.keyFor(orderBody) });
      createdId = created.id;
      idem.confirm();
      if (submit) await api.post(`/purchase-orders/${created.id}/submit`);
      toast.success(submit ? `${created.number} submitted for approval` : `${created.number} saved as a draft`);
      navigate(orderPath({ id: created.id, projectNumber: orderProject || null }));
    } catch (err) {
      const e = err as ApiError;
      // The draft was saved but submitting failed: open it, where it can be submitted again.
      if (createdId) {
        toast.error('Saved as a draft, but not submitted', e.message);
        navigate(orderPath({ id: createdId, projectNumber: orderProject || null }));
      } else {
        idem.resolve(err);
        toast.error('Could not save the purchase order', e.message);
        setValidation(e.message);
      }
    } finally { setBusy(null); }
  }

  // Only when they never loaded: a failed refresh keeps what was loaded, and the order being typed.
  if ((suppliersReq.error && !suppliersReq.data) || (materialsReq.error && !materialsReq.data)) {
    return <ErrorState error={suppliersReq.error ?? materialsReq.error} onRetry={() => { suppliersReq.reload(); materialsReq.reload(); }} />;
  }

  return (
    <div>
      <PageHeader
        title={stores ? 'New stock order' : 'New purchase order'}
        description={stores
          ? 'Stores items for the shelf, laid out like the purchase order template. Save a draft to finish later, or submit it for approval.'
          : "One project's material, laid out like the purchase order template. Save a draft to finish later, or submit it for approval."}
        breadcrumb={[section, { label: 'New' }]}
      />
      {/* No submit button: Enter in a field would press it, and send a half-typed order for approval. */}
      <form onSubmit={(e) => e.preventDefault()} className="surface-card p-5 space-y-6 max-w-5xl" noValidate>
        <fieldset className="space-y-3">
          <legend className="text-eyebrow mb-1">Supplier information</legend>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <Field label="Supplier" htmlFor="po-sup" required className="md:col-span-2" error={validation && !supplierId ? validation : null}>
              <Select id="po-sup" value={supplierId} onChange={(e) => chooseSupplier(e.target.value)} invalid={!!validation && !supplierId}>
                <option value="">— select —</option>
                {suppliers.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.vendorCode ? `${s.vendorCode} — ` : ''}{s.name}</option>)}
              </Select>
            </Field>
            <Field label="Currency" htmlFor="po-currency" help="From the supplier.">
              <Input id="po-currency" value={currency} readOnly disabled />
            </Field>
            <Field label="VAT rate (%)" htmlFor="po-vat" help={currency === 'ZAR' ? `Rand orders start at ${formatRate(settingRate)}.` : `${currency} orders start at 0%.`}>
              <Input id="po-vat" type="number" min="0" max="100" step="0.01" value={vatRate} onChange={(e) => setVatOverride(e.target.value)} />
            </Field>
            <Field label="Expected delivery" htmlFor="po-expected" help="The latest delivery date of the lines. A line without a date of its own is due then.">
              <Input id="po-expected" type="date" value={expected} onChange={(e) => setExpected(e.target.value)} onBlur={() => applyDates(lines, expected)} />
            </Field>
          </div>
          {supplier && <SupplierDetailsFields value={details} onChange={setDetails} idPrefix="po-new-supplier" supplier={supplier} />}
        </fieldset>

        <PurchaseOrderDetailsFields
          value={{ ...details, projectNumber: orderProject }}
          onChange={setDetails}
          idPrefix="po-new"
          hideProject={stores}
          requireProject={!stores}
        />

        <fieldset>
          <div className="flex items-center justify-between mb-2">
            <legend className="text-eyebrow">Lines</legend>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" type="button" onClick={addLine} leadingIcon={<Icon.Plus size={12} />}>Add line</Button>
            </div>
          </div>
          {lines.length === 0 && <p className="text-meta italic">No lines yet.</p>}
          {filledFromLink && (
            <p className="text-meta mb-2">{othersUnchecked
              ? `Filled in from what needs ordering, but other orders could not be checked, so quantities are left blank.${currency === 'ZAR' ? ' Prices start from unit cost.' : ''} Fill in what you are ordering.`
              : `Filled in from what needs ordering: quantities bring each item up to its Required Stock, less what other orders already hold${currency === 'ZAR' ? ', and prices start from unit cost' : ''}. Change them to what you are ordering.`}</p>
          )}
          {currency !== 'ZAR' && lines.length > 0 && (
            <p className="text-meta mb-2">Unit costs are in rand, so prices are not filled in on a {currency} order. Enter the prices the supplier quoted.</p>
          )}
          <div className={`hidden md:grid ${NEW_LINE_GRID} text-meta mb-1`}>
            <span>Material</span><span>Units</span><span>Quantity</span><span className="text-right">Unit price</span><span className="text-right">Discount %</span><span className="text-right">Subtotal</span><span>Delivery date</span><span />
          </div>
          <div className="space-y-2">
            {lines.map((l, i) => (
              <div key={l.key} className={`${NEW_LINE_GRID} items-start`}>
                <div className="col-span-12 md:col-span-1">
                  <Select value={l.materialId} onChange={(e) => chooseMaterial(l.key, e.target.value)} aria-label={`Line ${i + 1} material`}>
                    <option value="">Material…</option>
                    {/* Not in the catalogue yet: added from the line, for the order's project (ADR-046). */}
                    {canAddItem && <option value={NEW_ITEM}>+ New item…</option>}
                    {(() => {
                      const offered = lineMaterials(l.materialId);
                      return !grouped
                        ? offered.own.map((m) => <option key={m.id} value={m.id}>{m.sku} — {m.name}</option>)
                        : GROUPS.map((key) => (offered[key].length === 0 ? null : (
                          <optgroup key={key} label={groups[key]}>
                            {offered[key].map((m) => <option key={m.id} value={m.id}>{m.sku} — {m.name}</option>)}
                          </optgroup>
                        )));
                    })()}
                  </Select>
                  {alreadyOrdered[l.materialId] && <p className="text-xs text-warning-700 mt-1">{alreadyOrdered[l.materialId]}</p>}
                </div>
                <div className="col-span-3 md:col-span-1">
                  <LineValue label={`Line ${i + 1} units`}>{materials.find((m) => m.id === l.materialId)?.unitOfMeasure ?? '—'}</LineValue>
                </div>
                <div className="col-span-3 md:col-span-1">
                  <QuantityInput kind={kindOf(materials.find((m) => m.id === l.materialId)?.unitOfMeasure)} placeholder="Qty" value={l.orderedQty} onChange={(e) => updateLine(i, { orderedQty: e.target.value })} aria-label={`Line ${i + 1} quantity`} />
                </div>
                <div className="col-span-3 md:col-span-1">
                  <Input type="number" min="0" step="0.01" inputMode="decimal" placeholder="Unit price" value={l.unitPrice} onChange={(e) => updateLine(i, { unitPrice: e.target.value, priceFilled: false })} aria-label={`Line ${i + 1} unit price`} className="text-right" />
                </div>
                <div className="col-span-3 md:col-span-1">
                  {/* Off the unit price, as the supplier quotes it: the saving counts toward Procurement's KPIs. */}
                  <Input type="number" min="0" max="100" step="0.0001" inputMode="decimal" placeholder="0" value={l.discountPercent} onChange={(e) => updateLine(i, { discountPercent: e.target.value })} aria-label={`Line ${i + 1} discount percent`} className="text-right" />
                </div>
                <div className="col-span-3 md:col-span-1">
                  <LineValue label={`Line ${i + 1} subtotal`} align="right">
                    {readQuantity(l.orderedQty) > 0 && rowMoney[i]?.subtotal ? formatMoney(rowMoney[i]!.subtotal, currency) : '—'}
                  </LineValue>
                </div>
                <div className="col-span-10 md:col-span-1">
                  <Input
                    type="date" value={shownLineDate(l.deliveryDate, expected)}
                    onChange={(e) => applyDates(lines.map((row, idx) => (idx === i ? { ...row, deliveryDate: ownLineDate(e.target.value, expected) } : row)), expected)}
                    aria-label={`Line ${i + 1} delivery date`}
                    title={l.deliveryDate ? 'This line’s own delivery date' : 'The expected delivery, until changed for this line'}
                    className={l.deliveryDate ? undefined : 'text-surface-500'}
                  />
                </div>
                <div className="col-span-2 md:col-span-1 flex md:justify-center">
                  <Button size="sm" variant="ghost" type="button" onClick={() => removeLine(i)} aria-label={`Remove line ${i + 1}`} leadingIcon={<Icon.Trash size={14} />}><span className="md:hidden">Remove</span></Button>
                </div>
              </div>
            ))}
          </div>
          {lines.length > 0 && (
            <dl className="mt-3 ml-auto text-sm grid grid-cols-2 gap-x-6 gap-y-1 w-full sm:w-72" aria-label="Order total">
              {Number(preview.totals.discount ?? 0) > 0 && (
                <><dt className="text-surface-500">Line discounts</dt><dd className="text-right font-mono text-success-700">−{formatMoney(preview.totals.discount, currency)}</dd></>
              )}
              <dt className="text-surface-500">Subtotal</dt><dd className="text-right font-mono">{formatMoney(preview.totals.subtotal, currency)}</dd>
              <dt className="text-surface-500">VAT {formatRate(Number(vatRate) || 0)}</dt><dd className="text-right font-mono">{formatMoney(preview.totals.vat, currency)}</dd>
              <dt className="font-semibold">Total</dt><dd className="text-right font-mono font-semibold">{formatMoney(preview.totals.net, currency)}</dd>
              {preview.totals.unpricedLines > 0 && (
                <dd className="col-span-2 text-meta text-warning-700 text-right">
                  {preview.totals.unpricedLines === 1 ? '1 line has' : `${preview.totals.unpricedLines} lines have`} no price yet. Save a draft and add prices when the quote arrives.
                </dd>
              )}
            </dl>
          )}
        </fieldset>

        <Field label="Remarks" htmlFor="po-notes" help="Printed under the lines, as on the template.">
          <Textarea id="po-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {validation && supplierId && <Alert tone="danger" title="Cannot save">{validation}</Alert>}

        <FormFooter>
          <Link to={section.to} className="btn-ghost">Cancel</Link>
          <Button variant="secondary" type="button" onClick={() => void save(false)} loading={busy === 'draft'} disabled={busy !== null}>Save draft</Button>
          <Button variant="primary" type="button" onClick={() => void save(true)} loading={busy === 'submit'} disabled={busy !== null}>Create &amp; submit</Button>
        </FormFooter>
      </form>

      {newItemFor !== null && (() => {
        const from = newItemFor;
        const lineNo = lines.findIndex((l) => l.key === from.key) + 1;
        return (
          <Drawer
            open
            onClose={closeNewItem}
            title="New item"
            description={`Material the client needs that isn't in the catalogue yet. It is added as a Projects item ${orderProject ? `for ${orderProject}` : 'with no project yet'}, and goes on line ${lineNo}.`}
            width="md"
          >
            <MaterialForm
              key={from.session}
              section="PROJECTS"
              fixedBy="the purchase order"
              project={orderProject}
              onCancel={closeNewItem}
              // The server answers with the whole item, its section and project included.
              onSaved={(saved) => itemAdded(saved as unknown as Material, from)}
              onError={(err) => toast.error('Could not add item', err.message)}
            />
          </Drawer>
        );
      })()}
    </div>
  );
}

// ── Edit purchase order ─────────────────────────────────────────────────
interface EditLine {
  id: string;
  material: { sku: string; name: string; unitOfMeasure: string; category?: string; projectNumber?: string | null };
  orderedQty: string;
  unitPrice?: string | null;
  /** Percent off the unit price; "0" for none. */
  discountPercent?: string | null;
  deliveryDate?: string | null;
}
interface EditableOrder extends OrderDetails {
  id: string; number: string; status: string; currency?: string; vatRate?: string;
  supplier?: { id: string; name: string; vendorCode?: string | null };
  notes?: string | null; expectedDeliveryDate?: string | null; lines: EditLine[];
}

/** Statuses the server lets an order be edited in (approved only when Settings allow, which the server checks). */
const EDITABLE = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'];

export function EditPurchaseOrder() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = usePermissions();
  const location = useLocation();
  // Each kind of order is edited by its own team: Stores orders by the store, project orders by Procurement.
  const mayEdit = hasPermission(ORDER_PERMISSION.projects) || hasPermission(ORDER_PERMISSION.stores);
  const po = useApi<EditableOrder>(id && mayEdit ? `/purchase-orders/${id}` : null);
  // Not read, so its kind is told by the address it was opened at. The server answers
  // "not found" for an order of the kind this person doesn't see, so that is told here too;
  // anyone who can read it is sent on to its own address below.
  const at = kindOfPath(location.pathname);
  if (!mayEdit || (po.error?.code === 'NOT_FOUND' && !hasPermission(ORDER_PERMISSION[at]))) {
    return at === 'stores'
      ? <NoAccess title="Edit stock order" action="edit the store's stock orders" section={ORDER_SECTION.stores} />
      : <NoAccess title="Edit purchase order" action="edit purchase orders" section={ORDERS} ask="a buyer in Procurement" />;
  }
  if (po.error) return <ErrorState error={po.error} onRetry={po.reload} />;
  if (!po.data) return <div className="surface-card p-6 h-72"><Skeleton h={240} /></div>;
  const kind = orderKindOf(po.data);
  // Opened at the other side's address: the order's own edit page.
  if (kindOfPath(location.pathname) !== kind) return <Navigate to={`${orderPath(po.data)}/edit`} replace />;
  if (!hasPermission(ORDER_PERMISSION[kind])) {
    return (
      <NoAccess
        title={`Edit ${po.data.number}`}
        action={kind === 'stores' ? "edit the store's stock orders" : 'edit purchase orders for projects'}
        section={ORDER_SECTION[kind]}
        ask={kind === 'stores' ? undefined : 'a buyer in Procurement'}
      />
    );
  }
  if (!EDITABLE.includes(po.data.status)) {
    return (
      <div>
        <PageHeader title={`Edit ${po.data.number}`} breadcrumb={[ORDER_SECTION[kind], { label: po.data.number, to: orderPath(po.data) }, { label: 'Edit' }]} />
        <Alert tone="info" title="This order can no longer be edited" className="max-w-2xl">
          Orders can be edited until stock is received against them. <Link to={orderPath(po.data)} className="btn-link">Back to {po.data.number}</Link>
        </Alert>
      </div>
    );
  }
  return <EditPurchaseOrderForm po={po.data} />;
}

/**
 * Renders an edit form using the order's saved details, including supplier
 * overrides. Saves changes through PATCH and returns to the order on success;
 * save errors leave the form open with validation feedback and an error toast.
 */
function EditPurchaseOrderForm({ po }: { po: EditableOrder }) {
  const navigate = useNavigate();
  const toast = useToast();
  const back = orderPath(po);
  const stores = orderKindOf(po) === 'stores';
  const [notes, setNotes] = useState(po.notes ?? '');
  const [expectedDeliveryDate, setExpected] = useState(po.expectedDeliveryDate?.slice(0, 10) ?? '');
  const [vatRate, setVatRate] = useState(String(Number(po.vatRate ?? 15)));
  const [prices, setPrices] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lines.map((l) => [l.id, l.unitPrice === null || l.unitPrice === undefined ? '' : String(Number(l.unitPrice))])),
  );
  const [discounts, setDiscounts] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lines.map((l) => [l.id, Number(l.discountPercent ?? 0) > 0 ? String(Number(l.discountPercent)) : ''])),
  );
  const [dates, setDates] = useState<Record<string, string>>(
    () => Object.fromEntries(po.lines.map((l) => [l.id, l.deliveryDate?.slice(0, 10) ?? ''])),
  );
  /** Sets the lines' dates and the expected delivery together, the expected delivery on the latest line's date. */
  function applyDates(nextDates: Record<string, string>, nextExpected: string) {
    const ids = po.lines.map((l) => l.id);
    const aligned = alignToLatest(ids.map((id) => nextDates[id] ?? ''), nextExpected);
    const alignedDates: Record<string, string> = Object.fromEntries(ids.map((id, idx) => [id, aligned.dates[idx]!]));
    setDates(alignedDates);
    setExpected(aligned.expected);
    return { dates: alignedDates, expected: aligned.expected };
  }
  const [details, setDetails] = useState<OrderDetailsDraft>(() => draftFromOrder(po));
  const [busy, setBusy] = useState(false);
  // Each line's subtotal at the prices being typed, for its Subtotal column.
  const editMoney = priceLines(po.lines.map((l) => ({ orderedQty: l.orderedQty, unitPrice: prices[l.id]?.trim() ? prices[l.id] : null, discountPercent: discounts[l.id] || 0 })), Number(vatRate) || 0).lines;
  const [validation, setValidation] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation(null);
    const badPrice = po.lines.find((l) => prices[l.id]!.trim() !== '' && !(Number(prices[l.id]) >= 0));
    if (badPrice) { setValidation(`Enter a price of 0 or more for ${badPrice.material.sku}, or leave it blank.`); return; }
    const badLineDiscount = po.lines.find((l) => badDiscount(discounts[l.id] ?? ''));
    if (badLineDiscount) { setValidation(`Enter a discount between 0% and 100% for ${badLineDiscount.material.sku}, or leave it blank.`); return; }
    const problem = checkVat(vatRate) ?? checkDetails(details);
    if (problem) { setValidation(problem); return; }
    const rate = Number(vatRate);
    const dated = applyDates(dates, expectedDeliveryDate);
    // Only the lines whose price or date changed are sent.
    const linePrices = po.lines
      .map((l) => ({ lineId: l.id, before: l.unitPrice === null || l.unitPrice === undefined ? null : Number(l.unitPrice), after: prices[l.id]!.trim() === '' ? null : Number(prices[l.id]) }))
      .filter((p) => p.before !== p.after)
      .map(({ lineId, after }) => ({ lineId, unitPrice: after }));
    // Only the lines whose discount changed are sent.
    const lineDiscounts = po.lines
      .map((l) => ({ lineId: l.id, before: Number(l.discountPercent ?? 0), after: Number(discounts[l.id] || 0) }))
      .filter((d) => d.before !== d.after)
      .map(({ lineId, after }) => ({ lineId, discountPercent: after }));
    const lineDeliveryDates = po.lines
      .filter((l) => (l.deliveryDate?.slice(0, 10) ?? '') !== dated.dates[l.id])
      .map((l) => ({ lineId: l.id, deliveryDate: dated.dates[l.id] || null }));
    setBusy(true);
    try {
      await api.patch(`/purchase-orders/${po.id}`, {
        notes: notes.trim() || undefined,
        expectedDeliveryDate: dated.expected || null,
        ...detailsBody(details, 'edit'),
        ...(rate !== Number(po.vatRate ?? 15) ? { vatRate: rate } : {}),
        ...(linePrices.length > 0 ? { linePrices } : {}),
        ...(lineDiscounts.length > 0 ? { lineDiscounts } : {}),
        ...(lineDeliveryDates.length > 0 ? { lineDeliveryDates } : {}),
      });
      toast.success(`${po.number} saved`);
      navigate(back);
    } catch (err) {
      const e = err as ApiError;
      setValidation(e.code === 'INVALID_STATE' || e.code === 'VALIDATION_ERROR' ? e.message : 'We couldn’t save the changes. Please try again.');
      toast.error('Could not save changes', e.message);
    } finally { setBusy(false); }
  }

  return (
    <div>
      <PageHeader
        title={`Edit ${po.number}`}
        description={`Prices exclude VAT, in ${po.currency ?? 'ZAR'}. Materials and quantities are fixed once the order is raised.`}
        breadcrumb={[ORDER_SECTION[orderKindOf(po)], { label: po.number, to: back }, { label: 'Edit' }]}
      />
      <form onSubmit={submit} className="surface-card p-5 space-y-6 max-w-5xl" noValidate>
        <fieldset className="space-y-2">
          <legend className="text-eyebrow mb-1">Lines</legend>
          <div className={`hidden md:grid ${EDIT_LINE_GRID} text-meta`}>
            <span>Material</span><span>Units</span><span className="text-right">Quantity</span><span className="text-right">Unit price</span><span className="text-right">Discount %</span><span className="text-right">Subtotal</span><span>Delivery date</span>
          </div>
          {po.lines.map((l, i) => (
            <div key={l.id} className={`${EDIT_LINE_GRID} items-center`}>
              <div className="col-span-12 md:col-span-1 text-sm min-w-0">
                <span className="text-mono text-xs">{l.material.sku}</span> {l.material.name}
              </div>
              <div className="col-span-3 md:col-span-1"><LineValue label={`${l.material.sku} units`}>{l.material.unitOfMeasure}</LineValue></div>
              <div className="col-span-3 md:col-span-1"><LineValue label={`${l.material.sku} quantity`} align="right">{formatNumber(Number(l.orderedQty))}</LineValue></div>
              <Input id={`po-edit-price-${l.id}`} aria-label={`${l.material.sku} unit price`} type="number" min="0" step="0.01" inputMode="decimal" placeholder="No price" value={prices[l.id] ?? ''}
                onChange={(e) => setPrices((p) => ({ ...p, [l.id]: e.target.value }))} className="text-right col-span-3 md:col-span-1" />
              <Input id={`po-edit-discount-${l.id}`} aria-label={`${l.material.sku} discount percent`} type="number" min="0" max="100" step="0.0001" inputMode="decimal" placeholder="0" value={discounts[l.id] ?? ''}
                onChange={(e) => setDiscounts((d) => ({ ...d, [l.id]: e.target.value }))} className="text-right col-span-3 md:col-span-1" />
              <div className="col-span-3 md:col-span-1">
                <LineValue label={`${l.material.sku} subtotal`} align="right">{editMoney[i]?.subtotal ? formatMoney(editMoney[i]!.subtotal, po.currency ?? 'ZAR') : '—'}</LineValue>
              </div>
              <Input id={`po-edit-date-${l.id}`} aria-label={`${l.material.sku} delivery date`} type="date" value={shownLineDate(dates[l.id] ?? '', expectedDeliveryDate)}
                onChange={(e) => applyDates({ ...dates, [l.id]: ownLineDate(e.target.value, expectedDeliveryDate) }, expectedDeliveryDate)}
                title={dates[l.id] ? 'This line’s own delivery date' : 'The expected delivery, until changed for this line'}
                className={`col-span-12 md:col-span-1 ${dates[l.id] ? '' : 'text-surface-500'}`} />
            </div>
          ))}
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
          <Field label="VAT rate (%)" htmlFor="po-edit-vat" help={(po.currency ?? 'ZAR') === 'ZAR' ? 'Rand orders start at the VAT setting.' : 'Orders in other currencies start at 0%.'}>
            <Input id="po-edit-vat" type="number" min="0" max="100" step="0.01" value={vatRate} onChange={(e) => setVatRate(e.target.value)} />
          </Field>
          <Field label="Expected delivery" htmlFor="po-edit-expected" help="The latest delivery date of the lines. A line without a date of its own is due then.">
            <Input id="po-edit-expected" type="date" value={expectedDeliveryDate} onChange={(e) => setExpected(e.target.value)} onBlur={() => applyDates(dates, expectedDeliveryDate)} />
          </Field>
        </div>
        {po.supplier && (
          <fieldset className="space-y-3">
            <legend className="text-eyebrow mb-1">Supplier information · {po.supplier.name}</legend>
            <SupplierDetailsFields value={details} onChange={setDetails} idPrefix="po-edit-supplier" supplier={po.supplier} />
          </fieldset>
        )}
        <PurchaseOrderDetailsFields
          value={details}
          onChange={setDetails}
          idPrefix="po-edit"
          hideProject={stores}
          requireProject={!stores}
        />
        <Field label="Remarks" htmlFor="po-edit-notes">
          <Textarea id="po-edit-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {validation && <Alert tone="danger" title="Cannot save">{validation}</Alert>}
        <FormFooter>
          <Link to={back} className="btn-ghost">Cancel</Link>
          <Button variant="primary" type="submit" loading={busy}>Save changes</Button>
        </FormFooter>
      </form>
    </div>
  );
}
