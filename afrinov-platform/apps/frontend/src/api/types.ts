// Rows the core stock endpoints return, shared by every page that lists or
// picks from them. Small { id, name } dropdown shapes stay with their page.
import type { StockStatus } from '../lib/stockStatus';

/** A catalogue item (GET /materials). Quantities and prices come as strings. */
export interface Material {
  id: string; sku: string; name: string; description?: string | null;
  category: string; unitOfMeasure: string; requiredStock: string;
  unitCost?: string | null; active: boolean;
  /** Tools kept as one unit: the serial number. */
  serialNumber?: string | null;
  /** STORES, or PROJECTS for Project Material (bought for one job). */
  section?: 'STORES' | 'PROJECTS';
  /** Projects material: the project it is bought for; null until assigned. */
  projectNumber?: string | null;
  project?: { projectNumber: string; name: string | null; status?: string | null; active?: boolean } | null;
  /** Each issue is later marked used up or broken (discs, blades, bits). Never on a tool. */
  trackUse?: boolean;
  /** Counted in packs, kept in a measured unit (ADR-048): how much one pack holds, and what it is called. */
  packSize?: string | null;
  packLabel?: string | null;
}

/** A supplier (GET /suppliers). The vendor fields follow the AFRI-0000_x purchase order template. */
export interface Supplier {
  id: string; name: string; active: boolean;
  contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null; notes?: string | null;
  /** The template's "V001". */
  vendorCode?: string | null;
  address?: string | null;
  /** ZAR, USD, EUR or GBP. */
  currency?: string;
  paymentTerms?: string | null;
  website?: string | null;
  /** What the supplier provides, e.g. "Compressor hire". */
  services?: string | null;
  /** Orders still open with them, of each kind: only for whoever may edit suppliers (F21-1). */
  openOrders?: { stores: number; projects: number };
}

/** A tool lent and not yet all back (GET /tools). */
export interface OpenLoan {
  loanId: string; slipId: string | null; recipientId: string | null; recipientName: string | null; recipientType?: string | null; projectNumber: string | null;
  locationId: string; locationName: string;
  /** False when the location it was lent from has closed since: check-in asks where it goes back (system audit A2). */
  locationActive?: boolean;
  /** How many were lent, and how many of them are still out. */
  quantity: string; out: string;
  /** Of those out, how many are waiting to be written off as lost: not to be checked in again (ADR-028). */
  lostWaiting?: string;
  /** Of lostWaiting, how many were sent back to whoever asked, for changes (ADR-045). */
  lostSentBack?: string;
  checkedOutAt: string; checkedOutBy: string; note: string | null;
  /** Whole days since it went out. */
  daysOut: number;
  /** YYYY-MM-DD it is due back: the latest extension's, else the one agreed at check-out. */
  dueOn: string;
  /** Days past the due date; zero on the day, negative while there are days to go. */
  daysLate: number;
  state: LoanState;
  /** Past its due date (OVERDUE or NEEDS_DECISION). */
  overdue: boolean;
  /** Due date changes, later or earlier, oldest first; previousDueOn is the date each replaced. */
  extensions: Array<{ dueOn: string; previousDueOn: string; reason: string; extendedBy: string; extendedAt: string }>;
  /** Whether the borrower confirmed the slip it went out on (ADR-034); null when nothing is recorded. */
  receipt?: ReceiptSummary | null;
}

/**
 * One step in a tool loan's life (GET /tools/loans/:id/history), oldest first.
 * BECAME_OVERDUE is worked out from the dates; nothing is stored for it.
 */
export type LoanEvent =
  | { kind: 'CHECKED_OUT'; at: string; by: string; quantity: string; dueOn: string; note: string | null; overdueOverrideReason: string | null }
  | { kind: 'DUE_DATE_CHANGED'; at: string; by: string; dueOn: string; previousDueOn: string; reason: string }
  | { kind: 'BECAME_OVERDUE'; at: string; dueOn: string }
  | { kind: 'CHECKED_IN'; at: string; by: string; quantity: string; condition: 'GOOD' | 'DAMAGED' | 'LOST'; note: string | null; dueOn: string; daysLate: number };

