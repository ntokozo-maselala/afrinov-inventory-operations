// Recipients: the people and places stock is issued to — workers, machines,
// client sites and contractors. Most are not users who log in. A recipient is
// deactivated rather than deleted, so issue history keeps its name.
//
// Workers and contractors may have a counter PIN to confirm what they take
// (ADR-034). Every read and audit entry goes through publicRecipient, so the
// PIN's hash never leaves the server.
import { Prisma, type RecipientType } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { PIN_PATTERN, hashPin, holdsPin, isWeakPin, publicRecipient, type PublicRecipient } from './recipient-pin.js';
import { toolsOutByRecipient, type ToolOut } from '../inventory/tool-loan.service.js';
import { LINKABLE_ACCOUNT } from '../identity/identity.service.js';
import { toDecimal } from '../../shared/decimal.js';

export const RECIPIENT_TYPES: RecipientType[] = ['WORKER', 'MACHINE', 'SITE', 'CONTRACTOR'];

export interface CreateRecipientInput {
  name: string;
  type: RecipientType;
  notes?: string;
  /** The person's user account, for a worker or contractor (system audit F5). */
  userId?: string | null;
  /** A worker's or contractor's trade: a role on the Labour rates list (ADR-060). */
  labourRateId?: string | null;
}

export interface UpdateRecipientInput {
  id: string;
  name?: string;
  type?: RecipientType;
  notes?: string | null;
  active?: boolean;
  userId?: string | null;
  labourRateId?: string | null;
  /** Deactivate even though they still have tools out (F20-1). */
  confirmToolsOut?: boolean;
  /** Make a person a machine or site even though that takes away their PIN, trade or account (F20-2). */
  confirmDropPerson?: boolean;
}

/**
 * What the reader may see of each PIN (F20-5). Whoever works the counter
 * (issues or lends) sees whether a PIN is set or locked, so the hand-over
 * knows whether to ask for it; only the store, who unlocks and resets them,
 * sees the wrong tries, the unlocks and when each was set or locked.
 */
export interface RecipientViewer {
  /** manage:recipients */
  store: boolean;
  /** manage:recipients, issue:inventory or checkout:tool */
  counter: boolean;
}

/** As much as the store sees: for tests and the service's own callers. */
export const STORE_VIEWER: RecipientViewer = { store: true, counter: true };

/**
 * The trade by name, for lists: the store doesn't see the labour rates
 * themselves. Whether it is still in use too, so a retired one is marked (F20-9).
 */
const TRADE = { labourRate: { select: { id: true, role: true, active: true } } } as const;

/** People have a trade; machines and sites don't. */
const holdsTrade = (type: RecipientType) => type === 'WORKER' || type === 'CONTRACTOR';

/** A trade must be an active role on the Labour rates list, for a person. */
async function checkTrade(labourRateId: string | null | undefined, type: RecipientType, db: Pick<Prisma.TransactionClient, 'labourRate'> = prisma): Promise<void> {
  if (!labourRateId) return;
  if (!holdsTrade(type)) throw Errors.validation('Only a worker or contractor has a trade.');
  const rate = await db.labourRate.findUnique({ where: { id: labourRateId }, select: { active: true } });
  if (!rate?.active) throw Errors.validation('Choose a trade that is on the Labour rates list and in use.');
}

const NO_PIN = { pinHash: null, pinSetAt: null, pinFailedTries: 0, pinLockedAt: null } as const;

function cleanName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  if (!trimmed) throw Errors.validation('Name is required');
  return trimmed;
}

async function assertNameFree(name: string, exceptId?: string): Promise<void> {
  const clash = await prisma.recipient.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId ? { NOT: { id: exceptId } } : {}) },
  });
  if (clash) throw Errors.conflict(`A recipient named "${clash.name}" already exists`);
}

// Two requests creating the same name at once: the unique index wins.
function rethrowNameClash(err: unknown, name: string): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002' && String(err.meta?.target ?? '').includes('user_id')) {
    throw Errors.conflict(ACCOUNT_TAKEN);
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
    throw Errors.conflict(`A recipient named "${name}" already exists`);
  }
  throw err;
}

export const ACCOUNT_TAKEN = 'That user account is already linked to another recipient.';

/**
 * The account a recipient is linked to (system audit F5): only a person, a
 * worker or contractor, and only an active account not linked already, and
 * neither an Admin's nor a client's (F20-7), as the picker offers them.
 */
