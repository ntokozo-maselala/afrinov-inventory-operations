// What an issue slip as a whole says, for the page and its downloads alike.
import type { IssueSlip } from '../api/types';

/** Every line of the slip reversed: there is nothing to confirm (F17-6). */
export const allReversed = (s: Pick<IssueSlip, 'lines'>): boolean => s.lines.length > 0 && s.lines.every((l) => !!l.reversedById);
