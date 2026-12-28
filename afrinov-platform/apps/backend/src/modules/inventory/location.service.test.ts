// Unit tests for LocationService. Uses an in-memory fake Prisma to verify
// list/create/update/status/delete semantics without a real database.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma, type LocationType } from '@prisma/client';

type Loc = {
  id: string;
  name: string;
  code: string | null;
  type: LocationType;
  active: boolean;
  parentId?: string | null;
  address: string | null;
  description: string | null;
  contactPerson: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  notes: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type Grl = { id: string; locationId: string };
type InvTx = { id: string; locationId: string };
type InvBal = { materialId: string; locationId: string; quantity: number; sku?: string; name?: string; heldForProject?: string; category?: string };
/** A tool lent from a location, and how many have come back. */
type Loan = { id: string; materialId: string; sku: string; name?: string; locationId: string; lent: number; back: number };

type AuditRow = { actorId: string; action: string; entityType: string; entityId: string };

const db = {
  locations: new Map<string, Loc>(),
  grls: new Map<string, Grl>(),
  invTxs: new Map<string, InvTx>(),
  invBal: new Map<string, InvBal>(),
  loans: [] as Loan[],
  /** Adjustments waiting for approval, by location. */
  waiting: new Map<string, number>(),
  /** Adjustments decided, by location: still records that keep it from being deleted. */
  decided: new Map<string, number>(),
  /** Project issue request lines, and tools held for repair, by location. */
  issueLines: new Map<string, number>(),
  repairs: new Map<string, number>(),
  /** inventory.projectReceivingLocationId. */
  receivingLocationId: '',
  audit: [] as AuditRow[],
  /** The advisory locks taken, one per locked change. */
  locks: [] as string[],
};
let counter = 0;
function nextId(): string { counter += 1; return `loc-${counter}`; }
function balKey(materialId: string, locationId: string): string { return `${materialId}|${locationId}`; }

vi.mock('../../shared/db.js', () => ({
  get prisma() { return makePrisma(); },
}));

function makePrisma(): unknown {
  return {
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(makePrisma()),
    $executeRaw: async (strings: TemplateStringsArray) => { db.locks.push(strings.join('?')); return 1; },
    location: {
      findUnique: async ({ where }: { where: { id?: string; name?: string; code?: string | null } }) => {
        if (where.id) return db.locations.get(where.id) ?? null;
        if (where.name) return [...db.locations.values()].find((l) => l.name === where.name) ?? null;
        if (where.code !== undefined) return [...db.locations.values()].find((l) => l.code === where.code) ?? null;
        return null;
      },
      // A name or code in any capitals (assertNameUnique, assertCodeUnique).
      findFirst: async ({ where }: { where: { name?: { equals: string }; code?: { equals: string }; NOT?: { id: string } } }) =>
        [...db.locations.values()].find((l) => l.id !== where.NOT?.id && (
          (where.name && l.name.toLowerCase() === where.name.equals.toLowerCase())
          || (where.code && (l.code ?? '').toLowerCase() === where.code.equals.toLowerCase()))) ?? null,
      findMany: async ({ where, include }: { where?: { type?: LocationType; active?: boolean; parentId?: string | { in: string[] }; OR?: unknown[] }; include?: { parent?: unknown } }) => {
        let list = [...db.locations.values()];
        if (where?.type) list = list.filter((l) => l.type === where.type);
        const parent = where?.parentId;
        if (typeof parent === 'string') list = list.filter((l) => l.parentId === parent);
        else if (parent?.in) list = list.filter((l) => !!l.parentId && parent.in.includes(l.parentId));
        if (where?.active !== undefined) list = list.filter((l) => l.active === where.active);
        if (where?.OR && Array.isArray(where.OR)) {
          list = list.filter((l) => (where.OR as Array<Record<string, unknown>>).some((cond) => {
            for (const [field, val] of Object.entries(cond)) {
              const needle = String((val as { contains?: string }).contains ?? '').toLowerCase();
              if (!needle) continue;
              const fieldVal = String((l as unknown as Record<string, unknown>)[field] ?? '').toLowerCase();
              if (fieldVal.includes(needle)) return true;
            }
            return false;
          }));
        }
        return include?.parent ? list.map((l) => ({ ...l, parent: l.parentId ? db.locations.get(l.parentId) ?? null : null })) : list;
      },
      create: async ({ data }: { data: Omit<Loc, 'id' | 'createdAt' | 'updatedAt'> }) => {
        const l: Loc = { ...data, id: nextId(), createdAt: new Date(), updatedAt: new Date() };
        db.locations.set(l.id, l);
        return l;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Loc> }) => {
        const existing = db.locations.get(where.id);
        if (!existing) throw new Error('not found');
        const updated = { ...existing, ...data, updatedAt: new Date() };
        db.locations.set(where.id, updated);
        return updated;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const existing = db.locations.get(where.id);
        if (!existing) throw new Error('not found');
        db.locations.delete(where.id);
        return existing;
      },
      count: async ({ where }: { where?: { parentId?: string; active?: boolean } } = {}) =>
        [...db.locations.values()].filter((l) =>
          (where?.parentId === undefined || l.parentId === where.parentId) &&
          (where?.active === undefined || l.active === where.active)).length,
    },
    goodsReceiptLine: {
      count: async ({ where }: { where: { locationId: string } }) =>
        [...db.grls.values()].filter((g) => g.locationId === where.locationId).length,
    },
    inventoryTransaction: {
      count: async ({ where }: { where: { locationId: string } }) =>
        [...db.invTxs.values()].filter((t) => t.locationId === where.locationId).length,
      // Loans from a location (toolsOutOn).
      findMany: async ({ where }: { where: { locationId?: string } }) => db.loans
        .filter((l) => l.locationId === where.locationId)
        .map((l) => ({ id: l.id, materialId: l.materialId, quantity: new Prisma.Decimal(-l.lent), material: { sku: l.sku, name: l.name ?? null } })),
      groupBy: async ({ where }: { where: { referenceId: { in: string[] } } }) => db.loans
        .filter((l) => where.referenceId.in.includes(l.id))
        .map((l) => ({ referenceId: l.id, _sum: { quantity: new Prisma.Decimal(l.back) } })),
    },
    adjustmentRequest: {
      // By the statuses asked for: waiting ones (the deactivation check), or any
      // (what a delete counts). A decided one is counted only if its status is asked for.
      count: async ({ where }: { where: { locationId: string; status?: { in: string[] } } }) => {
        const asked = where.status?.in;
        const open = ['PENDING', 'CHANGES_REQUESTED'];
        const waiting = !asked || asked.some((s) => open.includes(s)) ? db.waiting.get(where.locationId) ?? 0 : 0;
        const decided = !asked || asked.some((s) => !open.includes(s)) ? db.decided.get(where.locationId) ?? 0 : 0;
        return waiting + decided;
      },
    },
    issueRequestLine: {
      count: async ({ where }: { where: { locationId: string } }) => db.issueLines.get(where.locationId) ?? 0,
    },
    toolRepair: {
      count: async ({ where }: { where: { locationId: string } }) => db.repairs.get(where.locationId) ?? 0,
    },
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) =>
        where.key === 'inventory.projectReceivingLocationId' ? { key: where.key, value: db.receivingLocationId } : null,
    },
    inventoryBalance: {
      findMany: async ({ where }: { where?: { locationId?: string | { in?: string[] }; quantity?: { not: number } } }) => {
        const at = where?.locationId;
        if (typeof at === 'string') {
          // What is on one location (the deactivation check): non-zero rows, with their item.
          return [...db.invBal.values()]
            .filter((b) => b.locationId === at && (where?.quantity === undefined || b.quantity !== 0))
            .map((b) => ({ quantity: new Prisma.Decimal(b.quantity), heldForProject: b.heldForProject ?? '', material: { id: b.materialId, sku: b.sku ?? b.materialId, name: b.name ?? null, unitOfMeasure: 'each', category: b.category ?? 'CONSUMABLES' } }));
        }
        const rows = at?.in ? [...db.invBal.values()].filter((b) => at.in!.includes(b.locationId)) : [...db.invBal.values()];
        // A location's details: its lines and those inside it, with item and place.
        return rows.filter((b) => where?.quantity === undefined || b.quantity > 0).map((b) => ({
          ...b,
          quantity: new Prisma.Decimal(b.quantity),
          material: { id: b.materialId, sku: b.sku ?? b.materialId, name: b.name ?? b.materialId, unitOfMeasure: 'each' },
          location: { id: b.locationId, name: db.locations.get(b.locationId)?.name ?? '' },
        }));
      },
      count: async ({ where }: { where: { locationId: string } }) =>
        [...db.invBal.values()].filter((b) => b.locationId === where.locationId).length,
    },
    auditLogEntry: {
      create: async ({ data }: { data: AuditRow }) => { db.audit.push(data); return data; },
    },
  };
}

