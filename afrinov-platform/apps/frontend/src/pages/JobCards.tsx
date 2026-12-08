// Job cards (ADR-073): a person's work for the day from the plan, with their
// timesheet beside it. Everyone sees their own; the workshop and management
// see everyone's; HR loads the clock times; the Workshop Manager agrees them.
// Hours, percentages and unallocated time are worked out on the server.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Alert } from '../components/Alert';
import { Modal } from '../components/Modal';
import { Field, Input, Textarea } from '../components/Field';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { JobCardSheet } from '../components/JobCardSheet';
import { api, FRONTEND_ONLY } from '../api/client';
import { downloadFrom } from '../api/qualityFile';
import { errorToast } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { today } from '../lib/dates';
import { formatDay } from '../lib/projectSchedule';
import { CARD_STATUS_LABEL, CARD_STATUS_TONE, hours, readClockLines, type ClockDay, type JobCard, type JobCardBusy, type JobCardDay, type MyJobCards } from '../lib/jobCards';

type Tab = 'mine' | 'day' | 'waiting' | 'clock' | 'busy';

export function JobCards() {
  const { hasPermission } = usePermissions();
  const sees = hasPermission('time:view');
  const loads = hasPermission('clock:load');
  const [tab, setTab] = useState<Tab | null>(null);
  if (FRONTEND_ONLY) {
    return (
      <div>
        <PageHeader title="Job cards" />
        <EmptyState title="Not in the demo build" description="Job cards need the platform's server: the demo build doesn't include them." />
      </div>
    );
  }
  const tabs: Array<[Tab, string, boolean]> = [
    ['mine', 'My job card', true],
    ['day', 'Everyone', sees],
    ['waiting', 'To approve', hasPermission('time:approve')],
    ['clock', 'Clock times', loads],
    ['busy', 'Who is busy', sees],
  ];
  const first: Tab = loads && !hasPermission('time:approve') ? 'clock' : sees ? 'day' : 'mine';
  const open = tab ?? first;
  return (
    <div>
      <PageHeader title="Job cards" description="The day's work from the plan, and the timesheet beside it." />
      {sees || loads ? (
        <div className="flex flex-wrap gap-1 mb-4" role="tablist" aria-label="Job cards">
          {tabs.filter(([, , show]) => show).map(([id, label]) => (
            <Button key={id} size="sm" role="tab" aria-selected={open === id} variant={open === id ? 'primary' : 'ghost'} onClick={() => setTab(id)}>{label}</Button>
          ))}
        </div>
      ) : null}
      {open === 'mine' && <MineTab />}
      {open === 'day' && <DayTab />}
      {open === 'waiting' && <WaitingTab />}
      {open === 'clock' && <ClockTab />}
      {open === 'busy' && <BusyTab />}
    </div>
  );
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function DayPicker({ date, onChange, max }: { date: string; onChange: (d: string) => void; max?: string }) {
  return (
    <div className="flex items-end gap-2">
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, -1))} aria-label="Day before"><Icon.ChevronLeft size={14} /></Button>
      <Field label="Day" htmlFor="card-day"><Input id="card-day" type="date" value={date} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} /></Field>
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, 1))} disabled={!!max && date >= max} aria-label="Day after"><Icon.ChevronRight size={14} /></Button>
    </div>
  );
}

/** The loading, error and stale states a tab shares; its content once there is data. */
function Loaded<T>({ from, children }: { from: ReturnType<typeof useApi<T>>; children: (data: T) => React.ReactNode }) {
  return (
    <>
      {from.error && !from.stale && <ErrorState error={from.error} onRetry={from.reload} />}
      {from.stale && <StaleDataNotice error={from.error} onRetry={from.reload} />}
      {from.loading && !from.data && <Skeleton h={160} />}
      {from.data && (!from.error || from.stale) && children(from.data)}
    </>
  );
}

function NotStarted({ startsOn }: { startsOn: string | null }) {
  if (startsOn && startsOn <= today()) return null;
  return <Alert tone="info" title={startsOn ? `Job cards start on ${formatDay(startsOn)}` : "Job cards haven't started"} className="mb-4">{startsOn ? 'Until then, days are recorded on Timesheets.' : 'An administrator sets the start date in Settings, under Projects.'}</Alert>;
}

