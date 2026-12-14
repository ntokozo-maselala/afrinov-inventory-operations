// Clock times as HR types them (C-4, ADR-074): 0700, 700, 7:00 and 07:00 are
// all 07:00, and a time out before the time in is asked about, never assumed
// to be the next morning. The server checks the same and takes HH:MM alone.

/** A row as it is being typed. `night`: HR has said it ends the next morning. */
export interface ClockDraft { in: string; out: string; night: boolean }

/** "07:00" for a time typed in any of its forms, '' for a blank, null for anything else. */
export function readClock(text: string): string | null {
  const t = text.trim();
  if (!t) return '';
  const m = /^(\d{1,2}):?(\d{2})$/.exec(t);
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]!.padStart(2, '0')}:${m[2]}` : null;
}

export type ClockCheck =
  | { ok: true; in: string; out: string; night: boolean }
  /** `night`: saying it is a night shift answers it. */
  | { ok: false; box: 'in' | 'out'; problem: string; night?: string };

/** What is typed for one person, or what to put right before anything is saved. */
export function checkClock(d: ClockDraft): ClockCheck {
  const [from, to] = [readClock(d.in), readClock(d.out)];
  for (const [box, time, name] of [['in', from, 'Time in'], ['out', to, 'Time out']] as const) {
    if (time === null) return { ok: false, box, problem: `${name} isn’t a time from 00:00 to 23:59. Type it as 0700 or 07:00.` };
  }
  if (!from && to) return { ok: false, box: 'in', problem: 'There is a time out, but no time in.' };
  if (from && from === to) return { ok: false, box: 'out', problem: 'The time out is the same as the time in.' };
  const before = !!to && to! < from!;
  if (before && !d.night) return { ok: false, box: 'out', problem: 'The time out is before the time in. Fix it, or say it is a night shift.', night: to! };
  return { ok: true, in: from!, out: to!, night: before };
}

/** The row with one box changed. Another time is a new question; the same one written tidily isn't. */
export function typeClock<T extends ClockDraft>(d: T, box: 'in' | 'out', text: string): T {
  const same = readClock(text) !== null && readClock(text) === readClock(d[box]);
  return { ...d, [box]: text, night: same && d.night };
}
