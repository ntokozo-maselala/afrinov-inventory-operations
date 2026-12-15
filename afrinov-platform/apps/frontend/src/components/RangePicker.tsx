// The dates a Job cards tab shows (ADR-074, C-6): a day, a week, a month or
// dates of one's own, with a step back and on. At most 184 days, as the server
// takes: dates typed that it wouldn't are said so here, and not asked for.
import { useId, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { Field, Input } from './Field';
import { Icon } from './Icon';
import { today } from '../lib/dates';
import { dayOf, lastThreeMonths, moveRange, rangeOf, rangeProblem, type DateRange, type RangeBy } from '../lib/range';

const BY: ReadonlyArray<[RangeBy, string]> = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['custom', 'Custom']];
const FIELD: Record<RangeBy, string> = { day: 'Day', week: 'Week of', month: 'Month of', custom: 'From' };

export function RangePicker({ value, onChange, children }: { value: DateRange; onChange: (r: DateRange) => void; children?: ReactNode }) {
  const id = useId();
  // What is typed while it can't be asked for yet: a year is typed a digit at a time.
  const [typed, setTyped] = useState<{ from: string; to: string } | null>(null);
  const custom = value.by === 'custom';
  const shown = typed ?? value;
  const problem = typed && (custom || typed.from ? rangeProblem(typed.from, typed.to) : 'Give a date.');
  const go = (r: DateRange) => { setTyped(null); onChange(r); };
  const type = (dates: { from: string; to: string }) => {
    if (rangeProblem(dates.from, dates.to)) setTyped(dates);
    else go(custom ? { by: 'custom', ...dates } : rangeOf(value.by, dates.from));
  };
  const what = value.by === 'custom' ? 'Dates' : BY.find(([by]) => by === value.by)![1];
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex gap-1" role="group" aria-label="Period">
        {BY.map(([by, label]) => (
          <Button key={by} size="sm" variant={value.by === by ? 'primary' : 'ghost'} aria-pressed={value.by === by}
            onClick={() => value.by !== by && go(by === 'custom' ? { ...value, by } : rangeOf(by, dayOf(value, today())))}>{label}</Button>
        ))}
      </div>
      <div className="flex items-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => go(moveRange(value, -1))} aria-label={`${what} before`}><Icon.ChevronLeft size={14} /></Button>
        <div className="flex flex-col sm:flex-row gap-2">
          <Field label={FIELD[value.by]} htmlFor={`${id}-from`}>
            <Input id={`${id}-from`} type="date" value={shown.from} invalid={!!problem} aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) => type({ from: e.target.value, to: custom ? shown.to : e.target.value })} />
          </Field>
          {custom && (
            <Field label="To" htmlFor={`${id}-to`}>
              <Input id={`${id}-to`} type="date" value={shown.to} invalid={!!problem} aria-describedby={problem ? `${id}-problem` : undefined} onChange={(e) => type({ from: shown.from, to: e.target.value })} />
            </Field>
          )}
        </div>
        <Button size="sm" variant="ghost" onClick={() => go(moveRange(value, 1))} aria-label={`${what} after`}><Icon.ChevronRight size={14} /></Button>
      </div>
      <Button size="sm" variant="secondary" onClick={() => go(lastThreeMonths(today()))}>Last 3 months</Button>
      {children}
      {problem && <p id={`${id}-problem`} role="alert" className="field-error basis-full">{problem} The dates before are still shown.</p>}
    </div>
  );
}