function MineTab() {
  const mine = useApi<MyJobCards>('/job-cards/mine');
  return (
    <Loaded from={mine}>
      {(d) => (
        <>
          <NotStarted startsOn={d.startsOn} />
          {!d.person && <EmptyState title="No job card for this sign-in" description="Ask the store to link your account to your name on Recipients." />}
          {d.person && d.cards.length === 0 && <EmptyState title="No job card yet" description="Yours appears here in the morning of each working day." />}
          <div className="space-y-6">
            {d.cards.map((c, i) => (i === 0 || c.canFill
              ? <JobCardSheet key={`${c.id}-${c.status}`} card={c} onSaved={mine.reload} />
              : (
                <div key={c.id} className="flex flex-wrap items-center gap-3 text-sm border-b border-surface-100 pb-2">
                  <span className="font-medium">{formatDay(c.workDate)}</span>
                  <Badge tone={CARD_STATUS_TONE[c.status]}>{CARD_STATUS_LABEL[c.status]}</Badge>
                  <span className="text-surface-600">{hours(c.bookedMinutes)} booked, {hours(c.unallocatedMinutes)} unallocated</span>
                </div>
              )))}
          </div>
        </>
      )}
    </Loaded>
  );
}

function DayTab() {
  const toast = useToast();
  const [date, setDate] = useState(today());
  const [openId, setOpenId] = useState<string | null>(null);
  const day = useApi<JobCardDay>(`/job-cards/day/${date}`);
  return (
    <section>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <DayPicker date={date} onChange={setDate} />
        {day.data && day.data.cards.length > 0 && (
          <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/job-cards/day/${date}/print`, `Job cards ${date}.pdf`).catch((e: unknown) => { const t = errorToast(e); toast.error(t.title, t.description); })}>Print them all</Button>
        )}
      </div>
      <Loaded from={day}>
        {(d) => {
          // The day before's answer stays until the new one comes.
          if (d.workDate !== date) return <Skeleton h={160} />;
          const card = d.cards.find((c) => c.id === openId);
          return (
            <>
              <NotStarted startsOn={d.startsOn} />
              {d.clocksMissing > 0 && <Alert tone="warning" title="Waiting for HR" className="mb-4">Clock times are missing for {d.clocksMissing} {d.clocksMissing === 1 ? 'person' : 'people'}, so their timesheets can’t be approved.</Alert>}
              {!d.cards.length && !d.preview && <EmptyState title="No job cards for this day" description={d.workingDay ? 'None were issued.' : 'Not a working day.'} />}
              {!d.cards.length && d.preview && (
                <>
                  <p className="text-sm text-surface-600 mb-2">Not issued yet. This is what the plan would put on them.</p>
                  <div className="overflow-x-auto surface-card">
                    <table className="w-full text-sm" aria-label={`Planned for ${date}`}>
                      <thead><tr className="text-left text-surface-500 border-b border-surface-200"><th className="py-2 px-3">Person</th><th className="py-2 px-2">Work</th><th className="py-2 px-3 text-right">Not planned</th></tr></thead>
                      <tbody>
                        {d.preview.map((p) => (
                          <tr key={p.recipient.id} className="border-b border-surface-100 align-top">
                            <td className="py-2 px-3 font-medium">{p.recipient.name}</td>
                            <td className="py-2 px-2">{p.lines.length ? p.lines.map((l) => `${l.projectNumber} ${l.stepName} ${hours(l.plannedMinutes)}`).join('; ') : <span className="text-warning-700">Nothing planned</span>}</td>
                            <td className="py-2 px-3 text-right"><Unplanned minutes={d.dayMinutes - p.plannedMinutes} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {d.cards.length > 0 && (
                <div className="overflow-x-auto surface-card">
                  <table className="w-full text-sm" aria-label={`Job cards for ${date}`}>
                    <thead>
                      <tr className="text-left text-surface-500 border-b border-surface-200">
                        <th className="py-2 px-3">Person</th><th className="py-2 px-2">Timesheet</th><th className="py-2 px-2 text-right">Planned</th><th className="py-2 px-2 text-right">Not planned</th>
                        <th className="py-2 px-2 text-right">Booked</th><th className="py-2 px-2 text-right">Unallocated</th><th className="py-2 px-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {d.cards.map((c) => {
                        const told = c.status !== 'OPEN' && c.status !== 'RETURNED';
                        return (
                          <tr key={c.id} className="border-b border-surface-100">
                            <td className="py-2 px-3"><span className="font-medium">{c.recipient.name}</span> <span className="text-xs text-surface-500">{c.recipient.trade}</span></td>
                            <td className="py-2 px-2"><Badge tone={CARD_STATUS_TONE[c.status]}>{CARD_STATUS_LABEL[c.status]}</Badge></td>
                            <td className="py-2 px-2 text-right text-num">{hours(c.plannedMinutes)}</td>
                            <td className="py-2 px-2 text-right"><Unplanned minutes={c.plannedUnallocatedMinutes} /></td>
                            <td className="py-2 px-2 text-right text-num">{told ? hours(c.bookedMinutes) : '—'}</td>
                            <td className="py-2 px-2 text-right text-num">{told ? hours(c.unallocatedMinutes) : '—'}</td>
                            <td className="py-2 px-3 text-right"><Button size="sm" variant="secondary" onClick={() => setOpenId(c.id)} aria-label={`Open ${c.recipient.name}'s job card`}>{c.canFill ? 'Fill in' : 'Open'}</Button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {card && (
                <Modal open onClose={() => setOpenId(null)} size="xl" title={`${card.recipient.name}, ${formatDay(card.workDate)}`}>
                  <JobCardSheet key={`${card.id}-${card.status}`} card={card} bare onSaved={() => { setOpenId(null); day.reload(); }} />
                  <Decide card={card} onDone={() => { setOpenId(null); day.reload(); }} />
                </Modal>
              )}
            </>
          );
        }}
      </Loaded>
    </section>
  );
}