export interface LoanHistory {
  loanId: string; materialId: string; sku: string; name: string;
  recipientName: string | null; projectNumber: string | null; locationName: string;
  /** How many were lent, and how many are still out. */
  quantity: string; out: string;
  dueOn: string;
  /** Null once it is all back. */
  state: LoanState | null;
  daysLate: number;
  events: LoanEvent[];
}

/** ON_LOAN, DUE_SOON (due tomorrow or today), OVERDUE, or NEEDS_DECISION once far enough past due (Settings > Inventory). */
export type LoanState = 'ON_LOAN' | 'DUE_SOON' | 'OVERDUE' | 'NEEDS_DECISION';

/** A tool with what is in store where, what is out, and with whom (GET /tools). */
export interface ToolRow {
  materialId: string; sku: string; name: string; serialNumber: string | null; unitOfMeasure: string;
  inStore: string; onLoan: string; owned: string;
  /** Of what is on the shelf, held for repair: not lent (system audit B2). */
  heldForRepair?: string;
  locations: Array<{ locationId: string; locationName: string; quantity: string; heldForRepair?: string }>;
  loans: OpenLoan[];
  /** Damaged check-ins waiting to be repaired or written off. */
  repairs?: ToolRepairRow[];
}

/** A tool checked in damaged, held for repair (system audit B2). */
export interface ToolRepairRow {
  id: string; locationId: string; locationName: string; quantity: string; note: string | null;
  reportedAt: string; reportedBy: string;
  /** A write-off of it is open: waiting for someone else's approval, or sent back for changes. */
  writeOffWaiting: boolean;
  /** Where that write-off stands (ADR-045); null with none open. */
  writeOffStatus?: 'PENDING' | 'CHANGES_REQUESTED' | null;
}

/** What can be lent from a tool's location: on the shelf, less what is held for repair. */
export const lendable = (l: { quantity: string; heldForRepair?: string }) => Math.max(Number(l.quantity) - Number(l.heldForRepair ?? 0), 0);

/** One item at one location (GET /reports/current-stock). */
export interface CurrentStockRow {
  materialId: string; materialSku: string; materialName: string;
  category: string; unitOfMeasure: string; requiredStock: string;
  /** Projects material: its project, null until assigned. */
  projectNumber?: string | null;
  project?: { name: string | null; status: string } | null;
  /** Whose stock the row is: the project it is held for, or null for Stores stock. */
  heldForProject?: string | null;
  locationId: string; locationName: string; locationType: string;
  /** Whether the item and the location are active: stock is issued only from active ones. */
  materialActive?: boolean; locationActive?: boolean;
  quantity: string; belowThreshold: boolean;
  /** The item's status from its total across locations, the same on each of its rows. */
  stockStatus?: StockStatus | null; percentOfRequired?: number | null;
  /** The item's tools out on loan, counted in the percentage. */
  onLoan?: string;
}

/** One ledger entry (GET /inventory-transactions). */
/** An issue a recipient can still bring stock back from (GET /inventory-returns/returnable). Quantities are decimal strings. */
export interface ReturnableLine {
  issueTransactionId: string;
  issueId: string | null;
  postedAt: string;
  materialId: string; sku: string; name: string; unitOfMeasure: string;
  locationId: string; locationName: string; locationActive: boolean;
  projectNumber: string | null;
  /** The item tracks use after issue, so the line also takes used up and broken. */
  trackUse?: boolean;
  /** closedOff: marked used up or broken; outstanding already leaves it out. */
  issued: string; returned: string; closedOff?: string; outstanding: string;
}