async function checkAccount(userId: string, type: RecipientType, exceptId?: string): Promise<void> {
  if (!holdsPin(type)) throw Errors.validation('Only a worker or contractor is linked to a user account: a machine or site is collected for by someone else.');
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { active: true } });
  if (!user) throw Errors.notFound('User');
  if (!user.active) throw Errors.validation('That user account is inactive.');
  if (!(await prisma.user.findFirst({ where: { id: userId, ...LINKABLE_ACCOUNT }, select: { id: true } }))) {
    throw Errors.validation('That account is an Admin’s or a client’s. Link the account of the person who collects at the counter.');
  }
  const taken = await prisma.recipient.findFirst({ where: { userId, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { name: true } });
  if (taken) throw Errors.conflict(ACCOUNT_TAKEN);
}

const asJson = (r: Parameters<typeof publicRecipient>[0]) => publicRecipient(r) as unknown as Prisma.InputJsonValue;

/**
 * How many times each PIN was unlocked in the last 30 days: each unlock gives
 * more guesses, so repeated ones are shown on Recipients (edge case E6).
 */
async function unlocksOf(ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const groups = await prisma.auditLogEntry.groupBy({
    by: ['entityId'],
    where: { entityType: 'Recipient', action: 'PIN_UNLOCK', entityId: { in: ids }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
    _count: { _all: true },
  });
  return new Map(groups.map((g) => [g.entityId, g._count._all]));
}

/** A PIN change: the recipient's row is held while it happens, as a PIN check holds it. */
async function changePin(
  id: string,
  actorId: string,
  action: 'PIN_SET' | 'PIN_RESET' | 'PIN_UNLOCK',
  decide: (r: NonNullable<Awaited<ReturnType<typeof prisma.recipient.findUnique>>>) => Promise<Prisma.RecipientUpdateInput>,
  reason?: string,
) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "recipients" WHERE "id" = ${id} FOR UPDATE`;
    const before = await tx.recipient.findUnique({ where: { id }, include: TRADE });
    if (!before) throw Errors.notFound('Recipient');
    const after = await tx.recipient.update({ where: { id }, data: await decide(before), include: TRADE });
    await tx.auditLogEntry.create({
      data: {
        actorId,
        action,
        entityType: 'Recipient',
        entityId: id,
        before: asJson(before),
        after: { ...(publicRecipient(after) as unknown as Record<string, unknown>), ...(reason ? { reason } : {}) } as Prisma.InputJsonValue,
      },
    });
    return publicRecipient(after);
  });
}

/**
 * A recipient as this reader may see it (F20-5), with how many tools they
 * still have out and how many of those are overdue (F20-3).
 */
/** Tools out, added up unit by unit: a measured tool (a cable in metres) never adds to a counted one. */
export interface ToolsOutInUnit { unit: string; out: number; overdue: number }
// Added up as decimals, so 0.1 m and 0.2 m make 0.3 m, not 0.30000000000000004.
function byUnit(tools: ToolOut[]): ToolsOutInUnit[] {
  const units = new Map<string, { out: Prisma.Decimal; overdue: Prisma.Decimal }>();
  for (const t of tools) {
    const had = units.get(t.unit) ?? { out: toDecimal(0), overdue: toDecimal(0) };
    units.set(t.unit, { out: had.out.plus(t.out), overdue: t.daysLate > 0 ? had.overdue.plus(t.out) : had.overdue });
  }
  return [...units].map(([unit, { out, overdue }]) => ({ unit, out: out.toNumber(), overdue: overdue.toNumber() }));
}

function forViewer(r: PublicRecipient, pinUnlocks30d: number, tools: ToolOut[], viewer: RecipientViewer) {
  const { pinSet, pinLocked, pinFailedTries, pinSetAt, pinLockedAt, ...rest } = r;
  return {
    ...rest,
    ...(viewer.counter ? { pinSet, pinLocked } : {}),
    ...(viewer.store ? { pinFailedTries, pinSetAt, pinLockedAt, pinUnlocks30d } : {}),
    toolsOut: byUnit(tools),
  };
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How much of one tool is out: "×2" of a counted tool, "12.5 m" of a measured one. */
const amountOf = (t: ToolOut) => (t.unit === 'each' ? (t.out === 1 ? '' : ` ×${t.out}`) : ` ${t.out} ${t.unit}`);

/** "tools out, 1 overdue: GR-01 Angle grinder (4 days late); DR-02 Drill ×2", for a refusal; never units added together. */
function toolsText(tools: ToolOut[]): string {
  const late = tools.filter((t) => t.daysLate > 0).length;
  const listed = tools.map((t) => `${t.sku} ${t.name}${amountOf(t)}${t.daysLate > 0 ? ` (${plural(t.daysLate, 'day')} late)` : ''}`).join('; ');
  return `${tools.length === 1 ? 'a tool' : 'tools'} out${late > 0 ? `, ${late} overdue` : ''}: ${listed}`;
}

/** What a person loses as a machine or site, by name (F20-2). */
function personDetailsOf(r: { pinHash: string | null; userId: string | null; labourRate: { role: string } | null }): string[] {
  return [
    ...(r.pinHash ? ['counter PIN'] : []),
    ...(r.labourRate ? [`trade (${r.labourRate.role})`] : []),
    ...(r.userId ? ['user account'] : []),
  ];
}

const listOf = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

export const RecipientService = {
  async list(filter: { q?: string; type?: RecipientType; active?: boolean } = {}, viewer: RecipientViewer = STORE_VIEWER) {
    const where: Prisma.RecipientWhereInput = {};
    if (filter.type) where.type = filter.type;
    if (filter.active !== undefined) where.active = filter.active;
    // A name, or what the notes keep, such as an employee number (F20-6).
    const q = filter.q?.trim();
    if (q) where.OR = [{ name: { contains: q, mode: 'insensitive' } }, { notes: { contains: q, mode: 'insensitive' } }];
    const rows = await prisma.recipient.findMany({ where, orderBy: [{ active: 'desc' }, { name: 'asc' }], include: TRADE });
    const [unlocks, tools] = await Promise.all([
      viewer.store ? unlocksOf(rows.filter((r) => r.pinHash).map((r) => r.id)) : Promise.resolve(new Map<string, number>()),
      toolsOutByRecipient(rows.map((r) => r.id)),
    ]);
    return rows.map((r) => forViewer(publicRecipient(r), unlocks.get(r.id) ?? 0, tools.get(r.id) ?? [], viewer));
  },

  async getById(id: string, viewer: RecipientViewer = STORE_VIEWER) {
    const recipient = await prisma.recipient.findUnique({ where: { id }, include: TRADE });
    if (!recipient) throw Errors.notFound('Recipient');
    const [unlocks, tools] = await Promise.all([
      viewer.store && recipient.pinHash ? unlocksOf([recipient.id]) : Promise.resolve(new Map<string, number>()),
      toolsOutByRecipient([recipient.id]),
    ]);
    return forViewer(publicRecipient(recipient), unlocks.get(recipient.id) ?? 0, tools.get(recipient.id) ?? [], viewer);
  },

  async create(input: CreateRecipientInput, actorId: string) {
    const name = cleanName(input.name);
    await assertNameFree(name);
    if (input.userId) await checkAccount(input.userId, input.type);
    await checkTrade(input.labourRateId, input.type);
    try {
      return await prisma.$transaction(async (tx) => {
        const created = await tx.recipient.create({
          data: { name, type: input.type, notes: input.notes?.trim() || null, userId: input.userId || null, labourRateId: input.labourRateId || null },
          include: TRADE,
        });
        await tx.auditLogEntry.create({
          data: {
            actorId,
            action: 'CREATE',
            entityType: 'Recipient',
            entityId: created.id,
            after: asJson(created),
          },
        });
        return publicRecipient(created);
      });
    } catch (err) {
      rethrowNameClash(err, name);
    }
  },

  async update(input: UpdateRecipientInput, actorId: string) {
    const before = await prisma.recipient.findUnique({ where: { id: input.id }, include: TRADE });
    if (!before) throw Errors.notFound('Recipient');
    const data: Prisma.RecipientUpdateInput = {};
    if (input.name !== undefined) {
      data.name = cleanName(input.name);
      await assertNameFree(data.name, input.id);
    }
    if (input.type !== undefined) {
      // A person made a machine or site loses their PIN, trade and account, and
      // changing them back brings none of them back: said first, and confirmed (F20-2).
      const drops = holdsPin(before.type) && !holdsPin(input.type) ? personDetailsOf(before) : [];
      if (drops.length > 0 && !input.confirmDropPerson) {
        throw Errors.conflict(
          `Saving ${before.name} as a ${input.type.toLowerCase()} takes away their ${listOf(drops)}. Changing them back later won't bring ${drops.length === 1 ? 'it' : 'them'} back. Confirm to go ahead.`,
          { confirm: 'DROP_PERSON', drops },
        );
      }
      data.type = input.type;
      // A machine or site has no PIN: whoever collects for it confirms.
      if (!holdsPin(input.type)) Object.assign(data, NO_PIN);
    }
    if (input.notes !== undefined) data.notes = input.notes?.trim() || null;
    if (input.active !== undefined) data.active = input.active;
    const type = input.type ?? before.type;
    if (input.userId !== undefined && input.userId !== before.userId) {
      if (input.userId) await checkAccount(input.userId, type, input.id);
      data.user = input.userId ? { connect: { id: input.userId } } : { disconnect: true };
    }
    // A machine or site isn't a person, so it has no account.
    if (!holdsPin(type) && before.userId && input.userId === undefined) data.user = { disconnect: true };
    // Nor a trade (ADR-060).
    // Keeping the trade someone has is no change, even once that rate is out of use.
    const keepsTrade = input.labourRateId !== undefined && input.labourRateId === before.labourRateId && holdsTrade(type);
    if (input.labourRateId !== undefined && !keepsTrade) {
      await checkTrade(input.labourRateId, type);
      data.labourRate = input.labourRateId ? { connect: { id: input.labourRateId } } : { disconnect: true };
    } else if (!holdsTrade(type) && before.labourRateId) {
      data.labourRate = { disconnect: true };
    }
    try {
      return await prisma.$transaction(async (tx) => {
        // Someone who still has tools out is deactivated only once that is
        // confirmed (F20-1). The row is held first, as a loan holds it
        // (checkRecipientActive), so no tool goes out while the count is read.
        // Whether they are active is read again under the hold: the reading
        // above may be stale.
        let toolsOutAtDeactivation: ToolsOutInUnit[] | undefined;
        if (input.active === false) {
          await tx.$executeRaw`SELECT 1 FROM recipients WHERE id = ${input.id} FOR UPDATE`;
          const now = await tx.recipient.findUnique({ where: { id: input.id }, select: { active: true } });
          const tools = now?.active ? (await toolsOutByRecipient([input.id], tx)).get(input.id) ?? [] : [];
          if (tools.length > 0 && !input.confirmToolsOut) {
            throw Errors.conflict(
              `${before.name} still has ${toolsText(tools)}. Check them in first, or confirm to deactivate anyway: they stay on loan to ${before.name} until they come back.`,
              { confirm: 'TOOLS_OUT', tools },
            );
          }
          if (tools.length > 0) toolsOutAtDeactivation = byUnit(tools);
        }
        const after = await tx.recipient.update({ where: { id: input.id }, data, include: TRADE });
        await tx.auditLogEntry.create({
          data: {
            actorId,
            action: 'UPDATE',
            entityType: 'Recipient',
            entityId: input.id,
            before: asJson(before),
            after: { ...(publicRecipient(after) as unknown as Record<string, unknown>), ...(toolsOutAtDeactivation ? { toolsOutAtDeactivation } : {}) } as Prisma.InputJsonValue,
          },
        });
        return publicRecipient(after);
      });
    } catch (err) {
      rethrowNameClash(err, String(data.name ?? before.name));
    }
  },

  /**
   * A first PIN, typed by the person themselves at the counter. A PIN already
   * set is reset first, with a reason, so a store controller can't quietly
   * replace someone's PIN with one they know.
   */
  async setPin(id: string, pin: string, actorId: string) {
    if (!PIN_PATTERN.test(pin)) throw Errors.validation('A PIN is 4 to 6 digits.');
    if (isWeakPin(pin)) throw Errors.weakPin();
    const pinHash = await hashPin(pin);
    return changePin(id, actorId, 'PIN_SET', async (r) => {
      if (!holdsPin(r.type)) throw Errors.validation(`${r.name} is a ${r.type.toLowerCase()}: whoever collects for it confirms with their own PIN.`);
      if (!r.active) throw Errors.validation('Recipient is inactive');
      if (r.pinHash) throw Errors.conflict(`${r.name} already has a PIN. Reset it first.`);
      return { pinHash, pinSetAt: new Date(), pinFailedTries: 0, pinLockedAt: null };
    });
  },

  /** Clears the PIN, with a reason: forgotten, or someone else may know it. */
  async resetPin(id: string, reason: string, actorId: string) {
    return changePin(id, actorId, 'PIN_RESET', async (r) => {
      if (!r.pinHash) throw Errors.invalidState(`${r.name} has no PIN to reset.`);
      return { ...NO_PIN };
    }, reason);
  },

  /** The same PIN works again after too many wrong tries. */
  async unlockPin(id: string, actorId: string) {
    return changePin(id, actorId, 'PIN_UNLOCK', async (r) => {
      if (!r.pinLockedAt) throw Errors.invalidState(`${r.name}'s PIN is not locked.`);
      return { pinFailedTries: 0, pinLockedAt: null };
    });
  },
};
