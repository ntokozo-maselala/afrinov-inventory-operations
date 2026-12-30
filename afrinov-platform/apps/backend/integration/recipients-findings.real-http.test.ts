// Real-HTTP + real-database tests for the Feature 20 review of Recipients
// (F20-1 to F20-10): deactivating someone with tools out, a person made a
// machine, tools out for every reader, the Workshop Manager's trade, who sees
// what of a PIN, search by notes, the accounts a recipient may be linked to,
// a retired trade and the weak-PIN message.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, workshopManager, type TestServer } from './helpers.js';

type ErrorBody = { error: { code: string; message: string; details?: { confirm?: string; tools?: Array<{ sku: string; out: number; daysLate: number }>; drops?: string[] } } };
type Row = { id: string; name: string; toolsOut: Array<{ unit: string; out: number; overdue: number }>; labourRate?: { role: string; active: boolean } | null } & Record<string, unknown>;

const PIN_KEYS = ['pinSet', 'pinLocked', 'pinFailedTries', 'pinSetAt', 'pinLockedAt', 'pinUnlocks30d'];
const pinKeysOf = (o: object) => PIN_KEYS.filter((k) => k in o);

describe('Recipients: the Feature 20 findings over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let location: string;
  let users = 0;

  async function asRole(role: string, ...more: string[]) {
    const email = `it-${role.toLowerCase()}-rcp-${++users}-${run}@example.com`;
    const password = `${role.toLowerCase()}-${run}-pass`;
    const made = await api<{ id: string }>('POST', '/users', { email, name: `IT ${role} rcp ${users} ${run}`, password, roleNames: [role, ...more], mustChangePassword: false });
    expect(made.status).toBe(201);
    return { api: client(server.port, await login(server.port, email, password)), id: made.body.id };
  }
  const recipient = async (name: string, extra: Record<string, unknown> = {}) => {
    const res = await api<{ id: string }>('POST', '/recipients', { name: `${name} ${run}`, type: 'WORKER', ...extra });
    expect(res.status).toBe(201);
    return res.body.id;
  };
  const tool = async (sku: string) => {
    const res = await api<{ id: string }>('POST', '/materials', { sku: `IT-RF-${sku}-${run}`, name: `${sku} ${run}`, category: 'TOOLS', unitOfMeasure: 'each' });
    expect(res.status).toBe(201);
    expect((await api('POST', '/inventory-adjustments', { materialId: res.body.id, locationId: location, quantity: 2, reasonCode: 'FOUND', reasonNote: 'Recipients test' })).status).toBe(201);
    return res.body.id;
  };
  const lend = async (recipientId: string, materialId: string, quantity = 1) => {
    const out = await api<{ loanIds: string[] }>('POST', '/tools/check-out', { recipientId, lines: [{ materialId, locationId: location, quantity }] });
    expect(out.status).toBe(201);
    return out.body.loanIds[0]!;
  };
  const rowOf = async (as: ReturnType<typeof client>, id: string) => (await as<Row[]>('GET', `/recipients?q=${encodeURIComponent(run)}`)).body.find((r) => r.id === id)!;

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const made = await api<{ id: string }>('POST', '/locations', { name: `IT rcp rack ${run}`, type: 'RACK' });
    expect(made.status).toBe(201);
    location = made.body.id;
  });

  afterAll(async () => {
    await server?.close();
  });

  it('refuses to deactivate someone with tools out until it is confirmed, naming the overdue one (F20-1)', async () => {
    const worker = await recipient('IT Rcp Thandiwe');
    const grinder = await tool('GRINDER');
    const loanId = await lend(worker, grinder);
    // Past its due date.
    await prisma.inventoryTransaction.update({ where: { id: loanId }, data: { dueOn: new Date('2026-01-05T00:00:00Z') } });

    const refused = await api<ErrorBody>('PATCH', `/recipients/${worker}`, { active: false });
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(new RegExp(`still has a tool out, 1 overdue: IT-RF-GRINDER-${run} GRINDER ${run} \\(\\d+ days late\\)`));
    expect(refused.body.error.details).toMatchObject({ confirm: 'TOOLS_OUT', tools: [{ sku: `IT-RF-GRINDER-${run}`, out: 1 }] });
    expect((await prisma.recipient.findUniqueOrThrow({ where: { id: worker } })).active).toBe(true);

    expect((await api('PATCH', `/recipients/${worker}`, { active: false, confirmToolsOut: true })).status).toBe(200);
    expect((await prisma.recipient.findUniqueOrThrow({ where: { id: worker } })).active).toBe(false);
    const audit = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'Recipient', entityId: worker, action: 'UPDATE' }, orderBy: { createdAt: 'desc' } });
    expect(audit.after).toMatchObject({ active: false, toolsOutAtDeactivation: [{ unit: 'each', out: 1, overdue: 1 }] });
    // The tool can still come back.
    expect((await api('POST', '/tools/check-in', { lines: [{ loanId, quantity: 1, condition: 'GOOD' }] })).status).toBe(201);
  });

  it('makes a deactivation wait while a loan to the person is being made (F20-1)', async () => {
    const worker = await recipient('IT Rcp Waits');
    let answered = false;
    await prisma.$transaction(async (tx) => {
      // As a check-out holds the row (checkRecipientActive).
      await tx.$executeRaw`SELECT 1 FROM recipients WHERE id = ${worker} FOR SHARE`;
      const pending = api('PATCH', `/recipients/${worker}`, { active: false }).then((r) => { answered = true; return r; });
      await new Promise((r) => setTimeout(r, 400));
      expect(answered).toBe(false);
      void pending;
    });
    await expect.poll(() => answered, { timeout: 5_000 }).toBe(true);
    expect((await prisma.recipient.findUniqueOrThrow({ where: { id: worker } })).active).toBe(false);
  });

  it('asks before a person with a PIN and a trade is made a machine (F20-2)', async () => {
    const rate = await prisma.labourRate.findFirstOrThrow({ where: { active: true }, orderBy: { role: 'asc' } });
    const worker = await recipient('IT Rcp Jabu', { labourRateId: rate.id });
    expect((await api('PUT', `/recipients/${worker}/pin`, { pin: '5038' })).status).toBe(200);

    const refused = await api<ErrorBody>('PATCH', `/recipients/${worker}`, { type: 'MACHINE' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.details).toEqual({ confirm: 'DROP_PERSON', drops: ['counter PIN', `trade (${rate.role})`] });
    expect(refused.body.error.message).toMatch(/won't bring them back/);
    expect((await prisma.recipient.findUniqueOrThrow({ where: { id: worker } })).type).toBe('WORKER');

    expect((await api('PATCH', `/recipients/${worker}`, { type: 'MACHINE', confirmDropPerson: true })).status).toBe(200);
    expect(await prisma.recipient.findUniqueOrThrow({ where: { id: worker } })).toMatchObject({ type: 'MACHINE', pinHash: null, labourRateId: null });
  });

  it('counts tools out for HR, and sends HR none of the PIN (F20-3, F20-5)', async () => {
    const worker = await recipient('IT Rcp Musa', { notes: `Contact ${run}` });
    const drill = await tool('DRILL');
    await lend(worker, drill, 2);
    expect((await api('PUT', `/recipients/${worker}/pin`, { pin: '6147' })).status).toBe(200);

    const hr = await asRole('HR');
    const seen = await rowOf(hr.api, worker);
    expect(seen.toolsOut).toEqual([{ unit: 'each', out: 2, overdue: 0 }]);
    expect(pinKeysOf(seen)).toEqual([]);
    expect(pinKeysOf((await hr.api<Row>('GET', `/recipients/${worker}`)).body)).toEqual([]);

    const technician = await asRole('TECHNICIAN');
    expect(pinKeysOf(await rowOf(technician.api, worker))).toEqual(['pinSet', 'pinLocked']);
    expect(pinKeysOf(await rowOf(api, worker))).toEqual(PIN_KEYS);
  });

  it('lets the Workshop Manager set a trade, answered without PIN details (F20-4, F20-5)', async () => {
    const worker = await recipient('IT Rcp Lerato');
    const rate = await prisma.labourRate.findFirstOrThrow({ where: { active: true }, orderBy: { role: 'desc' } });
    const wm = await workshopManager(server.port, api, run);
    const set = await wm<Row>('PUT', `/recipients/${worker}/trade`, { labourRateId: rate.id });
    expect(set.status).toBe(200);
    expect(set.body.labourRate).toMatchObject({ role: rate.role, active: true });
    expect(pinKeysOf(set.body)).toEqual([]);
    // Nothing else of the record.
    expect((await wm('PATCH', `/recipients/${worker}`, { notes: 'x' })).status).toBe(403);
  });

  it('finds a recipient by the notes (F20-6)', async () => {
    const worker = await recipient('IT Rcp Sipho', { notes: `Employee 1042-${run}` });
    const found = await api<Row[]>('GET', `/recipients?q=${encodeURIComponent(`1042-${run}`)}`);
    expect(found.body.map((r) => r.id)).toEqual([worker]);
  });

  it('offers only the accounts a recipient may be linked to (F20-7)', async () => {
    const linked = await asRole('TECHNICIAN');
    const free = await asRole('TECHNICIAN');
    const adminOnly = await asRole('ADMIN');
    const adminToo = await asRole('TECHNICIAN', 'ADMIN');
    const holder = await recipient('IT Rcp Linked', { userId: linked.id });

    const forNew = (await api<Array<{ id: string }>>('GET', '/users/lookup?forRecipient=new')).body.map((u) => u.id);
    expect(forNew).toContain(free.id);
    expect(forNew).not.toContain(linked.id);
    expect(forNew).not.toContain(adminOnly.id);
    expect(forNew).not.toContain(adminToo.id);
    // Linking checks the same rule, so the API can't do what the picker won't.
    for (const account of [adminOnly, adminToo]) {
      const refused = await api<ErrorBody>('POST', '/recipients', { name: `IT Rcp Admin link ${account.id} ${run}`, type: 'WORKER', userId: account.id });
      expect(refused.status).toBe(400);
      expect(refused.body.error.message).toMatch(/an Admin’s or a client’s/);
    }
    const forHolder = (await api<Array<{ id: string }>>('GET', `/users/lookup?forRecipient=${holder}`)).body.map((u) => u.id);
    expect(forHolder).toContain(linked.id);
    // Even once that account is inactive, so the form still shows what is saved.
    await prisma.user.update({ where: { id: linked.id }, data: { active: false } });
    expect((await api<Array<{ id: string }>>('GET', `/users/lookup?forRecipient=${holder}`)).body.map((u) => u.id)).toContain(linked.id);
    expect((await api<Array<{ id: string }>>('GET', '/users/lookup?forRecipient=new')).body.map((u) => u.id)).not.toContain(linked.id);
    await prisma.user.update({ where: { id: linked.id }, data: { active: true } });
    // Unchanged without it, for the other pickers.
    expect((await api<Array<{ id: string }>>('GET', '/users/lookup')).body.map((u) => u.id)).toEqual(expect.arrayContaining([linked.id, adminOnly.id]));
    expect((await api('GET', '/users/lookup?forRecipient=maybe')).status).toBe(400);
  });

  it('says a retired trade is out of use in the list (F20-9)', async () => {
    const retired = await prisma.labourRate.create({ data: { role: `IT Rigger ${run}`, hourlyRate: 100 } });
    const worker = await recipient('IT Rcp Rigger', { labourRateId: retired.id });
    await prisma.labourRate.update({ where: { id: retired.id }, data: { active: false } });
    expect((await rowOf(api, worker)).labourRate).toMatchObject({ role: `IT Rigger ${run}`, active: false });
  });

  it('names repeated pairs when it refuses an easy PIN (F20-10)', async () => {
    const worker = await recipient('IT Rcp Pairs');
    const weak = await api<ErrorBody>('PUT', `/recipients/${worker}/pin`, { pin: '343434' });
    expect(weak.status).toBe(422);
    expect(weak.body.error).toMatchObject({ code: 'WEAK_PIN', message: expect.stringContaining('a pair repeated like 1212') });
  });
});
