import { hours, type Workload } from '../lib/jobCards';

/** What a week left out with Saturday and Sunday (Settings, Projects); nothing when they are shown or had nothing on them. */
export function HiddenDays({ from: { hidden } }: { from: Pick<Workload, 'hidden'> }) {
  if (!hidden) return null;
  return <p className="text-sm text-surface-600 mt-3">Saturday and Sunday aren’t shown. The totals count what was on them: {hours(hidden.plannedMinutes)} planned, {hours(hidden.workedMinutes)} worked, {hours(hidden.unallocatedMinutes)} unallocated.</p>;
}
