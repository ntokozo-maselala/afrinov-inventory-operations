// One job card with the timesheet beside it (ADR-073): the plan, locked, then
// hours worked, whether it is finished, and why if it went differently. A line
// is a row on a wide screen and a block on a phone. Unallocated time fills
// itself in; the server has the last word on it once HR loads the clock times.
import { useState } from 'react';
import { Button } from './Button';
import { Badge } from './Badge';
import { Input, Select } from './Field';
import { useToast } from './Toast';
import { api } from '../api/client';
import { errorToast, presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDay } from '../lib/projectSchedule';
import { CARD_STATUS_LABEL, CARD_STATUS_TONE, OUTCOME_LABEL, dueText, hours, linesBody, ownPart, type JobCard, type LineDraft, type Outcome } from '../lib/jobCards';

interface Props {
  card: JobCard;
  onSaved: () => void;
  readOnly?: boolean;
  title?: string;
  /** Inside something that is already a panel. */
  bare?: boolean;
}

const num = (m: number | null) => (m === null ? '' : String(Number((m / 60).toFixed(2))));

export function JobCardSheet({ card, onSaved, readOnly, title, bare }: Props) {
  const toast = useToast();
  const idem = useIdempotencyKey('job-card');
  const editable = card.canFill && !readOnly;
  const [lines, setLines] = useState<LineDraft[]>(() => card.lines.map((l) => ({ worked: num(l.workedMinutes), outcome: l.outcome ?? '', left: num(l.leftMinutes), reason: l.reason ?? '' })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, change: Partial<LineDraft>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l)));

  const closed = card.status === 'CLOSED';
  const booked = closed ? 0 : lines.reduce((n, l) => n + (Number(l.worked.replace(',', '.')) || 0) * 60, 0);
  const unallocated = editable ? Math.max(0, card.atWorkMinutes - booked) : card.unallocatedMinutes;

  async function save(send: boolean) {
    setError(null);
    const read = linesBody(card, lines);
    if ('problem' in read) { setError(read.problem); return; }
    const body = { send, lines: read.lines };
    setBusy(true);
    try {
      await api.put(`/job-cards/${card.id}`, body, { idempotencyKey: idem.keyFor({ id: card.id, ...body }) });
      idem.confirm();
      toast.success(send ? 'Sent for approval.' : 'Saved. Send it before the cut-off.');
      onSaved();
    } catch (err) {
      idem.resolve(err);
      const { message } = presentError(err);
      setError(message || errorToast(err).title);
    } finally {
      setBusy(false);
    }
  }

  const label = (i: number, what: string) => `${what}, ${card.lines[i]!.projectNumber} ${card.lines[i]!.stepName}`;
  return (
    <article className={bare ? '' : 'surface-card p-4'} aria-label={`Job card for ${formatDay(card.workDate)}`}>
      <header className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-h3 text-surface-900">{title ?? formatDay(card.workDate)}</h2>
        <Badge tone={CARD_STATUS_TONE[card.status]}>{CARD_STATUS_LABEL[card.status]}</Badge>
        {card.captured && <Badge tone="neutral">From paper</Badge>}
        {editable && <span className="text-sm text-surface-600">Send it by {dueText(card.dueAt)}</span>}
      </header>
      {card.status === 'RETURNED' && <p className="text-sm text-danger-700 mb-3">Sent back: {card.returnReason}</p>}
      {closed && <p className="text-sm text-danger-700 mb-3">No timesheet was sent in time, so it stands at zero hours and the work was not done.</p>}
      {card.plannedUnallocatedMinutes < 0 && <p className="text-sm text-danger-700 mb-3">Overbooked by {hours(-card.plannedUnallocatedMinutes)}: more work is planned than the day holds.</p>}
      {card.plannedUnallocatedMinutes > 0 && editable && <p className="text-sm text-warning-700 mb-3">{hours(card.plannedUnallocatedMinutes)} of this day has no planned work. Speak to your manager.</p>}

      {card.lines.length === 0 ? <p className="text-sm text-surface-500">Nothing planned.</p> : (
        <div role="table" aria-label="Job card and timesheet" className="text-sm">
          <div role="row" className="hidden lg:grid grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-3 pb-1 text-surface-500 border-b border-surface-200">
            {['Job', 'Planned', 'Worked (h)', 'Is it finished?', 'Your part', 'Reason, if different'].map((h) => <span role="columnheader" key={h}>{h}</span>)}
          </div>
          {card.lines.map((l, i) => {
            const v = lines[i]!;
            const part = editable ? ownPart(l, v) : l.partDone;
            return (
              <div role="row" key={l.id} className="grid grid-cols-2 lg:grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-x-3 gap-y-2 py-3 border-b border-surface-100 items-center">
                <div role="cell" className="col-span-2 lg:col-span-1"><div className="font-medium">{l.stepName}</div><div className="text-xs text-surface-500">{l.projectNumber}{l.projectName ? ` ${l.projectName}` : ''}</div></div>
                <div role="cell" className="text-num"><span className="lg:hidden text-surface-500">Planned </span>{hours(l.plannedMinutes)}</div>
                <div role="cell">{editable
                  ? <div className="flex items-center gap-2"><span className="lg:hidden text-surface-500" aria-hidden="true">Worked</span><Input inputMode="decimal" className="w-24" placeholder="Hours" value={v.worked} onChange={(e) => set(i, { worked: e.target.value })} aria-label={label(i, 'Hours worked')} /></div>
                  : <span className="text-num"><span className="lg:hidden text-surface-500">Worked </span>{l.workedMinutes === null ? '—' : hours(l.workedMinutes)}</span>}
                </div>
                <div role="cell" className="col-span-2 lg:col-span-1 flex gap-2 items-center">{editable ? <>
                  <Select className="min-w-[8rem]" value={v.outcome} onChange={(e) => set(i, { outcome: e.target.value as Outcome | '' })} aria-label={label(i, 'Is it finished?')}>
                    <option value="">Finished?</option>
                    {(Object.keys(OUTCOME_LABEL) as Outcome[]).map((o) => <option key={o} value={o}>{OUTCOME_LABEL[o]}</option>)}
                  </Select>
                  {v.outcome === 'MORE_NEEDED' && <Input inputMode="decimal" className="w-24" placeholder="h left" value={v.left} onChange={(e) => set(i, { left: e.target.value })} aria-label={label(i, 'Hours still needed')} />}
                  {v.outcome === 'MORE_NEEDED' && <span className="lg:hidden whitespace-nowrap text-surface-500" aria-hidden="true">h left</span>}
                </> : <span>{l.outcome ? OUTCOME_LABEL[l.outcome] : '—'}{l.outcome === 'MORE_NEEDED' && l.leftMinutes !== null && `, ${hours(l.leftMinutes)} left`}</span>}
                </div>
                <div role="cell" className="text-num font-medium">{part === null ? '' : <><span className="lg:hidden text-surface-500 font-normal">Your part </span>{part}%</>}</div>
                <div role="cell" className="col-span-2 lg:col-span-1">{editable
                  ? <Input maxLength={500} placeholder="Reason, if different" value={v.reason} onChange={(e) => set(i, { reason: e.target.value })} aria-label={label(i, 'Reason, if different')} />
                  : l.reason}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="mt-3 text-sm">
        <span className="font-medium">Unallocated: {hours(unallocated)}.</span>{' '}
        <span className="text-surface-600">
          {closed ? '' : card.clock
            ? card.clock.out ? `Clocked ${card.clock.in.slice(11)} to ${card.clock.out.slice(11)}, less an hour’s lunch, less the hours booked.` : 'No clock-out: the day counts as zero until HR puts it right.'
            : `HR hasn’t loaded the clock times, so a ${hours(card.dayMinutes)} day is used for now.`}
        </span>
      </p>
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
      {editable && (
        <div className="flex flex-wrap gap-2 mt-3">
          <Button variant="primary" loading={busy} onClick={() => void save(true)}>Send for approval</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>Save for later</Button>
        </div>
      )}
    </article>
  );
}