function Unplanned({ minutes }: { minutes: number }) {
  if (minutes < 0) return <span className="text-num font-medium text-danger-700">Overbooked {hours(-minutes)}</span>;
  return <span className={`text-num ${minutes > 0 ? 'font-medium text-warning-700' : 'text-surface-500'}`}>{hours(minutes)}</span>;
}

/** Agreeing a timesheet, sending it back, or reopening one; nothing for those who may not. */
function Decide({ card, onDone }: { card: JobCard; onDone: () => void }) {
  const toast = useToast();
  const idem = useIdempotencyKey('job-card-decision');
  const [asking, setAsking] = useState<'return' | 'reopen' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  if (!card.canDecide && !card.canReopen) return null;

  async function decide(path: 'approve' | 'return' | 'reopen') {
    const body = path === 'approve' ? undefined : { reason: reason.trim() };
    setBusy(true);
    try {
      await api.post(`/job-cards/${card.id}/${path}`, body, { idempotencyKey: idem.keyFor({ id: card.id, sent: card.submittedAt, path, body }) });
      idem.confirm();
      toast.success(`${card.recipient.name}'s timesheet ${path === 'approve' ? 'approved' : path === 'return' ? 'sent back' : 'reopened'}.`);
      onDone();
    } catch (err) {
      idem.resolve(err);
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }

  if (asking) {
    return (
      <div className="mt-3 space-y-2">
        <Field label={asking === 'return' ? 'What should be put right?' : 'Why is it being reopened?'} htmlFor={`why-${card.id}`} required>
          <Textarea id={`why-${card.id}`} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button size="sm" variant="primary" loading={busy} disabled={!reason.trim()} onClick={() => void decide(asking)}>{asking === 'return' ? 'Send back' : 'Reopen'}</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {card.canDecide && <Button size="sm" variant="primary" loading={busy} disabled={!!card.holdUp} onClick={() => void decide('approve')} aria-label={`I agree, approve ${card.recipient.name}'s timesheet`}>I agree, approve</Button>}
      {card.canDecide && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsking('return')}>Send back</Button>}
      {card.canReopen && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setAsking('reopen')}>Reopen</Button>}
      {card.holdUp && <span className="text-sm text-warning-700">{card.holdUp}</span>}
    </div>
  );
}

