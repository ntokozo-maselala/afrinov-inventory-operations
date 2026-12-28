// Material master CRUD with audit. A tool kept as one unit can carry its serial
// number; nothing else can, and no two items share one. Each material is in
// the Stores or the Projects section (material-section.ts).
import { Prisma, MaterialCategory } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { enumFilter } from '../../shared/query-filters.js';
import { Errors } from '../../shared/errors.js';
import { categoryWhere, checkMaterialChange, projectForNewMaterial, sectionOf, type MaterialSection } from './material-section.js';
import { checkQuantityForUnit, checkUnitOfMeasure } from '../../shared/units.js';
import { onLoanByMaterial } from '../../shared/inventory/tool-loans.js';
import { checkStatusReason, type MaterialStatusReasonCode } from './material-status.js';

// What a person types: trimmed, never blank, and of a length a screen and a label can hold (F18-3).
export const SKU_MAX = 64;
export const NAME_MAX = 200;

/**
 * Holds every SKU while a new item's is checked and added. Two items whose codes
 * differ only in capitals are one item twice, and the database's unique index is
 * exact, so every writer that adds items takes this first (F18-3).
 */
export async function lockMaterialSkus(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:material-sku'))`;
}

/** The trimmed name, refused when blank or past NAME_MAX. */
function checkName(raw: string): string {
  const name = raw.trim();
  if (!name) throw Errors.validation('Give the item a name', { field: 'name' });
  if (name.length > NAME_MAX) throw Errors.validation(`An item's name is at most ${NAME_MAX} characters`, { field: 'name' });
  return name;
}

export interface CreateMaterialInput {
  sku: string;
  name: string;
  category: 'FASTENERS_SLUGS_INSULATION' | 'TOOLING_PPE_ELECTRICAL' | 'PROJECT_MATERIAL' | 'CONSUMABLES' | 'TOOLS';
  unitOfMeasure: string;
  requiredStock?: number;
  unitCost?: number;
  description?: string;
  serialNumber?: string;
  /** Projects material only: the project it is bought for. */
  projectNumber?: string;
  /** Each issue is later marked used up or broken. Never on a tool. */
  trackUse?: boolean;
  /** Counted in packs, kept in a measured unit (ADR-048). Both or neither. */
  packSize?: number;
  packLabel?: string;
}

/**
 * Who may set an item's unit cost (system audit C1, ADR-039): it decides
 * whether a write-off needs someone else's approval, so not whoever writes
 * stock off. The route says whether the caller holds edit:unit_cost.
 */
export interface CostRights { canSetCost: boolean }

const COST_REFUSED = 'Unit cost is set by Procurement or an Admin: it decides whether a write-off needs someone else\'s approval. Leave it blank, and they fill it in.';

/** Something to deal with before an item can be deactivated (ADR-033). */
export interface DeactivationBlocker {
  kind: 'STOCK' | 'LOAN' | 'APPROVAL' | 'ORDER';
  text: string;
  /** ORDER: which order, to link to it. */
  orderId?: string;
  projectNumber?: string | null;
}

/** An order that may yet bring stock in. */
const OPEN_ORDER_STATUSES = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED'] as const;

/**
 * What stands between an item and being deactivated: stock on hand anywhere,
 * held for a project too; tools out on loan; adjustments waiting for approval;
 * and orders still owing some. Stock issued to someone doesn't count: most of
 * it is used, and what comes back is refused until the item is reactivated.
 */
