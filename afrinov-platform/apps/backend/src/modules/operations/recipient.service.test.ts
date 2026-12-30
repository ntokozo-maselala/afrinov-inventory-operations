// Unit tests for RecipientService ("Issued To" list).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Prisma } from '@prisma/client';

type Recipient = {
  id: string; name: string; type: string; notes: string | null; active: boolean; createdAt: Date; updatedAt: Date;
  pinHash: string | null; pinSetAt: Date | null; pinFailedTries: number; pinLockedAt: Date | null;
};
type AuditRow = { actorId: string; action: string; entityType: string; entityId: string; before?: unknown; after?: unknown };

type ToolOut = { sku: string; name: string; out: number; unit: string; dueOn: string; daysLate: number };
// calls: the row holds taken and the tool counts read, in order, with whether each count was read in the transaction.
const db = { recipients: new Map<string, Recipient>(), audit: [] as AuditRow[], tools: new Map<string, ToolOut[]>(), calls: [] as string[] };
const TX = Symbol('transaction');
let seq = 0;

type NameFilter = { equals?: string; contains?: string; mode?: string };
function nameMatches(name: string, f: NameFilter): boolean {
  const n = name.toLowerCase();
  if (f.equals !== undefined) return n === f.equals.toLowerCase();
  if (f.contains !== undefined) return n.includes(f.contains.toLowerCase());
  return true;
}

function makePrisma(): unknown {
  const tx = {
    // The row hold a PIN change takes, and a deactivation's.
    $queryRaw: async () => [],
    $executeRaw: async () => { db.calls.push('hold'); return 0; },
    recipient: {
      findUnique: async ({ where }: { where: { id: string } }) => db.recipients.get(where.id) ?? null,
      findFirst: async ({ where }: { where: { name: NameFilter; NOT?: { id: string } } }) =>
        [...db.recipients.values()].find((r) => nameMatches(r.name, where.name) && r.id !== where.NOT?.id) ?? null,
      findMany: async ({ where }: { where: { type?: string; active?: boolean; OR?: Array<{ name?: NameFilter; notes?: NameFilter }> } }) =>
        [...db.recipients.values()].filter((r) =>
          (where.type === undefined || r.type === where.type)
          && (where.active === undefined || r.active === where.active)
          && (where.OR === undefined || where.OR.some((o) => (o.name && nameMatches(r.name, o.name)) || (o.notes && r.notes !== null && nameMatches(r.notes, o.notes))))),
      create: async ({ data }: { data: Omit<Recipient, 'id' | 'active' | 'createdAt' | 'updatedAt'> }) => {
        // Mirrors the unique index on lower(btrim(name)).
        if ([...db.recipients.values()].some((r) => r.name.toLowerCase() === data.name.toLowerCase())) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
        }
        const r: Recipient = {
          ...data, id: `rcp-${++seq}`, active: true, createdAt: new Date(), updatedAt: new Date(),
          pinHash: null, pinSetAt: null, pinFailedTries: 0, pinLockedAt: null,
        };
        db.recipients.set(r.id, r);
        return r;
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Recipient> }) => {
        const r = { ...db.recipients.get(where.id)!, ...data, updatedAt: new Date() };
        db.recipients.set(r.id, r);
        return r;
      },
    },
    auditLogEntry: {
      create: async ({ data }: { data: AuditRow }) => { db.audit.push(data); return data; },
      // Unlocks in the last 30 days, per recipient (edge case E6).
      groupBy: async () => Object.entries(db.audit.filter((a) => a.action === 'PIN_UNLOCK').reduce<Record<string, number>>((m, a) => ({ ...m, [a.entityId]: (m[a.entityId] ?? 0) + 1 }), {}))
        .map(([entityId, n]) => ({ entityId, _count: { _all: n } })),
    },
  };
  const inTx = { ...tx, [TX]: true };
  return { ...tx, $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(inTx) };
}

vi.mock('../../shared/db.js', () => ({ get prisma() { return makePrisma(); } }));
// The tools each recipient has out, as the Tools page counts them (tool-loan.service.ts, its own tests).
vi.mock('../inventory/tool-loan.service.js', () => ({
  toolsOutByRecipient: async (ids?: string[], given?: Record<symbol, unknown>) => {
    db.calls.push(given?.[TX] ? 'count in transaction' : 'count');
    return new Map([...db.tools].filter(([id]) => !ids || ids.includes(id)));
  },
}));

const { RecipientService } = await import('./recipient.service.js');