beforeEach(() => {
  db.locations.clear();
  db.grls.clear();
  db.invTxs.clear();
  db.invBal.clear();
  db.loans.length = 0;
  db.waiting.clear();
  db.decided.clear();
  db.issueLines.clear();
  db.repairs.clear();
  db.receivingLocationId = '';
  db.audit.length = 0;
  db.locks.length = 0;
  counter = 0;
});

describe('LocationService', () => {
  it('creates a location and writes an audit entry', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create(
      { name: 'Main Storeroom', code: 'WH-01', type: 'STOREROOM' },
      'user-1',
    );
    expect(l.name).toBe('Main Storeroom');
    expect(l.code).toBe('WH-01');
    expect(l.active).toBe(true);
    expect(db.audit.length).toBe(1);
    expect(db.audit[0]).toMatchObject({ action: 'CREATE', entityType: 'Location', actorId: 'user-1' });
  });

  it('rejects missing name', async () => {
    const { LocationService } = await import('./location.service.js');
    await expect(
      LocationService.create({ name: '   ', type: 'STOREROOM' }, 'user-1'),
    ).rejects.toThrow(/name is required/i);
  });

  it('rejects duplicate name', async () => {
    const { LocationService } = await import('./location.service.js');
    await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    await expect(LocationService.create({ name: 'A', type: 'RACK' }, 'user-1')).rejects.toThrow(/already exists/i);
  });

  it('rejects duplicate code', async () => {
    const { LocationService } = await import('./location.service.js');
    await LocationService.create({ name: 'A', code: 'WH-01', type: 'STOREROOM' }, 'user-1');
    await expect(
      LocationService.create({ name: 'B', code: 'WH-01', type: 'RACK' }, 'user-1'),
    ).rejects.toThrow(/code/i);
  });

  it('updates a location and audits changed fields', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    const updated = await LocationService.update({ id: l.id, name: 'Renamed', address: '12 Park Lane' }, 'user-2');
    expect(updated.name).toBe('Renamed');
    expect(updated.address).toBe('12 Park Lane');
    const upd = db.audit.find((a) => a.action === 'UPDATE');
    expect(upd).toBeDefined();
    expect(upd?.actorId).toBe('user-2');
  });

  it('sets status and audits the transition', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    const off = await LocationService.setStatus(l.id, false, 'user-2');
    expect(off.active).toBe(false);
    expect(db.audit.some((a) => a.action === 'DEACTIVATE')).toBe(true);
    const back = await LocationService.setStatus(l.id, true, 'user-2');
    expect(back.active).toBe(true);
    expect(db.audit.some((a) => a.action === 'ACTIVATE')).toBe(true);
  });

  it('blocks deletion when dependencies exist (GR lines, transactions, balances)', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    db.invTxs.set('t-1', { id: 't-1', locationId: l.id });
    await expect(LocationService.remove(l.id, 'user-1')).rejects.toThrow(/cannot be deleted/i);
  });

  it('blocks deletion when only inventory balances reference the location', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    db.invBal.set(balKey('m-1', l.id), { materialId: 'm-1', locationId: l.id, quantity: 5 });
    await expect(LocationService.remove(l.id, 'user-1')).rejects.toThrow(/cannot be deleted/i);
  });

  it('allows deletion when no dependencies exist and writes a DELETE audit', async () => {
    const { LocationService } = await import('./location.service.js');
    const l = await LocationService.create({ name: 'A', type: 'STOREROOM' }, 'user-1');
    await LocationService.remove(l.id, 'user-1');
    expect(db.locations.has(l.id)).toBe(false);
    expect(db.audit.some((a) => a.action === 'DELETE')).toBe(true);
  });

  it('throws NOT_FOUND on missing id', async () => {
    const { LocationService } = await import('./location.service.js');
    await expect(LocationService.getById('00000000-0000-0000-0000-000000000000')).rejects.toThrow(/not found/i);
    await expect(LocationService.remove('00000000-0000-0000-0000-000000000000', 'u')).rejects.toThrow(/not found/i);
  });

  it('filters list by q / type / active', async () => {
    const { LocationService } = await import('./location.service.js');
    await LocationService.create({ name: 'Main Storeroom', code: 'WH-01', type: 'STOREROOM' }, 'user-1');
    await LocationService.create({ name: 'Boiler Shop', code: 'BS-01', type: 'SHOP_FLOOR_AREA' }, 'user-1');
    const l3 = await LocationService.create({ name: 'Old Container', type: 'CONTAINER' }, 'user-1');
    await LocationService.setStatus(l3.id, false, 'user-1');

    const all = await LocationService.list();
    expect(all.length).toBe(3);
    const onlyStoreroom = await LocationService.list({ type: 'STOREROOM' });
    expect(onlyStoreroom.every((l) => l.type === 'STOREROOM')).toBe(true);
    const onlyInactive = await LocationService.list({ active: false });
    expect(onlyInactive.every((l) => !l.active)).toBe(true);
    const search = await LocationService.list({ q: 'Boiler' });
    expect(search.length).toBe(1);
    expect(search[0]?.name).toBe('Boiler Shop');
  });
});

