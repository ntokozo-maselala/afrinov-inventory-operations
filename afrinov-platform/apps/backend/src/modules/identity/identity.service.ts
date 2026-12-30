import bcrypt from 'bcryptjs';
import { Prisma, type Role } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { ACCOUNT_THROTTLED_MESSAGE, loginThrottle } from './login-throttle.js';
import { recordSignIn, type SignInContext } from './sign-in-log.js';

export const AuthService = {
  async hashPassword(plain: string): Promise<string> {
    // bcrypt work factor. 10 is the OWASP 2023 minimum floor; 12 is used here as a
    // stronger default. bcrypt embeds the cost in the hash, so existing hashes
    // (cost 10) still verify; new hashes are written at cost 12.
    return bcrypt.hash(plain, 12);
  },

  async verifyPassword(plain: string, hash: string): Promise<boolean> {
    return bcrypt.compare(plain, hash);
  },

  /**
   * Each attempt goes on the sign-in log (system audit F3): signed in, failed
   * or throttled, with where it came from.
   */
  async login(email: string, password: string, from: SignInContext & { onLogError?: (err: Error) => void } = {}) {
    const log = (userId: string | null, outcome: 'SIGN_IN' | 'FAILED' | 'THROTTLED') =>
      recordSignIn({ userId, email, outcome, ip: from.ip, userAgent: from.userAgent }, from.onLogError);
    // Counted per account as well as per address (system audit F4).
    if (loginThrottle.isBlocked(email)) {
      const known = await prisma.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true } });
      await log(known?.id ?? null, 'THROTTLED');
      throw Errors.rateLimited(ACCOUNT_THROTTLED_MESSAGE);
    }
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: SESSION_USER_INCLUDE,
    });
    if (!user || !user.active) {
      loginThrottle.recordFailure(email);
      await log(user?.id ?? null, 'FAILED');
      throw Errors.unauthenticated('Invalid credentials');
    }
    const ok = await this.verifyPassword(password, user.passwordHash);
    if (!ok) {
      loginThrottle.recordFailure(email);
      await log(user.id, 'FAILED');
      throw Errors.unauthenticated('Invalid credentials');
    }
    loginThrottle.clear(email);
    await log(user.id, 'SIGN_IN');
    return toSessionUser(user);
  },

  /**
   * A person changes their own password (ADR-036): the current one first, then
   * a new one that differs from it. Clears a temporary password, and ends every
   * other sign-in, since those began before the change. Logged, never the
   * password itself.
   */
  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<SessionUser> {
    const user = await prisma.user.findUnique({ where: { id: userId }, include: SESSION_USER_INCLUDE });
    if (!user || !user.active) throw Errors.unauthenticated();
    if (!(await this.verifyPassword(currentPassword, user.passwordHash))) {
      throw Errors.validation('Your current password is not right.', { fieldErrors: { currentPassword: ['Your current password is not right.'] } });
    }
    if (await this.verifyPassword(newPassword, user.passwordHash)) {
      throw Errors.validation('Choose a password you are not using now.', { fieldErrors: { newPassword: ['Choose a password you are not using now.'] } });
    }
    const passwordHash = await this.hashPassword(newPassword);
    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.user.update({
        where: { id: userId },
        data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date() },
        include: SESSION_USER_INCLUDE,
      });
      await tx.auditLogEntry.create({
        data: { actorId: userId, action: 'PASSWORD_CHANGE', entityType: 'User', entityId: userId, after: { temporaryCleared: user.mustChangePassword } },
      });
      return row;
    });
    loginThrottle.clear(user.email);
    return toSessionUser(updated);
  },

  /**
   * The signed-in person as they are now, to renew their token (ADR-035):
   * a role granted or taken away since sign-in shows in the new token. Null
   * when the account no longer exists or has been deactivated.
   */
  async sessionUser(id: string): Promise<SessionUser | null> {
    const user = await prisma.user.findUnique({ where: { id }, include: SESSION_USER_INCLUDE });
    return user?.active ? toSessionUser(user) : null;
  },
};

const SESSION_USER_INCLUDE = { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } } as const;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  active: boolean;
  /** Signed in with an Admin's temporary password: the screens ask for a new one first (ADR-036). */
  mustChangePassword: boolean;
  roles: string[];
  permissions: string[];
}

