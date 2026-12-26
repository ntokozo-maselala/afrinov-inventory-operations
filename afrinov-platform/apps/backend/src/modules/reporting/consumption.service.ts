// Consumption: what the store used in a date range, by item, project,
// recipient and category, at the item's unit price. It replaces the workbook's Stock Report
// sheets ("Used Stock Inventory": quantity out × unit price), which could only
// show the whole period since the last rollover and never by project.
//
// Used = issued − returned. A reversed issue or return is left out together
// with its reversal, so a correction never shows as negative use, except where
// the reversal came after the movement's month was closed (F14-2): the closed
// month keeps the movement, as its kept Stock report does, and the reversal
// counts in its own month as a correction, at the closed month's cost, so a
// range across both still nets to nothing. Values use the item's unit price
// now, except in a closed month, which uses the cost kept when it was closed.
//
// Items that track use after issue (discs, blades, bits) also say what became
// of what was issued: used up, broken, or still out with the person. That is
// worked out as of now, for the issues in the period, whenever they came back.
import { Prisma, MaterialCategory } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { enumFilter } from '../../shared/query-filters.js';
import { Errors } from '../../shared/errors.js';
import { SettingsService } from '../settings/settings.service.js';
import { closedOffAgainst } from '../inventory/consumable-outcomes.js';
import { saDayOf, saDayStart, saMonth, saMonthRange } from '../../shared/dates.js';
import { MonthCloseService } from './month-close.service.js';

export interface ConsumptionQuery {
  /** First day, YYYY-MM-DD. */
  from: string;
  /** Last day, YYYY-MM-DD, included. */
  to: string;
  /** A project number; '__none__' for issues with no project. */
  projectNumber?: string;
  category?: string;
  /** A recipient id; '__none__' for issues recorded before Issued To was required. */
  recipientId?: string;
}

/** One issue or return, for the issues-to-one-recipient list (the workbook's Consumable Box). */
export interface ConsumptionLine {
  id: string;
  postedAt: string;
  /** CORRECTION: a reversal posted after the movement's month was closed. */
  type: 'ISSUE' | 'RETURN' | 'CORRECTION';
  sku: string;
  name: string;
  unitOfMeasure: string;
  /** Positive: issued to them; negative: returned. */
  quantity: number;
  projectNumber: string | null;
  issuedBy: string;
  /** Issues of items that track use: marked used up or broken so far, and still out now. Null otherwise. */
  usedUp: number | null;
  broken: number | null;
  stillOut: number | null;
}

export interface ConsumptionItem {
  materialId: string;
  sku: string;
  name: string;
  category: string;
  unitOfMeasure: string;
  issued: number;
  returned: number;
  /** issued − returned. */
  used: number;
  unitCost: number | null;
  /** used × unit price; null when the item has no price. */
  value: number | null;
  /** When the period's movements were valued at more than one cost (a closed month kept another): the lowest and highest; unitCost is then null. */
  unitCostMin?: number;
  unitCostMax?: number;
}

export interface ConsumptionReport {
  from: string;
  to: string;
  currency: string;
  items: ConsumptionItem[];
  /** items: items with use above 0. unpriced: items used without a price, not in value. */
  byProject: Array<{ projectNumber: string | null; projectName: string | null; value: number; items: number; unpriced: number }>;
  /** usedUp, broken and stillOut: quantities of items that track use, as of now. */
  byRecipient: Array<{
    recipientId: string | null; name: string | null; type: string | null; value: number; items: number; issues: number;
    usedUp: number; broken: number; stillOut: number; unpriced: number;
  }>;
  /** Each issue and return, newest first; only when one recipient is asked for. */
  lines?: ConsumptionLine[];
  byCategory: Array<{ category: string; value: number; items: number; unpriced: number }>;
  /** items: items with use above 0. negative: items where more came back than went out in the period. */
  total: { value: number; items: number; unpriced: number; negative: number };
}

export const NO_PROJECT = '__none__';
export const NO_RECIPIENT = '__none__';
const MAX_LINES = 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** This South African month, as the default range (system audit G2). */
export function defaultRange(now = new Date()): { from: string; to: string } {
  const { first, last } = saMonthRange(saMonth(now));
  return { from: first, to: last };
}

/** Whether YYYY-MM-DD is a day that exists (Date rolls 2026-02-30 over to 2 March). */
const realDay = (day: string) => new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) === day;

