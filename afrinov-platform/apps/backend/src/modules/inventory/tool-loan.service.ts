// Tool check-out and check-in. A tool is lent, not used up: a check-out is a
// LOAN movement that takes it off its location to a named recipient (and
// project), and a check-in is a LOAN_RETURN that brings it back to the same
// location, saying whether it came back in good order or damaged. A tool lost
// on loan comes back on paper and is written off at once (ADJUSTMENT, LOSS),
// so it is neither out nor owned any more. Several tools lent to one person at
// once share a slip (issueId), as an issue does.
//
// Every loan has a due date, agreed at check-out and kept on the LOAN row. A
// different date, later or earlier, is a change with a reason
// (tool_loan_extensions); the loan row is never changed. Whether a loan is due
// soon, overdue or needs a decision is worked out from the due date each time
// (tool-loan-terms.ts). Movements lists the changes beside the loan's
// check-out and check-in (InventoryService.queryHistory).
//
// Loans are corrected by checking the tool in or out again, not by reversing
// the movement (see InventoryService.reverse).
import { randomUUID } from 'node:crypto';
import { AdjustmentReasonCode, AdjustmentRequestStatus, InventoryTransactionType, Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { heldForRepair, heldAt, TOOL_REPAIR_REFERENCE } from '../../shared/inventory/tool-repairs.js';
import { inTx } from '../../shared/tx.js';
import { Errors } from '../../shared/errors.js';
import { dayText } from '../../shared/dates.js';
import { toDecimal, gtZero } from '../../shared/decimal.js';
import { recomputeBalance, getCurrentBalance, lockInventoryBalances, storesStock } from '../../shared/inventory/balances.js';
import { checkLocationActive, checkMaterialActive, checkProjectTakesIssues, checkRecipientActive } from './inventory.service.js';
import { loanTerms } from './tool-loan-dates.js';
import { ReceiptConfirmationService, type ReceiptSummary } from './receipt-confirmation.service.js';
import { checkWriteOff, recentWriteOffQuantity } from './write-off-limit.js';
import { checkWholeUnits } from '../../shared/units.js';
import { pendingLostByLoan, requestAdjustment, OPEN_ADJUSTMENT_STATUSES } from './write-off-requests.js';
import {
  addDays, currentDueOn, dayOf, daysBetween, defaultDueOn, dueOnAt, dueOnBefore, dueOnProblem, loanDatesOf, loanState, overdueBlocksCheckout,
  type LoanState, type LoanTerms,
} from './tool-loan-terms.js';

/**
 * Runs in the caller's transaction when given one (a keyed request's, so the
 * idempotency key is stored with the movement: system audit B3), else in its own.
 */
function inTransaction<T>(outer: Prisma.TransactionClient | undefined, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return outer ? work(outer) : prisma.$transaction(work);
}


type Decimal = Prisma.Decimal;
type Tx = Prisma.TransactionClient;

export const TOOL_LOAN_REFERENCE = 'ToolLoan';

/** A lost tool's return and its LOSS write-off, at one time, against its loan; the caller recomputes the balance. */
async function postLost(
  tx: Prisma.TransactionClient,
  loan: { id: string; materialId: string; locationId: string; recipientId: string | null; projectNumber: string | null },
  qty: Decimal, notes: { returnNote: string | null; writeOffNote: string }, actorId: string, postedAt: Date,
): Promise<{ returnId: string; writeOffId: string }> {
  const common = {
    postedAt, materialId: loan.materialId, locationId: loan.locationId, actorId,
    recipientId: loan.recipientId, projectNumber: loan.projectNumber, reasonCode: AdjustmentReasonCode.LOSS,
    referenceType: TOOL_LOAN_REFERENCE, referenceId: loan.id,
  };
  const back = await tx.inventoryTransaction.create({ data: { ...common, type: InventoryTransactionType.LOAN_RETURN, quantity: qty, reasonNote: notes.returnNote } });
  const writeOff = await tx.inventoryTransaction.create({ data: { ...common, type: InventoryTransactionType.ADJUSTMENT, quantity: qty.negated(), reasonNote: notes.writeOffNote } });
  return { returnId: back.id, writeOffId: writeOff.id };
}

export type ToolCondition = 'GOOD' | 'DAMAGED' | 'LOST';

export interface CheckOutInput {
  recipientId: string;
  projectNumber?: string;
  note?: string;
  /** YYYY-MM-DD. Omitted: the default loan period, capped at the project's end date. */
  dueOn?: string;
  /** Why tools are lent to someone who already has an overdue one. Required then, unless the policy blocks it. */
  overrideReason?: string;
  /** The caller may set a due date past the longest loan (an administrator). */
  canExceedMaxLoan?: boolean;
  lines: Array<{ materialId: string; locationId: string; quantity: number | string | Decimal }>;
  actorId: string;
}

export interface CheckInInput {
  lines: Array<{
    loanId: string; quantity: number | string | Decimal; condition: ToolCondition; note?: string;
    /**
     * Where it goes back to, when not the location it was lent from: needed
     * only when that location has closed since (system audit A2).
     */
    locationId?: string;
  }>;
  actorId: string;
}

export interface DueDateChangeInput {
  loanId: string;
  /** YYYY-MM-DD, later or earlier than the current due date, but not before today. */
  dueOn: string;
  reason: string;
  /** The caller may set a due date past the longest loan (an administrator). */
  canExceedMaxLoan?: boolean;
  actorId: string;
}

/** A change of a loan's due date. */
export interface LoanExtension {
  dueOn: string;
  /** The date it replaced. */
  previousDueOn: string;
  reason: string;
  extendedBy: string;
  extendedAt: string;
}

/**
 * One step in a loan's life, oldest first (GET /tools/loans/:id/history).
 * BECAME_OVERDUE is worked out from the dates and never stored.
 */
export type LoanEvent =
  | { kind: 'CHECKED_OUT'; at: string; by: string; quantity: string; dueOn: string; note: string | null; overdueOverrideReason: string | null }
  | { kind: 'DUE_DATE_CHANGED'; at: string; by: string; dueOn: string; previousDueOn: string; reason: string }
  | { kind: 'BECAME_OVERDUE'; at: string; dueOn: string }
  | { kind: 'CHECKED_IN'; at: string; by: string; quantity: string; condition: ToolCondition; note: string | null; dueOn: string; daysLate: number };

export interface LoanHistory {
  loanId: string;
  materialId: string;
  sku: string;
  name: string;
  recipientName: string | null;
  projectNumber: string | null;
  locationName: string;
  quantity: string;
  /** Still out. */
  out: string;
  dueOn: string;
  /** Null once it is all back. */
  state: LoanState | null;
  daysLate: number;
  events: LoanEvent[];
}

export interface OpenLoan {
  loanId: string;
  slipId: string | null;
  recipientId: string | null;
  recipientName: string | null;
  /** WORKER, MACHINE, SITE or CONTRACTOR: who confirms the slip follows from it (ADR-034). */
  recipientType: string | null;
  projectNumber: string | null;
  locationId: string;
  locationName: string;
  /** False when the location it was lent from has closed: check-in then asks where it goes back (system audit A2). */
  locationActive: boolean;
  /** How many were lent on this loan. */
  quantity: string;
  /** How many of them are still out. */
  out: string;
  /** Of those out, how many are waiting to be written off as lost (ADR-028): not to be checked in again. */
  lostWaiting: string;
  /** Of lostWaiting, how many an approver sent back to whoever asked, for changes (ADR-045). */
  lostSentBack: string;
  checkedOutAt: string;
  checkedOutBy: string;
  note: string | null;
  /** Whole days since it went out. */
  daysOut: number;
  /** YYYY-MM-DD it is due back: the latest extension's, else the one agreed at check-out. */
  dueOn: string;
  /** Days past the due date; zero on the day, negative while there are days to go. */
  daysLate: number;
  state: LoanState;
  /** Past its due date (OVERDUE or NEEDS_DECISION). */
  overdue: boolean;
  /** Later due dates given, oldest first. */
  extensions: LoanExtension[];
  /** Whether the borrower confirmed the slip it went out on (ADR-034); null when nothing is recorded. */
  receipt: ReceiptSummary | null;
}

export interface ToolRow {
  materialId: string;
  sku: string;
  name: string;
  serialNumber: string | null;
  unitOfMeasure: string;
  /** On the shelf, across every location, held for repair included. */
  inStore: string;
  /** Of what is on the shelf, held for repair: not lent (system audit B2). */
  heldForRepair: string;
  onLoan: string;
  /** In store + on loan. */
  owned: string;
  locations: Array<{ locationId: string; locationName: string; quantity: string; heldForRepair: string }>;
  loans: OpenLoan[];
  /** Damaged check-ins waiting to be repaired or written off. */
  repairs: Array<{
    id: string; locationId: string; locationName: string; quantity: string; note: string | null; reportedAt: string; reportedBy: string;
    /** A write-off of it is open: waiting for approval, or sent back for changes. */
    writeOffWaiting: boolean;
    /** Where that write-off stands (ADR-045); null with none open. */
    writeOffStatus: 'PENDING' | 'CHANGES_REQUESTED' | null;
  }>;
}

/** An overdue loan named when lending more to the same recipient. */
export interface OverdueLoan { loanId: string; sku: string; name: string; out: string; dueOn: string; daysLate: number }

/** One check-out or check-in at a time per tool and location, so two people cannot lend the last one. */
async function lock(tx: Tx, keys: Iterable<string>) {
  for (const key of [...new Set(keys)].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`afrinov:tool:${key}`}))`;
  }
}

/** What has come back against each loan, lost ones included. */
async function returnedByLoan(tx: Pick<Tx, 'inventoryTransaction'>, loanIds: string[]): Promise<Map<string, Decimal>> {
  if (loanIds.length === 0) return new Map();
  const groups = await tx.inventoryTransaction.groupBy({
    by: ['referenceId'],
    where: { type: InventoryTransactionType.LOAN_RETURN, referenceType: TOOL_LOAN_REFERENCE, referenceId: { in: loanIds } },
    _sum: { quantity: true },
  });
  return new Map(groups.map((g) => [g.referenceId!, g._sum.quantity ?? toDecimal(0)]));
}

const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** The due date changes a loan row is read with. */
const CHANGES = { select: { id: true, createdAt: true, dueOn: true } } as const;

/** When a loan row is due now: its most recent change, else its own date. */
function dueOf(loan: { postedAt: Date; dueOn: Date | null; loanExtensions: Array<{ id: string; createdAt: Date; dueOn: Date }> }, terms: LoanTerms): string {
  return currentDueOn(loanDatesOf(loan, loan.loanExtensions, terms));
}

/** The recipient's loans still out and past their due date, most overdue first. */
async function overdueLoansOf(tx: Tx, recipientId: string, today: string, terms: LoanTerms): Promise<OverdueLoan[]> {
  const loans = await tx.inventoryTransaction.findMany({
    where: { type: InventoryTransactionType.LOAN, recipientId },
    include: { material: { select: { sku: true, name: true } }, loanExtensions: CHANGES },
  });
  const returned = await returnedByLoan(tx, loans.map((l) => l.id));
  const overdue: OverdueLoan[] = [];
  for (const l of loans) {
    const out = l.quantity.negated().minus(returned.get(l.id) ?? 0);
    if (!out.gt(0)) continue;
    const dueOn = dueOf(l, terms);
    const { daysLate } = loanState(dueOn, today, terms);
    if (daysLate > 0) overdue.push({ loanId: l.id, sku: l.material.sku, name: l.material.name, out: out.toString(), dueOn, daysLate });
  }
  return overdue.sort((a, b) => b.daysLate - a.daysLate);
}

/** A tool someone still has out, as Recipients names it (F20-1). */
export interface ToolOut { sku: string; name: string; out: number; unit: string; dueOn: string; daysLate: number }

/**
 * The tools each recipient still has out, counted as the Tools page counts
 * them (F20-3): every loan less what came back against it, lost ones
 * included, and overdue once past its due date. Read with the recipients
 * list, so anyone who reads Recipients sees them, whatever they may read of
 * Tools. Without ids, every recipient's.
 */
export async function toolsOutByRecipient(
  recipientIds?: string[],
  db: Pick<Tx, 'inventoryTransaction'> = prisma,
  now = new Date(),
): Promise<Map<string, ToolOut[]>> {
  if (recipientIds && recipientIds.length === 0) return new Map();
  const loans = await db.inventoryTransaction.findMany({
    where: { type: InventoryTransactionType.LOAN, recipientId: recipientIds ? { in: recipientIds } : { not: null } },
    include: { material: { select: { sku: true, name: true, unitOfMeasure: true } }, loanExtensions: CHANGES },
    orderBy: [{ postedAt: 'asc' }, { id: 'asc' }],
  });
  if (loans.length === 0) return new Map();
  const [returned, terms] = await Promise.all([returnedByLoan(db, loans.map((l) => l.id)), loanTerms()]);
  const today = dayOf(now);
  const byRecipient = new Map<string, ToolOut[]>();
  for (const l of loans) {
    const out = l.quantity.negated().minus(returned.get(l.id) ?? 0);
    if (!out.gt(0) || !l.recipientId) continue;
    const dueOn = dueOf(l, terms);
    const { daysLate } = loanState(dueOn, today, terms);
    byRecipient.set(l.recipientId, [...(byRecipient.get(l.recipientId) ?? []), { sku: l.material.sku, name: l.material.name, out: out.toNumber(), unit: l.material.unitOfMeasure, dueOn, daysLate }]);
  }
  return byRecipient;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const ToolLoanService = {
  /** Every active tool with what is in store where, what is out, with whom, since when and until when. */
  async list(now = new Date()): Promise<ToolRow[]> {
    const tools = await prisma.material.findMany({ where: { category: 'TOOLS', active: true }, orderBy: { name: 'asc' } });
    const ids = tools.map((t) => t.id);
    if (ids.length === 0) return [];
    const [balances, loans] = await Promise.all([
      // In store means Stores stock, the only stock checked out (Qodo, PR #142).
      prisma.inventoryBalance.findMany({ where: { materialId: { in: ids }, heldForProject: '' }, include: { location: { select: { name: true } } } }),
      prisma.inventoryTransaction.findMany({
        where: { type: InventoryTransactionType.LOAN, materialId: { in: ids } },
        include: {
          recipient: { select: { name: true, type: true } },
          location: { select: { name: true, active: true } },
          actor: { select: { name: true } },
          loanExtensions: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { actor: { select: { name: true } } } },
          reversedBy: { select: { id: true } },
        },
        orderBy: { postedAt: 'asc' },
      }),
    ]);
    const [returned, terms, lostWaiting, held, repairs] = await Promise.all([
      returnedByLoan(prisma, loans.map((l) => l.id)), loanTerms(), pendingLostByLoan(loans.map((l) => l.id), prisma),
      heldForRepair(prisma, ids),
      prisma.toolRepair.findMany({
        where: { materialId: { in: ids }, resolvedAt: null },
        include: { location: { select: { name: true } }, reportedBy: { select: { name: true } } },
        orderBy: [{ reportedAt: 'asc' }, { id: 'asc' }],
      }),
    ]);
    // A write-off of a held tool waiting for approval or sent back (ADR-028, ADR-045), by repair.
    const writeOffStatus = new Map((await prisma.adjustmentRequest.findMany({
      where: { status: { in: OPEN_ADJUSTMENT_STATUSES }, referenceType: TOOL_REPAIR_REFERENCE, referenceId: { in: repairs.map((r) => r.id) } },
      select: { referenceId: true, status: true },
    })).map((r) => [r.referenceId!, r.status as 'PENDING' | 'CHANGES_REQUESTED']));
    // Of a lost tool's write-off waiting, what was sent back for changes, by loan (ADR-045).
    const lostSentBack = new Map<string, Decimal>();
    for (const r of await prisma.adjustmentRequest.findMany({
      where: { status: AdjustmentRequestStatus.CHANGES_REQUESTED, referenceType: TOOL_LOAN_REFERENCE, referenceId: { in: loans.map((l) => l.id) } },
      select: { referenceId: true, quantity: true },
    })) lostSentBack.set(r.referenceId!, (lostSentBack.get(r.referenceId!) ?? toDecimal(0)).plus(r.quantity.negated()));
    const today = dayOf(now);
    // Each slip's receipt, from all its lines: a slip may lend several tools.
    const slipLines = new Map<string, Array<{ id: string; quantity: string; reversed: boolean }>>();
    const slipRecipient = new Map<string, string | null>();
    for (const l of loans) {
      if (!l.issueId || l.reversesId) continue;
      slipLines.set(l.issueId, [...(slipLines.get(l.issueId) ?? []), { id: l.id, quantity: l.quantity.toString(), reversed: l.reversedBy !== null }]);
      slipRecipient.set(l.issueId, l.recipientId);
    }
    const outOn = new Set(loans.filter((l) => l.issueId && l.quantity.negated().minus(returned.get(l.id) ?? 0).gt(0)).map((l) => l.issueId!));
    const receipts = await ReceiptConfirmationService.forSlips([...slipLines].filter(([id]) => outOn.has(id)).map(([id, lines]) => ({ id, recipientId: slipRecipient.get(id) ?? null, lines })));

    const open = new Map<string, OpenLoan[]>();
    for (const l of loans) {
      const lent = l.quantity.negated();
      const out = lent.minus(returned.get(l.id) ?? 0);
      if (!out.gt(0)) continue;
      const dates = loanDatesOf(l, l.loanExtensions, terms);
      const dueOn = currentDueOn(dates);
      const { state, daysLate } = loanState(dueOn, today, terms);
      open.set(l.materialId, [...(open.get(l.materialId) ?? []), {
        loanId: l.id,
        slipId: l.issueId,
        recipientId: l.recipientId,
        recipientName: l.recipient?.name ?? null,
        recipientType: l.recipient?.type ?? null,
        projectNumber: l.projectNumber,
        locationId: l.locationId,
        locationName: l.location.name,
        locationActive: l.location.active,
        quantity: lent.toString(),
        out: out.toString(),
        lostWaiting: (lostWaiting.get(l.id) ?? toDecimal(0)).toString(),
        lostSentBack: (lostSentBack.get(l.id) ?? toDecimal(0)).toString(),
        checkedOutAt: l.postedAt.toISOString(),
        checkedOutBy: l.actor.name,
        note: l.reasonNote,
        daysOut: Math.floor((now.getTime() - l.postedAt.getTime()) / 86_400_000),
        dueOn,
        daysLate,
        state,
        overdue: daysLate > 0,
        extensions: l.loanExtensions.map((e) => ({
          dueOn: dayOf(e.dueOn), previousDueOn: dueOnBefore(dates, e.id), reason: e.reason, extendedBy: e.actor.name, extendedAt: e.createdAt.toISOString(),
        })),
        receipt: (l.issueId && receipts.get(l.issueId)) || null,
      }]);
    }

    return tools.map((t) => {
      const mine = balances.filter((b) => b.materialId === t.id && b.quantity.gt(0));
      const inStore = mine.reduce((a, b) => a.plus(b.quantity), toDecimal(0));
      const loansOut = open.get(t.id) ?? [];
      const onLoan = loansOut.reduce((a, l) => a.plus(l.out), toDecimal(0));
      // Held for repair, no more than is on the shelf there.
      const heldHere = (locationId: string, onShelf: Decimal) => Prisma.Decimal.min(held.get(`${t.id}|${locationId}`) ?? toDecimal(0), onShelf);
      const heldTotal = mine.reduce((a, b) => a.plus(heldHere(b.locationId, b.quantity)), toDecimal(0));
      return {
        materialId: t.id,
        sku: t.sku,
        name: t.name,
        serialNumber: t.serialNumber,
        unitOfMeasure: t.unitOfMeasure,
        inStore: inStore.toString(),
        heldForRepair: heldTotal.toString(),
        onLoan: onLoan.toString(),
        owned: inStore.plus(onLoan).toString(),
        locations: mine
          .map((b) => ({ locationId: b.locationId, locationName: b.location.name, quantity: b.quantity.toString(), heldForRepair: heldHere(b.locationId, b.quantity).toString() }))
          .sort((a, b) => a.locationName.localeCompare(b.locationName)),
        loans: loansOut,
        repairs: repairs.filter((r) => r.materialId === t.id).map((r) => ({
          id: r.id, locationId: r.locationId, locationName: r.location.name, quantity: r.quantity.toString(), note: r.note,
          reportedAt: r.reportedAt.toISOString(), reportedBy: r.reportedBy.name,
          writeOffWaiting: writeOffStatus.has(r.id), writeOffStatus: writeOffStatus.get(r.id) ?? null,
        })),
      };
    });
  },

  /**
   * Lend tools to one recipient (and project) at once, as one slip, due back
   * on one date. Someone who already has an overdue tool is lent more only
   * with a reason, or not at all when inventory.toolOverdueCheckout blocks it.
   */
  async checkOut(input: CheckOutInput, outer?: Prisma.TransactionClient): Promise<{ slipId: string; loanIds: string[]; dueOn: string }> {
    if (!input.recipientId) throw Errors.validation('Choose who the tools are checked out to');
    if (input.lines.length === 0) throw Errors.validation('Add at least one tool');
    const lines = input.lines.map((l) => ({ materialId: l.materialId, locationId: l.locationId, qty: toDecimal(l.quantity) }));
    if (lines.some((l) => !gtZero(l.qty))) throw Errors.validation('Check-out quantity must be positive');

    const totals = new Map<string, { materialId: string; locationId: string; qty: Decimal }>();
    for (const l of lines) {
      const key = `${l.materialId}:${l.locationId}`;
      const t = totals.get(key);
      if (t) t.qty = t.qty.plus(l.qty);
      else totals.set(key, { ...l });
    }

    return inTransaction(outer, async (tx) => {
      await lock(tx, totals.keys());
      // Tools are Stores items, so their stock is the store's own.
      await lockInventoryBalances([...totals.values()].map((t) => storesStock(t.materialId, t.locationId)), tx);
      await checkRecipientActive(input.recipientId, tx);
      // As issuing stock does (system audit B1): not to a completed or cancelled project.
      if (input.projectNumber) await checkProjectTakesIssues(input.projectNumber, tx, 'tools are lent');
      // Each line becomes a loan of its own, so each is whole, not just their total.
      await checkWholeUnits(lines.map((l) => ({ materialId: l.materialId, quantity: l.qty })), tx);
      for (const t of totals.values()) {
        const material = await checkMaterialActive(t.materialId, tx);
        if (material.category !== 'TOOLS') throw Errors.validation(`${material.sku} is not a tool; issue it on Issue stock instead`);
        await checkLocationActive(t.locationId, tx);
        const inStore = await getCurrentBalance(storesStock(t.materialId, t.locationId), tx);
        // A tool held for repair isn't lent (system audit B2).
        const held = await heldAt(tx, t.materialId, t.locationId);
        const free = Prisma.Decimal.max(inStore.minus(held), 0);
        if (free.lt(t.qty)) {
          throw Errors.insufficientBalance(
            held.gt(0)
              ? `Cannot check out ${t.qty.toString()} × ${material.sku}: only ${free.toString()} can be lent there; ${held.toString()} ${held.eq(1) ? 'is' : 'are'} held for repair.`
              : `Cannot check out ${t.qty.toString()} × ${material.sku}: only ${inStore.toString()} in store there.`,
            { materialId: t.materialId, locationId: t.locationId, requested: t.qty.toString(), available: free.toString(), heldForRepair: held.toString() },
          );
        }
      }

      const postedAt = new Date();
      const today = dayOf(postedAt);
      const terms = await loanTerms();
      const project = input.projectNumber
        ? await tx.project.findUnique({ where: { projectNumber: input.projectNumber }, select: { endDate: true } })
        : null;
      const projectEnd = project?.endDate ? dayOf(project.endDate) : null;
      const dueOn = input.dueOn ?? defaultDueOn(today, terms, projectEnd);
      if (input.dueOn) {
        const problem = dueOnProblem(input.dueOn, {
          outDay: today, today, terms, projectNumber: input.projectNumber, projectEnd, canExceedMax: input.canExceedMaxLoan === true,
        });
        if (problem) throw Errors.validation(problem);
      }

      const overrideReason = input.overrideReason?.trim() || null;
      const overdue = await overdueLoansOf(tx, input.recipientId, today, terms);
      if (overdue.length > 0) {
        const recipient = (await tx.recipient.findUnique({ where: { id: input.recipientId }, select: { name: true, type: true } }))!;
        const listed = overdue.map((o) => `${o.sku} ${o.name}, ${plural(o.daysLate, 'day')} late`).join('; ');
        const has = `${recipient.name} has ${plural(overdue.length, 'overdue tool')}: ${listed}.`;
        if (overdueBlocksCheckout(terms, recipient.type)) {
          throw Errors.invalidState(`${has} Check ${overdue.length === 1 ? 'it' : 'them'} in or extend the loan before lending more.`, { overdueLoans: overdue });
        }
        if (!overrideReason) {
          throw Errors.validation(`${has} Give a reason to lend more anyway.`, { overdueLoans: overdue, overrideReasonRequired: true });
        }
      }

      const slipId = randomUUID();
      const note = input.note?.trim() || null;
      const loanIds: string[] = [];
      for (const l of lines) {
        const loan = await tx.inventoryTransaction.create({
          data: {
            issueId: slipId,
            postedAt,
            materialId: l.materialId,
            locationId: l.locationId,
            type: InventoryTransactionType.LOAN,
            quantity: l.qty.negated(),
            actorId: input.actorId,
            recipientId: input.recipientId,
            projectNumber: input.projectNumber ?? null,
            reasonNote: note,
            dueOn: asDate(dueOn),
            // Kept on the check-out itself so Movements shows it beside the loan.
            overdueOverrideReason: overdue.length > 0 ? overrideReason : null,
          },
        });
        loanIds.push(loan.id);
      }
      for (const t of totals.values()) await recomputeBalance(storesStock(t.materialId, t.locationId), tx);

      await tx.auditLogEntry.create({
        data: {
          actorId: input.actorId,
          action: 'TOOL_CHECK_OUT',
          entityType: 'ToolLoan',
          entityId: slipId,
          after: {
            recipientId: input.recipientId, projectNumber: input.projectNumber ?? null, loanIds, dueOn,
            ...(overdue.length > 0 ? { overdueOverride: { reason: overrideReason, loanIds: overdue.map((o) => o.loanId) } } : {}),
          } as Prisma.InputJsonValue,
        },
      });
      return { slipId, loanIds, dueOn };
    });
  },

  /**
   * Take tools back, each against its loan: in good order, damaged, or lost
   * (written off). A lost tool worth more than the write-off limit, or with no
   * unit cost, is written off only once someone else approves it (ADR-028):
   * it stays on loan, so it can't be lent again, and approval posts its return
   * and its write-off together (writeOffLost). Its request is in
   * writeOffRequestIds, and its loan in heldLoanIds; one rejected leaves the tool on loan.
   */
  async checkIn(input: CheckInInput, outer?: Prisma.TransactionClient): Promise<{ returnIds: string[]; writeOffIds: string[]; writeOffRequestIds: string[]; heldLoanIds: string[] }> {
    if (input.lines.length === 0) throw Errors.validation('Add at least one tool to check in');
    const lines = input.lines.map((l) => ({ ...l, qty: toDecimal(l.quantity), note: l.note?.trim() || null }));
    if (lines.some((l) => !gtZero(l.qty))) throw Errors.validation('Check-in quantity must be positive');
    if (lines.some((l) => l.condition === 'LOST' && !l.note)) throw Errors.validation('Say what happened to a lost tool');

    return inTransaction(outer, async (tx) => {
      const loanIds = [...new Set(lines.map((l) => l.loanId))];
      const loans = await tx.inventoryTransaction.findMany({
        where: { id: { in: loanIds } },
        include: { recipient: { select: { name: true } }, material: { select: { sku: true, unitCost: true } } },
      });
      const byId = new Map(loans.map((l) => [l.id, l]));
      for (const id of loanIds) {
        const loan = byId.get(id);
        if (!loan) throw Errors.notFound('Tool check-out');
        if (loan.type !== InventoryTransactionType.LOAN) throw Errors.invalidState('Only a tool check-out can be checked in');
      }
      // Where each line goes back to: the location it was lent from, unless another is given.
      const backTo = (l: { loanId: string; locationId?: string }) => l.locationId ?? byId.get(l.loanId)!.locationId;
      const stockKeys = [
        ...loans.map((l) => ({ materialId: l.materialId, locationId: l.locationId })),
        ...lines.map((l) => ({ materialId: byId.get(l.loanId)!.materialId, locationId: backTo(l) })),
      ];
      await lock(tx, stockKeys.map((k) => `${k.materialId}:${k.locationId}`));
      await lockInventoryBalances(stockKeys.map((k) => storesStock(k.materialId, k.locationId)), tx);

      // Read after the lock, so two check-ins of one loan cannot both pass. A
      // lost tool waiting for its write-off to be approved is still out, but
      // not to be checked in again.
      const returned = await returnedByLoan(tx, loanIds);
      const waiting = await pendingLostByLoan(loanIds, tx);
      const asked = new Map<string, Decimal>();
      const outOf = new Map<string, Decimal>();
      for (const l of lines) asked.set(l.loanId, (asked.get(l.loanId) ?? toDecimal(0)).plus(l.qty));
      for (const [id, qty] of asked) {
        const loan = byId.get(id)!;
        const pending = waiting.get(id) ?? toDecimal(0);
        const out = loan.quantity.negated().minus(returned.get(id) ?? 0).minus(pending);
        if (qty.gt(out)) {
          const held = gtZero(pending) ? ` (${pending.toString()} more is waiting to be written off as lost)` : '';
          throw Errors.validation(`Cannot check in ${qty.toString()} × ${loan.material.sku}: only ${out.toString()} still checked out${held}.`, { loanId: id, out: out.toString() });
        }
        outOf.set(id, out);
        await checkMaterialActive(loan.materialId, tx);
      }
      // A tool coming back goes onto an active location. A lost one moves no
      // stock (its return and write-off cancel out), so it needs none.
      for (const l of lines) {
        if (l.condition === 'LOST') continue;
        const loan = byId.get(l.loanId)!;
        const to = backTo(l);
        await tx.$executeRaw`SELECT 1 FROM locations WHERE id = ${to} FOR SHARE`;
        const where = await tx.location.findUnique({ where: { id: to }, select: { name: true, active: true } });
        if (!where) throw Errors.notFound('Location');
        if (!where.active) {
          throw Errors.validation(l.locationId
            ? `${where.name} is inactive: choose another location to check ${loan.material.sku} in to.`
            : `${where.name}, where ${loan.material.sku} was lent from, is closed: choose where it goes back.`, { loanId: loan.id, needsLocation: true });
        }
      }
      // Whole units, but for one line of a loan that carries the part-unit still
      // out on a loan made before the rule, so what is left becomes whole.
      await checkWholeUnits(lines.map((l) => ({ materialId: byId.get(l.loanId)!.materialId, quantity: l.qty, group: l.loanId, remainder: outOf.get(l.loanId)! })), tx);

      // Whether the lost tools wait for approval is decided on everything lost
      // of a tool from one location on this check-in, as one write-off would
      // be: two lines (or two loans) of R 600 under a R 1 000 limit are R 1 200.
      const lostTotal = new Map<string, Decimal>();
      for (const l of lines) {
        if (l.condition !== 'LOST') continue;
        const loan = byId.get(l.loanId)!;
        const key = `${loan.materialId}|${loan.locationId}`;
        lostTotal.set(key, (lostTotal.get(key) ?? toDecimal(0)).plus(l.qty));
      }
      const needsApproval = new Map<string, boolean>();
      for (const [key, qty] of lostTotal) {
        const loan = loans.find((x) => `${x.materialId}|${x.locationId}` === key)!;
        // With this person's other write-offs of the tool this week (system audit C2).
        const recent = await recentWriteOffQuantity({ actorId: input.actorId, materialId: loan.materialId }, tx);
        needsApproval.set(key, (await checkWriteOff(qty.negated(), loan.material.unitCost, tx, recent)).needsApproval);
      }

      const postedAt = new Date();
      const returnIds: string[] = [];
      const writeOffIds: string[] = [];
      const writeOffRequestIds: string[] = [];
      const heldLoanIds: string[] = [];
      for (const l of lines) {
        const loan = byId.get(l.loanId)!;
        if (l.condition === 'LOST') {
          const reasonNote = `Lost while checked out to ${loan.recipient?.name ?? 'an unknown recipient'}: ${l.note}`;
          // This line's own value is what its request records.
          const check = await checkWriteOff(l.qty, loan.material.unitCost, tx);
          if (needsApproval.get(`${loan.materialId}|${loan.locationId}`)) {
            // Nothing is posted: the tool stays on loan until the write-off is approved.
            const { requestId } = await requestAdjustment({
              materialId: loan.materialId, locationId: loan.locationId, quantity: l.qty.negated(), reasonCode: 'LOSS',
              reasonNote, recipientId: loan.recipientId, projectNumber: loan.projectNumber,
              referenceType: TOOL_LOAN_REFERENCE, referenceId: loan.id, actorId: input.actorId,
            }, check, tx);
            writeOffRequestIds.push(requestId);
            heldLoanIds.push(loan.id);
            continue;
          }
          const posted = await postLost(tx, loan, l.qty, { returnNote: l.note, writeOffNote: reasonNote }, input.actorId, postedAt);
          returnIds.push(posted.returnId);
          writeOffIds.push(posted.writeOffId);
          continue;
        }
        const back = await tx.inventoryTransaction.create({
          data: {
            postedAt,
            materialId: loan.materialId,
            locationId: backTo(l),
            type: InventoryTransactionType.LOAN_RETURN,
            quantity: l.qty,
            actorId: input.actorId,
            recipientId: loan.recipientId,
            projectNumber: loan.projectNumber,
            reasonCode: l.condition === 'DAMAGED' ? AdjustmentReasonCode.DAMAGE : null,
            reasonNote: l.note,
            referenceType: TOOL_LOAN_REFERENCE,
            referenceId: loan.id,
          },
        });
        returnIds.push(back.id);
        // Back on the shelf, but held for repair: not lent until repaired or written off (system audit B2).
        if (l.condition === 'DAMAGED') {
          await tx.toolRepair.create({ data: { materialId: loan.materialId, locationId: backTo(l), quantity: l.qty, returnId: back.id, note: l.note, reportedById: input.actorId, reportedAt: postedAt } });
        }
      }
      for (const key of new Set(stockKeys.map((k) => `${k.materialId}|${k.locationId}`))) {
        const [materialId, locationId] = key.split('|') as [string, string];
        await recomputeBalance(storesStock(materialId, locationId), tx);
      }

      await tx.auditLogEntry.create({
        data: {
          actorId: input.actorId,
          action: 'TOOL_CHECK_IN',
          entityType: 'ToolLoan',
          entityId: loanIds[0]!,
          after: { lines: lines.map((l) => ({ loanId: l.loanId, quantity: l.qty.toString(), condition: l.condition, ...(l.locationId ? { locationId: l.locationId } : {}) })), returnIds, writeOffIds, writeOffRequestIds } as Prisma.InputJsonValue,
        },
      });
      return { returnIds, writeOffIds, writeOffRequestIds, heldLoanIds };
    });
  },

  /**
   * Write off a tool lost on loan once its write-off is approved: its return
   * and its LOSS, posted together and booked to whoever checked it in, as a
   * lost tool within the limit is. Refused if it is no longer that far out
   * (checked in since), so the request is rejected instead.
   */
  async writeOffLost(input: { loanId: string; quantity: Decimal; reasonNote: string; actorId: string }, within?: Tx): Promise<{ transactionId: string }> {
    return inTx(within, async (tx) => {
      const loan = await tx.inventoryTransaction.findUnique({ where: { id: input.loanId } });
      if (!loan || loan.type !== InventoryTransactionType.LOAN) throw Errors.notFound('Tool check-out');
      await lock(tx, [`${loan.materialId}:${loan.locationId}`]);
      await lockInventoryBalances([storesStock(loan.materialId, loan.locationId)], tx);
      const out = loan.quantity.negated().minus((await returnedByLoan(tx, [loan.id])).get(loan.id) ?? 0);
      if (input.quantity.gt(out)) {
        throw Errors.invalidState(`Only ${out.toString()} of this tool is still out on that loan: it has been checked in since. Reject this write-off instead.`);
      }
      // As approving any adjustment: a tool retired while this waited is not written off.
      await checkMaterialActive(loan.materialId, tx);
      // No location check: a lost tool's return and write-off cancel out where
      // it was lent from, so it can be written off even if that location has
      // closed since (system audit A2).
      const posted = await postLost(tx, loan, input.quantity, { returnNote: input.reasonNote, writeOffNote: input.reasonNote }, input.actorId, new Date());
      await recomputeBalance(storesStock(loan.materialId, loan.locationId), tx);
      return { transactionId: posted.writeOffId };
    });
  },

  /**
   * Whether a lost tool's write-off sent back for changes may be amended to
   * this quantity (ADR-045): more than 0, whole units, and no more than is
   * still out on its loan less what other write-offs of it are waiting for.
   * Under the locks a check-in takes, so the two can't both pass. Nothing is
   * posted: the tool stays on loan until the amended write-off is approved.
   */
  async checkLostAmendment(input: { requestId: string; loanId: string; quantity: Decimal }, tx: Tx): Promise<void> {
    const loan = await tx.inventoryTransaction.findUnique({ where: { id: input.loanId }, include: { material: { select: { sku: true } } } });
    if (!loan || loan.type !== InventoryTransactionType.LOAN) throw Errors.notFound('Tool check-out');
    await lock(tx, [`${loan.materialId}:${loan.locationId}`]);
    await lockInventoryBalances([storesStock(loan.materialId, loan.locationId)], tx);
    if (!gtZero(input.quantity)) throw Errors.validation('A lost tool\'s write-off must be for at least one.');
    const own = await tx.adjustmentRequest.findUnique({ where: { id: input.requestId }, select: { quantity: true } });
    const others = ((await pendingLostByLoan([loan.id], tx)).get(loan.id) ?? toDecimal(0)).minus(own ? own.quantity.negated() : 0);
    const out = loan.quantity.negated().minus((await returnedByLoan(tx, [loan.id])).get(loan.id) ?? 0).minus(others);
    if (input.quantity.gt(out)) {
      const held = gtZero(others) ? ` (${others.toString()} more is waiting to be written off as lost)` : '';
      throw Errors.insufficientBalance(`Cannot write off ${input.quantity.toString()} × ${loan.material.sku} as lost: only ${out.toString()} is still checked out on that loan${held}.`, {
        loanId: loan.id, requested: input.quantity.toString(), available: out.toString(),
      });
    }
    await checkMaterialActive(loan.materialId, tx);
    await checkWholeUnits([{ materialId: loan.materialId, quantity: input.quantity, group: loan.id, remainder: out }], tx);
  },

  /**
   * Give a loan still out a different due date, later or earlier, with a
   * reason. Recorded as a change; the loan and its earlier dates are kept, so
   * a mistaken date is put right by another change. Same limits as at
   * check-out: not before today, not after the project ends, and no more than
   * the longest loan from check-out unless the caller may exceed it.
   */
  async changeDueDate(input: DueDateChangeInput, within?: Tx): Promise<{ loanId: string; dueOn: string; previousDueOn: string; extensionId: string }> {
    const reason = input.reason.trim();
    if (!reason) throw Errors.validation('Say why the due date is changing');

    return inTx(within, async (tx) => {
      // One change of a loan at a time, so two cannot both read the same current date.
      await lock(tx, [`loan:${input.loanId}`]);
      const loan = await tx.inventoryTransaction.findUnique({
        where: { id: input.loanId },
        include: { project: { select: { endDate: true } }, loanExtensions: CHANGES },
      });
      if (!loan) throw Errors.notFound('Tool check-out');
      if (loan.type !== InventoryTransactionType.LOAN) throw Errors.invalidState('Only a tool check-out has a due date');
      const returned = await returnedByLoan(tx, [loan.id]);
      if (!loan.quantity.negated().minus(returned.get(loan.id) ?? 0).gt(0)) {
        throw Errors.invalidState('This check-out is all back already, so its due date cannot change');
      }

      const terms = await loanTerms();
      const today = dayOf(new Date());
      const current = dueOf(loan, terms);
      if (input.dueOn === current) throw Errors.validation(`The tool is already due back on ${dayText(current)}.`);
      const problem = dueOnProblem(input.dueOn, {
        outDay: dayOf(loan.postedAt), today, terms, projectNumber: loan.projectNumber,
        projectEnd: loan.project?.endDate ? dayOf(loan.project.endDate) : null, canExceedMax: input.canExceedMaxLoan === true,
      });
      if (problem) throw Errors.validation(problem);

      const extension = await tx.toolLoanExtension.create({
        data: { loanId: loan.id, dueOn: asDate(input.dueOn), reason, actorId: input.actorId },
      });
      await tx.auditLogEntry.create({
        data: {
          actorId: input.actorId,
          action: 'TOOL_LOAN_EXTEND',
          entityType: 'ToolLoan',
          entityId: loan.id,
          before: { dueOn: current } as Prisma.InputJsonValue,
          after: { dueOn: input.dueOn, reason, extensionId: extension.id } as Prisma.InputJsonValue,
        },
      });
      return { loanId: loan.id, dueOn: input.dueOn, previousDueOn: current, extensionId: extension.id };
    });
  },

  /**
   * One loan from check-out to now: every check-out, due date change and
   * check-in in order, with the days it went overdue worked out between them.
   * Any of the loan's rows leads here: the check-out, a check-in or a change
   * all name the loan.
   */
  async history(loanId: string, now = new Date()): Promise<LoanHistory> {
    const loan = await prisma.inventoryTransaction.findUnique({
      where: { id: loanId },
      include: {
        material: { select: { sku: true, name: true } },
        location: { select: { name: true } },
        recipient: { select: { name: true } },
        actor: { select: { name: true } },
        loanExtensions: { include: { actor: { select: { name: true } } } },
      },
    });
    if (!loan || loan.type !== InventoryTransactionType.LOAN) throw Errors.notFound('Tool check-out');
    const [returns, terms] = await Promise.all([
      prisma.inventoryTransaction.findMany({
        where: { type: InventoryTransactionType.LOAN_RETURN, referenceType: TOOL_LOAN_REFERENCE, referenceId: loan.id },
        include: { actor: { select: { name: true } } },
        orderBy: [{ postedAt: 'asc' }, { id: 'asc' }],
      }),
      loanTerms(),
    ]);
    const dates = loanDatesOf(loan, loan.loanExtensions, terms);
    const byId = new Map(loan.loanExtensions.map((e) => [e.id, e]));
    const lent = loan.quantity.negated();

    // What was recorded, oldest first; a check-in made in the same moment as a change comes after it.
    const recorded: Array<{ at: Date; out: Decimal; event: LoanEvent }> = [
      {
        at: loan.postedAt, out: lent,
        event: {
          kind: 'CHECKED_OUT' as const, at: loan.postedAt.toISOString(), by: loan.actor.name, quantity: lent.toString(),
          dueOn: dates.agreed, note: loan.reasonNote, overdueOverrideReason: loan.overdueOverrideReason,
        },
      },
      ...dates.changes.map((c) => ({
        at: c.at, out: toDecimal(0),
        event: {
          kind: 'DUE_DATE_CHANGED' as const, at: c.at.toISOString(), by: byId.get(c.id)!.actor.name,
          dueOn: c.dueOn, previousDueOn: dueOnBefore(dates, c.id), reason: byId.get(c.id)!.reason,
        },
      })),
      ...returns.map((r) => {
        const dueOn = dueOnAt(dates, r.postedAt);
        return {
          at: r.postedAt, out: r.quantity.negated(),
          event: {
            kind: 'CHECKED_IN' as const, at: r.postedAt.toISOString(), by: r.actor.name, quantity: r.quantity.toString(),
            condition: (r.reasonCode === AdjustmentReasonCode.DAMAGE ? 'DAMAGED' : r.reasonCode === AdjustmentReasonCode.LOSS ? 'LOST' : 'GOOD') as ToolCondition,
            note: r.reasonNote, dueOn, daysLate: daysBetween(dueOn, dayOf(r.postedAt)),
          },
        };
      }),
    ].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.event.kind === 'CHECKED_IN' ? 1 : 0) - (b.event.kind === 'CHECKED_IN' ? 1 : 0));

    // Between one record and the next, a loan still out goes overdue the day after it is due.
    const events: LoanEvent[] = [];
    let out = toDecimal(0);
    recorded.forEach((r, i) => {
      events.push(r.event);
      out = out.plus(r.out);
      const until = recorded[i + 1]?.at ?? now;
      const due = dueOnAt(dates, r.at);
      const overdueFrom = asDate(addDays(due, 1));
      if (out.gt(0) && overdueFrom > r.at && overdueFrom <= until) {
        events.push({ kind: 'BECAME_OVERDUE', at: overdueFrom.toISOString(), dueOn: due });
      }
    });

    const dueOn = currentDueOn(dates);
    const { state, daysLate } = loanState(dueOn, dayOf(now), terms);
    return {
      loanId: loan.id,
      materialId: loan.materialId,
      sku: loan.material.sku,
      name: loan.material.name,
      recipientName: loan.recipient?.name ?? null,
      projectNumber: loan.projectNumber,
      locationName: loan.location.name,
      quantity: lent.toString(),
      out: out.toString(),
      dueOn,
      state: out.gt(0) ? state : null,
      daysLate,
      events,
    };
  },
};
