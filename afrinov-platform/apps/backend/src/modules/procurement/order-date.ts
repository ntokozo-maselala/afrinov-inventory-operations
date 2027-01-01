/**
 * A purchase order has one delivery date (ADR-099): the order's expected
 * delivery, which every line follows. A line keeps no date of its own; one
 * written before the rule keeps its date until the order is next edited.
 */

const latest = (dates: readonly Date[]): Date | null =>
  dates.reduce<Date | null>((a, d) => (a === null || d > a ? d : a), null);

/**
 * The order's one date after a change. The latest date sent is taken, so moving
 * any one date moves them all, earlier or later. With none sent the order keeps
 * the latest it has, which settles an order whose dates differ; sending null for
 * the expected delivery, and no line's date, clears it.
 */
export function orderDateAfter(
  sent: { expected?: Date | null; lines?: ReadonlyArray<Date | null> },
  kept: { expected: Date | null; lines: ReadonlyArray<Date | null> } = { expected: null, lines: [] },
): Date | null {
  const given = [sent.expected ?? null, ...(sent.lines ?? [])].filter((d): d is Date => d !== null);
  if (given.length > 0) return latest(given);
  if (sent.expected === null) return null;
  return latest([kept.expected, ...kept.lines].filter((d): d is Date => d !== null));
}
