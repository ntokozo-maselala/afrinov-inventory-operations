// A Quality Control Plan's steps: how they are numbered, and how a step is
// known again on the next revision. Steps are signed on paper (ADR-056), so the
// system keeps no record of which are cleared.

export const stepNumber = (s: { stageNo: number; position: number }) => `${s.stageNo}.${s.position}`;

type Keyed = { id: string; stageName: string; description: string };

/**
 * Each step's identity across revisions: the same stage and description (ignoring case and outer spaces), and
 * which time that pair occurs in the plan, so two steps called the same in one stage stay two. A tuple, so no
 * text can run one field into the other.
 */
function keysOf<T extends Keyed>(steps: T[]): Array<[string, T]> {
  const seen = new Map<string, number>();
  return steps.map((s) => {
    const base = JSON.stringify([s.stageName.trim().toLowerCase(), s.description.trim().toLowerCase()]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return [`${base}#${n}`, s];
  });
}

/** The steps of one plan matched to the same steps of another, in order: each step pairs with at most one. */
export function pairSteps(from: Keyed[], to: Keyed[]): Array<{ from: string; to: string }> {
  const byKey = new Map(keysOf(from).map(([k, s]) => [k, s.id]));
  return keysOf(to).flatMap(([k, s]) => {
    const id = byKey.get(k);
    return id ? [{ from: id, to: s.id }] : [];
  });
}
