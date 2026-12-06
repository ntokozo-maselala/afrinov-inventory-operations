// Signing the Quality Control Plan in force in the system (ADR-061): each step
// is cleared column by column, A by the Workshop Manager, B by the Quality
// Engineer, C by the client's person, and only in a column that has a check
// (H, W, R, V, S or C). The printed plan shows each signer's initials, and the
// progress figure counts the clearances given against those asked for.
import type { QualityCheck, QualityParty } from '@prisma/client';

export const PARTIES: QualityParty[] = ['A', 'B', 'C'];

/** The step's column each party clears. */
export const PARTY_COLUMN = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' } as const satisfies Record<QualityParty, string>;

/** Who clears each column, by role (Admin only by holding it, as with approvals). */
export const PARTY_ROLE = { A: 'WORKSHOP_MANAGER', B: 'QUALITY_ENGINEER', C: 'CLIENT' } as const satisfies Record<QualityParty, string>;

export const PARTY_LABEL = { A: 'Afrinov Workshop', B: 'Afrinov Quality Engineer', C: 'Client' } as const satisfies Record<QualityParty, string>;

type Checks = { workshopCheck: QualityCheck | null; qualityCheck: QualityCheck | null; clientCheck: QualityCheck | null };

/** The columns of a step that ask for a clearance: those with a check. */
export function partiesOf(step: Checks): QualityParty[] {
  return PARTIES.filter((p) => step[PARTY_COLUMN[p]] !== null);
}

/** Clearances given against those asked for, over the plan's steps. */
export function progressOf(steps: Array<Checks & { signOffs: Array<{ party: QualityParty }> }>): { cleared: number; required: number } {
  let required = 0;
  let cleared = 0;
  for (const s of steps) {
    for (const p of partiesOf(s)) {
      required += 1;
      if (s.signOffs.some((o) => o.party === p)) cleared += 1;
    }
  }
  return { cleared, required };
}

/** "Precious Mahlangu" → "PM", "M. Khoza" → "MK": as the paper plan's clearance columns are initialled. */
export function initialsOf(name: string): string {
  // A hyphenated name is initialled in full: "Mary-Jane Khoza" → "MJK".
  const words = name.replace(/[^\p{L}\s'-]/gu, ' ').split(/[\s-]+/).filter(Boolean);
  if (words.length === 0) return '';
  return words.map((w) => w[0]!.toUpperCase()).join('').slice(0, 4);
}