function WaitingTab() {
  const waiting = useApi<JobCard[]>('/job-cards/waiting');
  return (
    <Loaded from={waiting}>
      {(cards) => (cards.length === 0
        ? <EmptyState title="Nothing to approve" description="Timesheets land here when people send them." />
        : (
          <div className="space-y-4">
            {cards.map((c) => (
              <section key={c.id} className="surface-card p-4" aria-label={`${c.recipient.name}, ${formatDay(c.workDate)}`}>
                <JobCardSheet card={c} readOnly title={`${c.recipient.name}, ${formatDay(c.workDate)}`} bare onSaved={waiting.reload} />
                <Decide card={c} onDone={waiting.reload} />
                {!c.canDecide && <p className="text-sm text-surface-500 mt-2">Someone else decides on this one.</p>}
              </section>
            ))}
          </div>
        ))}
    </Loaded>
  );
}

function ClockTab() {
  const [date, setDate] = useState(today());
  const day = useApi<ClockDay>(`/clock-times/${date}`);
  return (
    <section>
      <div className="mb-4"><DayPicker date={date} onChange={setDate} max={today()} /></div>
      <Loaded from={day}>{(d) => (d.workDate === date ? <ClockForm key={`${d.workDate}-${JSON.stringify(d.people)}`} day={d} onSaved={day.reload} /> : <Skeleton h={160} />)}</Loaded>
    </section>
  );
}

