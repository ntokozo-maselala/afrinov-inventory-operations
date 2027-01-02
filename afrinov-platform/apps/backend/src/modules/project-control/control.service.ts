// What Project Control works out (ADR-060), from what the platform records. Each
// figure has one definition here, read by the project page, the report, the
// board and the overview, so none can disagree:
//
//   hours allowed      the current budget's hours by trade (Σ hours × line qty)
//   hours planned      Σ the crew's planned hours, by each person's trade now
//   hours booked       Σ approved time on the project's steps, by the trade it
//                      was priced at
//   hours pending      Σ time not yet approved: recorded (sent back left out),
//                      and on job cards sent and waiting (with no trade, under
//                      No trade and at no cost, until the person has one)
//   hours left         per person and step, on a step not done: what they last
//                      said is still needed, on a job card approved or waiting;
//                      else planned less recorded, never below 0 (leftOf)
//   hours forecast     booked + pending + left
//   labour booked      Σ the approved time's cost: the trade's rate at
//                      approval, each overtime category at its multiplier
//   labour forecast    booked + pending cost + the hours left at the person's
//                      trade rate now (ordinary time)
//   material received  Σ received quantity × the line's discounted price, in
//                      rand at the order's locked rate, every order not
//                      cancelled (supplier returns have lowered it already)
//   material committed Σ (ordered − received) × that price on placed orders
//                      still owing (approved or part received); closed orders
//                      owe nothing; drafts and orders waiting to be signed are
//                      listed as not placed, never counted
//   other costs        the budget's other costs and delivery: no invoices are
//                      recorded, so they are shown at budget, marked so (D8)
//   forecast cost      labour forecast + material received + committed + other
//   variance           forecast cost − budget cost; over budget is positive
//   margin             quotation total excl. VAT − budget cost (quoted) and −
//                      forecast cost (forecast), at quoted rates (FR-049)
//
// Material issued to and returned from the project are quantities, never
// added to cost: they are the same material already received (ADR-043).
// Rand figures are left out of the answer for anyone who may not see them.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { saMonthRange, saToday } from '../../shared/dates.js';
import { dayKey, isWorkingDay, parseClosedDays, parseDay } from '../../shared/working-days.js';
import { SettingsService } from '../settings/settings.service.js';
import { lineMoney } from '../procurement/po-pricing.js';
import { leftOf } from '../operations/schedule-plan.service.js';
import { ProjectScheduleService } from '../operations/project-schedule.service.js';
import { QualityPlanService } from '../quality/quality-plan.service.js';
import { QualityRecordService } from '../quality/quality-record.service.js';
import { progressOf } from '../quality/quality-sign-offs.js';
import { SalesRfqService } from '../sales/sales-rfq.service.js';
import { ProjectBudgetService, budgetView, labourByRole } from './budget.service.js';
import { sentLeft, sentTime, workKey } from './job-card.sent.js';
import { EMPTY_SPLIT, addSplits, overtimeMinutesOf, type TimeSplit } from './time-rules.js';
import { EVERYONE, inScope, type WorkloadScope } from './workload-scope.js';