export interface MovementRow {
  id: string;
  /** Paging cursor: pass as `before` to get the next, older rows. */
  cursor: string;
  postedAt: string; type: string;
  materialId: string; materialSku: string; materialName: string; unitOfMeasure?: string;
  /** Issues: the slip this line belongs to. */
  issueId?: string | null;
  /** Null, with locationName saying so, on an item's status change: it belongs to no one location. */
  locationId: string | null; locationName: string;
  /**
   * Null on a row that moved no stock: a tool loan due date change
   * (DUE_DATE_CHANGE), a used up or broken mark of its own or its
   * withdrawal (USED_UP, BROKEN, OUTCOME_WITHDRAWN; usedUpQuantity or
   * brokenQuantity says how many), or an item deactivated or reactivated
   * (ITEM_DEACTIVATED, ITEM_REACTIVATED; reasonCode and reasonNote say why).
   * On a RETURN, usedUpQuantity and brokenQuantity are what the same counter
   * visit marked.
   */
  quantity: string | null; actorId: string; actorName: string;
  projectNumber?: string | null; reasonCode?: string | null; reasonNote?: string | null;
  /** Whose stock moved: the project it is held for, or null for Stores stock (not who it was used for). */
  heldForProject?: string | null;
  referenceType?: string | null; referenceId?: string | null;
  reversesId?: string | null; reversedById?: string | null;
  /** Issued to, checked out to or returned by; on a write-off, who was responsible. */
  recipientId?: string | null;
  recipientName?: string | null;
  recipientType?: string | null;
  returnedQuantity?: string | null;
  /** Issues: marked used up or broken so far. trackUse: the item asks for it. */
  usedUpQuantity?: string | null;
  brokenQuantity?: string | null;
  trackUse?: boolean;
  /** A return: the issue it came back from (when, which slip, from where). */
  returnOf?: { id: string; postedAt: string; issueId: string | null; locationName: string } | null;
  /** A RETURN: whether used up or broken booked with it still counts; it is reversed only once they are withdrawn. */
  bookedMarksLive?: boolean | null;
  receiptNumber?: string | null; supplierName?: string | null; deliveryRef?: string | null;
  /** A whole order received at once (retired, system audit D3): line by line unknown, so not reversed. */
  fromPurchaseOrder?: boolean;
  /** A receipt against an order: reversing it, or sending goods back, takes it off the order too (system audit A6, A7). */
  againstOrder?: boolean;
  /** The goods receipt and its line a RECEIPT posted, and how much of the line went back to the supplier and can still go. */
  receiptId?: string | null; receiptLineId?: string | null; returnedToSupplier?: string | null; returnableToSupplier?: string | null;
  /** An ADJUSTMENT over the write-off limit: not reversed directly, but put right by one the other way, for approval. */
  reversalNeedsApproval?: boolean;
  /** A transfer's other leg: where the stock went to (or came from). */
  otherLocationName?: string | null;
  /** Tool loans. Check-out: the date agreed. Check-in: the date as it stood then. Due date change: the new date. */
  dueOn?: string | null;
  /** Due date change: the date it replaced. */
  previousDueOn?: string | null;
  /** Check-out: the date it is due now, after any changes. */
  currentDueOn?: string | null;
  /** Check-in: days after the due date it came back; zero or less is on time. */
  daysLate?: number | null;
  /** Check-out: why tools were lent to someone who already had an overdue one. */
  overdueOverrideReason?: string | null;
}

/**
 * What became of an issue line of a tracked consumable (GET
 * /inventory-transactions/:id/outcomes). Quantities are decimal strings;
 * stillOut is issued less returned, used up and broken.
 */
export interface IssueOutcomes {
  issueTransactionId: string; sku: string; name: string; unitOfMeasure: string;
  /** Whether the item asks for outcomes now; earlier ones stay listed when it is switched off. */
  trackUse: boolean;
  issued: string; returned: string; usedUp: string; broken: string; stillOut: string;
  /** Oldest first; a withdrawn outcome carries its withdrawal. */
  outcomes: Array<{
    id: string; outcome: 'USED_UP' | 'BROKEN'; quantity: string; note: string | null; recordedBy: string; recordedAt: string;
    withdrawn: { by: string; at: string; reason: string } | null;
  }>;
}

/**
 * GET /inventory-transactions/writeoffs-by-responsible: damage, loss and scrap
 * by who was responsible (recipientId null: nobody known), valued at unit cost.
 */
export interface WriteoffsByResponsible {
  currency: string;
  totals: Array<{ recipientId: string | null; recipientName: string | null; recipientType: string | null; count: number; value: string }>;
}

/** One entry of the shop's other activity (GET /activity): counts, catalogue, user and settings changes. */
export interface ActivityRow {
  id: string;
  /** Paging cursor: pass as `before` to get the next, older rows. */
  cursor: string;
  at: string; action: string; entityType: string; entityId: string;
  actorId: string | null; actorName: string;
  summary: string;
  /** Where in the app the record lives, when it has a page. */
  link: string | null;
}

