// The clocking system's "Person Authentication Record" (ADR-073): an Excel file
// with a row for every scan of everyone's face. Read in the browser, so only
// names, numbers and times go to the server.
//
// A day's time in is the first Check-In, and its time out the last Check Out or
// Overtime Out after it: the rule HR's own summary follows. Breaks and Overtime
// In are left alone.

export interface ClockFilePerson { key: string; personNo: string; name: string }
export interface Scan { person: string; day: string; time: string; kind: 'IN' | 'OUT' }
export interface ClockFile { people: ClockFilePerson[]; days: string[]; scans: Scan[] }
export interface Shift { in: string; out: string; notes: string[] }
type Saved = { in: string; out: string };

/** A night shift ends within this of its start. */
const MAX_NIGHT_MINUTES = 16 * 60;
const MAX_FILE_DAYS = 45;
const MAX_FILE_MB = 20;

export class ClockFileError extends Error {}

const tidy = (v: unknown) => (v == null ? '' : String(v).trim().replace(/\s+/g, ' '));
const letters = (v: unknown) => tidy(v).toLowerCase().replace(/[^a-z]/g, '');

/** As the server keeps them: a number alone isn't one person, nor a name. */
export const personKey = (personNo: string, name: string) => `${personNo.trim().toUpperCase()}|${tidy(name).toLowerCase()}`;

function readTime(v: unknown): { day: string; time: string; exact: string } | null {
  const exact = (v instanceof Date ? v.toISOString() : tidy(v)).replace('T', ' ').replaceAll('/', '-');
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})/.exec(exact);
  if (!m) return null;
  const [day, time] = [m[1]!, m[2]!];
  // A date or time that doesn't exist is left out, as any other row that can't be read.
  const real = new Date(`${day}T${time}:00Z`);
  return !Number.isNaN(real.getTime()) && real.toISOString().startsWith(`${day}T${time}`) ? { day, time, exact } : null;
}

/** The scans on a sheet, or null when it isn't the list of scans. */
export function readClockSheet(rows: ReadonlyArray<readonly unknown[]>): ClockFile | null {
  // Array.from fills the holes a blank cell leaves.
  const head = rows.findIndex((r) => { const h = Array.from(r, letters); return h.includes('time') && h.includes('attendancetype') && h.includes('firstname'); });
  if (head < 0) return null;
  const heads = Array.from(rows[head]!, letters);
  const cell = (row: readonly unknown[], name: string) => { const i = heads.indexOf(name); return i < 0 ? null : row[i]; };
  const people = new Map<string, ClockFilePerson>();
  const found: Array<{ scan: Scan; exact: string }> = [];
  for (const row of rows.slice(head + 1)) {
    if (letters(cell(row, 'authenticationresult')) === 'failed') continue;
    const label = letters(cell(row, 'attendancetype'));
    const kind = label === 'checkin' ? 'IN' : label === 'checkout' || label === 'overtimeout' ? 'OUT' : null;
    const name = tidy(`${tidy(cell(row, 'firstname'))} ${tidy(cell(row, 'lastname'))}`);
    const at = readTime(cell(row, 'time'));
    if (!kind || !name || !at) continue;
    const personNo = tidy(cell(row, 'personno')).toUpperCase();
    const person = personKey(personNo, name);
    if (!people.has(person)) people.set(person, { key: person, personNo, name });
    found.push({ scan: { person, day: at.day, time: at.time, kind }, exact: at.exact });
  }
  // The file lists the latest first.
  found.sort((a, b) => (a.exact < b.exact ? -1 : a.exact > b.exact ? 1 : 0));
  const scans = found.map((f) => f.scan);
  return {
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)),
    days: [...new Set(scans.map((s) => s.day))].sort(),
    scans,
  };
}