async function blockersOf(m: { id: string; unitOfMeasure: string }, db: Prisma.TransactionClient | typeof prisma): Promise<DeactivationBlocker[]> {
  const [balances, onLoan, waiting, lines] = await Promise.all([
    db.inventoryBalance.findMany({
      where: { materialId: m.id, quantity: { not: 0 } },
      select: { quantity: true, heldForProject: true, location: { select: { name: true } } },
    }),
    onLoanByMaterial(db, [m.id]),
    db.adjustmentRequest.count({ where: { materialId: m.id, status: { in: ['PENDING', 'CHANGES_REQUESTED'] } } }),
    db.purchaseOrderLine.findMany({
      where: { materialId: m.id, purchaseOrder: { status: { in: [...OPEN_ORDER_STATUSES] } } },
      select: { orderedQty: true, receivedQty: true, purchaseOrder: { select: { id: true, number: true, projectNumber: true } } },
    }),
  ]);
  const blockers: DeactivationBlocker[] = balances.map((b) => ({
    kind: 'STOCK',
    text: `${b.quantity.toString()} ${m.unitOfMeasure} on hand at ${b.location.name}${b.heldForProject ? `, held for project ${b.heldForProject}` : ''}`,
  }));
  const out = onLoan.get(m.id);
  if (out) blockers.push({ kind: 'LOAN', text: `${out.toString()} ${m.unitOfMeasure} out on loan` });
  if (waiting > 0) blockers.push({ kind: 'APPROVAL', text: `${waiting} adjustment${waiting === 1 ? '' : 's'} waiting for approval` });
  for (const l of lines) {
    const owed = l.orderedQty.minus(l.receivedQty);
    if (!owed.gt(0)) continue;
    blockers.push({ kind: 'ORDER', text: `Order ${l.purchaseOrder.number}: ${owed.toString()} ${m.unitOfMeasure} still owed`, orderId: l.purchaseOrder.id, projectNumber: l.purchaseOrder.projectNumber });
  }
  return blockers;
}

export interface SetMaterialStatusInput {
  id: string;
  active: boolean;
  reasonCode: MaterialStatusReasonCode;
  note?: string;
}

export interface UpdateMaterialInput {
  id: string;
  name?: string;
  /** null clears it. */
  description?: string | null;
  unitOfMeasure?: string;
  requiredStock?: number;
  /** null clears it. A change needs edit:unit_cost and a reason (system audit C1, C3). */
  unitCost?: number | null;
  /** Why the unit cost changes. */
  unitCostReason?: string;
  serialNumber?: string | null;
  /** Projects material only: assigns its project. */
  projectNumber?: string;
  trackUse?: boolean;
  /** Both or neither; null clears both (ADR-048). */
  packSize?: number | null;
  packLabel?: string | null;
}

const PACK_REFUSED = 'A pack is so much of a measured unit (a 5 l tin is a pack of 5 l), so it needs the item on m, l, kg or another measured unit.';

/**
 * The pack to keep, or null for none (ADR-048): a size above zero with its
 * label, on a measured unit. Half a tin is then 2.5 l, never part of a
 * counted unit, so the whole-unit rule is untouched.
 */
function checkPack(size: number | null | undefined, label: string | null | undefined, unitKind: 'COUNTED' | 'MEASURED'): { packSize: number; packLabel: string } | null {
  const trimmed = label?.trim() || null;
  if ((size === null || size === undefined) !== (trimmed === null)) {
    throw Errors.validation('Give a pack both its size and what it is called (5 and tin), or neither.', { field: size === null || size === undefined ? 'packSize' : 'packLabel' });
  }
  if (size === null || size === undefined) return null;
  if (!(size > 0)) throw Errors.validation('A pack holds more than nothing: give its size above 0.', { field: 'packSize' });
  if (unitKind !== 'MEASURED') throw Errors.validation(PACK_REFUSED, { field: 'packSize' });
  return { packSize: size, packLabel: trimmed! };
}

// Active too, so an order doesn't suggest a deactivated project from an item's tag (Qodo, PR #130).
const withProject = { project: { select: { projectNumber: true, name: true, status: true, active: true } } } as const;

/** A material as the API returns it: with its section and project. */
function shape<M extends { category: string }>(m: M) {
  return { ...m, section: sectionOf(m.category) };
}

/**
 * Refuses a SKU another item has, in any capitals: "fs-001" beside "FS-001" is
 * the same item twice (F18-3). The case-sensitive unique index still holds the
 * exact code; this also catches the look-alike.
 */
async function checkSkuFree(sku: string, db: Prisma.TransactionClient | typeof prisma) {
  const holder = await db.material.findFirst({ where: { sku: { equals: sku, mode: 'insensitive' } }, select: { sku: true } });
  if (!holder) return;
  throw Errors.conflict(holder.sku === sku
    ? `Material with SKU "${sku}" already exists`
    : `${holder.sku} already exists: codes that differ only in capitals are the same item`);
}

