// A Quality Control Plan's steps: how they are numbered, and how a step is
// known again on the next revision. Steps are signed on paper (ADR-055), so the
// system keeps no record of which are cleared.

export const stepNumber = (s: { stageNo: number; position: number }) => `${s.stageNo}.${s.position}`;

/** The steps' identity across revisions: the same stage and description. */
export function sameStepKey(s: { stageName: string; description: string }): string {
  return `${s.stageName.trim().toLowerCase()}|${s.description.trim().toLowerCase()}`;
}