export async function readClockFile(file: File): Promise<ClockFile> {
  if (!/\.xlsx$/i.test(file.name)) throw new ClockFileError('Choose the Excel file from the clocking system, ending in .xlsx.');
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new ClockFileError(`That file is over ${MAX_FILE_MB} MB. Export fewer days at a time.`);
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(await file.arrayBuffer());
  } catch {
    throw new ClockFileError("That file couldn't be opened. Export it again from the clocking system.");
  }
  for (const sheet of book.worksheets) {
    const rows: unknown[][] = [];
    sheet.eachRow((r) => { rows.push((r.values as unknown[]).slice(1)); });
    const read = readClockSheet(rows);
    if (!read) continue;
    if (!read.scans.length) throw new ClockFileError('There are no check-ins or check-outs in that file.');
    if (read.days.length > MAX_FILE_DAYS) throw new ClockFileError(`That file covers ${read.days.length} days. Export ${MAX_FILE_DAYS} days or fewer at a time.`);
    return read;
  }
  throw new ClockFileError("This isn't the clocking system's Person Authentication Record. It needs the columns First Name, Time and Attendance Type.");
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export const dayBefore = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * One person's shifts by day, from their scans in order. `saved` is what is
 * already loaded for a day: a check-out in the morning ends the night before.
 */
export function shiftsOf(scans: readonly Scan[], saved: (day: string) => Saved | undefined): Map<string, Shift> {
  const out = new Map<string, Shift>();
  for (const day of [...new Set(scans.map((s) => s.day))].sort()) {
    const mine = scans.filter((s) => s.day === day);
    const at = mine.findIndex((s) => s.kind === 'IN');
    const before = (at < 0 ? mine : mine.slice(0, at)).at(-1);
    let orphan = '';
    if (before) {
      const prev = dayBefore(day);
      const was = out.get(prev) ?? saved(prev);
      const overnight = !!was?.in && minutes(before.time) + 1440 - minutes(was.in) <= MAX_NIGHT_MINUTES;
      if (overnight && !was.out) out.set(prev, { in: was.in, out: before.time, notes: ['Finished the next morning'] });
      else if (!overnight || was.out !== before.time) orphan = before.time;
    }
    if (at < 0) {
      if (orphan) out.set(day, { in: '', out: orphan, notes: ['No check-in'] });
      continue;
    }
    const first = mine[at]!;
    const rest = mine.slice(at + 1);
    const end = rest.filter((s) => s.kind === 'OUT').at(-1);
    const again = rest.filter((s) => s.kind === 'IN').at(-1);
    const notes: string[] = [];
    // A wrong press put right at once isn't worth a word.
    if (orphan && minutes(first.time) - minutes(orphan) > 5) notes.push(`Checked out at ${orphan}, before the first check-in`);
    if (!end || end.time === first.time) {
      notes.push(again && again.time !== first.time ? `No check-out; checked in again at ${again.time}` : 'No check-out');
      out.set(day, { in: first.time, out: '', notes });
    } else {
      if (again && minutes(again.time) - minutes(end.time) > 5) notes.push(`Checked in again at ${again.time}, after the last check-out`);
      out.set(day, { in: first.time, out: end.time, notes });
    }
  }
  return out;
}

/** Who someone in the file probably is: the one person of that name, or the only one of that first name on both sides. One name under two numbers may be two people, so HR says. */
export function suggestPerson(p: ClockFilePerson, all: readonly ClockFilePerson[], people: ReadonlyArray<{ id: string; name: string }>): string {
  const low = (s: string) => tidy(s).toLowerCase();
  const several = (list: readonly ClockFilePerson[]) => new Set(list.map((x) => personKey(x.personNo, x.name))).size > 1;
  const full = people.filter((x) => low(x.name) === low(p.name));
  if (full.length) return full.length === 1 && !several(all.filter((x) => low(x.name) === low(p.name))) ? full[0]!.id : '';
  const first = (s: string) => low(s).split(' ')[0]!;
  const same = people.filter((x) => low(x.name) === first(p.name));
  return same.length === 1 && !several(all.filter((x) => first(x.name) === first(p.name))) ? same[0]!.id : '';
}