beforeEach(() => {
  db.recipients.clear();
  db.audit.length = 0;
  db.tools.clear();
  db.calls.length = 0;
  seq = 0;
});

describe('RecipientService', () => {
  it('creates a recipient with a tidied name and an audit entry', async () => {
    const r = await RecipientService.create({ name: '  Sabelo   Mkhize ', type: 'WORKER' }, 'admin');
    expect(r).toMatchObject({ name: 'Sabelo Mkhize', type: 'WORKER', active: true, notes: null });
    expect(db.audit).toEqual([expect.objectContaining({ action: 'CREATE', entityType: 'Recipient', entityId: r!.id })]);
  });

  it('allows each of the four types', async () => {
    for (const [name, type] of [['Vusi', 'WORKER'], ['Forklift', 'MACHINE'], ['Northam Platinum', 'SITE'], ['KTS', 'CONTRACTOR']] as const) {
      await RecipientService.create({ name, type }, 'admin');
    }
    expect((await RecipientService.list({ type: 'MACHINE' })).map((r) => r.name)).toEqual(['Forklift']);
  });

  it('refuses a name that already exists, ignoring case', async () => {
    await RecipientService.create({ name: 'Simngawe', type: 'WORKER' }, 'admin');
    await expect(RecipientService.create({ name: 'SIMNGAWE', type: 'CONTRACTOR' }, 'admin')).rejects.toThrow(/already exists/);
    expect(db.recipients.size).toBe(1);
  });

  it('refuses a blank name', async () => {
    await expect(RecipientService.create({ name: '   ', type: 'WORKER' }, 'admin')).rejects.toThrow(/Name is required/);
  });

  it('deactivates instead of deleting, and lists active recipients only on request', async () => {
    const r = await RecipientService.create({ name: 'Generator', type: 'MACHINE' }, 'admin');
    await RecipientService.update({ id: r!.id, active: false }, 'admin');
    expect(db.recipients.get(r!.id)?.active).toBe(false);
    expect(await RecipientService.list({ active: true })).toEqual([]);
    expect(await RecipientService.list({})).toHaveLength(1);
  });

  it('refuses renaming onto another recipient but allows changing the case of its own name', async () => {
    const a = await RecipientService.create({ name: 'Khotso', type: 'WORKER' }, 'admin');
    await RecipientService.create({ name: 'Tumelo', type: 'WORKER' }, 'admin');
    await expect(RecipientService.update({ id: a!.id, name: 'tumelo' }, 'admin')).rejects.toThrow(/already exists/);
    const renamed = await RecipientService.update({ id: a!.id, name: 'KHOTSO' }, 'admin');
    expect(renamed?.name).toBe('KHOTSO');
  });

  it('reports an unknown recipient as not found', async () => {
    await expect(RecipientService.update({ id: 'missing', active: false }, 'admin')).rejects.toThrow(/Recipient not found/);
    await expect(RecipientService.getById('missing')).rejects.toThrow(/Recipient not found/);
  });
});

