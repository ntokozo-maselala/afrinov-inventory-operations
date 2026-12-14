// Uploading the clocking file: who is who, what is checked, and what is saved.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { get, put, readClockFile } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), readClockFile: vi.fn() }));
vi.mock('../api/client', () => ({ api: { get, put }, isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e, isSafeServerMessage: () => true }));
vi.mock('../lib/clockFile', async (orig) => ({ ...(await orig<typeof import('../lib/clockFile')>()), readClockFile }));

const { ClockUpload } = await import('./ClockUpload');
const { ClockFileError } = await import('../lib/clockFile');
const { ToastProvider } = await import('./Toast');

const D = '2026-08-13';
const person = (key: string) => { const [personNo, name] = key.split('|') as [string, string]; return { key: `${personNo}|${name.toLowerCase()}`, personNo, name }; };
const scans = (who: string, ...list: Array<[string, 'IN' | 'OUT']>) => list.map(([time, kind]) => ({ person: person(who).key, day: D, time, kind }));
const file = (people: string[], all: ReturnType<typeof scans>) => ({ people: people.map(person), days: [D], scans: all });
const at = (id: string, name: string, more = {}) => ({ recipient: { id, name, trade: null }, clockIn: null, clockOut: null, atWorkMinutes: null, locked: false, ...more });

let loaded: ReturnType<typeof at>[];
let known: unknown[];
const saved = vi.fn();

beforeEach(() => {
  loaded = [at('r1', 'Sipho'), at('r2', 'Lerato')];
  known = [];
  saved.mockReset();
  put.mockReset().mockResolvedValue({});
  get.mockReset().mockImplementation(async (path: string) => (path === '/clocking-people' ? { people: known } : { workDate: path.slice(-10), people: path.endsWith(D) ? loaded : loaded.map((p) => at(p.recipient.id, p.recipient.name)) }));
  readClockFile.mockReset().mockResolvedValue(file(['T1|Sipho Sample', 'T2|Mrs Office'], [...scans('T1|Sipho Sample', ['06:30', 'IN'], ['22:00', 'OUT']), ...scans('T2|Mrs Office', ['08:00', 'IN'])]));
});
async function upload() {
  render(<ToastProvider><ClockUpload onSaved={saved} /></ToastProvider>);
  fireEvent.change(screen.getByLabelText('Upload the clocking file'), { target: { files: [new File(['x'], 'a.xlsx')] } });
  await screen.findByRole('heading', { name: 'Check the clocking file' });
}

describe('Uploading the clocking file', () => {
  it('suggests who is who, asks about a long day, then saves both', async () => {
    await upload();
    expect(screen.getByLabelText(/Sipho Sample/)).toHaveValue('r1');
    expect(screen.getByText('1 not decided, so left out this time')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Mrs Office/), { target: { value: 'LEFT_OUT' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save clock times (1)' }));
    expect(screen.getByText(/Sipho, 15[.,]5 h/)).toBeInTheDocument();
    expect(put).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'They are right, save' }));
    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(put.mock.calls).toEqual([
      ['/clocking-people', { people: [{ personNo: 'T1', name: 'Sipho Sample', recipientId: 'r1' }, { personNo: 'T2', name: 'Mrs Office', recipientId: null }] }],
      [`/clock-times/${D}`, { people: [{ recipientId: 'r1', clockIn: '06:30', clockOut: '22:00', long: true }] }],
    ]);
  });

  it('remembers who is who', async () => {
    known = [{ personNo: 'T1', name: 'sipho sample', recipientId: 'r2' }, { personNo: 'T2', name: 'mrs office', recipientId: null }];
    await upload();
    expect(screen.queryByText('1. Who is who?')).not.toBeInTheDocument();
    expect(screen.getByText('2 matched before')).toBeInTheDocument();
    expect(screen.getByLabelText(`Save Lerato, ${D}`)).toBeChecked();
  });

  it('never undoes a time put right, and leaves one that differs to HR', async () => {
    loaded = [at('r1', 'Sipho', { clockIn: '06:30', clockOut: '16:00' }), at('r2', 'Lerato', { clockIn: '07:00', clockOut: '16:00' })];
    readClockFile.mockResolvedValue(file(['T1|Sipho', 'T2|Lerato'], [...scans('T1|Sipho', ['06:30', 'IN']), ...scans('T2|Lerato', ['07:00', 'IN'], ['17:00', 'OUT'])]));
    await upload();
    const table = within(screen.getByRole('table', { name: 'Times in the file' }));
    expect(table.queryByText('Sipho')).not.toBeInTheDocument();
    expect(table.getByText('Saved now as 07:00 to 16:00')).toBeInTheDocument();
    expect(screen.getByLabelText(`Save Lerato, ${D}`)).not.toBeChecked();
  });

  it('holds back leave, approved days and a missing check-in until HR sees to them', async () => {
    loaded = [at('r1', 'Sipho', { absence: 'LEAVE' }), at('r2', 'Lerato', { locked: true, clockIn: '07:00', clockOut: '15:00' }), at('r3', 'Thabo')];
    readClockFile.mockResolvedValue(file(['1|Sipho', '2|Lerato', '3|Thabo'], [...scans('1|Sipho', ['07:00', 'IN'], ['16:00', 'OUT']), ...scans('2|Lerato', ['07:00', 'IN'], ['16:00', 'OUT']), ...scans('3|Thabo', ['16:00', 'OUT'])]));
    await upload();
    for (const n of ['Sipho', 'Lerato', 'Thabo']) expect(screen.getByLabelText(`Save ${n}, ${D}`)).not.toBeChecked();
    expect(screen.getByLabelText(`Save Lerato, ${D}`)).toBeDisabled();
    expect(screen.getByText('On leave: saving clears it')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(`Save Thabo, ${D}`));
    expect(screen.getByRole('button', { name: /^Save clock times/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(`File time in, Thabo, ${D}`), { target: { value: '07:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save clock times (1)' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/clock-times/${D}`, { people: [{ recipientId: 'r3', clockIn: '07:00', clockOut: '16:00' }] }));
  });

  it('asks about a night shift in the file before saving it', async () => {
    readClockFile.mockResolvedValue({ ...file(['1|Sipho'], scans('1|Sipho', ['18:00', 'IN'])), days: [D, '2026-08-14'], scans: [...scans('1|Sipho', ['18:00', 'IN']), { person: person('1|Sipho').key, day: '2026-08-14', time: '03:55', kind: 'OUT' }] });
    await upload();
    expect(screen.getByText('Finished the next morning')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Save clock times/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Night shift, Sipho, ends 03:55 on 14 Aug 2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save clock times (1)' }));
    await waitFor(() => expect(put).toHaveBeenCalledWith(`/clock-times/${D}`, { people: [{ recipientId: 'r1', clockIn: '18:00', clockOut: '03:55', night: true }] }));
  });

  it('says when one person is chosen under two names, and when the file is wrong', async () => {
    await upload();
    fireEvent.change(screen.getByLabelText(/Mrs Office/), { target: { value: 'r1' } });
    expect(screen.getByText(/Sipho is chosen for Sipho Sample and Mrs Office/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    readClockFile.mockRejectedValue(new ClockFileError('Not that one.'));
    fireEvent.change(screen.getByLabelText('Upload the clocking file'), { target: { files: [new File(['x'], 'b.xlsx')] } });
    expect(await screen.findByText('Not that one.')).toBeInTheDocument();
  });
});
