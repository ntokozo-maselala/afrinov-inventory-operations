// Location management service.
//
// A Location is a physical place where stock is held (warehouse, workshop,
// rack, container, off-site). The service is the single source of truth for
// location lifecycle: create, update, status transitions, and dependency-
// aware deletion. All mutations write an audit entry so operational history
// remains traceable (see AuditLogEntry).
//
// The model keeps the historical `active` boolean (consumed by the inventory
// service's `checkLocationActive` guard) and the new optional master-data
// fields (code, address, contact details, …). Status is derived: ACTIVE when
// `active = true`, otherwise INACTIVE.
//
// A location may stand inside another (`parentId`): rack "D-1" in "Main
// Storeroom". One level only, and never inside a rack; stock stays on the
// location itself. In the stock workbook a rack code and a room share one
// column and nothing records which room a rack is in.
import { Prisma, type LocationType } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { toolsOutOn } from '../../shared/inventory/tool-loans.js';
import { SettingsService } from '../settings/settings.service.js';
import { sectionOf } from './material-section.js';

export interface CreateLocationInput {
  name: string;
  code?: string;
  type: LocationType;
  active?: boolean;
  /** The room or area it stands in. */
  parentId?: string | null;
  address?: string;
  description?: string;
  contactPerson?: string;
  contactPhone?: string;
  contactEmail?: string;
  notes?: string;
}

export interface UpdateLocationInput {
  id: string;
  name?: string;
  code?: string | null;
  type?: LocationType;
  active?: boolean;
  /** The room or area it stands in; null takes it out. */
  parentId?: string | null;
  address?: string | null;
  description?: string | null;
  contactPerson?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  notes?: string | null;
}

const EMPTY = (v: string | null | undefined): boolean => v === null || v === undefined || v.trim() === '';

type Db = Prisma.TransactionClient;

/**
 * Runs a change to the locations in one transaction holding the
 * afrinov:location-tree lock, so its checks (one level, active rooms, never a
 * rack) and its write see the same locations: two edits at once cannot each
 * pass and together leave a rack inside a rack. The lock is released on commit
 * or rollback.
 */
function inTree<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await lockLocationTree(tx);
    return fn(tx);
  });
}

/** Takes the afrinov:location-tree lock in a transaction of its own (the workbook import's). */
export async function lockLocationTree(tx: Db): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:location-tree'))`;
}

/**
 * A name or code is taken if another location has it in any capitals: "rack d-1"
 * beside "Rack D-1" reads as the same place on a slip (F19-1). The database's
 * unique indexes are exact, so rows from before the rule aren't checked; every
 * writer holds the afrinov:location-tree lock, so two saves can't both pass.
 */
async function assertCodeUnique(db: Db, code: string, excludeId?: string): Promise<void> {
  const existing = await db.location.findFirst({ where: { code: { equals: code, mode: 'insensitive' }, ...(excludeId ? { NOT: { id: excludeId } } : {}) } });
  if (existing) throw Errors.conflict(`Location code "${code}" is already in use.`);
}

async function assertNameUnique(db: Db, name: string, excludeId?: string): Promise<void> {
  const existing = await db.location.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { NOT: { id: excludeId } } : {}) } });
  if (existing) throw Errors.conflict(`Location name "${name}" already exists.`);
}

/** What a location list or read shows of the room it stands in. */
const PARENT = { select: { id: true, name: true, code: true, type: true } } as const;

/**
 * Whether `parentId` can hold this location: it exists, is active, is not a
 * rack and is not itself inside another; and the location (absent when new)
 * is not itself and has nothing inside it. One level, so no loops.
 */
export async function assertParent(db: Db, parentId: string, child?: { id: string }): Promise<void> {
  if (child && parentId === child.id) throw Errors.validation('A location cannot be inside itself.');
  const parent = await db.location.findUnique({ where: { id: parentId } });
  if (!parent) throw Errors.validation('The location it is inside does not exist.');
  if (!parent.active) throw Errors.validation(`${parent.name} is inactive. Reactivate it to put locations inside it.`);
  if (parent.type === 'RACK') throw Errors.validation(`${parent.name} is a rack. A location can be inside a room or area, not a rack.`);
  if (parent.parentId) throw Errors.validation(`${parent.name} is itself inside another location. Locations go one level deep: choose a room or area that is not inside another.`);
  if (child && (await db.location.count({ where: { parentId: child.id } })) > 0) {
    throw Errors.validation('This location has locations inside it, so it cannot go inside another. Move them out first.');
  }
}

