// Reading the clocking system's file: the people and times here are made up.
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { ClockFileError, personKey, readClockFile, readClockSheet, shiftsOf, suggestPerson, type Scan } from './clockFile';

const HEAD = ['First Name', 'Last Name', 'Person No.', 'Time', 'Authentication Result', 'Attendance Type'];
const row = (time: string, type: string, name = 'Sipho', last: string | null = 'Sample', no = 'T01', result = 'Authorization') => [name, last, no, `2026-08-13 ${time}`, result, type];
const scan = (day: string, ...list: Array<[string, 'IN' | 'OUT']>): Scan[] => list.map(([time, kind]) => ({ person: 'a', day, time, kind }));
const D = '2026-08-13';
const N = '2026-08-14';
const none = () => undefined;

describe('the clocking file', () => {
  it('reads the scans under the heading, oldest first, and leaves out failures and breaks', () => {
    const f = readClockSheet([['Person Authentication Record'], ['Operator:admin'], HEAD,
      row('22:07:20', 'Overtime Out'), row('22:07:13', 'Check Out', 'Sipho', 'Sample', 'T01', 'Failed'), row('16:01:22', 'Overtime In'), row('16:01:17', 'Check Out'),
      row('12:00:26', 'Break In'), row('06:50:00', 'Check-In', 'Lerato', null, 't02'), row('06:36:59', 'Check-In')])!;
    expect(f.people).toEqual([{ key: 'T02|lerato', personNo: 'T02', name: 'Lerato' }, { key: 'T01|sipho sample', personNo: 'T01', name: 'Sipho Sample' }]);
    expect(f.days).toEqual([D]);
    expect(f.scans.map((s) => `${s.person} ${s.time} ${s.kind}`)).toEqual(['T01|sipho sample 06:36 IN', 'T02|lerato 06:50 IN', 'T01|sipho sample 16:01 OUT', 'T01|sipho sample 22:07 OUT']);
  });

  it('keeps scans of one minute in order', () => {
    expect(readClockSheet([HEAD, row('07:52:56', 'Check-In'), row('07:52:54', 'Check Out')])!.scans.map((s) => s.kind)).toEqual(['OUT', 'IN']);
  });

  it('takes the short file too, and is not fooled by another sheet', () => {
    expect(readClockSheet([['First Name', 'Last Name', 'Person No.', 'Time', 'Attendance Type'], ['Thabo', 'Sample', '022', '2026-08-06 16:00:40', 'Check Out']])!.people[0]!.personNo).toBe('022');
    expect(readClockSheet([['Employee Name', 'Person No.', 'Date', 'Clock In', 'Clock Out'], ['Thabo', 22]])).toBeNull();
  });

  it('opens a workbook, and says what is wrong with one it cannot read', async () => {
    const workbook = async (rows: unknown[][]) => { const b = new ExcelJS.Workbook(); b.addWorksheet('Scans').addRows(rows); return (await b.xlsx.writeBuffer()) as unknown as ArrayBuffer; };
    const file = (name: string, buf: ArrayBuffer) => ({ name, arrayBuffer: async () => buf }) as unknown as File;
    const good = await workbook([['Person Authentication Record'], [null, ...HEAD], [null, ...row('07:00:01', 'Check-In')]]);
    expect((await readClockFile(file('a.xlsx', good))).scans).toHaveLength(1);
    await expect(readClockFile(file('a.csv', good))).rejects.toBeInstanceOf(ClockFileError);
    await expect(readClockFile(file('a.xlsx', new ArrayBuffer(4)))).rejects.toThrow(/couldn't be opened/);
    await expect(readClockFile(file('a.xlsx', await workbook([['Hello']])))).rejects.toThrow(/isn't the clocking/);
    await expect(readClockFile(file('a.xlsx', await workbook([HEAD])))).rejects.toThrow(/no check-ins/);
  });

  it('leaves out a date or time that does not exist, and refuses a file too big to open', async () => {
    const at = (v: string) => readClockSheet([HEAD, ['Sipho', 'Sample', 'T01', v, 'Authorization', 'Check-In']])!.scans.length;
    expect(['2026-08-13 07:00:00', '2026-02-30 07:00:00', '2026-08-13 25:00:00', '2026-08-13 07:60:00'].map(at)).toEqual([1, 0, 0, 0]);
    await expect(readClockFile({ name: 'a.xlsx', size: 21 * 1024 * 1024 } as File)).rejects.toThrow(/over 20 MB/);
  });

  it('one number on two names is two people', () => {
    expect(personKey('afri01', 'Carol  Sample')).toBe('AFRI01|carol sample');
    expect(personKey('AFRI01', 'Andrew Sample')).not.toBe(personKey('AFRI01', 'Carol Sample'));
  });
});

describe('shifts', () => {
  it('run from the first check-in to the last check-out', () => {
    expect(shiftsOf(scan(D, ['06:27', 'IN'], ['16:01', 'OUT'], ['22:06', 'OUT']), none).get(D)).toEqual({ in: '06:27', out: '22:06', notes: [] });
    expect(shiftsOf(scan(D, ['07:52', 'OUT'], ['07:52', 'IN'], ['16:46', 'OUT']), none).get(D), 'a wrong press').toEqual({ in: '07:52', out: '16:46', notes: [] });
  });

  it('say what is missing or odd', () => {
    expect(shiftsOf(scan(D, ['22:10', 'OUT']), none).get(D)).toEqual({ in: '', out: '22:10', notes: ['No check-in'] });
    expect(shiftsOf(scan(D, ['07:17', 'IN'], ['20:22', 'IN']), none).get(D)).toEqual({ in: '07:17', out: '', notes: ['No check-out; checked in again at 20:22'] });
    expect(shiftsOf(scan(D, ['08:44', 'IN'], ['09:21', 'OUT'], ['09:44', 'IN']), none).get(D)!.notes).toEqual(['Checked in again at 09:44, after the last check-out']);
    expect(shiftsOf(scan(D, ['03:55', 'OUT'], ['18:07', 'IN'], ['22:41', 'OUT']), none).get(D)).toEqual({ in: '18:07', out: '22:41', notes: ['Checked out at 03:55, before the first check-in'] });
  });

  it('end a night shift on the day it began, in one file or over two', () => {
    const night = shiftsOf([...scan(D, ['18:07', 'IN']), ...scan(N, ['03:55', 'OUT'], ['18:00', 'IN'], ['23:00', 'OUT'])], none);
    expect(night.get(D)).toEqual({ in: '18:07', out: '03:55', notes: ['Finished the next morning'] });
    expect(night.get(N)).toEqual({ in: '18:00', out: '23:00', notes: [] });
    const morning = scan(N, ['03:55', 'OUT']);
    expect([...shiftsOf(morning, (d) => (d === D ? { in: '18:07', out: '' } : undefined))]).toEqual([[D, { in: '18:07', out: '03:55', notes: ['Finished the next morning'] }]]);
    expect(shiftsOf(morning, (d) => (d === D ? { in: '18:07', out: '03:55' } : undefined)).size, 'already loaded').toBe(0);
  });

  it('are not stretched to the next day by a forgotten check-out', () => {
    const s = shiftsOf([...scan(D, ['07:00', 'IN']), ...scan(N, ['07:01', 'OUT'], ['07:02', 'IN'], ['16:00', 'OUT'])], none);
    expect(s.get(D)!.out).toBe('');
    expect(s.get(N)).toEqual({ in: '07:02', out: '16:00', notes: [] });
  });
});

it('suggests a person only when there is no doubt', () => {
  const p = (name: string, personNo = '') => ({ key: name, personNo, name });
  const people = [{ id: '1', name: 'Sipho' }, { id: '2', name: 'Khodani' }, { id: '3', name: 'Lerato Sample' }];
  expect(suggestPerson(p('Sipho Sample'), [p('Sipho Sample'), p('sipho sample')], people)).toBe('1');
  expect(suggestPerson(p('Khodani A'), [p('Khodani A'), p('Khodani B')], people)).toBe('');
  expect(suggestPerson(p('lerato sample'), [], people)).toBe('3');
  expect(suggestPerson(p('Lerato Other'), [p('Lerato Other')], people)).toBe('');
  // One name under two numbers may be two people.
  const two = (name: string) => [p(name, 'T1'), p(name, 'T2')];
  for (const name of ['Sipho Sample', 'Lerato Sample']) expect(suggestPerson(p(name, 'T1'), two(name), people)).toBe('');
});
