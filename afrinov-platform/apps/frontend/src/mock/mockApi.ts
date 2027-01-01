// In-memory store + mock router for frontend-only mode.
//
// IMPORTANT: this module is only loaded when VITE_FRONTEND_ONLY === 'true'.
// It exposes the same surface as the real api/client.ts (`api.get/post/patch/del`)
// by being returned from `createApi()` in api/client.ts.
//
// The mock backend:
//   - holds state in module-level Maps,
//   - persists across navigations but resets on full reload,
//   - computes derived balances from posted transactions on every change,
//   - enforces ADR-002-style rules (issue can't exceed balance, transfers atomic),
//   - returns the same ApiError shape on validation failures.

import {
  SEED_LOCATIONS,
  SEED_SUPPLIERS,
  SEED_MATERIALS,
  SEED_PURCHASE_ORDERS,
  SEED_GOODS_RECEIPTS,
  SEED_TRANSACTIONS,
  SEED_PROJECTS,
} from './seed';
import { buildReport } from './mockReport';
import type { ReportQuery as MockReportQuery } from '../api/reportTypes';
import { classifyItem, needsAttention, type StatusBands, type StockStatus } from '../lib/stockStatus';
import { priceLines } from '../lib/poMoney';
import { awardConcerns, cents as wholeCents, fourDecimals, orderFellThrough } from '../lib/rfq';
import { computeConsumption, closedOffOf } from './mockConsumption';
import { computeMonthEnd } from './mockMonthEnd';
import { computeProcurementSavings } from './mockProcurementSavings';
import { mockOpenSchedules, mockScheduleCovers, resetMockSchedules, routeSchedules } from './mockSchedules';
import { mockClearPin, mockPinFields, mockReceiptOf, mockRecordApproval, resetMockReceipts, routeReceipts } from './mockReceipts';
import { PROCUREMENT_ENABLED } from '../config/features';
import { mostReceivable, unitKindOf, type UnitOfMeasure } from '../lib/quantity';
import type {
  MockMaterial,
  MockLocation,
  MockSupplier,
  MockPurchaseOrder,
  MockGoodsReceipt,
  MockInventoryTransaction,
  MockStockRow,
  MockMovementRow,
  MockUser,
  MockProject,
  AdjustmentReasonCode,
  MockRecipient,
  MockRfq,
  MockSalesRfq,
  MockLabourRate,
  MockConsumableOutcome,
} from './types';
import type { ApiError } from '../api/client';
import type { CatalogueSummary, IssueOutcomes, ReturnableLine, StockState } from '../api/types';
import { catalogueTabOf } from '../lib/categories';
import { today as todaySa } from '../lib/dates';

/** As the server: with procurement on, a delivery is always against an approved order, the store's own or a project's. */
const COUNTER_RECEIPTS_OFF = "Deliveries to the store are booked against an approved order, the store's own or a project's: choose the order on Receive stock.";

interface Balance {
  materialId: string;
  locationId: string;
  /** The project the stock is held for, or null for Stores stock. */
  heldForProject: string | null;
  quantity: number;
}

/** An adjustment waiting for someone else's approval, as adjustment_requests on the server. */
interface MockAdjustmentRequest {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED' | 'WITHDRAWN'; materialId: string; locationId: string; heldForProject: string | null;
  quantity: string; reasonCode: AdjustmentReasonCode; reasonNote: string | null; recipientId: string | null; projectNumber: string | null;
  referenceType: string | null; referenceId: string | null; value: string | null; requestedById: string; requestedAt: string;
  decidedById: string | null; decidedAt: string | null; decisionNote: string | null;
  /** Its history, as adjustment_request_events on the server (ADR-044). */
  events: Array<{ id: string; kind: 'SUBMITTED' | 'CHANGES_REQUESTED' | 'RESUBMITTED' | 'APPROVED' | 'COMPLETED' | 'REJECTED' | 'WITHDRAWN'; at: string; actorId: string; note: string | null; quantity: string; reasonCode: AdjustmentReasonCode; reasonNote: string | null; value: string | null }>;
}

/** A project issue waiting for the Workshop Manager (ADR-043). */
interface MockIssueRequest {
  id: string; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; projectNumber: string; recipientId: string; note: string | null;
  lines: Array<{ id: string; lineNo: number; materialId: string; locationId: string; quantity: number; approvedQuantity: number | null }>;
  requestedById: string; requestedAt: string; decidedById: string | null; decidedAt: string | null; decisionNote: string | null;
  standIn: boolean; issueId: string | null;
}

interface State {
  adjustmentRequests: MockAdjustmentRequest[];
  issueRequests: MockIssueRequest[];
  /** Tools checked in damaged, held for repair (system audit B2). */
  toolRepairs: MockToolRepair[];
  materials: MockMaterial[];
  locations: MockLocation[];
  suppliers: MockSupplier[];
  purchaseOrders: MockPurchaseOrder[];
  goodsReceipts: MockGoodsReceipt[];
  transactions: MockInventoryTransaction[];
  projects: MockProject[];
  recipients: MockRecipient[];
  rfqs: MockRfq[];
  salesRfqs: MockSalesRfq[];
  labourRates: MockLabourRate[];
  /** Later due dates given to tool loans, as the backend's tool_loan_extensions. */
  toolLoanExtensions: Array<{ id: string; loanId: string; dueOn: string; reason: string; actorId: string; createdAt: string }>;
  materialStatusChanges: Array<{ id: string; materialId: string; active: boolean; reasonCode: string; note: string | null; actorId: string; createdAt: string }>;
  /** Used up or broken against issue lines of tracked consumables, as the backend's consumable_outcomes. */
  consumableOutcomes: MockConsumableOutcome[];
}

let state: State = freshState();

/** Closed months: the report kept when each was closed (system audit G1, as month-close.service.ts). */
const MOCK_MONTH_CLOSES = new Map<string, { report: Record<string, unknown>; closed: { month: string; closedAt: string; closedBy: string } }>();

/**
 * Builds initial mock state from the seeds. Seed orders inherit supplier
 * contact details and address unless the order already carries those fields.
 */
function freshState(): State {
  return {
    // A copy of each item, so a change in one test (or session) never edits the seed.
    materials: SEED_MATERIALS.map((m) => ({ ...m })),
    locations: [...SEED_LOCATIONS],
    suppliers: [...SEED_SUPPLIERS],
    purchaseOrders: (JSON.parse(JSON.stringify(SEED_PURCHASE_ORDERS)) as MockPurchaseOrder[]).map((po) => {
      const s = SEED_SUPPLIERS.find((x) => x.id === po.supplierId);
      return {
        supplierContactName: s?.contactName ?? null, supplierContactPhone: s?.contactPhone ?? null,
        supplierContactEmail: s?.contactEmail ?? null, supplierAddress: s?.address ?? null, ...po,
      };
    }),
    goodsReceipts: JSON.parse(JSON.stringify(SEED_GOODS_RECEIPTS)),
    transactions: [...SEED_TRANSACTIONS],
    projects: JSON.parse(JSON.stringify(SEED_PROJECTS)),
    recipients: [
      { id: 'rcp-1', name: 'Sabelo', type: 'WORKER', active: true },
      { id: 'rcp-2', name: 'Khodani', type: 'WORKER', active: true },
      { id: 'rcp-3', name: 'Forklift', type: 'MACHINE', active: true },
      { id: 'rcp-4', name: 'Northam Platinum', type: 'SITE', active: true },
      { id: 'rcp-5', name: 'KTS', type: 'CONTRACTOR', active: true },
    ],
    rfqs: [],
    salesRfqs: [],
    labourRates: seedLabourRates(),
    toolLoanExtensions: [],
    materialStatusChanges: [],
    consumableOutcomes: [],
    adjustmentRequests: [],
    issueRequests: [],
    toolRepairs: [],
  };
}

/** For tests: an order raised by someone other than the demo user, so the demo user may approve it, as on the server. */
export function mockOrderRaisedBy(orderId: string, userId: string): void {
  const po = state.purchaseOrders.find((x) => x.id === orderId);
  if (po) po.createdById = userId;
}

/**
 * For tests: approves a waiting project issue as the Workshop Manager would
 * (ADR-043), which the demo's one Admin user can't. Posts the issue for what is
 * approved (each line in full unless given) and records the approval as the
 * slip's confirmation, as IssueRequestService.approve does.
 */
export function mockApproveIssueRequest(id: string, lines: Record<string, number> = {}): { issueId: string; transactionIds: string[] } {
  const r = state.issueRequests.find((x) => x.id === id);
  if (!r) throw err('NOT_FOUND', 'Issue request not found');
  if (r.status !== 'PENDING') throw err('INVALID_STATE', `This request was already ${STATUS_WORDS[r.status]}.`);
  const approved = r.lines.map((l) => ({ line: l, qty: lines[l.id] ?? l.quantity }));
  if (approved.some((a) => a.qty < 0 || a.qty > a.line.quantity)) throw err('VALIDATION_ERROR', 'Approve at most what was asked for.');
  const issued = approved.filter((a) => a.qty > 0);
  if (issued.length === 0) throw err('VALIDATION_ERROR', 'Approve at least one line, or reject the request.');
  const posted = handleIssue({
    recipientId: r.recipientId, projectNumber: r.projectNumber,
    lines: issued.map((a) => ({ materialId: a.line.materialId, locationId: a.line.locationId, quantity: a.qty, heldForProject: r.projectNumber })),
  });
  mockRecordApproval(posted.issueId, 'Workshop Manager');
  for (const a of approved) a.line.approvedQuantity = a.qty;
  Object.assign(r, { status: 'APPROVED', decidedById: null, decidedAt: new Date().toISOString(), issueId: posted.issueId });
  return posted;
}

// Reset (useful if we ever want a "reset mocks" button).
export function resetMockState(): void {
  state = freshState();
  MOCK_MONTH_CLOSES.clear();
  mockUsers = JSON.parse(JSON.stringify(SEED_USERS));
  MOCK_AUDIT.length = 0;
  MOCK_COUNT_LINES.length = 0;
  resetMockSchedules();
  resetMockReceipts();
}

let idCounter = 1000;
/** Names of the users the mock's order events are by; u-admin is the one approving, closing and so on. */
const MOCK_ACTOR_NAMES: Record<string, string> = { 'u-admin': 'You (admin)' };

function nextId(prefix: string): string {
  return `${prefix}-${++idCounter}`;
}

// Every stock line, as the server keeps them: a line used up to nothing stays.
function computeStockLines(): Balance[] {
  const map = new Map<string, Balance>();
  for (const t of state.transactions) {
    // As the server: one balance per item, location and project held for.
    const key = `${t.materialId}|${t.locationId}|${t.heldForProject ?? ''}`;
    const existing = map.get(key) ?? { materialId: t.materialId, locationId: t.locationId, heldForProject: t.heldForProject ?? null, quantity: 0 };
    existing.quantity += Number(t.quantity);
    map.set(key, existing);
  }
  return Array.from(map.values());
}

function computeBalances(): Balance[] {
  return computeStockLines().filter((b) => b.quantity !== 0);
}

/** Mirrors parseReceivedAt: the delivery date, refused if invalid or still to come (Qodo, PR #123). */
function mockReceivedAt(value: string | undefined, now = new Date()): string {
  if (!value) return now.toISOString();
  const future = () => err('VALIDATION_ERROR', 'The delivery date cannot be in the future');
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const today = now.toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
    const d = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw err('VALIDATION_ERROR', 'Invalid delivery date');
    if (value > today) throw future();
    return value === today ? now.toISOString() : d.toISOString();
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) throw err('VALIDATION_ERROR', 'Invalid delivery date');
  if (d.getTime() > now.getTime() + 5 * 60 * 1000) throw future();
  return d.toISOString();
}

function err(code: string, message: string, details?: Record<string, unknown>): ApiError {
  return { code, message, details };
}

function findMaterial(id: string): MockMaterial | undefined {
  return state.materials.find((m) => m.id === id);
}
function findLocation(id: string): MockLocation | undefined {
  return state.locations.find((l) => l.id === id);
}
/** As locationsWithin on the server: with inside=true, the location and the ones inside it. */
function mockLocationScope(qs: Record<string, string>): string[] | undefined {
  return qs.locationId && qs.inside === 'true'
    ? [qs.locationId, ...state.locations.filter((l) => l.parentId === qs.locationId).map((l) => l.id)]
    : undefined;
}
function findSupplier(id: string): MockSupplier | undefined {
  return state.suppliers.find((s) => s.id === id);
}

// The optional supplier fields sent in a body, tidied the way the server does.
// Fields left out stay out; null or blank text clears one.
function supplierFields(b: Partial<Record<keyof MockSupplier, unknown>>): Partial<MockSupplier> {
  const out: Partial<MockSupplier> = {};
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim() : undefined);
  // As the server's schema: an email by z.email()'s rule, refused naming the field (F21-7).
  const email = typeof b.contactEmail === 'string' ? b.contactEmail : '';
  if (email && !/^(?!\.)(?!.*\.\.)([A-Za-z0-9_'+\-.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/.test(email)) {
    throw err('VALIDATION_ERROR', 'Invalid supplier payload', { formErrors: [], fieldErrors: { contactEmail: ['Invalid email address'] } });
  }
  for (const k of ['contactName', 'contactEmail', 'contactPhone', 'website', 'services'] as const) {
    if (k in b) out[k] = text(b[k]);
  }
  // As the server: an address and notes keep their line breaks (F21-8).
  for (const k of ['notes', 'address'] as const) {
    if (k in b) out[k] = typeof b[k] === 'string' ? cleanLines(b[k]) ?? undefined : undefined;
  }
  if ('vendorCode' in b) out.vendorCode = text(b.vendorCode)?.replace(/\s/g, '').toUpperCase();
  if ('paymentTerms' in b) {
    const t = text(b.paymentTerms);
    out.paymentTerms = t && /^c\.?o\.?d\.?$/i.test(t) ? 'C.O.D' : t;
  }
  if (typeof b.currency === 'string') out.currency = b.currency;
  return out;
}

// The order details on the template's Inputs sheet, as the server takes them.
type PoDetailsBody = Partial<Record<
  'supplierContactName' | 'supplierContactPhone' | 'supplierContactEmail' | 'supplierAddress'
  | 'projectNumber' | 'paymentTerms' | 'paymentMilestone' | 'shippingTerms' | 'deliveryTo' | 'deliveryAddress'
  | 'deliveryCountry' | 'deliveryContactName' | 'deliveryContactPhone' | 'afrinovContact', string | null
>> & { settlementDiscount?: number; penaltiesApply?: boolean; deliveryMethod?: 'DELIVERY' | 'COLLECTION' };

/** As the server's cleanLines: an address tidied line by line, blank lines dropped. */
function cleanLines(s: string): string | null {
  const lines = s.split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return lines.length ? lines.join('\n') : null;
}

/** As the server's order details schema: the supplier email by the rule suppliers are imported with. */
function checkPoDetails(b: PoDetailsBody) {
  const email = b.supplierContactEmail?.trim();
  if (email && (email.length > 320 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
    throw err('VALIDATION_ERROR', 'Invalid purchase order payload');
  }
}

/** The details sent, blanks as null; fields left out stay out. */
function poDetails(b: PoDetailsBody): Partial<MockPurchaseOrder> {
  const out: Record<string, unknown> = {};
  for (const k of ['supplierContactName', 'supplierContactPhone', 'supplierContactEmail', 'supplierAddress',
    'projectNumber', 'paymentTerms', 'paymentMilestone', 'shippingTerms', 'deliveryTo', 'deliveryAddress',
    'deliveryCountry', 'deliveryContactName', 'deliveryContactPhone', 'afrinovContact'] as const) {
    if (b[k] === undefined) continue;
    const v = typeof b[k] === 'string' ? b[k]! : '';
    out[k] = k === 'supplierAddress' || k === 'deliveryAddress' ? cleanLines(v) : v.trim() || null;
  }
  if (b.settlementDiscount !== undefined) out.settlementDiscount = String(b.settlementDiscount);
  if (b.penaltiesApply !== undefined) out.penaltiesApply = b.penaltiesApply;
  if (b.deliveryMethod !== undefined) out.deliveryMethod = b.deliveryMethod;
  return out as Partial<MockPurchaseOrder>;
}

// As the server (material-section.ts): a Projects item with no project isn't
// issued; its leftovers move to Stores (Project on the Order Roadmap).
/** As the server (ADR-043): a Projects item's Stores stock is a leftover, moved to Stores before it is issued. */
function refuseUnassigned(materialId: string) {
  const m = state.materials.find((x) => x.id === materialId);
  if (m && m.category === 'PROJECT_MATERIAL') {
    throw err('VALIDATION_ERROR', m.projectNumber
      ? `${m.sku} is a leftover of project ${m.projectNumber} from before stock was held for its project, so it isn't issued. Move it to Stores from Project leftovers.`
      : `${m.sku} has no project, so it isn't issued. Move it to Stores from Project leftovers.`);
  }
}

function assertProjectOpen(projectNumber: string) {
  const project = state.projects.find((p) => p.projectNumber === projectNumber);
  if (!project) throw err('VALIDATION_ERROR', `No project ${projectNumber}`);
  // The status first, as the server (system audit E2): it says why.
  if (project.status === 'COMPLETED' || project.status === 'CANCELLED') {
    throw err('VALIDATION_ERROR', `Project ${projectNumber} is ${project.status === 'COMPLETED' ? 'completed' : 'cancelled'}, so nothing more is ordered for it.`);
  }
  if (project.active === false) throw err('VALIDATION_ERROR', `Project ${projectNumber} is inactive`);
}

// As the server (Stores ordering roadmap): a project order holds Projects
// material only; Stores stock is ordered by the store, without a project.
function refuseStoresOnProjectOrder(projectNumber: string | null | undefined, materialIds: string[]) {
  if (!projectNumber) return;
  const stores = [...new Set(materialIds)].map(findMaterial).find((m) => !!m && m.category !== 'PROJECT_MATERIAL');
  if (stores) {
    throw err('VALIDATION_ERROR', `${stores.sku} is a Stores item, so it isn't bought for project ${projectNumber}. The store orders Stores stock from Stores → Order stock.`);
  }
}

// As the server: a Stores order holds Stores items only; project material is
// bought by Procurement on a project order.
function refuseProjectMaterialOnStoresOrder(projectNumber: string | null | undefined, materialIds: string[]) {
  if (projectNumber) return;
  const project = [...new Set(materialIds)].map(findMaterial).find((m) => !!m && m.category === 'PROJECT_MATERIAL');
  if (project) {
    throw err('VALIDATION_ERROR', `${project.sku} is project material, so it isn't bought on a Stores order. Procurement orders it on a purchase order for its project.`);
  }
}

// As the server: a project order goes to site, so it isn't received into stock.
const DELIVERY_IS_RECEIVED = 'Project orders are received into stock now: the store books each delivery on Receive stock.';
/** As the server (system audit C9): switching off a two-person check needs a reason. */
const TWO_PERSON_SETTINGS = ['inventory.requireWriteOffApproval', 'purchaseOrders.requireApprovalBeforeProcessing'];
function mockSwitchOffReason(key: string, before: unknown, after: unknown, reason: string | undefined): string | null {
  if (!TWO_PERSON_SETTINGS.includes(key) || after !== false || before === false) return null;
  if (!reason?.trim()) throw err('VALIDATION_ERROR', 'Say why: switching this off removes the second person who checks.', { fieldErrors: { reason: ['Say why: switching this off removes the second person who checks.'] } });
  return reason.trim();
}
const RECEIVE_ON_RECEIVE_STOCK = 'Deliveries are received on Receive stock: count what arrived against the order there.';
const STOCK_ITEMS_RETIRED = 'Add the item on Materials, then receive its stock on Receive stock.';

function projectRef(projectNumber: string | null | undefined) {
  if (!projectNumber) return null;
  const p = state.projects.find((x) => x.projectNumber === projectNumber);
  return { projectNumber, name: p?.name ?? null, status: p?.status ?? null, active: p?.active ?? true };
}

// AFRI-0001, AFRI-0002, …: one past the highest AFRI number, never below the
// purchaseOrders.firstNumber setting, as the server numbers them.
/** The latest of some dates as a day (YYYY-MM-DD), or null. A time counts as its UTC day, as on the server. */
function latestDate(dates: ReadonlyArray<string | null | undefined>): string | null {
  const days = dates.filter((d): d is string => !!d).map((d) => {
    const at = new Date(d);
    if (Number.isNaN(at.getTime())) throw err('VALIDATION_ERROR', 'Invalid expectedDeliveryDate');
    return at.toISOString().slice(0, 10);
  });
  return days.sort().at(-1) ?? null;
}

function nextPoNumber(): string {
  const highest = state.purchaseOrders.reduce((max, p) => {
    const n = /^AFRI-(\d+)$/.exec(p.number);
    return n ? Math.max(max, Number(n[1])) : max;
  }, 0);
  const first = Number(MOCK_SETTINGS['purchaseOrders.firstNumber']?.value ?? 1) || 1;
  return `AFRI-${String(Math.max(highest + 1, first)).padStart(4, '0')}`;
}

/** The small print as the settings have it now, kept on an order when it is approved. */
function mockPrintedTerms(): NonNullable<MockPurchaseOrder['printedTerms']> {
  const wording = (k: string) => String(MOCK_SETTINGS[`purchaseOrders.${k}`]?.value ?? '');
  return {
    terms: wording('terms'), latePenalty: wording('latePenalty'), documentation: wording('documentation'),
    invoicing: wording('invoicing'), invoiceEmail: wording('invoiceEmail'), codeOfConduct: wording('codeOfConduct'),
  };
}

const MOCK_STEP_LABEL: Record<string, string> = { MANAGER: 'Procurement Manager', DIRECTOR: 'Director' };
const MOCK_OWN_ORDER = 'You raised this order, so someone else must sign it.';
const MOCK_CHANGED_ORDER = 'You changed what this order is signed for, so someone else must sign it.';

// Who signs as the server works it out (po-approval.ts). The mock has one
// signed-in user, so it signs every step of the demo, except of an order it
// raised: as the server, nobody signs an order they raised (ADR-028), or one twice.
function mockRateAge(currency: string, locked: unknown): { setAt: string; days: number; stale: boolean } | null {
  if (currency === 'ZAR' || (locked !== null && locked !== undefined)) return null;
  const row = MOCK_SETTINGS[`purchaseOrders.exchangeRate${currency}`];
  if (!row || !(Number(row.value) > 0)) return null;
  const days = Math.max(0, Math.floor((Date.now() - Date.parse(row.updatedAt)) / 86_400_000));
  return { setAt: row.updatedAt, days, stale: days > 30 };
}

function mockApproval(po: MockPurchaseOrder) {
  const { totals } = priceLines(po.lines, Number(po.vatRate ?? 15));
  const currency = po.currency ?? 'ZAR';
  const unpriced = totals.unpricedLines > 0;
  const n = totals.unpricedLines;
  const rate = currency === 'ZAR' ? null : Number(po.exchangeRate ?? MOCK_SETTINGS[`purchaseOrders.exchangeRate${currency}`]?.value ?? 0) || null;
  const noRate = !unpriced && currency !== 'ZAR' && !rate;
  const value = Number(totals.subtotal) * (rate ?? 1);
  const threshold = Number(MOCK_SETTINGS['purchaseOrders.directorApprovalFrom']?.value ?? 200000);
  const stepNames = unpriced || noRate ? [] : po.projectNumber && value >= threshold ? ['MANAGER', 'DIRECTOR'] : ['MANAGER'];
  const signatures = po.signatures ?? [];
  const nextStep = stepNames.find((s) => !signatures.some((x) => x.step === s)) ?? null;
  const own = po.createdById === 'user-1';
  const changed = (po.changedByIds ?? []).includes('user-1');
  const reason = unpriced
    ? `${n} line${n === 1 ? ' has' : 's have'} no price. Add prices before approving, so the order total is known.`
    : noRate ? `This order is in ${currency}, and there is no exchange rate for ${currency} yet.`
      : own ? MOCK_OWN_ORDER : changed ? MOCK_CHANGED_ORDER : null;
  return {
    ...totals, currency, reason, noRate,
    exchangeRate: rate === null ? null : String(rate),
    // As the server (system audit D8): until a rate is locked, when today's was last changed.
    rate: mockRateAge(currency, po.exchangeRate),
    randValue: unpriced || noRate ? null : value.toFixed(2),
    canApprove: po.status === 'PENDING_APPROVAL' && !unpriced && !noRate && !own && !changed,
    canSendBack: po.status === 'PENDING_APPROVAL' && !own && (!changed || unpriced || noRate),
    steps: stepNames.map((step) => {
      const s = signatures.find((x) => x.step === step);
      return { step, label: MOCK_STEP_LABEL[step]!, signature: s ? { name: s.signedBy?.name ?? 'You (admin)', signedAt: s.signedAt, standIn: !!s.standIn } : null };
    }),
    next: nextStep ? { step: nextStep, label: MOCK_STEP_LABEL[nextStep]! } : null,
    nextStep,
    lastStep: stepNames[stepNames.length - 1] ?? null,
    approvers: nextStep && !own && !changed ? [{ id: 'user-1', name: 'You (admin)', standIn: false }] : [],
  };
}

/** As the server (ADR-095): with cancelling off, only a draft never approved before can be cancelled. */
function mockCanCancel(po: MockPurchaseOrder): boolean {
  if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(po.status)) return false;
  return MOCK_SETTINGS['purchaseOrders.allowCancellation']?.value !== false || (po.status === 'DRAFT' && !(Number(po.revision) > 0));
}

// Order money as the server works it out (po-pricing.ts).
function withPoTotals<T extends { vatRate?: string; currency?: string; lines: Array<{ orderedQty: string; unitPrice?: string | null; discountPercent?: string }> }>(po: T) {
  const rate = Number(po.vatRate ?? 15);
  const { lines, totals } = priceLines(po.lines, rate);
  return { ...po, currency: po.currency ?? 'ZAR', vatRate: String(rate), lines, totals };
}

function assertSupplierFree(name: string | undefined, vendorCode: string | undefined, exceptId?: string) {
  const others = state.suppliers.filter((s) => s.id !== exceptId);
  if (name !== undefined && others.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase())) {
    throw err('CONFLICT', `Supplier "${name.trim()}" already exists`);
  }
  const clash = vendorCode ? others.find((s) => s.vendorCode === vendorCode) : undefined;
  if (clash) throw err('CONFLICT', `Vendor code ${vendorCode} is already used by ${clash.name}`);
}

// ── Requests for quotation ──────────────────────────────────────────────────
// As the server (rfq.service.ts): drafts are raised and edited, numbered
// AFRI-02A-<project>-02-<nn> for a project and RFQ-<nnnn> without one.

type RfqBody = {
  projectNumber?: string | null; description?: string | null; notes?: string | null; penaltiesApply?: boolean;
  lines?: Array<{ materialId: string; quantity: number }>; supplierIds?: string[];
};

const rfqText = (v: string | null | undefined) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim() : null);

/** As the server: only AFRI-<digits> drops its AFRI-, so no two projects share a sequence. */
function rfqNumberPrefix(projectNumber: string | null): string {
  if (!projectNumber) return 'RFQ-';
  const afrinov = /^AFRI-(\d+)$/.exec(projectNumber);
  return afrinov ? `AFRI-02A-${afrinov[1]}-02-` : `RFQ-${projectNumber}-`;
}

/**
 * As the server's rfq.routes.ts schemas: the field types, lengths and limits,
 * so frontend-only mode refuses what the server refuses.
 */
function checkRfqBody(b: RfqBody, creating: boolean) {
  const bad = () => err('VALIDATION_ERROR', 'Invalid request for quotation');
  const text = (v: unknown, max: number) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
  if (!text(b.projectNumber, 64) || !text(b.description, 500) || !text(b.notes, 2000)) throw bad();
  if (b.penaltiesApply !== undefined && typeof b.penaltiesApply !== 'boolean') throw bad();
  if (creating || b.lines !== undefined) {
    if (!Array.isArray(b.lines) || b.lines.length < 1 || b.lines.length > 200) throw bad();
    for (const l of b.lines) {
      const q = l?.quantity;
      // Kept to 4 decimal places, as on the server.
      if (typeof l?.materialId !== 'string' || typeof q !== 'number' || !(q >= 0.0001 && q <= 1e9) || Math.abs(q * 1e4 - Math.round(q * 1e4)) >= 1e-6) throw bad();
    }
  }
  if (b.supplierIds !== undefined && (!Array.isArray(b.supplierIds) || b.supplierIds.length > 50
    || b.supplierIds.some((s) => typeof s !== 'string' || !s.trim() || s.trim().length > 100))) throw bad();
}

function nextRfqNumber(projectNumber: string | null): string {
  const prefix = rfqNumberPrefix(projectNumber);
  const highest = state.rfqs.reduce((max, r) => {
    const rest = r.number.startsWith(prefix) ? r.number.slice(prefix.length) : '';
    return /^\d+$/.test(rest) ? Math.max(max, Number(rest)) : max;
  }, 0);
  return `${prefix}${String(highest + 1).padStart(projectNumber ? 2 : 4, '0')}`;
}

function checkRfqLines(lines: RfqBody['lines'], projectNumber: string | null): NonNullable<RfqBody['lines']> {
  if (!projectNumber) throw err('VALIDATION_ERROR', 'A request for quotation is for one project: choose its project. Stores stock is ordered from Stores → Order stock.');
  if (!lines || lines.length === 0) throw err('VALIDATION_ERROR', 'A request for quotation needs at least one line');
  for (const l of lines) {
    const m = findMaterial(l.materialId);
    if (!m) throw err('VALIDATION_ERROR', `Material ${l.materialId} does not exist`);
    if (!m.active) throw err('VALIDATION_ERROR', `${m.sku} is inactive, so it can't be quoted for`);
    if (!(Number(l.quantity) > 0)) throw err('VALIDATION_ERROR', 'Invalid request for quotation');
  }
  refuseStoresOnProjectOrder(projectNumber, lines.map((l) => l.materialId));
  return lines;
}

function checkRfqSuppliers(ids: string[]): string[] {
  const unique = [...new Set(ids.map((s) => s.trim()))];
  for (const id of unique) {
    const s = findSupplier(id);
    if (!s) throw err('VALIDATION_ERROR', `Supplier ${id} does not exist`);
    if (!s.active) throw err('VALIDATION_ERROR', `${s.name} is inactive. Reactivate the supplier to ask them for a quote.`);
  }
  return unique;
}

const rfqLineRows = (lines: NonNullable<RfqBody['lines']>) =>
  lines.map((l, i) => ({ id: nextId('rfql'), lineNo: i + 1, materialId: l.materialId, quantity: String(l.quantity) }));

const rfqSupplierRow = (supplierId: string): MockRfq['suppliers'][number] => ({
  id: nextId('rfqs'), supplierId, quoteReference: null, quotedAt: null, validUntil: null, leadTime: null, notes: null,
  declined: false, createdAt: new Date().toISOString(), prices: [],
});

const rfqLinesForLog = (lines: Array<{ materialId: string; quantity: string | number }>) =>
  lines.map((l) => ({ materialId: l.materialId, quantity: String(Number(l.quantity)) }));

const RFQ_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Frontend-only mode's quotation PDFs, as PUT and GET .../quote-file handle
 * them on the server: a PDF only, up to 10 MB, while the RFQ is sent.
 */
export async function mockPutQuoteFile(rfqId: string, supplierId: string, fileName: string, data: Uint8Array): Promise<unknown> {
  await new Promise((res) => setTimeout(res, 60));
  const rfq = state.rfqs.find((r) => r.id === rfqId);
  const asked = rfq?.suppliers.find((s) => s.supplierId === supplierId);
  if (!rfq || !asked) throw err('NOT_FOUND', 'Supplier on this request for quotation not found');
  if (rfq.status !== 'SENT') throw err('INVALID_STATE', `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so its quotes can no longer change`);
  if (data.length === 0) throw err('VALIDATION_ERROR', 'The file is empty');
  if (String.fromCharCode(...data.subarray(0, 5)) !== '%PDF-') throw err('VALIDATION_ERROR', 'Attach the quotation as a PDF');
  if (data.length > 10 * 1024 * 1024) throw err('PAYLOAD_TOO_LARGE', 'The quotation is larger than 10 MB');
  const now = new Date().toISOString();
  // As the server: always a .pdf, so it opens as the PDF it was checked to be.
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? '';
  const name = !base ? 'quotation.pdf' : /\.pdf$/i.test(base) ? base : `${base.replace(/\.[^.]*$/, '')}.pdf`;
  const updated: MockRfq = {
    ...rfq, updatedAt: now,
    suppliers: rfq.suppliers.map((s) => (s.supplierId === supplierId ? { ...s, quoteFile: { fileName: name, size: data.length, uploadedAt: now, data } } : s)),
    history: [...rfq.history, { id: nextId('audit'), action: 'RFQ_QUOTE_FILE', actorId: 'u-admin', before: null, after: { supplierId, fileName: name, size: data.length }, createdAt: now }],
  };
  state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? updated : r));
  return rfqView(updated);
}

export function mockGetQuoteFile(rfqId: string, supplierId: string): { fileName: string; data: Uint8Array } {
  const file = state.rfqs.find((r) => r.id === rfqId)?.suppliers.find((s) => s.supplierId === supplierId)?.quoteFile;
  if (!file) throw err('NOT_FOUND', 'Quotation file not found');
  return { fileName: file.fileName, data: file.data };
}

/** As the server: a YYYY-MM-DD day that exists (not 2026-02-30). */
function isRealDay(day: string): boolean {
  if (!RFQ_DAY.test(day)) return false;
  const d = new Date(`${day}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

/** Today in South Africa, as the server takes it for an RFQ's issue date. */
function mockToday(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
}

function mockAddDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The sheet's Manpower Rate list (A–B), as the migration seeds labour_rates. A function, as freshState runs before the module's constants. */
function seedLabourRates(): MockLabourRate[] {
  const rates: Array<[string, number]> = [
    ['Director', 1800], ['Manager', 800], ['Supervisor', 500], ['Senior Boiler Maker', 400], ['Boiler Maker', 300], ['Semi-Skilled BM', 200],
    ['Senior Welder', 500], ['Welder', 400], ['Junior Welder', 250], ['Senior Rigger', 400], ['Rigger', 300], ['Senior Turner and Fitter', 400],
    ['Machine Operator', 300], ['Junior Machine Operator', 250], ['General Assistants', 150], ['Painter', 250], ['Driver', 150], ['Turner', 300],
    ['Accountant', 800], ['Finance Clerk Intern', 150], ['Procurement Manager', 800], ['Senior Procurement Officer', 400], ['Procurement Officer', 300],
    ['Cleaner', 150], ['Mechanical Engineer', 600], ['Junior Mechanical Engineer', 400], ['Junior Marketing Officer', 250], ['Sales & Marketing Intern', 150],
    ['HR Manager', 800], ['HR Officer', 300], ['Production Manager', 1200], ['Admin Assistant', 200], ['Operations Manager', 1400], ['SHEQ Officer', 300],
  ];
  return rates.map(([role, rate], i) => ({ id: `lr-${i + 1}`, role, hourlyRate: String(rate), active: true }));
}

/** The labour rates, as labour-rate.service.ts: by role, the Workshop Manager's to change. */
function routeLabourRates(method: string, p: string, qs: Record<string, string>, body: unknown): unknown {
  const b = (body ?? {}) as { role?: string; hourlyRate?: number; active?: boolean };
  const checkRate = (n: number | undefined) => {
    if (typeof n !== 'number' || !(n > 0) || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw err('VALIDATION_ERROR', 'The hourly rate must be more than R0, in rand and cents');
    return String(n);
  };
  const taken = (role: string, except?: string) => state.labourRates.find((r) => r.id !== except && r.role.toLowerCase() === role.toLowerCase());
  if (method === 'GET' && p === '/labour-rates') {
    return state.labourRates
      .filter((r) => qs.active === undefined || String(r.active) === qs.active)
      .sort((a, b2) => a.role.localeCompare(b2.role));
  }
  if (method === 'POST' && p === '/labour-rates') {
    const role = rfqText(b.role);
    if (!role) throw err('VALIDATION_ERROR', 'Give the role a name');
    const hourlyRate = checkRate(b.hourlyRate);
    const clash = taken(role);
    if (clash) throw err('CONFLICT', `There is already a rate for ${clash.role}`);
    const created: MockLabourRate = { id: nextId('lr'), role, hourlyRate, active: true };
    state.labourRates.push(created);
    return created;
  }
  const id = /^\/labour-rates\/([^/]+)$/.exec(p)?.[1];
  const rate = state.labourRates.find((r) => r.id === id);
  if (method === 'PATCH' && rate) {
    const role = b.role === undefined ? rate.role : rfqText(b.role);
    if (!role) throw err('VALIDATION_ERROR', 'Give the role a name');
    const clash = taken(role, rate.id);
    if (clash) throw err('CONFLICT', `There is already a rate for ${clash.role}`);
    const next: MockLabourRate = { ...rate, role, hourlyRate: b.hourlyRate === undefined ? rate.hourlyRate : checkRate(b.hourlyRate), active: b.active ?? rate.active };
    state.labourRates = state.labourRates.map((r) => (r.id === rate.id ? next : r));
    return next;
  }
  throw err('NOT_FOUND', 'Labour rate not found');
}

const SALES_COSTED = ['SENT', 'AWARDED'];
const cents = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** As quoteValue: a supplier's recorded quote on an RFQ, excl. VAT, and in rand at the Settings rate. Null when they haven't quoted. */
function mockQuoteValue(rfq: MockRfq, supplierId: string): { total: string; currency: string; amount: string | null; unpricedLines: number } | null {
  const q = rfq.suppliers.find((s) => s.supplierId === supplierId);
  if (!q || !q.quotedAt || q.declined) return null;
  let total = 0;
  let unpricedLines = 0;
  for (const l of rfq.lines) {
    const price = q.prices.find((p) => p.rfqLineId === l.id);
    if (price) total += cents((Number(l.quantity) * Number(price.unitPrice) * (100 - Number(price.discountPercent ?? 0))) / 100);
    else unpricedLines += 1;
  }
  const currency = q.currency ?? findSupplier(supplierId)?.currency ?? 'ZAR';
  const rate = currency === 'ZAR' ? 1 : Number(MOCK_SETTINGS[`purchaseOrders.exchangeRate${currency}`]?.value ?? 0);
  return { total: cents(total).toFixed(2), currency, amount: rate ? cents(total * rate).toFixed(2) : null, unpricedLines };
}

/** As the server's withCosting: each line priced for one unit, times its quantity; a draft's quotes valued today, a submitted one's as they were then. */
function salesRfqView(r: MockSalesRfq) {
  const draft = r.status === 'DRAFT';
  const jobMarkup = r.markupPercent === null ? null : Number(r.markupPercent);
  const fixed = (n: number | null) => (n === null ? null : n.toFixed(2));
  const lines = r.equipmentLines.map((line) => {
    const materials = line.materials.map((m) => {
      const rfq = state.rfqs.find((x) => x.id === m.rfqId);
      const live = rfq ? mockQuoteValue(rfq, m.supplierId) : null;
      const usable = !!rfq && SALES_COSTED.includes(rfq.status) && !!live && live.amount !== null;
      const now = draft && live && live.amount !== null ? live : null;
      const recommendedId = rfq?.recommendedSupplierId ?? null;
      return {
        rfqId: m.rfqId, rfqNumber: rfq?.number ?? m.rfqId, rfqStatus: rfq?.status ?? 'CANCELLED', description: rfq?.description ?? null,
        supplierId: m.supplierId, supplier: findSupplier(m.supplierId)?.name ?? m.supplierId,
        currency: now?.currency ?? m.currency, quoteTotal: now?.total ?? m.quoteTotal, amount: now?.amount ?? m.amount, unpricedLines: live?.unpricedLines ?? 0,
        recommendedSupplier: recommendedId ? { id: recommendedId, name: findSupplier(recommendedId)?.name ?? recommendedId } : null,
        recommended: recommendedId === null || recommendedId === m.supplierId,
        unusable: draft && !usable,
      };
    });
    const labour = line.labour.map((l) => ({ ...l, total: cents(Number(l.hours) * Number(l.hourlyRate)).toFixed(2) }));
    const otherCosts = line.otherCosts.map((c) => ({ ...c, total: cents(Number(c.quantity) * Number(c.unitCost)).toFixed(2) }));
    const labourTotal = cents(labour.reduce((sum, l) => sum + Number(l.total), 0));
    const allowances = line.allowances ?? [];
    // Quotes and allowances alike are material.
    const material = cents(materials.reduce((sum, m) => sum + Number(m.amount), 0) + allowances.reduce((sum, a) => sum + Number(a.amount), 0));
    const other = cents(otherCosts.reduce((sum, c) => sum + Number(c.total), 0));
    const unitCost = cents(labourTotal + material + other);
    // Its own markup, or the job's.
    const markupPercent = line.markupPercent !== null && line.markupPercent !== undefined ? Number(line.markupPercent) : jobMarkup;
    const unitMarkup = markupPercent === null ? null : cents((unitCost * markupPercent) / 100);
    const unitPrice = unitMarkup === null ? null : cents(unitCost + unitMarkup);
    const total = unitPrice === null ? null : cents(unitPrice * line.quantity);
    return {
      id: line.id, lineNo: line.lineNo, equipment: line.equipment, details: line.details, quantity: line.quantity, markupPercent: line.markupPercent ?? null, labour, materials, otherCosts, allowances,
      sums: { labourTotal, material, other, unitCost, unitMarkup, total },
      totals: { quantity: line.quantity, markupPercent: markupPercent === null ? null : String(markupPercent), labour: labourTotal.toFixed(2), material: material.toFixed(2), other: other.toFixed(2), unitCost: unitCost.toFixed(2), unitMarkup: fixed(unitMarkup), unitPrice: fixed(unitPrice), total: fixed(total) },
    };
  });
  const vatRate = Number(r.vatRate ?? MOCK_SETTINGS['purchaseOrders.vatRate']?.value ?? 15);
  const sum = (pick: (s: (typeof lines)[number]['sums']) => number) => cents(lines.reduce((s, l) => s + pick(l.sums) * l.quantity, 0));
  // Priced once every line has a markup, its own or the job's.
  const priced = lines.every((l) => l.sums.unitMarkup !== null);
  const markup = priced ? sum((s) => s.unitMarkup!) : null;
  const equipment = priced ? cents(lines.reduce((s, l) => s + l.sums.total!, 0)) : null;
  const delivery = Number(r.deliveryPrice);
  const totalExVat = equipment === null ? null : cents(equipment + delivery);
  const vat = totalExVat === null ? null : cents((totalExVat * vatRate) / 100);
  const copy: Partial<MockSalesRfq> = { ...r };
  delete copy.history;
  const person = (on: string | null) => (on ? { id: 'mock-sales', name: MOCK_ACTOR_NAMES['u-admin'] } : null);
  return {
    ...(copy as Omit<MockSalesRfq, 'history'>),
    project: projectRef(r.projectNumber),
    // One user does everything in the demo, so who raised it is left unnamed by id: the Director's buttons still show.
    createdById: null, submittedById: null,
    createdBy: { id: 'mock-sales', name: MOCK_ACTOR_NAMES['u-admin'] },
    submittedBy: person(r.submittedAt), approvedBy: person(r.approvedAt), returnedBy: person(r.returnedAt), cancelledBy: person(r.cancelledAt),
    equipment: r.equipmentLines[0]?.equipment ?? null,
    equipmentLines: lines.map(({ sums: _sums, ...l }) => l),
    totals: {
      labour: sum((s) => s.labourTotal).toFixed(2), material: sum((s) => s.material).toFixed(2), other: sum((s) => s.other).toFixed(2), cost: sum((s) => s.unitCost).toFixed(2),
      markup: fixed(markup), equipment: fixed(equipment),
      delivery: delivery.toFixed(2), totalExVat: fixed(totalExVat), vatRate: String(vatRate), vat: fixed(vat), totalIncVat: totalExVat === null || vat === null ? null : (cents(totalExVat + vat)).toFixed(2),
    },
  };
}

/**
 * Sales RFQs, as sales-rfq.service.ts: one or more equipment lines, each priced
 * from labour at the listed rates, the project's Procurement quotes and other
 * costs, with the markup, times its quantity; then submitted, approved or sent
 * back by the Director, or cancelled.
 */
function routeSalesRfq(method: string, p: string, qs: Record<string, string>, body: unknown): unknown {
  type LineBody = {
    equipment?: string | null; details?: string | null; quantity?: number; markupPercent?: number | null;
    labour?: Array<{ labourRateId: string; hours: number }>; materials?: Array<{ rfqId: string; supplierId: string }>;
    otherCosts?: Array<{ description: string; quantity: number; unitCost: number }>;
    allowances?: Array<{ description: string; amount: number }>;
  };
  type Body = Partial<Record<'description' | 'notes' | 'quoteNotes' | 'clientName' | 'clientAddress' | 'contactName' | 'clientReference' | 'paymentTerms' | 'validity' | 'deliveryDuration' | 'deliveryTerms' | 'signerPhone' | 'signerEmail', string | null>> & {
    projectNumber?: string; penaltiesApply?: boolean; markupPercent?: number | null; deliveryPrice?: number; closingDate?: string | null;
    equipmentLines?: LineBody[]; reason?: string;
  };
  const TEXT = ['description', 'notes', 'quoteNotes', 'clientName', 'clientAddress', 'contactName', 'clientReference', 'paymentTerms', 'validity', 'deliveryDuration', 'deliveryTerms', 'signerPhone', 'signerEmail'] as const;
  /** The address, remarks and details keep their lines, as the server keeps them. */
  const lines = (v: string | null | undefined) => {
    const kept = (v ?? '').split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
    return kept.length ? kept.join('\n') : null;
  };
  const cleanField = (k: (typeof TEXT)[number], v: string | null | undefined) => (k === 'clientAddress' || k === 'notes' || k === 'quoteNotes' ? lines(v) : rfqText(v));
  const b = (body ?? {}) as Body;
  const now = new Date().toISOString();
  const entry = (action: string, after: Record<string, unknown>) => ({ id: nextId('audit'), action, actorId: 'u-admin', before: null, after, createdAt: now });
  const save = (next: MockSalesRfq) => {
    state.salesRfqs = state.salesRfqs.map((r) => (r.id === next.id ? next : r));
    return salesRfqView(next);
  };
  /** One sequence per project with Procurement's RFQs, as generateRfqNumber. */
  const number = (projectNumber: string) => {
    const prefix = rfqNumberPrefix(projectNumber);
    const highest = [...state.rfqs, ...state.salesRfqs].reduce((max, r) => {
      const rest = r.number.startsWith(prefix) ? r.number.slice(prefix.length) : '';
      return /^\d+$/.test(rest) ? Math.max(max, Number(rest)) : max;
    }, 0);
    return `${prefix}${String(highest + 1).padStart(2, '0')}`;
  };
  type KeptLabour = MockSalesRfq['equipmentLines'][number]['labour'];
  const labourRows = (rows: NonNullable<LineBody['labour']>, had: KeptLabour, on: string) => rows.map((l, i) => {
    const rate = state.labourRates.find((r) => r.id === l.labourRateId);
    if (!rate) throw err('VALIDATION_ERROR', `${on}Labour line ${i + 1}: that role isn't on the rates list`);
    const kept = had.find((h) => h.labourRateId === rate.id);
    if (!rate.active && !kept) throw err('VALIDATION_ERROR', `${on}Labour line ${i + 1}: ${rate.role} is no longer used. Choose another role, or ask the Workshop Manager to make it active again.`);
    if (!(l.hours > 0) || Math.abs(l.hours * 100 - Math.round(l.hours * 100)) > 1e-6) throw err('VALIDATION_ERROR', `${on}Labour line ${i + 1} needs its hours, more than 0`);
    return { id: nextId('srfql'), lineNo: 0, labourRateId: rate.id, role: rate.active ? rate.role : kept!.role, hours: String(l.hours), hourlyRate: rate.active ? rate.hourlyRate : kept!.hourlyRate };
  });
  /** The lines as kept, labour and other costs numbered through the whole Sales RFQ, each RFQ's quote on one line only. */
  const lineRows = (input: LineBody[], had: KeptLabour, projectNumber: string): MockSalesRfq['equipmentLines'] => {
    if (input.length === 0) throw err('VALIDATION_ERROR', 'A Sales RFQ has at least one equipment line');
    const allPicks = input.flatMap((l) => l.materials ?? []);
    if (new Set(allPicks.map((m) => m.rfqId)).size !== allPicks.length) throw err('VALIDATION_ERROR', 'Pick one quote on each request for quotation, on one equipment line');
    let labourNo = 0;
    let otherNo = 0;
    let allowanceNo = 0;
    return input.map((l, i) => {
      const on = input.length > 1 ? `Equipment line ${i + 1}: ` : '';
      const quantity = l.quantity ?? 1;
      if (!Number.isInteger(quantity) || quantity < 0) throw err('VALIDATION_ERROR', `${on}the quantity is a whole number, 0 or more (0 prices it without charging it)`);
      return {
        id: nextId('srfqe'), lineNo: i + 1, equipment: rfqText(l.equipment), details: lines(l.details), quantity,
        markupPercent: l.markupPercent === null || l.markupPercent === undefined ? null : String(l.markupPercent),
        labour: labourRows(l.labour ?? [], had, on).map((x) => ({ ...x, lineNo: ++labourNo })),
        materials: materialRows(l.materials ?? [], projectNumber),
        otherCosts: (l.otherCosts ?? []).map((c, j) => {
          const description = rfqText(c.description);
          if (!description) throw err('VALIDATION_ERROR', `${on}Other cost ${j + 1} needs a description, e.g. Accommodation`);
          if (!(c.quantity > 0) || !(c.unitCost > 0)) throw err('VALIDATION_ERROR', `${on}Other cost ${j + 1}: the quantity and unit cost are more than 0`);
          return { id: nextId('srfqo'), lineNo: ++otherNo, description, quantity: String(c.quantity), unitCost: String(c.unitCost) };
        }),
        allowances: (l.allowances ?? []).map((a, j) => {
          const description = rfqText(a.description);
          if (!description) throw err('VALIDATION_ERROR', `${on}Allowance ${j + 1} needs a description, e.g. Filters, pipe clamps, fittings`);
          if (!(a.amount > 0)) throw err('VALIDATION_ERROR', `${on}Allowance ${j + 1}: the amount is in rand and cents, more than R0`);
          return { id: nextId('srfqa'), lineNo: ++allowanceNo, description, amount: Number(a.amount).toFixed(2) };
        }),
      };
    });
  };
  const materialRows = (picks: Array<{ rfqId: string; supplierId: string }>, projectNumber: string) => {
    if (new Set(picks.map((m) => m.rfqId)).size !== picks.length) throw err('VALIDATION_ERROR', 'Pick one quote on each request for quotation');
    return picks.map((m) => {
      const rfq = state.rfqs.find((x) => x.id === m.rfqId);
      if (!rfq || rfq.projectNumber !== projectNumber || !SALES_COSTED.includes(rfq.status)) throw err('VALIDATION_ERROR', `That isn't a request for quotation sent for ${projectNumber}`);
      const quote = mockQuoteValue(rfq, m.supplierId);
      const name = findSupplier(m.supplierId)?.name ?? 'That supplier';
      if (!quote) throw err('VALIDATION_ERROR', `${name} hasn't quoted on ${rfq.number}`);
      if (quote.amount === null) throw err('VALIDATION_ERROR', `${name}'s quote on ${rfq.number} is in ${quote.currency}, and there is no exchange rate for ${quote.currency} yet. An admin can add one under Settings → Purchase orders.`);
      return { rfqId: m.rfqId, supplierId: m.supplierId, quoteTotal: quote.total, currency: quote.currency, amount: quote.amount };
    });
  };
  const checkMoney = (markup: number | null | undefined, delivery: number | undefined) => {
    if (markup !== null && markup !== undefined && !(markup >= 0 && markup <= 1000)) throw err('VALIDATION_ERROR', 'The markup is a percentage from 0 to 1000');
    if (delivery !== undefined && !(delivery >= 0)) throw err('VALIDATION_ERROR', 'The delivery price can be R0 but not less');
  };

  if (method === 'GET' && p === '/sales-rfqs') {
    return state.salesRfqs
      .filter((r) => (!qs.status || r.status === qs.status) && (!qs.projectNumber || r.projectNumber === qs.projectNumber))
      .sort((x, y) => y.createdAt.localeCompare(x.createdAt))
      .map(salesRfqView);
  }
  if (method === 'GET' && p === '/sales-rfqs/quote-options') {
    return state.rfqs
      .filter((r) => r.projectNumber === qs.projectNumber && SALES_COSTED.includes(r.status))
      .sort((a, c) => a.number.localeCompare(c.number))
      .map((r) => ({
        id: r.id, number: r.number, status: r.status, description: r.description, issuedAt: r.issuedAt, recommendedSupplierId: r.recommendedSupplierId ?? null,
        quotes: r.suppliers.flatMap((q) => {
          const value = mockQuoteValue(r, q.supplierId);
          return value ? [{ supplierId: q.supplierId, supplier: findSupplier(q.supplierId)?.name ?? q.supplierId, ...value, recommended: r.recommendedSupplierId === q.supplierId }] : [];
        }),
        salesRfqs: state.salesRfqs.filter((s) => s.status !== 'CANCELLED' && s.equipmentLines.some((l) => l.materials.some((m) => m.rfqId === r.id))).map((s) => ({ id: s.id, number: s.number })),
      }));
  }
  if (method === 'POST' && p === '/sales-rfqs') {
    if (!b.projectNumber) throw err('VALIDATION_ERROR', 'A Sales RFQ is for one project: choose its project.');
    assertProjectOpen(b.projectNumber);
    checkMoney(b.markupPercent, b.deliveryPrice);
    const project = state.projects.find((x) => x.projectNumber === b.projectNumber);
    const text = (k: (typeof TEXT)[number], fallback: string | null = null) => (b[k] === undefined ? fallback : cleanField(k, b[k]));
    const clientName = text('clientName', rfqText(project?.client ?? null));
    const created: MockSalesRfq = {
      id: nextId('srfq'), number: number(b.projectNumber), quoteReference: null, status: 'DRAFT', projectNumber: b.projectNumber,
      description: text('description', rfqText(project?.name ?? null)), notes: text('notes'), quoteNotes: text('quoteNotes'), penaltiesApply: b.penaltiesApply ?? false,
      markupPercent: b.markupPercent === null || b.markupPercent === undefined ? null : String(b.markupPercent), deliveryPrice: String(b.deliveryPrice ?? 0), vatRate: null,
      clientName, clientAddress: text('clientAddress'), contactName: text('contactName'), clientReference: text('clientReference'),
      paymentTerms: text('paymentTerms', '30 days from invoice date.'), validity: text('validity', '30 days from issue of quotation.'),
      deliveryDuration: text('deliveryDuration', '2 - 4 weeks from date of receiving official order.'), deliveryTerms: text('deliveryTerms', clientName ? `DAP, ${clientName}` : null),
      signerPhone: text('signerPhone'), signerEmail: text('signerEmail', 'admin@afrinov.local'),
      issuedAt: null, closingDate: b.closingDate ? `${b.closingDate}T00:00:00.000Z` : null, createdAt: now, updatedAt: now,
      submittedAt: null, approvedAt: null, returnedAt: null, returnReason: null, cancelledAt: null, cancellationReason: null,
      equipmentLines: lineRows(b.equipmentLines ?? [{}], [], b.projectNumber), history: [],
    };
    created.history.push(entry('CREATE', { number: created.number }));
    state.salesRfqs.push(created);
    return salesRfqView(created);
  }
  const id = /^\/sales-rfqs\/([^/]+)/.exec(p)?.[1];
  const rfq = state.salesRfqs.find((r) => r.id === id);
  if (!rfq) throw err('NOT_FOUND', 'Sales RFQ not found');
  const base = `/sales-rfqs/${rfq.id}`;
  const words: Record<string, string> = { DRAFT: 'a draft', PENDING_APPROVAL: 'waiting for approval', APPROVED: 'approved', CANCELLED: 'cancelled' };
  if (method === 'GET' && p === base) return salesRfqView(rfq);
  if (method === 'GET' && p === `${base}/history`) {
    return [...rfq.history].reverse().map((e) => ({ ...e, actorName: (e.actorId && MOCK_ACTOR_NAMES[e.actorId]) || null }));
  }
  if (method === 'PATCH' && p === base) {
    if (rfq.status !== 'DRAFT') throw err('INVALID_STATE', `${rfq.number} is ${words[rfq.status]}, so it can't be edited`);
    checkMoney(b.markupPercent, b.deliveryPrice);
    const moved = b.projectNumber && b.projectNumber !== rfq.projectNumber ? b.projectNumber : null;
    if (moved) assertProjectOpen(moved);
    const projectNumber = moved ?? rfq.projectNumber;
    const next: MockSalesRfq = { ...rfq, updatedAt: now, projectNumber, number: moved ? number(moved) : rfq.number };
    for (const k of TEXT) if (b[k] !== undefined) next[k] = cleanField(k, b[k]);
    if (b.penaltiesApply !== undefined) next.penaltiesApply = b.penaltiesApply;
    if (b.markupPercent !== undefined) next.markupPercent = b.markupPercent === null ? null : String(b.markupPercent);
    if (b.deliveryPrice !== undefined) next.deliveryPrice = String(b.deliveryPrice);
    if (b.closingDate !== undefined) next.closingDate = b.closingDate ? `${b.closingDate}T00:00:00.000Z` : null;
    if (b.equipmentLines !== undefined) next.equipmentLines = lineRows(b.equipmentLines, rfq.equipmentLines.flatMap((l) => l.labour), projectNumber);
    else if (moved) next.equipmentLines = rfq.equipmentLines.map((l) => ({ ...l, materials: [] }));
    next.history = [...rfq.history, entry('UPDATE', Object.fromEntries(Object.keys(b).map((k) => [k, (b as Record<string, unknown>)[k]])))];
    return save(next);
  }
  if (method === 'POST' && p === `${base}/submit`) {
    if (rfq.status !== 'DRAFT') throw err('INVALID_STATE', `${rfq.number} is ${words[rfq.status]}, so it can't be submitted`);
    const one = rfq.equipmentLines.length === 1;
    const missing = [
      ...rfq.equipmentLines.flatMap((l) => [
        !l.equipment && (one ? 'the equipment being quoted' : `the equipment on line ${l.lineNo}`),
        l.labour.length === 0 && l.materials.length === 0 && (l.allowances ?? []).length === 0 && l.otherCosts.length === 0 && (one ? 'labour, a quote, an allowance or another cost to price' : `labour, a quote, an allowance or another cost on line ${l.lineNo}`),
      ]),
      rfq.equipmentLines.length > 0 && rfq.equipmentLines.every((l) => l.quantity === 0) && (one ? 'a quantity of 1 or more' : 'a quantity of 1 or more on at least one line'),
      !rfq.clientName && "the client's name",
      rfq.markupPercent === null && rfq.equipmentLines.some((l) => l.markupPercent === null) && 'the markup',
    ].filter((m): m is string => !!m);
    if (missing.length) throw err('VALIDATION_ERROR', `Before submitting ${rfq.number}, add ${missing.join(', ')}.`);
    const equipmentLines = rfq.equipmentLines.map((l) => ({ ...l, materials: materialRows(l.materials.map((m) => ({ rfqId: m.rfqId, supplierId: m.supplierId })), rfq.projectNumber) }));
    const vatRate = String(Number(MOCK_SETTINGS['purchaseOrders.vatRate']?.value ?? 15));
    const next = { ...rfq, status: 'PENDING_APPROVAL' as const, updatedAt: now, submittedAt: now, vatRate, equipmentLines, returnedAt: null, returnReason: null };
    return save({ ...next, history: [...rfq.history, entry('SALES_RFQ_SUBMIT', { status: 'PENDING_APPROVAL', totalExVat: salesRfqView(next).totals.totalExVat })] });
  }
  if (method === 'POST' && p === `${base}/approve`) {
    if (rfq.status !== 'PENDING_APPROVAL') throw err('INVALID_STATE', `${rfq.number} is ${words[rfq.status]}, so there is nothing to approve`);
    const afrinov = /^AFRI-(\d+)$/.exec(rfq.projectNumber);
    const prefix = afrinov ? `AFRI-02A-${afrinov[1]}-04-` : `Q-${rfq.projectNumber}-`;
    const highest = state.salesRfqs.reduce((max, r) => {
      const rest = r.quoteReference?.startsWith(prefix) ? r.quoteReference.slice(prefix.length) : '';
      return /^\d+$/.test(rest) ? Math.max(max, Number(rest)) : max;
    }, 0);
    const quoteReference = `${prefix}${highest + 1}`;
    return save({
      ...rfq, status: 'APPROVED', updatedAt: now, approvedAt: now, quoteReference, issuedAt: `${mockToday()}T00:00:00.000Z`,
      history: [...rfq.history, entry('SALES_RFQ_APPROVE', { status: 'APPROVED', quoteReference })],
    });
  }
  if (method === 'POST' && p === `${base}/send-back`) {
    if (rfq.status !== 'PENDING_APPROVAL') throw err('INVALID_STATE', `${rfq.number} is ${words[rfq.status]}, so it can't be sent back`);
    const reason = rfqText(b.reason);
    if (!reason) throw err('VALIDATION_ERROR', 'Say what Sales should change');
    return save({ ...rfq, status: 'DRAFT', updatedAt: now, vatRate: null, returnedAt: now, returnReason: reason, history: [...rfq.history, entry('SALES_RFQ_RETURN', { status: 'DRAFT', reason })] });
  }
  if (method === 'POST' && p === `${base}/cancel`) {
    if (rfq.status === 'CANCELLED') throw err('INVALID_STATE', `Sales RFQ ${rfq.number} is already cancelled`);
    const reason = rfqText(b.reason);
    if (!reason) throw err('VALIDATION_ERROR', 'Give a reason for cancelling');
    return save({ ...rfq, status: 'CANCELLED', updatedAt: now, cancelledAt: now, cancellationReason: reason, history: [...rfq.history, entry('RFQ_CANCEL', { reason })] });
  }
  throw err('NOT_FOUND', `No mock route for ${method} ${p}`);
}

/**
 * The RFQ's own fields, and whether it is closed (sent and past its closing
 * date): its Activity is read from /history, as on the server.
 */
function rfqFields(r: MockRfq): Omit<MockRfq, 'history'> & { closed: boolean } {
  const copy: Partial<MockRfq> = { ...r };
  delete copy.history;
  const closed = r.status === 'SENT' && !!r.closingDate && r.closingDate.slice(0, 10) < mockToday();
  return { ...(copy as Omit<MockRfq, 'history'>), closed };
}

/** As the server's quoteInRand: excluding VAT at today's rate, half up to whole cents, null while the currency has none. */
export function mockInRand(subtotal: string, currency: string): string | null {
  const rate = currency === 'ZAR' ? 1 : Number(MOCK_SETTINGS[`purchaseOrders.exchangeRate${currency}`]?.value ?? 0);
  if (!rate) return null;
  // In whole numbers, so 1.00 at 1.005 is 1.01 as the server's decimals make it, not 1.00.
  const scaled = wholeCents(subtotal) * BigInt(rate.toFixed(10).replace('.', ''));
  const inCents = String((scaled + 5_000_000_000n) / 10_000_000_000n).padStart(3, '0');
  return `${inCents.slice(0, -2)}.${inCents.slice(-2)}`;
}

/** As the server: an awarded RFQ whose order was cancelled takes quotes and an award again. */
const mockFellThrough = (r: MockRfq) => orderFellThrough({ status: r.status, purchaseOrder: state.purchaseOrders.find((po) => po.id === r.purchaseOrderId) ?? null });

/** The RFQ as the server's detail returns it: names, items, and each supplier's VAT rate and quote totals. */
function rfqView(r: MockRfq) {
  const vatSetting = Number(MOCK_SETTINGS['purchaseOrders.vatRate']?.value ?? 15);
  const order = r.purchaseOrderId ? state.purchaseOrders.find((po) => po.id === r.purchaseOrderId) : undefined;
  return {
    ...rfqFields(r),
    project: projectRef(r.projectNumber),
    createdBy: { id: 'u-admin', name: MOCK_ACTOR_NAMES['u-admin'] },
    // As the server: who sent it, once sent (the mock's user does everything).
    sentBy: r.sentAt ? { id: 'u-admin', name: MOCK_ACTOR_NAMES['u-admin'] } : null,
    purchaseOrder: order ? { id: order.id, number: order.number, status: order.status, supplierId: order.supplierId, cancellationReason: order.cancellationReason ?? null } : null,
    awardedBy: r.awardedAt ? { id: 'u-admin', name: MOCK_ACTOR_NAMES['u-admin'] } : null,
    lines: r.lines.map((l) => ({ ...l, material: findMaterial(l.materialId) })),
    suppliers: r.suppliers.map((s) => {
      const supplier = findSupplier(s.supplierId);
      // As the server: VAT at the currency the quote was given in, not the supplier's now.
      const vatRate = (s.currency ?? supplier?.currency ?? 'ZAR') === 'ZAR' ? vatSetting : 0;
      const priced = r.lines.map((l) => {
        const price = s.prices.find((p) => p.rfqLineId === l.id);
        return { orderedQty: l.quantity, unitPrice: price?.unitPrice ?? null, discountPercent: price?.discountPercent ?? '0' };
      });
      // As the server: the file's name and size, never its contents.
      const quoteFile = s.quoteFile ? { fileName: s.quoteFile.fileName, size: s.quoteFile.size, uploadedAt: s.quoteFile.uploadedAt } : null;
      const money = priceLines(priced.map((pr, i) => ({ ...pr, rfqLineId: r.lines[i]!.id })), vatRate);
      return {
        ...s, supplier, vatRate, quoteFile,
        totals: s.quotedAt ? money.totals : null,
        randSubtotal: s.quotedAt ? mockInRand(money.totals.subtotal, s.currency ?? supplier?.currency ?? 'ZAR') : null,
        lineSubtotals: s.quotedAt ? money.lines.filter((l) => l.subtotal !== null).map((l) => ({ rfqLineId: l.rfqLineId, subtotal: l.subtotal! })) : [],
      };
    }),
  };
}

function routeRfq(method: string, p: string, qs: Record<string, string>, body: unknown): unknown {
  const id = p.split('/')[2];
  const rfq = id ? state.rfqs.find((r) => r.id === id) : undefined;
  if (id && !rfq) throw err('NOT_FOUND', 'Rfq not found');

  if (method === 'GET' && p === '/rfqs') {
    return state.rfqs
      .filter((r) => (!qs.status || r.status === qs.status) && (!qs.projectNumber || r.projectNumber === qs.projectNumber))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => ({
        ...rfqFields(r),
        project: projectRef(r.projectNumber),
        lines: r.lines.map((l) => ({ id: l.id })),
        purchaseOrder: state.purchaseOrders.filter((po) => po.id === r.purchaseOrderId).map((po) => ({ id: po.id, number: po.number, status: po.status }))[0] ?? null,
        suppliers: r.suppliers.map((s) => ({
          supplierId: s.supplierId, quotedAt: s.quotedAt, declined: s.declined,
          supplier: { id: s.supplierId, name: findSupplier(s.supplierId)?.name ?? s.supplierId },
        })),
      }));
  }
  if (method === 'GET' && rfq && p === `/rfqs/${rfq.id}`) return rfqView(rfq);
  if (method === 'GET' && rfq && p === `/rfqs/${rfq.id}/history`) {
    // As the server: newest first, each entry with the name of who did it.
    return [...rfq.history].reverse().map((e) => ({ ...e, actorName: (e.actorId && MOCK_ACTOR_NAMES[e.actorId]) || null }));
  }
  if (method === 'POST' && p === '/rfqs') {
    const b = (body ?? {}) as RfqBody;
    checkRfqBody(b, true);
    const projectNumber = rfqText(b.projectNumber);
    if (projectNumber) assertProjectOpen(projectNumber);
    const lines = checkRfqLines(b.lines, projectNumber);
    const supplierIds = checkRfqSuppliers(b.supplierIds ?? []);
    const now = new Date().toISOString();
    const created: MockRfq = {
      id: nextId('rfq'),
      number: nextRfqNumber(projectNumber),
      status: 'DRAFT',
      projectNumber,
      // As the server: the project's name when no description is sent.
      description: b.description === undefined && projectNumber ? rfqText(projectRef(projectNumber)?.name) : rfqText(b.description),
      notes: rfqText(b.notes),
      penaltiesApply: b.penaltiesApply ?? false,
      issuedAt: null, closingDate: null, purchaseOrderId: null,
      createdAt: now, updatedAt: now,
      lines: rfqLineRows(lines),
      suppliers: supplierIds.map(rfqSupplierRow),
      history: [],
    };
    // As the server: everything it was raised with, so the Activity starts from the whole draft.
    created.history.push({
      id: nextId('audit'), action: 'CREATE', actorId: 'u-admin', before: null,
      after: {
        number: created.number, status: created.status, projectNumber, description: created.description, notes: created.notes,
        penaltiesApply: created.penaltiesApply, lines: rfqLinesForLog(created.lines), supplierIds,
      },
      createdAt: now,
    });
    state.rfqs.push(created);
    return rfqView(created);
  }
  // Quotes (Phase 4), as the server: only while the RFQ is sent, for a supplier it asked.
  const quoteMatch = /^\/rfqs\/[^/]+\/suppliers\/([^/]+)\/(quote|decline|quote-file)$/.exec(p);
  if (rfq && quoteMatch) {
    const supplierId = decodeURIComponent(quoteMatch[1]!);
    const what = quoteMatch[2]!;
    const asked = rfq.suppliers.find((s) => s.supplierId === supplierId);
    if (!asked) throw err('NOT_FOUND', 'Supplier on this request for quotation not found');
    if (rfq.status !== 'SENT' && !mockFellThrough(rfq)) {
      throw err('INVALID_STATE', rfq.status === 'DRAFT'
        ? `${rfq.number} hasn't been sent yet, so there are no quotes to record`
        : `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so its quotes can no longer change`);
    }
    const now = new Date().toISOString();
    const save = (next: MockRfq['suppliers'][number], action: string, after: Record<string, unknown>) => {
      const updated: MockRfq = {
        ...rfq, updatedAt: now,
        suppliers: rfq.suppliers.map((s) => (s.supplierId === supplierId ? next : s)),
        history: [...rfq.history, { id: nextId('audit'), action, actorId: 'u-admin', before: null, after: { supplierId, ...after }, createdAt: now }],
      };
      state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? updated : r));
      return rfqView(updated);
    };
    if (method === 'PUT' && what === 'quote') {
      const b = (body ?? {}) as { quotedAt?: string; quoteReference?: string | null; validUntil?: string | null; leadTime?: string | null; notes?: string | null; prices?: Array<{ rfqLineId: string; unitPrice: number; discountPercent?: number }> };
      // As the server's recordQuoteSchema: field types and lengths, and at most 200 prices.
      const text = (v: unknown, max: number) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
      if (!text(b.quoteReference, 100) || !text(b.leadTime, 100) || !text(b.notes, 2000)) throw err('VALIDATION_ERROR', 'Invalid quote');
      const today = mockToday();
      const quotedAt = b.quotedAt ?? today;
      if (!isRealDay(quotedAt) || (b.validUntil && !isRealDay(b.validUntil))) throw err('VALIDATION_ERROR', 'Invalid quote');
      if (quotedAt > today) throw err('VALIDATION_ERROR', `${quotedAt} is still to come: record the day the quote came in`);
      if (b.validUntil && b.validUntil < quotedAt) throw err('VALIDATION_ERROR', `A quote received on ${quotedAt} can't be valid only until ${b.validUntil}: check the date`);
      if (!Array.isArray(b.prices) || b.prices.length === 0) throw err('VALIDATION_ERROR', 'Price at least one line, or mark the supplier as declined');
      if (b.prices.length > 200) throw err('VALIDATION_ERROR', 'Invalid quote');
      for (const pr of b.prices) {
        if (!rfq.lines.some((l) => l.id === pr.rfqLineId)) throw err('VALIDATION_ERROR', `Line ${pr.rfqLineId} is not on ${rfq.number}`);
        const n = pr.unitPrice;
        if (typeof n !== 'number' || !(n >= 0 && n <= 1e12) || !fourDecimals(n)) throw err('VALIDATION_ERROR', 'Invalid quote');
        const off = pr.discountPercent ?? 0;
        if (typeof off !== 'number' || !(off >= 0 && off <= 100) || !fourDecimals(off)) throw err('VALIDATION_ERROR', 'Invalid quote');
      }
      const prices = [...new Map(b.prices.map((pr) => [pr.rfqLineId, pr])).values()]
        .map((pr) => ({ rfqLineId: pr.rfqLineId, unitPrice: String(pr.unitPrice), discountPercent: String(pr.discountPercent ?? 0) }));
      return save({
        ...asked, declined: false, currency: findSupplier(asked.supplierId)?.currency ?? 'ZAR', quotedAt: `${quotedAt}T00:00:00.000Z`, quoteReference: rfqText(b.quoteReference),
        validUntil: b.validUntil ? `${b.validUntil}T00:00:00.000Z` : null, leadTime: rfqText(b.leadTime), notes: rfqText(b.notes), prices,
      }, asked.quotedAt ? 'RFQ_QUOTE_CORRECTED' : 'RFQ_QUOTE', {
        quoteReference: rfqText(b.quoteReference), quotedAt,
        // As the server's log: a discount only where there is one.
        prices: prices.map(({ discountPercent, ...pr }) => (Number(discountPercent) ? { ...pr, discountPercent } : pr)),
      });
    }
    if (method === 'POST' && what === 'decline') {
      const raw = (body as { notes?: unknown } | undefined)?.notes;
      if (raw !== undefined && raw !== null && (typeof raw !== 'string' || raw.length > 2000)) throw err('VALIDATION_ERROR', 'Invalid decline');
      const notes = rfqText(raw as string | null | undefined);
      // As the server: a quote that is gone can't stay recommended for costing.
      const unrecommended = rfq.recommendedSupplierId === supplierId;
      if (unrecommended) rfq.recommendedSupplierId = null;
      return save({ ...asked, declined: true, quotedAt: null, quoteReference: null, validUntil: null, leadTime: null, currency: null, notes, prices: [] }, 'RFQ_DECLINED', { notes, ...(unrecommended ? { recommendationCleared: true } : {}) });
    }
    if (method === 'DELETE' && what === 'quote-file') {
      if (!asked.quoteFile) throw err('NOT_FOUND', 'Quotation file not found');
      return save({ ...asked, quoteFile: null }, 'RFQ_QUOTE_FILE_REMOVED', {});
    }
  }
  // As the server: the quote Procurement recommends for costing, while sent. Not an award.
  if (method === 'PUT' && rfq && p === `/rfqs/${rfq.id}/recommended-quote`) {
    const supplierId = ((body ?? {}) as { supplierId?: string | null }).supplierId ?? null;
    if (rfq.status !== 'SENT') throw err('INVALID_STATE', rfq.status === 'DRAFT' ? `${rfq.number} hasn't been sent yet, so there are no quotes to recommend` : `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so its recommendation can no longer change`);
    if (supplierId) {
      const asked = rfq.suppliers.find((s) => s.supplierId === supplierId);
      if (!asked) throw err('NOT_FOUND', 'Supplier on this request for quotation not found');
      if (!asked.quotedAt || asked.declined) throw err('VALIDATION_ERROR', `${findSupplier(supplierId)?.name ?? supplierId} hasn't quoted, so their quote can't be recommended`);
    }
    if ((rfq.recommendedSupplierId ?? null) === supplierId) return rfqView(rfq);
    const now = new Date().toISOString();
    const next: MockRfq = {
      ...rfq, updatedAt: now, recommendedSupplierId: supplierId, recommendedAt: supplierId ? now : null,
      history: [...rfq.history, { id: nextId('audit'), action: 'RFQ_RECOMMEND', actorId: 'u-admin', before: { supplierId: rfq.recommendedSupplierId ?? null }, after: { supplierId }, createdAt: now }],
    };
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? next : r));
    return rfqView(next);
  }
  if (method === 'POST' && rfq && p === `/rfqs/${rfq.id}/award`) {
    // As the server (Phase 5): a draft order at the supplier's quoted prices, and a reason when it isn't the clear choice.
    const b = (body ?? {}) as { supplierId?: string; reason?: string | null };
    if (typeof b.supplierId !== 'string' || !b.supplierId.trim()) throw err('VALIDATION_ERROR', 'Invalid award');
    if (b.reason !== undefined && b.reason !== null && (typeof b.reason !== 'string' || b.reason.length > 500)) throw err('VALIDATION_ERROR', 'Invalid award');
    if (rfq.status !== 'SENT' && !mockFellThrough(rfq)) throw err('INVALID_STATE', `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so it can't be awarded`);
    if (!rfq.projectNumber) {
      throw err('VALIDATION_ERROR', `${rfq.number} has no project, so it can't be awarded: an order from it would be a Stores order. Cancel it, and the store orders that stock from Store → Order stock.`);
    }
    const asked = rfq.suppliers.find((s) => s.supplierId === b.supplierId);
    if (!asked) throw err('NOT_FOUND', 'Supplier on this request for quotation not found');
    const name = findSupplier(asked.supplierId)?.name ?? asked.supplierId;
    if (!asked.quotedAt || asked.declined) throw err('VALIDATION_ERROR', `${name} hasn't quoted, so the RFQ can't be awarded to them`);
    // As the server: the quote must have been given in the currency the supplier trades in now.
    const tradesIn = findSupplier(asked.supplierId)?.currency ?? 'ZAR';
    if (asked.currency && asked.currency !== tradesIn) {
      throw err('VALIDATION_ERROR', `${name} quoted in ${asked.currency} but now trades in ${tradesIn}. Record their quote again in ${tradesIn} before awarding.`);
    }
    const view = rfqView(rfq) as unknown as Parameters<typeof awardConcerns>[0];
    const concerns = awardConcerns(view, asked.supplierId, mockToday());
    const reason = rfqText(b.reason);
    if (concerns.length > 0 && !reason) throw err('VALIDATION_ERROR', `Say why you are awarding to ${name}: ${concerns.join('; ')}.`, { concerns });
    const po = route('POST', '/purchase-orders', {
      supplierId: asked.supplierId,
      projectNumber: rfq.projectNumber,
      penaltiesApply: rfq.penaltiesApply,
      notes: [`As per your quotation${asked.quoteReference ? ` ${asked.quoteReference}` : ''} for ${rfq.number}.`, asked.leadTime ? `Lead time quoted: ${asked.leadTime}` : null, rfq.notes].filter(Boolean).join('\n'),
      lines: rfq.lines.map((l) => {
        const price = asked.prices.find((pr) => pr.rfqLineId === l.id);
        return { materialId: l.materialId, orderedQty: Number(l.quantity), ...(price ? { unitPrice: Number(price.unitPrice), discountPercent: Number(price.discountPercent ?? 0) } : {}) };
      }),
    }) as { id: string; number: string };
    // As the server: the order's first Activity entry names the RFQ.
    const created = state.purchaseOrders.find((x) => x.id === po.id);
    const first = created?.history?.[0];
    if (first) first.after = { ...(first.after ?? {}), rfqId: rfq.id, rfqNumber: rfq.number };
    // As the server: an award made again keeps the order it replaces.
    const replaced = mockFellThrough(rfq) ? state.purchaseOrders.find((x) => x.id === rfq.purchaseOrderId) : undefined;
    const now = new Date().toISOString();
    const awarded: MockRfq = {
      ...rfq, status: 'AWARDED', purchaseOrderId: po.id, awardedAt: now, updatedAt: now,
      history: [...rfq.history, {
        id: nextId('audit'), action: 'RFQ_AWARD', actorId: 'u-admin', before: { status: rfq.status, ...(replaced ? { purchaseOrderId: replaced.id, purchaseOrderNumber: replaced.number } : {}) },
        after: { status: 'AWARDED', supplierId: asked.supplierId, purchaseOrderId: po.id, purchaseOrderNumber: po.number, reason, concerns }, createdAt: now,
      }],
    };
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? awarded : r));
    return rfqView(awarded);
  }
  if (method === 'POST' && rfq && p === `/rfqs/${rfq.id}/send`) {
    if (rfq.status !== 'DRAFT') throw err('INVALID_STATE', `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so it can't be sent`);
    if (rfq.suppliers.length === 0) throw err('VALIDATION_ERROR', `Add at least one supplier to ask before sending ${rfq.number}`);
    // As the server: checked again as it goes out.
    if (rfq.projectNumber) assertProjectOpen(rfq.projectNumber);
    checkRfqLines(rfq.lines.map((l) => ({ materialId: l.materialId, quantity: Number(l.quantity) })), rfq.projectNumber);
    checkRfqSuppliers(rfq.suppliers.map((s) => s.supplierId));
    const closingDate = (body as { closingDate?: string } | undefined)?.closingDate;
    if (closingDate !== undefined && !isRealDay(closingDate)) throw err('VALIDATION_ERROR', `${closingDate} is not a date`);
    const issued = mockToday();
    const closing = closingDate ?? mockAddDays(issued, 4);
    if (closing < issued) throw err('VALIDATION_ERROR', `The closing date can't be before ${issued}, the day it was sent`);
    const now = new Date().toISOString();
    const sent: MockRfq = {
      ...rfq, status: 'SENT', issuedAt: `${issued}T00:00:00.000Z`, closingDate: `${closing}T00:00:00.000Z`, sentAt: now, updatedAt: now,
      history: [...rfq.history, {
        id: nextId('audit'), action: 'RFQ_SEND', actorId: 'u-admin', before: { status: 'DRAFT' },
        after: { status: 'SENT', issuedAt: issued, closingDate: closing, supplierIds: rfq.suppliers.map((s) => s.supplierId) }, createdAt: now,
      }],
    };
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? sent : r));
    return rfqView(sent);
  }
  if (method === 'POST' && rfq && p === `/rfqs/${rfq.id}/cancel`) {
    const reason = rfqText((body as { reason?: string } | undefined)?.reason);
    if (!reason || reason.length > 500) throw err('VALIDATION_ERROR', 'Give a reason for cancelling');
    if (rfq.status !== 'DRAFT' && rfq.status !== 'SENT') throw err('INVALID_STATE', `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so it can't be cancelled`);
    const now = new Date().toISOString();
    const cancelled: MockRfq = {
      ...rfq, status: 'CANCELLED', cancelledAt: now, cancellationReason: reason, updatedAt: now,
      history: [...rfq.history, { id: nextId('audit'), action: 'RFQ_CANCEL', actorId: 'u-admin', before: { status: rfq.status }, after: { status: 'CANCELLED', reason }, createdAt: now }],
    };
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? cancelled : r));
    return rfqView(cancelled);
  }
  if (method === 'PATCH' && rfq && p === `/rfqs/${rfq.id}` && rfq.status === 'SENT') {
    // As the server: a sent RFQ moves only its closing date and adds suppliers.
    const b = (body ?? {}) as RfqBody & { closingDate?: string };
    checkRfqBody(b, false);
    if ((['projectNumber', 'description', 'notes', 'penaltiesApply', 'lines'] as const).some((k) => b[k] !== undefined)) {
      throw err('INVALID_STATE', `${rfq.number} has been sent, so only its closing date and the suppliers asked can change`);
    }
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const next: MockRfq = { ...rfq };
    if (b.closingDate !== undefined && b.closingDate !== rfq.closingDate?.slice(0, 10)) {
      const issued = rfq.issuedAt?.slice(0, 10) ?? mockToday();
      if (!isRealDay(b.closingDate)) throw err('VALIDATION_ERROR', `${b.closingDate} is not a date`);
      if (b.closingDate < issued) throw err('VALIDATION_ERROR', `The closing date can't be before ${issued}, the day it was sent`);
      next.closingDate = `${b.closingDate}T00:00:00.000Z`;
      before.closingDate = rfq.closingDate?.slice(0, 10) ?? null;
      after.closingDate = b.closingDate;
    }
    if (b.supplierIds !== undefined) {
      const had = rfq.suppliers.map((s) => s.supplierId);
      const ids = [...new Set(b.supplierIds.map((s) => s.trim()))];
      if (had.some((s) => !ids.includes(s))) throw err('INVALID_STATE', `${rfq.number} has already gone to its suppliers, so none of them can be taken off. Cancel it to stop asking.`);
      // As the server: only the ones being added are checked, so one already
      // asked who has since been deactivated doesn't stop anyone else being asked.
      const added = checkRfqSuppliers(ids.filter((s) => !had.includes(s)));
      if (added.length > 0) {
        next.suppliers = [...rfq.suppliers, ...added.map(rfqSupplierRow)];
        before.supplierIds = had;
        after.supplierIds = [...had, ...added];
      }
    }
    if (Object.keys(after).length === 0) return rfqView(rfq);
    next.updatedAt = new Date().toISOString();
    next.history = [...rfq.history, { id: nextId('audit'), action: 'UPDATE', actorId: 'u-admin', before, after, createdAt: next.updatedAt }];
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? next : r));
    return rfqView(next);
  }
  if (method === 'PATCH' && rfq && p === `/rfqs/${rfq.id}`) {
    if (rfq.status !== 'DRAFT') throw err('INVALID_STATE', `Request for quotation ${rfq.number} is ${rfq.status.toLowerCase()}, so it can no longer be edited`);
    const b = (body ?? {}) as RfqBody;
    checkRfqBody(b, false);
    if ((b as { closingDate?: string }).closingDate !== undefined) throw err('VALIDATION_ERROR', 'The closing date is set when the request for quotation is sent');
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    const next: MockRfq = { ...rfq };
    const change = <K extends 'number' | 'projectNumber' | 'description' | 'notes' | 'penaltiesApply'>(key: K, value: MockRfq[K]) => {
      if (rfq[key] === value) return;
      next[key] = value;
      before[key] = rfq[key];
      after[key] = value;
    };
    const projectNumber = b.projectNumber === undefined ? rfq.projectNumber : rfqText(b.projectNumber);
    if (projectNumber !== rfq.projectNumber) {
      if (projectNumber) assertProjectOpen(projectNumber);
      change('projectNumber', projectNumber);
      change('number', nextRfqNumber(projectNumber));
      // As the server: a description that was the old project's name follows the project.
      const oldName = rfqText(projectRef(rfq.projectNumber)?.name);
      if (b.description === undefined && oldName && rfq.description === oldName) {
        change('description', projectNumber ? rfqText(projectRef(projectNumber)?.name) : null);
      }
    }
    if (b.description !== undefined) change('description', rfqText(b.description));
    if (b.notes !== undefined) change('notes', rfqText(b.notes));
    if (b.penaltiesApply !== undefined) change('penaltiesApply', b.penaltiesApply);
    if (b.lines !== undefined || 'projectNumber' in after) {
      checkRfqLines(b.lines ?? rfq.lines.map((l) => ({ materialId: l.materialId, quantity: Number(l.quantity) })), projectNumber);
    }
    if (b.lines !== undefined && JSON.stringify(rfqLinesForLog(b.lines)) !== JSON.stringify(rfqLinesForLog(rfq.lines))) {
      next.lines = rfqLineRows(b.lines);
      before.lines = rfqLinesForLog(rfq.lines);
      after.lines = rfqLinesForLog(b.lines);
    }
    if (b.supplierIds !== undefined) {
      const had = rfq.suppliers.map((s) => s.supplierId);
      const ids = checkRfqSuppliers(b.supplierIds);
      if (ids.length !== had.length || ids.some((s) => !had.includes(s))) {
        next.suppliers = [...rfq.suppliers.filter((s) => ids.includes(s.supplierId)), ...ids.filter((s) => !had.includes(s)).map(rfqSupplierRow)];
        before.supplierIds = had;
        after.supplierIds = next.suppliers.map((s) => s.supplierId);
      }
    }
    if (Object.keys(after).length === 0) return rfqView(rfq);
    next.updatedAt = new Date().toISOString();
    next.history = [...rfq.history, { id: nextId('audit'), action: 'UPDATE', actorId: 'u-admin', before, after, createdAt: next.updatedAt }];
    state.rfqs = state.rfqs.map((r) => (r.id === rfq.id ? next : r));
    return rfqView(next);
  }
  throw err('NOT_FOUND', `No mock route for ${method} ${p}`);
}

// ── API surface ─────────────────────────────────────────────────────────────

export interface MockApi {
  get: <T>(path: string) => Promise<T>;
  post: <T>(path: string, body?: unknown, options?: unknown) => Promise<T>;
  patch: <T>(path: string, body?: unknown, options?: unknown) => Promise<T>;
  put: <T>(path: string, body?: unknown, options?: unknown) => Promise<T>;
  del: <T>(path: string, options?: unknown) => Promise<T>;
}

export function createMockApi(): MockApi {
  const delay = (ms = 120) => new Promise((res) => setTimeout(res, ms));

  async function handle<T>(handler: () => T | Promise<T>): Promise<T> {
    await delay();
    try {
      return await handler();
    } catch (e) {
      if (e && typeof e === 'object' && 'code' in e) throw e;
      throw err('INTERNAL_ERROR', String((e as Error)?.message ?? e));
    }
  }

  return {
    get: <T>(path: string) => handle<T>(() => route('GET', path) as T),
    post: <T>(path: string, body?: unknown, _options?: unknown) => handle<T>(() => route('POST', path, body) as T),
    patch: <T>(path: string, body?: unknown, _options?: unknown) => handle<T>(() => route('PATCH', path, body) as T),
    put: <T>(path: string, body?: unknown, _options?: unknown) => handle<T>(() => route('PUT', path, body) as T),
    del: <T>(path: string, _options?: unknown) => handle<T>(() => route('DELETE', path) as T),
  };
}

/**
 * Returns the payload for a mock HTTP method and API path (with query string),
 * applying writes to shared in-memory state. New purchase orders copy omitted
 * supplier details; explicit null or blank text keeps a detail cleared.
 *
 * @throws {ApiError} For rejected operations, missing records or unimplemented routes.
 * @throws {Error} Propagates unexpected handler and URL decoding errors.
 */
function route(method: string, path: string, body?: unknown): unknown {
  const p = path.split('?')[0] ?? '';
  const qs = parseQuery(path);

  // Auth
  if (method === 'GET' && p === '/auth/me') {
    return devUser();
  }
  if (method === 'POST' && p === '/auth/login') {
    const b = body as { email?: string; password?: string } | undefined;
    if (!b?.email || !b?.password) throw err('VALIDATION_ERROR', 'Email and password required');
    // Any non-empty password is accepted in dev mode. The
    // `authService` runs before this is hit, so this path is only
    // exercised when the real login call is invoked from outside the
    // service (rare). It still returns the dev user for consistency.
    return { token: 'mock-token', user: devUser() };
  }
  // ADR-036: any current password is accepted here; only the new one's length is checked.
  if (method === 'POST' && p === '/auth/password') {
    const b = body as { currentPassword?: string; newPassword?: string } | undefined;
    if (!b?.currentPassword) throw err('VALIDATION_ERROR', 'Enter your current password.');
    if ((b.newPassword ?? '').length < 8) throw err('VALIDATION_ERROR', 'Use at least 8 characters.');
    return { token: 'mock-token', user: devUser() };
  }

  // Materials
  /** As MaterialService: only a tool has a serial number, and no two items share one. */
  const checkSerial = (serialNumber: string, category: string | undefined, exceptId?: string) => {
    if (category !== 'TOOLS') throw err('VALIDATION_ERROR', 'Only tools have a serial number');
    const holder = state.materials.find((m) => m.id !== exceptId && m.serialNumber?.toLowerCase() === serialNumber.toLowerCase());
    if (holder) throw err('CONFLICT', `Serial number "${serialNumber}" is already on ${holder.sku}`);
  };
  // As the server (material-section.ts): Project Material is the Projects
  // section and belongs to one open project, with no Required Stock.
  const sectionOf = (category: string) => (category === 'PROJECT_MATERIAL' ? 'PROJECTS' : 'STORES');
  const withSection = (m: MockMaterial) => ({ ...m, section: sectionOf(m.category), projectNumber: m.projectNumber ?? null, project: projectRef(m.projectNumber) });
  const checkOpenProject = (projectNumber: string) => {
    const project = state.projects.find((x) => x.projectNumber === projectNumber);
    if (!project) throw err('VALIDATION_ERROR', `Project ${projectNumber} does not exist`);
    if (project.active === false || project.status === 'COMPLETED' || project.status === 'CANCELLED') {
      throw err('VALIDATION_ERROR', `Project ${projectNumber} is closed, so no new material can be added to it`);
    }
  };
  if (method === 'GET' && p === '/units-of-measure') return MOCK_UNITS;
  if (method === 'GET' && p === '/materials/summary') return computeCatalogueSummary();
  if (method === 'GET' && p === '/materials') {
    let list = [...state.materials].sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || a.name.localeCompare(b.name));
    const q = qs.q?.toLowerCase();
    const cat = qs.category;
    const active = qs.active;
    if (q) list = list.filter((m) => m.name.toLowerCase().includes(q) || m.sku.toLowerCase().includes(q) || (m.serialNumber ?? '').toLowerCase().includes(q));
    if (cat) list = list.filter((m) => m.category === cat);
    if (active !== undefined) list = list.filter((m) => m.active === (active === 'true'));
    if (qs.section) list = list.filter((m) => sectionOf(m.category) === qs.section);
    if (qs.projectNumber) list = list.filter((m) => m.projectNumber === qs.projectNumber);
    return list.map(withSection);
  }
  // As the server: Projects items with no project still in stock, and moving them to Stores.
  if (p === '/materials/no-project/leftovers' && method === 'GET') return { project: null, items: mockLeftoverItems(null) };
  if (p === '/materials/no-project/leftovers/move' && method === 'POST') {
    return mockMoveLeftovers(null, (body as { items?: Array<{ materialId: string; category: string }> })?.items ?? []);
  }
  const deactivationCheck = method === 'GET' ? /^\/materials\/([^/]+)\/deactivation-check$/.exec(p) : null;
  if (deactivationCheck) return { blockers: deactivationBlockers(deactivationCheck[1]!) };
  if (method === 'GET' && p.startsWith('/materials/')) {
    const id = p.slice('/materials/'.length);
    const m = findMaterial(id);
    if (!m) throw err('NOT_FOUND', 'Material not found');
    return withSection(m);
  }
  if (method === 'POST' && p === '/materials') {
    const b = body as Partial<MockMaterial>;
    if (!b.sku || !b.name || !b.category || !b.unitOfMeasure) {
      throw err('VALIDATION_ERROR', 'Missing required fields');
    }
    if (state.materials.some((m) => m.sku === b.sku)) {
      throw err('CONFLICT', `SKU "${b.sku}" already exists`);
    }
    const serialNumber = b.serialNumber?.trim() || null;
    if (serialNumber) checkSerial(serialNumber, b.category);
    checkTrackUse(b.trackUse, b.category);
    const projectNumber = b.projectNumber?.trim() || null;
    if (sectionOf(b.category) === 'STORES' && projectNumber) throw err('VALIDATION_ERROR', 'A Stores material has no project. Choose the Project Material category for material bought for one job.');
    // As the server: a Projects item needs no project of its own; the order says which (Project on the Order Roadmap, Phase 2).
    if (sectionOf(b.category) === 'PROJECTS') {
      if (Number(b.requiredStock ?? 0) > 0) throw err('VALIDATION_ERROR', 'A Projects material has no Required Stock: it is bought for its job, not re-ordered');
      if (projectNumber) checkOpenProject(projectNumber);
    }
    const created: MockMaterial = {
      id: nextId('mat'),
      sku: b.sku,
      name: b.name,
      description: b.description,
      category: b.category,
      unitOfMeasure: mockUnitCode(b.unitOfMeasure),
      requiredStock: String(b.requiredStock ?? 0),
      unitCost: b.unitCost !== undefined ? String(b.unitCost) : undefined,
      active: true,
      serialNumber,
      projectNumber,
      trackUse: b.trackUse ?? false,
    };
    state.materials.push(created);
    return withSection(created);
  }
  const materialStatus = method === 'PATCH' ? /^\/materials\/([^/]+)\/status$/.exec(p) : null;
  if (materialStatus) return withSection(setMaterialStatus(materialStatus[1]!, body as { active: boolean; reasonCode: string; note?: string }));
  if (method === 'PATCH' && p.startsWith('/materials/')) {
    const id = p.slice('/materials/'.length);
    const m = findMaterial(id);
    if (!m) throw err('NOT_FOUND', 'Material not found');
    if ((body as { active?: unknown }).active !== undefined) throw err('VALIDATION_ERROR', 'An item is deactivated or reactivated on its status route, with a reason');
    // As the server: null clears the description or the unit cost.
    const b = body as Omit<Partial<MockMaterial>, 'description' | 'unitCost'> & { description?: string | null; unitCost?: number | string | null };
    const projects = sectionOf(m.category) === 'PROJECTS';
    if (projects && Number(b.requiredStock ?? 0) > 0) throw err('VALIDATION_ERROR', 'A Projects material has no Required Stock: it is bought for its job, not re-ordered');
    const nextProject = b.projectNumber === undefined ? undefined : b.projectNumber?.trim() || null;
    if (nextProject !== undefined && nextProject !== (m.projectNumber ?? null)) {
      if (!projects) throw err('VALIDATION_ERROR', 'A Stores material has no project');
      if (!nextProject) throw err('VALIDATION_ERROR', 'A Projects material needs the project it is for');
      checkOpenProject(nextProject);
      if (m.projectNumber && state.transactions.some((t) => t.materialId === m.id)) {
        throw err('CONFLICT', `This material has stock movements on project ${m.projectNumber}, so it stays with that project. Create a new item for project ${nextProject}.`);
      }
      m.projectNumber = nextProject;
    }
    if (b.name !== undefined) m.name = b.name;
    if (b.description !== undefined) m.description = b.description ?? undefined;
    if (b.unitOfMeasure !== undefined && b.unitOfMeasure !== m.unitOfMeasure) m.unitOfMeasure = mockUnitCode(b.unitOfMeasure);
    if (b.requiredStock !== undefined) m.requiredStock = String(b.requiredStock);
    if (b.unitCost !== undefined) m.unitCost = b.unitCost === null ? undefined : String(b.unitCost);
    if (b.trackUse !== undefined) {
      checkTrackUse(b.trackUse, m.category);
      m.trackUse = b.trackUse;
    }
    if (b.serialNumber !== undefined) {
      const serialNumber = b.serialNumber?.trim() || null;
      if (serialNumber) checkSerial(serialNumber, m.category, m.id);
      m.serialNumber = serialNumber;
    }
    return withSection(m);
  }

  // Locations
  if (method === 'GET' && p === '/locations') {
    const q = qs.q?.toLowerCase();
    let list = [...state.locations];
    if (qs.type) list = list.filter((l) => l.type === qs.type);
    if (qs.parentId) list = list.filter((l) => l.parentId === qs.parentId);
    if (qs.active === 'true') list = list.filter((l) => l.active);
    else if (qs.active === 'false') list = list.filter((l) => !l.active);
    if (q) list = list.filter((l) =>
      `${l.name} ${l.code ?? ''} ${l.address ?? ''} ${l.description ?? ''}`.toLowerCase().includes(q),
    );
    const balances = computeBalances();
    return list
      .sort((a, b) => (b.active ? 1 : 0) - (a.active ? 1 : 0) || a.name.localeCompare(b.name))
      .map((l) => {
        // As the server: a room with locations inside it counts their items with its own (F19-4).
        const inside = state.locations.filter((x) => x.parentId === l.id).map((x) => x.id);
        const within = inside.length > 0
          ? { withinCount: new Set(balances.filter((b) => [l.id, ...inside].includes(b.locationId) && Number(b.quantity) > 0).map((b) => b.materialId)).size }
          : {};
        return { ...l, parent: mockLocationParent(l), ...mockStockedItems(balances, l.id), ...within };
      });
  }
  // System audit A1, as the server's blockersOf: locations inside it, stock on it,
  // adjustments waiting there and project deliveries booked to it (tools out are
  // kept on the server's list only).
  if (method === 'GET' && /^\/locations\/[^/]+\/deactivation-check$/.test(p)) {
    const id = p.split('/')[2]!;
    if (!findLocation(id)) throw err('NOT_FOUND', 'Location not found');
    const blockers: Array<{ kind: string; text: string; sku?: string; materialId?: string; storesStock?: boolean }> = [];
    const inside = state.locations.filter((l) => l.parentId === id && l.active).length;
    if (inside > 0) blockers.push({ kind: 'LOCATIONS', text: `${inside} active location${inside === 1 ? '' : 's'} inside it` });
    for (const b of computeBalances().filter((x) => x.locationId === id && Number(x.quantity) !== 0)) {
      const m = findMaterial(b.materialId);
      const sku = m?.sku ?? b.materialId;
      blockers.push({
        kind: 'STOCK',
        text: `${b.quantity} ${m?.unitOfMeasure ?? 'each'} of ${m?.name ? `${m.name} (${sku})` : sku}${b.heldForProject ? `, held for project ${b.heldForProject}` : ''}`,
        sku, materialId: b.materialId, storesStock: !b.heldForProject && m?.category !== 'PROJECT_MATERIAL',
      });
    }
    const waiting = state.adjustmentRequests.filter((r) => r.locationId === id && OPEN_MOCK_REQUEST(r)).length;
    if (waiting > 0) blockers.push({ kind: 'APPROVAL', text: `${waiting} adjustment${waiting === 1 ? '' : 's'} here waiting for approval` });
    if (MOCK_SETTINGS['inventory.projectReceivingLocationId']?.value === id) blockers.push({ kind: 'SETTING', text: 'Project deliveries are booked here (Settings → Inventory)' });
    return { blockers, advice: mockLocationAdvice(blockers.map((b) => b.kind)) };
  }
  if (method === 'GET' && p.startsWith('/locations/')) {
    const id = p.slice('/locations/'.length);
    const l = findLocation(id);
    if (!l) throw err('NOT_FOUND', 'Location not found');
    const counts = mockLocationDependencyCounts(id);
    return { ...l, parent: mockLocationParent(l), ...mockStockedItems(computeBalances(), id), dependencyCounts: counts };
  }
  if (method === 'POST' && p === '/locations') {
    const b = body as Partial<MockLocation> & { name?: string; type?: MockLocation['type']; code?: string };
    if (!b.name?.trim() || !b.type) throw err('VALIDATION_ERROR', 'Name and type are required');
    // As the server: a name or code in any capitals is taken (F19-1).
    if (state.locations.some((l) => l.name.toLowerCase() === b.name!.trim().toLowerCase())) {
      throw err('CONFLICT', `Location name "${b.name.trim()}" already exists.`);
    }
    if (b.code?.trim() && state.locations.some((l) => (l.code ?? '').toLowerCase() === b.code!.trim().toLowerCase())) {
      throw err('CONFLICT', `Location code "${b.code}" is already in use.`);
    }
    if (b.parentId) mockAssertParent(b.parentId);
    const now = new Date().toISOString();
    const created: MockLocation = {
      id: nextId('loc'),
      name: b.name.trim(),
      code: b.code?.trim() || undefined,
      type: b.type,
      active: b.active ?? true,
      parentId: b.parentId || undefined,
      address: b.address,
      description: b.description,
      contactPerson: b.contactPerson,
      contactPhone: b.contactPhone,
      contactEmail: b.contactEmail,
      notes: b.notes,
      createdAt: now,
      updatedAt: now,
    };
    state.locations.push(created);
    return { ...created, inventoryCount: 0 };
  }
  if (method === 'PATCH' && /^\/locations\/[^/]+\/status$/.test(p)) {
    const id = p.slice('/locations/'.length, -'/status'.length);
    const l = findLocation(id);
    if (!l) throw err('NOT_FOUND', 'Location not found');
    const b = body as { active?: boolean };
    if (typeof b?.active !== 'boolean') throw err('VALIDATION_ERROR', 'active is required');
    if (!b.active && l.active) {
      mockAssertNoActiveChildren(l);
      if (computeBalances().some((x) => x.locationId === id && Number(x.quantity) !== 0)) throw err('CONFLICT', `${l.name} is not clear yet: stock is still on it.`);
    }
    if (b.active && !l.active) mockAssertRoomActive(l.name, l.parentId);
    l.active = b.active;
    l.updatedAt = new Date().toISOString();
    return l;
  }
  if (method === 'PATCH' && p.startsWith('/locations/')) {
    const id = p.slice('/locations/'.length);
    const l = findLocation(id);
    if (!l) throw err('NOT_FOUND', 'Location not found');
    const b = body as Partial<Omit<MockLocation, 'parentId'>> & { parentId?: string | null };
    // Changes go on a copy, saved only once every check has passed, so a
    // refused edit changes nothing (as the server, which checks then writes).
    const next: MockLocation = { ...l };
    if (b.name !== undefined) {
      if (!b.name.trim()) throw err('VALIDATION_ERROR', 'Name is required');
      if (state.locations.some((x) => x.id !== id && x.name.toLowerCase() === b.name!.trim().toLowerCase())) {
        throw err('CONFLICT', `Location name "${b.name.trim()}" already exists.`);
      }
      next.name = b.name.trim();
    }
    if (b.code !== undefined) {
      // As the server: blanks clear the code, like null (F19-5).
      const code = b.code?.trim() ?? '';
      if (code) {
        if (state.locations.some((x) => x.id !== id && (x.code ?? '').toLowerCase() === code.toLowerCase())) {
          throw err('CONFLICT', `Location code "${code}" is already in use.`);
        }
        next.code = code;
      } else {
        next.code = undefined;
      }
    }
    if (b.type !== undefined) {
      if (b.type === 'RACK' && l.type !== 'RACK' && state.locations.some((x) => x.parentId === id)) {
        throw err('VALIDATION_ERROR', 'This location has locations inside it, so it cannot be a rack. Move them out first.');
      }
      next.type = b.type;
    }
    if (b.parentId !== undefined && (b.parentId || undefined) !== l.parentId) {
      if (b.parentId) mockAssertParent(b.parentId, id);
      next.parentId = b.parentId || undefined;
    }
    if (b.active !== undefined) {
      if (!b.active && l.active) mockAssertNoActiveChildren(l);
      // A new room was checked active above; an unchanged one is checked here.
      if (b.active && !l.active && next.parentId === l.parentId) mockAssertRoomActive(next.name, next.parentId);
      next.active = b.active;
    }
    if (b.address !== undefined) next.address = b.address;
    if (b.description !== undefined) next.description = b.description;
    if (b.contactPerson !== undefined) next.contactPerson = b.contactPerson;
    if (b.contactPhone !== undefined) next.contactPhone = b.contactPhone;
    if (b.contactEmail !== undefined) next.contactEmail = b.contactEmail;
    if (b.notes !== undefined) next.notes = b.notes;
    next.updatedAt = new Date().toISOString();
    Object.assign(l, next);
    return l;
  }
  if (method === 'DELETE' && p.startsWith('/locations/')) {
    const id = p.slice('/locations/'.length);
    const l = findLocation(id);
    if (!l) throw err('NOT_FOUND', 'Location not found');
    // As the server: the place project deliveries are booked to stays (F19-2).
    if (MOCK_SETTINGS['inventory.projectReceivingLocationId']?.value === id) {
      throw err('CONFLICT', `Project deliveries are booked to ${l.name}. Choose another place for them on Settings → Inventory before deleting it.`);
    }
    const counts = mockLocationDependencyCounts(id);
    if (counts.locations > 0) {
      throw err('CONFLICT', `${l.name} has ${counts.locations} location${counts.locations === 1 ? '' : 's'} inside it. Move them out of it before deleting it.`, { dependencies: counts });
    }
    // As the server: every record that keeps it, said in words (F19-3).
    const uses = mockDependencyText(counts);
    if (uses) {
      throw err('CONFLICT', `This location cannot be deleted because other records use it (${uses}). Deactivate the location instead.`, { dependencies: counts });
    }
    state.locations = state.locations.filter((x) => x.id !== id);
    return { ok: true };
  }

  // Suppliers
  if (method === 'GET' && p === '/suppliers') {
    let list = [...state.suppliers].sort((a, b) => a.name.localeCompare(b.name));
    const q = qs.q?.toLowerCase();
    if (q) list = list.filter((s) => `${s.name} ${s.contactName ?? ''} ${s.vendorCode ?? ''} ${s.services ?? ''}`.toLowerCase().includes(q));
    return list;
  }
  if (method === 'POST' && p === '/suppliers') {
    const b = body as Partial<MockSupplier>;
    if (!b.name?.trim()) throw err('VALIDATION_ERROR', 'Name required');
    const fields = supplierFields(b);
    assertSupplierFree(b.name, fields.vendorCode);
    const created: MockSupplier = { id: nextId('sup'), name: b.name.trim(), currency: 'ZAR', ...fields, active: true };
    state.suppliers.push(created);
    return created;
  }
  if (method === 'GET' && /^\/suppliers\/[^/]+$/.test(p)) {
    const s = findSupplier(decodeURIComponent(p.slice('/suppliers/'.length)));
    if (!s) throw err('NOT_FOUND', 'Supplier not found');
    // As the server, for whoever may edit suppliers (the mock signs in as Admin): open orders of each kind (F21-1).
    const open = state.purchaseOrders.filter((po) => po.supplierId === s.id && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status));
    return { ...s, openOrders: { stores: open.filter((po) => !po.projectNumber).length, projects: open.filter((po) => !!po.projectNumber).length } };
  }
  if (method === 'PATCH' && /^\/suppliers\/[^/]+$/.test(p)) {
    const s = findSupplier(decodeURIComponent(p.slice('/suppliers/'.length)));
    if (!s) throw err('NOT_FOUND', 'Supplier not found');
    const b = body as Partial<MockSupplier>;
    if (b.name !== undefined && !b.name.trim()) throw err('VALIDATION_ERROR', 'Name is required');
    const fields = supplierFields(b);
    assertSupplierFree(b.name, fields.vendorCode, s.id);
    // A new object, so the seed rows stay as they were for the next reset.
    const updated: MockSupplier = { ...s, ...fields, ...(b.name !== undefined ? { name: b.name.trim() } : {}), ...(b.active !== undefined ? { active: b.active } : {}) };
    state.suppliers = state.suppliers.map((x) => (x.id === s.id ? updated : x));
    return updated;
  }

  // Requests for quotation, before the purchase order routes, whose /submit
  // and /cancel suffix matches would otherwise catch their paths.
  if (p === '/rfqs' || p.startsWith('/rfqs/')) return routeRfq(method, p, qs, body);
  if (p === '/sales-rfqs' || p.startsWith('/sales-rfqs/')) return routeSalesRfq(method, p, qs, body);
  if (p === '/labour-rates' || p.startsWith('/labour-rates/')) return routeLabourRates(method, p, qs, body);

  // Purchase Orders
  // As the server: orders waiting for delivery, in a receiving view with no
  // prices. The mock signs in as Admin, who receives both kinds.
  if (method === 'GET' && p === '/purchase-orders/receivable') {
    return state.purchaseOrders
      .filter((po) => po.status === 'APPROVED' || po.status === 'PARTIALLY_RECEIVED')
      .sort((a, b) => a.number.localeCompare(b.number))
      .map((po) => ({
        id: po.id, number: po.number, status: po.status, supplierId: po.supplierId, projectNumber: po.projectNumber ?? null,
        expectedDeliveryDate: po.expectedDeliveryDate ?? null,
        supplier: { name: findSupplier(po.supplierId)?.name ?? '' },
        project: po.projectNumber ? { name: state.projects.find((x) => x.projectNumber === po.projectNumber)?.name ?? null } : null,
        lines: po.lines.map((l) => {
          const m = findMaterial(l.materialId);
          return { id: l.id, materialId: l.materialId, orderedQty: l.orderedQty, receivedQty: l.receivedQty, material: { sku: m?.sku ?? '', name: m?.name ?? '', unitOfMeasure: m?.unitOfMeasure ?? '' } };
        }),
      }));
  }
  // As the server (ordered-for.ts): each item on a project order raised and not
  // cancelled, with its projects once each, in project number order.
  if (method === 'GET' && p === '/purchase-orders/projects-by-material') {
    const byItem = new Map<string, Set<string>>();
    for (const po of state.purchaseOrders) {
      if (!po.projectNumber || po.status === 'DRAFT' || po.status === 'CANCELLED') continue;
      for (const l of po.lines) byItem.set(l.materialId, (byItem.get(l.materialId) ?? new Set<string>()).add(po.projectNumber));
    }
    return [...byItem].map(([materialId, numbers]) => ({
      materialId,
      projects: [...numbers].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .map((projectNumber) => ({ projectNumber, name: state.projects.find((x) => x.projectNumber === projectNumber)?.name ?? null })),
    }));
  }
  if (method === 'GET' && p === '/purchase-orders') {
    // As the server: ?awaitingMyApproval=true is the pending orders the signed-in
    // user may approve now, oldest first.
    const awaiting = qs.awaitingMyApproval === 'true';
    // As the server: only stores or projects.
    if (qs.kind && qs.kind !== 'stores' && qs.kind !== 'projects') throw err('VALIDATION_ERROR', 'Invalid purchase order filter');
    // As the server: a supplier ID given empty, blank or over 100 characters is refused, never read as no filter.
    const supplierId = qs.supplierId?.trim();
    if (qs.supplierId !== undefined && (!supplierId || supplierId.length > 100)) throw err('VALIDATION_ERROR', 'Invalid purchase order filter');
    const list = [...state.purchaseOrders]
      .filter((po) => !qs.projectNumber || po.projectNumber === qs.projectNumber)
      // As the server: ?supplierId= is one supplier's orders (F21-5).
      .filter((po) => !supplierId || po.supplierId === supplierId)
      // As the server: ?kind=stores is the orders without a project, ?kind=projects those with one.
      .filter((po) => !qs.kind || (qs.kind === 'stores') === !po.projectNumber)
      .filter((po) => !qs.status || po.status === qs.status)
      .filter((po) => !awaiting || mockApproval(po).canApprove)
      .sort((a, b) => (awaiting ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt)));
    return list.map((po) => withPoTotals({
      ...po,
      project: projectRef(po.projectNumber),
      supplier: findSupplier(po.supplierId),
      lines: po.lines.map((l) => ({ ...l, material: findMaterial(l.materialId) })),
    }));
  }
  if (method === 'GET' && /^\/purchase-orders\/[^/]+\/approval$/.test(p)) {
    const po = state.purchaseOrders.find((x) => x.id === p.slice('/purchase-orders/'.length, -'/approval'.length));
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    return mockApproval(po);
  }
  if (method === 'GET' && /^\/purchase-orders\/[^/]+\/history$/.test(p)) {
    const id = p.slice('/purchase-orders/'.length, -'/history'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    // As the server: newest first (entries are kept in the order they
    // happened), each with the name of who did it, and none for an id that is
    // no user.
    return [...(po.history ?? [])].reverse().map((e) => ({ ...e, actorName: (e.actorId && MOCK_ACTOR_NAMES[e.actorId]) || null }));
  }
  if (method === 'GET' && p.startsWith('/purchase-orders/')) {
    const id = p.slice('/purchase-orders/'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    // As the server: the request for quotation it was awarded from, if any.
    const fromRfq = state.rfqs.find((r) => r.purchaseOrderId === po.id);
    return withPoTotals({
      ...po,
      rfq: fromRfq ? { id: fromRfq.id, number: fromRfq.number } : null,
      project: projectRef(po.projectNumber),
      canCancel: mockCanCancel(po),
      supplier: findSupplier(po.supplierId),
      lines: po.lines.map((l) => ({ ...l, material: findMaterial(l.materialId) })),
    });
  }
  if (method === 'POST' && p === '/purchase-orders') {
    const b = body as PoDetailsBody & { supplierId?: string; lines?: Array<{ materialId: string; orderedQty: number; unitPrice?: number; discountPercent?: number; deliveryDate?: string }>; notes?: string; expectedDeliveryDate?: string; vatRate?: number };
    // As the server: a discount is 0–100%.
    if ((b.lines ?? []).some((l) => l.discountPercent !== undefined && !(l.discountPercent >= 0 && l.discountPercent <= 100))) throw err('VALIDATION_ERROR', 'Invalid purchase order payload');
    if (!b.supplierId || !b.lines || b.lines.length === 0) throw err('VALIDATION_ERROR', 'Supplier and at least one line required');
    const supplier = findSupplier(b.supplierId);
    if (!supplier) throw err('NOT_FOUND', 'Supplier not found');
    if (!supplier.active) throw err('VALIDATION_ERROR', `${supplier.name} is inactive. Reactivate the supplier to order from them.`);
    checkPoDetails(b);
    if (b.projectNumber) assertProjectOpen(b.projectNumber);
    refuseStoresOnProjectOrder(b.projectNumber?.trim() || null, b.lines.map((l) => l.materialId));
    refuseProjectMaterialOnStoresOrder(b.projectNumber?.trim() || null, b.lines.map((l) => l.materialId));
    // Filled as the server fills them: terms from the supplier, delivery from Settings, the buyer as contact.
    const details = poDetails(b);
    if (b.paymentTerms === undefined) details.paymentTerms = supplier.paymentTerms ?? null;
    // As the server: the supplier block starts from the supplier.
    if (b.supplierContactName === undefined) details.supplierContactName = supplier.contactName ?? null;
    if (b.supplierContactPhone === undefined) details.supplierContactPhone = supplier.contactPhone ?? null;
    if (b.supplierContactEmail === undefined) details.supplierContactEmail = supplier.contactEmail ?? null;
    if (b.supplierAddress === undefined) details.supplierAddress = supplier.address ?? null;
    details.deliveryMethod = b.deliveryMethod ?? 'DELIVERY';
    if (details.deliveryMethod === 'DELIVERY') {
      for (const k of ['deliveryTo', 'deliveryAddress', 'deliveryCountry', 'deliveryContactName', 'deliveryContactPhone'] as const) {
        if (b[k] === undefined) details[k] = (MOCK_SETTINGS[`purchaseOrders.${k}`]?.value as string) || null;
      }
    }
    if (b.afrinovContact === undefined) details.afrinovContact = 'Admin User';
    const po: MockPurchaseOrder = {
      ...details,
      id: nextId('po'),
      number: nextPoNumber(),
      revision: 0,
      supplierId: b.supplierId,
      status: 'DRAFT',
      notes: b.notes,
      // As the server: one date for the order, the latest sent (ADR-099).
      expectedDeliveryDate: latestDate([b.expectedDeliveryDate, ...b.lines.map((l) => l.deliveryDate)]),
      createdAt: new Date().toISOString(),
      createdById: 'user-1',
      currency: supplier.currency ?? 'ZAR',
      vatRate: String(b.vatRate ?? ((supplier.currency ?? 'ZAR') === 'ZAR' ? Number(MOCK_SETTINGS['purchaseOrders.vatRate']?.value ?? 15) : 0)),
      history: [],
      lines: b.lines.map((l) => ({
        id: nextId('pol'), materialId: l.materialId, orderedQty: String(l.orderedQty), receivedQty: '0',
        unitPrice: l.unitPrice === undefined ? null : String(l.unitPrice),
        discountPercent: String(l.discountPercent ?? 0),
        deliveryDate: null,
      })),
    };
    po.history!.push({ id: nextId('audit'), action: 'CREATE', actorId: 'u-admin', before: null, after: { number: po.number, status: po.status }, createdAt: po.createdAt });
    state.purchaseOrders.push(po);
    return { ...po, supplier: findSupplier(po.supplierId), lines: po.lines.map((l) => ({ ...l, material: findMaterial(l.materialId) })) };
  }
  if (method === 'POST' && p.endsWith('/submit')) {
    const id = p.slice('/purchase-orders/'.length, -'/submit'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    if (po.status !== 'DRAFT') throw err('INVALID_STATE', `Cannot submit from ${po.status}`);
    // As the server: a draft waits while its supplier is inactive (F21-6).
    const poSupplier = findSupplier(po.supplierId);
    if (poSupplier && !poSupplier.active) throw err('VALIDATION_ERROR', `${poSupplier.name} is inactive. Reactivate the supplier to order from them.`);
    refuseProjectMaterialOnStoresOrder(po.projectNumber, po.lines.map((l) => l.materialId));
    if (po.projectNumber) assertProjectOpen(po.projectNumber);
    const before = { status: po.status };
    po.history = po.history ?? [];
    // As the server: an order in another currency locks the rate here, and needs one.
    if ((po.currency ?? 'ZAR') !== 'ZAR') {
      const rate = Number(MOCK_SETTINGS[`purchaseOrders.exchangeRate${po.currency}`]?.value ?? 0);
      if (!rate) throw err('VALIDATION_ERROR', `This order is in ${po.currency}, and there is no exchange rate for ${po.currency} yet. An admin can add one under Settings → Purchase orders.`);
      po.exchangeRate = String(rate);
    }
    // As the server: submitted again, it no longer shows what it was sent back for.
    po.returnedAt = po.returnedBy = po.returnReason = null;
    // As the server: with approval not required, submission approves it, and
    // it keeps the small print it was approved with.
    if (MOCK_SETTINGS['purchaseOrders.requireApprovalBeforeProcessing']?.value === false) {
      po.status = 'APPROVED';
      po.approvedAt = new Date().toISOString();
      po.approvedBy = { id: 'u-admin', name: 'You (admin)', email: 'admin@afrinov.local', roles: ['ADMIN'] };
      po.printedTerms = mockPrintedTerms();
      po.history.push({ id: nextId('audit'), action: 'PO_SUBMIT_AUTO_APPROVE', actorId: 'u-admin', before, after: { status: po.status, autoApprove: true }, createdAt: new Date().toISOString() });
      return po;
    }
    po.status = 'PENDING_APPROVAL';
    po.history.push({ id: nextId('audit'), action: 'PO_SUBMIT', actorId: 'u-admin', before, after: { status: po.status }, createdAt: new Date().toISOString() });
    return po;
  }
  if (method === 'POST' && p.startsWith('/purchase-orders/') && p.endsWith('/approve')) {
    const id = p.slice('/purchase-orders/'.length, -'/approve'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    if (po.status !== 'PENDING_APPROVAL') throw err('INVALID_STATE', `Cannot approve from ${po.status}`);
    // As the server: whoever raised it never approves it, before any other check.
    if (po.createdById === 'user-1') throw err('FORBIDDEN', MOCK_OWN_ORDER);
    const check = mockApproval(po);
    if (check.unpricedLines > 0) throw err('VALIDATION_ERROR', check.reason!);
    if (check.noRate) throw err('VALIDATION_ERROR', check.reason!);
    if (!check.canApprove) throw err('FORBIDDEN', check.reason ?? 'You cannot approve this order.');
    const before = { status: po.status };
    po.history = po.history ?? [];
    // The next signature; the last one approves it.
    if (check.nextStep) {
      po.signatures = [...(po.signatures ?? []), { step: check.nextStep, signedAt: new Date().toISOString(), standIn: false, signedBy: { id: 'u-admin', name: 'You (admin)' } }];
    }
    if (check.nextStep && check.nextStep !== check.lastStep) {
      po.history.push({ id: nextId('audit'), action: 'PO_SIGN', actorId: 'u-admin', before, after: { status: po.status, step: check.nextStep, standIn: false }, createdAt: new Date().toISOString() });
      return po;
    }
    po.status = 'APPROVED';
    po.approvedAt = new Date().toISOString();
    po.approvedBy = { id: 'u-admin', name: 'You (admin)', email: 'admin@afrinov.local', roles: ['ADMIN'] };
    // As the server: the order keeps the small print it was approved with.
    po.printedTerms = mockPrintedTerms();
    po.changedByIds = [];
    po.history.push({ id: nextId('audit'), action: 'PO_APPROVE', actorId: 'u-admin', before, after: { status: po.status }, createdAt: new Date().toISOString() });
    return po;
  }
  // As the server (ADR-095): a signer sends it back to a draft, saying what to change.
  if (method === 'POST' && /^\/purchase-orders\/[^/]+\/send-back$/.test(p)) {
    const id = p.slice('/purchase-orders/'.length, -'/send-back'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    if (po.status !== 'PENDING_APPROVAL') throw err('INVALID_STATE', `Cannot send back a PO in status ${po.status}`);
    if (po.createdById === 'user-1') throw err('FORBIDDEN', 'You raised this order, so change or cancel it instead of sending it back.');
    if (!mockApproval(po).canSendBack) throw err('FORBIDDEN', MOCK_CHANGED_ORDER);
    const typed = (body as { reason?: unknown } | null | undefined)?.reason;
    const reason = typeof typed === 'string' ? typed.trim() : '';
    if (!reason || reason.length > 1000) throw err('VALIDATION_ERROR', 'Say what should change');
    const before = { status: po.status };
    const signaturesCleared = (po.signatures ?? []).length > 0;
    Object.assign(po, {
      status: 'DRAFT', signatures: [], exchangeRate: null, returnedAt: new Date().toISOString(), returnReason: reason,
      returnedBy: { id: 'u-admin', name: 'You (admin)', email: 'admin@afrinov.local', roles: ['ADMIN'] },
    });
    po.history = [...(po.history ?? []), { id: nextId('audit'), action: 'PO_SEND_BACK', actorId: 'u-admin', before, after: { status: 'DRAFT', reason, ...(signaturesCleared ? { signaturesCleared } : {}) }, createdAt: new Date().toISOString() }];
    return po;
  }
  // As the server (Project Material Through the Store Roadmap, Phase 2): retired,
  // as project orders are received on Receive stock.
  if (method === 'POST' && /^\/purchase-orders\/[^/]+\/confirm-delivery$/.test(p)) {
    const id = p.slice('/purchase-orders/'.length, -'/confirm-delivery'.length);
    if (!state.purchaseOrders.some((x) => x.id === id)) throw err('NOT_FOUND', 'Purchase order not found');
    throw err('VALIDATION_ERROR', DELIVERY_IS_RECEIVED);
  }
  // As the server (system audit D3): retired, as every delivery is counted in on Receive stock.
  if (method === 'POST' && /^\/purchase-orders\/[^/]+\/receive$/.test(p)) {
    const id = p.slice('/purchase-orders/'.length, -'/receive'.length);
    if (!state.purchaseOrders.some((x) => x.id === id)) throw err('NOT_FOUND', 'Purchase order not found');
    throw err('VALIDATION_ERROR', RECEIVE_ON_RECEIVE_STOCK);
  }
  if (method === 'POST' && p.endsWith('/close')) {
    const id = p.slice('/purchase-orders/'.length, -'/close'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    if (po.status !== 'PARTIALLY_RECEIVED' && po.status !== 'RECEIVED') throw err('INVALID_STATE', `Cannot close from ${po.status}`);
    const reason = ((body as { reason?: string }) ?? {}).reason?.trim() || null;
    const short = po.lines.some((l) => Number(l.receivedQty) < Number(l.orderedQty));
    if (short && !reason) throw err('VALIDATION_ERROR', 'A reason is required to close an order that has not been fully received');
    const before = { status: po.status };
    po.status = 'CLOSED';
    po.closedAt = new Date().toISOString();
    po.closedBy = { id: 'u-admin', name: 'You (admin)', email: 'admin@afrinov.local', roles: ['ADMIN'] };
    po.closeReason = reason;
    po.history = po.history ?? [];
    po.history.push({ id: nextId('audit'), action: 'PO_CLOSE', actorId: 'u-admin', before, after: { status: po.status, reason }, createdAt: new Date().toISOString() });
    return po;
  }
  if (method === 'POST' && p.endsWith('/cancel')) {
    const id = p.slice('/purchase-orders/'.length, -'/cancel'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    const b = (body as { reason?: string }) ?? {};
    if (!b.reason || !b.reason.trim()) throw err('VALIDATION_ERROR', 'Cancellation reason is required');
    if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(po.status)) throw err('INVALID_STATE', `Cannot cancel from ${po.status}`);
    if (!mockCanCancel(po)) throw err('FORBIDDEN', 'Cancelling submitted purchase orders is switched off in Settings.');
    const before = { status: po.status };
    po.status = 'CANCELLED';
    po.cancelledAt = new Date().toISOString();
    po.cancelledBy = { id: 'u-admin', name: 'You (admin)', email: 'admin@afrinov.local', roles: ['ADMIN'] };
    po.cancellationReason = b.reason.trim();
    po.history = po.history ?? [];
    po.history.push({ id: nextId('audit'), action: 'PO_CANCEL', actorId: 'u-admin', before, after: { status: po.status, reason: po.cancellationReason }, createdAt: new Date().toISOString() });
    return po;
  }
  if (method === 'PATCH' && /^\/purchase-orders\/[^/]+$/.test(p)) {
    const id = p.slice('/purchase-orders/'.length);
    const po = state.purchaseOrders.find((x) => x.id === id);
    if (!po) throw err('NOT_FOUND', 'Purchase order not found');
    if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED'].includes(po.status)) throw err('INVALID_STATE', 'This purchase order is no longer editable.');
    checkPoDetails((body ?? {}) as PoDetailsBody);
    const b = (body as PoDetailsBody & {
      notes?: string | null; expectedDeliveryDate?: string | null; vatRate?: number;
      linePrices?: Array<{ lineId: string; unitPrice: number | null }>;
      lineDiscounts?: Array<{ lineId: string; discountPercent: number }>;
      lineDeliveryDates?: Array<{ lineId: string; deliveryDate: string | null }>;
    }) ?? {};
    for (const ld of b.lineDiscounts ?? []) {
      if (!po.lines.some((l) => l.id === ld.lineId)) throw err('VALIDATION_ERROR', `Line ${ld.lineId} is not on purchase order ${po.number}`);
      if (!(ld.discountPercent >= 0 && ld.discountPercent <= 100)) throw err('VALIDATION_ERROR', 'Invalid purchase order payload');
    }
    for (const lp of b.linePrices ?? []) {
      if (!po.lines.some((l) => l.id === lp.lineId)) throw err('VALIDATION_ERROR', `Line ${lp.lineId} is not on purchase order ${po.number}`);
    }
    // To tell whether anything changed: an approved order changed gets a new revision.
    const snapshot = (x: MockPurchaseOrder) => JSON.stringify({ ...x, history: undefined, notes: x.notes || undefined });
    const before = snapshot(po);
    // And whether its money did, by value: a price, discount or VAT rate sent unchanged is no change.
    const money = (x: MockPurchaseOrder) => JSON.stringify([Number(x.vatRate ?? 15), x.lines.map((l) => [l.unitPrice == null ? null : Number(l.unitPrice), Number(l.discountPercent ?? 0)])]);
    const moneyBefore = money(po);
    const terms = (x: MockPurchaseOrder) => JSON.stringify([
      x.paymentTerms, x.paymentMilestone, x.settlementDiscount, x.penaltiesApply, x.projectNumber,
      x.deliveryMethod, x.deliveryTo, x.deliveryAddress, x.deliveryCountry, x.shippingTerms,
    ].map((v) => v || null));
    const termsBefore = terms(po);
    const signedFor = mockApproval(po).randValue;
    const vatBefore = Number(po.vatRate ?? 15);
    const nextProject = b.projectNumber === undefined ? undefined : (b.projectNumber?.trim() || null);
    if (nextProject !== undefined && nextProject !== (po.projectNumber ?? null)) {
      // As the server: neither kind of order becomes the other.
      if (!nextProject !== !po.projectNumber) {
        throw err('VALIDATION_ERROR', po.projectNumber
          ? 'A project order stays on a project. Stores stock is ordered from Stores → Order stock.'
          : 'A Stores order has no project. Raise a purchase order for the project instead.');
      }
      if (nextProject) assertProjectOpen(nextProject);
    }
    // As the server: one date for the order (ADR-099). The latest sent is every line's; with none sent, the latest it has.
    for (const ld of b.lineDeliveryDates ?? []) {
      if (!po.lines.some((l) => l.id === ld.lineId)) throw err('VALIDATION_ERROR', `Line ${ld.lineId} is not on purchase order ${po.number}`);
    }
    const sentDate = latestDate([b.expectedDeliveryDate, ...(b.lineDeliveryDates ?? []).map((d) => d.deliveryDate)]);
    const orderDate = sentDate ?? (b.expectedDeliveryDate === null ? null : latestDate([po.expectedDeliveryDate, ...po.lines.map((l) => l.deliveryDate)]));
    // Every check is above this line, so a refused edit changes nothing.
    if (b.notes !== undefined) po.notes = b.notes ?? undefined;
    if (orderDate !== (po.expectedDeliveryDate ?? null)) po.expectedDeliveryDate = orderDate;
    for (const l of po.lines) if (l.deliveryDate) l.deliveryDate = null;
    if (b.vatRate !== undefined) po.vatRate = String(b.vatRate);
    for (const lp of b.linePrices ?? []) {
      const line = po.lines.find((l) => l.id === lp.lineId)!;
      line.unitPrice = lp.unitPrice === null ? null : String(lp.unitPrice);
    }
    for (const ld of b.lineDiscounts ?? []) po.lines.find((l) => l.id === ld.lineId)!.discountPercent = String(ld.discountPercent);
    Object.assign(po, poDetails(b));
    // As the server: a signature is for the money as it stood.
    const termsChanged = terms(po) !== termsBefore;
    const resign = money(po) !== moneyBefore || termsChanged;
    if (resign) po.changedByIds = ['user-1'];
    if (po.status === 'PENDING_APPROVAL' && resign) po.signatures = [];
    if (po.status === 'APPROVED' && snapshot(po) !== before) {
      po.revision = (po.revision ?? 0) + 1;
      // As the server: changed signed terms, a new VAT rate, or a new price or discount that raises its
      // value or leaves it needing a signature it doesn't have (or a line unpriced),
      // sends it back for approval, without the approved small print. An order with
      // no approver on record (as seeded) is left as it is.
      if (po.approvedBy && resign) {
        const check = mockApproval(po);
        const raised = signedFor !== null && check.randValue !== null && Number(check.randValue) > Number(signedFor);
        if (termsChanged || check.unpricedLines > 0 || check.noRate || check.nextStep || raised || Number(po.vatRate ?? 15) !== vatBefore) {
          Object.assign(po, { status: 'PENDING_APPROVAL', approvedAt: null, approvedBy: null, printedTerms: null, signatures: [] });
        }
      }
    }
    po.history = po.history ?? [];
    po.history.push({ id: nextId('audit'), action: 'UPDATE', actorId: 'u-admin', before: null, after: b as Record<string, unknown>, createdAt: new Date().toISOString() });
    return po;
  }

  // Goods Receipts
  // As the server: the order a receipt is against, by number, for a link to it.
  const orderRef = (id?: string) => {
    const po = id ? state.purchaseOrders.find((x) => x.id === id) : undefined;
    return po ? { id: po.id, number: po.number } : null;
  };
  if (method === 'GET' && p === '/goods-receipts') {
    return state.goodsReceipts
      .slice()
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
      .map((g) => ({
        ...g,
        supplier: findSupplier(g.supplierId),
        purchaseOrder: orderRef(g.purchaseOrderId),
        lines: g.lines.map((l) => ({ ...l, material: findMaterial(l.materialId), location: findLocation(l.locationId) })),
      }));
  }
  if (method === 'GET' && p.startsWith('/goods-receipts/')) {
    const id = p.slice('/goods-receipts/'.length);
    const g = state.goodsReceipts.find((x) => x.id === id);
    if (!g) throw err('NOT_FOUND', 'Goods receipt not found');
    return {
      ...g,
      supplier: findSupplier(g.supplierId),
      purchaseOrder: orderRef(g.purchaseOrderId),
      lines: g.lines.map((l) => ({ ...l, material: findMaterial(l.materialId), location: findLocation(l.locationId) })),
    };
  }
  if (method === 'POST' && p === '/goods-receipts') {
    const b = body as {
      supplierId: string;
      purchaseOrderId?: string;
      deliveryRef?: string;
      receivedAt?: string;
      lines: Array<{ materialId: string; locationId: string; quantity: number; purchaseOrderLineId?: string }>;
      post?: boolean;
    };
    if (!b.supplierId || !b.lines?.length) throw err('VALIDATION_ERROR', 'Supplier and at least one line required');
    // As the server (F06-4): the delivery note or invoice number, 1 to 120 characters.
    const deliveryRef = typeof b.deliveryRef === 'string' ? b.deliveryRef.trim() : '';
    if (!deliveryRef || deliveryRef.length > 120) throw err('VALIDATION_ERROR', 'Invalid goods receipt payload');
    if (PROCUREMENT_ENABLED && !b.purchaseOrderId) throw err('VALIDATION_ERROR', COUNTER_RECEIPTS_OFF);
    const receivedAt = mockReceivedAt(b.receivedAt);
    if (!state.suppliers.find((s) => s.id === b.supplierId)) throw err('NOT_FOUND', 'Supplier not found');
    if (b.purchaseOrderId) {
      const po = state.purchaseOrders.find((p) => p.id === b.purchaseOrderId);
      if (!po) throw err('NOT_FOUND', 'Purchase order not found');
      if (po.status !== 'APPROVED' && po.status !== 'PARTIALLY_RECEIVED') throw err('INVALID_STATE', `Cannot receive against a purchase order in status ${po.status}`);
      // As the server: every line names its order line, on this order, within what is outstanding.
      if (po.supplierId !== b.supplierId) throw err('VALIDATION_ERROR', `${po.number} is with another supplier. Choose the order's supplier, or another order.`);
      const receiving = new Map<string, number>();
      for (const l of b.lines) {
        if (!l.purchaseOrderLineId) throw err('VALIDATION_ERROR', `Every line of a receipt against ${po.number} must name the order line it is for.`);
        const pol = po.lines.find((x) => x.id === l.purchaseOrderLineId);
        if (!pol) throw err('VALIDATION_ERROR', `A line is not on ${po.number}.`);
        if (pol.materialId !== l.materialId) throw err('VALIDATION_ERROR', `That line of ${po.number} is for another item.`);
        receiving.set(pol.id, (receiving.get(pol.id) ?? 0) + Number(l.quantity));
      }
      for (const [id, qty] of receiving) {
        const pol = po.lines.find((x) => x.id === id)!;
        const outstanding = Number(pol.orderedQty) - Number(pol.receivedQty);
        if (qty <= outstanding) continue;
        // As the server (system audit A8): over what is owed only within the allowance, with a reason.
        const upTo = mockMostReceivable(Number(pol.orderedQty), pol.materialId) - Number(pol.receivedQty);
        if (qty > upTo + 0.00005) throw err('VALIDATION_ERROR', `Receiving ${qty} would exceed what is still outstanding on ${po.number} (${outstanding}).`);
        if (b.lines.some((l) => l.purchaseOrderLineId === id && !(l as { overDeliveryReason?: string }).overDeliveryReason?.trim())) throw err('VALIDATION_ERROR', `${qty} is more than ${po.number} still owes (${outstanding}): say why the extra is kept.`);
      }
    } else if (b.lines.some((l) => l.purchaseOrderLineId)) {
      throw err('VALIDATION_ERROR', 'These lines belong to a purchase order: choose the order the delivery is for.');
    }
    const gr: MockGoodsReceipt = {
      id: nextId('gr'),
      number: `GR-2026-${String(state.goodsReceipts.length + 1).padStart(4, '0')}`,
      purchaseOrderId: b.purchaseOrderId,
      supplierId: b.supplierId,
      deliveryRef,
      status: 'SUBMITTED',
      receivedAt,
      lines: b.lines.map((l) => ({
        id: nextId('grl'),
        materialId: l.materialId,
        locationId: l.locationId,
        quantity: String(l.quantity),
        purchaseOrderLineId: l.purchaseOrderLineId,
        overDeliveryReason: (l as { overDeliveryReason?: string }).overDeliveryReason?.trim() || undefined,
      })),
    };
    // As the server: with post, it is recorded and posted in one step, so the
    // checks above have already refused anything posting would.
    if (b.post) handleReceiptPost(gr);
    state.goodsReceipts.push(gr);
    if (b.post) return { ...gr, supplier: findSupplier(gr.supplierId), lines: gr.lines.map((l) => ({ ...l, material: findMaterial(l.materialId), location: findLocation(l.locationId) })) };
    return gr;
  }
  const supplierReturn = method === 'POST' ? /^\/goods-receipts\/([^/]+)\/lines\/([^/]+)\/return$/.exec(p) : null;
  if (supplierReturn) return handleSupplierReturn(supplierReturn[1]!, supplierReturn[2]!, (body as { quantity?: number; reason?: string; supplierReference?: string }) ?? {});
  if (method === 'POST' && p.endsWith('/post')) {
    const id = p.slice('/goods-receipts/'.length, -'/post'.length);
    const gr = state.goodsReceipts.find((g) => g.id === id);
    if (!gr) throw err('NOT_FOUND', 'Goods receipt not found');
    if (PROCUREMENT_ENABLED && !gr.purchaseOrderId) throw err('VALIDATION_ERROR', COUNTER_RECEIPTS_OFF);
    if (gr.status === 'POSTED') throw err('INVALID_STATE', 'Already posted');
    if (gr.status === 'DRAFT') throw err('INVALID_STATE', 'Must be submitted first');
    handleReceiptPost(gr);
    return {
      ...gr,
      supplier: findSupplier(gr.supplierId),
      lines: gr.lines.map((l) => ({ ...l, material: findMaterial(l.materialId), location: findLocation(l.locationId) })),
    };
  }

  // Inventory transactions
  if (method === 'GET' && p === '/inventory-transactions') {
    const limit = Math.min(qs.limit ? Number(qs.limit) : 200, 1000);
    // As the server: tool loan due date changes, used up or broken marks of their
    // own and their withdrawals, and items deactivated or reactivated, are listed
    // among the movements, newest first, on one cursor.
    const rows = [
      ...filterHistory(qs).map((t) => ({ id: t.id, postedAt: t.postedAt, row: () => enrichMovement(t) })),
      ...filterDueDateChanges(qs).map((c) => ({ id: c.id, postedAt: c.createdAt, row: () => dueDateChangeRow(c) })),
      ...filterOutcomeEvents(qs).map((o) => ({ id: o.id, postedAt: o.createdAt, row: () => outcomeEventRow(o) })),
      ...filterStatusChanges(qs).map((c) => ({ id: c.id, postedAt: c.createdAt, row: () => statusChangeRow(c) })),
    ].sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id));
    return olderThan(rows, qs.before, (r) => r.postedAt).slice(0, limit).map((r) => r.row());
  }
  if (method === 'GET' && p === '/inventory-transactions/summary') {
    const byType: Record<string, number> = {};
    const list = filterHistory(qs);
    for (const t of list) byType[t.type] = (byType[t.type] ?? 0) + 1;
    const changes = filterDueDateChanges(qs).length;
    if (changes > 0) byType.DUE_DATE_CHANGE = changes;
    const events = filterOutcomeEvents(qs);
    for (const o of events) {
      const type = o.withdrawsId ? 'OUTCOME_WITHDRAWN' : o.outcome;
      byType[type] = (byType[type] ?? 0) + 1;
    }
    const statuses = filterStatusChanges(qs);
    for (const c of statuses) {
      const type = c.active ? 'ITEM_REACTIVATED' : 'ITEM_DEACTIVATED';
      byType[type] = (byType[type] ?? 0) + 1;
    }
    return { total: list.length + changes + events.length + statuses.length, byType };
  }
  if (method === 'GET' && p === '/inventory-transactions/writeoffs-by-responsible') return writeoffsByResponsible(qs);
  if (method === 'GET' && p === '/inventory-transactions/actors') {
    const ids = new Set([...state.transactions, ...state.toolLoanExtensions, ...state.consumableOutcomes, ...state.materialStatusChanges].map((t) => t.actorId));
    return mockUsers.filter((u) => ids.has(u.id)).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  // Mirrors StockReceiptService.receive: a posted goods receipt with no
  // purchase order, all-or-nothing.
  if (method === 'POST' && p === '/stock-receipts') {
    if (PROCUREMENT_ENABLED) throw err('VALIDATION_ERROR', COUNTER_RECEIPTS_OFF);
    const b = (body as { supplierId?: string; deliveryRef?: string; receivedAt?: string; lines?: Array<{ materialId: string; locationId: string; quantity: number }> }) ?? {};
    const deliveryRef = b.deliveryRef?.trim();
    if (!deliveryRef) throw err('VALIDATION_ERROR', 'Enter the delivery note or invoice number');
    const receivedAt = mockReceivedAt(b.receivedAt);
    // As the server (ADR-043): a Projects item isn't received as Stores stock, as it couldn't be issued.
    for (const l of b.lines ?? []) {
      const m = findMaterial(l.materialId);
      if (m && m.category === 'PROJECT_MATERIAL') {
        throw err('VALIDATION_ERROR', m.projectNumber
          ? `${m.sku} is project material, so it isn't received into the store as Stores stock: it comes in on its project's order, held for the project.`
          : `${m.sku} is project material with no project, so it isn't received into the store: stock with no project can't be issued.`);
      }
    }
    const lines = b.lines ?? [];
    if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one item to receive');
    if (lines.some((l) => !(l.quantity > 0))) throw err('VALIDATION_ERROR', 'Received quantity must be positive');
    checkMockWholeUnits(lines);
    const supplier = b.supplierId ? findSupplier(b.supplierId) : undefined;
    if (!supplier) throw err('NOT_FOUND', 'Supplier not found');
    if (!supplier.active) throw err('VALIDATION_ERROR', 'Supplier is inactive');
    for (const l of lines) {
      if (!findMaterial(l.materialId)) throw err('NOT_FOUND', 'Material not found');
      if (!findLocation(l.locationId)) throw err('NOT_FOUND', 'Location not found');
    }
    const gr: MockGoodsReceipt = {
      id: nextId('gr'),
      number: `GR-2026-${String(state.goodsReceipts.length + 1).padStart(4, '0')}`,
      supplierId: supplier.id,
      deliveryRef,
      status: 'POSTED',
      receivedAt,
      lines: lines.map((l) => ({ id: nextId('grl'), materialId: l.materialId, locationId: l.locationId, quantity: String(l.quantity) })),
    };
    state.goodsReceipts.push(gr);
    const postedAt = new Date().toISOString();
    const transactionIds = lines.map((l) => {
      const id = nextId('t');
      state.transactions.push({ id, postedAt, type: 'RECEIPT', materialId: l.materialId, locationId: l.locationId, quantity: String(l.quantity), actorId: 'user-1', referenceType: 'GoodsReceipt', referenceId: gr.id });
      return id;
    });
    return { goodsReceiptId: gr.id, number: gr.number, transactionIds };
  }

  if (method === 'POST' && p === '/inventory-issues') {
    // As the server (ADR-043): project material goes for approval, and a Projects item's Stores stock isn't issued.
    if ((body as IssueBody)?.projectNumber) throw err('VALIDATION_ERROR', 'Project material is issued on the Workshop Manager\'s approval: send it for approval from Issue stock.');
    for (const l of (body as IssueBody)?.lines ?? []) if (!l.heldForProject) refuseUnassigned(l.materialId);
    return handleIssue((body as IssueBody) ?? {});
  }
  // Project issues waiting for the Workshop Manager (ADR-043).
  if (method === 'POST' && p === '/issue-requests') return handleIssueRequest((body as IssueBody & { note?: string }) ?? {});
  if (method === 'GET' && p === '/issue-requests/summary') {
    const waiting = state.issueRequests.filter((r) => r.status === 'PENDING').sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    // As the server: what the waiting requests ask of each project's stock (F05-1).
    const stock = new Map<string, { projectNumber: string; materialId: string; locationId: string; quantity: number }>();
    for (const r of waiting) for (const l of r.lines) {
      const key = `${r.projectNumber}|${l.materialId}|${l.locationId}`;
      const seen = stock.get(key);
      if (seen) seen.quantity += l.quantity;
      else stock.set(key, { projectNumber: r.projectNumber, materialId: l.materialId, locationId: l.locationId, quantity: l.quantity });
    }
    return {
      waiting: waiting.length, oldestRequestedAt: waiting[0]?.requestedAt ?? null, oldestDays: waiting[0] ? mockDaysBetween(waiting[0].requestedAt, new Date().toISOString()) : null,
      // Rounded to the 4 decimal places quantities are kept to, as the server's decimals are.
      stock: [...stock.values()].map((x) => ({ ...x, quantity: String(Math.round(x.quantity * 1e4) / 1e4) })),
    };
  }
  if (method === 'GET' && p === '/issue-requests') return listIssueRequests(qs);
  const issueDecision = /^\/issue-requests\/([^/]+)\/(approve|reject|cancel)$/.exec(p);
  if (method === 'POST' && issueDecision) return decideIssueRequest(decodeURIComponent(issueDecision[1]!), issueDecision[2] as 'approve' | 'reject' | 'cancel', (body as { reason?: string }) ?? {});
  if (method === 'GET' && p === '/tools') return listTools();
  // Adjustments waiting for approval (switched off in the demo by default; see the settings below).
  if (method === 'GET' && p === '/adjustment-requests/summary') {
    // As the server (system audit C8): how many wait, and the oldest.
    const waiting = state.adjustmentRequests.filter((r) => r.status === 'PENDING').sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
    // The demo's one user asked for every request and nobody else decides them, so none comes back.
    return {
      waiting: waiting.length, oldestRequestedAt: waiting[0]?.requestedAt ?? null, oldestDays: waiting[0] ? mockDaysBetween(waiting[0].requestedAt, new Date().toISOString()) : null,
      sentBackToMe: state.adjustmentRequests.filter((r) => r.status === 'CHANGES_REQUESTED' && r.requestedById === 'user-1').length, rejectedForMe: 0, approvedForMe: 0,
    };
  }
  if (method === 'GET' && p === '/adjustment-requests') return listAdjustmentRequests(qs);
  const requestDecision = /^\/adjustment-requests\/([^/]+)\/(approve|reject|request-changes|resubmit)$/.exec(p);
  if (method === 'POST' && requestDecision) return decideAdjustmentRequest(decodeURIComponent(requestDecision[1]!), requestDecision[2] as 'approve' | 'reject' | 'request-changes' | 'resubmit', (body as { reason?: string }) ?? {});
  if (method === 'POST' && p === '/tools/check-out') return handleToolCheckOut((body as ToolCheckOutBody) ?? {});
  if (method === 'POST' && p === '/tools/check-in') return handleToolCheckIn((body as ToolCheckInBody) ?? {});
  const repairMatch = method === 'POST' ? /^\/tools\/repairs\/([^/]+)\/(repaired|write-off)$/.exec(p) : null;
  if (repairMatch) return repairMatch[2] === 'repaired' ? handleToolRepaired(repairMatch[1]!) : handleToolRepairWriteOff(repairMatch[1]!, (body as { note?: string }) ?? {});
  const dueDateMatch = p.match(/^\/tools\/loans\/([^/]+)\/due-date$/);
  if (method === 'POST' && dueDateMatch) return handleToolDueDate(decodeURIComponent(dueDateMatch[1]!), (body as ToolDueDateBody) ?? {});
  const loanHistoryMatch = p.match(/^\/tools\/loans\/([^/]+)\/history$/);
  if (method === 'GET' && loanHistoryMatch) return loanHistory(decodeURIComponent(loanHistoryMatch[1]!));
  if (method === 'POST' && p === '/inventory-transfers') {
    const b = body as Parameters<typeof handleTransfer>[0];
    return handleTransfer(b);
  }
  if (method === 'GET' && p === '/inventory-issues') return listIssueSlips(qs);
  if (method === 'GET' && p === '/stock-receipts') return listReceipts(qs);
  if (method === 'GET' && p === '/stock-counts') return listCounts(qs);
  if (method === 'GET' && p === '/stock-counts/sheet') return mockCountSheet(qs.locationId ?? '', qs.heldForProject || null);
  if (method === 'POST' && p === '/stock-counts') {
    return handleStockCount(body as { locationId?: string; note?: string; lines?: Array<{ materialId: string; expectedQuantity: number; countedQuantity: number; note?: string }> });
  }
  if (method === 'POST' && p === '/inventory-adjustments') {
    return handleAdjustment(body as Parameters<typeof handleAdjustment>[0]);
  }
  if (method === 'GET' && p === '/inventory-returns/returnable') return handleReturnable(qs);
  if (method === 'POST' && p === '/inventory-returns') {
    return handleReturnMany((body as Parameters<typeof handleReturnMany>[0]) ?? {});
  }
  const returnMatch = method === 'POST' ? /^\/inventory-transactions\/([^/]+)\/returns$/.exec(p) : null;
  if (returnMatch) {
    return handleReturn(returnMatch[1]!, (body as { quantity?: number; locationId?: string; reason?: string }) ?? {});
  }
  const outcomesMatch = /^\/inventory-transactions\/([^/]+)\/outcomes$/.exec(p);
  if (outcomesMatch && method === 'GET') return issueOutcomes(outcomesMatch[1]!);
  if (outcomesMatch && method === 'POST') return handleOutcome(outcomesMatch[1]!, (body as Parameters<typeof handleOutcome>[1]) ?? {});
  const withdrawalMatch = method === 'POST' ? /^\/consumable-outcomes\/([^/]+)\/withdrawal$/.exec(p) : null;
  if (withdrawalMatch) return handleOutcomeWithdrawal(withdrawalMatch[1]!, (body as { reason?: string }) ?? {});
  const reversalMatch = method === 'POST' ? /^\/inventory-transactions\/([^/]+)\/reversal$/.exec(p) : null;
  if (reversalMatch) {
    return handleReversal(reversalMatch[1]!, body as { reason?: string } | undefined);
  }

  // As the server (system audit D3): retired. The item is added on Materials and its stock received on Receive stock.
  if (method === 'POST' && p === '/stock-items') throw err('VALIDATION_ERROR', STOCK_ITEMS_RETIRED);

  // Proof of receipt (mockReceipts.ts): confirming a slip, and counter PINs.
  const receipts = routeReceipts(method, p, body, {
    slip: (slipId) => {
      const t = state.transactions.find((x) => (x.type === 'ISSUE' || x.type === 'LOAN') && !x.reversesId && (x.issueId ?? x.id) === slipId);
      const r = t?.recipientId ? state.recipients.find((x) => x.id === t.recipientId) : undefined;
      return t ? { id: slipId, kind: t.type === 'LOAN' ? 'LOAN' : 'ISSUE', recipientId: t.recipientId ?? null, recipientType: r?.type ?? null, recipientName: r?.name ?? null } : undefined;
    },
    slips: () => {
      const out = new Map<string, { id: string; kind: 'ISSUE' | 'LOAN'; postedAt: string; standing: boolean; open: boolean }>();
      for (const t of state.transactions) {
        if ((t.type !== 'ISSUE' && t.type !== 'LOAN') || t.reversesId) continue;
        const id = t.issueId ?? t.id;
        const standing = !state.transactions.some((r) => r.reversesId === t.id);
        // A tool loan stays open while a tool on it is still out (edge case E1).
        const open = standing && (t.type !== 'LOAN' || -Number(t.quantity) - returnedOnLoan(t.id) > 0);
        const had = out.get(id);
        out.set(id, { id, kind: t.type === 'LOAN' ? 'LOAN' : 'ISSUE', postedAt: t.postedAt, standing: (had?.standing ?? false) || standing, open: (had?.open ?? false) || open });
      }
      return [...out.values()];
    },
    recipient: (id) => state.recipients.find((x) => x.id === id),
    userName: () => devUser().name,
    setting: (key) => MOCK_SETTINGS[key]?.value,
    err,
  });
  if (receipts !== undefined) return receipts;

  // Recipients ("Issued To")
  if (method === 'GET' && p === '/recipients') {
    const q = qs.q?.trim().toLowerCase();
    const out = mockToolsOut();
    return state.recipients
      // A name or the notes (F20-6).
      .filter((r) => (!qs.type || r.type === qs.type) && (qs.active === undefined || String(r.active) === qs.active)
        && (!q || r.name.toLowerCase().includes(q) || (r.notes ?? '').toLowerCase().includes(q)))
      .sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name))
      // The demo's one user is an Admin, so sees every PIN field (F20-5); tools out for everyone (F20-3).
      .map((r) => ({ ...r, labourRate: mockTradeOf(r), ...mockPinFields(r.id), toolsOut: out.get(r.id) ?? [] }));
  }
  // The trades in use, by name, as the server's /trades (ADR-060).
  if (method === 'GET' && p === '/trades') {
    return state.labourRates.filter((r) => r.active).map((r) => ({ id: r.id, role: r.role })).sort((a, b) => a.role.localeCompare(b.role));
  }
  // A person's trade alone, for the store or the Workshop Manager (F20-4).
  const tradeMatch = method === 'PUT' ? /^\/recipients\/([^/]+)\/trade$/.exec(p) : null;
  if (tradeMatch) {
    const r = state.recipients.find((x) => x.id === tradeMatch[1]);
    if (!r) throw err('NOT_FOUND', 'Recipient not found');
    // As the server's setTradeSchema: labourRateId is required, an id or null; checked before anything changes.
    const value = (body as { labourRateId?: unknown } | undefined)?.labourRateId;
    if (value === undefined || value === '' || (value !== null && typeof value !== 'string')) throw err('VALIDATION_ERROR', 'Choose a trade, or none');
    const id = value;
    if (id !== (r.labourRateId ?? null)) mockCheckTrade(id, r.type);
    r.labourRateId = id;
    // The same shape as the list gives.
    return { ...r, labourRate: mockTradeOf(r), ...mockPinFields(r.id), toolsOut: mockToolsOut().get(r.id) ?? [] };
  }
  if (method === 'POST' && p === '/recipients') {
    const b = (body as { name?: string; type?: MockRecipient['type']; notes?: string; userId?: string; labourRateId?: string | null }) ?? {};
    const name = b.name?.trim().replace(/\s+/g, ' ');
    if (!name || !b.type) throw err('VALIDATION_ERROR', 'Name and type are required');
    if (state.recipients.some((r) => r.name.toLowerCase() === name.toLowerCase())) throw err('CONFLICT', `A recipient named "${name}" already exists`);
    if (b.userId) mockCheckAccount(b.userId, b.type);
    if (b.labourRateId) mockCheckTrade(b.labourRateId, b.type);
    const created: MockRecipient = {
      id: nextId('rcp'), name, type: b.type, notes: b.notes?.trim() || null, active: true, userId: b.userId || null, labourRateId: b.labourRateId || null,
    };
    state.recipients.push(created);
    return created;
  }
  if (method === 'PATCH' && /^\/recipients\/[^/]+$/.test(p)) {
    const r = state.recipients.find((x) => x.id === p.slice('/recipients/'.length));
    if (!r) throw err('NOT_FOUND', 'Recipient not found');
    const b = (body as Partial<MockRecipient>) ?? {};
    // Every check before anything changes, so a refused save changes nothing.
    const name = b.name !== undefined ? b.name.trim().replace(/\s+/g, ' ') : undefined;
    if (name !== undefined && state.recipients.some((x) => x.id !== r.id && x.name.toLowerCase() === name.toLowerCase())) throw err('CONFLICT', `A recipient named "${name}" already exists`);
    const confirm = (body as { confirmToolsOut?: boolean; confirmDropPerson?: boolean }) ?? {};
    // As the server: a person made a machine or site loses their PIN, said first (F20-2).
    const person = (t: string) => t === 'WORKER' || t === 'CONTRACTOR';
    const drops = b.type !== undefined && person(r.type) && !person(b.type)
      ? [...(mockPinFields(r.id).pinSet ? ['counter PIN'] : []), ...(mockTradeOf(r) ? [`trade (${mockTradeOf(r)!.role})`] : []), ...(r.userId ? ['user account'] : [])] : [];
    if (drops.length > 0 && !confirm.confirmDropPerson) {
      throw err('CONFLICT', `Saving ${r.name} as a ${b.type!.toLowerCase()} takes away their ${drops.join(' and ')}. Changing them back later won't bring ${drops.length === 1 ? 'it' : 'them'} back. Confirm to go ahead.`, { confirm: 'DROP_PERSON', drops });
    }
    if (b.userId !== undefined && b.userId !== r.userId && b.userId) mockCheckAccount(b.userId, b.type ?? r.type, r.id);
    // Keeping the trade someone has is no change, even once its rate is out of use, as on the server.
    if (b.labourRateId !== undefined && b.labourRateId !== (r.labourRateId ?? null)) mockCheckTrade(b.labourRateId, b.type ?? r.type);
    // And someone with tools out is deactivated only once that is confirmed (F20-1).
    // Named loan by loan, as the server names them (toolsText).
    const loans = listTools().flatMap((t) => t.loans.filter((l) => l.recipientId === r.id).map((l) => ({
      sku: t.sku, name: t.name, out: Number(l.out), unit: t.unitOfMeasure, dueOn: l.dueOn, daysLate: l.daysLate ?? 0,
    })));
    if (b.active === false && r.active && loans.length > 0 && !confirm.confirmToolsOut) {
      const late = loans.filter((l) => l.daysLate > 0).length;
      const listed = loans.map((l) => `${l.sku} ${l.name}${l.unit === 'each' ? (l.out === 1 ? '' : ` ×${l.out}`) : ` ${l.out} ${l.unit}`}${l.daysLate > 0 ? ` (${l.daysLate} day${l.daysLate === 1 ? '' : 's'} late)` : ''}`).join('; ');
      throw err('CONFLICT', `${r.name} still has ${loans.length === 1 ? 'a tool' : 'tools'} out${late ? `, ${late} overdue` : ''}: ${listed}. Check them in first, or confirm to deactivate anyway: they stay on loan to ${r.name} until they come back.`, { confirm: 'TOOLS_OUT', tools: loans });
    }
    if (name !== undefined) r.name = name;
    if (b.userId !== undefined && person(b.type ?? r.type)) r.userId = b.userId || null;
    if (b.labourRateId !== undefined && person(b.type ?? r.type)) r.labourRateId = b.labourRateId || null;
    if (b.type !== undefined) {
      // A machine or site has no PIN, no account and no trade.
      if (!person(b.type)) { mockClearPin(r.id); r.userId = null; r.labourRateId = null; }
      r.type = b.type;
    }
    if (b.notes !== undefined) r.notes = b.notes?.trim() || null;
    if (b.active !== undefined) r.active = b.active;
    return r;
  }

  // Job tracking: a project's schedules and steps (mockSchedules.ts), before the
  // /projects/:projectNumber handlers below would take their paths.
  const scheduled = routeSchedules(method, p, qs, body, {
    project: (n) => state.projects.find((x) => x.projectNumber === n),
    userId: () => devUser().id,
    users: () => mockUsers.map((u) => ({ id: u.id, name: u.name, active: u.active })),
    setting: (key) => MOCK_SETTINGS[key]?.value,
    err,
    today: () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' }),
  });
  if (scheduled !== undefined) return scheduled;

  // As the server (procurementFor): the orders behind a Procurement step, without prices.
  const procurementPath = /^\/projects\/([^/]+)\/procurement$/.exec(p);
  if (procurementPath && method === 'GET') {
    if (!PROCUREMENT_ENABLED) throw err('NOT_FOUND', 'Route not found');
    const projectNumber = decodeURIComponent(procurementPath[1]!);
    if (!state.projects.some((x) => x.projectNumber === projectNumber)) throw err('NOT_FOUND', 'Project not found');
    // As the server: a schedule of another project is not found.
    const covers = qs.scheduleId ? mockScheduleCovers(qs.scheduleId, projectNumber) : [];
    if (covers === null) throw err('NOT_FOUND', 'Schedule not found');
    const projects = [projectNumber, ...covers];
    const saDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
    const owedDates: string[] = [];
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Johannesburg' });
    const orders = state.purchaseOrders
      .filter((po) => po.projectNumber && projects.includes(po.projectNumber) && po.status !== 'CANCELLED')
      .map((po) => {
        // As the server: closed short owes nothing; the delivery note's date; an order received in one go by its deliveredAt.
        const finished = po.status === 'RECEIVED' || po.status === 'CLOSED';
        const placed = po.status === 'APPROVED' || po.status === 'PARTIALLY_RECEIVED';
        const owed = finished ? [] : po.lines.filter((l) => Number(l.receivedQty) < Number(l.orderedQty));
        const owedOn = owed.map((l) => l.deliveryDate ?? po.expectedDeliveryDate ?? null).filter((d): d is string => !!d).map((d) => d.slice(0, 10)).sort();
        owedDates.push(...owedOn);
        const expected = owed.length ? (owedOn[0] ?? null) : po.expectedDeliveryDate?.slice(0, 10) ?? null;
        const receipts = state.goodsReceipts.filter((g) => g.purchaseOrderId === po.id && g.status === 'POSTED').map((g) => saDay(g.receivedAt));
        if (receipts.length === 0 && po.deliveredAt) receipts.push(saDay(po.deliveredAt));
        receipts.sort();
        return {
          id: po.id, number: po.number, status: po.status, projectNumber: po.projectNumber!,
          supplierName: state.suppliers.find((s) => s.id === po.supplierId)?.name ?? '',
          lines: po.lines.length, linesOwed: finished ? 0 : owed.length, expectedDelivery: expected,
          lastReceivedOn: receipts.length ? receipts[receipts.length - 1]! : null,
          overdue: placed && owed.length > 0 && expected !== null && expected < today,
          closedShort: po.status === 'CLOSED' && po.lines.some((l) => Number(l.receivedQty) < Number(l.orderedQty)),
        };
      });
    const received = orders.map((o) => o.lastReceivedOn).filter((d): d is string => !!d).sort();
    return {
      projects,
      orders,
      summary: {
        orders: orders.length,
        owing: orders.filter((o) => o.linesOwed > 0).length,
        overdue: orders.filter((o) => o.overdue).length,
        notPlaced: orders.filter((o) => o.status === 'DRAFT' || o.status === 'PENDING_APPROVAL').length,
        allReceived: orders.length > 0 && orders.every((o) => o.status === 'RECEIVED' || o.status === 'CLOSED'),
        closedShort: orders.filter((o) => o.closedShort).length,
        lastReceivedOn: received.length ? received[received.length - 1]! : null,
        latestExpected: owedDates.sort().pop() ?? null,
      },
    };
  }

  // Projects
  // As the server (project-leftovers.service.ts): a project's material still in
  // stock, and, once it is completed or cancelled, moving it to Stores.
  const leftoversPath = /^\/projects\/([^/]+)\/leftovers(\/move)?$/.exec(p);
  if (leftoversPath) {
    const projectNumber = decodeURIComponent(leftoversPath[1]!);
    const project = state.projects.find((x) => x.projectNumber === projectNumber);
    if (!project) throw err('NOT_FOUND', 'Project not found');
    const closed = project.status === 'COMPLETED' || project.status === 'CANCELLED';
    if (method === 'GET' && !leftoversPath[2]) {
      return { project: { projectNumber: project.projectNumber, name: project.name ?? null, status: project.status, closed, active: project.active !== false }, items: mockLeftoverItems(projectNumber) };
    }
    if (method === 'POST' && leftoversPath[2]) {
      const items = (body as { items?: Array<{ materialId: string; category: string }> })?.items ?? [];
      if (items.length > 0 && !closed) throw err('VALIDATION_ERROR', `Project ${projectNumber} is still open, so its material stays with it. Leftovers move to Stores once it is completed or cancelled.`);
      return mockMoveLeftovers(projectNumber, items);
    }
  }
  if (method === 'GET' && p === '/projects') {
    const q = qs.q?.toLowerCase();
    let list = [...state.projects];
    if (qs.status) list = list.filter((p) => p.status === qs.status);
    if (qs.active === 'true') list = list.filter((p) => p.active);
    else if (qs.active === 'false') list = list.filter((p) => !p.active);
    if (q) list = list.filter((p) => `${p.projectNumber} ${p.name} ${p.code ?? ''} ${p.client ?? ''}`.toLowerCase().includes(q));
    return list;
  }
  // System audit E1: open orders keep a project open (the server also counts RFQs, tool loans and write-offs).
  if (method === 'GET' && /^\/projects\/[^/]+\/closing-check$/.test(p)) {
    return { blockers: mockOpenOrdersFor(decodeURIComponent(p.split('/')[2]!)) };
  }
  if (method === 'GET' && p.startsWith('/projects/')) {
    const projectNumber = decodeURIComponent(p.slice('/projects/'.length));
    return state.projects.find((p) => p.projectNumber === projectNumber) ?? null;
  }
  if (method === 'POST' && p === '/projects') {
    const b = body as Partial<MockProject>;
    if (!b.projectNumber || !b.name) throw err('VALIDATION_ERROR', 'Project number and name are required');
    if (state.projects.some((p) => p.projectNumber === b.projectNumber)) throw err('CONFLICT', 'Project number already exists.');
    if (b.code && state.projects.some((p) => p.code === b.code)) throw err('CONFLICT', `Project code "${b.code}" is already in use.`);
    if (b.endDate && b.startDate && new Date(b.endDate) < new Date(b.startDate)) {
      throw err('VALIDATION_ERROR', 'End date cannot be earlier than start date');
    }
    const created: MockProject = {
      projectNumber: b.projectNumber,
      name: b.name,
      code: b.code,
      description: b.description,
      status: b.status ?? 'PLANNING',
      managerId: b.managerId,
      manager: b.managerId ? { id: b.managerId, name: 'Manager', email: '' } : undefined,
      client: b.client,
      startDate: b.startDate,
      endDate: b.endDate,
      notes: b.notes,
      active: b.active ?? true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    state.projects.push(created);
    return created;
  }
  if (method === 'PATCH' && p.startsWith('/projects/')) {
    const projectNumber = decodeURIComponent(p.slice('/projects/'.length));
    const proj = state.projects.find((p) => p.projectNumber === projectNumber);
    if (!proj) throw err('NOT_FOUND', 'Project not found');
    const b = body as Partial<MockProject>;
    if (b.code !== undefined && b.code && state.projects.some((p) => p.code === b.code && p.projectNumber !== projectNumber)) {
      throw err('CONFLICT', `Project code "${b.code}" is already in use.`);
    }
    if (b.endDate !== undefined && b.endDate && proj.startDate && new Date(b.endDate) < new Date(proj.startDate)) {
      throw err('VALIDATION_ERROR', 'End date cannot be earlier than start date');
    }
    if (b.startDate !== undefined && b.startDate && proj.endDate && new Date(proj.endDate) < new Date(b.startDate)) {
      throw err('VALIDATION_ERROR', 'End date cannot be earlier than start date');
    }
    // As the server (system audit E1): not closed while its orders are open.
    if ((b.status === 'COMPLETED' || b.status === 'CANCELLED') && proj.status !== b.status) {
      const open = mockOpenOrdersFor(projectNumber);
      if (open.length > 0) throw err('INVALID_STATE', `Project ${projectNumber} can't be closed yet: ${open.map((o) => o.text).join('; ')}.`);
    }
    // As the server (ADR-032): a job is completed when every schedule is done or cancelled.
    if (b.status === 'COMPLETED' && proj.status !== 'COMPLETED') {
      const open = mockOpenSchedules(projectNumber);
      if (open > 0) throw err('INVALID_STATE', `This project has ${open} open schedule${open === 1 ? '' : 's'}: finish or cancel ${open === 1 ? 'it' : 'them'} before marking the project Completed.`);
    }
    Object.assign(proj, b);
    // Status decides whether it is active (system audit E2).
    if (b.status) proj.active = b.status !== 'COMPLETED' && b.status !== 'CANCELLED';
    proj.updatedAt = new Date().toISOString();
    return proj;
  }
  if (method === 'DELETE' && p.startsWith('/projects/')) {
    const projectNumber = decodeURIComponent(p.slice('/projects/'.length));
    const proj = state.projects.find((p) => p.projectNumber === projectNumber);
    if (!proj) throw err('NOT_FOUND', 'Project not found');
    proj.active = false;
    proj.status = 'CANCELLED';
    proj.updatedAt = new Date().toISOString();
    return proj;
  }

  // Reports
  if (method === 'GET' && p === '/reports/current-stock') {
    return computeCurrentStock(qs);
  }
  if (method === 'GET' && p === '/reports/movement-history') {
    const limit = qs.limit ? Number(qs.limit) : 200;
    let list = state.transactions.slice().sort((a, b) => b.postedAt.localeCompare(a.postedAt));
    if (qs.materialId) list = list.filter((t) => t.materialId === qs.materialId);
    if (qs.type) list = list.filter((t) => t.type === qs.type);
    if (qs.projectNumber) list = list.filter((t) => t.projectNumber === qs.projectNumber || t.heldForProject === qs.projectNumber);
    return list.slice(0, limit).map((t) => enrichMovement(t));
  }
  if (method === 'GET' && p === '/reports/month-end') {
    const currency = String(MOCK_SETTINGS['general.defaultCurrency']?.value ?? 'ZAR');
    const live = computeMonthEnd({ month: qs.month || undefined, from: qs.from || undefined, to: qs.to || undefined }, {
      transactions: state.transactions, materials: state.materials, locations: state.locations, bands: mockBands(), currency, projects: state.projects,
      consumption: (from, to) => computeConsumption({ from, to }, { transactions: state.transactions, materials: state.materials, projects: state.projects, currency }),
    });
    // A closed month returns what was kept when it was closed (system audit G1).
    const kept = live.month ? MOCK_MONTH_CLOSES.get(live.month) : undefined;
    return kept ? { ...kept.report, valuedAt: 'CLOSED', closed: kept.closed } : { ...live, valuedAt: 'TODAY', closed: null };
  }
  if (method === 'GET' && p === '/month-closes') {
    return [...MOCK_MONTH_CLOSES.values()].map((c) => c.closed).sort((a, b) => b.month.localeCompare(a.month));
  }
  if (method === 'POST' && p === '/month-closes') {
    const month = String((body as { month?: unknown } | undefined)?.month ?? '');
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw err('VALIDATION_ERROR', 'Choose a month, as YYYY-MM.');
    const thisMonth = new Date(Date.now() + 2 * 3_600_000).toISOString().slice(0, 7);
    if (month >= thisMonth) throw err('VALIDATION_ERROR', 'Only a month that is over can be closed.');
    if (MOCK_MONTH_CLOSES.has(month)) throw err('CONFLICT', `${month} is closed already.`);
    const currency = String(MOCK_SETTINGS['general.defaultCurrency']?.value ?? 'ZAR');
    const report = computeMonthEnd({ month }, {
      transactions: state.transactions, materials: state.materials, locations: state.locations, bands: mockBands(), currency, projects: state.projects,
      consumption: (from, to) => computeConsumption({ from, to }, { transactions: state.transactions, materials: state.materials, projects: state.projects, currency }),
    });
    const closed = { month, closedAt: new Date().toISOString(), closedBy: MOCK_ACTOR_NAMES['u-admin'] ?? 'Admin' };
    MOCK_MONTH_CLOSES.set(month, { report: report as unknown as Record<string, unknown>, closed });
    return closed;
  }
  const reopen = /^\/month-closes\/([^/]+)\/reopen$/.exec(p);
  if (method === 'POST' && reopen) {
    const month = decodeURIComponent(reopen[1]!);
    const reason = String((body as { reason?: unknown } | undefined)?.reason ?? '').trim();
    if (!reason) throw err('VALIDATION_ERROR', 'Say why the month is opened again.', { fieldErrors: { reason: ['Say why the month is opened again.'] } });
    if (!MOCK_MONTH_CLOSES.delete(month)) throw err('NOT_FOUND', `${month} is not closed.`);
    return { month };
  }
  if (method === 'GET' && p === '/reports/stock-value') {
    return computeStockValue();
  }
  if (method === 'GET' && p === '/reports/consumption') {
    return computeConsumption(qs, {
      transactions: state.transactions, materials: state.materials, projects: state.projects, recipients: state.recipients,
      consumableOutcomes: state.consumableOutcomes,
      currency: String(MOCK_SETTINGS['general.defaultCurrency']?.value ?? 'ZAR'),
      userName: (id) => mockUsers.find((u) => u.id === id)?.name ?? 'Unknown',
    });
  }
  if (method === 'GET' && p === '/reports/procurement-savings') {
    const now = new Date();
    const from = qs.from || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
    const to = qs.to || new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
    if (from > to) throw err('VALIDATION_ERROR', 'The start date is after the end date');
    // As the server: a period not started yet, or a project that doesn't exist, is refused (F16-10, F16-4).
    if (from > todaySa()) throw err('VALIDATION_ERROR', 'That period has not started yet');
    if (qs.projectNumber && !state.projects.some((x) => x.projectNumber === qs.projectNumber)) throw err('NOT_FOUND', 'Project not found');
    const savings = computeProcurementSavings({ from, to, projectNumber: qs.projectNumber || undefined }, {
      rfqs: state.rfqs, purchaseOrders: state.purchaseOrders,
      material: findMaterial, supplier: findSupplier, projectName: (n) => projectRef(n)?.name,
    });
    // As the server's MAX_SAVINGS_LINES.
    if (savings.rows.length > 2000) throw err('VALIDATION_ERROR', `That is ${savings.rows.length} lines, more than the 2000 this report can show at once. Choose a shorter period or one project.`);
    return savings;
  }
  if (method === 'GET' && p === '/reports/stock-status') {
    const wanted = (qs.status ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean);
    const section = qs.section as 'STORES' | 'PROJECTS' | 'ALL' | undefined;
    if (section && !['STORES', 'PROJECTS', 'ALL'].includes(section)) throw err('VALIDATION_ERROR', 'section must be STORES, PROJECTS or ALL');
    return computeStockStatus({ status: wanted as StockStatus[], category: qs.category, section, includeInactive: qs.includeInactive === 'true' });
  }
  if (method === 'GET' && p === '/reports/low-stock') {
    // Same shape as the backend's ReportingService.lowStock(): the URGENT and WARNING items.
    if (MOCK_SETTINGS['inventory.enableStockAlerts']?.value === false) return [];
    return computeStockStatus({ status: ['URGENT', 'WARNING'] });
  }

  if (method === 'GET' && p === '/reports/inventory') {
    return buildReport(parseMockReportQuery(qs), {
      bands: mockBands(),
      projects: state.projects,
      materials: state.materials,
      locations: state.locations,
      suppliers: state.suppliers,
      purchaseOrders: state.purchaseOrders,
      transactions: state.transactions,
    });
  }

  // Users
  if (method === 'GET' && p === '/users') {
    return mockUsersApi.list();
  }
  if (method === 'GET' && p === '/users/lookup') {
    return mockUsersApi.listForLookup(qs.forRecipient);
  }
  if (method === 'GET' && p.startsWith('/users/') && p.split('/').length === 3) {
    const id = p.slice('/users/'.length);
    const u = mockUsersApi.list().find((x) => x.id === id);
    if (!u) throw err('NOT_FOUND', 'User not found');
    return u;
  }
  if (method === 'POST' && p === '/users') {
    const b = body as { email?: string; name?: string; password?: string; roleNames?: string[] };
    if (!b.email || !b.name || !b.password || !b.roleNames?.length) {
      throw err('VALIDATION_ERROR', 'Email, name, password, and at least one role are required');
    }
    return mockUsersApi.create(b as { email: string; name: string; password: string; roleNames: string[] });
  }
  if (method === 'POST' && /^\/users\/[^/]+\/password$/.test(p)) {
    const id = p.split('/')[2]!;
    if (!mockUsersApi.list().some((x) => x.id === id)) throw err('NOT_FOUND', 'User not found');
    return { id, mustChangePassword: true };
  }
  if (method === 'PATCH' && p.startsWith('/users/') && p.split('/').length === 3) {
    const id = p.slice('/users/'.length);
    const b = body as { name?: string; active?: boolean; roleNames?: string[] };
    return mockUsersApi.update(id, b);
  }

  // Backups (ADR-037): a browser-only demo has no database to back up.
  if (method === 'GET' && p === '/backups/status') {
    return { backup: { state: 'NONE', lastSuccessAt: null, lastRun: null }, restoreTest: { state: 'NONE', lastSuccessAt: null, lastRun: null }, recent: [] };
  }
  // The daily stock check (ADR-047): the demo's figures always add up.
  if (method === 'GET' && p === '/stock-reconciliation/status') {
    const at = new Date().toISOString();
    // Counted as the server's check counts them: every stock line, and every
    // issue that is not itself a reversal.
    const issues = state.transactions.filter((t) => t.type === 'ISSUE' && !t.reversesId).length;
    return { state: 'OK', lastRun: { status: 'OK', startedAt: at, finishedAt: at, balances: computeStockLines().length, issues, problemCount: 0, problems: [], detail: null } };
  }

  // ── Settings ───────────────────────────────────────────────────────────
  if (method === 'GET' && p === '/settings') {
    return Object.values(MOCK_SETTINGS);
  }
  // As the server (system audit F5): the demo's recipients aren't linked to accounts, so nobody issues to themselves.
  if (method === 'GET' && p === '/reports/self-issued') return { days: 30, slips: [] };
  if (method === 'GET' && p === '/settings/values') {
    // `p` is the path with the query string already stripped (see
    // `route()` above). Parse the query from the original `path`
    // argument so the comma-separated `keys` parameter is honoured.
    const q = parseQuery(path);
    const keys = (q['keys'] ?? '').split(',').map((k) => k.trim()).filter(Boolean);
    const out: Record<string, unknown> = {};
    for (const k of keys) {
      const row = MOCK_SETTINGS[k];
      if (row) out[k] = row.value;
    }
    return out;
  }
  // As the server (system audit C10): what resetting one section would change.
  if (method === 'GET' && p.startsWith('/settings/reset-preview')) {
    const category = parseQuery(p)['category'];
    const defs = Object.values(MOCK_SETTINGS).filter((d) => d.category === category && d.isEditable !== false);
    if (defs.length === 0) throw err('NOT_FOUND', 'Settings section not found');
    return defs.filter((d) => JSON.stringify(d.value) !== JSON.stringify(d.defaultValue))
      .map((d) => ({ key: d.key, description: d.description, from: d.value, to: d.defaultValue }));
  }
  if (method === 'GET' && p.startsWith('/settings/')) {
    const key = p.slice('/settings/'.length);
    if (key in MOCK_SETTINGS) return MOCK_SETTINGS[key];
    throw err('NOT_FOUND', 'Setting not found');
  }
  if (method === 'PUT' && p.startsWith('/settings/') && p !== '/settings/reset') {
    const key = p.slice('/settings/'.length);
    const def = MOCK_SETTINGS[key];
    if (!def) throw err('NOT_FOUND', 'Setting not found');
    const b = body as { value: unknown; reason?: string };
    const validated = validateMockSetting(key, b.value);
    if (validated.error) throw err('VALIDATION_ERROR', validated.error);
    const why = mockSwitchOffReason(key, def.value, validated.value, b.reason);
    const before = { value: def.value };
    def.value = validated.value;
    def.updatedAt = new Date().toISOString();
    def.updatedById = 'u-admin';
    MOCK_AUDIT.unshift({ id: nextId('audit'), action: 'SETTING_UPDATE', entityType: 'Setting', entityId: key, before, after: { value: def.value, ...(why ? { reason: why } : {}) }, createdAt: new Date().toISOString(), actorId: 'user-1' });
    return def;
  }
  if (method === 'PATCH' && p === '/settings') {
    const b = body as { updates: Record<string, unknown>; reason?: string };
    if (!b?.updates || typeof b.updates !== 'object') throw err('VALIDATION_ERROR', 'updates is required');
    // Checked for every key first, so a refusal changes nothing, as the server's transaction.
    for (const [key, raw] of Object.entries(b.updates)) {
      const def = MOCK_SETTINGS[key];
      if (def) mockSwitchOffReason(key, def.value, validateMockSetting(key, raw).value, b.reason);
    }
    const out: MockSetting[] = [];
    for (const [key, raw] of Object.entries(b.updates)) {
      const def = MOCK_SETTINGS[key];
      if (!def) throw err('NOT_FOUND', `Setting ${key} not found`);
      const validated = validateMockSetting(key, raw);
      if (validated.error) throw err('VALIDATION_ERROR', `${key}: ${validated.error}`);
      const why = mockSwitchOffReason(key, def.value, validated.value, b.reason);
      const before = { value: def.value };
      def.value = validated.value;
      def.updatedAt = new Date().toISOString();
      def.updatedById = 'u-admin';
      MOCK_AUDIT.unshift({ id: nextId('audit'), action: 'SETTING_BULK_UPDATE', entityType: 'Setting', entityId: key, before, after: { value: def.value, ...(why ? { reason: why } : {}) }, createdAt: new Date().toISOString(), actorId: 'user-1' });
      out.push({ ...def });
    }
    return out;
  }
  // One section at a time, as the server (system audit C10).
  if (method === 'POST' && p === '/settings/reset') {
    const category = (body as { category?: string } | undefined)?.category;
    const defs = Object.values(MOCK_SETTINGS).filter((d) => d.category === category && d.isEditable !== false);
    if (!category || defs.length === 0) throw err('VALIDATION_ERROR', 'Name the settings section to reset');
    const changed = defs.filter((d) => JSON.stringify(d.value) !== JSON.stringify(d.defaultValue));
    for (const def of changed) {
      def.value = def.defaultValue;
      def.updatedAt = new Date().toISOString();
      def.updatedById = 'u-admin';
      MOCK_AUDIT.unshift({ id: nextId('audit'), action: 'SETTING_RESET', entityType: 'Setting', entityId: def.key, before: { value: def.value }, after: { value: def.value, reset: true, section: category }, createdAt: new Date().toISOString(), actorId: 'user-1' });
    }
    return changed;
  }

  // ── Audit log ─────────────────────────────────────────────────────────
  if (method === 'GET' && p === '/activity') return listActivity(qs);
  if (method === 'GET' && p === '/activity/actors') {
    const ids = new Set(MOCK_AUDIT.filter((a) => ACTIVITY_TYPES.includes(a.entityType)).map((a) => a.actorId));
    return mockUsers.filter((u) => ids.has(u.id)).map((u) => ({ id: u.id, name: u.name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (method === 'GET' && p.startsWith('/audit')) {
    const q = parseQuery(p);
    const entityType = q['entityType'];
    const limit = Number(q['limit'] ?? 100);
    return MOCK_AUDIT.filter((a) => !entityType || a.entityType === entityType).slice(0, limit);
  }

  throw err('NOT_FOUND', `Mock route not implemented: ${method} ${p}`);
}

// ── Mock settings catalog ────────────────────────────────────────────────
type MockSettingType = 'string' | 'number' | 'boolean' | 'enum';
interface MockSetting {
  key: string;
  value: unknown;
  defaultValue: unknown;
  type: MockSettingType;
  category: string;
  description: string;
  isEditable: boolean;
  enumOptions: string[] | null;
  updatedAt: string;
  updatedById: string | null;
}

function buildMockSettings(): Record<string, MockSetting> {
  const now = new Date().toISOString();
  const row = (key: string, value: unknown, type: MockSettingType, category: string, description: string, enumOptions: string[] | null = null): MockSetting => ({
    key, value, defaultValue: value, type, category, description, isEditable: true, enumOptions, updatedAt: now, updatedById: null,
  });
  return {
    'general.companyName': row('general.companyName', 'Afrinov', 'string', 'general', 'Company or organisation name shown across the application.'),
    'general.defaultCurrency': row('general.defaultCurrency', 'ZAR', 'enum', 'general', 'Default currency for monetary values.', ['ZAR', 'USD', 'EUR', 'GBP']),
    'general.defaultLandingPage': row('general.defaultLandingPage', 'by-role', 'enum', 'general', 'Where to go after sign-in. "By role" sends technicians to Issue stock and everyone else to the Dashboard.', ['by-role', 'dashboard', 'inventory', 'issue-stock', 'receive-stock', 'low-stock', 'movements', 'purchase-orders']),

    'inventory.urgentBelowPercent': row('inventory.urgentBelowPercent', 20, 'number', 'inventory', 'An item is URGENT when its stock on hand is below this percentage of its Required Stock.'),
    'inventory.toolOverdueDays': row('inventory.toolOverdueDays', 7, 'number', 'inventory', 'Default tool loan period, in days: a tool checked out is due back this many days later unless another due date is set at check-out. Older loans with no due date fall due this many days after they went out.'),
    'inventory.toolMaxLoanDays': row('inventory.toolMaxLoanDays', 30, 'number', 'inventory', 'The longest a tool may be lent for, in days from check-out, extensions included. Only an administrator can set a later due date.'),
    'inventory.toolEscalateDays': row('inventory.toolEscalateDays', 14, 'number', 'inventory', 'A tool this many days past its due date needs a decision: check it in, extend the loan or write it off as lost. Flagged on the Tools page and the Dashboard.'),
    'inventory.receiptConfirmation': row('inventory.receiptConfirmation', 'ask', 'enum', 'inventory', 'Whether the person collecting stock or tools confirms they took it. Off: no hand-over step. Ask: the hand-over step opens after each issue and check-out, and can be skipped. Required: skipping needs a reason, and slips not confirmed are counted on the Dashboard.', ['off', 'ask', 'require']),
    'inventory.receiptPinTries': row('inventory.receiptPinTries', 5, 'number', 'inventory', 'Wrong PIN tries before a counter PIN locks. A store controller unlocks it on Recipients.'),
    'inventory.receiptImageKeepMonths': row('inventory.receiptImageKeepMonths', 24, 'number', 'inventory', 'How long signatures and photos of signed slips are kept, in months: at least 24, or 0 to keep them always. After that the image is removed and the record that the slip was signed stays.'),
    'inventory.toolOverdueCheckout': row('inventory.toolOverdueCheckout', 'warn', 'enum', 'inventory', 'Lending more tools to someone who has an overdue tool. Warn: the tools can still be lent, with a reason. Block: the overdue tools must be checked in or extended first.', ['warn', 'block-contractors', 'block']),
    'inventory.warningBelowPercent': row('inventory.warningBelowPercent', 40, 'number', 'inventory', 'An item is WARNING when its stock on hand is below this percentage of its Required Stock (and not URGENT).'),
    'inventory.defaultUnitOfMeasure': row('inventory.defaultUnitOfMeasure', 'each', 'string', 'inventory', 'The unit a new material starts on. It can be changed on each material.'),
    // Off by default in the demo: its one user asked for every request, so could only ever withdraw one.
    // Switched on, adjustments and lost tools over the limit wait, as on the server.
    'purchaseOrders.overDeliveryPercent': row('purchaseOrders.overDeliveryPercent', 0, 'number', 'purchase_orders', 'How far a delivery may go over the quantity ordered on a line, as a percentage of it: at 5, 105 of 100 can be received, with a reason. 0: never more than was ordered.'),
    'inventory.blindCounts': row('inventory.blindCounts', false, 'boolean', 'inventory', 'When on, the count sheet shows no system quantities: the counter types what is on the shelf without seeing the book figure. A line whose stock moves after the sheet is opened is held back for a recount.'),
    'inventory.requireWriteOffApproval': row('inventory.requireWriteOffApproval', false, 'boolean', 'inventory', 'When on, adjustments and write-offs worth more than the limit below wait for someone other than whoever asked for them to approve them. When off, every adjustment posts at once.'),
    'inventory.writeOffApprovalAbove': row('inventory.writeOffApprovalAbove', 1000, 'number', 'inventory', "Adjustments and write-offs worth more than this, in rand at the item's unit cost, wait for someone else to approve them before stock moves. An item with no unit cost always waits. 0: every adjustment waits."),
    'inventory.projectReceivingLocationId': row('inventory.projectReceivingLocationId', '', 'string', 'inventory', 'Where project deliveries are booked on Receive stock, such as the workshop floor: project material is not shelved, it is issued from there. Leave blank to choose a location on each delivery.'),
    'inventory.enableStockAlerts': row('inventory.enableStockAlerts', true, 'boolean', 'inventory', 'Show stock status (URGENT, WARNING, OK) and list items that need re-ordering.'),

    'purchaseOrders.directorApprovalFrom': row('purchaseOrders.directorApprovalFrom', 200000, 'number', 'purchase_orders', 'From this value, in rand excluding VAT, a project order needs the Director as well as the Procurement Manager.'),
    'purchaseOrders.exchangeRateUSD': row('purchaseOrders.exchangeRateUSD', 0, 'number', 'purchase_orders', 'Rand per US dollar, to work out who signs an order in USD. An order keeps the rate it was submitted with.'),
    'purchaseOrders.exchangeRateEUR': row('purchaseOrders.exchangeRateEUR', 0, 'number', 'purchase_orders', 'Rand per euro, to work out who signs an order in EUR. An order keeps the rate it was submitted with.'),
    'purchaseOrders.exchangeRateGBP': row('purchaseOrders.exchangeRateGBP', 0, 'number', 'purchase_orders', 'Rand per pound, to work out who signs an order in GBP. An order keeps the rate it was submitted with.'),
    'purchaseOrders.requireApprovalBeforeProcessing': row('purchaseOrders.requireApprovalBeforeProcessing', true, 'boolean', 'purchase_orders', 'When on, submission routes through PENDING_APPROVAL; when off, submission auto-approves.'),
    'purchaseOrders.allowCancellation': row('purchaseOrders.allowCancellation', true, 'boolean', 'purchase_orders', 'Allow cancelling purchase orders once submitted, before delivery. With this off, only a draft that was never approved can be cancelled.'),
    'purchaseOrders.allowEditAfterApproval': row('purchaseOrders.allowEditAfterApproval', true, 'boolean', 'purchase_orders', 'Allow editing a purchase order once it has been approved.'),
    'purchaseOrders.deliveryTo': row('purchaseOrders.deliveryTo', 'Afrinov (PTY) Ltd', 'string', 'purchase_orders', 'Who goods are delivered to, on new purchase orders.'),
    'purchaseOrders.deliveryAddress': row('purchaseOrders.deliveryAddress', '10 Lime Street, Icon Industrial Park\nSunderland Ridge, Centurion 0157', 'string', 'purchase_orders', 'Delivery address on new purchase orders. One line per address line.'),
    'purchaseOrders.deliveryCountry': row('purchaseOrders.deliveryCountry', 'South Africa', 'string', 'purchase_orders', 'Delivery country on new purchase orders.'),
    'purchaseOrders.deliveryContactName': row('purchaseOrders.deliveryContactName', '', 'string', 'purchase_orders', 'Who receives deliveries at the delivery address, on new purchase orders.'),
    'purchaseOrders.deliveryContactPhone': row('purchaseOrders.deliveryContactPhone', '', 'string', 'purchase_orders', 'Phone number for that person.'),
    'purchaseOrders.firstNumber': row('purchaseOrders.firstNumber', 1, 'number', 'purchase_orders', 'The first AFRI number the app issues: set it to one past the last purchase order number issued from the workbook. The app always continues after the highest AFRI number it has issued.'),
    'purchaseOrders.companyVatNumber': row('purchaseOrders.companyVatNumber', '4010288142', 'string', 'purchase_orders', "Afrinov's VAT number, printed on every purchase order."),
    'purchaseOrders.terms': row('purchaseOrders.terms', 'The Supplier shall deliver all Goods and/or Services by the Purchase Order delivery date and notify the Purchaser in writing within 24 hours of any actual or anticipated delay.', 'string', 'purchase_orders', 'TERMS printed on every purchase order. Each order keeps the wording it was approved with. Leave blank to leave it off.'),
    'purchaseOrders.latePenalty': row('purchaseOrders.latePenalty', 'Late delivery will incur a penalty of 2% of the contract price per week (or part thereof), up to a maximum of 10%.', 'string', 'purchase_orders', 'The late delivery penalty, printed in bold at the end of TERMS, only on orders where penalties apply.'),
    'purchaseOrders.documentation': row('purchaseOrders.documentation', 'Provide Material Certificates and Material Data Sheets where applicable.', 'string', 'purchase_orders', 'DOCUMENTATION the supplier must provide, printed on every purchase order. Leave blank to leave it off.'),
    'purchaseOrders.invoicing': row('purchaseOrders.invoicing', 'The Purchaser may withhold payment for late delivery, missing documentation, or defective/non-conforming Goods or Services.', 'string', 'purchase_orders', 'INVOICING & PAYMENT printed on every purchase order, followed by where invoices are submitted. Leave blank to leave it off.'),
    'purchaseOrders.invoiceEmail': row('purchaseOrders.invoiceEmail', 'accounts@afrinov.co.za', 'string', 'purchase_orders', 'Where suppliers submit invoices, printed at the end of INVOICING & PAYMENT.'),
    'purchaseOrders.codeOfConduct': row('purchaseOrders.codeOfConduct', '', 'string', 'purchase_orders', 'The supplier code of conduct printed on every purchase order. Leave blank to leave it off.'),
    'purchaseOrders.rfqInstructions': row('purchaseOrders.rfqInstructions', 'Fill in the UNIT PRICE and SUBTOTAL for each line as per the headings below, and save as PDF. All files to be returned as PDF, quoting the RFQ number.', 'string', 'purchase_orders', 'Instructions printed on every request for quotation, telling suppliers how to quote. Leave blank to leave them off.'),
    'purchaseOrders.rfqQuoteEmail': row('purchaseOrders.rfqQuoteEmail', '', 'string', 'purchase_orders', 'Where suppliers return their quotations, printed under the instructions on every request for quotation. Leave blank to leave it off.'),
    'purchaseOrders.quotationNotes': row('purchaseOrders.quotationNotes', 'Orders to be made out to Afrinov (Pty) Ltd.', 'string', 'purchase_orders', 'The Notes printed in bold on every quotation to a client, under the prices. Leave blank to leave them off.'),
    'purchaseOrders.quotationLetterhead': row('purchaseOrders.quotationLetterhead', 'Afrinov (Pty) Ltd\nUnit 9 & 11, 546 Constantia Office Park, 16th Road, Randjespark, Midrand, 1685, South Africa\nT +27 11 077 8670 · admin@afrinov.co.za · www.afrinov.co.za\nRegistration no: 2017/009478/07 · VAT Registration No: 4010288142', 'string', 'purchase_orders', 'The company details printed at the foot of every quotation to a client: address, phone, email, website, registration and VAT numbers, one to a line.'),
    'purchaseOrders.vatRate': row('purchaseOrders.vatRate', 15, 'number', 'purchase_orders', 'VAT rate, in percent, on new purchase orders to rand suppliers. Orders to suppliers in other currencies start at 0%. Either can be changed on the order.'),

    'appearance.theme': row('appearance.theme', 'light', 'enum', 'appearance', 'Default visual theme when no browser preference is saved.', ['system', 'light', 'dark']),
    'appearance.density': row('appearance.density', 'comfortable', 'enum', 'appearance', 'Default table density.', ['comfortable', 'compact']),

    'security.sessionTimeoutMinutes': row('security.sessionTimeoutMinutes', 60, 'number', 'security', 'Minutes without activity before someone is signed out. A minute before, the screen offers to keep them signed in. A sign-in also ends 12 hours after it began, however active.'),

    // Job tracking (ADR-032), as the server's settings catalog.
    'projects.stepTemplates': row('projects.stepTemplates', [
      'Workshop job: Kick-off, Engineering, Procurement, Manufacturing, FAT, Packaging, Data Pack, Delivery, Postmortem, Closure',
      'Site job: Kick-off, Site induction and safety file, Engineering, Procurement, Manufacturing, FAT, Delivery, Site installation, Commissioning, Postmortem, Closure',
      'Buy and deliver: Kick-off, Procurement, Packaging, Data Pack, Delivery, Closure',
      'Maintenance visit: Site induction and safety file, Site inspection, Oil testing, Site report, Closure',
    ].join('\n'), 'string', 'projects', "The step lists a new schedule can start from, one per line: the template's name, a colon, then its steps separated by commas. A schedule's steps can be changed after it starts from one."),
    'projects.closedDays': row('projects.closedDays', '', 'string', 'projects', 'Days the business is closed, such as public holidays and shutdowns, one per line as YYYY-MM-DD with an optional note after it. Weekends are always left out. Durations and lateness are counted in working days.'),
  };
}

const MOCK_SETTINGS: Record<string, MockSetting> = buildMockSettings();
const MOCK_AUDIT: Array<{ id: string; action: string; entityType: string; entityId: string; before: unknown; after: unknown; createdAt: string; actorId: string | null }> = [];
/** Full count sheets (stock_count_lines): every item counted, with what the system had. */
const MOCK_COUNT_LINES: Array<{ countId: string; materialId: string; expected: number; counted: number; note: string | null }> = [];

function validateMockSetting(key: string, raw: unknown): { value?: unknown; error?: string } {
  const def = MOCK_SETTINGS[key];
  if (!def) return { error: 'Unknown setting' };
  switch (def.type) {
    case 'string': {
      if (typeof raw !== 'string') return { error: 'Must be text' };
      const v = raw.trim();
      if (key === 'general.companyName' && v.length < 1) return { error: 'Company name is required' };
      // As the server: the project receiving location must be an active location (Qodo, PR #146).
      if (key === 'inventory.projectReceivingLocationId' && v !== '' && !state.locations.some((l) => l.id === v && l.active)) {
        return { error: 'Choose an active location for project deliveries.' };
      }
      // As the server: the default unit is a unit on the list, kept under its code.
      if (key === 'inventory.defaultUnitOfMeasure') {
        try { return { value: mockUnitCode(v) }; } catch (e) { return { error: (e as { message: string }).message }; }
      }
      if (v.length > 500) return { error: 'Must be at most 500 characters' };
      return { value: v };
    }
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return { error: 'Must be a number' };
      // As the server: an exchange rate has decimals, and the Director's threshold may have cents.
      const decimal = key.startsWith('purchaseOrders.exchangeRate') || key === 'purchaseOrders.directorApprovalFrom';
      if (!decimal && !Number.isInteger(n)) return { error: 'Must be a whole number' };
      return { value: n };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { value: raw };
      if (raw === 'true') return { value: true };
      if (raw === 'false') return { value: false };
      return { error: 'Must be true or false' };
    }
    case 'enum': {
      if (typeof raw !== 'string' || !raw) return { error: 'Selection is required' };
      if (!def.enumOptions?.includes(raw)) return { error: 'Selected value is not supported' };
      return { value: raw };
    }
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function parseQuery(path: string): Record<string, string> {
  const i = path.indexOf('?');
  if (i < 0) return {};
  const out: Record<string, string> = {};
  for (const part of path.slice(i + 1).split('&')) {
    const [k, v] = part.split('=');
    if (k) out[decodeURIComponent(k)] = decodeURIComponent(v ?? '');
  }
  return out;
}

function toArr(v: string | undefined): string[] {
  if (!v) return [];
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

function parseMockReportQuery(qs: Record<string, string>): MockReportQuery {
  const range = (qs['range'] ?? 'ALL') as MockReportQuery['range'];
  const stockStatus = (qs['stockStatus'] ?? 'ALL') as MockReportQuery['stockStatus'];
  const itemStatus = (qs['itemStatus'] ?? 'ACTIVE') as MockReportQuery['itemStatus'];
  const movementType = qs['movementType'] as MockReportQuery['movementType'] | undefined;
  return {
    range,
    from: qs['from'] || undefined,
    to: qs['to'] || undefined,
    category: toArr(qs['category']),
    locationId: toArr(qs['locationId']),
    supplierId: toArr(qs['supplierId']),
    materialId: toArr(qs['materialId']),
    stockStatus,
    itemStatus,
    search: qs['search'] || undefined,
    movementType,
    page: qs['page'] ? Math.max(1, Number(qs['page'])) : 1,
    pageSize: qs['pageSize'] ? Math.min(1000, Math.max(1, Number(qs['pageSize']))) : 200,
  };
}

function devUser(): MockUser {
  return {
    id: 'user-1',
    email: 'admin@afrinov.local',
    name: 'System Administrator (dev)',
    roles: ['ADMIN', 'STORE_CONTROLLER', 'PROCUREMENT', 'APPROVER', 'TECHNICIAN', 'VIEWER', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'SALES', 'QUALITY_ENGINEER', 'TIMEKEEPER', 'SUPERVISOR'],
  };
}

// Mirrors InventoryService.issue: one recipient (required), an optional
// project, several lines; all-or-nothing, with repeated items checked as one total.
interface IssueBody {
  recipientId?: string;
  projectNumber?: string;
  /** Each line takes Stores stock, or the stock held for the issue's project. */
  lines?: Array<{ materialId: string; locationId: string; quantity: number; heldForProject?: string | null }>;
}
/** As the server (system audit A8): the most an order line may receive in all; whole extra units of a counted item (F06-1). */
function mockMostReceivable(orderedQty: number, materialId: string): number {
  const pct = Math.min(Math.max(Number(MOCK_SETTINGS['purchaseOrders.overDeliveryPercent']?.value) || 0, 0), 100);
  const unit = state.materials.find((m) => m.id === materialId)?.unitOfMeasure;
  return mostReceivable(orderedQty, pct / 100, unitKindOf(MOCK_UNITS, unit));
}

/** As the server (system audit A6, A7): an order line received less, the order owing it again. */
function mockLowerReceived(purchaseOrderId: string, lineId: string, quantity: number): void {
  const po = state.purchaseOrders.find((p) => p.id === purchaseOrderId);
  const pol = po?.lines.find((l) => l.id === lineId);
  if (!po || !pol) return;
  pol.receivedQty = String(Math.max(Number(pol.receivedQty) - quantity, 0));
  if (po.status === 'RECEIVED' || po.status === 'PARTIALLY_RECEIVED') {
    const allFully = po.lines.every((l) => Number(l.receivedQty) >= Number(l.orderedQty));
    const anyReceived = po.lines.some((l) => Number(l.receivedQty) > 0);
    po.status = allFully ? 'RECEIVED' : anyReceived ? 'PARTIALLY_RECEIVED' : 'APPROVED';
  }
}

/** As the server (system audit A6): goods sent back to the supplier against a receipt line. */
function handleSupplierReturn(grId: string, lineId: string, b: { quantity?: number; reason?: string; supplierReference?: string }) {
  const gr = state.goodsReceipts.find((g) => g.id === grId);
  if (!gr) throw err('NOT_FOUND', 'Goods receipt not found');
  const line = gr.lines.find((l) => l.id === lineId);
  if (!line) throw err('NOT_FOUND', 'Goods receipt line not found');
  if (gr.status !== 'POSTED') throw err('INVALID_STATE', 'Only a posted receipt has goods to send back.');
  const reason = b.reason?.trim();
  if (!reason) throw err('VALIDATION_ERROR', 'Say why the goods go back to the supplier.');
  const qty = Number(b.quantity);
  if (!(qty > 0)) throw err('VALIDATION_ERROR', 'Return quantity must be positive');
  if (line.transactionId && state.transactions.some((t) => t.reversesId === line.transactionId)) throw err('INVALID_STATE', 'This receipt line was reversed: there is nothing on it to send back.');
  const returnable = Number(line.quantity) - (line.returned ?? 0);
  if (qty > returnable + 0.00005) throw err('VALIDATION_ERROR', `Only ${returnable} of this line can go back: the rest went back already.`);
  const heldForProject = state.purchaseOrders.find((p) => p.id === gr.purchaseOrderId)?.projectNumber ?? null;
  const balance = getBalance(line.materialId, line.locationId, heldForProject);
  if (balance < qty) throw err('INSUFFICIENT_BALANCE', `Cannot send back ${qty}: only ${balance} in stock there.`);
  const reference = b.supplierReference?.trim();
  const transactionId = nextId('t');
  state.transactions.push({
    id: transactionId, postedAt: new Date().toISOString(), type: 'RETURN_TO_SUPPLIER', materialId: line.materialId, locationId: line.locationId,
    heldForProject: heldForProject ?? undefined, quantity: String(-qty), actorId: 'user-1',
    reasonNote: reference ? `${reason} (supplier ref. ${reference})` : reason, referenceType: 'GoodsReceipt', referenceId: gr.id,
  });
  line.returned = (line.returned ?? 0) + qty;
  if (gr.purchaseOrderId && line.purchaseOrderLineId) mockLowerReceived(gr.purchaseOrderId, line.purchaseOrderLineId, qty);
  return { id: nextId('sr'), transactionId, orderStatus: state.purchaseOrders.find((p) => p.id === gr.purchaseOrderId)?.status ?? null };
}

/** Posts a goods receipt into stock and credits its order's lines. */
function handleReceiptPost(gr: MockGoodsReceipt): void {
  // As the server: a delivery against a project order is held for its project.
  const heldForProject = state.purchaseOrders.find((p) => p.id === gr.purchaseOrderId)?.projectNumber ?? undefined;
  // Post Receipt transactions and update PO receivedQty.
  for (const line of gr.lines) {
    line.transactionId = nextId('t');
    state.transactions.push({
      id: line.transactionId,
      postedAt: new Date().toISOString(),
      type: 'RECEIPT',
      materialId: line.materialId,
      locationId: line.locationId,
      quantity: String(Number(line.quantity)),
      actorId: 'user-1',
      referenceType: 'GoodsReceipt',
      referenceId: gr.id,
      heldForProject,
    });
    if (line.purchaseOrderLineId) {
      const po = state.purchaseOrders.find((p) => p.id === gr.purchaseOrderId);
      const pol = po?.lines.find((l) => l.id === line.purchaseOrderLineId);
      if (pol) {
        const orderedQty = Number(pol.orderedQty);
        const alreadyReceived = Number(pol.receivedQty);
        const receiving = Number(line.quantity);
        const projected = alreadyReceived + receiving;
        if (projected > mockMostReceivable(orderedQty, pol.materialId) + 0.00005 || (projected > orderedQty && !line.overDeliveryReason)) {
          throw err('VALIDATION_ERROR', `Receiving ${receiving} would exceed the ordered quantity of ${orderedQty} for this line.`);
        }
        pol.receivedQty = String(projected);
      }
    }
  }
  gr.status = 'POSTED';
  if (gr.purchaseOrderId) {
    const po = state.purchaseOrders.find((p) => p.id === gr.purchaseOrderId);
    if (po) {
      const before = { status: po.status };
      const allFully = po.lines.every((l) => Number(l.receivedQty) >= Number(l.orderedQty));
      const anyReceived = po.lines.some((l) => Number(l.receivedQty) > 0);
      if (allFully || anyReceived) po.status = allFully ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
      po.history = po.history ?? [];
      po.history.push({ id: nextId('audit'), action: 'PO_GOODS_RECEIVED', actorId: 'u-admin', before, after: { status: po.status, goodsReceiptId: gr.id, goodsReceiptNumber: gr.number }, createdAt: new Date().toISOString() });
    }
  }
}

function handleIssue(b: IssueBody): { issueId: string; transactionIds: string[] } {
  if (!b.recipientId) throw err('VALIDATION_ERROR', 'Choose who the stock is issued to');
  const lines = b.lines ?? [];
  if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one item to issue');
  if (lines.some((l) => !l.materialId || !l.locationId || !(l.quantity > 0))) throw err('VALIDATION_ERROR', 'Invalid issue payload');
  checkMockWholeUnits(lines);
  const recipient = state.recipients.find((x) => x.id === b.recipientId);
  if (!recipient) throw err('NOT_FOUND', 'Recipient not found');
  if (!recipient.active) throw err('VALIDATION_ERROR', 'Recipient is inactive');
  if (b.projectNumber) {
    const project = state.projects.find((x) => x.projectNumber === b.projectNumber);
    if (!project) throw err('NOT_FOUND', 'Project not found');
    if (project.status === 'COMPLETED' || project.status === 'CANCELLED') {
      throw err('VALIDATION_ERROR', `Project ${b.projectNumber} is ${project.status === 'COMPLETED' ? 'completed' : 'cancelled'}, so no more stock is issued to it.`);
    }
    if (project.active === false) throw err('VALIDATION_ERROR', 'Project is inactive');
  }
  // As the server (ADR-043): a project issue takes only the project's own stock,
  // and an issue with no project only Stores stock.
  for (const l of lines) {
    const sku = findMaterial(l.materialId)?.sku;
    if (b.projectNumber && l.heldForProject !== b.projectNumber) {
      throw err('VALIDATION_ERROR', l.heldForProject
        ? `${sku} at this location is held for project ${l.heldForProject}, so it can't be issued to project ${b.projectNumber}.`
        : `${sku} here is Stores stock, which isn't issued to a project. Issue it on its own, with no project.`);
    }
    if (!b.projectNumber && l.heldForProject) {
      throw err('VALIDATION_ERROR', `${sku} at this location is held for project ${l.heldForProject}: it is issued to that project, on the Workshop Manager's approval.`);
    }
  }
  const totals = new Map<string, { materialId: string; locationId: string; heldForProject: string | null; quantity: number }>();
  for (const l of lines) {
    const key = `${l.materialId}|${l.locationId}|${l.heldForProject ?? ''}`;
    const t = totals.get(key);
    if (t) t.quantity += l.quantity;
    else totals.set(key, { ...l, heldForProject: l.heldForProject ?? null });
  }
  for (const t of totals.values()) {
    const material = findMaterial(t.materialId);
    if (!material) throw err('NOT_FOUND', 'Material not found');
    if (material.category === 'TOOLS') throw err('VALIDATION_ERROR', `${material.sku} is a tool: check it out on the Tools page instead of issuing it`);
    if (!findLocation(t.locationId)) throw err('NOT_FOUND', 'Location not found');
    const balance = getBalance(t.materialId, t.locationId, t.heldForProject);
    if (balance < t.quantity) {
      throw err('INSUFFICIENT_BALANCE', `Cannot issue ${t.quantity} × ${material.sku}: only ${balance} available.`, {
        requested: t.quantity,
        available: balance,
      });
    }
  }
  // One slip, as InventoryService.issue: every line shares the issue id and the time.
  const postedAt = new Date().toISOString();
  const issueId = nextId('iss');
  return {
    issueId,
    transactionIds: lines.map((l) => {
      const id = nextId('t');
      state.transactions.push({
        id,
        issueId,
        postedAt,
        type: 'ISSUE',
        materialId: l.materialId,
        locationId: l.locationId,
        heldForProject: l.heldForProject ?? undefined,
        quantity: String(-l.quantity),
        actorId: 'user-1',
        recipientId: b.recipientId,
        projectNumber: b.projectNumber,
        referenceType: b.projectNumber ? 'Project' : undefined,
        referenceId: b.projectNumber,
      });
      return id;
    }),
  };
}

// Tool loans, as the backend's ToolLoanService: a check-out takes a tool off
// its location to a recipient (LOAN) until a due date, a check-in brings it
// back (LOAN_RETURN), and a lost tool comes back on paper and is written off
// (ADJUSTMENT, LOSS). A due date change gives a loan a later or earlier date;
// the most recent change wins.
interface ToolCheckOutBody {
  recipientId?: string; projectNumber?: string; note?: string; dueOn?: string; overrideReason?: string;
  lines?: Array<{ materialId: string; locationId: string; quantity: number }>;
}
interface ToolCheckInBody { lines?: Array<{ loanId: string; quantity: number; condition: 'GOOD' | 'DAMAGED' | 'LOST'; note?: string }> }
interface ToolDueDateBody { dueOn?: string; reason?: string }

const returnedOnLoan = (loanId: string) => state.transactions
  .filter((t) => t.type === 'LOAN_RETURN' && t.referenceType === 'ToolLoan' && t.referenceId === loanId)
  .reduce((a, t) => a + Number(t.quantity), 0);

const loanSetting = (key: string, fallback: number) => Number(MOCK_SETTINGS[`inventory.${key}`]?.value ?? fallback);
const utcDay = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000));
const daysFrom = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
const projectEndOf = (projectNumber?: string) => state.projects.find((p) => p.projectNumber === projectNumber)?.endDate?.slice(0, 10) ?? null;

/** A loan's due date changes, oldest first. */
const loanChanges = (loanId: string) => state.toolLoanExtensions
  .filter((e) => e.loanId === loanId)
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
/** The date agreed at check-out, else the default period after it went out. */
const agreedDueOn = (t: MockInventoryTransaction) => t.dueOn ?? plusDays(utcDay(t.postedAt), loanSetting('toolOverdueDays', 7));
/** When a loan was due at a moment: the most recent change made by then, else the agreed date. */
function loanDueOnAt(t: MockInventoryTransaction, at: string): string {
  return loanChanges(t.id).filter((e) => e.createdAt <= at).at(-1)?.dueOn ?? agreedDueOn(t);
}
/** When a loan is due now: its most recent change, else the agreed date. */
function loanDueOn(t: MockInventoryTransaction): string {
  return loanChanges(t.id).at(-1)?.dueOn ?? agreedDueOn(t);
}
/** The date a change replaced. */
function dueOnBefore(t: MockInventoryTransaction, changeId: string): string {
  const changes = loanChanges(t.id);
  const i = changes.findIndex((e) => e.id === changeId);
  return i > 0 ? changes[i - 1]!.dueOn : agreedDueOn(t);
}

function loanState(dueOn: string, today: string) {
  const daysLate = daysFrom(dueOn, today);
  const state = daysLate <= -2 ? 'ON_LOAN' as const : daysLate <= 0 ? 'DUE_SOON' as const
    : daysLate < loanSetting('toolEscalateDays', 14) ? 'OVERDUE' as const : 'NEEDS_DECISION' as const;
  return { daysLate, state, overdue: daysLate > 0 };
}

/** Why a due date is not allowed: before today, after the project ends, or past the longest loan. */
function dueOnProblem(dueOn: string, outDay: string, today: string, projectNumber?: string): string | null {
  if (dueOn < today) return 'The due date cannot be before today.';
  const end = projectEndOf(projectNumber);
  if (end && dueOn > end && dueOn > today) return `Project ${projectNumber} ends on ${end}, so the tool is due back by then. Move the project's end date to lend it for longer.`;
  const maxDays = loanSetting('toolMaxLoanDays', 30);
  const limit = plusDays(outDay, maxDays);
  if (dueOn > limit) return `A tool can be lent for at most ${maxDays} days, so it is due back by ${limit}. Only an administrator can set a later date.`;
  return null;
}

interface MockToolRepair { id: string; materialId: string; locationId: string; quantity: number; note: string | null; reportedAt: string; resolvedAt: string | null; resolution: 'REPAIRED' | 'WRITTEN_OFF' | null }

/** Held for repair of an item at a location, as the server counts it. */
function mockHeldAt(materialId: string, locationId: string): number {
  return state.toolRepairs.filter((r) => !r.resolvedAt && r.materialId === materialId && r.locationId === locationId).reduce((n, r) => n + r.quantity, 0);
}

/** As the server: an open repair, with no write-off of it waiting. */
function openMockRepair(id: string): MockToolRepair {
  const r = state.toolRepairs.find((x) => x.id === id);
  if (!r) throw err('NOT_FOUND', 'Tool repair not found');
  if (r.resolvedAt) throw err('INVALID_STATE', 'This repair was dealt with already. Refresh the page.');
  if (state.adjustmentRequests.some((q) => OPEN_MOCK_REQUEST(q) && q.referenceType === 'ToolRepair' && q.referenceId === id)) {
    throw err('INVALID_STATE', 'Writing it off waits for approval under Write-offs to approve. Approve or reject it there first.');
  }
  return r;
}

function handleToolRepaired(id: string): { id: string; resolution: 'REPAIRED' } {
  const r = openMockRepair(id);
  Object.assign(r, { resolvedAt: new Date().toISOString(), resolution: 'REPAIRED' });
  return { id, resolution: 'REPAIRED' };
}

function handleToolRepairWriteOff(id: string, b: { note?: string }) {
  const note = b.note?.trim();
  if (!note) throw err('VALIDATION_ERROR', 'Say why it can\'t be repaired.');
  const r = openMockRepair(id);
  const check = mockWriteOffCheck(r.materialId, r.quantity);
  if (check.needsApproval) {
    const requestId = requestMockAdjustment({
      materialId: r.materialId, locationId: r.locationId, heldForProject: null, quantity: String(-r.quantity), reasonCode: 'DAMAGE',
      reasonNote: note, recipientId: null, projectNumber: null, referenceType: 'ToolRepair', referenceId: id, value: check.value,
    });
    return { id, status: 'PENDING_APPROVAL' as const, requestId };
  }
  const transactionId = nextId('t');
  state.transactions.push({
    id: transactionId, postedAt: new Date().toISOString(), type: 'ADJUSTMENT', materialId: r.materialId, locationId: r.locationId, quantity: String(-r.quantity),
    actorId: 'user-1', reasonCode: 'DAMAGE', reasonNote: note, referenceType: 'ToolRepair', referenceId: id,
  });
  Object.assign(r, { resolvedAt: new Date().toISOString(), resolution: 'WRITTEN_OFF' });
  return { id, status: 'POSTED' as const, transactionId };
}

/** Tools each recipient still has out, and how much is overdue, unit by unit, from the Tools list (F20-3). */
function mockToolsOut(): Map<string, Array<{ unit: string; out: number; overdue: number }>> {
  const out = new Map<string, Array<{ unit: string; out: number; overdue: number }>>();
  for (const t of listTools()) {
    for (const l of t.loans) {
      if (!l.recipientId) continue;
      const units = out.get(l.recipientId) ?? [];
      const had = units.find((u) => u.unit === t.unitOfMeasure) ?? units[units.push({ unit: t.unitOfMeasure, out: 0, overdue: 0 }) - 1]!;
      had.out += Number(l.out);
      if (l.overdue) had.overdue += Number(l.out);
      out.set(l.recipientId, units);
    }
  }
  return out;
}

function listTools() {
  // As the server: in store means Stores stock.
  const balances = computeBalances().filter((b) => !b.heldForProject);
  return state.materials
    .filter((m) => m.category === 'TOOLS' && m.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((m) => {
      const locations = balances
        .filter((b) => b.materialId === m.id && b.quantity > 0)
        .map((b) => ({ locationId: b.locationId, locationName: findLocation(b.locationId)?.name ?? '—', quantity: String(b.quantity), heldForRepair: String(Math.min(mockHeldAt(m.id, b.locationId), b.quantity)) }))
        .sort((a, b) => a.locationName.localeCompare(b.locationName));
      const loans = state.transactions
        .filter((t) => t.type === 'LOAN' && t.materialId === m.id)
        .map((t) => ({ t, out: -Number(t.quantity) - returnedOnLoan(t.id) }))
        .filter(({ out }) => out > 0)
        .map(({ t, out }) => ({ t, out, daysOut: Math.floor((Date.now() - new Date(t.postedAt).getTime()) / 86_400_000) }))
        .map(({ t, out, daysOut }) => {
          const dueOn = loanDueOn(t);
          return {
            loanId: t.id, slipId: t.issueId ?? null, recipientId: t.recipientId ?? null,
            recipientName: state.recipients.find((r) => r.id === t.recipientId)?.name ?? null,
            recipientType: state.recipients.find((r) => r.id === t.recipientId)?.type ?? null,
            receipt: t.issueId ? mockReceiptOf(t.issueId) : null,
            projectNumber: t.projectNumber ?? null, locationId: t.locationId, locationName: findLocation(t.locationId)?.name ?? '—',
            quantity: String(-Number(t.quantity)), out: String(out), checkedOutAt: t.postedAt,
            // As the server: of those out, how many are waiting to be written off as lost, and of them sent back (ADR-045).
            lostWaiting: String(state.adjustmentRequests.filter((r) => OPEN_MOCK_REQUEST(r) && r.referenceType === 'ToolLoan' && r.referenceId === t.id).reduce((n, r) => n - Number(r.quantity), 0)),
            lostSentBack: String(state.adjustmentRequests.filter((r) => r.status === 'CHANGES_REQUESTED' && r.referenceType === 'ToolLoan' && r.referenceId === t.id).reduce((n, r) => n - Number(r.quantity), 0)),
            checkedOutBy: mockUsers.find((u) => u.id === t.actorId)?.name ?? 'Unknown', note: t.reasonNote ?? null,
            daysOut, dueOn, ...loanState(dueOn, utcDay(new Date())),
            extensions: loanChanges(t.id).map((e) => ({
              dueOn: e.dueOn, previousDueOn: dueOnBefore(t, e.id), reason: e.reason,
              extendedBy: mockUsers.find((u) => u.id === e.actorId)?.name ?? 'Unknown', extendedAt: e.createdAt,
            })),
          };
        });
      const inStore = locations.reduce((a, l) => a + Number(l.quantity), 0);
      const onLoan = loans.reduce((a, l) => a + Number(l.out), 0);
      const repairs = state.toolRepairs.filter((r) => !r.resolvedAt && r.materialId === m.id).map((r) => ({
        id: r.id, locationId: r.locationId, locationName: findLocation(r.locationId)?.name ?? '—', quantity: String(r.quantity), note: r.note,
        reportedAt: r.reportedAt, reportedBy: 'You (admin)',
        writeOffWaiting: state.adjustmentRequests.some((q) => OPEN_MOCK_REQUEST(q) && q.referenceType === 'ToolRepair' && q.referenceId === r.id),
        writeOffStatus: (state.adjustmentRequests.find((q) => OPEN_MOCK_REQUEST(q) && q.referenceType === 'ToolRepair' && q.referenceId === r.id)?.status ?? null) as 'PENDING' | 'CHANGES_REQUESTED' | null,
      }));
      return {
        materialId: m.id, sku: m.sku, name: m.name, serialNumber: m.serialNumber ?? null, unitOfMeasure: m.unitOfMeasure,
        inStore: String(inStore), heldForRepair: String(locations.reduce((a, l) => a + Number(l.heldForRepair), 0)),
        onLoan: String(onLoan), owned: String(inStore + onLoan), locations, loans, repairs,
      };
    });
}

function handleToolCheckOut(b: ToolCheckOutBody): { slipId: string; loanIds: string[]; dueOn: string } {
  if (!b.recipientId) throw err('VALIDATION_ERROR', 'Choose who the tools are checked out to');
  const lines = b.lines ?? [];
  if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one tool');
  if (lines.some((l) => !l.materialId || !l.locationId || !(l.quantity > 0))) throw err('VALIDATION_ERROR', 'Check-out quantity must be positive');
  const recipient = state.recipients.find((x) => x.id === b.recipientId);
  if (!recipient) throw err('NOT_FOUND', 'Recipient not found');
  if (!recipient.active) throw err('VALIDATION_ERROR', 'Recipient is inactive');
  const totals = new Map<string, { materialId: string; locationId: string; quantity: number }>();
  for (const l of lines) {
    const key = `${l.materialId}|${l.locationId}`;
    const t = totals.get(key);
    if (t) t.quantity += l.quantity;
    else totals.set(key, { ...l });
  }
  for (const t of totals.values()) {
    const material = findMaterial(t.materialId);
    if (!material) throw err('NOT_FOUND', 'Material not found');
    if (material.category !== 'TOOLS') throw err('VALIDATION_ERROR', `${material.sku} is not a tool; issue it on Issue stock instead`);
    const inStore = getBalance(t.materialId, t.locationId);
    // As the server (system audit B2): a tool held for repair isn't lent.
    const held = mockHeldAt(t.materialId, t.locationId);
    const free = Math.max(inStore - held, 0);
    if (free < t.quantity) {
      throw err('INSUFFICIENT_BALANCE', held > 0
        ? `Cannot check out ${t.quantity} × ${material.sku}: only ${free} can be lent there; ${held} ${held === 1 ? 'is' : 'are'} held for repair.`
        : `Cannot check out ${t.quantity} × ${material.sku}: only ${inStore} in store there.`);
    }
  }
  const postedAt = new Date().toISOString();
  const today = utcDay(postedAt);
  const end = projectEndOf(b.projectNumber);
  const period = plusDays(today, Math.min(loanSetting('toolOverdueDays', 7), loanSetting('toolMaxLoanDays', 30)));
  const dueOn = b.dueOn ?? (end && end < period ? (end < today ? today : end) : period);
  if (b.dueOn) {
    const problem = dueOnProblem(b.dueOn, today, today, b.projectNumber);
    if (problem) throw err('VALIDATION_ERROR', problem);
  }
  const overdue = state.transactions
    .filter((t) => t.type === 'LOAN' && t.recipientId === b.recipientId && -Number(t.quantity) - returnedOnLoan(t.id) > 0)
    .map((t) => ({ t, ...loanState(loanDueOn(t), today) }))
    .filter((o) => o.overdue)
    .sort((x, y) => y.daysLate - x.daysLate);
  if (overdue.length > 0) {
    const listed = overdue.map((o) => `${findMaterial(o.t.materialId)?.sku} ${findMaterial(o.t.materialId)?.name}, ${o.daysLate} day${o.daysLate === 1 ? '' : 's'} late`).join('; ');
    const has = `${recipient.name} has ${overdue.length} overdue tool${overdue.length === 1 ? '' : 's'}: ${listed}.`;
    const policy = MOCK_SETTINGS['inventory.toolOverdueCheckout']?.value ?? 'warn';
    const overdueLoans = overdue.map((o) => ({ loanId: o.t.id, daysLate: o.daysLate }));
    if (policy === 'block' || (policy === 'block-contractors' && recipient.type === 'CONTRACTOR')) {
      throw err('INVALID_STATE', `${has} Check ${overdue.length === 1 ? 'it' : 'them'} in or extend the loan before lending more.`, { overdueLoans });
    }
    if (!b.overrideReason?.trim()) throw err('VALIDATION_ERROR', `${has} Give a reason to lend more anyway.`, { overdueLoans, overrideReasonRequired: true });
  }
  const slipId = nextId('loan');
  const loanIds = lines.map((l) => {
    const id = nextId('t');
    state.transactions.push({
      id, issueId: slipId, postedAt, type: 'LOAN', materialId: l.materialId, locationId: l.locationId, quantity: String(-l.quantity),
      actorId: 'user-1', recipientId: b.recipientId, projectNumber: b.projectNumber, reasonNote: b.note?.trim() || undefined, dueOn,
      overdueOverrideReason: overdue.length > 0 ? b.overrideReason?.trim() : undefined,
    });
    return id;
  });
  return { slipId, loanIds, dueOn };
}

function handleToolDueDate(loanId: string, b: ToolDueDateBody): { loanId: string; dueOn: string; previousDueOn: string; extensionId: string } {
  const reason = b.reason?.trim();
  if (!b.dueOn || !reason) throw err('VALIDATION_ERROR', 'A new due date and a reason are required');
  const loan = state.transactions.find((t) => t.id === loanId);
  if (!loan) throw err('NOT_FOUND', 'Tool check-out not found');
  if (loan.type !== 'LOAN') throw err('INVALID_STATE', 'Only a tool check-out has a due date');
  if (!(-Number(loan.quantity) - returnedOnLoan(loanId) > 0)) throw err('INVALID_STATE', 'This check-out is all back already, so its due date cannot change');
  const current = loanDueOn(loan);
  if (b.dueOn === current) throw err('VALIDATION_ERROR', `The tool is already due back on ${current}.`);
  const problem = dueOnProblem(b.dueOn, utcDay(loan.postedAt), utcDay(new Date()), loan.projectNumber);
  if (problem) throw err('VALIDATION_ERROR', problem);
  const extensionId = nextId('ext');
  state.toolLoanExtensions.push({ id: extensionId, loanId, dueOn: b.dueOn, reason, actorId: 'user-1', createdAt: new Date().toISOString() });
  return { loanId, dueOn: b.dueOn, previousDueOn: current, extensionId };
}

type MockLoanEvent =
  | { kind: 'CHECKED_OUT'; at: string; by: string; quantity: string; dueOn: string; note: string | null; overdueOverrideReason: string | null }
  | { kind: 'DUE_DATE_CHANGED'; at: string; by: string; dueOn: string; previousDueOn: string; reason: string }
  | { kind: 'BECAME_OVERDUE'; at: string; dueOn: string }
  | { kind: 'CHECKED_IN'; at: string; by: string; quantity: string; condition: 'GOOD' | 'DAMAGED' | 'LOST'; note: string | null; dueOn: string; daysLate: number };

/** One loan from check-out to now, as GET /tools/loans/:id/history. */
function loanHistory(loanId: string) {
  const loan = state.transactions.find((t) => t.id === loanId);
  if (!loan || loan.type !== 'LOAN') throw err('NOT_FOUND', 'Tool check-out not found');
  const by = (actorId: string) => mockUsers.find((u) => u.id === actorId)?.name ?? 'Unknown';
  const lent = -Number(loan.quantity);
  const recorded: Array<{ at: string; out: number; event: MockLoanEvent }> = [
    { at: loan.postedAt, out: lent, event: { kind: 'CHECKED_OUT' as const, at: loan.postedAt, by: by(loan.actorId), quantity: String(lent), dueOn: agreedDueOn(loan), note: loan.reasonNote ?? null, overdueOverrideReason: loan.overdueOverrideReason ?? null } },
    ...loanChanges(loanId).map((c) => ({ at: c.createdAt, out: 0, event: { kind: 'DUE_DATE_CHANGED' as const, at: c.createdAt, by: by(c.actorId), dueOn: c.dueOn, previousDueOn: dueOnBefore(loan, c.id), reason: c.reason } })),
    ...state.transactions.filter((t) => t.type === 'LOAN_RETURN' && t.referenceType === 'ToolLoan' && t.referenceId === loanId).map((r) => {
      const dueOn = loanDueOnAt(loan, r.postedAt);
      const condition: 'GOOD' | 'DAMAGED' | 'LOST' = r.reasonCode === 'DAMAGE' ? 'DAMAGED' : r.reasonCode === 'LOSS' ? 'LOST' : 'GOOD';
      return {
        at: r.postedAt, out: -Number(r.quantity),
        event: { kind: 'CHECKED_IN' as const, at: r.postedAt, by: by(r.actorId), quantity: r.quantity, condition, note: r.reasonNote ?? null, dueOn, daysLate: daysFrom(dueOn, utcDay(r.postedAt)) },
      };
    }),
  ].sort((a, b) => a.at.localeCompare(b.at) || (a.event.kind === 'CHECKED_IN' ? 1 : 0) - (b.event.kind === 'CHECKED_IN' ? 1 : 0));
  // As the server: between one record and the next, a loan still out goes overdue the day after it is due.
  const events: MockLoanEvent[] = [];
  let out = 0;
  const now = new Date().toISOString();
  recorded.forEach((r, i) => {
    events.push(r.event);
    out += r.out;
    const due = loanDueOnAt(loan, r.at);
    const overdueFrom = `${plusDays(due, 1)}T00:00:00.000Z`;
    if (out > 0 && overdueFrom > r.at && overdueFrom <= (recorded[i + 1]?.at ?? now)) events.push({ kind: 'BECAME_OVERDUE', at: overdueFrom, dueOn: due });
  });
  const dueOn = loanDueOn(loan);
  const { state: loanNow, daysLate } = loanState(dueOn, utcDay(new Date()));
  return {
    loanId, materialId: loan.materialId, sku: findMaterial(loan.materialId)?.sku ?? '', name: findMaterial(loan.materialId)?.name ?? '',
    recipientName: state.recipients.find((r) => r.id === loan.recipientId)?.name ?? null, projectNumber: loan.projectNumber ?? null,
    locationName: findLocation(loan.locationId)?.name ?? '—', quantity: String(lent), out: String(out),
    dueOn, state: out > 0 ? loanNow : null, daysLate, events,
  };
}

function handleToolCheckIn(b: ToolCheckInBody): { returnIds: string[]; writeOffIds: string[]; writeOffRequestIds: string[]; heldLoanIds: string[] } {
  const lines = b.lines ?? [];
  if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one tool to check in');
  if (lines.some((l) => !(l.quantity > 0))) throw err('VALIDATION_ERROR', 'Check-in quantity must be positive');
  if (lines.some((l) => l.condition === 'LOST' && !l.note?.trim())) throw err('VALIDATION_ERROR', 'Say what happened to a lost tool');
  const asked = new Map<string, number>();
  for (const l of lines) {
    const loan = state.transactions.find((t) => t.id === l.loanId);
    if (!loan) throw err('NOT_FOUND', 'Tool check-out not found');
    if (loan.type !== 'LOAN') throw err('INVALID_STATE', 'Only a tool check-out can be checked in');
    asked.set(l.loanId, (asked.get(l.loanId) ?? 0) + l.quantity);
  }
  for (const [loanId, quantity] of asked) {
    const loan = state.transactions.find((t) => t.id === loanId)!;
    // As the server: a lost tool waiting for its write-off to be approved is still out, but not checked in again.
    const pending = state.adjustmentRequests.filter((r) => OPEN_MOCK_REQUEST(r) && r.referenceType === 'ToolLoan' && r.referenceId === loanId)
      .reduce((n, r) => n - Number(r.quantity), 0);
    const out = -Number(loan.quantity) - returnedOnLoan(loanId) - pending;
    if (quantity > out) throw err('VALIDATION_ERROR', `Cannot check in ${quantity} × ${findMaterial(loan.materialId)?.sku}: only ${out} still checked out.`);
  }
  const postedAt = new Date().toISOString();
  const returnIds: string[] = [];
  const writeOffIds: string[] = [];
  const writeOffRequestIds: string[] = [];
  const heldLoanIds: string[] = [];
  // As the server: whether lost tools wait is decided on all lost of a tool from one location.
  const lostTotal = new Map<string, number>();
  for (const l of lines) {
    if (l.condition !== 'LOST') continue;
    const loan = state.transactions.find((t) => t.id === l.loanId)!;
    lostTotal.set(`${loan.materialId}|${loan.locationId}`, (lostTotal.get(`${loan.materialId}|${loan.locationId}`) ?? 0) + l.quantity);
  }
  for (const l of lines) {
    const loan = state.transactions.find((t) => t.id === l.loanId)!;
    const note = l.note?.trim() || undefined;
    if (l.condition === 'LOST' && mockWriteOffCheck(loan.materialId, lostTotal.get(`${loan.materialId}|${loan.locationId}`)!).needsApproval) {
      heldLoanIds.push(loan.id);
      // Over the limit: it stays on loan until the write-off is approved.
      const who = state.recipients.find((r) => r.id === loan.recipientId)?.name ?? 'an unknown recipient';
      writeOffRequestIds.push(requestMockAdjustment({
        materialId: loan.materialId, locationId: loan.locationId, heldForProject: null, quantity: String(-l.quantity), reasonCode: 'LOSS',
        reasonNote: `Lost while checked out to ${who}: ${note}`, recipientId: loan.recipientId ?? null, projectNumber: loan.projectNumber ?? null,
        referenceType: 'ToolLoan', referenceId: loan.id, value: mockWriteOffCheck(loan.materialId, l.quantity).value,
      }));
      continue;
    }
    const back = nextId('t');
    state.transactions.push({
      id: back, postedAt, type: 'LOAN_RETURN', materialId: loan.materialId, locationId: loan.locationId, quantity: String(l.quantity),
      actorId: 'user-1', recipientId: loan.recipientId, projectNumber: loan.projectNumber,
      reasonCode: l.condition === 'DAMAGED' ? 'DAMAGE' : l.condition === 'LOST' ? 'LOSS' : undefined, reasonNote: note,
      referenceType: 'ToolLoan', referenceId: loan.id,
    });
    returnIds.push(back);
    if (l.condition === 'DAMAGED') {
      state.toolRepairs.push({ id: nextId('rep'), materialId: loan.materialId, locationId: loan.locationId, quantity: l.quantity, note: note ?? null, reportedAt: postedAt, resolvedAt: null, resolution: null });
    }
    if (l.condition === 'LOST') {
      const writeOff = nextId('t');
      const who = state.recipients.find((r) => r.id === loan.recipientId)?.name ?? 'an unknown recipient';
      state.transactions.push({
        id: writeOff, postedAt, type: 'ADJUSTMENT', materialId: loan.materialId, locationId: loan.locationId, quantity: String(-l.quantity),
        actorId: 'user-1', recipientId: loan.recipientId, projectNumber: loan.projectNumber, reasonCode: 'LOSS',
        reasonNote: `Lost while checked out to ${who}: ${note}`, referenceType: 'ToolLoan', referenceId: loan.id,
      });
      writeOffIds.push(writeOff);
    }
  }
  return { returnIds, writeOffIds, writeOffRequestIds, heldLoanIds };
}

function handleTransfer(b: { materialId: string; fromLocationId: string; toLocationId: string; quantity: number; heldForProject?: string | null }): { outTransactionId: string; inTransactionId: string } {
  if (!b.materialId || !b.fromLocationId || !b.toLocationId || !(b.quantity > 0)) {
    throw err('VALIDATION_ERROR', 'Invalid transfer payload');
  }
  if (b.fromLocationId === b.toLocationId) throw err('VALIDATION_ERROR', 'Source and destination must differ');
  if (!findMaterial(b.materialId)) throw err('NOT_FOUND', 'Material not found');
  checkMockWholeUnits([b]);
  // As the server: the stock keeps its project as it moves.
  const heldForProject = b.heldForProject ?? null;
  if (heldForProject && !state.projects.some((x) => x.projectNumber === heldForProject)) throw err('NOT_FOUND', 'Project not found');
  const balance = getBalance(b.materialId, b.fromLocationId, heldForProject);
  if (balance < b.quantity) {
    throw err('INSUFFICIENT_BALANCE', `Cannot transfer ${b.quantity} units: only ${balance} available.`);
  }
  // As the server (system audit B2): a held tool's hold moves with it, oldest first.
  if (!heldForProject) {
    let toMove = b.quantity - Math.max(balance - mockHeldAt(b.materialId, b.fromLocationId), 0);
    for (const r of state.toolRepairs.filter((x) => !x.resolvedAt && x.materialId === b.materialId && x.locationId === b.fromLocationId)) {
      if (toMove <= 0) break;
      if (r.quantity <= toMove) { toMove -= r.quantity; r.locationId = b.toLocationId; continue; }
      r.quantity -= toMove;
      state.toolRepairs.push({ ...r, id: nextId('rep'), locationId: b.toLocationId, quantity: toMove });
      toMove = 0;
    }
  }
  const outId = nextId('t');
  const inId = nextId('t');
  const postedAt = new Date().toISOString();
  state.transactions.push({
    id: outId, postedAt, type: 'TRANSFER_OUT', materialId: b.materialId, locationId: b.fromLocationId, heldForProject: heldForProject ?? undefined, quantity: String(-b.quantity), actorId: 'user-1', pairedWithId: inId,
  });
  state.transactions.push({
    id: inId, postedAt, type: 'TRANSFER_IN', materialId: b.materialId, locationId: b.toLocationId, heldForProject: heldForProject ?? undefined, quantity: String(b.quantity), actorId: 'user-1', pairedWithId: outId,
  });
  return { outTransactionId: outId, inTransactionId: inId };
}

// Mirrors InventoryService.reverse: an opposite entry of the same type,
// linked to the original; both legs of a transfer reversed together.
// Mirrors InventoryService.returnToStock.
function returnedAgainst(issueId: string): number {
  return state.transactions
    .filter((t) => t.type === 'RETURN' && t.referenceType === 'Return' && t.referenceId === issueId)
    .reduce((a, t) => a + Number(t.quantity), 0);
}
function handleReturn(id: string, b: { quantity?: number; locationId?: string; reason?: string }) {
  if (!(Number(b.quantity) > 0)) throw err('VALIDATION_ERROR', 'Return quantity must be positive');
  const issue = state.transactions.find((t) => t.id === id);
  if (!issue) throw err('NOT_FOUND', 'InventoryTransaction not found');
  if (issue.type !== 'ISSUE' || issue.reversesId) throw err('INVALID_STATE', 'Only an issue can have stock returned against it.');
  if (state.transactions.some((t) => t.reversesId === issue.id)) throw err('INVALID_STATE', 'This issue has been reversed, so there is nothing to return.');
  const issued = -Number(issue.quantity);
  const already = returnedAgainst(issue.id);
  const closed = closedTotal(issue.id);
  const qty = Number(b.quantity);
  if (qty > issued - already - closed) {
    throw err('VALIDATION_ERROR', `Cannot return ${qty}: only ${issued - already - closed} of the ${issued} issued is still out.`);
  }
  const locationId = b.locationId ?? issue.locationId;
  if (!findLocation(locationId)) throw err('NOT_FOUND', 'Location not found');
  const transactionId = nextId('t');
  state.transactions.push({
    id: transactionId, postedAt: new Date().toISOString(), type: 'RETURN', materialId: issue.materialId, locationId,
    quantity: String(qty), actorId: 'user-1', recipientId: issue.recipientId, projectNumber: issue.projectNumber, heldForProject: issue.heldForProject,
    reasonNote: b.reason?.trim() || undefined, referenceType: 'Return', referenceId: issue.id,
  });
  return { transactionId, returnedQuantity: String(already + qty), returnableQuantity: String(issued - already - closed - qty) };
}

// Mirrors InventoryService.returnMany: on each line, stock back on the shelf
// and, for an item that tracks use, used up and broken (ADR-026), the three
// checked together against what is still out; all-or-nothing.
function handleReturnMany(b: {
  lines?: Array<{ issueTransactionId: string; quantity?: number; usedUp?: number; broken?: number; locationId?: string }>; reason?: string;
}): { transactionIds: string[]; outcomeIds: string[] } {
  const lines = b.lines ?? [];
  if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one item that is coming back');
  const amount = (n: number | undefined) => Number(n ?? 0);
  if (lines.some((l) => amount(l.quantity) < 0 || amount(l.usedUp) < 0 || amount(l.broken) < 0)) throw err('VALIDATION_ERROR', 'Quantities cannot be negative');
  if (lines.some((l) => !(amount(l.quantity) + amount(l.usedUp) + amount(l.broken) > 0))) {
    throw err('VALIDATION_ERROR', 'Each line needs something coming back: on the shelf, used up or broken');
  }
  const before = state.transactions.length;
  const outcomesBefore = state.consumableOutcomes.length;
  try {
    const transactionIds: string[] = [];
    const outcomeIds: string[] = [];
    for (const l of lines) {
      const issue = state.transactions.find((t) => t.id === l.issueTransactionId);
      if (!issue) throw err('NOT_FOUND', 'InventoryTransaction not found');
      const m = findMaterial(issue.materialId);
      const marks = amount(l.usedUp) + amount(l.broken);
      if (marks > 0 && issue.type === 'ISSUE' && !m?.trackUse) {
        throw err('INVALID_STATE', `${m?.sku ?? 'This item'} does not track use after issue, so it cannot be marked used up or broken. Put it back on the shelf, or switch Track use on for the item first.`);
      }
      const round4 = (x: number) => Math.round(x * 1e4) / 1e4 || 0; // never -0
      const total = round4(amount(l.quantity) + marks);
      const out = round4(-Number(issue.quantity) - returnedAgainst(issue.id) - closedTotal(issue.id));
      if (issue.type === 'ISSUE' && marks > 0 && total > out) {
        throw err('VALIDATION_ERROR', `Cannot take back ${total} × ${m?.sku ?? ''}: only ${out} of the ${-Number(issue.quantity)} issued is still out.`);
      }
      let returnTransactionId: string | null = null;
      if (amount(l.quantity) > 0) {
        returnTransactionId = handleReturn(l.issueTransactionId, { quantity: l.quantity, locationId: l.locationId, reason: b.reason }).transactionId;
        transactionIds.push(returnTransactionId);
      }
      const at = returnTransactionId ? state.transactions.find((t) => t.id === returnTransactionId)!.postedAt : new Date().toISOString();
      for (const [outcome, quantity] of [['USED_UP', amount(l.usedUp)], ['BROKEN', amount(l.broken)]] as const) {
        if (quantity > 0) outcomeIds.push(handleOutcome(issue.id, { outcome, quantity, note: b.reason }, { returnTransactionId, createdAt: at }).outcomeId);
      }
    }
    return { transactionIds, outcomeIds };
  } catch (e) {
    state.transactions.length = before;
    state.consumableOutcomes.length = outcomesBefore;
    throw e;
  }
}

// Mirrors InventoryService.returnable: a recipient's unreversed issues in the
// period, newest first, leaving out those fully returned.
function handleReturnable(qs: Record<string, string | undefined>): ReturnableLine[] {
  if (!qs.recipientId) throw err('VALIDATION_ERROR', 'Choose who is returning the stock');
  const day = (iso: string) => iso.slice(0, 10);
  return state.transactions
    .filter((t) => t.type === 'ISSUE' && t.recipientId === qs.recipientId && !t.reversesId
      && !state.transactions.some((r) => r.reversesId === t.id)
      && (!qs.from || day(t.postedAt) >= qs.from) && (!qs.to || day(t.postedAt) <= qs.to))
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt))
    .slice(0, 500)
    .flatMap((t) => {
      const issued = -Number(t.quantity);
      const returned = returnedAgainst(t.id);
      const closedOff = closedTotal(t.id);
      if (issued - returned - closedOff <= 0) return [];
      const m = findMaterial(t.materialId);
      const l = findLocation(t.locationId);
      return [{
        issueTransactionId: t.id, issueId: t.issueId ?? null, postedAt: t.postedAt,
        materialId: t.materialId, sku: m?.sku ?? '', name: m?.name ?? '', unitOfMeasure: m?.unitOfMeasure ?? '',
        locationId: t.locationId, locationName: l?.name ?? '', locationActive: l?.active ?? false,
        projectNumber: t.projectNumber ?? null, trackUse: !!m?.trackUse,
        issued: String(issued), returned: String(returned), closedOff: String(closedOff), outstanding: String(issued - returned - closedOff),
      }];
    });
}

// Mirrors ConsumableOutcomeService: used up or broken against an issue line of
// a tracked consumable. No stock moves; a mistake is withdrawn, never deleted.
const closedTotal = (issueId: string) => {
  const c = closedOffOf(state.consumableOutcomes, issueId);
  return c.usedUp + c.broken;
};

function issueUse(issue: MockInventoryTransaction) {
  const issued = -Number(issue.quantity);
  const returned = returnedAgainst(issue.id);
  const { usedUp, broken } = closedOffOf(state.consumableOutcomes, issue.id);
  return { issued: String(issued), returned: String(returned), usedUp: String(usedUp), broken: String(broken), stillOut: String(issued - returned - usedUp - broken) };
}

function checkTrackUse(trackUse: boolean | undefined, category: string) {
  if (trackUse && category === 'TOOLS') throw err('VALIDATION_ERROR', 'Tools are lent and checked back in, so they do not track use after issue');
}

function issueOutcomes(id: string): IssueOutcomes {
  const issue = state.transactions.find((t) => t.id === id);
  if (!issue || issue.type !== 'ISSUE' || issue.reversesId) throw err('NOT_FOUND', 'Issue not found');
  const m = findMaterial(issue.materialId);
  const rows = state.consumableOutcomes.filter((o) => o.issueTransactionId === id);
  const who = (actorId: string) => mockUsers.find((u) => u.id === actorId)?.name ?? 'Unknown';
  return {
    issueTransactionId: id, sku: m?.sku ?? '', name: m?.name ?? '', unitOfMeasure: m?.unitOfMeasure ?? '', trackUse: !!m?.trackUse,
    ...issueUse(issue),
    outcomes: rows.filter((o) => !o.withdrawsId).map((o) => {
      const w = rows.find((x) => x.withdrawsId === o.id);
      return {
        id: o.id, outcome: o.outcome, quantity: String(o.quantity), note: o.note, recordedBy: who(o.actorId), recordedAt: o.createdAt,
        withdrawn: w ? { by: who(w.actorId), at: w.createdAt, reason: w.note ?? '' } : null,
      };
    }),
  };
}

function handleOutcome(id: string, b: { outcome?: 'USED_UP' | 'BROKEN'; quantity?: number; note?: string }, visit: { returnTransactionId?: string | null; createdAt?: string } = {}) {
  const qty = Number(b.quantity);
  if (!(qty > 0)) throw err('VALIDATION_ERROR', 'Quantity must be positive');
  if (b.outcome !== 'USED_UP' && b.outcome !== 'BROKEN') throw err('VALIDATION_ERROR', 'Say whether it was used up or broken, and how many');
  const issue = state.transactions.find((t) => t.id === id);
  if (!issue) throw err('NOT_FOUND', 'InventoryTransaction not found');
  if (issue.type !== 'ISSUE' || issue.reversesId) throw err('INVALID_STATE', 'Only an issue can be marked used up or broken.');
  const m = findMaterial(issue.materialId);
  if (state.transactions.some((t) => t.reversesId === issue.id)) throw err('INVALID_STATE', `This issue of ${m?.sku ?? ''} has been reversed, so there is nothing to mark.`);
  if (!m?.trackUse) throw err('INVALID_STATE', `${m?.sku ?? 'This item'} does not track use after issue. Switch it on for the item first.`);
  const before = issueUse(issue);
  if (qty > Number(before.stillOut)) {
    throw err('VALIDATION_ERROR', `Cannot mark ${qty} × ${m.sku}: only ${before.stillOut} of the ${before.issued} issued is still out.`);
  }
  const row: MockConsumableOutcome = {
    id: nextId('out'), issueTransactionId: id, outcome: b.outcome, quantity: qty, note: b.note?.trim() || null, withdrawsId: null,
    actorId: 'user-1', createdAt: visit.createdAt ?? new Date().toISOString(), returnTransactionId: visit.returnTransactionId ?? null,
  };
  state.consumableOutcomes.push(row);
  return { outcomeId: row.id, ...issueUse(issue) };
}

function handleOutcomeWithdrawal(id: string, b: { reason?: string }) {
  const reason = b.reason?.trim() ?? '';
  if (reason.length < 3) throw err('VALIDATION_ERROR', 'Say why this is being withdrawn');
  const o = state.consumableOutcomes.find((x) => x.id === id);
  if (!o) throw err('NOT_FOUND', 'ConsumableOutcome not found');
  if (o.withdrawsId) throw err('INVALID_STATE', 'A withdrawal cannot itself be withdrawn. Record the outcome again instead.');
  if (state.consumableOutcomes.some((x) => x.withdrawsId === o.id)) throw err('CONFLICT', 'This has already been withdrawn.');
  const row: MockConsumableOutcome = { ...o, id: nextId('out'), note: reason, withdrawsId: o.id, actorId: 'user-1', createdAt: new Date().toISOString() };
  state.consumableOutcomes.push(row);
  const issue = state.transactions.find((t) => t.id === o.issueTransactionId)!;
  return { withdrawalId: row.id, ...issueUse(issue) };
}

function handleReversal(id: string, b: { reason?: string } | undefined): { reversalIds: string[] } {
  const reason = b?.reason?.trim() ?? '';
  if (reason.length < 3) throw err('VALIDATION_ERROR', 'A reason is required to reverse a movement');
  const original = state.transactions.find((t) => t.id === id);
  if (!original) throw err('NOT_FOUND', 'InventoryTransaction not found');
  if (original.reversesId) throw err('INVALID_STATE', 'A reversal cannot itself be reversed. Record the movement again instead.');
  if (original.type === 'LOAN' || original.type === 'LOAN_RETURN' || original.referenceType === 'ToolLoan') {
    throw err('INVALID_STATE', 'Tool check-outs and check-ins are not reversed: check the tool in, or out, again instead.');
  }
  // As the server: the item changed with it, so the pair isn't reversed on its own.
  if (original.referenceType === 'MoveToStores') {
    throw err('INVALID_STATE', 'This moved a closed project\'s stock to Stores along with its item, so it isn\'t reversed. Issue or adjust the Stores stock instead.');
  }
  if (original.type === 'ISSUE' && returnedAgainst(original.id) > 0) {
    throw err('INVALID_STATE', 'Part of this issue has been returned. Reverse the returns first.');
  }
  if (original.type === 'ISSUE' && closedTotal(original.id) > 0) {
    throw err('INVALID_STATE', 'Part of this issue has been marked used up or broken. Withdraw those first.');
  }
  if (original.type === 'RETURN' && state.consumableOutcomes.some((o) => o.returnTransactionId === original.id && !o.withdrawsId
    && !state.consumableOutcomes.some((w) => w.withdrawsId === o.id))) {
    throw err('INVALID_STATE', 'Used up or broken was booked with this return. Withdraw those first.');
  }
  // As the server (system audit A7): a receipt line against an order is reversed with its order.
  const receiptGr = original.referenceType === 'GoodsReceipt' ? state.goodsReceipts.find((g) => g.id === original.referenceId) : undefined;
  const receiptLine = receiptGr?.purchaseOrderId ? receiptGr.lines.find((l) => l.transactionId === original.id) : undefined;
  if (receiptGr?.purchaseOrderId) {
    if (original.type === 'RETURN_TO_SUPPLIER') throw err('INVALID_STATE', 'Goods returned to the supplier are not reversed: receive them again against the order, which owes them again.');
    if (!receiptLine?.purchaseOrderLineId) throw err('INVALID_STATE', `Which line of ${receiptGr.number} this was can't be told. Return the goods to the supplier, or adjust the stock, instead.`);
    if ((receiptLine.returned ?? 0) > 0) throw err('INVALID_STATE', `Part of this line of ${receiptGr.number} has gone back to the supplier, so it isn't reversed. Return the rest instead.`);
  }
  const partner = original.pairedWithId ? state.transactions.find((t) => t.id === original.pairedWithId) : undefined;
  const legs = partner ? (partner.type === 'TRANSFER_OUT' ? [partner, original] : [original, partner]) : [original];
  if (legs.some((leg) => state.transactions.some((t) => t.reversesId === leg.id))) {
    throw err('CONFLICT', 'This movement has already been reversed.');
  }
  for (const leg of legs) {
    const qty = Number(leg.quantity);
    const balance = getBalance(leg.materialId, leg.locationId, leg.heldForProject ?? null);
    if (qty > 0 && balance < qty) {
      throw err('INSUFFICIENT_BALANCE', `Cannot reverse: only ${balance} of the ${qty} units are still in stock.`);
    }
  }
  const postedAt = new Date().toISOString();
  const reversals = legs.map((leg) => ({
    ...leg,
    id: nextId('t'),
    postedAt,
    quantity: String(-Number(leg.quantity)),
    actorId: 'user-1',
    reasonNote: reason,
    reversesId: leg.id,
    pairedWithId: undefined as string | undefined,
  }));
  if (reversals.length === 2) {
    reversals[0]!.pairedWithId = reversals[1]!.id;
    reversals[1]!.pairedWithId = reversals[0]!.id;
  }
  state.transactions.push(...reversals);
  if (receiptGr?.purchaseOrderId && receiptLine?.purchaseOrderLineId) mockLowerReceived(receiptGr.purchaseOrderId, receiptLine.purchaseOrderLineId, Number(original.quantity));
  MOCK_AUDIT.unshift({ id: nextId('audit'), action: 'REVERSE', entityType: 'InventoryTransaction', entityId: original.id, before: null, after: { reversalIds: reversals.map((r) => r.id), reason }, createdAt: postedAt, actorId: 'user-1' });
  return { reversalIds: reversals.map((r) => r.id) };
}

/** The write-off reasons that record who was responsible, when anyone is known. */
const RESPONSIBLE_REASONS = new Set<string>(['DAMAGE', 'LOSS', 'SCRAP']);

/** The units of measure, as the units migration lists them. */
const MOCK_UNITS: UnitOfMeasure[] = ([
  ['each', 'Each', 'COUNTED'], ['pair', 'Pair', 'COUNTED'], ['set', 'Set', 'COUNTED'], ['box', 'Box', 'COUNTED'],
  ['pack', 'Pack', 'COUNTED'], ['roll', 'Roll', 'COUNTED'], ['bag', 'Bag', 'COUNTED'], ['sheet', 'Sheet', 'COUNTED'],
  ['length', 'Length', 'COUNTED'], ['m', 'Metre', 'MEASURED'], ['mm', 'Millimetre', 'MEASURED'], ['kg', 'Kilogram', 'MEASURED'],
  ['g', 'Gram', 'MEASURED'], ['l', 'Litre', 'MEASURED'], ['ml', 'Millilitre', 'MEASURED'], ['m2', 'Square metre', 'MEASURED'],
  ['m3', 'Cubic metre', 'MEASURED'],
] as const).map(([code, label, kind]) => ({ code, label, kind, needsReview: false, active: true }));

/** As checkUnitOfMeasure: a listed code, by any case. */
function mockUnitCode(typed: string): string {
  const unit = MOCK_UNITS.find((u) => u.code === typed.trim().toLowerCase());
  if (!unit) throw err('VALIDATION_ERROR', `"${typed.trim()}" is not a unit on the list. Choose one, such as each, pair, box, m or kg.`);
  return unit.code;
}

/** As checkWholeUnits: part of a counted item is refused. */
function checkMockWholeUnits(entries: ReadonlyArray<{ materialId: string; quantity: number }>) {
  for (const e of entries) {
    const m = findMaterial(e.materialId);
    if (m && unitKindOf(MOCK_UNITS, m.unitOfMeasure) === 'COUNTED' && !Number.isInteger(e.quantity)) {
      throw err('VALIDATION_ERROR', `${m.name} is counted in whole numbers (${m.unitOfMeasure}). Enter 1, 2, 3 …`);
    }
  }
}

/** As checkRequestedAdjustment: the reason sets the direction, and a gain or an "other" says why. */
function checkMockAdjustmentDirection(b: { quantity: number; reasonCode: AdjustmentReasonCode; reasonNote?: string }) {
  if (RESPONSIBLE_REASONS.has(b.reasonCode) && b.quantity > 0) throw err('VALIDATION_ERROR', 'Damage, loss and scrap remove stock. To add stock, choose Found or Other.');
  if (b.reasonCode === 'FOUND' && b.quantity < 0) throw err('VALIDATION_ERROR', 'Found adds stock. To remove stock, choose Damage, Loss, Scrap or Other.');
  if ((b.reasonCode === 'FOUND' || b.reasonCode === 'OTHER') && !b.reasonNote?.trim()) {
    throw err('VALIDATION_ERROR', b.reasonCode === 'FOUND' ? 'Say where the stock was found.' : 'Say why the stock is adjusted.');
  }
}

// Mirrors InventoryService.adjust, with who was responsible for damage, loss or scrap.
/** As write-off-limit.ts: whether this adjustment waits for someone else's approval, and its value at unit cost. */
function mockWriteOffCheck(materialId: string, quantity: number): { needsApproval: boolean; value: string | null; limit: string } {
  const on = MOCK_SETTINGS['inventory.requireWriteOffApproval']?.value !== false;
  const limit = Number(MOCK_SETTINGS['inventory.writeOffApprovalAbove']?.value ?? 0) || 0;
  const cost = findMaterial(materialId)?.unitCost;
  const exact = cost === undefined || cost === null ? null : Math.abs(quantity) * Number(cost);
  return {
    needsApproval: on && (exact === null || limit === 0 || exact > limit),
    value: exact === null ? null : (Math.round(exact * 100) / 100).toFixed(2),
    limit: limit.toFixed(2),
  };
}

function requestMockAdjustment(r: Omit<MockAdjustmentRequest, 'id' | 'status' | 'requestedById' | 'requestedAt' | 'decidedById' | 'decidedAt' | 'decisionNote' | 'events'>): string {
  const id = nextId('req');
  const request: MockAdjustmentRequest = { ...r, id, status: 'PENDING', requestedById: 'user-1', requestedAt: new Date().toISOString(), decidedById: null, decidedAt: null, decisionNote: null, events: [] };
  state.adjustmentRequests.push(request);
  recordMockRequestEvent(request, 'SUBMITTED', null);
  return id;
}

/** As OPEN_ADJUSTMENT_STATUSES on the server: waiting, or sent back for changes. */
const OPEN_MOCK_REQUEST = (r: { status: string }) => r.status === 'PENDING' || r.status === 'CHANGES_REQUESTED';

/** As recordRequestEvent on the server: one step, with the request as it stands. */
function recordMockRequestEvent(r: MockAdjustmentRequest, kind: MockAdjustmentRequest['events'][number]['kind'], note: string | null) {
  r.events.push({ id: nextId('rev'), kind, at: new Date().toISOString(), actorId: 'user-1', note, quantity: r.quantity, reasonCode: r.reasonCode, reasonNote: r.reasonNote, value: r.value });
}

/** Whole South African days from one moment to another, as the server counts them. */
function mockDaysBetween(from: string, to: string): number {
  const day = (iso: string) => Date.parse(new Date(Date.parse(iso) + 7_200_000).toISOString().slice(0, 10));
  return Math.max(0, Math.round((day(to) - day(from)) / 86_400_000));
}

/** As IssueRequestService.request: checked as the issue will be; what waits counts against the stock. */
function handleIssueRequest(b: IssueBody & { note?: string }) {
  if (!b.recipientId) throw err('VALIDATION_ERROR', 'Choose who the stock is issued to');
  if (!b.projectNumber) throw err('VALIDATION_ERROR', 'Invalid issue payload');
  const lines = b.lines ?? [];
  if (lines.length === 0) throw err('VALIDATION_ERROR', 'Add at least one item to issue');
  // As the server's issueRequestSchema: at most 50 lines, each quantity kept to 4
  // decimal places (storedQuantity), and a note of up to 500 characters.
  const stored = (q: unknown) => typeof q === 'number' && q >= 0.0001 && q <= 1e9 && Math.abs(q * 1e4 - Math.round(q * 1e4)) < 1e-6;
  if (lines.length > 50 || lines.some((l) => !l.materialId || !l.locationId || !stored(l.quantity))) throw err('VALIDATION_ERROR', 'Invalid issue payload');
  if (b.note !== undefined && (typeof b.note !== 'string' || b.note.trim().length > 500)) throw err('VALIDATION_ERROR', 'Invalid issue payload');
  const recipient = state.recipients.find((x) => x.id === b.recipientId);
  if (!recipient) throw err('NOT_FOUND', 'Recipient not found');
  if (!recipient.active) throw err('VALIDATION_ERROR', 'Recipient is inactive');
  const project = state.projects.find((x) => x.projectNumber === b.projectNumber);
  if (!project) throw err('NOT_FOUND', 'Project not found');
  if (project.status === 'COMPLETED' || project.status === 'CANCELLED') {
    throw err('VALIDATION_ERROR', `Project ${b.projectNumber} is ${project.status === 'COMPLETED' ? 'completed' : 'cancelled'}, so no more stock is issued to it.`);
  }
  checkMockWholeUnits(lines);
  const projectNumber = b.projectNumber;
  const totals = new Map<string, { materialId: string; locationId: string; quantity: number }>();
  for (const l of lines) {
    const key = `${l.materialId}|${l.locationId}`;
    const t = totals.get(key);
    if (t) t.quantity += l.quantity;
    else totals.set(key, { materialId: l.materialId, locationId: l.locationId, quantity: l.quantity });
  }
  for (const t of totals.values()) {
    const material = findMaterial(t.materialId);
    if (!material) throw err('NOT_FOUND', 'Material not found');
    if (material.category === 'TOOLS') throw err('VALIDATION_ERROR', `${material.sku} is a tool: check it out on the Tools page instead of issuing it`);
    const held = getBalance(t.materialId, t.locationId, projectNumber);
    const asked = state.issueRequests.filter((r) => r.status === 'PENDING' && r.projectNumber === projectNumber)
      .flatMap((r) => r.lines).filter((l) => l.materialId === t.materialId && l.locationId === t.locationId).reduce((n, l) => n + l.quantity, 0);
    if (held - asked < t.quantity) {
      throw err('INSUFFICIENT_BALANCE', asked > 0
        ? `Cannot ask for ${t.quantity} × ${material.sku}: ${held} is held for project ${projectNumber} here and ${asked} of it is already waiting for approval.`
        : `Cannot ask for ${t.quantity} × ${material.sku}: only ${held} is held for project ${projectNumber} here.`, { requested: t.quantity, available: Math.max(held - asked, 0) });
    }
  }
  const id = nextId('ir');
  state.issueRequests.push({
    id, status: 'PENDING', projectNumber, recipientId: b.recipientId, note: b.note?.trim() || null,
    lines: lines.map((l, i) => ({ id: nextId('irl'), lineNo: i + 1, materialId: l.materialId, locationId: l.locationId, quantity: l.quantity, approvedQuantity: null })),
    requestedById: 'user-1', requestedAt: new Date().toISOString(), decidedById: null, decidedAt: null, decisionNote: null, standIn: false, issueId: null,
  });
  return { status: 'PENDING_APPROVAL', requestId: id };
}

function listIssueRequests(qs: Record<string, string>) {
  const status = qs.status ?? 'PENDING';
  const userName = (id: string | null) => (id ? mockUsers.find((u) => u.id === id)?.name ?? 'Unknown user' : null);
  const limit = Math.min(Number(qs.limit) || 50, 200);
  const sorted = state.issueRequests
    .filter((r) => r.status === status && (qs.mine !== 'true' || r.requestedById === 'user-1') && (!qs.projectNumber || r.projectNumber === qs.projectNumber))
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.id.localeCompare(a.id));
  return olderThan(sorted, qs.before, (r) => r.requestedAt).slice(0, limit).map((r) => {
    const recipient = state.recipients.find((x) => x.id === r.recipientId);
    return {
      ...r,
      projectName: state.projects.find((p) => p.projectNumber === r.projectNumber)?.name ?? null,
      recipient: { id: r.recipientId, name: recipient?.name ?? 'Unknown', type: recipient?.type ?? 'WORKER' },
      requestedBy: { id: r.requestedById, name: userName(r.requestedById)! },
      decidedBy: r.decidedById ? { id: r.decidedById, name: userName(r.decidedById)! } : null,
      cursor: `${r.requestedAt}_${r.id}`,
      daysWaiting: mockDaysBetween(r.requestedAt, r.decidedAt ?? new Date().toISOString()),
      lines: r.lines.map((l) => {
        const m = findMaterial(l.materialId);
        return {
          id: l.id, lineNo: l.lineNo,
          material: { id: l.materialId, sku: m?.sku ?? l.materialId, name: m?.name ?? 'Unknown', unitOfMeasure: m?.unitOfMeasure ?? '' },
          location: { id: l.locationId, name: findLocation(l.locationId)?.name ?? l.locationId },
          quantity: String(l.quantity),
          approvedQuantity: l.approvedQuantity === null ? null : String(l.approvedQuantity),
          onHand: r.status === 'PENDING' ? String(getBalance(l.materialId, l.locationId, r.projectNumber)) : null,
        };
      }),
    };
  });
}

// The demo's one user is an Admin, who asked for every request: as the server,
// Admin alone doesn't approve (the Workshop Manager or the Director does), and
// nobody decides their own, so in the demo a request is only cancelled.
function decideIssueRequest(id: string, decision: 'approve' | 'reject' | 'cancel', b: { reason?: string }) {
  const r = state.issueRequests.find((x) => x.id === id);
  if (!r) throw err('NOT_FOUND', 'Issue request not found');
  if (decision !== 'approve' && !b.reason?.trim()) throw err('VALIDATION_ERROR', decision === 'cancel' ? 'Say why it is cancelled' : 'Say why it is rejected');
  if (r.status !== 'PENDING') throw err('INVALID_STATE', `This request was already ${STATUS_WORDS[r.status]}.`);
  if (decision !== 'cancel') throw err('FORBIDDEN', 'Project issues are approved by the Workshop Manager, or the Director standing in.');
  if (r.requestedById !== 'user-1') throw err('FORBIDDEN', 'Only whoever asked for this issue can cancel it.');
  Object.assign(r, { status: 'CANCELLED', decidedById: 'user-1', decidedAt: new Date().toISOString(), decisionNote: b.reason!.trim() });
  return { id };
}
const STATUS_WORDS: Record<MockIssueRequest['status'], string> = { PENDING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };

function listAdjustmentRequests(qs: Record<string, string>) {
  const status = qs.status ?? 'PENDING';
  const userName = (id: string | null) => (id ? mockUsers.find((u) => u.id === id)?.name ?? 'Unknown user' : null);
  // As the server (system audit C8): a page at a time, each with the days it waited.
  const limit = Math.min(Number(qs.limit) || 100, 200);
  const sorted = state.adjustmentRequests
    .filter((r) => r.status === status && (qs.mine !== 'true' || r.requestedById === 'user-1'))
    .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || b.id.localeCompare(a.id));
  return olderThan(sorted, qs.before, (r) => r.requestedAt).slice(0, limit)
    .map((r) => {
      const m = findMaterial(r.materialId);
      const recipient = r.recipientId ? state.recipients.find((x) => x.id === r.recipientId) : undefined;
      return {
        ...r,
        material: { id: r.materialId, sku: m?.sku ?? r.materialId, name: m?.name ?? 'Unknown', unitOfMeasure: m?.unitOfMeasure ?? '' },
        location: { id: r.locationId, name: findLocation(r.locationId)?.name ?? r.locationId },
        recipient: recipient ? { id: recipient.id, name: recipient.name } : null,
        requestedBy: { id: r.requestedById, name: userName(r.requestedById)! },
        decidedBy: r.decidedById ? { id: r.decidedById, name: userName(r.decidedById)! } : null,
        cursor: `${r.requestedAt}_${r.id}`,
        daysWaiting: mockDaysBetween(r.requestedAt, r.decidedAt ?? new Date().toISOString()),
        // As amendableOf on the server (ADR-045).
        amendable: !r.referenceType ? 'ALL' : r.referenceType === 'ToolLoan' ? 'QUANTITY' : 'NOTE',
        events: r.events.map(({ actorId, ...e }) => ({ ...e, actor: { id: actorId, name: userName(actorId)! } })),
      };
    });
}

// The demo has one user, who asked for every request, so a request is only
// ever withdrawn in the demo: as the server, nobody approves their own or
// sends it back for changes (ADR-044), so none is ever there to send again.
function decideAdjustmentRequest(id: string, decision: 'approve' | 'reject' | 'request-changes' | 'resubmit', b: { reason?: string }) {
  const r = state.adjustmentRequests.find((x) => x.id === id);
  if (!r) throw err('NOT_FOUND', 'Adjustment request not found');
  if (r.status !== 'PENDING') throw err('INVALID_STATE', `This adjustment was already ${r.status === 'APPROVED' ? 'approved' : r.status === 'WITHDRAWN' ? 'withdrawn' : 'rejected'}.`);
  if (decision === 'approve') throw err('FORBIDDEN', 'You asked for this adjustment, so someone else must approve it.');
  if (decision === 'resubmit') throw err('INVALID_STATE', 'This adjustment is waiting for approval: it was not sent back for changes.');
  const reason = b.reason?.trim();
  if (decision === 'request-changes') {
    if (!reason) throw err('VALIDATION_ERROR', 'Say what needs to change');
    throw err('FORBIDDEN', 'You asked for this adjustment, so someone else must review it.');
  }
  if (!reason) throw err('VALIDATION_ERROR', 'Say why it is rejected');
  // As the server: taking back one's own is a withdrawal, never a rejection.
  Object.assign(r, { status: 'WITHDRAWN', decidedById: 'user-1', decidedAt: new Date().toISOString(), decisionNote: reason });
  recordMockRequestEvent(r, 'WITHDRAWN', reason);
  return { id };
}

function handleAdjustment(b: { materialId: string; locationId: string; quantity: number; reasonCode: AdjustmentReasonCode; reasonNote?: string; recipientId?: string | null; heldForProject?: string | null }): { status: 'POSTED'; transactionId: string } | { status: 'PENDING_APPROVAL'; requestId: string; value: string | null; limit: string } {
  if (!b.materialId || !b.locationId || !b.reasonCode) throw err('VALIDATION_ERROR', 'Invalid adjustment payload');
  if (b.quantity === 0) throw err('VALIDATION_ERROR', 'Quantity must be non-zero');
  checkMockAdjustmentDirection(b);
  checkMockWholeUnits([{ materialId: b.materialId, quantity: b.quantity }]);
  // As the server: with one waiting for this stock, approving both would correct it twice.
  if (state.adjustmentRequests.some((r) => r.status === 'PENDING' && r.materialId === b.materialId && r.locationId === b.locationId && r.heldForProject === (b.heldForProject ?? null))) {
    throw err('INVALID_STATE', `${findMaterial(b.materialId)?.sku ?? 'This item'} here already has an adjustment waiting for approval. Approve or reject it under Write-offs to approve, then adjust again.`);
  }
  if (b.recipientId) {
    if (!RESPONSIBLE_REASONS.has(b.reasonCode)) throw err('VALIDATION_ERROR', 'Only damage, loss or scrap records who was responsible.');
    if (!b.reasonNote?.trim()) throw err('VALIDATION_ERROR', 'Say what happened when naming who was responsible.');
    const r = state.recipients.find((x) => x.id === b.recipientId);
    if (!r) throw err('NOT_FOUND', 'Recipient not found');
    if (!r.active) throw err('VALIDATION_ERROR', 'Recipient is inactive');
  }
  // As the server: Stores stock, or a project's own.
  const heldForProject = b.heldForProject ?? null;
  if (heldForProject && !state.projects.some((x) => x.projectNumber === heldForProject)) throw err('NOT_FOUND', 'Project not found');
  const balance = getBalance(b.materialId, b.locationId, heldForProject);
  if (b.quantity < 0 && balance < -b.quantity) {
    throw err('INSUFFICIENT_BALANCE', `Cannot adjust ${b.quantity} units: only ${balance} available.`);
  }
  // As the server: over the write-off limit, or with no unit cost, nothing moves until someone else approves it.
  const check = mockWriteOffCheck(b.materialId, b.quantity);
  if (check.needsApproval) {
    const requestId = requestMockAdjustment({
      materialId: b.materialId, locationId: b.locationId, heldForProject, quantity: String(b.quantity), reasonCode: b.reasonCode,
      reasonNote: b.reasonNote?.trim() || null, recipientId: b.recipientId ?? null, projectNumber: null, referenceType: null, referenceId: null, value: check.value,
    });
    return { status: 'PENDING_APPROVAL', requestId, value: check.value, limit: check.limit };
  }
  const id = nextId('t');
  state.transactions.push({
    id,
    postedAt: new Date().toISOString(),
    type: 'ADJUSTMENT',
    materialId: b.materialId,
    locationId: b.locationId,
    heldForProject: heldForProject ?? undefined,
    quantity: String(b.quantity),
    actorId: 'user-1',
    reasonCode: b.reasonCode,
    reasonNote: b.reasonNote,
    recipientId: b.recipientId ?? undefined,
  });
  return { status: 'POSTED', transactionId: id };
}

// Mirrors InventoryService.writeoffsByResponsible: damage, loss and scrap that
// took stock away, by who was responsible, at unit cost; reversed ones left out.
function writeoffsByResponsible(qs: Record<string, string>) {
  const totals = new Map<string | null, { count: number; value: number }>();
  for (const t of filterHistory({ ...qs, report: 'writeoffs' })) {
    if (!t.reasonCode || !RESPONSIBLE_REASONS.has(t.reasonCode) || Number(t.quantity) >= 0 || t.reversesId) continue;
    if (state.transactions.some((r) => r.reversesId === t.id)) continue;
    const key = t.recipientId ?? null;
    const sum = totals.get(key) ?? { count: 0, value: 0 };
    sum.count += 1;
    sum.value += -Number(t.quantity) * Number(findMaterial(t.materialId)?.unitCost ?? 0);
    totals.set(key, sum);
  }
  // Ties go by name, with nobody known last.
  const byName = (a: string | null, b: string | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a.localeCompare(b));
  return {
    currency: 'ZAR',
    totals: [...totals.entries()]
      .map(([id, sum]) => {
        const r = id ? state.recipients.find((x) => x.id === id) : undefined;
        return { recipientId: id, recipientName: r?.name ?? null, recipientType: r?.type ?? null, count: sum.count, value: sum.value.toFixed(2) };
      })
      .sort((a, b) => Number(b.value) - Number(a.value) || b.count - a.count || byName(a.recipientName, b.recipientName)),
  };
}

// Mirrors StockCountService.post: all or nothing, refused when stock moved since it was shown.
/** As the server (system audit C4-C6): one stock's sheet at a location, without figures when counts are blind. */
function mockCountSheet(locationId: string, heldForProject: string | null) {
  const location = findLocation(locationId);
  if (!location) throw err('NOT_FOUND', 'Location not found');
  if (heldForProject && !state.projects.some((x) => x.projectNumber === heldForProject)) throw err('NOT_FOUND', 'Project not found');
  const blind = MOCK_SETTINGS['inventory.blindCounts']?.value === true;
  const here = computeBalances().filter((b) => b.locationId === locationId && Math.abs(b.quantity) > 0.00005);
  return {
    locationId, locationName: location.name, heldForProject, blind, openedAt: new Date().toISOString(),
    projects: [...new Set(here.map((b) => b.heldForProject).filter((p): p is string => !!p))].sort(),
    lines: here.filter((b) => (b.heldForProject ?? null) === heldForProject).flatMap((b) => {
      const m = findMaterial(b.materialId);
      return m ? [{ materialId: m.id, sku: m.sku, name: m.name, unitOfMeasure: m.unitOfMeasure, category: m.category, active: m.active, expected: blind ? null : String(b.quantity) }] : [];
    }).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

function handleStockCount(b: { locationId?: string; heldForProject?: string | null; kind?: 'FULL' | 'SPOT'; openedAt?: string; note?: string; lines?: Array<{ materialId: string; expectedQuantity?: number | null; countedQuantity: number; note?: string }> }) {
  const lines = b.lines ?? [];
  if (!b.locationId || lines.length === 0) throw err('VALIDATION_ERROR', 'Invalid stock count payload');
  // As the server: what the system shows may be below zero (a booking mistake the count puts right); a count may not.
  if (lines.some((l) => !(l.countedQuantity >= 0) || (l.expectedQuantity != null && !Number.isFinite(l.expectedQuantity)))) throw err('VALIDATION_ERROR', 'Invalid stock count payload');
  if (new Set(lines.map((l) => l.materialId)).size !== lines.length) throw err('VALIDATION_ERROR', 'Each item can appear only once in a count');
  const location = findLocation(b.locationId);
  if (!location) throw err('NOT_FOUND', 'Location not found');
  if (lines.some((l) => !findMaterial(l.materialId))) throw err('NOT_FOUND', 'Material not found');
  const heldForProject = b.heldForProject?.trim() || null;
  if (heldForProject && !state.projects.some((x) => x.projectNumber === heldForProject)) throw err('NOT_FOUND', 'Project not found');
  const kind = b.kind ?? 'SPOT';
  const blind = MOCK_SETTINGS['inventory.blindCounts']?.value === true;
  const openedAt = b.openedAt ? new Date(b.openedAt).getTime() : null;
  if (blind && openedAt === null) throw err('VALIDATION_ERROR', 'Counts are blind: open the count sheet, then count.');
  if (openedAt === null && lines.some((l) => l.expectedQuantity == null)) throw err('VALIDATION_ERROR', 'Each line needs the quantity the system showed, or the time the sheet was opened.');
  const balance = (materialId: string) => getBalance(materialId, b.locationId!, heldForProject);
  // As the server (C5): a full count lists every item with stock here.
  if (kind === 'FULL') {
    const listed = new Set(lines.map((l) => l.materialId));
    const missing = computeBalances().filter((x) => x.locationId === b.locationId && (x.heldForProject ?? null) === heldForProject && Math.abs(x.quantity) > 0.00005 && !listed.has(x.materialId));
    if (missing.length > 0) {
      const skus = missing.map((x) => findMaterial(x.materialId)?.sku ?? x.materialId).sort();
      throw err('VALIDATION_ERROR', `A full count lists every item with stock at ${location.name}: ${skus.slice(0, 5).join(', ')} ${skus.length === 1 ? 'isn\'t' : 'aren\'t'} on it. Count ${skus.length === 1 ? 'it' : 'them'}, or confirm ${skus.length === 1 ? 'it' : 'them'} as 0.`);
    }
  }
  // As the server (C7): a line that moved is held back; the rest post.
  const postedSince = (materialId: string) => openedAt !== null && state.transactions.some((t) => t.materialId === materialId && t.locationId === b.locationId && (t.heldForProject ?? null) === heldForProject && new Date(t.postedAt).getTime() > openedAt);
  const moved = (l: (typeof lines)[number]) => (l.expectedQuantity != null && !blind ? Math.abs(l.expectedQuantity - balance(l.materialId)) > 0.00005 : postedSince(l.materialId));
  const heldBack = lines.filter(moved).map((l) => ({ materialId: l.materialId, sku: findMaterial(l.materialId)!.sku, ...(blind ? {} : { expected: String(l.expectedQuantity ?? balance(l.materialId)), current: String(balance(l.materialId)) }) }));
  const posting = lines.filter((l) => !moved(l));
  if (posting.length === 0) {
    throw err('CONFLICT', `Stock at ${location.name} changed while you were counting${blind ? '' : ` (${heldBack.slice(0, 3).map((m) => `${m.sku}: ${m.expected} → ${m.current}`).join(', ')})`}. Count those items again and post.`);
  }
  // As the server: an item with an adjustment already waiting here is decided first, or it would be corrected twice.
  const waitingHere = posting.filter((l) => Math.abs(l.countedQuantity - balance(l.materialId)) >= 0.00005
    && state.adjustmentRequests.some((r) => r.status === 'PENDING' && r.materialId === l.materialId && r.locationId === b.locationId && (r.heldForProject ?? null) === heldForProject));
  if (waitingHere.length > 0) {
    throw err('INVALID_STATE', `${waitingHere.map((l) => findMaterial(l.materialId)!.sku).join(', ')} at ${location.name} already has an adjustment waiting for approval. Approve or reject it under Write-offs to approve, then count again.`);
  }
  const countId = nextId('count');
  const note = b.note?.trim();
  for (const l of posting) MOCK_COUNT_LINES.push({ countId, materialId: l.materialId, expected: balance(l.materialId), counted: l.countedQuantity, note: l.note?.trim() || null });
  const results = posting.map((l) => {
    const variance = l.countedQuantity - balance(l.materialId);
    if (Math.abs(variance) < 0.00005) return { materialId: l.materialId, variance: '0', transactionId: null as string | null, requestId: null as string | null };
    const reasonNote = [note, l.note?.trim()].some(Boolean) ? `Stock count: ${[note, l.note?.trim()].filter(Boolean).join(' — ')}` : 'Stock count';
    // As the server: a difference over the write-off limit waits for someone else's approval.
    const check = mockWriteOffCheck(l.materialId, variance);
    if (check.needsApproval) {
      const requestId = requestMockAdjustment({
        materialId: l.materialId, locationId: b.locationId!, heldForProject, quantity: String(variance), reasonCode: 'COUNT_VARIANCE',
        reasonNote, recipientId: null, projectNumber: null, referenceType: 'StockCount', referenceId: countId, value: check.value,
      });
      return { materialId: l.materialId, variance: String(variance), transactionId: null as string | null, requestId: requestId as string | null };
    }
    const id = nextId('t');
    state.transactions.push({
      id, postedAt: new Date().toISOString(), type: 'ADJUSTMENT', materialId: l.materialId, locationId: b.locationId!, heldForProject: heldForProject ?? undefined,
      quantity: String(variance), actorId: 'user-1', reasonCode: 'COUNT_VARIANCE',
      reasonNote, referenceType: 'StockCount', referenceId: countId,
    });
    return { materialId: l.materialId, variance: String(variance), transactionId: id as string | null, requestId: null as string | null };
  });
  const adjusted = results.filter((r) => r.transactionId).length;
  const waitingForApproval = results.filter((r) => r.requestId).length;
  MOCK_AUDIT.unshift({
    id: nextId('audit'), action: 'STOCK_COUNT', entityType: 'StockCount', entityId: countId, before: null,
    after: { locationId: b.locationId, counted: posting.length, adjusted, waitingForApproval, note: note ?? null, kind, heldForProject, blind, heldBack: heldBack.map((h) => h.materialId) },
    createdAt: new Date().toISOString(), actorId: 'user-1',
  });
  return { countId, kind, heldForProject, counted: posting.length, adjusted, waitingForApproval, lines: results, heldBack };
}

/** Projects material still in stock for a project, or with no project (null), by SKU. */
function mockLeftoverItems(projectNumber: string | null) {
  // As the server: an item's leftovers (Stores stock, its project on the item),
  // and for a project also any item's stock held for it (Phase 5).
  const balances = computeBalances().filter((b) => b.quantity > 0);
  const ownItem = (m: MockMaterial) => m.category === 'PROJECT_MATERIAL' && (m.projectNumber ?? null) === projectNumber;
  return state.materials
    .filter((m) => ownItem(m) || (projectNumber !== null && balances.some((b) => b.materialId === m.id && b.heldForProject === projectNumber)))
    .sort((a, b) => a.sku.localeCompare(b.sku))
    .flatMap((m) => {
      const mine = balances.filter((b) => b.materialId === m.id && (b.heldForProject ? projectNumber !== null && b.heldForProject === projectNumber : ownItem(m)));
      if (mine.length === 0) return [];
      const onHand = mine.reduce((sum, b) => sum + b.quantity, 0);
      const held = mine.filter((b) => b.heldForProject).reduce((sum, b) => sum + b.quantity, 0);
      return [{
        materialId: m.id, sku: m.sku, name: m.name, unitOfMeasure: m.unitOfMeasure, onHand: String(onHand), active: m.active,
        hasActiveLocation: mine.some((b) => findLocation(b.locationId)?.active !== false),
        value: m.unitCost ? Math.round(onHand * Number(m.unitCost) * 100) / 100 : null,
        locations: mine.map((b) => `${findLocation(b.locationId)?.name ?? b.locationId} (${b.quantity}${b.heldForProject ? ', held for the project' : ''})`).join(', '),
        category: m.category, held: String(held), itemProject: m.projectNumber ?? null,
      }];
    });
}

/** Moves a closed project's leftovers, or items with no project (null), to Stores, all or none. */
function mockMoveLeftovers(projectNumber: string | null, items: Array<{ materialId: string; category?: string }>) {
  if (items.length === 0) throw err('VALIDATION_ERROR', 'Choose at least one item to move to Stores');
  if (new Set(items.map((i) => i.materialId)).size !== items.length) throw err('VALIDATION_ERROR', 'An item is listed twice');
  // As the server: project material on an open project order or RFQ stays project material.
  const ids = new Set(items.map((i) => i.materialId));
  const order = state.purchaseOrders.find((po) => po.projectNumber && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)
    && po.lines.some((l) => ids.has(l.materialId)));
  if (order) {
    const sku = findMaterial(order.lines.find((l) => ids.has(l.materialId))!.materialId)?.sku;
    throw err('VALIDATION_ERROR', `${sku} is on ${order.number}, which is still open, so it stays project material. Move it once that order is finished or cancelled.`);
  }
  const rfq = state.rfqs.find((r) => (r.status === 'DRAFT' || r.status === 'SENT') && r.lines.some((l) => ids.has(l.materialId)));
  if (rfq) {
    const sku = findMaterial(rfq.lines.find((l) => ids.has(l.materialId))!.materialId)?.sku;
    throw err('VALIDATION_ERROR', `${sku} is on ${rfq.number}, which is still open, so it stays project material. Move it once that request is cancelled, or the order it is awarded as is finished.`);
  }
  // As the server: stock held for another project keeps the item project material;
  // the closed project's own held stock moves with it.
  const balances = computeBalances();
  const heldElsewhere = balances.find((b) => ids.has(b.materialId) && b.heldForProject && b.heldForProject !== projectNumber && b.quantity !== 0);
  if (heldElsewhere) {
    throw err('VALIDATION_ERROR', `${findMaterial(heldElsewhere.materialId)?.sku} has stock in the store held for project ${heldElsewhere.heldForProject}, so it stays project material until that stock is used or moved.`);
  }
  const ownHeld = projectNumber === null ? [] : balances.filter((b) => ids.has(b.materialId) && b.heldForProject === projectNumber && b.quantity !== 0);
  for (const item of items) {
    const m = findMaterial(item.materialId);
    if (!m) throw err('NOT_FOUND', 'Material not found');
    const heldHere = ownHeld.filter((b) => b.materialId === m.id);
    const ownItem = m.category === 'PROJECT_MATERIAL' && (m.projectNumber ?? null) === projectNumber;
    if (!ownItem && heldHere.length === 0) {
      throw err('VALIDATION_ERROR', projectNumber === null
        ? `${m.sku} is not a Projects item with no project, so it isn't moved from here.`
        : `${m.sku} is not material of project ${projectNumber}, so it isn't moved from it.`);
    }
    // As the server: only this project's own item, or one with no project, becomes a Stores item.
    const changesItem = m.category === 'PROJECT_MATERIAL' && (!m.projectNumber || m.projectNumber === projectNumber);
    if (changesItem && !item.category) throw err('VALIDATION_ERROR', `Choose a Stores category for ${m.sku}.`);
    if (!changesItem && item.category && item.category !== m.category) {
      throw err('VALIDATION_ERROR', m.category === 'PROJECT_MATERIAL'
        ? `${m.sku} is project ${m.projectNumber}'s material, so it stays project material: only the stock held for project ${projectNumber} moves.`
        : `${m.sku} is already a Stores item, so it stays in its category.`);
    }
    if (item.category && !['CONSUMABLES', 'FASTENERS_SLUGS_INSULATION', 'TOOLING_PPE_ELECTRICAL'].includes(item.category)) throw err('VALIDATION_ERROR', 'Invalid move payload');
  }
  const at = new Date().toISOString();
  for (const item of items) {
    const m = findMaterial(item.materialId)!;
    // As the server: the project's held stock to Stores stock, at each location, as a linked pair.
    let heldMoved = 0;
    for (const b of ownHeld.filter((x) => x.materialId === m.id && x.quantity > 0)) {
      const outId = nextId('t');
      const inId = nextId('t');
      const note = `Moved to Stores: project ${projectNumber} is closed`;
      state.transactions.push(
        { id: outId, postedAt: at, type: 'TRANSFER_OUT', materialId: m.id, locationId: b.locationId, heldForProject: projectNumber!, quantity: String(-b.quantity), actorId: 'user-1', reasonNote: note, referenceType: 'MoveToStores', referenceId: projectNumber!, pairedWithId: inId },
        { id: inId, postedAt: at, type: 'TRANSFER_IN', materialId: m.id, locationId: b.locationId, quantity: String(b.quantity), actorId: 'user-1', reasonNote: note, referenceType: 'MoveToStores', referenceId: projectNumber!, pairedWithId: outId },
      );
      heldMoved += b.quantity;
    }
    const changesItem = m.category === 'PROJECT_MATERIAL' && (!m.projectNumber || m.projectNumber === projectNumber);
    const toCategory = changesItem ? item.category! : m.category;
    // As the server, each move is in the Activity.
    MOCK_AUDIT.unshift({
      id: nextId('audit'), action: 'MOVE_TO_STORES', entityType: 'Material', entityId: m.id,
      before: { category: m.category, projectNumber: m.projectNumber ?? null },
      after: { category: toCategory, projectNumber: changesItem ? null : m.projectNumber ?? null, ...(heldMoved > 0 ? { heldMoved: String(heldMoved), fromProject: projectNumber } : {}) }, createdAt: at, actorId: 'user-1',
    });
    if (changesItem) Object.assign(m, { category: item.category, projectNumber: null, requiredStock: '0' });
  }
  return { moved: items.length };
}

/** Stores stock of an item at a location, unless a project is given. */
function getBalance(materialId: string, locationId: string, heldForProject: string | null = null): number {
  return state.transactions
    .filter((t) => t.materialId === materialId && t.locationId === locationId && (t.heldForProject ?? null) === heldForProject)
    .reduce((acc, t) => acc + Number(t.quantity), 0);
}

// The room a location stands in, as GET /locations returns it.
/** As the server (system audit A4): items with stock above zero here, and how many have some held for a project. */
function mockStockedItems(balances: ReturnType<typeof computeBalances>, locationId: string): { inventoryCount: number; heldForProjectCount: number } {
  const here = balances.filter((b) => b.locationId === locationId && Number(b.quantity) > 0);
  return { inventoryCount: new Set(here.map((b) => b.materialId)).size, heldForProjectCount: new Set(here.filter((b) => b.heldForProject).map((b) => b.materialId)).size };
}

function mockLocationParent(l: MockLocation): { id: string; name: string; code: string | null; type: MockLocation['type'] } | null {
  const p = l.parentId ? findLocation(l.parentId) : undefined;
  return p ? { id: p.id, name: p.name, code: p.code ?? null, type: p.type } : null;
}

// As LocationService: the room exists, is active, is no rack and is not inside another; the location is not itself and holds nothing.
function mockAssertParent(parentId: string, childId?: string): void {
  if (parentId === childId) throw err('VALIDATION_ERROR', 'A location cannot be inside itself.');
  const p = findLocation(parentId);
  if (!p) throw err('VALIDATION_ERROR', 'The location it is inside does not exist.');
  if (!p.active) throw err('VALIDATION_ERROR', `${p.name} is inactive. Reactivate it to put locations inside it.`);
  if (p.type === 'RACK') throw err('VALIDATION_ERROR', `${p.name} is a rack. A location can be inside a room or area, not a rack.`);
  if (p.parentId) throw err('VALIDATION_ERROR', `${p.name} is itself inside another location. Locations go one level deep: choose a room or area that is not inside another.`);
  if (childId && state.locations.some((x) => x.parentId === childId)) {
    throw err('VALIDATION_ERROR', 'This location has locations inside it, so it cannot go inside another. Move them out first.');
  }
}

// As LocationService: a location inside an inactive room stays inactive until the room is reactivated.
function mockAssertRoomActive(name: string, parentId: string | undefined): void {
  const room = parentId ? findLocation(parentId) : undefined;
  if (room && !room.active) throw err('VALIDATION_ERROR', `${name} is inside ${room.name}, which is inactive. Reactivate ${room.name} first, or move ${name} out of it.`);
}

function mockAssertNoActiveChildren(l: MockLocation): void {
  const inside = state.locations.filter((x) => x.parentId === l.id && x.active).length;
  if (inside > 0) throw err('CONFLICT', `${l.name} has ${inside} active location${inside === 1 ? '' : 's'} inside it. Move or deactivate them first.`, { locations: inside });
}

interface MockDependencyCounts {
  locations: number; goodsReceiptLines: number; inventoryTransactions: number; inventoryBalances: number;
  adjustmentRequests: number; issueRequestLines: number; toolRepairs: number;
}

/** As the server's dependencyCounts: every record that keeps a location from being deleted. */
function mockLocationDependencyCounts(locationId: string): MockDependencyCounts {
  const balances = computeBalances();
  return {
    locations: state.locations.filter((l) => l.parentId === locationId).length,
    goodsReceiptLines: state.goodsReceipts.reduce((acc, g) => acc + g.lines.filter((l) => l.locationId === locationId).length, 0),
    inventoryTransactions: state.transactions.filter((t) => t.locationId === locationId).length,
    inventoryBalances: balances.filter((b) => b.locationId === locationId).length,
    adjustmentRequests: state.adjustmentRequests.filter((r) => r.locationId === locationId).length,
    issueRequestLines: state.issueRequests.reduce((acc, r) => acc + r.lines.filter((l) => l.locationId === locationId).length, 0),
    toolRepairs: state.toolRepairs.filter((r) => r.locationId === locationId).length,
  };
}

/** What to do about each kind of blocker, as the server's adviceFor says it. */
function mockLocationAdvice(kinds: string[]): string {
  const steps = ([
    ['LOCATIONS', 'move the locations inside it out or deactivate them'],
    ['STOCK', 'issue, move or write off the stock'],
    ['LOAN', 'check the tools in'],
    ['APPROVAL', 'have the adjustments approved or rejected'],
    ['SETTING', 'choose another place for project deliveries on Settings → Inventory'],
  ] as const).filter(([kind]) => kinds.includes(kind)).map(([, text]) => text);
  const joined = steps.length > 1 ? `${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]}` : steps[0] ?? '';
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

/** "1 movement and 2 tool repairs", as the server says it. */
function mockDependencyText(c: MockDependencyCounts): string {
  const parts = ([
    [c.inventoryTransactions, 'movement', 'movements'],
    [c.inventoryBalances, 'stock line', 'stock lines'],
    [c.goodsReceiptLines, 'receipt line', 'receipt lines'],
    [c.adjustmentRequests, 'write-off or count request', 'write-off or count requests'],
    [c.issueRequestLines, 'project issue request line', 'project issue request lines'],
    [c.toolRepairs, 'tool repair', 'tool repairs'],
  ] as const).filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
}

// ── Mock users store (admin) ───────────────────────────────────────────
interface MockAdminUser {
  id: string;
  email: string;
  name: string;
  active: boolean;
  createdAt: string;
  roles: Array<{ role: { name: 'ADMIN' | 'STORE_CONTROLLER' | 'PROCUREMENT' | 'APPROVER' | 'TECHNICIAN' | 'VIEWER' | 'PROCUREMENT_MANAGER' | 'DIRECTOR' | 'CEO' | 'WORKSHOP_MANAGER' | 'SALES' | 'QUALITY_ENGINEER' | 'TIMEKEEPER' | 'SUPERVISOR' } }>;
  /** Largest order (rand, incl. VAT) they may approve; null: no limit. */
  approvalLimit?: string | null;
}
const SEED_USERS: MockAdminUser[] = [
  { id: 'user-1', email: 'admin@afrinov.local', name: 'System Administrator (dev)', active: true, createdAt: new Date('2026-01-01').toISOString(), roles: [{ role: { name: 'ADMIN' } }] },
  { id: 'user-2', email: 'store@afrinov.local', name: 'Store Controller', active: true, createdAt: new Date('2026-01-15').toISOString(), roles: [{ role: { name: 'STORE_CONTROLLER' } }] },
  { id: 'user-3', email: 'procurement@afrinov.local', name: 'Procurement Lead', active: true, createdAt: new Date('2026-02-01').toISOString(), roles: [{ role: { name: 'PROCUREMENT' } }] },
  { id: 'user-4', email: 'viewer@afrinov.local', name: 'Read-only Viewer', active: false, createdAt: new Date('2026-03-01').toISOString(), roles: [{ role: { name: 'VIEWER' } }] },
];
let mockUsers: MockAdminUser[] = JSON.parse(JSON.stringify(SEED_USERS));

function recordAudit(action: string, entityId: string, before: unknown, after: unknown): void {
  MOCK_AUDIT.unshift({
    id: nextId('audit'),
    action,
    entityType: 'User',
    entityId,
    before,
    after,
    createdAt: new Date().toISOString(),
    actorId: 'user-1',
  });
}

/** A recipient's trade by name, and whether it is still in use (F20-9), as the server sends it. */
function mockTradeOf(r: MockRecipient): { id: string; role: string; active: boolean } | null {
  const rate = r.labourRateId ? state.labourRates.find((x) => x.id === r.labourRateId) : undefined;
  return rate ? { id: rate.id, role: rate.role, active: rate.active } : null;
}

/** As the server's checkTrade: only a person has one, and only a trade in use. */
function mockCheckTrade(labourRateId: string | null | undefined, type: MockRecipient['type']): void {
  if (!labourRateId) return;
  if (type !== 'WORKER' && type !== 'CONTRACTOR') throw err('VALIDATION_ERROR', 'Only a worker or contractor has a trade.');
  if (!state.labourRates.find((x) => x.id === labourRateId)?.active) throw err('VALIDATION_ERROR', 'Choose a trade that is on the Labour rates list and in use.');
}

/** As the server's checkAccount (F20-7): a person's account, active, neither an Admin's nor a client's, linked to nobody else. */
function mockCheckAccount(userId: string, type: MockRecipient['type'], exceptId?: string): void {
  if (type !== 'WORKER' && type !== 'CONTRACTOR') throw err('VALIDATION_ERROR', 'Only a worker or contractor is linked to a user account: a machine or site is collected for by someone else.');
  const u = mockUsers.find((x) => x.id === userId);
  if (!u) throw err('NOT_FOUND', 'User not found');
  if (!u.active) throw err('VALIDATION_ERROR', 'That user account is inactive.');
  const roles = u.roles.map((x) => x.role.name as string);
  if (roles.length === 0 || roles.includes('ADMIN') || roles.includes('CLIENT')) throw err('VALIDATION_ERROR', 'That account is an Admin’s or a client’s. Link the account of the person who collects at the counter.');
  if (state.recipients.some((r) => r.userId === userId && r.id !== exceptId)) throw err('CONFLICT', 'That user account is already linked to another recipient.');
}

const mockUsersApi = {
  list(): MockAdminUser[] { return mockUsers; },
  // As the server (F20-7): with forRecipient, only accounts a recipient may be linked to.
  listForLookup(forRecipient?: string): Array<{ id: string; name: string }> {
    const linkedTo = (u: MockAdminUser) => state.recipients.find((r) => r.userId === u.id);
    const linkable = (u: MockAdminUser) => {
      const roles = u.roles.map((r) => r.role.name as string);
      const own = linkedTo(u);
      // Already this recipient's: listed whatever its roles, even if inactive, so the form shows what is saved.
      if (own) return own.id === forRecipient;
      return u.active && roles.length > 0 && !roles.includes('ADMIN') && !roles.includes('CLIENT');
    };
    return mockUsers.filter((u) => (forRecipient ? linkable(u) : u.active)).map((u) => ({ id: u.id, name: u.name }));
  },
  create(b: { email: string; name: string; password: string; roleNames: string[] }): MockAdminUser {
    if (mockUsers.some((u) => u.email.toLowerCase() === b.email.toLowerCase())) {
      throw err('CONFLICT', 'Email already in use');
    }
    const created: MockAdminUser = {
      id: nextId('user'),
      email: b.email.toLowerCase(),
      name: b.name,
      active: true,
      createdAt: new Date().toISOString(),
      roles: b.roleNames.map((r) => ({ role: { name: r as MockAdminUser['roles'][number]['role']['name'] } })),
    };
    mockUsers.push(created);
    recordAudit('CREATE', created.id, null, { email: created.email, name: created.name, roles: b.roleNames });
    return created;
  },
  update(id: string, b: { name?: string; active?: boolean; roleNames?: string[] }): MockAdminUser {
    const u = mockUsers.find((x) => x.id === id);
    if (!u) throw err('NOT_FOUND', 'User not found');
    const before = { name: u.name, active: u.active, roles: u.roles.map((r) => r.role.name) };
    if (b.name !== undefined) u.name = b.name;
    if (b.active !== undefined) u.active = b.active;
    if (b.roleNames !== undefined) {
      u.roles = b.roleNames.map((r) => ({ role: { name: r as MockAdminUser['roles'][number]['role']['name'] } }));
    }
    const after = { name: u.name, active: u.active, roles: u.roles.map((r) => r.role.name) };
    recordAudit('UPDATE', u.id, before, after);
    return u;
  },
};

function mockBands(): StatusBands {
  return {
    urgentBelowPercent: Number(MOCK_SETTINGS['inventory.urgentBelowPercent']?.value ?? 20),
    warningBelowPercent: Number(MOCK_SETTINGS['inventory.warningBelowPercent']?.value ?? 40),
  };
}

// The supplier of the latest posted goods receipt with this item, as the backend reports it.
function lastSupplierOf(materialId: string): { id: string; name: string; receivedAt: string } | null {
  const latest = state.goodsReceipts
    .filter((g) => g.status === 'POSTED' && g.lines.some((l) => l.materialId === materialId))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))[0];
  if (!latest) return null;
  const name = state.suppliers.find((s) => s.id === latest.supplierId)?.name;
  return name ? { id: latest.supplierId, name, receivedAt: new Date(latest.receivedAt).toISOString() } : null;
}

// Mirrors ReportingService.stockStatus.
/** Units of a tool out on loan: lent less what came back (see the backend's tool-loans.ts). */
function onLoanOf(materialId: string): number {
  return -state.transactions
    .filter((t) => t.materialId === materialId && (t.type === 'LOAN' || t.type === 'LOAN_RETURN'))
    .reduce((a, t) => a + Number(t.quantity), 0);
}

/** The Stores order lines still to come in for an item, soonest due first (the server's onOrderByMaterial). */
function onOrderOf(materialId: string) {
  // As the server: not counted with procurement off, when those orders can't be received.
  if (!PROCUREMENT_ENABLED) return [];
  return state.purchaseOrders
    .filter((po) => (po.status === 'APPROVED' || po.status === 'PARTIALLY_RECEIVED') && po.projectNumber == null)
    .flatMap((po) => po.lines
      .filter((l) => l.materialId === materialId && Number(l.orderedQty) > Number(l.receivedQty))
      .map((l) => ({
        purchaseOrderId: po.id, number: po.number,
        outstanding: String(Number(l.orderedQty) - Number(l.receivedQty)),
        dueDate: (l.deliveryDate ?? po.expectedDeliveryDate ?? null)?.slice(0, 10) ?? null,
      })))
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.number.localeCompare(b.number));
}

type MockStockLine = { quantity: number; heldForProject?: string | null };

// As the server (catalogue.service.ts).
function mockStockState(lines: MockStockLine[]): StockState {
  const total = (held: boolean) => lines.filter((l) => !!l.heldForProject === held).reduce((a, l) => a + l.quantity, 0);
  if (total(false) > 0) return 'IN_STOCK';
  if (total(true) > 0) return 'HELD_FOR_PROJECT';
  return lines.length > 0 ? 'OUT_OF_STOCK' : 'NEVER_RECEIVED';
}

// Mirrors summarise in catalogue.service.ts.
function computeCatalogueSummary(): CatalogueSummary {
  const lines = computeStockLines();
  const tabs = { STORES: 0, TOOLS: 0, PROJECTS: 0 };
  const states: Record<StockState, number> = { IN_STOCK: 0, HELD_FOR_PROJECT: 0, OUT_OF_STOCK: 0, NEVER_RECEIVED: 0 };
  const stock = { lines: 0, items: 0, tools: 0 };
  const notOnStock = { items: 0, tools: 0 };
  for (const m of state.materials) {
    const tab = catalogueTabOf(m.category);
    tabs[tab] += 1;
    if (tab === 'PROJECTS') continue;
    const mine = lines.filter((b) => b.materialId === m.id);
    const onStock = mine.filter((b) => !b.heldForProject).length;
    const tool = tab === 'TOOLS' ? 1 : 0;
    states[mockStockState(mine)] += 1;
    stock.lines += onStock;
    if (onStock > 0) {
      stock.items += 1;
      stock.tools += tool;
    } else {
      notOnStock.items += 1;
      notOnStock.tools += tool;
    }
  }
  const active = state.materials.filter((m) => m.active).length;
  return {
    items: state.materials.length, active, inactive: state.materials.length - active, tabs, stock, notOnStock, states,
    toolsListed: state.materials.filter((m) => m.category === 'TOOLS' && m.active).length,
  };
}

function computeStockStatus(filter: { status?: StockStatus[]; category?: string; section?: 'STORES' | 'PROJECTS' | 'ALL'; includeInactive?: boolean }) {
  // As the server: status, reorder and value count Stores stock, not stock held for a project.
  const allLines = computeStockLines();
  const balances = allLines.filter((b) => !b.heldForProject);
  const bands = mockBands();
  const order: Record<StockStatus, number> = { URGENT: 0, WARNING: 1, OK: 2, NOT_SET: 3 };
  // As the server: re-ordering is for Stores, so Projects material is left out unless asked for.
  const section = filter.section ?? 'STORES';
  const inSection = (category: string) => section === 'ALL' || (category === 'PROJECT_MATERIAL') === (section === 'PROJECTS');
  return state.materials
    .filter((m) => (filter.includeInactive || m.active) && (!filter.category || m.category === filter.category) && inSection(m.category))
    .map((m) => {
      const mine = balances.filter((b) => b.materialId === m.id);
      const onHand = mine.reduce((a, b) => a + b.quantity, 0);
      const lines = allLines.filter((b) => b.materialId === m.id);
      const lent = onLoanOf(m.id);
      const item = classifyItem(onHand + lent, Number(m.requiredStock), bands);
      const orders = onOrderOf(m.id);
      const ordered = orders.reduce((a, o) => a + Number(o.outstanding), 0);
      return {
        materialId: m.id, sku: m.sku, name: m.name, category: m.category, unitOfMeasure: m.unitOfMeasure,
        requiredStock: String(Number(m.requiredStock)), onHand: String(onHand), onLoan: String(lent),
        heldForProjects: String(lines.filter((b) => b.heldForProject).reduce((a, b) => a + b.quantity, 0)),
        stockState: mockStockState(lines), active: m.active,
        onOrder: String(ordered), orders,
        percentOfRequired: item.percentOfRequired, status: item.status,
        reorderQuantity: String(Math.max(0, Math.round((item.reorderQuantity - ordered) * 10000) / 10000)),
        unitCost: m.unitCost === undefined || m.unitCost === null ? null : String(m.unitCost),
        locations: mine
          .filter((b) => b.quantity !== 0)
          .map((b) => ({ locationId: b.locationId, locationName: findLocation(b.locationId)?.name ?? '—', quantity: String(b.quantity) }))
          .sort((a, b) => a.locationName.localeCompare(b.locationName)),
        lastSupplier: lastSupplierOf(m.id),
        projectNumber: m.projectNumber ?? null,
        project: projectInfo(m.projectNumber),
      };
    })
    .filter((r) => !filter.status || filter.status.length === 0 || filter.status.includes(r.status))
    .sort((a, b) => order[a.status] - order[b.status] || (a.percentOfRequired ?? Infinity) - (b.percentOfRequired ?? Infinity) || a.name.localeCompare(b.name));
}

// Mirrors ReportingService.stockValue: on hand x unit price per category, and
// items by status; stock held for a project counts its value under that project.
function computeStockValue() {
  const order = ['CONSUMABLES', 'FASTENERS_SLUGS_INSULATION', 'TOOLING_PPE_ELECTRICAL', 'PROJECT_MATERIAL', 'TOOLS'];
  // Each total is the items in it, with what each has on hand.
  type Bucket = Map<string, number>;
  const add = (bucket: Bucket, materialId: string, quantity: number) => bucket.set(materialId, (bucket.get(materialId) ?? 0) + quantity);
  const bucketOf = (map: Map<string, Bucket>, key: string) => map.get(key) ?? map.set(key, new Map()).get(key)!;
  const cats = new Map<string, Bucket>();
  const sections: Record<'STORES' | 'PROJECTS', Bucket> = { STORES: new Map(), PROJECTS: new Map() };
  const projects = new Map<string, Bucket>();
  // Per project, the items it holds as leftovers (Stores stock), which Move to Stores takes.
  const leftovers = new Map<string, Set<string>>();
  const status = { URGENT: 0, WARNING: 0, OK: 0, NOT_SET: 0, outOfStock: 0 };
  const rows = computeStockStatus({ section: 'ALL' });
  // As the server: Move to Stores refuses an item held for another project.
  const holdersOf = new Map<string, Set<string>>();
  for (const b of computeBalances()) if (b.heldForProject && b.quantity > 0) holdersOf.set(b.materialId, (holdersOf.get(b.materialId) ?? new Set()).add(b.heldForProject));
  const movableFor = (project: string, materialId: string) => [...(holdersOf.get(materialId) ?? [])].every((h) => h === project);
  const byId = new Map(rows.map((r) => [r.materialId, r]));
  const sectionOfRow = (category: string) => (category === 'PROJECT_MATERIAL' ? 'PROJECTS' : 'STORES');
  for (const r of rows) {
    const onHand = Number(r.onHand);
    const section = sectionOfRow(r.category);
    add(bucketOf(cats, r.category), r.materialId, onHand);
    add(sections[section], r.materialId, onHand);
    if (section === 'PROJECTS') {
      add(bucketOf(projects, r.projectNumber ?? ''), r.materialId, onHand);
      if (onHand > 0 && movableFor(r.projectNumber ?? '', r.materialId)) leftovers.set(r.projectNumber ?? '', (leftovers.get(r.projectNumber ?? '') ?? new Set()).add(r.materialId));
    }
    if (section === 'STORES') {
      if (onHand <= 0) status.outOfStock++;
      status[r.status]++;
    }
  }
  for (const b of computeBalances()) {
    const r = byId.get(b.materialId);
    if (!r || !b.heldForProject || b.quantity === 0) continue;
    add(bucketOf(cats, r.category), r.materialId, b.quantity);
    add(sections[sectionOfRow(r.category)], r.materialId, b.quantity);
    add(bucketOf(projects, b.heldForProject), r.materialId, b.quantity);
    // As the server: held stock is moved to Stores with its item once the project closes.
    if (b.quantity > 0 && movableFor(b.heldForProject, r.materialId)) leftovers.set(b.heldForProject, (leftovers.get(b.heldForProject) ?? new Set()).add(r.materialId));
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const sum = (bucket: Bucket) => {
    const t = { items: bucket.size, itemsInStock: 0, value: 0, unpriced: 0 };
    for (const [materialId, onHand] of bucket) {
      if (onHand <= 0) continue;
      t.itemsInStock++;
      const unitCost = byId.get(materialId)!.unitCost;
      if (unitCost === null) t.unpriced++;
      else t.value += onHand * Number(unitCost);
    }
    return t;
  };
  const rounded = (t: ReturnType<typeof sum>) => ({ ...t, value: round2(t.value) });
  const catTotals = [...cats].map(([category, bucket]) => [category, sum(bucket)] as const);
  const total = catTotals.reduce(
    (a, [, c]) => ({ items: a.items + c.items, itemsInStock: a.itemsInStock + c.itemsInStock, value: a.value + c.value, unpriced: a.unpriced + c.unpriced }),
    { items: 0, itemsInStock: 0, value: 0, unpriced: 0 },
  );
  return {
    currency: String(MOCK_SETTINGS['general.defaultCurrency']?.value ?? 'ZAR'),
    categories: catTotals
      .sort(([a], [b]) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99))
      .map(([category, c]) => ({ category, ...c, value: round2(c.value), share: total.value > 0 ? Math.round((c.value / total.value) * 1000) / 1000 : 0 })),
    total: rounded(total),
    sections: { STORES: rounded(sum(sections.STORES)), PROJECTS: rounded(sum(sections.PROJECTS)) },
    projects: [...projects]
      .map(([key, bucket]) => {
        const info = projectInfo(key || null);
        return { projectNumber: key || null, name: info?.name ?? null, status: info?.status ?? null, ...rounded(sum(bucket)), leftovers: leftovers.get(key)?.size ?? 0 };
      })
      .sort((a, b) => (a.projectNumber === null ? 1 : b.projectNumber === null ? -1 : a.projectNumber.localeCompare(b.projectNumber))),
    status,
  };
}

/** A project's name and status, as the server includes them with Projects material. */
function projectInfo(projectNumber: string | null | undefined): { name: string | null; status: string } | null {
  const p = projectNumber ? state.projects.find((x) => x.projectNumber === projectNumber) : undefined;
  return p ? { name: p.name ?? null, status: p.status } : null;
}

function computeCurrentStock(qs: Record<string, string>): MockStockRow[] {
  const balances = computeBalances();
  const bands = mockBands();
  const alertsOn = MOCK_SETTINGS['inventory.enableStockAlerts']?.value !== false;
  // As the server: an item's status counts its Stores stock only.
  const totals = new Map<string, number>();
  for (const b of balances) if (!b.heldForProject) totals.set(b.materialId, (totals.get(b.materialId) ?? 0) + b.quantity);
  const matMap = new Map(state.materials.map((m) => [m.id, m]));
  const locMap = new Map(state.locations.map((l) => [l.id, l]));
  const rows: MockStockRow[] = [];
  for (const b of balances) {
    const m = matMap.get(b.materialId);
    const l = locMap.get(b.locationId);
    if (!m || !l) continue;
    if (qs.materialId && b.materialId !== qs.materialId) continue;
    if (qs.locationId && b.locationId !== qs.locationId) continue;
    if (qs.category && m.category !== qs.category) continue;
    const required = Number(m.requiredStock);
    rows.push({
      materialId: m.id,
      materialSku: m.sku,
      materialName: m.name,
      category: m.category,
      projectNumber: m.projectNumber ?? null,
      project: projectInfo(m.projectNumber),
      heldForProject: b.heldForProject,
      unitOfMeasure: m.unitOfMeasure,
      requiredStock: String(required),
      locationId: l.id,
      locationName: l.name,
      locationType: l.type,
      materialActive: m.active,
      locationActive: l.active,
      quantity: String(b.quantity),
      ...(() => {
        const item = classifyItem((totals.get(m.id) ?? 0) + onLoanOf(m.id), required, bands);
        return { belowThreshold: alertsOn && needsAttention(item.status), stockStatus: alertsOn ? item.status : null, percentOfRequired: item.percentOfRequired, onLoan: String(onLoanOf(m.id)) };
      })(),
    });
  }
  return rows.sort((a, b) => a.materialSku.localeCompare(b.materialSku) || a.locationName.localeCompare(b.locationName));
}

/**
 * Mirrors historyWhere (apps/backend/src/modules/inventory/inventory.service.ts):
 * days are whole UTC days with the last one included; newest first, ties by id.
 */
/** Mirrors dayRange (apps/backend/src/shared/dates.ts): whether a time falls in the from/to range. */
function inDayRange(qs: Record<string, string>): (iso: string) => boolean {
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const time = (v: string, name: string) => {
    const d = new Date(day.test(v) ? `${v}T00:00:00.000Z` : v);
    if (Number.isNaN(d.getTime())) throw err('VALIDATION_ERROR', `Invalid ${name} date`);
    return d;
  };
  const start = qs.from ? time(qs.from, 'from') : null;
  const end = qs.to ? time(qs.to, 'to') : null;
  if (start && end && start > end) throw err('VALIDATION_ERROR', 'The start date is after the end date');
  const endExclusive = !!end && day.test(qs.to!);
  if (end && endExclusive) end.setUTCDate(end.getUTCDate() + 1);
  return (iso) => {
    const at = new Date(iso);
    return !(start && at < start) && !(end && (endExclusive ? at >= end : at > end));
  };
}

/** Rows older than a paging cursor (`<time>_<id>`), newest first. */
function olderThan<T extends { id: string }>(rows: T[], cursor: string | undefined, timeOf: (r: T) => string): T[] {
  if (!cursor) return rows;
  const cut = cursor.lastIndexOf('_');
  const at = cursor.slice(0, cut);
  const id = cursor.slice(cut + 1);
  if (cut < 1 || !id) throw err('VALIDATION_ERROR', 'Invalid paging cursor');
  return rows.filter((r) => timeOf(r) < at || (timeOf(r) === at && r.id < id));
}

function filterHistory(qs: Record<string, string>): MockInventoryTransaction[] {
  const inRange = inDayRange(qs);
  const needle = qs.q?.trim().toLowerCase();
  const scope = mockLocationScope(qs);
  return state.transactions
    .filter((t) => {
      if (qs.materialId && t.materialId !== qs.materialId) return false;
      if (qs.type && !qs.report && t.type !== qs.type) return false;
      if (qs.report === 'issued' && t.type !== 'ISSUE') return false;
      if (qs.report === 'transfers' && t.type !== 'TRANSFER_OUT') return false;
      if (qs.report === 'loans' && t.type !== 'LOAN' && t.type !== 'LOAN_RETURN') return false;
      if (qs.report === 'returned' && t.type !== 'RETURN') return false;
      if (qs.report === 'writeoffs' && (t.type !== 'ADJUSTMENT' || t.referenceType === 'StockCount')) return false;
      // As the server: stock used for the project, and its own stock (held for it).
      if (qs.projectNumber && t.projectNumber !== qs.projectNumber && t.heldForProject !== qs.projectNumber) return false;
      if (scope ? !scope.includes(t.locationId) : qs.locationId && t.locationId !== qs.locationId) return false;
      if (qs.actorId && t.actorId !== qs.actorId) return false;
      if (qs.recipientId && (qs.recipientId === '__none__' ? !!t.recipientId : t.recipientId !== qs.recipientId)) return false;
      // As the server: on write-offs, nobody known means damage, loss or scrap with nobody named.
      if (qs.report === 'writeoffs' && qs.recipientId === '__none__' && !RESPONSIBLE_REASONS.has(t.reasonCode ?? '')) return false;
      if (!inRange(t.postedAt)) return false;
      if (needle) {
        const m = findMaterial(t.materialId);
        const hay = [m?.sku, m?.name, findLocation(t.locationId)?.name, t.projectNumber, t.heldForProject, state.recipients.find((r) => r.id === t.recipientId)?.name]
          .filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    })
    .sort((a, b) => b.postedAt.localeCompare(a.postedAt) || b.id.localeCompare(a.id));
}

// Mirrors ActivityService (apps/backend/src/modules/audit/activity.service.ts)
// for what the mock records: users.
const ACTIVITY_TYPES = ['Material', 'Location', 'Rack', 'Project', 'Recipient', 'Supplier', 'User', 'WorkbookImport'];

function listActivity(qs: Record<string, string>) {
  const inRange = inDayRange(qs);
  const rows = MOCK_AUDIT
    .filter((a) => ACTIVITY_TYPES.includes(a.entityType)
      && (!qs.entityType || a.entityType === qs.entityType)
      && (!qs.actorId || a.actorId === qs.actorId)
      && inRange(a.createdAt))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const limit = Math.min(qs.limit ? Number(qs.limit) : 100, 500);
  return olderThan(rows, qs.before, (a) => a.createdAt).slice(0, limit).map((a) => {
    const after = (a.after ?? {}) as Record<string, unknown>;
    const before = (a.before ?? {}) as Record<string, unknown>;
    let summary = `${a.action.charAt(0)}${a.action.slice(1).toLowerCase().replace(/_/g, ' ')} ${a.entityType} ${a.entityId}`;
    const link: string | null = null;
    if (a.entityType === 'User') {
      const name = (after.name ?? before.name ?? mockUsers.find((u) => u.id === a.entityId)?.name ?? 'a user') as string;
      summary = a.action === 'CREATE' ? `Added user ${name}` : `Edited user ${name}`;
    }
    return {
      id: a.id, cursor: `${a.createdAt}_${a.id}`, at: a.createdAt, action: a.action, entityType: a.entityType, entityId: a.entityId,
      actorId: a.actorId, actorName: a.actorId ? mockUsers.find((u) => u.id === a.actorId)?.name ?? 'Unknown user' : 'System', summary, link,
    };
  });
}

/** The slip an issue line belongs to; earlier lines (no issue id) are their own slip, as the backfill does. */
function slipOf(t: MockInventoryTransaction): string | undefined {
  if (t.type !== 'ISSUE' || t.reversesId) return undefined;
  return t.issueId ?? t.id;
}

// Mirrors InventoryService.issueSlips: slips chosen by any matching line, newest first, with all their lines.
function listIssueSlips(qs: Record<string, string>) {
  const matching = filterHistory({ ...qs, report: 'issued' }).filter((t) => slipOf(t));
  const heads = new Map<string, MockInventoryTransaction>();
  for (const t of matching) if (!heads.has(slipOf(t)!)) heads.set(slipOf(t)!, t);
  const ordered = [...heads.entries()]
    .map(([id, t]) => ({ id, at: t.postedAt }))
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id));
  const limit = Math.min(qs.limit ? Number(qs.limit) : 50, 200);
  return olderThan(ordered, qs.before, (h) => h.at).slice(0, limit).map((h) => {
    const lines = state.transactions
      .filter((t) => slipOf(t) === h.id)
      .map((t) => enrichMovement(t))
      .sort((a, b) => a.materialName.localeCompare(b.materialName));
    const first = lines[0];
    return {
      id: h.id, cursor: `${h.at}_${h.id}`, issuedAt: h.at, recipientId: first?.recipientId ?? null,
      recipientName: first?.recipientName ?? null, recipientType: first?.recipientType ?? null,
      projectNumber: first?.projectNumber ?? null, issuedByName: first?.actorName ?? 'Unknown user', lines,
      receipt: mockReceiptOf(h.id),
    };
  })
    // As the server's receipt=confirmed|unconfirmed (after paging, which is close enough for the demo).
    .filter((s) => !qs.receipt || (qs.receipt === 'disputed'
      ? s.receipt?.method === 'NONE' && s.receipt.reason === 'DISPUTED'
      : (qs.receipt === 'confirmed') === (!!s.receipt && s.receipt.method !== 'NONE')));
}

// Mirrors StockReceiptService.list: posted deliveries for a delivery-date range, newest first.
function listReceipts(qs: Record<string, string>) {
  const inRange = inDayRange(qs);
  const needle = qs.q?.trim().toLowerCase();
  const rows = state.goodsReceipts
    .filter((g) => g.status === 'POSTED' && inRange(g.receivedAt)
      && (!qs.supplierId || g.supplierId === qs.supplierId)
      && (!qs.locationId || g.lines.some((l) => (mockLocationScope(qs) ?? [qs.locationId]).includes(l.locationId)))
      && (!needle || [g.number, g.deliveryRef, findSupplier(g.supplierId)?.name, ...g.lines.flatMap((l) => [findMaterial(l.materialId)?.sku, findMaterial(l.materialId)?.name])]
        .filter(Boolean).join(' ').toLowerCase().includes(needle)))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.id.localeCompare(a.id));
  const limit = Math.min(qs.limit ? Number(qs.limit) : 50, 200);
  return olderThan(rows, qs.before, (g) => g.receivedAt).slice(0, limit).map((g) => ({
    // The demo books each delivery on its note's date.
    id: g.id, cursor: `${g.receivedAt}_${g.id}`, number: g.number, receivedAt: g.receivedAt, postedAt: g.receivedAt,
    supplierName: findSupplier(g.supplierId)?.name ?? 'Unknown supplier', deliveryRef: g.deliveryRef ?? null,
    receivedByName: mockUsers.find((u) => u.id === 'user-1')?.name ?? 'Unknown user',
    lines: g.lines.map((l) => {
      const m = findMaterial(l.materialId);
      return { materialId: l.materialId, sku: m?.sku ?? l.materialId, name: m?.name ?? 'Unknown', unitOfMeasure: m?.unitOfMeasure ?? '', locationName: findLocation(l.locationId)?.name ?? l.locationId, quantity: l.quantity };
    }).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

// Mirrors StockCountService.list: posted counts, newest first, with the differences each adjusted.
function listCounts(qs: Record<string, string>) {
  const inRange = inDayRange(qs);
  const rows = MOCK_AUDIT
    .filter((a) => a.entityType === 'StockCount' && inRange(a.createdAt)
      && (!qs.actorId || a.actorId === qs.actorId)
      && (!qs.locationId || (mockLocationScope(qs) ?? [qs.locationId]).includes((a.after as { locationId?: string } | null)?.locationId ?? '')))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const limit = Math.min(qs.limit ? Number(qs.limit) : 50, 200);
  return olderThan(rows, qs.before, (a) => a.createdAt).slice(0, limit).map((a) => {
    const f = (a.after ?? {}) as { locationId?: string; counted?: number; adjusted?: number; note?: string | null; kind?: 'FULL' | 'SPOT'; heldForProject?: string | null };
    return {
      kind: f.kind === 'FULL' ? 'FULL' : 'SPOT', heldForProject: f.heldForProject ?? null,
      id: a.entityId, cursor: `${a.createdAt}_${a.id}`, at: a.createdAt, locationId: f.locationId ?? null,
      locationName: findLocation(f.locationId ?? '')?.name ?? 'Unknown location',
      countedByName: a.actorId ? mockUsers.find((u) => u.id === a.actorId)?.name ?? 'Unknown user' : 'System',
      counted: Number(f.counted ?? 0), adjusted: Number(f.adjusted ?? 0), note: f.note ?? null,
      differences: state.transactions
        .filter((t) => t.referenceType === 'StockCount' && t.referenceId === a.entityId)
        .map((t) => {
          const m = findMaterial(t.materialId);
          return { materialId: t.materialId, sku: m?.sku ?? t.materialId, name: m?.name ?? 'Unknown', unitOfMeasure: m?.unitOfMeasure ?? '', quantity: t.quantity };
        })
        .sort((x, y) => x.name.localeCompare(y.name)),
      lines: MOCK_COUNT_LINES
        .filter((l) => l.countId === a.entityId)
        .map((l) => {
          const m = findMaterial(l.materialId);
          return { materialId: l.materialId, sku: m?.sku ?? l.materialId, name: m?.name ?? 'Unknown', unitOfMeasure: m?.unitOfMeasure ?? '', expected: String(l.expected), counted: String(l.counted), note: l.note };
        })
        .sort((x, y) => x.name.localeCompare(y.name)),
    };
  });
}

function enrichMovement(t: MockInventoryTransaction): MockMovementRow {
  const m = findMaterial(t.materialId);
  const l = findLocation(t.locationId);
  const actor = mockUsers.find((u) => u.id === t.actorId);
  return {
    id: t.id,
    cursor: `${t.postedAt}_${t.id}`,
    postedAt: t.postedAt,
    type: t.type,
    materialId: t.materialId,
    materialSku: m?.sku ?? t.materialId,
    materialName: m?.name ?? 'Unknown',
    unitOfMeasure: m?.unitOfMeasure ?? '',
    issueId: slipOf(t) ?? null,
    locationId: t.locationId,
    locationName: l?.name ?? t.locationId,
    quantity: t.quantity,
    actorId: t.actorId,
    actorName: actor?.name ?? 'Unknown',
    recipientId: t.recipientId,
    recipientName: state.recipients.find((r) => r.id === t.recipientId)?.name ?? null,
    recipientType: state.recipients.find((r) => r.id === t.recipientId)?.type ?? null,
    returnedQuantity: t.type === 'ISSUE' ? String(returnedAgainst(t.id)) : null,
    // As the server: on an issue, what was marked used up or broken so far; on a
    // return, what its counter visit marked; and whether the item asks for it.
    ...(() => {
      if (t.type === 'RETURN') {
        const booked = state.consumableOutcomes.filter((o) => o.returnTransactionId === t.id && !o.withdrawsId);
        const sum = (kind: string) => String(booked.filter((o) => o.outcome === kind).reduce((a, o) => a + o.quantity, 0));
        const bookedMarksLive = booked.some((o) => !state.consumableOutcomes.some((w) => w.withdrawsId === o.id));
        return { usedUpQuantity: sum('USED_UP'), brokenQuantity: sum('BROKEN'), trackUse: !!m?.trackUse, bookedMarksLive };
      }
      const c = t.type === 'ISSUE' ? closedOffOf(state.consumableOutcomes, t.id) : null;
      return { usedUpQuantity: c ? String(c.usedUp) : null, brokenQuantity: c ? String(c.broken) : null, trackUse: !!m?.trackUse };
    })(),
    otherLocationName: t.pairedWithId ? findLocation(state.transactions.find((x) => x.id === t.pairedWithId)?.locationId ?? '')?.name ?? null : null,
    // As the server: a return names the issue it came back from.
    returnOf: (() => {
      const i = t.type === 'RETURN' && t.referenceType === 'Return' ? state.transactions.find((x) => x.id === t.referenceId) : undefined;
      return i ? { id: i.id, postedAt: i.postedAt, issueId: slipOf(i) ?? null, locationName: findLocation(i.locationId)?.name ?? i.locationId } : null;
    })(),
    ...(() => {
      const gr = t.referenceType === 'GoodsReceipt' ? state.goodsReceipts.find((g) => g.id === t.referenceId) : undefined;
      // As the server (system audit A6, A7): a receipt line is reversed with its order, and can go back to the supplier.
      const line = gr && t.type === 'RECEIPT' ? gr.lines.find((l) => l.transactionId === t.id) : undefined;
      return {
        receiptNumber: gr?.number ?? null, supplierName: gr ? findSupplier(gr.supplierId)?.name ?? null : null, deliveryRef: gr?.deliveryRef ?? null,
        fromPurchaseOrder: !!gr?.purchaseOrderId && !line, againstOrder: !!gr?.purchaseOrderId, receiptId: gr?.id ?? null, receiptLineId: line?.id ?? null,
        returnedToSupplier: line ? String(line.returned ?? 0) : null, returnableToSupplier: line ? String(Number(line.quantity) - (line.returned ?? 0)) : null,
      };
    })(),
    reasonCode: t.reasonCode,
    reasonNote: t.reasonNote,
    projectNumber: t.projectNumber,
    // As the server: whose stock moved, the project it is held for or null for Stores stock (Qodo, PR #145).
    heldForProject: t.heldForProject ?? null,
    referenceType: t.referenceType,
    referenceId: t.referenceId,
    reversesId: t.reversesId,
    reversedById: state.transactions.find((r) => r.reversesId === t.id)?.id,
    ...(() => {
      // As the server: a check-out's agreed and current due date, a check-in's due date then and lateness.
      if (t.type === 'LOAN') return { dueOn: agreedDueOn(t), currentDueOn: loanDueOn(t), overdueOverrideReason: t.overdueOverrideReason ?? null };
      const loan = t.type === 'LOAN_RETURN' ? state.transactions.find((x) => x.id === t.referenceId && x.type === 'LOAN') : undefined;
      if (!loan) return {};
      const dueOn = loanDueOnAt(loan, t.postedAt);
      return { dueOn, daysLate: daysFrom(dueOn, utcDay(t.postedAt)) };
    })(),
  };
}

/** Which due date changes a Movements query lists, as the server's listsDueDateChanges and dueDateChangeWhere. */
function filterDueDateChanges(qs: Record<string, string>) {
  if (qs.type || (qs.report && qs.report !== 'loans')) return [];
  const inRange = inDayRange(qs);
  const needle = qs.q?.trim().toLowerCase();
  const scope = mockLocationScope(qs);
  return state.toolLoanExtensions.filter((c) => {
    const loan = state.transactions.find((t) => t.id === c.loanId);
    if (!loan) return false;
    if (qs.materialId && loan.materialId !== qs.materialId) return false;
    if (qs.projectNumber && loan.projectNumber !== qs.projectNumber) return false;
    if (scope ? !scope.includes(loan.locationId) : qs.locationId && loan.locationId !== qs.locationId) return false;
    if (qs.actorId && c.actorId !== qs.actorId) return false;
    if (qs.recipientId && (qs.recipientId === '__none__' ? !!loan.recipientId : loan.recipientId !== qs.recipientId)) return false;
    if (!inRange(c.createdAt)) return false;
    if (needle) {
      const m = findMaterial(loan.materialId);
      const hay = [m?.sku, m?.name, findLocation(loan.locationId)?.name, loan.projectNumber, state.recipients.find((r) => r.id === loan.recipientId)?.name]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

// As the server: used up or broken marks booked with nothing back on the shelf,
// and every withdrawal, by when and who, and by their issue for the rest.
function filterOutcomeEvents(qs: Record<string, string>) {
  if (qs.type || qs.issueIds || (qs.report && qs.report !== 'returned')) return [];
  const inRange = inDayRange(qs);
  const needle = qs.q?.trim().toLowerCase();
  const scope = mockLocationScope(qs);
  return state.consumableOutcomes.filter((o) => {
    if (!o.withdrawsId && o.returnTransactionId) return false;
    const issue = state.transactions.find((t) => t.id === o.issueTransactionId);
    if (!issue) return false;
    if (qs.materialId && issue.materialId !== qs.materialId) return false;
    if (qs.projectNumber && issue.projectNumber !== qs.projectNumber) return false;
    if (scope ? !scope.includes(issue.locationId) : qs.locationId && issue.locationId !== qs.locationId) return false;
    if (qs.actorId && o.actorId !== qs.actorId) return false;
    if (qs.recipientId && (qs.recipientId === '__none__' ? !!issue.recipientId : issue.recipientId !== qs.recipientId)) return false;
    if (!inRange(o.createdAt)) return false;
    if (needle) {
      const m = findMaterial(issue.materialId);
      const hay = [m?.sku, m?.name, findLocation(issue.locationId)?.name, issue.projectNumber, state.recipients.find((r) => r.id === issue.recipientId)?.name]
        .filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

/** A mark of its own, or a withdrawal, as a Movements row: its issue's item, place, person and project; no quantity. */
function outcomeEventRow(o: MockConsumableOutcome): MockMovementRow {
  const issue = state.transactions.find((t) => t.id === o.issueTransactionId)!;
  const base = enrichMovement(issue);
  return {
    ...base,
    id: o.id, cursor: `${o.createdAt}_${o.id}`, postedAt: o.createdAt, type: o.withdrawsId ? 'OUTCOME_WITHDRAWN' : o.outcome, quantity: null,
    actorId: o.actorId, actorName: mockUsers.find((u) => u.id === o.actorId)?.name ?? 'Unknown',
    reasonCode: undefined, reasonNote: o.note ?? undefined, referenceType: 'ConsumableOutcome', referenceId: issue.id,
    reversesId: undefined, reversedById: undefined, returnedQuantity: null,
    usedUpQuantity: o.outcome === 'USED_UP' ? String(o.quantity) : null, brokenQuantity: o.outcome === 'BROKEN' ? String(o.quantity) : null,
    otherLocationName: null,
    returnOf: { id: issue.id, postedAt: issue.postedAt, issueId: base.issueId ?? null, locationName: base.locationName },
    dueOn: null, previousDueOn: null, currentDueOn: null, daysLate: null, overdueOverrideReason: null,
  };
}

/** A due date change as a Movements row: its loan's item, place, person and project, and no quantity. */
/** As the server's blockersOf: what stands between an item and being deactivated. */
function deactivationBlockers(id: string) {
  const m = findMaterial(id);
  if (!m) throw err('NOT_FOUND', 'Material not found');
  const lines = state.transactions.filter((t) => t.materialId === id);
  const onHand = lines.reduce((n, t) => n + Number(t.quantity), 0);
  const onLoan = -lines.filter((t) => t.type === 'LOAN' || t.type === 'LOAN_RETURN').reduce((n, t) => n + Number(t.quantity), 0);
  const waiting = state.adjustmentRequests.filter((r) => r.status === 'PENDING' && r.materialId === id).length;
  const blockers: Array<{ kind: string; text: string; orderId?: string; projectNumber?: string | null }> = [];
  if (onHand > 0) blockers.push({ kind: 'STOCK', text: `${onHand} ${m.unitOfMeasure} on hand` });
  if (onLoan > 0) blockers.push({ kind: 'LOAN', text: `${onLoan} ${m.unitOfMeasure} out on loan` });
  if (waiting > 0) blockers.push({ kind: 'APPROVAL', text: `${waiting} adjustment${waiting === 1 ? '' : 's'} waiting for approval` });
  for (const po of state.purchaseOrders) {
    if (!['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)) continue;
    for (const l of po.lines) {
      const owed = Number(l.orderedQty) - Number(l.receivedQty ?? 0);
      if (l.materialId === id && owed > 0) blockers.push({ kind: 'ORDER', text: `Order ${po.number}: ${owed} ${m.unitOfMeasure} still owed`, orderId: po.id, projectNumber: po.projectNumber ?? null });
    }
  }
  return blockers;
}

/** As the server's setStatus: a change to the status it already has does nothing. */
function setMaterialStatus(id: string, b: { active: boolean; reasonCode: string; note?: string }) {
  const m = findMaterial(id);
  if (!m) throw err('NOT_FOUND', 'Material not found');
  const note = b.note?.trim() || null;
  if (b.reasonCode === 'OTHER' && !note) throw err('VALIDATION_ERROR', 'Add a note saying why');
  if (m.active === b.active) return m;
  if (!b.active) {
    const blockers = deactivationBlockers(id);
    if (blockers.length > 0) throw err('CONFLICT', `${m.sku} is not clear yet: ${blockers.map((x) => x.text).join('; ')}`);
  }
  m.active = b.active;
  state.materialStatusChanges.push({ id: nextId('status'), materialId: m.id, active: b.active, reasonCode: b.reasonCode, note, actorId: 'user-1', createdAt: new Date().toISOString() });
  return m;
}

/** As the server's listsStatusChanges and statusChangeWhere. */
function filterStatusChanges(qs: Record<string, string>) {
  if (qs.type || qs.report || qs.locationId || qs.recipientId) return [];
  const inRange = inDayRange(qs);
  const needle = qs.q?.trim().toLowerCase();
  return state.materialStatusChanges.filter((c) => {
    const m = findMaterial(c.materialId);
    if (qs.materialId && c.materialId !== qs.materialId) return false;
    if (qs.projectNumber && m?.projectNumber !== qs.projectNumber) return false;
    if (qs.actorId && c.actorId !== qs.actorId) return false;
    if (!inRange(c.createdAt)) return false;
    return !needle || [m?.sku, m?.name, m?.projectNumber].filter(Boolean).join(' ').toLowerCase().includes(needle);
  });
}

function statusChangeRow(c: State['materialStatusChanges'][number]): MockMovementRow {
  const m = findMaterial(c.materialId)!;
  return {
    id: c.id, cursor: `${c.createdAt}_${c.id}`, postedAt: c.createdAt, type: c.active ? 'ITEM_REACTIVATED' : 'ITEM_DEACTIVATED',
    materialId: m.id, materialSku: m.sku, materialName: m.name, unitOfMeasure: m.unitOfMeasure,
    locationId: null, locationName: 'All locations', quantity: null,
    actorId: c.actorId, actorName: mockUsers.find((u) => u.id === c.actorId)?.name ?? 'Unknown',
    reasonCode: c.reasonCode, reasonNote: c.note ?? undefined, referenceType: 'MaterialStatusChange', referenceId: c.id,
    projectNumber: m.projectNumber ?? undefined, returnedQuantity: null, usedUpQuantity: null, brokenQuantity: null, otherLocationName: null, returnOf: null,
  };
}

function dueDateChangeRow(c: State['toolLoanExtensions'][number]): MockMovementRow {
  const loan = state.transactions.find((t) => t.id === c.loanId)!;
  return {
    ...enrichMovement(loan),
    id: c.id, cursor: `${c.createdAt}_${c.id}`, postedAt: c.createdAt, type: 'DUE_DATE_CHANGE', quantity: null,
    actorId: c.actorId, actorName: mockUsers.find((u) => u.id === c.actorId)?.name ?? 'Unknown',
    reasonCode: undefined, reasonNote: c.reason, referenceType: 'ToolLoan', referenceId: loan.id, reversesId: undefined, reversedById: undefined,
    returnedQuantity: null, usedUpQuantity: null, brokenQuantity: null, otherLocationName: null, returnOf: null,
    dueOn: c.dueOn, previousDueOn: dueOnBefore(loan, c.id), currentDueOn: null, daysLate: null, overdueOverrideReason: null,
  };
}

/** A project's orders still open, as the server's closing check lists them (system audit E1). */
function mockOpenOrdersFor(projectNumber: string): Array<{ kind: string; text: string; id: string }> {
  return state.purchaseOrders
    .filter((po) => po.projectNumber === projectNumber && ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status))
    .map((po) => ({ kind: 'ORDER', id: po.id, text: `Order ${po.number} is ${po.status.toLowerCase().replace('_', ' ')}: close, cancel or finish receiving it` }));
}