/** Refuses to deactivate a room that still has active locations inside it. */
async function assertNoActiveChildren(db: Db, id: string, name: string): Promise<void> {
  const inside = await db.location.count({ where: { parentId: id, active: true } });
  if (inside > 0) {
    throw Errors.conflict(`${name} has ${inside} active location${inside === 1 ? '' : 's'} inside it. Move or deactivate them first.`, { locations: inside });
  }
}

/**
 * Refuses to activate a location inside an inactive room: stock could go onto
 * the rack while its room is closed. Reactivate the room first, or move it out.
 */
async function assertRoomActive(db: Db, name: string, parentId: string | null): Promise<void> {
  if (!parentId) return;
  const room = await db.location.findUnique({ where: { id: parentId } });
  if (room && !room.active) {
    throw Errors.validation(`${name} is inside ${room.name}, which is inactive. Reactivate ${room.name} first, or move ${name} out of it.`);
  }
}

/** What has to be dealt with before a location can be deactivated (system audit A1). */
export interface LocationBlocker {
  kind: 'LOCATIONS' | 'STOCK' | 'LOAN' | 'APPROVAL' | 'SETTING';
  text: string;
  /** STOCK and LOAN: the item, so the screen can link to it (F19-9). */
  sku?: string;
  materialId?: string;
  /**
   * STOCK: whether the line is the store's own, so the Stock list shows it.
   * Stock held for a project, or of a Projects item, is found on the item's page.
   */
  storesStock?: boolean;
}

/** What to do about each kind of blocker, in the order the kinds are listed. */
const BLOCKER_ADVICE: Array<[LocationBlocker['kind'], string]> = [
  ['LOCATIONS', 'move the locations inside it out or deactivate them'],
  ['STOCK', 'issue, move or write off the stock'],
  ['LOAN', 'check the tools in'],
  ['APPROVAL', 'have the adjustments approved or rejected'],
  ['SETTING', 'choose another place for project deliveries on Settings → Inventory'],
];