/** One issue slip on the issued-stock report (GET /inventory-issues): every line one issue posted. */
export interface IssueSlip {
  id: string; cursor: string; issuedAt: string;
  recipientId?: string | null;
  recipientName: string | null; recipientType: string | null; projectNumber: string | null; issuedByName: string;
  lines: MovementRow[];
  /** How the person collecting confirmed it, or why not (ADR-034); null when nothing is recorded. */
  receipt?: ReceiptSummary | null;
}

// APPROVAL: a project slip, confirmed by the Workshop Manager's approval before it was issued (ADR-043).
export type ReceiptMethod = 'PIN' | 'SIGNATURE' | 'PAPER' | 'NONE' | 'APPROVAL';
export type ReceiptSkipReason = 'LEFT' | 'CANNOT' | 'NO_SCREEN' | 'DISPUTED' | 'OTHER';

/** A slip's receipt (POST /slips/:slipId/confirmation, and on each slip and open loan). */
export interface ReceiptSummary {
  method: ReceiptMethod;
  signerId: string | null;
  signerName: string | null;
  /** The person collected for the slip's machine or site. */
  collectedFor: boolean;
  reason: ReceiptSkipReason | null;
  note: string | null;
  confirmedAt: string;
  capturedByName: string;
  hasImage: boolean;
  imageRemoved: boolean;
  /** Confirmed, then a line was reversed. */
  changed: boolean;
}

/** One delivery on the received-stock report (GET /stock-receipts). */
export interface ReceiptRecord {
  id: string; cursor: string; number: string;
  /** The date on the delivery note, which may be earlier than it was booked. */
  receivedAt: string;
  /** When it was booked into stock: the day the report counts it on, as the ledger and month-end do. */
  postedAt: string;
  supplierName: string; deliveryRef: string | null; receivedByName: string;
  lines: Array<{ materialId: string; sku: string; name: string; unitOfMeasure: string; locationName: string; quantity: string }>;
}

/** One count on the stock-counts report (GET /stock-counts): its full sheet, or for older counts only its differences. */
export interface CountRecord {
  id: string; cursor: string; at: string;
  locationId: string | null; locationName: string; countedByName: string;
  counted: number; adjusted: number; note: string | null;
  /** Full or Spot (system audit C5), and whose stock: a project's, or null for Stores (C6). Older counts may lack them. */
  kind?: 'FULL' | 'SPOT'; heldForProject?: string | null;
  differences: Array<{ materialId: string; sku: string; name: string; unitOfMeasure: string; quantity: string }>;
  /** Every item counted, matched or not, with what the system had. Empty for counts posted before sheets were kept. */
  lines: Array<{ materialId: string; sku: string; name: string; unitOfMeasure: string; expected: string; counted: string; note?: string | null }>;
}

/** Where an item stands: see stockStateOf on the server (catalogue.service.ts). */
export type StockState = 'IN_STOCK' | 'HELD_FOR_PROJECT' | 'OUT_OF_STOCK' | 'NEVER_RECEIVED';

/** GET /purchase-orders/projects-by-material: the projects an item was ordered for, each once. */
export interface OrderedFor {
  materialId: string;
  projects: Array<{ projectNumber: string; name: string | null }>;
}

/** GET /materials/summary: how the catalogue adds up against Stock and Tools. */
export interface CatalogueSummary {
  items: number;
  active: number;
  inactive: number;
  tabs: Record<'STORES' | 'TOOLS' | 'PROJECTS', number>;
  stock: { lines: number; items: number; tools: number };
  notOnStock: { items: number; tools: number };
  /** Stores and Tools items by stock state. */
  states: Record<StockState, number>;
  toolsListed: number;
}

// ── Job tracking (ADR-032, Project Tracking Roadmap) ─────────────────────
// As the server's project-schedule.service.ts answers. Days are YYYY-MM-DD.

export type ScheduleStatus = 'PLANNING' | 'ACTIVE' | 'DONE' | 'CANCELLED';