describe('LocationService: a location inside another', () => {
  const room = async (name = 'Main Storeroom') => (await import('./location.service.js')).LocationService.create({ name, type: 'STOREROOM' }, 'user-1');

  it('puts a rack inside a room, and lists it with its room', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const rack = await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    expect(rack.parentId).toBe(store.id);
    const listed = await LocationService.list({ parentId: store.id });
    expect(listed.map((l) => l.name)).toEqual(['D-1']);
    expect(listed[0]).toMatchObject({ parent: { name: 'Main Storeroom' } });
  });

  it('refuses a rack, an inactive location or one inside another as the room', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const rack = await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await expect(LocationService.create({ name: 'D-1 top', type: 'RACK', parentId: rack.id }, 'user-1')).rejects.toThrow(/is a rack/);
    const cage = await LocationService.create({ name: 'Cage', type: 'STOREROOM', parentId: store.id }, 'user-1');
    await expect(LocationService.create({ name: 'Shelf', type: 'RACK', parentId: cage.id }, 'user-1')).rejects.toThrow(/one level deep/);
    const old = await LocationService.create({ name: 'Old shed', type: 'STOREROOM', active: false }, 'user-1');
    await expect(LocationService.create({ name: 'E-1', type: 'RACK', parentId: old.id }, 'user-1')).rejects.toThrow(/inactive/);
  });

  it('refuses a location inside itself, or a room with locations inside it going inside another', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const upstairs = await room('Upstairs');
    await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await expect(LocationService.update({ id: store.id, parentId: store.id }, 'user-1')).rejects.toThrow(/inside itself/);
    await expect(LocationService.update({ id: store.id, parentId: upstairs.id }, 'user-1')).rejects.toThrow(/has locations inside it/);
  });

  it('moves a rack to another room, or out of any room with null', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const upstairs = await room('Upstairs');
    const rack = await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    expect((await LocationService.update({ id: rack.id, parentId: upstairs.id }, 'user-1')).parentId).toBe(upstairs.id);
    expect((await LocationService.update({ id: rack.id, parentId: null }, 'user-1')).parentId).toBeNull();
  });

  it('will not deactivate, delete or turn into a rack a room with locations inside it', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await expect(LocationService.setStatus(store.id, false, 'user-1')).rejects.toThrow(/1 active location inside it/);
    await expect(LocationService.update({ id: store.id, active: false }, 'user-1')).rejects.toThrow(/active location inside it/);
    await expect(LocationService.update({ id: store.id, type: 'RACK' }, 'user-1')).rejects.toThrow(/cannot be a rack/);
    await expect(LocationService.remove(store.id, 'user-1')).rejects.toMatchObject({ details: { dependencies: { locations: 1 } } });
  });
  it('will not reactivate a rack while its room is inactive', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const rack = await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await LocationService.setStatus(rack.id, false, 'user-1');
    await LocationService.setStatus(store.id, false, 'user-1');
    await expect(LocationService.setStatus(rack.id, true, 'user-1')).rejects.toThrow(/inside Main Storeroom, which is inactive/);
    await expect(LocationService.update({ id: rack.id, active: true }, 'user-1')).rejects.toThrow(/which is inactive/);
    // Moved out of the room, it can be reactivated.
    expect((await LocationService.update({ id: rack.id, parentId: null, active: true }, 'user-1')).active).toBe(true);
  });

  it('says to move the locations out, not to deactivate, when a room cannot be deleted', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await expect(LocationService.remove(store.id, 'user-1')).rejects.toThrow('Main Storeroom has 1 location inside it. Move them out of it before deleting it.');
  });

  it('takes the location-tree lock for every change, so two edits at once see the same locations', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await room();
    const rack = await LocationService.create({ name: 'D-1', type: 'RACK', parentId: store.id }, 'user-1');
    await LocationService.update({ id: rack.id, name: 'D-2' }, 'user-1');
    await LocationService.setStatus(rack.id, false, 'user-1');
    const treeLocks = db.locks.filter((q) => q.includes('pg_advisory_xact_lock'));
    expect(treeLocks).toHaveLength(4);
    expect(treeLocks.every((q) => q.includes('afrinov:location-tree'))).toBe(true);
    // Deactivating also holds the location's row, so no movement onto it can slip past the check (system audit A1).
    expect(db.locks.some((q) => q.includes('FROM locations') && q.includes('FOR UPDATE'))).toBe(true);
  });
});

