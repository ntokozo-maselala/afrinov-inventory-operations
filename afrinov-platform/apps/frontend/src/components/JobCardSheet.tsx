// One job card with the timesheet beside it (ADR-073): the plan, locked, then
// hours worked, whether it is finished, and why if it went differently. A line
// is a row on a wide screen and a block on a phone. Unallocated time fills
// itself in; the server has the last word on it once HR loads the clock times.
import { useState } from 'react';
import { useApi } from '../hooks/useApi';
import { Alert } from './Alert';
import { Button } from './Button';
import { Badge } from './Badge';
import { Input, Select } from './Field';
import { useToast } from './Toast';
import { api } from '../api/client';
import { errorToast, presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDay } from '../lib/projectSchedule';
import { CARD_STATUS_LABEL, CARD_STATUS_TONE, OUTCOME_LABEL, dueText, hours, linesBody, ownPart, type JobCard, type JobCardLine, type LineDraft, type Outcome, type WorkToAdd } from '../lib/jobCards';

interface Props {
  card: JobCard;
  onSaved: () => void;
  /** Looks at the card again when it couldn't be saved: work may have been planned since it was opened. */
  onRefused?: () => void;
  readOnly?: boolean;
  title?: string;
  /** Inside something that is already a panel. */
  bare?: boolean;
}

const num = (m: number | null) => (m === null ? '' : String(Number((m / 60).toFixed(2))));

const draftOf = (l: JobCardLine): LineDraft => ({ worked: num(l.workedMinutes), outcome: l.outcome ?? '', left: num(l.leftMinutes), reason: l.reason ?? '' });

/** Work chosen to go on the card, until it is saved. */
const NEW = 'new:';
const newLine = (w: { stepId: string | null; activityId: string | null; name: string; projectNumber: string; hoursOnly: boolean }): JobCardLine => ({
  id: NEW + (w.stepId ?? w.activityId), stepId: w.stepId, activityId: w.activityId, added: true, hoursOnly: w.hoursOnly, stepName: w.name, projectNumber: w.projectNumber,
  projectName: w.activityId ? 'Not a project' : null, plannedMinutes: 0, workedMinutes: null, outcome: null, leftMinutes: null, reason: null, workedBeforeMinutes: 0, neededMinutes: 0, partDone: null,
});