/** "Issue, move or write off the stock, and check the tools in": only what is there (F19-9). */
export function adviceFor(blockers: LocationBlocker[]): string {
  const steps = BLOCKER_ADVICE.filter(([kind]) => blockers.some((b) => b.kind === kind)).map(([, text]) => text);
  const joined = steps.length > 1 ? `${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]}` : steps[0] ?? '';
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export const PROJECT_RECEIVING_SETTING = 'inventory.projectReceivingLocationId';

/**
 * Stock on it (Stores or a project's), tools out on loan from it, adjustments
 * waiting for approval there, and whether project deliveries are booked to
 * it. While any remain, it stays active: stock on an inactive location can't
 * be issued, moved, adjusted or counted, and a tool lent from it can't come
 * back. Items follow the same rule (ADR-033).
 */
async function blockersOf(db: Db, id: string): Promise<LocationBlocker[]> {
  const [balances, tools, waiting, receiving] = await Promise.all([
    db.inventoryBalance.findMany({
      where: { locationId: id, quantity: { not: 0 } },
      select: { quantity: true, heldForProject: true, material: { select: { id: true, sku: true, name: true, unitOfMeasure: true, category: true } } },
      orderBy: { material: { sku: 'asc' } },
    }),
    toolsOutOn(db, { locationId: id }),
    db.adjustmentRequest.count({ where: { locationId: id, status: { in: ['PENDING', 'CHANGES_REQUESTED'] } } }),
    SettingsService.getValue<string>(PROJECT_RECEIVING_SETTING, db),
  ]);
  const named = (m: { sku: string; name: string | null }) => (m.name ? `${m.name} (${m.sku})` : m.sku);
  const blockers: LocationBlocker[] = balances.map((b) => ({
    kind: 'STOCK',
    text: `${b.quantity.toString()} ${b.material.unitOfMeasure} of ${named(b.material)}${b.heldForProject ? `, held for project ${b.heldForProject}` : ''}`,
    sku: b.material.sku,
    materialId: b.material.id,
    storesStock: !b.heldForProject && sectionOf(b.material.category) === 'STORES',
  }));
  for (const t of tools) blockers.push({ kind: 'LOAN', text: `${t.out.toString()} × ${named(t)} out on loan from here`, sku: t.sku, materialId: t.materialId });
  if (waiting > 0) blockers.push({ kind: 'APPROVAL', text: `${waiting} adjustment${waiting === 1 ? '' : 's'} here waiting for approval` });
  if (receiving === id) blockers.push({ kind: 'SETTING', text: 'Project deliveries are booked here (Settings → Inventory)' });
  return blockers;
}

/** Refuses to deactivate a location until it is clear, listing what is in the way. */
async function assertClear(db: Db, id: string, name: string): Promise<void> {
  // Held until this commits: a movement holds the row FOR SHARE (checkLocationActive),
  // so one in progress finishes before the check, or waits and is then refused.
  await db.$executeRaw`SELECT 1 FROM locations WHERE id = ${id} FOR UPDATE`;
  const blockers = await blockersOf(db, id);
  if (blockers.length > 0) {
    throw Errors.conflict(`${name} is not clear yet: ${blockers.map((b) => b.text).join('; ')}. ${adviceFor(blockers)} first.`, { blockers });
  }
}

/**
 * Every record that names the location and keeps it from being deleted: one
 * per table with a restricting key to locations (location aliases go with it,
 * a data exception lets go). A table added with such a key goes here too, or
 * its rows turn a refused delete into a database error (F19-3).
 */
interface DependencyCounts {
  /** Locations standing inside this one. */
  locations: number;
  goodsReceiptLines: number;
  inventoryTransactions: number;
  inventoryBalances: number;
  /** Write-offs and counts asked for there, decided or not. */
  adjustmentRequests: number;
  /** Lines of project issue requests taking stock from there. */
  issueRequestLines: number;
  /** Tools held for repair there. */
  toolRepairs: number;
}

async function dependencyCounts(db: Db, id: string): Promise<DependencyCounts> {
  const [locations, goodsReceiptLines, inventoryTransactions, inventoryBalances, adjustmentRequests, issueRequestLines, toolRepairs] = await Promise.all([
    db.location.count({ where: { parentId: id } }),
    db.goodsReceiptLine.count({ where: { locationId: id } }),
    db.inventoryTransaction.count({ where: { locationId: id } }),
    db.inventoryBalance.count({ where: { locationId: id } }),
    db.adjustmentRequest.count({ where: { locationId: id } }),
    db.issueRequestLine.count({ where: { locationId: id } }),
    db.toolRepair.count({ where: { locationId: id } }),
  ]);
  return { locations, goodsReceiptLines, inventoryTransactions, inventoryBalances, adjustmentRequests, issueRequestLines, toolRepairs };
}

/** "2 movements and 1 stock line": what the counts are, for a refused delete. */
function dependencyText(c: DependencyCounts): string {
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

/**
 * The items with stock above zero at each location, and how many of them have
 * some held for a project (system audit A4). An emptied row, or an item in
 * Stores and project stock both, counts once, and not at all when empty.
 */
async function stockedItems(db: Db, locationIds: string[]): Promise<Map<string, { items: number; heldForProjects: number }>> {
  const rows = locationIds.length === 0 ? [] : await db.inventoryBalance.findMany({
    where: { locationId: { in: locationIds }, quantity: { gt: 0 } },
    select: { locationId: true, materialId: true, heldForProject: true },
  });
  const byLocation = new Map<string, { all: Set<string>; held: Set<string> }>();
  for (const r of rows) {
    const at = byLocation.get(r.locationId) ?? { all: new Set<string>(), held: new Set<string>() };
    at.all.add(r.materialId);
    if (r.heldForProject) at.held.add(r.materialId);
    byLocation.set(r.locationId, at);
  }
  return new Map([...byLocation].map(([id, at]) => [id, { items: at.all.size, heldForProjects: at.held.size }]));
}

/**
 * The items with stock above zero at each room, counting the locations inside
 * it: the racks hold the stock and the room groups them, so a room alone reads
 * empty (F19-4). An item on two racks counts once.
 */
async function stockedWithin(db: Db, roomIds: string[]): Promise<Map<string, number>> {
  if (roomIds.length === 0) return new Map();
  const inside = await db.location.findMany({ where: { parentId: { in: roomIds } }, select: { id: true, parentId: true } });
  if (inside.length === 0) return new Map();
  const roomOf = new Map<string, string>(roomIds.map((id) => [id, id]));
  for (const l of inside) if (l.parentId) roomOf.set(l.id, l.parentId);
  const rows = await db.inventoryBalance.findMany({
    where: { locationId: { in: [...roomOf.keys()] }, quantity: { gt: 0 } },
    select: { locationId: true, materialId: true },
  });
  const items = new Map<string, Set<string>>();
  for (const r of rows) {
    const room = roomOf.get(r.locationId)!;
    items.set(room, (items.get(room) ?? new Set<string>()).add(r.materialId));
  }
  return new Map([...new Set(inside.map((l) => l.parentId!))].map((room) => [room, items.get(room)?.size ?? 0]));
}

/** Who is asking: stock figures go only to those who see the stock reports (F19-8). */
export interface LocationReader {
  stock: boolean;
}

function hasAnyDependency(c: DependencyCounts): boolean {
  return Object.values(c).some((n) => n > 0);
}

/**
 * A location and the locations standing inside it (one level): a room and its
 * racks. For report filters that cover a room "and what is in it" (inside=true).
 */
export async function locationsWithin(id: string): Promise<string[]> {
  const inside = await prisma.location.findMany({ where: { parentId: id }, select: { id: true } });
  return [id, ...inside.map((l) => l.id)];
}

export const LocationService = {
  async list(filter: { q?: string; type?: LocationType; active?: boolean; parentId?: string } = {}, reader: LocationReader = { stock: true }) {
    const where: Prisma.LocationWhereInput = {};
    if (filter.type) where.type = filter.type;
    // The locations inside one room or area.
    if (filter.parentId) where.parentId = filter.parentId;
    if (filter.active !== undefined) where.active = filter.active;
    if (filter.q) {
      where.OR = [
        { name: { contains: filter.q, mode: 'insensitive' } },
        { code: { contains: filter.q, mode: 'insensitive' } },
        { address: { contains: filter.q, mode: 'insensitive' } },
        { description: { contains: filter.q, mode: 'insensitive' } },
      ];
    }
    const rows = await prisma.location.findMany({
      where,
      include: { parent: PARENT },
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
    });
    // How much each place holds is stock information: without the stock reports
    // the list is the places alone.
    if (!reader.stock) return rows.map((l) => ({ ...l }));
    const roomIds = rows.filter((l) => !l.parentId && l.type !== 'RACK').map((l) => l.id);
    const [stocked, within] = await Promise.all([stockedItems(prisma, rows.map((l) => l.id)), stockedWithin(prisma, roomIds)]);
    return rows.map((l) => ({
      ...l,
      inventoryCount: stocked.get(l.id)?.items ?? 0,
      heldForProjectCount: stocked.get(l.id)?.heldForProjects ?? 0,
      // A room with locations inside it: the items on it and on them together.
      ...(within.has(l.id) ? { withinCount: within.get(l.id) } : {}),
    }));
  },

  async getById(id: string, reader: LocationReader = { stock: true }) {
    const loc = await prisma.location.findUnique({ where: { id }, include: { parent: PARENT } });
    if (!loc) throw Errors.notFound('Location');
    const counts = await dependencyCounts(prisma, id);
    if (!reader.stock) {
      // Stock lines are stock information too: the other records still say why it can't be deleted.
      const others: Partial<DependencyCounts> = { ...counts };
      delete others.inventoryBalances;
      return { ...loc, dependencyCounts: others };
    }
    const inside = await prisma.location.findMany({ where: { parentId: id }, select: { id: true } });
    const ids = [id, ...inside.map((l) => l.id)];
    const [stocked, lines] = await Promise.all([
      stockedItems(prisma, [id]),
      // What is on it, and on the locations inside it (F19-4).
      prisma.inventoryBalance.findMany({
        where: { locationId: { in: ids }, quantity: { gt: 0 } },
        select: {
          quantity: true, heldForProject: true,
          material: { select: { id: true, sku: true, name: true, unitOfMeasure: true } },
          location: { select: { id: true, name: true } },
        },
        orderBy: [{ material: { sku: 'asc' } }, { location: { name: 'asc' } }],
      }),
    ]);
    return {
      ...loc,
      inventoryCount: stocked.get(id)?.items ?? 0,
      heldForProjectCount: stocked.get(id)?.heldForProjects ?? 0,
      ...(inside.length > 0 ? { withinCount: new Set(lines.map((l) => l.material.id)).size } : {}),
      stock: lines.map((l) => ({
        materialId: l.material.id, sku: l.material.sku, name: l.material.name, unitOfMeasure: l.material.unitOfMeasure,
        quantity: l.quantity.toString(), heldForProject: l.heldForProject || null, locationId: l.location.id, locationName: l.location.name,
      })),
      dependencyCounts: counts,
    };
  },

  async create(input: CreateLocationInput, actorId: string) {
    const name = input.name?.trim();
    if (!name) throw Errors.validation('Location name is required');
    const code = input.code?.trim() || null;
    const parentId = input.parentId || null;
    return inTree(async (tx) => {
      if (code) await assertCodeUnique(tx, code);
      await assertNameUnique(tx, name);
      if (parentId) await assertParent(tx, parentId);
      const data: Prisma.LocationUncheckedCreateInput = {
        name,
        code: code ?? null,
        type: input.type,
        active: input.active ?? true,
        parentId,
        address: input.address?.trim() || null,
        description: input.description?.trim() || null,
        contactPerson: input.contactPerson?.trim() || null,
        contactPhone: input.contactPhone?.trim() || null,
        contactEmail: input.contactEmail?.trim() || null,
        notes: input.notes?.trim() || null,
        createdById: actorId,
        updatedById: actorId,
      };
      const created = await tx.location.create({ data });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'CREATE',
          entityType: 'Location',
          entityId: created.id,
          after: created as unknown as Prisma.InputJsonValue,
        },
      });
      return created;
    });
  },

  async update(input: UpdateLocationInput, actorId: string) {
    return inTree(async (tx) => {
      const before = await tx.location.findUnique({ where: { id: input.id } });
      if (!before) throw Errors.notFound('Location');

      const data: Prisma.LocationUncheckedUpdateInput = {};
      if (input.name !== undefined) {
        if (EMPTY(input.name)) throw Errors.validation('Location name is required');
        const next = input.name.trim();
        if (next !== before.name) await assertNameUnique(tx, next, before.id);
        data.name = next;
      }
      if (input.code !== undefined) {
        if (input.code === null || EMPTY(input.code)) {
          data.code = null;
        } else {
          const next = input.code.trim();
          if (next !== before.code) await assertCodeUnique(tx, next, before.id);
          data.code = next;
        }
      }
      if (input.type !== undefined) {
        // A room with locations inside it cannot become a rack: racks hold no locations.
        if (input.type === 'RACK' && before.type !== 'RACK' && (await tx.location.count({ where: { parentId: before.id } })) > 0) {
          throw Errors.validation('This location has locations inside it, so it cannot be a rack. Move them out first.');
        }
        data.type = input.type;
      }
      let parentId = before.parentId;
      if (input.parentId !== undefined && input.parentId !== before.parentId) {
        if (input.parentId) await assertParent(tx, input.parentId, before);
        parentId = input.parentId || null;
        data.parentId = parentId;
      }
      if (input.active !== undefined) {
        if (!input.active && before.active) {
          await assertNoActiveChildren(tx, before.id, before.name);
          await assertClear(tx, before.id, before.name);
        }
        // A new room was checked active above; an unchanged one is checked here.
        if (input.active && !before.active && parentId === before.parentId) {
          await assertRoomActive(tx, (data.name as string | undefined) ?? before.name, parentId);
        }
        data.active = input.active;
      }
      if (input.address !== undefined) data.address = input.address === null ? null : input.address.trim() || null;
      if (input.description !== undefined) data.description = input.description === null ? null : input.description.trim() || null;
      if (input.contactPerson !== undefined) data.contactPerson = input.contactPerson === null ? null : input.contactPerson.trim() || null;
      if (input.contactPhone !== undefined) data.contactPhone = input.contactPhone === null ? null : input.contactPhone.trim() || null;
      if (input.contactEmail !== undefined) data.contactEmail = input.contactEmail === null ? null : input.contactEmail.trim() || null;
      if (input.notes !== undefined) data.notes = input.notes === null ? null : input.notes.trim() || null;
      data.updatedById = actorId;

      const after = await tx.location.update({ where: { id: input.id }, data });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'UPDATE',
          entityType: 'Location',
          entityId: input.id,
          before: before as unknown as Prisma.InputJsonValue,
          after: after as unknown as Prisma.InputJsonValue,
        },
      });
      return after;
    });
  },

  async setStatus(id: string, active: boolean, actorId: string) {
    return inTree(async (tx) => {
      const before = await tx.location.findUnique({ where: { id } });
      if (!before) throw Errors.notFound('Location');
      if (before.active === active) return before;
      if (!active) {
        await assertNoActiveChildren(tx, id, before.name);
        await assertClear(tx, id, before.name);
      }
      else await assertRoomActive(tx, before.name, before.parentId);
      const after = await tx.location.update({
        where: { id },
        data: { active, updatedById: actorId },
      });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: active ? 'ACTIVATE' : 'DEACTIVATE',
          entityType: 'Location',
          entityId: id,
          before: { active: before.active },
          after: { active },
        },
      });
      return after;
    });
  },

  /** What must be dealt with before the location can be deactivated, for the screen to show first. */
  async deactivationCheck(id: string): Promise<{ blockers: LocationBlocker[]; advice: string }> {
    const loc = await prisma.location.findUnique({ where: { id }, select: { id: true } });
    if (!loc) throw Errors.notFound('Location');
    const blockers = await blockersOf(prisma as unknown as Db, id);
    const inside = await prisma.location.count({ where: { parentId: id, active: true } });
    if (inside > 0) blockers.unshift({ kind: 'LOCATIONS', text: `${inside} active location${inside === 1 ? '' : 's'} inside it` });
    // The screen shows this advice as it is, so it can't drift from the server's.
    return { blockers, advice: adviceFor(blockers) };
  },

  async remove(id: string, actorId: string) {
    return inTree(async (tx) => {
      const loc = await tx.location.findUnique({ where: { id } });
      if (!loc) throw Errors.notFound('Location');
      // Held before the setting is read: Settings holds the row FOR SHARE while it
      // names it for project deliveries, so the two can't cross (F19-2).
      await tx.$executeRaw`SELECT 1 FROM locations WHERE id = ${id} FOR UPDATE`;
      if ((await SettingsService.getValue<string>(PROJECT_RECEIVING_SETTING, tx)) === id) {
        throw Errors.conflict(`Project deliveries are booked to ${loc.name}. Choose another place for them on Settings → Inventory before deleting it.`);
      }
      const counts = await dependencyCounts(tx, id);
      if (counts.locations > 0) {
        // Deactivating would not help either while those are active: they have to move first.
        throw Errors.conflict(
          `${loc.name} has ${counts.locations} location${counts.locations === 1 ? '' : 's'} inside it. Move them out of it before deleting it.`,
          { dependencies: counts },
        );
      }
      if (hasAnyDependency(counts)) {
        throw Errors.conflict(
          `This location cannot be deleted because other records use it (${dependencyText(counts)}). Deactivate the location instead.`,
          { dependencies: counts },
        );
      }
      await tx.location.delete({ where: { id } });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'DELETE',
          entityType: 'Location',
          entityId: id,
          before: loc as unknown as Prisma.InputJsonValue,
        },
      });
    });
  },
};