describe('RecipientService counter PINs (ADR-034)', () => {
  const worker = async () => (await RecipientService.create({ name: 'Sabelo Mkhize', type: 'WORKER' }, 'admin'))!;

  it('sets a PIN as a hash, and never shows it in a read or the audit log', async () => {
    const r = await worker();
    const after = await RecipientService.setPin(r.id, '2580', 'store');
    expect(db.recipients.get(r.id)!.pinHash).toMatch(/^\$2[aby]\$10\$/);
    expect(after).toMatchObject({ pinSet: true, pinLocked: false });
    expect(after).not.toHaveProperty('pinHash');
    expect(await RecipientService.getById(r.id)).not.toHaveProperty('pinHash');
    expect((await RecipientService.list())[0]).not.toHaveProperty('pinHash');
    expect(JSON.stringify(db.audit)).not.toContain(db.recipients.get(r.id)!.pinHash!);
    expect(db.audit.at(-1)).toMatchObject({ action: 'PIN_SET', entityType: 'Recipient', entityId: r.id, actorId: 'store' });
  });

  it('refuses a PIN that is easy to guess', async () => {
    const r = await worker();
    for (const pin of ['1234', '0000', '9876', '1212', '123456', '0123']) {
      await expect(RecipientService.setPin(r.id, pin, 'store')).rejects.toMatchObject({ code: 'WEAK_PIN' });
    }
    await expect(RecipientService.setPin(r.id, '12a4', 'store')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(db.recipients.get(r.id)!.pinHash).toBeNull();
  });

  it('gives a machine or site no PIN: whoever collects for it confirms', async () => {
    const m = (await RecipientService.create({ name: 'Forklift 3', type: 'MACHINE' }, 'admin'))!;
    await expect(RecipientService.setPin(m.id, '2580', 'store')).rejects.toThrow(/whoever collects for it/);
  });

  it('replaces a PIN only after a reset with a reason, so it is never swapped quietly', async () => {
    const r = await worker();
    await RecipientService.setPin(r.id, '2580', 'store');
    await expect(RecipientService.setPin(r.id, '4719', 'store')).rejects.toMatchObject({ code: 'CONFLICT' });
    const reset = await RecipientService.resetPin(r.id, 'Forgot it', 'store');
    expect(reset).toMatchObject({ pinSet: false });
    expect(db.audit.at(-1)).toMatchObject({ action: 'PIN_RESET', after: expect.objectContaining({ reason: 'Forgot it' }) });
    await RecipientService.setPin(r.id, '4719', 'store');
    expect(db.recipients.get(r.id)!.pinHash).not.toBeNull();
  });

  it('unlocks a locked PIN, and says when there is nothing to unlock', async () => {
    const r = await worker();
    await RecipientService.setPin(r.id, '2580', 'store');
    await expect(RecipientService.unlockPin(r.id, 'store')).rejects.toMatchObject({ code: 'INVALID_STATE' });
    db.recipients.set(r.id, { ...db.recipients.get(r.id)!, pinFailedTries: 5, pinLockedAt: new Date() });
    expect(await RecipientService.unlockPin(r.id, 'store')).toMatchObject({ pinLocked: false, pinFailedTries: 0, pinSet: true });
  });

  it('says how often each PIN was unlocked in the last 30 days (edge case E6)', async () => {
    const r = await worker();
    await RecipientService.setPin(r.id, '2580', 'store');
    for (let i = 0; i < 3; i++) {
      db.recipients.set(r.id, { ...db.recipients.get(r.id)!, pinFailedTries: 5, pinLockedAt: new Date() });
      await RecipientService.unlockPin(r.id, 'store');
    }
    expect((await RecipientService.list())[0]).toMatchObject({ pinUnlocks30d: 3 });
    expect(await RecipientService.getById(r.id)).toMatchObject({ pinUnlocks30d: 3 });
  });

  it('clears the PIN when a worker becomes a machine or site, once that is confirmed (F20-2)', async () => {
    const r = await worker();
    await RecipientService.setPin(r.id, '2580', 'store');
    await expect(RecipientService.update({ id: r.id, type: 'SITE' }, 'admin')).rejects.toMatchObject({
      code: 'CONFLICT', message: expect.stringMatching(/takes away their counter PIN/), details: { confirm: 'DROP_PERSON', drops: ['counter PIN'] },
    });
    expect(db.recipients.get(r.id)!.pinHash).not.toBeNull();
    expect(await RecipientService.update({ id: r.id, type: 'SITE', confirmDropPerson: true }, 'admin')).toMatchObject({ pinSet: false });
    expect(db.recipients.get(r.id)!.pinHash).toBeNull();
  });

  it('changes a person with nothing to lose into a machine without asking', async () => {
    const r = await worker();
    expect(await RecipientService.update({ id: r.id, type: 'MACHINE' }, 'admin')).toMatchObject({ type: 'MACHINE' });
  });
});

describe('RecipientService: Feature 20 review', () => {
  const grinder: ToolOut = { sku: 'GR-01', name: 'Angle grinder', out: 1, unit: 'each', dueOn: '2026-12-20', daysLate: 4 };
  const drill: ToolOut = { sku: 'DR-02', name: 'Drill', out: 2, unit: 'each', dueOn: '2027-01-05', daysLate: 0 };
  const cable: ToolOut = { sku: 'EX-03', name: 'Extension cable', out: 12.5, unit: 'm', dueOn: '2027-01-05', daysLate: 0 };

  it('refuses to deactivate someone with tools out until it is confirmed, naming the tools (F20-1)', async () => {
    const r = (await RecipientService.create({ name: 'Thandiwe Mabaso', type: 'WORKER' }, 'admin'))!;
    db.tools.set(r.id, [grinder, drill, cable]);
    await expect(RecipientService.update({ id: r.id, active: false }, 'admin')).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Thandiwe Mabaso still has tools out, 1 overdue: GR-01 Angle grinder (4 days late); DR-02 Drill ×2; EX-03 Extension cable 12.5 m. Check them in first, or confirm to deactivate anyway: they stay on loan to Thandiwe Mabaso until they come back.',
      details: { confirm: 'TOOLS_OUT', tools: [grinder, drill, cable] },
    });
    // Counted in the transaction, after the row is held.
    expect(db.calls).toEqual(['hold', 'count in transaction']);
    expect(db.recipients.get(r.id)!.active).toBe(true);
    await RecipientService.update({ id: r.id, active: false, confirmToolsOut: true }, 'admin');
    expect(db.recipients.get(r.id)!.active).toBe(false);
    expect(db.audit.at(-1)).toMatchObject({ action: 'UPDATE', after: expect.objectContaining({
      active: false, toolsOutAtDeactivation: [{ unit: 'each', out: 3, overdue: 1 }, { unit: 'm', out: 12.5, overdue: 0 }],
    }) });
  });

  it('reads whether they are active again under the hold, so a stale reading skips nothing (F20-1)', async () => {
    const r = (await RecipientService.create({ name: 'Already Gone', type: 'WORKER' }, 'admin'))!;
    db.recipients.set(r.id, { ...db.recipients.get(r.id)!, active: false });
    db.tools.set(r.id, [grinder]);
    // Already inactive: nothing to confirm, and no count needed.
    await RecipientService.update({ id: r.id, active: false }, 'admin');
    expect(db.calls).toEqual(['hold']);
  });

  it('counts each recipient’s tools out and overdue for every reader (F20-3)', async () => {
    const r = (await RecipientService.create({ name: 'Musa Ngcobo', type: 'CONTRACTOR' }, 'admin'))!;
    await RecipientService.create({ name: 'Forklift', type: 'MACHINE' }, 'admin');
    db.tools.set(r.id, [grinder, drill, cable]);
    const rows = await RecipientService.list({}, { store: false, counter: false });
    // Unit by unit: metres never add to counted tools.
    expect(rows.find((x) => x.name === 'Musa Ngcobo')?.toolsOut).toEqual([{ unit: 'each', out: 3, overdue: 1 }, { unit: 'm', out: 12.5, overdue: 0 }]);
    expect(rows.find((x) => x.name === 'Forklift')?.toolsOut).toEqual([]);
    // Added as decimals: 0.1 m and 0.2 m are 0.3 m exactly.
    db.tools.set(r.id, [{ ...cable, out: 0.1 }, { ...cable, out: 0.2, daysLate: 1 }]);
    expect((await RecipientService.getById(r.id)).toolsOut).toEqual([{ unit: 'm', out: 0.3, overdue: 0.2 }]);
  });

  it('shows the PIN state only to the counter, and its wrong tries and unlocks only to the store (F20-5)', async () => {
    const r = (await RecipientService.create({ name: 'Jabu Dube', type: 'WORKER' }, 'admin'))!;
    await RecipientService.setPin(r.id, '5038', 'store');
    db.recipients.set(r.id, { ...db.recipients.get(r.id)!, pinFailedTries: 2 });
    const pinKeys = ['pinSet', 'pinLocked', 'pinFailedTries', 'pinSetAt', 'pinLockedAt', 'pinUnlocks30d'];
    const keys = (o: object) => pinKeys.filter((k) => k in o);
    expect(keys((await RecipientService.list({}, { store: false, counter: false }))[0]!)).toEqual([]);
    expect(keys(await RecipientService.getById(r.id, { store: false, counter: false }))).toEqual([]);
    expect((await RecipientService.list({}, { store: false, counter: true }))[0]).toMatchObject({ pinSet: true, pinLocked: false });
    expect(keys((await RecipientService.list({}, { store: false, counter: true }))[0]!)).toEqual(['pinSet', 'pinLocked']);
    expect((await RecipientService.list({}, { store: true, counter: true }))[0]).toMatchObject({ pinFailedTries: 2, pinUnlocks30d: 0 });
  });

  it('finds a recipient by what the notes keep, such as an employee number (F20-6)', async () => {
    await RecipientService.create({ name: 'Sipho Mokoena', type: 'WORKER', notes: 'Employee 1042' }, 'admin');
    await RecipientService.create({ name: 'Lerato Nkosi', type: 'WORKER' }, 'admin');
    expect((await RecipientService.list({ q: '1042' })).map((r) => r.name)).toEqual(['Sipho Mokoena']);
    expect((await RecipientService.list({ q: 'lerato' })).map((r) => r.name)).toEqual(['Lerato Nkosi']);
  });
});