export function parseRange(from: string | undefined, to: string | undefined): { from: string; to: string; start: Date; end: Date } {
  const d = defaultRange();
  const f = from || d.from;
  const t = to || d.to;
  if (!DAY.test(f) || !DAY.test(t)) throw Errors.validation('Dates must be YYYY-MM-DD');
  if (Number.isNaN(Date.parse(`${f}T00:00:00Z`)) || Number.isNaN(Date.parse(`${t}T00:00:00Z`)) || !realDay(f) || !realDay(t)) throw Errors.validation('Invalid date');
  // Whole South African days, the last one included.
  const start = saDayStart(f);
  const end = new Date(saDayStart(t).getTime() + 86_400_000);
  if (start >= end) throw Errors.validation('The start date is after the end date');
  return { from: f, to: t, start, end };
}

const ROW_SELECT = {
  id: true, postedAt: true, type: true, quantity: true, projectNumber: true, materialId: true, recipientId: true,
  material: { select: { sku: true, name: true, category: true, unitOfMeasure: true, unitCost: true, trackUse: true } },
  recipient: { select: { name: true, type: true } },
  actor: { select: { name: true } },
} satisfies Prisma.InventoryTransactionSelect;

/** Refuses a project or recipient that doesn't exist, so a mistyped link isn't read as no use (F14-10). */
async function checkScope(q: ConsumptionQuery): Promise<void> {
  if (q.projectNumber && q.projectNumber !== NO_PROJECT
    && !(await prisma.project.findUnique({ where: { projectNumber: q.projectNumber }, select: { projectNumber: true } }))) {
    throw Errors.notFound('Project');
  }
  if (q.recipientId && q.recipientId !== NO_RECIPIENT) {
    const known = UUID.test(q.recipientId) && await prisma.recipient.findUnique({ where: { id: q.recipientId }, select: { id: true } });
    if (!known) throw Errors.notFound('Recipient');
  }
}

