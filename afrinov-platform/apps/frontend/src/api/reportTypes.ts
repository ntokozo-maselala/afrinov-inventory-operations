// Response shapes of the report endpoints (GET /reports/inventory,
// /reports/month-end, /reports/consumption), shared by the pages, the Excel
// exports and the frontend-only mock that mirrors the backend.
import type { StatusBands, StockStatus } from '../lib/stockStatus';

// ── Inventory report ─────────────────────────────────────────────────────
export interface ReportQuery {
  range: 'ALL' | 'TODAY' | 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';
  from?: string;
  to?: string;
  category: string[];
  locationId: string[];
  supplierId: string[];
  materialId: string[];
  stockStatus: 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  itemStatus: 'ALL' | 'ACTIVE' | 'INACTIVE';
  search?: string;
  movementType?: 'RECEIPT' | 'ISSUE' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'ADJUSTMENT' | 'RETURN';
  page: number;
  pageSize: number;
}

export interface ReportInventoryLine {
  materialId: string;
  sku: string;
  name: string;
  description: string | null;
  category: string;
  unitOfMeasure: string;
  unitCost: number | null;
  requiredStock: number;
  active: boolean;
  locationId: string;
  locationName: string;
  locationType: string;
  quantity: number;
  inventoryValue: number;
  status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  lastUpdated: string | null;
  /** Projects material: its project, null until assigned; null for Stores. */
  projectNumber?: string | null;
  /** Whose stock the line is: the project it is held for, or null for Stores stock. */
  heldForProject?: string | null;
}

/** Projects material per project (materials sections roadmap, Phase 4). */
export interface ReportProjectRow {
  /** Null for Projects material with no project yet. */
  projectNumber: string | null;
  name: string | null;
  status: string | null;
  skuCount: number;
  quantity: number;
  inventoryValue: number;
  share: number;
}

export interface ReportCategoryRow {
  category: string;
  skuCount: number;
  quantity: number;
  inventoryValue: number;
  share: number;
}
export interface ReportLocationRow {
  locationId: string;
  locationName: string;
  locationType: string;
  quantity: number;
  inventoryValue: number;
  share: number;
}
export interface ReportSupplierRow {
  supplierId: string | null;
  supplierName: string;
  skuCount: number;
  quantity: number;
  inventoryValue: number;
  share: number;
}
export interface ReportStatusRow {
  status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';
  skuCount: number;
  quantity: number;
  inventoryValue: number;
}
export interface ReportMovementRow {
  id: string;
  postedAt: string;
  type: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  category: string;
  locationId: string;
  locationName: string;
  quantity: number;
  actorName: string;
  reasonCode: string | null;
  reasonNote: string | null;
  projectNumber: string | null;
  /** Whose stock moved: the project it is held for, or null for Stores stock. */
  heldForProject?: string | null;
  referenceType: string | null;
  referenceId: string | null;
  // Set on a reversal (the movement it cancels) and on a reversed movement
  // (the reversal that cancels it). Optional: older payloads omit them.
  reversesId?: string | null;
  reversedById?: string | null;
}
export interface ReportMovementSummary {
  receipts: { count: number; quantity: number };
  issues: { count: number; quantity: number };
  transfers: { count: number; quantity: number };
  adjustments: { count: number; quantity: number };
  returns: { count: number; quantity: number };
  total: { count: number; quantity: number };
}
export interface ReportKpis {
  skuCount: number;
  totalQuantity: number;
  inventoryValue: number;
  lowStockCount: number;
  outOfStockCount: number;
  categoryCount: number;
  locationCount: number;
  supplierCount: number;
  movementCount: number;
  currency: string;
  generatedAt: string;
  rangeLabel: string;
}
export interface ReportResult {
  kpis: ReportKpis;
  byStatus: ReportStatusRow[];
  byCategory: ReportCategoryRow[];
  /** Projects material per project, closed projects included. */
  byProject?: ReportProjectRow[];
  byLocation: ReportLocationRow[];
  bySupplier: ReportSupplierRow[];
  exceptions: ReportInventoryLine[];
  movements: ReportMovementRow[];
  movementSummary: ReportMovementSummary;
  inventory: ReportInventoryLine[];
  inventoryTotal: number;
  page: number;
  pageSize: number;
  currency: string;
  generatedAt: string;
}

