// One job card with the timesheet beside it (ADR-073): the plan, locked, then
// hours worked, whether it is finished, and why if it took longer. A line
// is a row on a wide screen and a block on a phone. Unallocated is the
// server's figure: by the plan until it is sent, then by the hours worked.
import { useId, useState } from 'react';
import { Alert } from './Alert';
import { Button } from './Button';
import { Badge } from './Badge';
import { Field, Input, Select } from './Field';
import { useToast } from './Toast';
import { api } from '../api/client';
import { errorToast, presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDay } from '../lib/projectSchedule';
import { Unallocated } from './Unallocated';
import { CARD_STATUS_LABEL, CARD_STATUS_TONE, OUTCOME_LABEL, dueText, hours, linesBody, minutesOver, overUnder, ownPart, readHours, type JobCard, type JobCardLine, type LineDraft, type Outcome } from '../lib/jobCards';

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

/** Starts afresh when the card changes on the server: sent, or sent back. Work planned since joins what is being typed. */
export function JobCardSheet(props: Props) {
  const { card } = props;
  return <Sheet key={`${card.id},${card.status}`} {...props} />;
}

function Sheet({ card, onSaved, onRefused, readOnly, title, bare }: Props) {
  const toast = useToast();
  const idem = useIdempotencyKey('job-card');
  const editable = card.canFill && !readOnly;
  const [lines, setLines] = useState<LineDraft[]>(() => card.lines.map(draftOf));
  const [on, setOn] = useState<JobCardLine[]>(card.lines);
  const [late, setLate] = useState(card.lateReason ?? '');
  const lateId = useId();
  const [seen, setSeen] = useState(card.lines);
  if (seen !== card.lines) {
    setSeen(card.lines);
    const fresh = card.lines.filter((l) => !on.some((x) => x.id === l.id));
    if (fresh.length) {
      setOn([...on, ...fresh]);
      setLines([...lines, ...fresh.map(draftOf)]);
    }
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** More hours than the day, with no clock times to check them against yet: asked once before sending. */
  const [checking, setChecking] = useState(false);
  // Any change to the card asks again, so the warning is about what is sent.
  const set = (i: number, change: Partial<LineDraft>) => { setChecking(false); setLines(lines.map((l, j) => (j === i ? { ...l, ...change } : l))); };

  const closed = card.status === 'CLOSED';
  // As it is typed; once sent, the server's.
  const typed = lines.map((l) => readHours(l.worked));
  const worked = editable ? typed.reduce<number>((n, h) => n + Math.round((h ?? 0) * 60), 0) : card.bookedMinutes;
  const told = editable ? typed.some((h) => h !== null && h !== undefined) : card.status !== 'OPEN' && card.status !== 'RETURNED';
  const variance = !told || closed ? null : editable ? worked - card.plannedMinutes : card.varianceMinutes;
  // Before HR's clock times are in, more hours than the day may mean a late finish.
  const asksLate = editable && (!!card.mayRunLate || !!late || (!card.clock && !card.extra && worked > card.dayMinutes));
  const less = card.status === 'OPEN' || card.status === 'RETURNED' ? 'planned, until it is sent' : 'worked';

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
    if (send && !sure && !card.clock && !card.extra && worked > card.dayMinutes) { setChecking(true); return; }
    const read = linesBody(on, lines, send);
    if ('problem' in read) { setError(read.problem); return; }
    const body = { send, lines: read.lines, lateReason: late.trim() || null };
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
      {card.overbookedMinutes > 0 && <p className="text-sm text-danger-700 mb-3">Overbooked by {hours(card.overbookedMinutes)}: more work is planned than the day holds.</p>}

      {on.length === 0 ? <p className="text-sm text-surface-500">{editable ? 'Nothing was allocated to you. Your manager gives out work. If there is none, send the card as it is.' : 'Nothing was allocated.'}</p> : (
        <div role="table" aria-label="Job card and timesheet" className="text-sm">
          <div role="row" className="hidden lg:grid grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-3 pb-1 text-surface-500 border-b border-surface-200">
            {['Job', 'Planned', 'Worked (h)', 'Is it finished?', 'Your part', 'Reason'].map((h) => <span role="columnheader" key={h}>{h}</span>)}
          </div>
          {on.map((l, i) => {
            const v = lines[i]!;
            const over = editable ? minutesOver(l, v) : 0;
            const overId = `${lateId}-${l.id}`;
            const part = l.hoursOnly ? null : editable ? ownPart(l, v) : l.partDone;
            return (
              <div role="row" key={l.id} className="grid grid-cols-2 lg:grid-cols-[minmax(0,2fr)_5rem_6rem_15rem_5rem_minmax(0,2fr)] gap-x-3 gap-y-2 py-3 border-b border-surface-100 items-center">
                <div role="cell" className="col-span-2 lg:col-span-1"><div className="font-medium">{l.stepName}</div><div className="text-xs text-surface-500">{l.projectNumber}{l.projectName ? ` ${l.projectName}` : ''}</div></div>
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
                  ? <>
                    <Input maxLength={500} placeholder={over > 0 ? 'Why did it take longer?' : 'Note, if you want one'} value={v.reason} onChange={(e) => set(i, { reason: e.target.value })}
                      aria-label={label(i, over > 0 ? 'Reason, required' : 'Note, optional')} required={over > 0} invalid={over > 0 && !v.reason.trim()} aria-describedby={over > 0 ? overId : undefined} />
                    {over > 0 && <p id={overId} className="mt-1 text-xs text-danger-700">{hours(over)} over plan: a reason is required</p>}
                  </>
                  : l.reason}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
        {([['Planned', hours(card.plannedMinutes)], ['Worked', told ? hours(worked) : '—'], ['Over or under plan', overUnder(variance)]] as const).map(([name, value]) => (
          <div key={name}><dt className="text-surface-500">{name}</dt><dd className="font-medium text-num">{value}</dd></div>
        ))}
        <div><dt className="text-surface-500">Unallocated</dt><dd className="font-medium"><Unallocated minutes={card.unallocatedMinutes} provisional={card.provisional} /></dd></div>
      </dl>
      <p className="mt-1 text-sm text-surface-600">
        {card.clock
          ? card.clock.out ? `Unallocated is the time clocked, ${card.clock.in.slice(11)} to ${card.clock.out.slice(11)}, ${card.lunch ? `less any lunch (${card.lunch.from} to ${card.lunch.to}), ` : ''}less the hours ${less}.` : 'No clock-out: the day counts as zero until HR puts it right.'
          : card.extra ? 'HR hasn’t loaded the clock times yet.' : `HR hasn’t loaded the clock times, so Unallocated is the ${hours(card.dayMinutes)} day less the hours ${less}.`}
        {editable && card.unallocatedMinutes > 0 && on.length > 0 && ' Ask your manager for work: what they give you shows here.'}
      </p>
      {asksLate && (
        <div className="mt-3 max-w-xl">
          <Field label="Why the day ran late" htmlFor={lateId} help="Needed once for the day when it runs past midnight or the overtime hours.">
            <Input id={lateId} maxLength={500} value={late} onChange={(e) => { setChecking(false); setLate(e.target.value); }} />
          </Field>
        </div>
      )}
      {!editable && card.lateReason && <p className="mt-2 text-sm">Why the day ran late: {card.lateReason}</p>}
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
      {card.canTakeBack && !readOnly && <div className="mt-3"><Button variant="secondary" loading={busy} onClick={() => void takeBack()}>Take back to change it</Button></div>}
      {editable && checking && (
        <Alert tone="warning" title="Your clock times aren’t in yet" className="mt-3">
          <p>{hours(worked)} is more than the {hours(card.dayMinutes)} day. If the clocking system shows less, less lunch, it comes back to you to put right.</p>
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
        </div>
      )}
    </article>
  );
}