const D = (v: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(v ?? 0);
const hrs = (minutes: number | Prisma.Decimal) => D(minutes).dividedBy(60);
const h2 = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const money = (d: Prisma.Decimal) => d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toFixed(2);
const CLOSED_PROJECT = ['COMPLETED', 'CANCELLED'];

/** Who is asking, and which parts of the answer they may see. */
export interface ControlViewer {
  id: string;
  /** view:project_budget, or the project's own manager: rand figures. */
  seesMoney: boolean;
  /** view:sales_rfq: with seesMoney, the margin. */
  seesSales: boolean;
  /** view:quality, or the project's own manager: the quality section. */
  seesQuality: boolean;
  /** Whose names and hours they see on its crews (ADR-074); of the rest, how many people and their hours together. */
  crews: WorkloadScope;
}

async function closedDays(): Promise<ReadonlySet<string>> {
  const text = await SettingsService.getValue<string>('projects.closedDays');
  return parseClosedDays(typeof text === 'string' ? text : '').days;
}

async function hoursPerDay(): Promise<number> {
  const v = await SettingsService.getValue<number>('projects.hoursPerDay');
  return typeof v === 'number' && v > 0 ? v : 8;
}

/** Where hours with no trade to count against are added up: a person whose trade was taken off. */
const NO_TRADE = '';

interface TimeRow {
  stepId: string;
  recipientId: string;
  labourRateId: string;
  status: string;
  minutes: number;
  cost: Prisma.Decimal;
}

/** Time on a project's steps, by step, person, trade and status: recorded (sent back left out), and on job cards sent and waiting. */
async function timeOnProject(projectNumber: string): Promise<TimeRow[]> {
  const [rows, sent] = await Promise.all([prisma.$queryRaw<Array<{ step_id: string; recipient_id: string; labour_rate_id: string; status: string; minutes: bigint; cost: Prisma.Decimal }>>`
    SELECT e."step_id", t."recipient_id", e."labour_rate_id", t."status"::text AS "status",
           SUM(e."minutes")::bigint AS "minutes", SUM(e."cost") AS "cost"
    FROM "time_entries" e
    JOIN "timesheets" t ON t."id" = e."timesheet_id"
    JOIN "project_steps" st ON st."id" = e."step_id"
    JOIN "project_schedules" s ON s."id" = st."schedule_id"
    WHERE s."project_number" = ${projectNumber} AND t."status" <> 'RETURNED'
    GROUP BY e."step_id", t."recipient_id", e."labour_rate_id", t."status"`,
  sentTime({ lines: { some: { step: { schedule: { projectNumber } } } } })]);
  return [
    ...rows.map((r) => ({ stepId: r.step_id, recipientId: r.recipient_id, labourRateId: r.labour_rate_id, status: r.status, minutes: Number(r.minutes), cost: D(r.cost) })),
    ...sent.flatMap((l) => (l.stepId && l.projectNumber === projectNumber ? [{ stepId: l.stepId, recipientId: l.recipientId, labourRateId: l.labourRateId ?? NO_TRADE, status: 'SUBMITTED', minutes: l.minutes, cost: l.cost }] : [])),
  ];
}

/** The project's orders, valued as the figures above define. */
async function materialOf(projectNumber: string) {
  const orders = await prisma.purchaseOrder.findMany({
    where: { projectNumber, status: { not: 'CANCELLED' } },
    select: {
      id: true, number: true, status: true, currency: true, exchangeRate: true,
      supplier: { select: { name: true } },
      lines: { select: { orderedQty: true, receivedQty: true, unitPrice: true, discountPercent: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  let received = D(0);
  let committed = D(0);
  let notPlacedValue = D(0);
  let unpricedLines = 0;
  let unconverted = 0;
  const notPlaced: Array<{ id: string; number: string; status: string; supplier: string; value: string | null }> = [];
  for (const o of orders) {
    const rate = o.currency === 'ZAR' ? D(1) : o.exchangeRate ? D(o.exchangeRate) : null;
    const valueOf = (qty: Prisma.Decimal, l: (typeof o.lines)[number]) => {
      const m = lineMoney({ unitPrice: l.unitPrice, orderedQty: qty, discountPercent: l.discountPercent }, 0);
      return m ? D(m.subtotal) : null;
    };
    const placed = o.status === 'APPROVED' || o.status === 'PARTIALLY_RECEIVED';
    const draft = o.status === 'DRAFT' || o.status === 'PENDING_APPROVAL';
    let orderValue = D(0);
    for (const l of o.lines) {
      if (l.unitPrice === null) { unpricedLines++; continue; }
      if (draft) { orderValue = orderValue.plus(valueOf(D(l.orderedQty), l) ?? 0); continue; }
      if (!rate) { unconverted++; continue; }
      received = received.plus((valueOf(D(l.receivedQty), l) ?? D(0)).times(rate));
      if (placed) {
        const owed = D(l.orderedQty).minus(l.receivedQty);
        if (owed.gt(0)) committed = committed.plus((valueOf(owed, l) ?? D(0)).times(rate));
      }
    }
    if (draft) {
      const rand = rate ? orderValue.times(rate) : null;
      if (rand) notPlacedValue = notPlacedValue.plus(rand);
      notPlaced.push({ id: o.id, number: o.number, status: o.status, supplier: o.supplier.name, value: rand ? money(rand) : null });
    }
  }
  return { received, committed, notPlaced, notPlacedValue, unpricedLines, unconverted, orders: orders.length };
}

/** Quantities of material for the project from the ledger: received into its stock, issued, returned, held now. */
async function materialsAccountability(projectNumber: string) {
  const [byType, held, byRecipient] = await Promise.all([
    prisma.$queryRaw<Array<{ material_id: string; type: string; held: boolean; quantity: Prisma.Decimal }>>`
      SELECT "material_id", "type"::text AS "type", ("held_for_project" = ${projectNumber}) AS "held", SUM("quantity") AS "quantity"
      FROM "inventory_transactions"
      WHERE "project_number" = ${projectNumber} OR "held_for_project" = ${projectNumber}
      GROUP BY 1, 2, 3`,
    prisma.inventoryBalance.groupBy({ by: ['materialId'], where: { heldForProject: projectNumber }, _sum: { quantity: true } }),
    prisma.$queryRaw<Array<{ recipient_id: string | null; issued: Prisma.Decimal; returned: Prisma.Decimal }>>`
      SELECT "recipient_id",
             -SUM(CASE WHEN "type" = 'ISSUE' THEN "quantity" ELSE 0 END) AS "issued",
             SUM(CASE WHEN "type" = 'RETURN' THEN "quantity" ELSE 0 END) AS "returned"
      FROM "inventory_transactions"
      WHERE "project_number" = ${projectNumber} AND "type" IN ('ISSUE', 'RETURN')
      GROUP BY "recipient_id"`,
  ]);
  const ids = [...new Set([...byType.map((r) => r.material_id), ...held.map((h) => h.materialId)])];
  const materials = await prisma.material.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true, name: true, unitOfMeasure: true } });
  const people = await prisma.recipient.findMany({ where: { id: { in: byRecipient.map((r) => r.recipient_id).filter((r): r is string => r !== null) } }, select: { id: true, name: true } });
  const rows = new Map<string, { received: Prisma.Decimal; issued: Prisma.Decimal; returned: Prisma.Decimal; adjusted: Prisma.Decimal; held: Prisma.Decimal }>();
  const row = (id: string) => {
    let r = rows.get(id);
    if (!r) { r = { received: D(0), issued: D(0), returned: D(0), adjusted: D(0), held: D(0) }; rows.set(id, r); }
    return r;
  };
  for (const t of byType) {
    const r = row(t.material_id);
    const q = D(t.quantity);
    if (t.type === 'ISSUE') r.issued = r.issued.minus(q);
    else if (t.type === 'RETURN') r.returned = r.returned.plus(q);
    else if (t.held && (t.type === 'RECEIPT' || t.type === 'RETURN_TO_SUPPLIER')) r.received = r.received.plus(q);
    else if (t.held && t.type === 'ADJUSTMENT') r.adjusted = r.adjusted.plus(q);
  }
  for (const h of held) row(h.materialId).held = D(h._sum.quantity);
  const q4 = (d: Prisma.Decimal) => d.toDecimalPlaces(4).toString();
  return {
    items: [...rows.entries()].map(([id, r]) => {
      const m = materials.find((x) => x.id === id);
      return {
        materialId: id, sku: m?.sku ?? '', name: m?.name ?? '', unit: m?.unitOfMeasure ?? '',
        received: q4(r.received), issued: q4(r.issued), returned: q4(r.returned), used: q4(r.issued.minus(r.returned)),
        adjusted: q4(r.adjusted), heldNow: q4(r.held),
      };
    }).sort((a, b) => a.name.localeCompare(b.name)),
    byRecipient: byRecipient.map((r) => ({
      recipientId: r.recipient_id,
      name: r.recipient_id ? people.find((p) => p.id === r.recipient_id)?.name ?? '' : 'Not recorded',
      issued: q4(D(r.issued)), returned: q4(D(r.returned)), used: q4(D(r.issued).minus(D(r.returned))),
    })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/** One signal on a project: something to look at, worked out from the records. */
export interface Signal {
  kind: 'BEHIND' | 'AT_RISK' | 'OVER_ALLOWANCE' | 'ALLOWANCE_USED' | 'NO_BUDGET' | 'MATERIAL_OVER' | 'COST_OVER' | 'NOT_PLACED' | 'TIME_WAITING' | 'QUALITY';
  severity: 'danger' | 'warning' | 'info';
  text: string;
}

export const ControlService = {
  /** Everything Project Control knows about one project, cut to what the viewer may see. */
  async project(projectNumber: string, viewer: ControlViewer) {
    const project = await prisma.project.findUnique({ where: { projectNumber }, select: { projectNumber: true, name: true, client: true, status: true, active: true, managerId: true, manager: { select: { id: true, name: true } } } });
    if (!project) throw Errors.notFound('Project');
    const [{ schedules, totals }, budget, time, rates] = await Promise.all([
      // Everyone's hours count here; the names are cut from the answer below.
      ProjectScheduleService.listForProject(projectNumber, EVERYONE),
      ProjectBudgetService.current(projectNumber),
      timeOnProject(projectNumber),
      prisma.labourRate.findMany({ select: { id: true, role: true, hourlyRate: true } }),
    ]);
    const rateOf = new Map(rates.map((r) => [r.id, r]));
    const steps = schedules.flatMap((s) => s.steps.map((st) => ({ schedule: s, step: st })));
    const stepIds = steps.map((x) => x.step.id);
    const [crews, said] = await Promise.all([
      prisma.projectStepCrew.findMany({ where: { stepId: { in: stepIds } }, select: { stepId: true, recipientId: true, plannedHours: true, leftMinutes: true } }),
      sentLeft(stepIds),
    ]);
    const crewOf = new Map(crews.map((c) => [workKey(c.stepId, c.recipientId), c]));
    const people = await prisma.recipient.findMany({
      where: { id: { in: [...new Set([...time.map((t) => t.recipientId), ...steps.flatMap((x) => x.step.crew.map((c) => c.recipientId))])] } },
      select: { id: true, name: true, labourRateId: true },
    });
    const personOf = new Map(people.map((p) => [p.id, p]));

    // Per step and person.
    const stepRows = steps.map(({ schedule, step }) => {
      const open = schedule.status !== 'CANCELLED' && !step.done;
      const onStep = time.filter((t) => t.stepId === step.id);
      const ids = [...new Set([...step.crew.map((c) => c.recipientId), ...onStep.map((t) => t.recipientId)])];
      const crew = ids.map((id) => {
        const planned = D(step.crew.find((c) => c.recipientId === id)?.plannedHours ?? 0);
        const mine = onStep.filter((t) => t.recipientId === id);
        const booked = hrs(mine.filter((t) => t.status === 'APPROVED').reduce((s, t) => s + t.minutes, 0));
        const pending = hrs(mine.filter((t) => t.status !== 'APPROVED').reduce((s, t) => s + t.minutes, 0));
        const key = workKey(step.id, id);
        const c = crewOf.get(key);
        const left = open && c ? hrs(said.get(key) ?? leftOf(c, mine.reduce((s, t) => s + t.minutes, 0))) : D(0);
        const forecast = booked.plus(pending).plus(left);
        return {
          recipientId: id, name: personOf.get(id)?.name ?? '', onCrew: step.crew.some((c) => c.recipientId === id),
          tradeId: personOf.get(id)?.labourRateId ?? null,
          planned, booked, pending, forecast, left,
          bookedCost: mine.filter((t) => t.status === 'APPROVED').reduce((s, t) => s.plus(t.cost), D(0)),
          pendingCost: mine.filter((t) => t.status !== 'APPROVED').reduce((s, t) => s.plus(t.cost), D(0)),
        };
      });
      return { schedule, step, crew };
    });

    // By trade. Planned and left at each person's trade now; booked at the trade it was priced at.
    const trades = new Map<string, { allowed: Prisma.Decimal; planned: Prisma.Decimal; booked: Prisma.Decimal; pending: Prisma.Decimal; forecast: Prisma.Decimal }>();
    const trade = (id: string) => {
      let t = trades.get(id);
      if (!t) { t = { allowed: D(0), planned: D(0), booked: D(0), pending: D(0), forecast: D(0) }; trades.set(id, t); }
      return t;
    };
    for (const l of budget?.labour ?? []) trade(l.labourRateId).allowed = D(l.hours);
    for (const r of time) {
      const t = trade(r.labourRateId);
      if (r.status === 'APPROVED') t.booked = t.booked.plus(hrs(r.minutes)); else t.pending = t.pending.plus(hrs(r.minutes));
    }
    let leftCost = D(0);
    for (const s of stepRows) {
      for (const c of s.crew) {
        // Someone who has left, with nothing planned or left, adds no row of their own.
        if (!c.tradeId && c.planned.isZero() && c.left.isZero()) continue;
        const t = trade(c.tradeId ?? NO_TRADE);
        t.planned = t.planned.plus(c.planned);
        t.forecast = t.forecast.plus(c.left);
        leftCost = leftCost.plus(c.left.times(rateOf.get(c.tradeId ?? NO_TRADE)?.hourlyRate ?? 0));
      }
    }
    for (const t of trades.values()) t.forecast = t.forecast.plus(t.booked).plus(t.pending);
    const byTrade = [...trades.entries()].map(([id, t]) => ({
      labourRateId: id,
      role: id === NO_TRADE ? 'No trade' : budget?.labour.find((l) => l.labourRateId === id)?.role ?? rateOf.get(id)?.role ?? '',
      allowed: h2(t.allowed), planned: h2(t.planned), booked: h2(t.booked), pending: h2(t.pending), forecast: h2(t.forecast),
      remaining: h2(t.allowed.minus(t.booked)),
      overAllowance: budget && id !== NO_TRADE ? t.forecast.gt(t.allowed) : false,
      allowanceUsed: budget && id !== NO_TRADE ? t.allowed.gt(0) ? t.booked.gte(t.allowed) : t.booked.gt(0) : false,
    })).sort((a, b) => a.role.localeCompare(b.role));
    const sum = (pick: (t: { allowed: Prisma.Decimal; planned: Prisma.Decimal; booked: Prisma.Decimal; pending: Prisma.Decimal; forecast: Prisma.Decimal }) => Prisma.Decimal) =>
      [...trades.values()].reduce((s, t) => s.plus(pick(t)), D(0));
    const hours = {
      allowed: h2(sum((t) => t.allowed)), planned: h2(sum((t) => t.planned)), booked: h2(sum((t) => t.booked)),
      pending: h2(sum((t) => t.pending)), forecast: h2(sum((t) => t.forecast)), byTrade,
    };

    // Money, for those who may see it.
    let spend = null;
    let margin = null;
    const material = await materialOf(projectNumber);
    if (viewer.seesMoney) {
      const bookedCost = time.filter((t) => t.status === 'APPROVED').reduce((s, t) => s.plus(t.cost), D(0));
      const pendingCost = time.filter((t) => t.status !== 'APPROVED').reduce((s, t) => s.plus(t.cost), D(0));
      const labourForecast = bookedCost.plus(pendingCost).plus(leftCost);
      const other = budget ? D(budget.otherCost).plus(budget.deliveryCost) : D(0);
      const forecastCost = labourForecast.plus(material.received).plus(material.committed).plus(other);
      const budgetCost = budget ? D(budget.labourCost).plus(budget.materialCost).plus(budget.otherCost).plus(budget.deliveryCost) : null;
      spend = {
        budget: budget ? budgetView(budget, false) : null,
        labour: { booked: money(bookedCost), pending: money(pendingCost), forecast: money(labourForecast) },
        material: {
          received: money(material.received), committed: money(material.committed),
          spent: money(material.received.plus(material.committed)),
          notPlaced: material.notPlaced, notPlacedValue: money(material.notPlacedValue),
          unpricedLines: material.unpricedLines, unconvertedLines: material.unconverted,
        },
        other: { atBudget: money(other), tracked: false },
        forecastCost: money(forecastCost),
        variance: budgetCost ? money(forecastCost.minus(budgetCost)) : null,
      };
      if (viewer.seesSales && budget) {
        const revenue = D(budget.revenueExVat);
        const pct = (m: Prisma.Decimal) => (revenue.gt(0) ? m.dividedBy(revenue).times(100).toDecimalPlaces(1).toFixed(1) : null);
        margin = {
          revenueExVat: money(revenue),
          quoted: money(revenue.minus(budgetCost!)), quotedPercent: pct(revenue.minus(budgetCost!)),
          forecast: money(revenue.minus(forecastCost)), forecastPercent: pct(revenue.minus(forecastCost)),
        };
      }
    }

    // Quality, for those who see quality plans (ADR-049, ADR-051): the plan in force with its clearances (ADR-061).
    let quality = null;
    if (viewer.seesQuality) {
      const [blocker, ncrs, plan] = await Promise.all([
        QualityPlanService.completionBlocker(projectNumber, prisma as unknown as Prisma.TransactionClient),
        QualityRecordService.openNcrs(projectNumber, prisma as unknown as Prisma.TransactionClient),
        prisma.qualityPlan.findFirst({ where: { projectNumber, status: 'APPROVED' }, select: { id: true, revision: true, steps: { select: { workshopCheck: true, qualityCheck: true, clientCheck: true, signOffs: { select: { party: true } } } } } }),
      ]);
      const packs = await prisma.dataPack.findFirst({ where: { projectNumber }, orderBy: { version: 'desc' }, select: { version: true, status: true } });
      quality = {
        planInForce: plan ? { id: plan.id, revision: plan.revision, ...progressOf(plan.steps) } : null,
        openNcrs: ncrs,
        completionBlocker: blocker,
        latestDataPack: packs,
      };
    }

    const materials = await materialsAccountability(projectNumber);
    const onProject = { step: { schedule: { projectNumber } } };
    const waiting = (await Promise.all([
      prisma.timesheet.count({ where: { status: { in: ['DRAFT', 'SUBMITTED'] }, entries: { some: onProject } } }),
      prisma.jobCard.count({ where: { status: 'SUBMITTED', lines: { some: { ...onProject, workedMinutes: { gt: 0 } } } } }),
    ])).reduce((a, b) => a + b);

    const signals: Signal[] = [];
    for (const s of schedules) {
      if (s.atRisk) signals.push({ kind: 'AT_RISK', severity: 'danger', text: `${s.name} is marked at risk: ${s.atRisk.reason}` });
      if ((s.status === 'ACTIVE') && s.totals.lateStep) signals.push({ kind: 'BEHIND', severity: 'warning', text: `${s.name}: ${s.totals.lateStep.name} is behind plan${s.totals.daysLate ? ` (${s.totals.daysLate} working day${s.totals.daysLate === 1 ? '' : 's'})` : ''}.` });
    }
    if (!budget) signals.push({ kind: 'NO_BUDGET', severity: 'info', text: 'No budget yet: it is set when Sales accepts the quotation the client ordered.' });
    for (const t of byTrade) {
      if (t.overAllowance) signals.push({ kind: 'OVER_ALLOWANCE', severity: 'warning', text: `${t.role || 'A trade'} is forecast at ${t.forecast} h against ${t.allowed} h allowed.` });
      else if (t.allowanceUsed) signals.push({ kind: 'ALLOWANCE_USED', severity: 'warning', text: `${t.role || 'A trade'} has used its ${t.allowed} h allowance.` });
    }
    if (spend && budget) {
      const spent = material.received.plus(material.committed);
      if (spent.gt(budget.materialCost)) signals.push({ kind: 'MATERIAL_OVER', severity: 'warning', text: `Material is over budget: R ${money(spent)} against R ${budget.materialCost.toFixed(2)}.` });
      if (spend.variance && D(spend.variance).gt(0)) signals.push({ kind: 'COST_OVER', severity: 'danger', text: `Forecast cost is R ${spend.variance} over budget.` });
    }
    if (material.notPlaced.length) signals.push({ kind: 'NOT_PLACED', severity: 'info', text: `${material.notPlaced.length} order${material.notPlaced.length === 1 ? ' is' : 's are'} not placed yet, so not counted.` });
    if (waiting) signals.push({ kind: 'TIME_WAITING', severity: 'info', text: `${waiting} timesheet${waiting === 1 ? '' : 's'} (a person's day each) with time on this project ${waiting === 1 ? 'is' : 'are'} not approved yet.` });
    if (quality?.completionBlocker) signals.push({ kind: 'QUALITY', severity: 'info', text: quality.completionBlocker });
    if (quality && quality.openNcrs > 0) signals.push({ kind: 'QUALITY', severity: 'warning', text: `${quality.openNcrs} NCR${quality.openNcrs === 1 ? '' : 's'} open.` });

    return {
      project: { ...project, closed: !project.active || CLOSED_PROJECT.includes(project.status) },
      asOf: new Date().toISOString(),
      schedule: totals,
      schedules: schedules.map((s) => ({ id: s.id, name: s.name, status: s.status, dueDate: s.dueDate, atRisk: s.atRisk, totals: s.totals })),
      budget: budget ? {
        salesRfq: budget.salesRfq, clientOrderRef: budget.clientOrderRef, acceptedAt: budget.acceptedAt.toISOString(), acceptedBy: budget.acceptedBy,
        labour: budget.labour.map((l) => ({ labourRateId: l.labourRateId, role: l.role, hours: l.hours.toFixed(2) })),
      } : null,
      hours,
      steps: stepRows.map((s) => ({
        stepId: s.step.id, scheduleId: s.schedule.id, scheduleName: s.schedule.name, name: s.step.name, done: s.step.done,
        planned: h2(s.crew.reduce((x, c) => x.plus(c.planned), D(0))),
        booked: h2(s.crew.reduce((x, c) => x.plus(c.booked), D(0))),
        pending: h2(s.crew.reduce((x, c) => x.plus(c.pending), D(0))),
        forecast: h2(s.crew.reduce((x, c) => x.plus(c.forecast), D(0))),
        crewCount: s.crew.length,
        crew: s.crew.filter((c) => inScope(viewer.crews, c.recipientId)).map((c) => ({
          recipientId: c.recipientId, name: c.name, onCrew: c.onCrew, trade: c.tradeId ? rateOf.get(c.tradeId)?.role ?? null : null,
          planned: h2(c.planned), booked: h2(c.booked), pending: h2(c.pending), forecast: h2(c.forecast), left: h2(c.left),
        })),
      })),
      spend,
      margin,
      materials,
      quality,
      signals,
      gaps: [
        'Other costs (crane hire, accommodation, travel) are shown at budget: supplier invoices are not recorded.',
        "Labour is priced at the quotation's rates, with overtime at the Settings multipliers, not at wages.",
        'Spend is direct material bought on the project\'s orders; workshop consumables from Stores are overhead (D9).',
      ],
    };
  },

  /**
   * Every open job at a glance (the management overview): progress, lateness,
   * hours against allowance, and for those who may see it, budget against
   * forecast. Built from the same definitions, OVERVIEW_PARALLEL projects at
   * a time, so the board waits for the slowest of a few, not the sum of all.
   */
  async overview(viewer: Omit<ControlViewer, 'seesQuality' | 'crews'>) {
    const board = await ProjectScheduleService.board();
    const projectNumbers = [...new Set(board.map((b) => b.projectNumber))];
    const one = async (projectNumber: string) => {
      const isManager = board.find((b) => b.projectNumber === projectNumber)?.manager?.id === viewer.id;
      const c = await ControlService.project(projectNumber, { ...viewer, seesMoney: viewer.seesMoney || isManager, seesQuality: false, crews: { all: false, recipientId: null } });
      return {
        projectNumber, name: c.project.name, manager: c.project.manager, progress: c.schedule.progress, daysLate: c.schedule.daysLate,
        forecastEnd: c.schedule.forecastEnd, daysPastDue: c.schedule.daysPastDue,
        atRisk: c.schedules.some((s) => s.atRisk), hours: { allowed: c.hours.allowed, planned: c.hours.planned, booked: c.hours.booked, forecast: c.hours.forecast },
        budgetCost: c.spend?.budget?.cost ?? null, forecastCost: c.spend?.forecastCost ?? null, variance: c.spend?.variance ?? null,
        signals: c.signals.filter((s) => s.severity !== 'info'),
      };
    };
    const rows: Array<Awaited<ReturnType<typeof one>>> = [];
    for (let i = 0; i < projectNumbers.length; i += OVERVIEW_PARALLEL) {
      rows.push(...await Promise.all(projectNumbers.slice(i, i + OVERVIEW_PARALLEL).map(one)));
    }
    return rows;
  },
};

// ── Capacity (ADR-060, P4) ───────────────────────────────────────────────────
//
//   capacity, per person per month  working days (Monday to Friday, less closed
//                                    days) × projects.hoursPerDay
//   load, per person per month       time recorded in the month (sent back left
//                                    out) or on job cards sent and waiting +
//                                    the hours left on each step, as above, spread
//                                    evenly over the step's working days from
//                                    today (or its start, if later) to its end
//   by trade                         the people of the trade added up; a job not
//                                    yet won adds its Sales RFQ hours by role,
//                                    spread evenly over the dates proposed

/** Projects the overview works out side by side: a few, so the connection pool isn't drained. */
const OVERVIEW_PARALLEL = 4;

/** The longest span a job not yet won may be proposed over: every day of it is counted. */
const MAX_PROPOSAL_DAYS = 3 * 366;

/** Working days of a month, as YYYY-MM-DD. */
function workingDaysOf(first: string, last: string, closed: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (let d = parseDay(first)!.getTime(); d <= parseDay(last)!.getTime(); d += 86_400_000) {
    if (isWorkingDay(new Date(d), closed)) out.push(dayKey(new Date(d)));
  }
  return out;
}

export interface CapacityQuery {
  month: string;
  /** A job not yet won: its Sales RFQ, and the dates proposed. */
  salesRfqId?: string;
  start?: string;
  end?: string;
}

export const CapacityService = {
  async month(q: CapacityQuery) {
    const { first, last, start: monthStart, end: monthEnd } = saMonthRange(q.month);
    const [closed, perDay] = await Promise.all([closedDays(), hoursPerDay()]);
    const days = workingDaysOf(first, last, closed);
    const capacity = D(days.length).times(perDay);
    const today = saToday();

    const people = await prisma.recipient.findMany({
      where: { active: true, type: { in: ['WORKER', 'CONTRACTOR'] }, labourRateId: { not: null } },
      select: { id: true, name: true, labourRate: { select: { id: true, role: true } } },
      orderBy: { name: 'asc' },
    });
    const load = new Map<string, Map<string, { recorded: Prisma.Decimal; planned: Prisma.Decimal }>>();
    const add = (personId: string, projectNumber: string, kind: 'recorded' | 'planned', h: Prisma.Decimal) => {
      let m = load.get(personId);
      if (!m) { m = new Map(); load.set(personId, m); }
      const p = m.get(projectNumber) ?? { recorded: D(0), planned: D(0) };
      p[kind] = p[kind].plus(h);
      m.set(projectNumber, p);
    };

    // Recorded in the month, on projects and on workshop activities.
    const recorded = await prisma.$queryRaw<Array<{ recipient_id: string; project_number: string | null; minutes: bigint }>>`
      SELECT t."recipient_id", s."project_number", SUM(e."minutes")::bigint AS "minutes"
      FROM "time_entries" e
      JOIN "timesheets" t ON t."id" = e."timesheet_id"
      LEFT JOIN "project_steps" st ON st."id" = e."step_id"
      LEFT JOIN "project_schedules" s ON s."id" = st."schedule_id"
      WHERE t."status" <> 'RETURNED' AND e."starts_at" >= ${monthStart} AND e."starts_at" < ${monthEnd}
      GROUP BY t."recipient_id", s."project_number"`;
    for (const r of recorded) add(r.recipient_id, r.project_number ?? '', 'recorded', hrs(Number(r.minutes)));

    const sent = await sentTime({});
    for (const l of sent) if (l.workDate >= first && l.workDate <= last) add(l.recipientId, l.projectNumber ?? '', 'recorded', hrs(l.minutes));

    // What is left on steps not done, of schedules being planned or under way.
    const crew = await prisma.projectStepCrew.findMany({
      where: { step: { progress: { lt: 100 }, schedule: { status: { in: ['PLANNING', 'ACTIVE'] } } } },
      select: {
        recipientId: true, plannedHours: true, leftMinutes: true,
        step: { select: { id: true, baselineStart: true, baselineEnd: true, forecastStart: true, forecastEnd: true, schedule: { select: { projectNumber: true } } } },
      },
    });
    const everRecorded = await prisma.$queryRaw<Array<{ step_id: string; recipient_id: string; minutes: bigint }>>`
      SELECT e."step_id", t."recipient_id", SUM(e."minutes")::bigint AS "minutes"
      FROM "time_entries" e JOIN "timesheets" t ON t."id" = e."timesheet_id"
      WHERE t."status" <> 'RETURNED' AND e."step_id" IS NOT NULL
      GROUP BY e."step_id", t."recipient_id"`;
    const done = new Map(everRecorded.map((r) => [workKey(r.step_id, r.recipient_id), Number(r.minutes)]));
    const said = await sentLeft([...new Set(crew.map((c) => c.step.id))]);
    for (const l of sent) if (l.stepId) done.set(workKey(l.stepId, l.recipientId), (done.get(workKey(l.stepId, l.recipientId)) ?? 0) + l.minutes);
    for (const c of crew) {
      const key = workKey(c.step.id, c.recipientId);
      const left = hrs(said.get(key) ?? leftOf(c, done.get(key) ?? 0));
      if (left.lte(0)) continue;
      const startDay = dayKey(c.step.forecastStart ?? c.step.baselineStart ?? parseDay(today)!);
      const endDay = dayKey(c.step.forecastEnd ?? c.step.baselineEnd ?? parseDay(today)!);
      const from = startDay > today ? startDay : today;
      const to = endDay >= from ? endDay : from;
      const span = workingDaysOf(from, to, closed);
      const spread = span.length ? span : [from];
      const inMonth = spread.filter((d) => d >= first && d <= last).length;
      if (inMonth) add(c.recipientId, c.step.schedule.projectNumber, 'planned', left.times(inMonth).dividedBy(spread.length));
    }

    const personRows = people.map((p) => {
      const m = load.get(p.id) ?? new Map();
      const byProject = [...m.entries()].map(([projectNumber, v]) => ({ projectNumber: projectNumber || null, recorded: h2(v.recorded), planned: h2(v.planned), hours: h2(v.recorded.plus(v.planned)) }))
        .sort((a, b) => (a.projectNumber ?? '~').localeCompare(b.projectNumber ?? '~'));
      const total = [...m.values()].reduce((s, v) => s.plus(v.recorded).plus(v.planned), D(0));
      return {
        recipientId: p.id, name: p.name, trade: p.labourRate,
        capacity: h2(capacity), load: h2(total), free: h2(capacity.minus(total)),
        utilisation: capacity.gt(0) ? total.dividedBy(capacity).times(100).toDecimalPlaces(0).toNumber() : null,
        byProject,
      };
    });

    // A job not yet won.
    let proposal = null;
    const proposed = new Map<string, Prisma.Decimal>();
    if (q.salesRfqId) {
      if (!q.start || !q.end || !parseDay(q.start) || !parseDay(q.end) || q.end < q.start) {
        throw Errors.validation('Give the proposed start and end, as YYYY-MM-DD, the end not before the start.');
      }
      if ((parseDay(q.end)!.getTime() - parseDay(q.start)!.getTime()) / 86_400_000 > MAX_PROPOSAL_DAYS) {
        throw Errors.validation('Propose a job over at most three years.');
      }
      const rfq = await SalesRfqService.getById(q.salesRfqId);
      if (rfq.status === 'CANCELLED') throw Errors.invalidState(`${rfq.number} is cancelled.`);
      const roles = labourByRole(rfq.equipmentLines.map((l) => ({ quantity: l.quantity, labour: l.labour.map((x) => ({ ...x, total: x.total })) })));
      const span = workingDaysOf(q.start, q.end, closed);
      const inMonth = span.filter((d) => d >= first && d <= last).length;
      for (const r of roles) {
        if (span.length && inMonth) proposed.set(r.labourRateId, r.hours.times(inMonth).dividedBy(span.length));
      }
      proposal = {
        salesRfq: { id: rfq.id, number: rfq.number, status: rfq.status, projectNumber: rfq.projectNumber, equipment: rfq.equipment },
        start: q.start, end: q.end, workingDays: span.length,
        hours: roles.map((r) => ({ labourRateId: r.labourRateId, role: r.role, hours: h2(r.hours), inMonth: h2(proposed.get(r.labourRateId) ?? D(0)) })),
      };
    }

    const tradeIds = [...new Set([...people.map((p) => p.labourRate!.id), ...proposed.keys()])];
    const rateNames = await prisma.labourRate.findMany({ where: { id: { in: tradeIds } }, select: { id: true, role: true } });
    const trades = tradeIds.map((id) => {
      const mine = personRows.filter((p) => p.trade?.id === id);
      const cap = capacity.times(mine.length);
      const used = mine.reduce((s, p) => s.plus(p.load), D(0));
      const extra = proposed.get(id) ?? D(0);
      return {
        labourRateId: id, role: rateNames.find((r) => r.id === id)?.role ?? '', people: mine.length,
        capacity: h2(cap), load: h2(used), proposed: h2(extra), free: h2(cap.minus(used).minus(extra)),
        fits: cap.minus(used).minus(extra).gte(0),
      };
    }).sort((a, b) => a.role.localeCompare(b.role));

    return {
      month: q.month, workingDays: days.length, hoursPerDay: perDay, capacityPerPerson: h2(capacity),
      people: personRows, trades, proposal,
      fits: proposal ? trades.every((t) => t.fits || D(t.proposed).isZero()) : null,
    };
  },
};

// ── Overtime (ADR-060) ───────────────────────────────────────────────────────

export const OvertimeService = {
  /**
   * Approved time in a month, by the day the shift began: by person and by
   * project, each category in hours, overtime in all, and for those who may
   * see it, the cost. Days not yet approved, and job cards sent and waiting, are
   * counted, not added.
   */
  async month(month: string, viewer: { seesMoney: boolean }) {
    const { first, last } = saMonthRange(month);
    const rows = await prisma.$queryRaw<Array<{
      recipient_id: string; project_number: string | null; ordinary: bigint; weekday: bigint; saturday: bigint; sunday: bigint; holiday: bigint; cost: Prisma.Decimal;
    }>>`
      SELECT t."recipient_id", s."project_number",
             SUM(e."ordinary_minutes")::bigint AS "ordinary", SUM(e."weekday_overtime_minutes")::bigint AS "weekday",
             SUM(e."saturday_minutes")::bigint AS "saturday", SUM(e."sunday_minutes")::bigint AS "sunday",
             SUM(e."holiday_minutes")::bigint AS "holiday", SUM(e."cost") AS "cost"
      FROM "time_entries" e
      JOIN "timesheets" t ON t."id" = e."timesheet_id"
      LEFT JOIN "project_steps" st ON st."id" = e."step_id"
      LEFT JOIN "project_schedules" s ON s."id" = st."schedule_id"
      WHERE t."status" = 'APPROVED' AND t."work_date" >= ${parseDay(first)!} AND t."work_date" <= ${parseDay(last)!}
      GROUP BY t."recipient_id", s."project_number"`;
    const splitOfRow = (r: (typeof rows)[number]): TimeSplit => ({
      ordinary: Number(r.ordinary), weekdayOvertime: Number(r.weekday), saturday: Number(r.saturday), sunday: Number(r.sunday), holiday: Number(r.holiday),
    });
    const people = await prisma.recipient.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.recipient_id))] } }, select: { id: true, name: true, labourRate: { select: { role: true } } } });
    const asHours = (s: TimeSplit) => ({
      ordinary: h2(hrs(s.ordinary)), weekdayOvertime: h2(hrs(s.weekdayOvertime)), saturday: h2(hrs(s.saturday)),
      sunday: h2(hrs(s.sunday)), holiday: h2(hrs(s.holiday)), overtime: h2(hrs(overtimeMinutesOf(s))),
    });
    const group = (key: (r: (typeof rows)[number]) => string) => {
      const m = new Map<string, { split: TimeSplit; cost: Prisma.Decimal }>();
      for (const r of rows) {
        const k = key(r);
        const g = m.get(k) ?? { split: { ...EMPTY_SPLIT }, cost: D(0) };
        g.split = addSplits(g.split, splitOfRow(r));
        g.cost = g.cost.plus(r.cost);
        m.set(k, g);
      }
      return m;
    };
    const byPerson = [...group((r) => r.recipient_id).entries()].map(([id, g]) => {
      const p = people.find((x) => x.id === id);
      return { recipientId: id, name: p?.name ?? '', trade: p?.labourRate?.role ?? null, hours: asHours(g.split), cost: viewer.seesMoney ? money(g.cost) : null };
    }).sort((a, b) => a.name.localeCompare(b.name));
    const byProject = [...group((r) => r.project_number ?? '').entries()].map(([k, g]) => ({
      projectNumber: k || null, hours: asHours(g.split), cost: viewer.seesMoney ? money(g.cost) : null,
    })).sort((a, b) => (a.projectNumber ?? '~').localeCompare(b.projectNumber ?? '~'));
    const total = rows.reduce((s, r) => addSplits(s, splitOfRow(r)), EMPTY_SPLIT);
    const workDate = { gte: parseDay(first)!, lte: parseDay(last)! };
    const notApproved = (await Promise.all([
      prisma.timesheet.count({ where: { status: { not: 'APPROVED' }, workDate } }),
      // One reopened and sent again has its day among those.
      prisma.jobCard.count({ where: { status: 'SUBMITTED', timesheetId: null, workDate } }),
    ])).reduce((a, b) => a + b);
    return { month, total: asHours(total), byPerson, byProject, daysNotApproved: notApproved };
  },
};