/** Choosing work that isn't on the card. */
function AddWork({ card, on, onAdd, onClose }: { card: JobCard; on: JobCardLine[]; onAdd: (l: JobCardLine) => void; onClose: () => void }) {
  const work = useApi<WorkToAdd>('/job-cards/work');
  const has = (id: string) => on.some((l) => l.stepId === id || l.activityId === id);
  const steps = (work.data?.steps ?? []).filter((s) => !has(s.stepId));
  const activities = (work.data?.activities ?? []).filter((a) => !has(a.id));
  const projects = [...new Set(steps.map((s) => s.projectNumber))];
  function choose(id: string) {
    const s = steps.find((x) => x.stepId === id);
    const a = activities.find((x) => x.id === id);
    if (s) onAdd(newLine({ stepId: id, activityId: null, name: s.stepName, projectNumber: s.projectNumber, hoursOnly: !s.crew.includes(card.recipient.id) }));
    else if (a) onAdd(newLine({ stepId: null, activityId: id, name: a.name, projectNumber: '', hoursOnly: true }));
  }
  return (
    <div className="flex flex-wrap items-center gap-2 mt-3">
      <Select className="max-w-md" value="" disabled={!work.data} onChange={(e) => choose(e.target.value)} aria-label="Work to add">
        <option value="">{work.error ? 'Couldn’t load the work' : work.data ? 'What did you work on?' : 'Loading…'}</option>
        {activities.length > 0 && <optgroup label="Not a project">{activities.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
        {projects.map((p) => <optgroup key={p} label={p}>{steps.filter((s) => s.projectNumber === p).map((s) => <option key={s.stepId} value={s.stepId}>{s.stepName}</option>)}</optgroup>)}
      </Select>
      <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>
    </div>
  );
}

/** Starts afresh when the card changes on the server: sent, sent back, or their own work saved. Work planned since joins what is being typed. */
export function JobCardSheet(props: Props) {
  const { card } = props;
  return <Sheet key={[card.id, card.status, ...card.lines.filter((l) => l.added).map((l) => l.id)].join()} {...props} />;
}

function Sheet({ card, onSaved, onRefused, readOnly, title, bare }: Props) {
  const toast = useToast();
  const idem = useIdempotencyKey('job-card');
  const editable = card.canFill && !readOnly;
  const [lines, setLines] = useState<LineDraft[]>(() => card.lines.map(draftOf));
  const [on, setOn] = useState<JobCardLine[]>(card.lines);
  const [seen, setSeen] = useState(card.lines);
  if (seen !== card.lines) {
    setSeen(card.lines);
    const planned = card.lines.filter((l) => !l.added && !on.some((x) => x.id === l.id));
    if (planned.length) {
      // Work they chose that has since been planned for them is one line, keeping what they typed.
      const keep = on.map((x) => (x.id.startsWith(NEW) ? planned.find((l) => l.stepId === x.stepId) : undefined) ?? x);
      const fresh = planned.filter((l) => !keep.includes(l));
      setOn([...keep, ...fresh]);
      setLines([...lines, ...fresh.map(draftOf)]);
    }
  }
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** More hours than the day, with no clock times to check them against yet: asked once before sending. */
  const [checking, setChecking] = useState(false);
  // Any change to the card asks again, so the warning is about what is sent.
  const takeOff = (i: number) => { setChecking(false); setOn(on.filter((_, j) => j !== i)); setLines(lines.filter((_, j) => j !== i)); };
  const set = (i: number, change: Partial<LineDraft>) => { setChecking(false); setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l))); };

  const closed = card.status === 'CLOSED';
  const booked = closed ? 0 : lines.reduce((n, l) => n + (Number(l.worked.replace(',', '.')) || 0) * 60, 0);
  const unallocated = editable ? Math.max(0, card.atWorkMinutes - booked) : card.unallocatedMinutes;

  async function takeBack() {
    setError(null);
    setBusy(true);
    try {
      await api.post(`/job-cards/${card.id}/take-back`, undefined, { idempotencyKey: idem.keyFor({ id: card.id, sent: card.submittedAt, takeBack: true }) });
      idem.confirm();
      toast.success('Taken back. Put it right, then send it again.');
      onSaved();
    } catch (err) {
      idem.resolve(err);
      const { message } = presentError(err);
      setError(message || errorToast(err).title);
    } finally {
      setBusy(false);
    }
  }

  async function save(send: boolean, sure = false) {
    setError(null);
    setChecking(false);
    if (send && !sure && !card.clock && !card.extra && booked > card.dayMinutes) { setChecking(true); return; }
    const read = linesBody(on, lines);
    if ('problem' in read) { setError(read.problem); return; }
    const added = read.lines.flatMap(({ id, ...rest }) => {
      const l = id.startsWith(NEW) ? on.find((x) => x.id === id)! : null;
      return l ? [{ stepId: l.stepId, activityId: l.activityId ?? null, ...rest }] : [];
    });
    const removed = card.lines.filter((l) => !on.some((x) => x.id === l.id)).map((l) => l.id);
    const body = { send, lines: read.lines.filter((l) => !l.id.startsWith(NEW)), ...(added.length ? { added } : {}), ...(removed.length ? { removed } : {}) };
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
      onRefused?.();
    } finally {
      setBusy(false);
    }
  }

  const why = (l: JobCardLine) => (card.extra ? 'Why on a day off' : l.hoursOnly ? 'Note' : 'Reason, if different');
  const label = (i: number, what: string) => [what, `${on[i]!.projectNumber} ${on[i]!.stepName}`.trim()].join(', ');
  return (
    <article className={bare ? '' : 'surface-card p-4'} aria-label={`Job card for ${formatDay(card.workDate)}`}>
      <header className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-h3 text-surface-900">{title ?? formatDay(card.workDate)}</h2>
        <Badge tone={CARD_STATUS_TONE[card.status]}>{CARD_STATUS_LABEL[card.status]}</Badge>
        {card.extra && <Badge tone="info">Day off</Badge>}
        {card.captured && <Badge tone="neutral">From paper</Badge>}
        {editable && <span className="text-sm text-surface-600">Send it by {dueText(card.dueAt)}</span>}
      </header>
      {card.status === 'RETURNED' && <p className="text-sm text-danger-700 mb-3">Sent back: {card.returnReason}</p>}
      {closed && <p className="text-sm text-danger-700 mb-3">{card.extra ? 'It wasn’t sent in time, so none of its hours count.' : 'No timesheet was sent in time, so it stands at zero hours and the work was not done.'}</p>}
      {card.plannedUnallocatedMinutes < 0 && <p className="text-sm text-danger-700 mb-3">Overbooked by {hours(-card.plannedUnallocatedMinutes)}: more work is planned than the day holds.</p>}
      {card.plannedUnallocatedMinutes > 0 && editable && <p className="text-sm text-warning-700 mb-3">{hours(card.plannedUnallocatedMinutes)} of this day has no planned work. Add what you work on.</p>}

      {on.length === 0 ? <p className="text-sm text-surface-500">{editable ? 'Nothing is planned for you. Add what you worked on.' : 'Nothing planned.'}</p> : (
        <div role="table" aria-label="Job card and timesheet" className="text-sm">
          <div role="row" className="hidden lg:grid grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-3 pb-1 text-surface-500 border-b border-surface-200">
            {['Job', 'Planned', 'Worked (h)', 'Is it finished?', 'Your part', card.extra ? 'Why on a day off' : 'Reason, if different'].map((h) => <span role="columnheader" key={h}>{h}</span>)}
          </div>
          {on.map((l, i) => {
            const v = lines[i]!;
            const part = l.hoursOnly ? null : editable ? ownPart(l, v) : l.partDone;
            return (
              <div role="row" key={l.id} className="grid grid-cols-2 lg:grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-x-3 gap-y-2 py-3 border-b border-surface-100 items-center">
                <div role="cell" className="col-span-2 lg:col-span-1"><div className="font-medium">{l.stepName}</div><div className="text-xs text-surface-500">{l.projectNumber}{l.projectName ? ` ${l.projectName}` : ''}</div>{editable && l.added && <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => takeOff(i)} aria-label={label(i, 'Take off')}>Take off</button>}</div>
                <div role="cell" className="text-num"><span className="lg:hidden text-surface-500">Planned </span>{l.added ? 'Added' : hours(l.plannedMinutes)}</div>
                <div role="cell">{editable
                  ? <div className="flex items-center gap-2"><span className="lg:hidden text-surface-500" aria-hidden="true">Worked</span><Input inputMode="decimal" className="w-24" placeholder="Hours" value={v.worked} onChange={(e) => set(i, { worked: e.target.value })} aria-label={label(i, 'Hours worked')} /></div>
                  : <span className="text-num"><span className="lg:hidden text-surface-500">Worked </span>{l.workedMinutes === null ? '—' : hours(l.workedMinutes)}</span>}
                </div>
                <div role="cell" className="col-span-2 lg:col-span-1 flex gap-2 items-center">{l.hoursOnly ? <span className="text-surface-500">Hours only</span> : editable ? <>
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
                  ? <Input maxLength={500} placeholder={why(l)} value={v.reason} onChange={(e) => set(i, { reason: e.target.value })} aria-label={label(i, why(l))} />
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
            ? card.clock.out ? `Clocked ${card.clock.in.slice(11)} to ${card.clock.out.slice(11)}, ${card.lunch ? `less any lunch (${card.lunch.from} to ${card.lunch.to}), ` : ''}less the hours booked.` : 'No clock-out: the day counts as zero until HR puts it right.'
            : card.extra ? 'HR hasn’t loaded the clock times yet.' : `HR hasn’t loaded the clock times, so a ${hours(card.dayMinutes)} day is used for now.`}
        </span>
      </p>
      {editable && adding && <AddWork card={card} on={on} onClose={() => setAdding(false)} onAdd={(l) => { setChecking(false); setOn([...on, l]); setLines([...lines, { worked: '', outcome: '', left: '', reason: '' }]); setAdding(false); }} />}
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
      {card.canTakeBack && !readOnly && <div className="mt-3"><Button variant="secondary" loading={busy} onClick={() => void takeBack()}>Take back to change it</Button></div>}
      {editable && checking && (
        <Alert tone="warning" title="Your clock times aren’t in yet" className="mt-3">
          <p>{hours(booked)} is more than the {hours(card.dayMinutes)} day. If the clocking system shows less, less lunch, it comes back to you to put right.</p>
          <div className="flex gap-2 mt-2">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void save(true, true)}>They are right, send it</Button>
            <Button size="sm" variant="ghost" onClick={() => setChecking(false)}>Change them</Button>
          </div>
        </Alert>
      )}
      {editable && (
        <div className="flex flex-wrap gap-2 mt-3">
          <Button variant="primary" loading={busy} onClick={() => void save(true)}>Send for approval</Button>
          <Button variant="ghost" disabled={busy} onClick={() => void save(false)}>Save for later</Button>
          {!adding && <Button variant="secondary" disabled={busy} onClick={() => setAdding(true)}>Add work</Button>}
        </div>
      )}
    </article>
  );
}
