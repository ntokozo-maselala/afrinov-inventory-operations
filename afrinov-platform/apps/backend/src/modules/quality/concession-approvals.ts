// A concession approved on screen (ADR-062, superseding ADR-058's paper): the
// rows of FORM-AFRI-QAS-003, each given by a click and printed as the name,
// "Approved" and the date.
// - QUALITY: a Quality Engineer.
// - ENGINEERING: a second Quality Engineer, never the one who gave QUALITY.
// - REQUESTER: whoever raised the concession inside Afrinov, always: a Quality
//   Engineer (ADR-069; one raised by the Workshop Manager before keeps theirs).
// - RELEASE (the form's "Afrinov" row): the Workshop Manager, once the three
//   rows above are given; it approves the concession.
// Quality, Engineering or the release may instead reject it, with reasons,
// which ends it. The approvals live in the record's fields; each is also an
// event of the record.

export const CONCESSION_ROWS = ['QUALITY', 'ENGINEERING', 'REQUESTER', 'RELEASE'] as const;
export type ConcessionRow = (typeof CONCESSION_ROWS)[number];
/** The rows a refusal may come from: the requester withdraws instead. */
export const REJECTING_ROWS: ConcessionRow[] = ['QUALITY', 'ENGINEERING', 'RELEASE'];

export const ROW_LABEL: Record<ConcessionRow, string> = {
  QUALITY: 'Afrinov (Quality)', ENGINEERING: 'Afrinov (Engineering)', REQUESTER: 'the requester', RELEASE: 'the Workshop Manager (release)',
};

export interface Approval { byId: string; by: string; at: string }
export interface Rejection extends Approval { as: ConcessionRow; reasons: string }
export type Approvals = Partial<Record<ConcessionRow, Approval>>;

/** The approvals kept on a concession's fields. */
export function approvalsOf(fields: unknown): Approvals {
  const a = (fields as { approvals?: unknown } | null)?.approvals;
  return a && typeof a === 'object' ? (a as Approvals) : {};
}

export function rejectionOf(fields: unknown): Rejection | null {
  const r = (fields as { rejection?: unknown } | null)?.rejection;
  return r && typeof r === 'object' ? (r as Rejection) : null;
}

type Concession = { createdById: string; status: string; fields: unknown };

/**
 * Why this person can't give this row now, or null when they can. Roles are the person's roles; Admin only by
 * holding the role, as with plan approvals.
 */
export function whyNot(row: ConcessionRow, c: Concession, actorId: string, roles: string[]): string | null {
  if (c.status !== 'PENDING') return `It is ${c.status.toLowerCase()}.`;
  const given = approvalsOf(c.fields);
  if (given[row]) return `${ROW_LABEL[row]} has already approved it (${given[row]!.by}).`;
  const qe = roles.includes('QUALITY_ENGINEER');
  switch (row) {
    case 'QUALITY':
      if (!qe) return 'The Quality approval is a Quality Engineer\'s, or the Director\'s standing in.';
      if (given.ENGINEERING?.byId === actorId) return 'You gave the Engineering approval: Quality is approved by a second Quality Engineer.';
      return null;
    case 'ENGINEERING':
      if (!qe) return 'The Engineering approval is a Quality Engineer\'s, or the Director\'s standing in.';
      if (given.QUALITY?.byId === actorId) return 'You gave the Quality approval: Engineering is approved by a second Quality Engineer.';
      return null;
    case 'REQUESTER':
      return c.createdById === actorId ? null : 'The requester\'s approval is given by whoever raised the concession.';
    case 'RELEASE':
      if (!roles.includes('WORKSHOP_MANAGER')) return 'The release is the Workshop Manager\'s, or the Director\'s standing in.';
      // ADR-094: nobody releases what they raised or approved; one the Workshop Manager raised is released by the Director.
      if (c.createdById === actorId) return 'You raised it: it is released by someone else (the Director, when the Workshop Manager raised it).';
      if (given.QUALITY?.byId === actorId || given.ENGINEERING?.byId === actorId) return 'You approved it for Quality or Engineering: it is released by someone else.';
      if (!given.QUALITY || !given.ENGINEERING || !given.REQUESTER) return 'The Workshop Manager releases it once Quality, Engineering and the requester have approved.';
      return null;
  }
}

/** The rows this person may approve now. */
export function rowsFor(c: Concession, actorId: string, roles: string[]): ConcessionRow[] {
  return CONCESSION_ROWS.filter((row) => whyNot(row, c, actorId, roles) === null);
}

/** Why this person can't reject it as this row, or null when they can: the row's own person, before it is given. */
export function whyNotReject(row: ConcessionRow, c: Concession, actorId: string, roles: string[]): string | null {
  if (!REJECTING_ROWS.includes(row)) return 'The requester withdraws a concession rather than rejecting it.';
  if (c.status !== 'PENDING') return `It is ${c.status.toLowerCase()}.`;
  if (approvalsOf(c.fields)[row]) return `${ROW_LABEL[row]} has already approved it.`;
  if (row === 'RELEASE' ? !roles.includes('WORKSHOP_MANAGER') : !roles.includes('QUALITY_ENGINEER')) {
    return row === 'RELEASE' ? 'The Workshop Manager rejects it at release.' : 'A Quality Engineer rejects it at Quality or Engineering.';
  }
  // ADR-094: whoever raised it withdraws it, and doesn't reject it at release.
  if (row === 'RELEASE' && c.createdById === actorId) return 'You raised it: withdraw it rather than rejecting it at release.';
  return null;
}