// ── Stock report (/reports/month-end) ─────────────────────────────────────────────────────
export interface MonthEndItem {
  sku: string; name: string; location: string; requiredStock: number; currentStock: number;
  unitCost: number | null; value: number | null; percentOfRequired: number | null; reorderQuantity: number | null; status: StockStatus;
  /** Projects material: its project, null until assigned; null for Stores. */
  project?: string | null;
  /** Its unit (F15-10); missing from a month closed before units were kept. */
  unit?: string;
  /** Tools out on loan at the end: in percentOfRequired, not in currentStock or value (F15-4). */
  onLoan?: number;
}
/** Projects material per project at the end of the range. status: at the end of the period; statusNow: today's, when it differs (F15-11). */
export interface MonthEndProject {
  projectNumber: string | null; name: string | null; status: string | null; statusNow?: string | null; items: number; itemsInStock: number; value: number;
}
export interface MonthEndCategory {
  category: string; items: MonthEndItem[]; value: number; urgent: number; warning: number; itemsInStock: number;
  used: Array<{ sku: string; name: string; location: string; used: number; value: number | null; unit?: string }>; usedValue: number;
  /** Items in stock, and items used, without a price: not in value (F15-3). Tools on loan (F15-4). */
  unpriced?: number; usedUnpriced?: number; onLoan?: number;
}
export interface MonthEndReport {
  /** YYYY-MM when the period is exactly one calendar month, otherwise null. */
  month: string | null; from: string; to: string; generatedAt: string; currency: string; bands: StatusBands;
  categories: MonthEndCategory[];
  /** Projects material per project, completed and cancelled projects included. */
  projects?: MonthEndProject[];
  total: { items: number; itemsInStock: number; value: number; urgent: number; warning: number; usedValue: number; unpriced?: number; usedUnpriced?: number; onLoan?: number };
  /** Closed months inside a live period: its stock used in them is at their kept costs (F15-2). */
  keptMonths?: string[];
  /** CLOSED: the figures kept when the month was closed; TODAY: at today's unit costs (system audit G1). */
  valuedAt?: 'CLOSED' | 'TODAY';
  closed?: { month: string; closedAt: string; closedBy: string } | null;
}

// ── Stock used (consumption) ─────────────────────────────────────────────
export interface ConsumptionItem {
  materialId: string; sku: string; name: string; category: string; unitOfMeasure: string;
  issued: number; returned: number; used: number; unitCost: number | null; value: number | null;
  /** When the movements were valued at more than one cost (a closed month kept another): unitCost is then null. */
  unitCostMin?: number; unitCostMax?: number;
}

export interface ConsumptionLine {
  /** CORRECTION: a reversal posted after its movement's month was closed. */
  id: string; postedAt: string; type: 'ISSUE' | 'RETURN' | 'CORRECTION'; sku: string; name: string; unitOfMeasure: string;
  /** Positive: issued; negative: returned. */
  quantity: number;
  projectNumber: string | null;
  issuedBy: string;
  /** Issues of items that track use: marked used up or broken, and still out now. Null otherwise. */
  usedUp?: number | null;
  broken?: number | null;
  stillOut?: number | null;
}

export interface ConsumptionReport {
  from: string;
  to: string;
  currency: string;
  items: ConsumptionItem[];
  /** items: items with use above 0; unpriced: items used without a price, not in value. */
  byProject: Array<{ projectNumber: string | null; projectName: string | null; value: number; items: number; unpriced?: number }>;
  /** usedUp, broken and stillOut: quantities of items that track use after issue, as of now. */
  byRecipient: Array<{
    recipientId: string | null; name: string | null; type: string | null; value: number; items: number; issues: number;
    usedUp?: number; broken?: number; stillOut?: number; unpriced?: number;
  }>;
  lines?: ConsumptionLine[];
  byCategory: Array<{ category: string; value: number; items: number; unpriced?: number }>;
  /** negative: items where more came back than went out in the period. */
  total: { value: number; items: number; unpriced: number; negative?: number };
}

/** Whether anyone in the report was issued an item that tracks use, so its used up, broken and still out columns say something. */
export function showsTrackedUse(r: Pick<ConsumptionReport, 'byRecipient'>): boolean {
  return r.byRecipient.some((x) => !!(x.usedUp || x.broken || x.stillOut));
}

/**
 * The projects with material still in the store at the end of the period,
 * received before it went straight to site: as the report page lists them.
 */
export function heldProjects(r: MonthEndReport): NonNullable<MonthEndReport['projects']> {
  return (r.projects ?? []).filter((p) => p.itemsInStock > 0);
}

export const NO_PROJECT = '__none__';
export const NO_RECIPIENT = '__none__';

// ── Procurement savings ──────────────────────────────────────────────────
export interface SavingsPrice { supplier: string; currency: string; unitPrice: string; lineTotal: string }

export interface SavingsRow {
  rfqId: string;
  rfqNumber: string;
  rfqStatus: string;
  projectNumber: string | null;
  projectName: string | null;
  lineNo: number;
  sku: string;
  material: string;
  unitOfMeasure: string;
  quantity: string;
  procurement: { prices: SavingsPrice[]; lowest: string | null };
  order: {
    number: string; status: string; supplier: string; currency: string; quantity: string; unitPrice: string | null;
    /** Before the line's discount. */
    lineTotal: string | null;
    discountPercent: string;
    discount: string | null;
  } | null;
  /** Positive where the order is the lower. Null where they can't be compared. */
  procurementVsOrder: string | null;
  /** Why a figure is blank or left out, in words. */
  notes: string[];
}

export interface SavingsReport {
  from: string;
  to: string;
  currency: string;
  rows: SavingsRow[];
  total: {
    procurement: string; order: string; discount: string;
    procurementVsOrder: string;
    lines: number;
    /** The lines in the totals (F16-1). */
    compared: number;
  };
}