function toSessionUser(user: {
  id: string; email: string; name: string; active: boolean; mustChangePassword?: boolean;
  roles: { role: { name: string; permissions: { permission: { code: string } }[] } }[];
}): SessionUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    active: user.active,
    mustChangePassword: user.mustChangePassword === true,
    roles: user.roles.map((r) => r.role.name),
    // What the roles grant, as the server checks it, so the screens can
    // follow a grant that isn't in their own role table (Qodo, PR #151).
    permissions: [...new Set(user.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code)))].sort(),
  };
}

export interface CreateUserInput {
  email: string;
  name: string;
  password: string;
  roleNames: string[];
  /** Printed beside their name on the plans they sign (ADR-061). */
  phone?: string | null;
  /** For a client's person: the projects whose plans they see and sign (ADR-061). */
  clientProjects?: string[];
  /**
   * The password is a starting one, chosen by the Admin: the person chooses
   * their own at first sign-in (ADR-036). On unless false is given.
   */
  mustChangePassword?: boolean;
}

export interface UpdateUserInput {
  id: string;
  name?: string;
  active?: boolean;
  roleNames?: string[];
  /** Printed beside their name on the plans they sign (ADR-061); null clears it. */
  phone?: string | null;
  /** For a client's person: the projects whose plans they see and sign (ADR-061). */
  clientProjects?: string[];
}

/**
 * A client's person holds the CLIENT role alone (the client fence keys on it), and only they are given projects
 * (ADR-061). The projects must exist. Returns the phone as kept, trimmed or null.
 */
async function checkClientAndPhone(roleNames: string[], clientProjects: string[] | undefined, phone: string | null | undefined, db: Prisma.TransactionClient | typeof prisma, projectsHeld = 0) {
  const client = roleNames.includes('CLIENT');
  if (client && roleNames.length > 1) throw Errors.validation('A client account holds the Client role alone.');
  // A client's person signs in only for the projects given: one with none could do nothing.
  if (client && (clientProjects !== undefined ? clientProjects.length === 0 : projectsHeld === 0)) throw Errors.validation('Give a client account at least one project.');
  if (!client && clientProjects && clientProjects.length > 0) throw Errors.validation('Only a client account is given projects.');
  if (clientProjects && clientProjects.length > 0) {
    const found = await db.project.count({ where: { projectNumber: { in: clientProjects } } });
    if (found !== new Set(clientProjects).size) throw Errors.validation('One or more of the projects given were not found');
  }
  if (phone === undefined) return undefined;
  const t = phone?.trim() ?? '';
  if (t.length > 30) throw Errors.validation('A telephone number is at most 30 characters');
  return t.length > 0 ? t : null;
}

/**
 * The fields of a user the user-management answers (/users) carry: never the
 * password hash, nor the sign-in bookkeeping (when the password changed, the
 * sign-out cut-off). list, getById and update all select these (AUD-006: the
 * update once re-read the whole row and sent its passwordHash back). Sign-in
 * answers go through toSessionUser instead, which builds its own fields.
 */
export const USER_FIELDS = {
  id: true,
  email: true,
  name: true,
  active: true,
  mustChangePassword: true,
  createdAt: true,
  phone: true,
  roles: { include: { role: true } },
  clientProjects: { select: { projectNumber: true }, orderBy: { projectNumber: 'asc' } },
} satisfies Prisma.UserSelect;

/**
 * An account a recipient may be linked to (F20-7): a person at the counter,
 * holding a workshop or office role and neither Admin (the system's own
 * accounts and IT) nor Client (a client's person). The picker lists these and
 * linking checks it (RecipientService).
 */
export const LINKABLE_ACCOUNT = {
  roles: { some: { role: { name: { notIn: ['ADMIN', 'CLIENT'] } } }, none: { role: { name: { in: ['ADMIN', 'CLIENT'] } } } },
} satisfies Prisma.UserWhereInput;