export const ConsumptionService = {
  /** A recipient's name, for the download's scope line and file name. */
  async recipientName(id: string): Promise<string | null> {
    if (!UUID.test(id)) return null;
    return (await prisma.recipient.findUnique({ where: { id }, select: { name: true } }))?.name ?? null;
  },

  async report(q: ConsumptionQuery): Promise<ConsumptionReport> {
    const { from, to, start, end } = parseRange(q.from, q.to);
    const category = enumFilter(q.category, MaterialCategory, 'category');
    await checkScope(q);
    const scope: Prisma.InventoryTransactionWhereInput = {
      type: { in: ['ISSUE', 'RETURN'] },
      postedAt: { gte: start, lt: end },
    };
    if (q.projectNumber === NO_PROJECT) scope.projectNumber = null;
    else if (q.projectNumber) scope.projectNumber = q.projectNumber;
    if (category) scope.material = { category };
    if (q.recipientId === NO_RECIPIENT) scope.recipientId = null;
    else if (q.recipientId) scope.recipientId = q.recipientId;

    // The movements of the period, with when each was reversed; and the reversals of the period, with when their movement was.
    const [originals, reversals] = await Promise.all([
      prisma.inventoryTransaction.findMany({
        where: { ...scope, reversesId: null },
        select: { ...ROW_SELECT, reversedBy: { select: { postedAt: true } } },
        orderBy: { postedAt: 'desc' },
      }),
      prisma.inventoryTransaction.findMany({
        where: { ...scope, reversesId: { not: null } },
        select: { ...ROW_SELECT, reverses: { select: { postedAt: true } } },
        orderBy: { postedAt: 'desc' },
      }),
    ]);
    // A reversal counts only when it came after the movement's month was closed (F14-2).
    const monthOf = (at: Date) => saDayOf(at).slice(0, 7);
    const closeMonths = [...new Set([...originals.filter((t) => t.reversedBy).map((t) => monthOf(t.postedAt)), ...reversals.map((t) => monthOf(t.reverses!.postedAt))])];
    const closedAt = new Map((closeMonths.length === 0 ? [] : await prisma.monthClose.findMany({ where: { month: { in: closeMonths } }, select: { month: true, closedAt: true } }))
      .map((c) => [c.month, c.closedAt]));
    const late = (movedAt: Date, reversedAt: Date) => { const c = closedAt.get(monthOf(movedAt)); return !!c && reversedAt > c; };
    type Row = (typeof originals)[number] & { correction: boolean; valuedAt: Date };
    const rows: Row[] = [
      ...originals.filter((t) => !t.reversedBy || late(t.postedAt, t.reversedBy.postedAt)).map((t) => ({ ...t, correction: false, valuedAt: t.postedAt })),
      ...reversals.filter((t) => late(t.reverses!.postedAt, t.postedAt)).map((t) => ({ ...t, reversedBy: null, correction: true, valuedAt: t.reverses!.postedAt })),
    ].sort((a, b) => b.postedAt.getTime() - a.postedAt.getTime());

    // Issues of items that track use, and of items switched off since that were
    // marked before (those marks still count): what came back, at any time, and
    // what was closed off.
    const issueIds = rows.filter((t) => t.type === 'ISSUE' && !t.correction).map((t) => t.id);
    const closed = issueIds.length === 0 ? new Map() : await closedOffAgainst(prisma, issueIds);
    // An issue reversed since (kept only because its month was closed first) came
    // back whole through its reversal, so nothing of it is still out.
    const tracked = rows.filter((t) => t.type === 'ISSUE' && !t.correction && !t.reversedBy && (t.material.trackUse || closed.has(t.id)));
    const trackedIds = tracked.map((t) => t.id);
    const returnedRows = trackedIds.length === 0 ? [] : await prisma.inventoryTransaction.groupBy({
      by: ['referenceId'],
      where: { type: 'RETURN', referenceType: 'Return', referenceId: { in: trackedIds }, reversesId: null, reversedBy: null },
      _sum: { quantity: true },
    });
    const returnedByIssue = new Map(returnedRows.map((r) => [r.referenceId, r._sum.quantity?.toNumber() ?? 0]));
    const use = new Map(tracked.map((t) => {
      const c = closed.get(t.id);
      const usedUp = c?.usedUp.toNumber() ?? 0;
      const broken = c?.broken.toNumber() ?? 0;
      return [t.id, { usedUp, broken, stillOut: round4(-t.quantity.toNumber() - (returnedByIssue.get(t.id) ?? 0) - usedUp - broken) }];
    }));

    // Stock used in a closed month is valued at that month's kept unit costs (system audit G1);
    // a correction at its movement's month's.
    const months = [...new Set(rows.map((t) => monthOf(t.valuedAt)))];
    const keptPrices = await MonthCloseService.pricesFor(months);
    const costOf = (t: Row): number | null => {
      const kept = keptPrices.get(monthOf(t.valuedAt));
      if (kept && kept.has(t.materialId)) return kept.get(t.materialId)!;
      return t.material.unitCost === null ? null : t.material.unitCost.toNumber();
    };
    // An item with any movement lacking a cost is unpriced throughout, so its value
    // is never a part of what it used passed off as the whole.
    const unpricedItems = new Set(rows.filter((t) => costOf(t) === null).map((t) => t.materialId));

    interface Group { value: number; net: Map<string, number>; unpriced: Set<string> }
    const newGroup = (): Group => ({ value: 0, net: new Map(), unpriced: new Set() });
    /** Adds one movement to a group: -qty is what it took out of the store. */
    const add = (g: Group, t: Row, cost: number | null) => {
      const out = -t.quantity.toNumber();
      g.value += out * (cost ?? 0);
      g.net.set(t.materialId, (g.net.get(t.materialId) ?? 0) + out);
      if (cost === null) g.unpriced.add(t.materialId);
    };
    const usedItems = (g: Group) => [...g.net.values()].filter((n) => round4(n) > 0).length;
    const unpricedUsed = (g: Group) => [...g.unpriced].filter((m) => round4(g.net.get(m) ?? 0) !== 0).length;

    const items = new Map<string, ConsumptionItem & { costs: Set<number>; priced: boolean; v: number }>();
    const projects = new Map<string | null, Group>();
    const recipients = new Map<string | null, Group & {
      name: string | null; type: string | null; issues: number; usedUp: number; broken: number; stillOut: number;
    }>();
    for (const t of rows) {
      const qty = t.quantity.toNumber();
      const item = items.get(t.materialId) ?? {
        materialId: t.materialId,
        sku: t.material.sku,
        name: t.material.name,
        category: t.material.category,
        unitOfMeasure: t.material.unitOfMeasure,
        issued: 0,
        returned: 0,
        used: 0,
        unitCost: null,
        value: null,
        costs: new Set<number>(),
        priced: false,
        v: 0,
      };
      // Out of the store counts as issued, back in as returned: issues are negative
      // in the ledger and returns positive, and a correction puts back (or takes
      // again) what its movement did, so it lands on the other side.
      if (qty < 0) item.issued -= qty;
      else item.returned += qty;
      const known = costOf(t);
      const cost = unpricedItems.has(t.materialId) ? null : known;
      item.v += -qty * (cost ?? 0);
      item.priced ||= cost !== null;
      if (known !== null) item.costs.add(known);
      items.set(t.materialId, item);

      const p = projects.get(t.projectNumber) ?? newGroup();
      add(p, t, cost);
      projects.set(t.projectNumber, p);

      const r = recipients.get(t.recipientId) ?? {
        ...newGroup(), name: t.recipient?.name ?? null, type: t.recipient?.type ?? null, issues: 0, usedUp: 0, broken: 0, stillOut: 0,
      };
      add(r, t, cost);
      if (t.type === 'ISSUE' && !t.correction) r.issues++;
      const u = use.get(t.id);
      if (u) {
        r.usedUp += u.usedUp;
        r.broken += u.broken;
        r.stillOut += u.stillOut;
      }
      recipients.set(t.recipientId, r);
    }

    const list: ConsumptionItem[] = [...items.values()]
      .map(({ costs, priced, v, ...i }) => {
        const used = round4(i.issued - i.returned);
        // The cost each movement was valued at (F14-1): one, or the lowest and highest.
        const sorted = [...costs].sort((a, b) => a - b);
        const price = sorted.length === 1 ? { unitCost: sorted[0]! } : sorted.length > 1 ? { unitCost: null, unitCostMin: sorted[0]!, unitCostMax: sorted.at(-1)! } : { unitCost: null };
        return { ...i, issued: round4(i.issued), returned: round4(i.returned), used, ...price, value: priced ? round2(v) : null };
      })
      .filter((i) => i.issued !== 0 || i.returned !== 0)
      .sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.name.localeCompare(b.name));

    const names = new Map(
      (await prisma.project.findMany({
        where: { projectNumber: { in: [...projects.keys()].filter((k): k is string => k !== null) } },
        select: { projectNumber: true, name: true },
      })).map((p) => [p.projectNumber, p.name]),
    );
    const byProject = [...projects]
      .map(([projectNumber, p]) => ({
        projectNumber,
        projectName: projectNumber ? names.get(projectNumber) ?? null : null,
        value: round2(p.value),
        items: usedItems(p),
        unpriced: unpricedUsed(p),
      }))
      .sort((a, b) => b.value - a.value);

    const byRecipient = [...recipients]
      .map(([recipientId, r]) => ({
        recipientId, name: r.name, type: r.type, value: round2(r.value), items: usedItems(r), issues: r.issues,
        usedUp: round4(r.usedUp), broken: round4(r.broken), stillOut: round4(r.stillOut), unpriced: unpricedUsed(r),
      }))
      .sort((a, b) => b.value - a.value || (a.name ?? '').localeCompare(b.name ?? ''));

    const lines: ConsumptionLine[] | undefined = q.recipientId
      ? rows.slice(0, MAX_LINES).map((t) => ({
        id: t.id,
        postedAt: t.postedAt.toISOString(),
        type: t.correction ? 'CORRECTION' as const : t.type as 'ISSUE' | 'RETURN',
        sku: t.material.sku,
        name: t.material.name,
        unitOfMeasure: t.material.unitOfMeasure,
        quantity: round4(-t.quantity.toNumber()),
        projectNumber: t.projectNumber,
        issuedBy: t.actor.name,
        usedUp: use.get(t.id)?.usedUp ?? null,
        broken: use.get(t.id)?.broken ?? null,
        stillOut: use.get(t.id)?.stillOut ?? null,
      }))
      : undefined;

    const categories = new Map<string, { value: number; items: number; unpriced: number }>();
    for (const i of list) {
      const c = categories.get(i.category) ?? { value: 0, items: 0, unpriced: 0 };
      c.value += i.value ?? 0;
      if (i.used > 0) c.items++;
      if (i.value === null && i.used !== 0) c.unpriced++;
      categories.set(i.category, c);
    }
    const byCategory = [...categories].map(([category, c]) => ({ category, value: round2(c.value), items: c.items, unpriced: c.unpriced })).sort((a, b) => b.value - a.value);

    return {
      from,
      to,
      currency: await SettingsService.getValue<string>('general.defaultCurrency'),
      items: list,
      byProject,
      byRecipient,
      ...(lines ? { lines } : {}),
      byCategory,
      total: {
        value: round2(list.reduce((a, i) => a + (i.value ?? 0), 0)),
        items: list.filter((i) => i.used > 0).length,
        unpriced: list.filter((i) => i.value === null && i.used !== 0).length,
        negative: list.filter((i) => i.used < 0).length,
      },
    };
  },
};
