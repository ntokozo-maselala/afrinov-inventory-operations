// Who acts in Quality's roles (ADR-094).
//
// The Director stands in for the Quality Engineer and the Workshop Manager in every role check of Quality's, never
// for the client: column C of a plan, and a client's projects, stay with the client. The Workshop Manager also stands
// in for the Quality Engineer in raising a record of Quality's (a COC, a concession, an inspection report or a test)
// and entering it, recorded and printed as "Workshop Manager, for Quality".
//
// A role check reads the roles from `qualityRolesOf`, which adds the roles the Director stands in for, so each check
// keeps naming the usual role. Who stood in is read from the person's own roles (`ownRolesOf`). The rules that keep
// two people involved are each service's own and apply to stand-ins as to anyone: nobody approves what they raised
// or prepared, a concession's Quality and Engineering approvals are two people's, and a person signs one column of a
// plan's step.
import type { Prisma } from '@prisma/client';
import type { prisma } from '../../shared/db.js';
import { DUTIES, actingAs } from '../../shared/stand-ins.js';

type Db = Prisma.TransactionClient | typeof prisma;

/** The roles a person acts in for Quality's checks: their own, and those the Director stands in for. Never CLIENT. */
export function qualityRoles(roles: readonly string[]): string[] {
  const acting = [DUTIES.qualityEngineer, DUTIES.workshopForQuality].filter((d) => actingAs(d, roles)).map((d) => d.usual);
  return [...new Set([...roles, ...acting])];
}

/** The person's own roles, as held. */
export async function ownRolesOf(actorId: string, db: Db): Promise<string[]> {
  const user = await db.user.findUnique({ where: { id: actorId }, select: { roles: { select: { role: { select: { name: true } } } } } });
  return (user?.roles ?? []).map((r) => r.role.name);
}

/** The roles a person acts in for Quality's checks (`qualityRoles` of their own). */
export async function qualityRolesOf(actorId: string, db: Db): Promise<string[]> {
  return qualityRoles(await ownRolesOf(actorId, db));
}

/** The role a record of Quality's was raised or prepared in. */
export type RaisedAs = 'QUALITY_ENGINEER' | 'WORKSHOP_MANAGER' | 'DIRECTOR';

/**
 * The role in which someone with these own roles raises or prepares a record of Quality's, or null when they may
 * not: the Quality Engineer, else the Workshop Manager, else the Director, standing in.
 */
export function raisedAs(own: readonly string[]): RaisedAs | null {
  const acting = actingAs(DUTIES.raiseQualityRecord, own);
  if (!acting) return null;
  if (!acting.standIn) return 'QUALITY_ENGINEER';
  return own.includes('WORKSHOP_MANAGER') ? 'WORKSHOP_MANAGER' : 'DIRECTOR';
}

export const RAISED_AS_LABEL: Record<RaisedAs, string> = {
  QUALITY_ENGINEER: 'Quality Engineer',
  WORKSHOP_MANAGER: 'Workshop Manager, for Quality',
  DIRECTOR: 'Director, for Quality',
};

/** A record's `raisedAs` (or `preparedAs`) field, read back; anything else, or none, is the Quality Engineer's. */
export function raisedAsOf(value: unknown): RaisedAs {
  return value === 'WORKSHOP_MANAGER' || value === 'DIRECTOR' ? value : 'QUALITY_ENGINEER';
}

/** A name as printed on a form: with ", Workshop Manager, for Quality" (or the Director's) when they stood in. */
export function printedAs(name: string, as: unknown): string {
  const role = raisedAsOf(as);
  return role === 'QUALITY_ENGINEER' ? name : `${name}, ${RAISED_AS_LABEL[role]}`;
}

/** Whether someone with these own roles stands in for the Workshop Manager in Quality (the Director without the role). */
export function standsInForWorkshop(own: readonly string[]): boolean {
  return actingAs(DUTIES.workshopForQuality, own)?.standIn === true;
}

/** Whether someone with these own roles stands in for the Quality Engineer in Quality (the Director without the role). */
export function standsInForQuality(own: readonly string[]): boolean {
  return actingAs(DUTIES.qualityEngineer, own)?.standIn === true;
}