export interface ScheduleStep {
  id: string;
  position: number;
  name: string;
  baselineStart: string | null;
  baselineEnd: string | null;
  forecastStart: string | null;
  forecastEnd: string | null;
  actualStart: string | null;
  actualEnd: string | null;
  progress: number;
  done: boolean;
  assignee: { id: string; name: string } | null;
  notes: string | null;
  /** The people on the step and their planned hours (ADR-060), as far as the reader may see them (ADR-074). Optional: older answers have none. */
  crew?: CrewMember[];
  /** Everyone on it, named in `crew` or not. */
  crewCount?: number;
  /** Work given out for weekends and other closed days (ADR-074). */
  dayOffWork?: Array<{ workDate: string; recipientId: string; name: string; hours: string }>;
  /** Σ the crew's planned hours, "0.00" for none. */
  plannedHours?: string;
  /** Job cards (ADR-073): its part of the job, the steps that must finish before it, and the order it waits for. */
  phase?: string | null;
  after?: string[];
  orderId?: string | null;
}

/** One person on a step's crew (ADR-060): a recipient with a trade, and their planned hours. */
export interface CrewMember {
  recipientId: string;
  name: string;
  active: boolean;
  trade: { id: string; role: string } | null;
  plannedHours: string;
  /** How many of them a day, for the job card (ADR-073); null spreads them to the step's end. */
  hoursPerDay?: string | null;
}

/** The project manager's flag that a job is at risk, and why (ADR-060). */
export interface AtRisk { reason: string; since: string }

/** Worked out by the server from the steps, in working days. */
export interface ScheduleTotals {
  start: string | null;
  baselineEnd: string | null;
  forecastEnd: string | null;
  /** 0 to 100, weighted by each step's planned working days. */
  progress: number;
  /** Working days the forecast end is after the planned end; negative when early. */
  daysLate: number | null;
  /** Working days the forecast end is after the due date; null when on time or no due date. */
  daysPastDue: number | null;
  currentStep: { id: string; name: string } | null;
  lateStep: { id: string; name: string } | null;
}

export interface ProjectSchedule {
  id: string;
  projectNumber: string;
  name: string;
  status: ScheduleStatus;
  dueDate: string | null;
  alsoCovers: string[];
  /** Null when not at risk. Optional: older answers have none. */
  atRisk?: AtRisk | null;
  createdAt: string;
  updatedAt: string;
  steps: ScheduleStep[];
  totals: ScheduleTotals;
}

/** GET /projects/:projectNumber/schedules */
export interface ProjectSchedules {
  schedules: ProjectSchedule[];
  totals: { openSchedules: number; progress: number | null; forecastEnd: string | null; daysLate: number | null; daysPastDue: number | null };
}

/** GET /project-step-templates */
export interface StepTemplate { name: string; steps: string[] }

/** GET /project-board: one open schedule, most at risk first. */
export interface BoardRow {
  scheduleId: string;
  name: string;
  status: ScheduleStatus;
  projectNumber: string;
  projectName: string | null;
  manager: { id: string; name: string } | null;
  dueDate: string | null;
  steps: number;
  stepsDone: number;
  totals: ScheduleTotals;
  atRisk?: AtRisk | null;
  /** The project's own status (F24-3). Optional: older answers have none. */
  projectStatus?: string;
  /** The first unfinished step whose expected end has passed by a working day or more (F24-1). */
  behind?: { step: { id: string; name: string }; end: string; days: number } | null;
}

/** GET /my-project-steps: an unfinished step assigned to the signed-in user. */
export interface MyStep {
  stepId: string;
  name: string;
  scheduleId: string;
  scheduleName: string;
  scheduleStatus: ScheduleStatus;
  projectNumber: string;
  projectName: string | null;
  expectedStart: string | null;
  expectedEnd: string | null;
  progress: number;
  /** Under way and past its expected end. */
  late: boolean;
}

/** GET /projects/:projectNumber/procurement: the orders behind a Procurement step, without prices. */
export interface StepOrder {
  id: string;
  number: string;
  status: string;
  projectNumber: string;
  supplierName: string;
  lines: number;
  linesOwed: number;
  expectedDelivery: string | null;
  lastReceivedOn: string | null;
  overdue: boolean;
  /** Closed with lines not fully received. */
  closedShort: boolean;
}

export interface StepProcurement {
  projects: string[];
  orders: StepOrder[];
  summary: {
    orders: number;
    owing: number;
    overdue: number;
    notPlaced: number;
    allReceived: boolean;
    /** Orders closed short: counted as done, but not everything came. */
    closedShort: number;
    lastReceivedOn: string | null;
    latestExpected: string | null;
  };
}