export const UserService = {
  async list() {
    return prisma.user.findMany({
      select: USER_FIELDS,
      orderBy: { name: 'asc' },
    });
  },
  /**
   * Active accounts, by name. For a recipient's User account (F20-7), only
   * those that may be linked (LINKABLE_ACCOUNT) and not linked to another
   * recipient, and active. The account already linked to this recipient is
   * listed too, whatever its roles and even if inactive, so the form shows
   * what is saved.
   */
  async listForLookup(forRecipient?: string) {
    const where: Prisma.UserWhereInput = forRecipient
      ? {
        OR: [
          ...(forRecipient !== 'new' ? [{ recipient: { is: { id: forRecipient } } }] : []),
          { active: true, recipient: { is: null }, ...LINKABLE_ACCOUNT },
        ],
      }
      : { active: true };
    return prisma.user.findMany({
      where,
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  },
  async getById(id: string) {
    const u = await prisma.user.findUnique({
      where: { id },
      select: USER_FIELDS,
    });
    if (!u) throw Errors.notFound('User');
    return u;
  },
  async create(input: CreateUserInput, actorId: string) {
    const existing = await prisma.user.findUnique({ where: { email: input.email.toLowerCase() } });
    if (existing) throw Errors.conflict('Email already in use');
    const hash = await AuthService.hashPassword(input.password);
    const roles = await prisma.role.findMany({ where: { name: { in: input.roleNames as Role['name'][] } } });
    if (roles.length !== input.roleNames.length) throw Errors.validation('One or more roles not found');
    const phone = await checkClientAndPhone(input.roleNames, input.clientProjects, input.phone, prisma);

    // The user row and its audit record commit together or not at all. An
    // audit write that failed on its own would otherwise leave an
    // administrative change with no trace of who made it.
    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: input.email.toLowerCase(),
          name: input.name,
          passwordHash: hash,
          mustChangePassword: input.mustChangePassword !== false,
          passwordChangedAt: new Date(),
          phone: phone ?? null,
          roles: { create: roles.map((r) => ({ roleId: r.id })) },
        },
      });
      if (input.clientProjects?.length) {
        await tx.clientProjectAccess.createMany({ data: [...new Set(input.clientProjects)].map((projectNumber) => ({ userId: user.id, projectNumber, grantedById: actorId })) });
      }
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'CREATE',
          entityType: 'User',
          entityId: user.id,
          after: { email: user.email, name: user.name, roles: input.roleNames, mustChangePassword: input.mustChangePassword !== false, phone: phone ?? null, clientProjects: [...new Set(input.clientProjects ?? [])] } as Prisma.InputJsonValue,
        },
      });
      return user;
    });
    return { id: created.id, email: created.email, name: created.name };
  },
  async update(input: UpdateUserInput, actorId: string) {
    const before = await prisma.user.findUnique({
      where: { id: input.id },
      include: { roles: { include: { role: true } }, clientProjects: { select: { projectNumber: true } } },
    });
    if (!before) throw Errors.notFound('User');
    // Nobody locks themselves out (system audit F2): another Admin does it.
    if (input.id === actorId) {
      if (input.active === false) throw Errors.invalidState('You can\'t deactivate your own account. Ask another Admin.');
      const wasAdmin = before.roles.some((r) => r.role.name === 'ADMIN');
      if (wasAdmin && input.roleNames !== undefined && !input.roleNames.includes('ADMIN')) {
        throw Errors.invalidState('You can\'t take away your own Admin role. Ask another Admin.');
      }
    }

    const data: Prisma.UserUpdateInput = {};
    if (input.name !== undefined) data.name = input.name;
    if (input.active !== undefined) data.active = input.active;
    const rolesAfter = input.roleNames ?? before.roles.map((r) => r.role.name as string);
    const phone = await checkClientAndPhone(rolesAfter, input.clientProjects, input.phone, prisma, (before.clientProjects ?? []).length);
    if (phone !== undefined) data.phone = phone;
    // No longer a client's person: the projects they were given go too. Untouched when no client is involved.
    const hadProjects = (before.clientProjects ?? []).length > 0;
    const projectsAfter = !rolesAfter.includes('CLIENT') ? (hadProjects ? [] : undefined) : input.clientProjects;

    let nextRoles: Role[] | undefined;
    if (input.roleNames !== undefined) {
      nextRoles = await prisma.role.findMany({ where: { name: { in: input.roleNames as Role['name'][] } } });
      if (nextRoles.length !== input.roleNames.length) throw Errors.validation('One or more roles not found');
    }

    // The role/permission change and its audit record share one transaction, so
    // an administrative change can never commit without the history entry that
    // explains it (AUD-01).
    const updated = await prisma.$transaction(async (tx) => {
      // Changes to accounts take turns, so two Admins removing each other at
      // once can't both see the other still there.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('afrinov:admins'))`;
      // What this change replaces, read under the lock: another Admin's change may have landed since `before`.
      const replaced = await tx.user.findUnique({ where: { id: input.id }, select: USER_FIELDS });
      if (!replaced) throw Errors.notFound('User');
      const adminsBefore = await countActiveAdmins(tx);
      await tx.user.update({ where: { id: input.id }, data });
      if (nextRoles !== undefined) {
        await tx.userRole.deleteMany({ where: { userId: input.id } });
        if (nextRoles.length > 0) {
          await tx.userRole.createMany({ data: nextRoles.map((r) => ({ userId: input.id, roleId: r.id })) });
        }
      }
      if (projectsAfter !== undefined) {
        await tx.clientProjectAccess.deleteMany({ where: { userId: input.id, projectNumber: { notIn: projectsAfter } } });
        // Read under the lock: another Admin may have saved the same projects meanwhile.
        const had = new Set((await tx.clientProjectAccess.findMany({ where: { userId: input.id }, select: { projectNumber: true } })).map((c) => c.projectNumber));
        const added = [...new Set(projectsAfter)].filter((p) => !had.has(p));
        if (added.length) await tx.clientProjectAccess.createMany({ data: added.map((projectNumber) => ({ userId: input.id, projectNumber, grantedById: actorId })), skipDuplicates: true });
      }
      // Someone must always be able to manage users and settings (system audit
      // F2), and once two can, two stay: one resets the other's forgotten
      // password (the owner's choice, ADR-036).
      const adminsAfter = await countActiveAdmins(tx);
      if (adminsAfter === 0) {
        throw Errors.invalidState('This would leave no active Admin. Give someone else the Admin role first.');
      }
      if (adminsBefore >= MIN_ADMINS && adminsAfter < MIN_ADMINS) {
        throw Errors.invalidState(`This would leave one active Admin, and nobody to reset their password. Give someone else the Admin role first, so ${MIN_ADMINS} remain.`);
      }
      // What is returned is what the client receives: the safe fields only.
      const fresh = await tx.user.findUnique({
        where: { id: input.id },
        select: USER_FIELDS,
      });
      if (!fresh) throw Errors.notFound('User');

      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'UPDATE',
          entityType: 'User',
          entityId: input.id,
          before: {
            name: replaced.name,
            active: replaced.active,
            roles: replaced.roles.map((r) => r.role.name),
            phone: replaced.phone ?? null,
            clientProjects: (replaced.clientProjects ?? []).map((c) => c.projectNumber),
          } as Prisma.InputJsonValue,
          after: {
            name: fresh.name,
            active: fresh.active,
            roles: fresh.roles.map((r) => r.role.name),
            phone: fresh.phone ?? null,
            clientProjects: (fresh.clientProjects ?? []).map((c) => c.projectNumber),
          } as Prisma.InputJsonValue,
        },
      });
      return fresh;
    });
    if (!updated) throw Errors.notFound('User');
    return updated;
  },

  /**
   * An Admin gives someone a temporary password (ADR-036). They must choose
   * their own at the next sign-in, and any sign-in they have now ends. Not for
   * your own account: change that with your current password.
   */
  async setTemporaryPassword(id: string, temporaryPassword: string, actorId: string) {
    if (id === actorId) throw Errors.invalidState('Change your own password from your account menu.');
    const user = await prisma.user.findUnique({ where: { id }, select: { id: true, email: true } });
    if (!user) throw Errors.notFound('User');
    const passwordHash = await AuthService.hashPassword(temporaryPassword);
    await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, mustChangePassword: true, passwordChangedAt: new Date() } });
      await tx.auditLogEntry.create({
        data: { actorId, action: 'PASSWORD_RESET', entityType: 'User', entityId: id, after: { temporary: true } },
      });
    });
    // A person locked out by wrong guesses can sign in with it straight away.
    loginThrottle.clear(user.email);
    return { id, mustChangePassword: true };
  },
};

/**
 * Active Admins kept once there are this many (ADR-036). Below it, a warning
 * shows to Admins; the system starts with one, so it can't be required then.
 */
export const MIN_ADMINS = 2;

/** Active accounts holding the Admin role. */
async function countActiveAdmins(tx: Prisma.TransactionClient): Promise<number> {
  return tx.user.count({ where: { active: true, roles: { some: { role: { name: 'ADMIN' } } } } });
}