function ClockForm({ day, onSaved }: { day: ClockDay; onSaved: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState(() => Object.fromEntries(day.people.map((p) => [p.recipient.id, { in: p.clockIn ?? '', out: p.clockOut ?? '' }])));
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (id: string, k: 'in' | 'out', v: string) => setRows({ ...rows, [id]: { ...rows[id]!, [k]: v } });

  function fillPasted() {
    const { found, unknown } = readClockLines(pasted, day.people.filter((p) => !p.locked).map((p) => p.recipient));
    setRows({ ...rows, ...found });
    const n = Object.keys(found).length;
    if (unknown.length) toast.error(`${unknown.length} line${unknown.length === 1 ? '' : 's'} not matched`, unknown.slice(0, 3).join('; '));
    if (n) { toast.success(`${n} filled in. Check them, then save.`); setPasted(''); }
  }

  async function save() {
    setBusy(true);
    try {
      const people = day.people.filter((p) => !p.locked).map((p) => ({ recipientId: p.recipient.id, clockIn: rows[p.recipient.id]!.in || null, clockOut: rows[p.recipient.id]!.out || null }));
      await api.put(`/clock-times/${day.workDate}`, { people });
      toast.success('Clock times saved.');
      onSaved();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <details className="mb-4">
        <summary className="text-sm font-medium cursor-pointer">Paste from the clocking system</summary>
        <div className="mt-2 space-y-2 max-w-xl">
          <Field label="One person to a line: name, time in, time out" htmlFor="clock-paste" help="Copied from a spreadsheet works too.">
            <Textarea id="clock-paste" rows={5} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Sipho Dlamini, 07:00, 16:00" />
          </Field>
          <Button size="sm" variant="secondary" disabled={!pasted.trim()} onClick={fillPasted}>Fill in the times</Button>
        </div>
      </details>
      <div className="overflow-x-auto surface-card">
        <table className="w-full text-sm" aria-label={`Clock times for ${day.workDate}`}>
          <thead><tr className="text-left text-surface-500 border-b border-surface-200"><th className="py-2 px-3">Person</th><th className="py-2 px-2">Time in</th><th className="py-2 px-2">Time out</th><th className="py-2 px-3">Saved hours, less lunch</th></tr></thead>
          <tbody>
            {day.people.map((p) => {
              const r = rows[p.recipient.id]!;
              return (
                <tr key={p.recipient.id} className="border-b border-surface-100">
                  <td className="py-2 px-3"><span className="font-medium">{p.recipient.name}</span> <span className="text-xs text-surface-500">{p.recipient.trade}</span></td>
                  <td className="py-2 px-2"><Input type="time" className="w-32" disabled={p.locked} value={r.in} onChange={(e) => set(p.recipient.id, 'in', e.target.value)} aria-label={`Time in, ${p.recipient.name}`} /></td>
                  <td className="py-2 px-2"><Input type="time" className="w-32" disabled={p.locked} value={r.out} onChange={(e) => set(p.recipient.id, 'out', e.target.value)} aria-label={`Time out, ${p.recipient.name}`} /></td>
                  <td className="py-2 px-3">
                    {p.locked ? <span className="text-surface-500">{hours(p.atWorkMinutes ?? 0)}, approved</span>
                      : r.in && !r.out ? <Badge tone="warning">No clock-out: counts as zero</Badge>
                        : p.atWorkMinutes === null ? '—' : hours(p.atWorkMinutes)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-4"><Button variant="primary" loading={busy} onClick={() => void save()}>Save clock times</Button></div>
    </>
  );
}

function BusyTab() {
  const [date, setDate] = useState(today());
  const day = useApi<JobCardBusy>(`/job-cards/busy/${date}`);
  return (
    <section>
      <div className="mb-4"><DayPicker date={date} onChange={setDate} /></div>
      <Loaded from={day}>
        {(d) => (d.workDate !== date ? <Skeleton h={160} /> : d.people.length === 0 ? <EmptyState title="No job cards for this day" /> : (
          <>
            <dl className="flex flex-wrap gap-x-10 gap-y-3 mb-4">
              {([['Booked to jobs', d.totals.bookedMinutes], ['Unallocated', d.totals.unallocatedMinutes], ['Not planned that morning', d.totals.notPlannedMinutes], ['Overtime clocked', d.totals.overtimeMinutes]] as const).map(([label, m]) => (
                <div key={label}><dt className="text-sm text-surface-500">{label}</dt><dd className="text-2xl font-semibold text-num">{hours(m)}</dd></div>
              ))}
            </dl>
            {d.totals.overtimeMinutes > 0 && d.totals.unallocatedMinutes > 0 && (
              <Alert tone="warning" title="Overtime on a day with idle hours" className="mb-4">{hours(d.totals.overtimeMinutes)} of overtime was clocked, with {hours(d.totals.unallocatedMinutes)} unallocated.</Alert>
            )}
            <ul className="space-y-3" aria-label={`Who was busy on ${date}`}>
              {d.people.map((p) => {
                const full = Math.max(p.bookedMinutes + p.unallocatedMinutes, p.plannedMinutes, 480);
                return (
                  <li key={p.recipient.id} className="grid grid-cols-1 sm:grid-cols-[11rem_1fr_18rem] gap-x-4 gap-y-1 items-center text-sm">
                    <div><span className="font-medium">{p.recipient.name}</span> <span className="text-xs text-surface-500">{p.recipient.trade}</span></div>
                    <div className="flex h-5 rounded bg-surface-100 overflow-hidden" aria-hidden="true">
                      {p.sent ? <>
                        <div className="bg-success-500" style={{ width: `${(p.bookedMinutes / full) * 100}%` }} />
                        <div className="bg-danger-500" style={{ width: `${(p.unallocatedMinutes / full) * 100}%` }} />
                      </> : <div className="bg-surface-400" style={{ width: `${(p.plannedMinutes / full) * 100}%` }} />}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>{p.sent ? `${hours(p.bookedMinutes)} booked, ${hours(p.unallocatedMinutes)} unallocated` : `${hours(p.plannedMinutes)} planned, timesheet not sent`}{p.overtimeMinutes > 0 && `, ${hours(p.overtimeMinutes)} overtime`}</span>
                      {p.status === 'CLOSED' && <Badge tone="danger">Closed at zero</Badge>}
                      {p.idleFlag && <Badge tone="danger">{p.idleDays} days unallocated</Badge>}
                      {p.noClockOut && <Badge tone="warning">No clock-out</Badge>}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-surface-500 mt-4">Green is booked to jobs, red is unallocated, grey is planned with the timesheet still to come. Plan people’s hours on <Link className="text-brand-600 hover:underline" to="/projects/board">their projects</Link>.</p>
          </>
        ))}
      </Loaded>
    </section>
  );
}