// System audit A1: a location is closed only when nothing is left on it.
describe('LocationService: deactivating only when clear', () => {
  async function rack(name = 'R-1') {
    const { LocationService } = await import('./location.service.js');
    return LocationService.create({ name, type: 'RACK' }, 'user-1');
  }

  it('refuses while stock is on it, Stores or a project\'s, and lists it', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await rack();
    db.invBal.set('m1|' + r.id, { materialId: 'm1', sku: 'BOLT-M12', locationId: r.id, quantity: 40 });
    db.invBal.set('m2|' + r.id, { materialId: 'm2', sku: 'PIPE-50', locationId: r.id, quantity: 3, heldForProject: 'P-100' });
    db.invBal.set('m3|' + r.id, { materialId: 'm3', sku: 'EMPTY', locationId: r.id, quantity: 0 });
    await expect(LocationService.setStatus(r.id, false, 'user-1')).rejects.toMatchObject({
      code: 'CONFLICT', message: expect.stringMatching(/40 each of BOLT-M12; 3 each of PIPE-50, held for project P-100/),
    });
    expect(db.locations.get(r.id)?.active).toBe(true);
    const check = await LocationService.deactivationCheck(r.id);
    expect(check.blockers.map((b) => b.kind)).toEqual(['STOCK', 'STOCK']);
  });

  it('refuses while a tool lent from it is still out, or an adjustment waits there', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await rack();
    db.loans.push({ id: 'loan-1', materialId: 't1', sku: 'DRILL-01', locationId: r.id, lent: 2, back: 1 });
    db.waiting.set(r.id, 1);
    const { blockers } = await LocationService.deactivationCheck(r.id);
    expect(blockers).toEqual([
      { kind: 'LOAN', text: '1 × DRILL-01 out on loan from here', sku: 'DRILL-01', materialId: 't1' },
      { kind: 'APPROVAL', text: '1 adjustment here waiting for approval' },
    ]);
    // The same rule through PATCH /locations/:id.
    await expect(LocationService.update({ id: r.id, active: false }, 'user-1')).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses while project deliveries are booked there', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await rack();
    db.receivingLocationId = r.id;
    expect((await LocationService.deactivationCheck(r.id)).blockers).toEqual([{ kind: 'SETTING', text: 'Project deliveries are booked here (Settings → Inventory)' }]);
  });

  it('deactivates once clear: empty rows and tools all back don\'t count', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await rack();
    db.invBal.set('m1|' + r.id, { materialId: 'm1', locationId: r.id, quantity: 0 });
    db.loans.push({ id: 'loan-2', materialId: 't1', sku: 'DRILL-01', locationId: r.id, lent: 1, back: 1 });
    expect((await LocationService.deactivationCheck(r.id)).blockers).toEqual([]);
    await LocationService.setStatus(r.id, false, 'user-1');
    expect(db.locations.get(r.id)?.active).toBe(false);
  });
});