/** Refuses a serial number on anything but a tool, or one another item already has. */
async function checkSerial(serialNumber: string, category: string, exceptId?: string) {
  if (category !== 'TOOLS') throw Errors.validation('Only tools have a serial number');
  const holder = await prisma.material.findFirst({ where: { serialNumber: { equals: serialNumber, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { sku: true } });
  if (holder) throw Errors.conflict(`Serial number "${serialNumber}" is already on ${holder.sku}`);
}

/**
 * Refuses a move to a counted unit while the item holds part of one on hand: it
 * could then never be moved. The item's row is held FOR UPDATE first; every
 * movement checked against the unit holds it FOR SHARE (holdUnits), so a
 * movement that adds a part-unit either commits before this looks, and is
 * seen, or waits and is checked against the counted unit.
 */
async function refusePartUnits(materialId: string, name: string, unit: string, tx: Prisma.TransactionClient) {
  await tx.$executeRaw`SELECT 1 FROM materials WHERE id = ${materialId} FOR UPDATE`;
  const parts = (await tx.inventoryBalance.findMany({
    where: { materialId, quantity: { not: 0 } },
    select: { quantity: true, location: { select: { name: true } } },
  })).filter((b) => !b.quantity.isInteger());
  if (parts.length > 0) {
    throw Errors.validation(
      `${name} holds part of a unit (${parts.slice(0, 3).map((b) => `${b.quantity.toString()} at ${b.location.name}`).join(', ')}), so it can't be counted in whole ${unit} yet. Count it to a whole number on Count stock first.`,
      { field: 'unitOfMeasure' },
    );
  }
}

/** Tools are lent and come back, so there is nothing to mark used up or broken. */
function checkTrackUse(trackUse: boolean | undefined, category: string) {
  if (trackUse && category === 'TOOLS') throw Errors.validation('Tools are lent and checked back in, so they do not track use after issue');
}

export const MaterialService = {
  async list(filter: { category?: string; active?: boolean; q?: string; section?: MaterialSection; projectNumber?: string } = {}) {
    const where: Prisma.MaterialWhereInput = {};
    if (filter.section) where.category = categoryWhere(filter.section);
    const category = enumFilter(filter.category, MaterialCategory, 'category');
    if (category) where.category = category;
    if (filter.projectNumber) where.projectNumber = filter.projectNumber;
    if (filter.active !== undefined) where.active = filter.active;
    if (filter.q) {
      where.OR = [
        { name: { contains: filter.q, mode: 'insensitive' } },
        { sku: { contains: filter.q, mode: 'insensitive' } },
        { serialNumber: { contains: filter.q, mode: 'insensitive' } },
      ];
    }
    const rows = await prisma.material.findMany({ where, include: withProject, orderBy: [{ active: 'desc' }, { name: 'asc' }] });
    return rows.map(shape);
  },

  async getById(id: string) {
    const m = await prisma.material.findUnique({ where: { id }, include: withProject });
    if (!m) throw Errors.notFound('Material');
    return shape(m);
  },

  async create(input: CreateMaterialInput, actorId: string, rights: CostRights) {
    if (input.unitCost !== undefined && !rights.canSetCost) throw Errors.forbidden(COST_REFUSED);
    const sku = input.sku.trim();
    // Blank or past the limits is refused by the route; a direct caller is held to the same (F18-3).
    if (!sku) throw Errors.validation('Give the item a SKU', { field: 'sku' });
    if (sku.length > SKU_MAX) throw Errors.validation(`A SKU is at most ${SKU_MAX} characters`, { field: 'sku' });
    const name = checkName(input.name);
    await checkSkuFree(sku, prisma);
    const serialNumber = input.serialNumber?.trim() || null;
    if (serialNumber) await checkSerial(serialNumber, input.category);
    checkTrackUse(input.trackUse, input.category);
    const projectNumber = await projectForNewMaterial(input, prisma);
    const unit = await checkUnitOfMeasure(input.unitOfMeasure, prisma);
    if (input.requiredStock !== undefined) checkQuantityForUnit(name, unit, input.requiredStock, 'requiredStock');
    const pack = checkPack(input.packSize, input.packLabel, unit.kind);

    const created = await prisma.$transaction(async (tx) => {
      // Hold the codes while this one is checked and added, so two adds can't both pass (F18-3).
      await lockMaterialSkus(tx);
      await checkSkuFree(sku, tx);
      const material = await tx.material.create({
        data: {
          sku,
          name,
          category: input.category,
          unitOfMeasure: unit.code,
          requiredStock: input.requiredStock ?? 0,
          unitCost: input.unitCost ?? null,
          description: input.description ?? null,
          serialNumber,
          projectNumber,
          trackUse: input.trackUse ?? false,
          packSize: pack?.packSize ?? null,
          packLabel: pack?.packLabel ?? null,
        },
        include: withProject,
      });
      // Its first cost is in its history too (system audit C3).
      if (input.unitCost !== undefined) {
        await tx.materialCostChange.create({ data: { materialId: material.id, before: null, after: input.unitCost, reason: 'Set when the item was added', actorId } });
      }
      // The material row and its audit record commit together, so a change can
      // never be recorded without the history entry that explains it.
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'CREATE',
          entityType: 'Material',
          entityId: material.id,
          after: material as unknown as Prisma.InputJsonValue,
        },
      });
      return material;
    });
    return shape(created);
  },

  async update(input: UpdateMaterialInput, actorId: string, rights: CostRights) {
    const before = await prisma.material.findUnique({ where: { id: input.id } });
    if (!before) throw Errors.notFound('Material');

    const projectNumber = await checkMaterialChange(before, input, prisma);
    const data: Prisma.MaterialUncheckedUpdateInput = {};
    if (projectNumber !== undefined) data.projectNumber = projectNumber;
    if (input.name !== undefined) {
      data.name = checkName(input.name);
    }
    if (input.description !== undefined) data.description = input.description;
    // A unit sent unchanged is kept as it is, so an item still on a unit marked
    // for review can be edited without choosing a new one first.
    const newUnit = input.unitOfMeasure !== undefined && input.unitOfMeasure.trim() !== before.unitOfMeasure
      ? await checkUnitOfMeasure(input.unitOfMeasure, prisma)
      : null;
    if (newUnit) data.unitOfMeasure = newUnit.code;
    // Moved to a counted unit, a part-unit Required Stock is made whole first;
    // the stock on hand is checked under the lock, below.
    if (newUnit?.kind === 'COUNTED' && input.requiredStock === undefined) {
      checkQuantityForUnit(input.name ?? before.name, newUnit, before.requiredStock, 'requiredStock');
    }
    if (input.requiredStock !== undefined) {
      const unit = newUnit ?? await prisma.unitOfMeasure.findUniqueOrThrow({ where: { code: before.unitOfMeasure }, select: { code: true, kind: true } });
      checkQuantityForUnit(input.name ?? before.name, unit, input.requiredStock, 'requiredStock');
      data.requiredStock = input.requiredStock;
    }
    // A change of unit cost needs the right to set it and a reason, and is kept
    // (system audit C1, C3). Sent unchanged, it is not a change.
    const nextCost = input.unitCost === undefined ? undefined : input.unitCost === null ? null : new Prisma.Decimal(input.unitCost);
    const costChanges = nextCost !== undefined && !(nextCost === null ? before.unitCost === null : before.unitCost !== null && nextCost.equals(before.unitCost));
    const costReason = input.unitCostReason?.trim() || '';
    if (costChanges) {
      if (!rights.canSetCost) throw Errors.forbidden(COST_REFUSED);
      if (!costReason) throw Errors.validation('Say why the unit cost changes, for example the supplier\'s new price or a corrected invoice.', { fieldErrors: { unitCostReason: ['Say why the unit cost changes.'] } });
      data.unitCost = nextCost;
    }
    if (input.trackUse !== undefined) {
      checkTrackUse(input.trackUse, before.category);
      data.trackUse = input.trackUse;
    }
    if (input.serialNumber !== undefined) {
      const serialNumber = input.serialNumber?.trim() || null;
      if (serialNumber) await checkSerial(serialNumber, before.category, before.id);
      data.serialNumber = serialNumber;
    }
    // The pack it will have, on the unit it will have (ADR-048): sent, or kept as it is.
    const packSent = input.packSize !== undefined || input.packLabel !== undefined;
    if (packSent || (newUnit && before.packSize !== null)) {
      const unitKind = newUnit?.kind ?? (await prisma.unitOfMeasure.findUniqueOrThrow({ where: { code: before.unitOfMeasure }, select: { kind: true } })).kind;
      const pack = packSent
        ? checkPack(input.packSize === undefined ? before.packSize?.toNumber() : input.packSize, input.packLabel === undefined ? before.packLabel : input.packLabel, unitKind)
        : checkPack(before.packSize?.toNumber(), before.packLabel, unitKind);
      if (packSent) {
        data.packSize = pack?.packSize ?? null;
        data.packLabel = pack?.packLabel ?? null;
      }
    }

    const after = await prisma.$transaction(async (tx) => {
      if (newUnit?.kind === 'COUNTED') await refusePartUnits(before.id, input.name ?? before.name, newUnit.code, tx);
      const material = await tx.material.update({ where: { id: input.id }, data, include: withProject });
      // Two edits at once (one moving the item to a counted unit, one giving it a
      // pack) each pass the checks above. The update holds the row, so this sees
      // the other's commit, and the pair never lands (ADR-048).
      if (material.packSize != null) {
        const unit = await tx.unitOfMeasure.findUniqueOrThrow({ where: { code: material.unitOfMeasure }, select: { kind: true } });
        if (unit.kind !== 'MEASURED') throw Errors.validation(PACK_REFUSED, { field: 'packSize' });
      }
      if (costChanges) {
        await tx.materialCostChange.create({ data: { materialId: input.id, before: before.unitCost, after: nextCost ?? null, reason: costReason, actorId } });
      }
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'UPDATE',
          entityType: 'Material',
          entityId: input.id,
          before: before as unknown as Prisma.InputJsonValue,
          after: material as unknown as Prisma.InputJsonValue,
        },
      });
      return material;
    });
    return shape(after);
  },

  /** Every change of the item's unit cost, newest first, with who and why (system audit C3). */
  async costHistory(id: string) {
    if (!(await prisma.material.findUnique({ where: { id }, select: { id: true } }))) throw Errors.notFound('Material');
    const rows = await prisma.materialCostChange.findMany({
      where: { materialId: id },
      include: { actor: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return rows.map((r) => ({
      before: r.before?.toString() ?? null, after: r.after?.toString() ?? null, reason: r.reason, by: r.actor.name, at: r.createdAt.toISOString(),
    }));
  },

  /** What must be dealt with before the item can be deactivated, for the screen to show first. */
  async deactivationCheck(id: string): Promise<{ blockers: DeactivationBlocker[] }> {
    const m = await prisma.material.findUnique({ where: { id }, select: { id: true, unitOfMeasure: true } });
    if (!m) throw Errors.notFound('Material');
    return { blockers: await blockersOf(m, prisma) };
  },

  /**
   * The one way an item changes status (ADR-033). Its row is held FOR UPDATE
   * first; every movement holds it FOR SHARE (checkMaterialActive), so a
   * movement finishes before this looks, or waits and is refused. The status
   * record and the audit entry commit with the change. A change to the status
   * it already has does nothing, so a retry adds no second row. An item is
   * deactivated only when it is clear, and with no override: a write-off over
   * the limit takes someone's approval, so leaving stock on an inactive item
   * must not be a way round it.
   */
  async setStatus(input: SetMaterialStatusInput, actorId: string) {
    const note = input.note?.trim() || null;
    checkStatusReason(input.active, input.reasonCode, note);
    const after = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT 1 FROM materials WHERE id = ${input.id} FOR UPDATE`;
      const before = await tx.material.findUnique({ where: { id: input.id }, include: withProject });
      if (!before) throw Errors.notFound('Material');
      if (before.active === input.active) return before;
      if (!input.active) {
        const blockers = await blockersOf(before, tx);
        if (blockers.length > 0) {
          throw Errors.conflict(`${before.sku} is not clear yet: ${blockers.map((b) => b.text).join('; ')}`, { blockers });
        }
      }
      const material = await tx.material.update({ where: { id: input.id }, data: { active: input.active }, include: withProject });
      await tx.materialStatusChange.create({
        data: { materialId: input.id, active: input.active, reasonCode: input.reasonCode, note, actorId },
      });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: input.active ? 'ACTIVATE' : 'DEACTIVATE',
          entityType: 'Material',
          entityId: input.id,
          before: { sku: before.sku, name: before.name, active: before.active },
          after: { sku: before.sku, name: before.name, active: input.active, reasonCode: input.reasonCode, note },
        },
      });
      return material;
    });
    return shape(after);
  },
};