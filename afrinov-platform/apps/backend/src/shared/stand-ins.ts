// Who does a duty, and who stands in for it (ADR-090).
//
// A duty is the job of one role (the usual one) that some other roles may do
// in its place. Holding the role is enough: nobody has to be marked away first,
// and whoever stands in is recorded as standing in, so reports show how often
// it happens. Holding the usual role wins: someone with both is never counted
// as standing in.
//
// Every role check that has a stand-in reads it from DUTIES, so the list of who
// covers whom is in one place. The rules that keep two people involved (nobody
// approves what they raised, two signatures from two people) are not here:
// they belong to each duty's own service and apply to stand-ins as to anyone.
import type { RoleName } from '@prisma/client';

export interface Duty {
  /** The role whose job it is. */
  readonly usual: RoleName;
  /** The roles that may do it in its place. */
  readonly standIns: readonly RoleName[];
}

export const DUTIES = {
  /** Approving project material before it leaves the store (ADR-043). */
  approveProjectIssue: { usual: 'WORKSHOP_MANAGER', standIns: ['DIRECTOR'] },
  /** Approving a working day or a job card, or sending one back (ADR-060, ADR-073). */
  approveTime: { usual: 'WORKSHOP_MANAGER', standIns: ['DIRECTOR'] },
  /** A project order's first signature. The Director may stand in (ADR-092), never also giving the second. */
  signProjectOrder: { usual: 'PROCUREMENT_MANAGER', standIns: ['CEO', 'WORKSHOP_MANAGER', 'DIRECTOR'] },
  /** A project order's second signature, from the Director's threshold up. */
  countersignProjectOrder: { usual: 'DIRECTOR', standIns: ['CEO', 'WORKSHOP_MANAGER'] },
  /** A Stores order's one signature; the Director may stand in (ADR-092). */
  signStoresOrder: { usual: 'PROCUREMENT_MANAGER', standIns: ['WORKSHOP_MANAGER', 'DIRECTOR'] },
  /** Quality's work: the Quality Engineer's role checks in Quality, the Director standing in (ADR-094). */
  qualityEngineer: { usual: 'QUALITY_ENGINEER', standIns: ['DIRECTOR'] },
  /** The Workshop Manager's role checks in Quality (approving a plan, column A, a report's approval, a concession's release), the Director standing in (ADR-094). */
  workshopForQuality: { usual: 'WORKSHOP_MANAGER', standIns: ['DIRECTOR'] },
  /** Raising a record of Quality's (a COC, a concession, an inspection report or a test) and entering it: the Workshop Manager or the Director standing in, "for Quality" (ADR-094). */
  raiseQualityRecord: { usual: 'QUALITY_ENGINEER', standIns: ['WORKSHOP_MANAGER', 'DIRECTOR'] },
} as const satisfies Record<string, Duty>;

export interface Acting {
  /** True when they do it in the usual role's place. */
  standIn: boolean;
}

/** How someone with these roles does this duty, or null when they may not. */
export function actingAs(duty: Duty, roles: readonly string[]): Acting | null {
  if (roles.includes(duty.usual)) return { standIn: false };
  if (duty.standIns.some((r) => roles.includes(r))) return { standIn: true };
  return null;
}

/** Whether someone with these roles may do this duty, usually or standing in. */
export const mayDo = (duty: Duty, roles: readonly string[]): boolean => actingAs(duty, roles) !== null;

/** Every role that may do this duty, the usual one first. */
export const holdersOf = (duty: Duty): RoleName[] => [duty.usual, ...duty.standIns];