// Feature 19 review (F19-1 to F19-9).
describe('LocationService: the Feature 19 findings', () => {
  it('refuses a name or code another location has in other capitals, and lets one change its own capitals (F19-1)', async () => {
    const { LocationService } = await import('./location.service.js');
    const rack = await LocationService.create({ name: 'Rack D-1', code: 'D-1', type: 'RACK' }, 'user-1');
    await expect(LocationService.create({ name: 'rack d-1', type: 'RACK' }, 'user-1')).rejects.toThrow('Location name "rack d-1" already exists.');
    await expect(LocationService.create({ name: 'Rack D-9', code: 'd-1', type: 'RACK' }, 'user-1')).rejects.toThrow('Location code "d-1" is already in use.');
    const other = await LocationService.create({ name: 'Rack D-2', type: 'RACK' }, 'user-1');
    await expect(LocationService.update({ id: other.id, name: 'RACK D-1' }, 'user-1')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(LocationService.update({ id: other.id, code: 'D-1 ' }, 'user-1')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await LocationService.update({ id: rack.id, name: 'RACK D-1', code: 'd-1' }, 'user-1')).name).toBe('RACK D-1');
  });

  it('will not delete the place project deliveries are booked to, holding its row first (F19-2)', async () => {
    const { LocationService } = await import('./location.service.js');
    const bay = await LocationService.create({ name: 'Bay 2', type: 'SHOP_FLOOR_AREA' }, 'user-1');
    db.receivingLocationId = bay.id;
    await expect(LocationService.remove(bay.id, 'user-1')).rejects.toThrow('Project deliveries are booked to Bay 2. Choose another place for them on Settings → Inventory before deleting it.');
    expect(db.locations.has(bay.id)).toBe(true);
    expect(db.locks.some((q) => q.includes('FROM locations') && q.includes('FOR UPDATE'))).toBe(true);
    db.receivingLocationId = '';
    await LocationService.remove(bay.id, 'user-1');
    expect(db.locations.has(bay.id)).toBe(false);
  });

  it('counts write-offs, issue request lines and tool repairs before deleting, and says what they are (F19-3)', async () => {
    const { LocationService } = await import('./location.service.js');
    const a = await LocationService.create({ name: 'A', type: 'RACK' }, 'user-1');
    db.decided.set(a.id, 1);
    await expect(LocationService.remove(a.id, 'user-1')).rejects.toThrow('This location cannot be deleted because other records use it (1 write-off or count request). Deactivate the location instead.');
    const b = await LocationService.create({ name: 'B', type: 'RACK' }, 'user-1');
    db.issueLines.set(b.id, 2);
    db.repairs.set(b.id, 1);
    db.invTxs.set('t-9', { id: 't-9', locationId: b.id });
    await expect(LocationService.remove(b.id, 'user-1')).rejects.toThrow('(1 movement, 2 project issue request lines and 1 tool repair)');
    expect((await LocationService.getById(b.id)).dependencyCounts).toMatchObject({ issueRequestLines: 2, toolRepairs: 1, adjustmentRequests: 0 });
  });

  it('counts a room with the items on the racks inside it, and lists them in its details (F19-4)', async () => {
    const { LocationService } = await import('./location.service.js');
    const store = await LocationService.create({ name: 'Main Storeroom', type: 'STOREROOM' }, 'user-1');
    const d1 = await LocationService.create({ name: 'Rack D-1', type: 'RACK', parentId: store.id }, 'user-1');
    const d2 = await LocationService.create({ name: 'Rack D-2', type: 'RACK', parentId: store.id }, 'user-1');
    db.invBal.set('bolts|' + d1.id, { materialId: 'bolts', sku: 'FS-001', name: 'Hex bolts', locationId: d1.id, quantity: 120 });
    db.invBal.set('bolts|' + d2.id, { materialId: 'bolts', sku: 'FS-001', name: 'Hex bolts', locationId: d2.id, quantity: 80 });
    db.invBal.set('gloves|' + d2.id, { materialId: 'gloves', sku: 'PPE-010', name: 'Gloves', locationId: d2.id, quantity: 12 });
    const rows = await LocationService.list();
    const room = rows.find((l) => l.id === store.id)!;
    expect(room).toMatchObject({ inventoryCount: 0, withinCount: 2 });
    expect(rows.find((l) => l.id === d1.id)).not.toHaveProperty('withinCount');
    const details = await LocationService.getById(store.id);
    expect(details).toMatchObject({ inventoryCount: 0, withinCount: 2 });
    expect('stock' in details && details.stock?.map((l) => [l.sku, l.locationName, l.quantity])).toEqual([
      ['FS-001', 'Rack D-1', '120'], ['FS-001', 'Rack D-2', '80'], ['PPE-010', 'Rack D-2', '12'],
    ].sort());
  });

  it('gives no stock figures to someone without the stock reports (F19-8)', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'R-1', type: 'RACK' }, 'user-1');
    db.invBal.set('m1|' + r.id, { materialId: 'm1', sku: 'X-1', locationId: r.id, quantity: 3 });
    const [row] = await LocationService.list({}, { stock: false });
    expect(row).not.toHaveProperty('inventoryCount');
    expect(row).not.toHaveProperty('heldForProjectCount');
    const details = await LocationService.getById(r.id, { stock: false });
    expect(details).not.toHaveProperty('stock');
    expect(details).not.toHaveProperty('inventoryCount');
  });

  it('names the item on stock it lists, and advises only what is in the way (F19-9)', async () => {
    const { LocationService, adviceFor } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'R-1', type: 'RACK' }, 'user-1');
    db.invBal.set('m1|' + r.id, { materialId: 'm1', sku: 'PPE-010', name: 'Leather gloves', locationId: r.id, quantity: 30 });
    expect(await LocationService.deactivationCheck(r.id)).toEqual({
      blockers: [{ kind: 'STOCK', text: '30 each of Leather gloves (PPE-010)', sku: 'PPE-010', materialId: 'm1', storesStock: true }],
      advice: 'Issue, move or write off the stock',
    });
    await expect(LocationService.setStatus(r.id, false, 'user-1')).rejects.toThrow('R-1 is not clear yet: 30 each of Leather gloves (PPE-010). Issue, move or write off the stock first.');
    expect(adviceFor([{ kind: 'SETTING', text: '' }])).toBe('Choose another place for project deliveries on Settings → Inventory');
    expect(adviceFor([{ kind: 'APPROVAL', text: '' }, { kind: 'STOCK', text: '' }, { kind: 'LOAN', text: '' }]))
      .toBe('Issue, move or write off the stock, check the tools in and have the adjustments approved or rejected');
  });

  it('clears a code on an edit, given null or blanks (F19-5)', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'Rack D-1', code: 'D-1', type: 'RACK' }, 'user-1');
    expect((await LocationService.update({ id: r.id, code: null }, 'user-1')).code).toBeNull();
    await LocationService.update({ id: r.id, code: 'D-1' }, 'user-1');
    expect((await LocationService.update({ id: r.id, code: '   ' }, 'user-1')).code).toBeNull();
    // Two places without a code don't clash.
    const other = await LocationService.create({ name: 'Rack D-2', type: 'RACK' }, 'user-1');
    expect((await LocationService.update({ id: other.id, code: '' }, 'user-1')).code).toBeNull();
  });

  it('asks only for waiting adjustments when deactivating, and counts decided ones when deleting (F19-3)', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'R-1', type: 'RACK' }, 'user-1');
    db.decided.set(r.id, 2);
    expect((await LocationService.deactivationCheck(r.id)).blockers).toEqual([]);
    await expect(LocationService.remove(r.id, 'user-1')).rejects.toThrow('(2 write-off or count requests)');
  });

  it('says which stock is on the Stock list, and names a tool out by name and SKU (F19-9)', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'R-1', type: 'RACK' }, 'user-1');
    db.invBal.set('a|' + r.id, { materialId: 'a', sku: 'A-1', name: 'Bolts', locationId: r.id, quantity: 4 });
    db.invBal.set('b|' + r.id, { materialId: 'b', sku: 'B-1', name: 'Plate', locationId: r.id, quantity: 2, heldForProject: 'P-100' });
    db.invBal.set('c|' + r.id, { materialId: 'c', sku: 'C-1', name: 'Pipe', locationId: r.id, quantity: 1, category: 'PROJECT_MATERIAL' });
    db.loans.push({ id: 'loan-9', materialId: 't9', sku: 'DRL-9', name: 'Cordless drill', locationId: r.id, lent: 1, back: 0 });
    const { blockers } = await LocationService.deactivationCheck(r.id);
    expect(blockers.filter((b) => b.kind === 'STOCK').map((b) => [b.sku, b.storesStock])).toEqual([['A-1', true], ['B-1', false], ['C-1', false]]);
    expect(blockers.find((b) => b.kind === 'LOAN')).toEqual({ kind: 'LOAN', text: '1 × Cordless drill (DRL-9) out on loan from here', sku: 'DRL-9', materialId: 't9' });
  });

  it('keeps the count of stock lines from someone without the stock reports (F19-8)', async () => {
    const { LocationService } = await import('./location.service.js');
    const r = await LocationService.create({ name: 'R-1', type: 'RACK' }, 'user-1');
    db.invBal.set('m1|' + r.id, { materialId: 'm1', sku: 'X-1', locationId: r.id, quantity: 3 });
    db.invTxs.set('t-1', { id: 't-1', locationId: r.id });
    const hidden = await LocationService.getById(r.id, { stock: false });
    expect(hidden.dependencyCounts).not.toHaveProperty('inventoryBalances');
    expect(hidden.dependencyCounts).toMatchObject({ inventoryTransactions: 1 });
    expect((await LocationService.getById(r.id)).dependencyCounts).toMatchObject({ inventoryBalances: 1 });
  });
});
