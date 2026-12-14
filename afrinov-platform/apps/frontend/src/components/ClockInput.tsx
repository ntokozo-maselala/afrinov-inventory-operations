// A clock time typed as text (C-4): 0700 becomes 07:00 on leaving the box, and
// what isn't a time stays there to be put right. With it, the night shift
// question, and moving down the column with Tab.
import type { KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { Button } from './Button';
import { Input } from './Field';
import { readClock, type ClockCheck } from '../lib/clockTime';
import { formatDay } from '../lib/projectSchedule';

/** The next calendar day. */
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const endsText = (time: string, day: string) => `ends ${time} on ${formatDay(dayAfter(day))}`;

/** What the keys stop at: every time in, then each time out with its question, then Save. */
export type ClockStop = 'in' | 'out' | 'save';

interface Props { id?: string; value: string; onChange: (text: string) => void; label: string; stop?: 'in' | 'out'; disabled?: boolean; invalid?: boolean; describedBy?: string }

export function ClockInput({ id, value, onChange, label, stop, disabled, invalid, describedBy }: Props) {
  return (
    <Input
      id={id} className="w-24" inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM"
      value={value} onChange={(e) => onChange(e.target.value)}
      onBlur={() => { const time = readClock(value); if (time !== null && time !== value) onChange(time); }}
      disabled={disabled} invalid={invalid} aria-label={label} aria-describedby={describedBy} data-clock-stop={stop}
    />
  );
}

/** What is wrong with a row, and the button that says it is a night shift. */
export function ClockProblem({ check, day, name, stop, onNight }: { check: Extract<ClockCheck, { ok: false }>; day: string; name: string; stop?: 'out'; onNight: () => void }) {
  return (
    <div>
      <span className="text-danger-700">{check.problem}</span>
      {check.night && <div className="mt-1"><Button size="sm" onClick={onNight} data-clock-stop={stop} aria-label={`Night shift, ${name}, ${endsText(check.night, day)}`}>Night shift, {endsText(check.night, day)}</Button></div>}
    </div>
  );
}

/** "Night shift, ends 02:00 on 08 Dec 2026". */
export const nightText = (out: string, day: string) => `Night shift, ${endsText(out, day)}`;

/**
 * Tab down the Time in column, then the Time out column, then to Save;
 * Shift+Tab back. Done on the key, so the page keeps its own order for
 * screen readers. Goes on what holds the boxes and Save.
 */
export function tabDownClocks(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
  const from = e.target as HTMLElement;
  const holder = e.currentTarget;
  if (!from.dataset['clockStop']) return;
  const next = () => {
    const all = [...holder.querySelectorAll<HTMLElement>('[data-clock-stop]:not(:disabled)')];
    const order = (['in', 'out', 'save'] as ClockStop[]).flatMap((s) => all.filter((x) => x.dataset['clockStop'] === s));
    return order[order.indexOf(from) + (e.shiftKey ? -1 : 1)];
  };
  // At either end the browser goes on as usual.
  if (!next()) return;
  e.preventDefault();
  // Left first, so the question its time may raise is there to stop at.
  flushSync(() => from.blur());
  const to = next();
  to?.focus();
  if (to instanceof HTMLInputElement) to.select();
}
