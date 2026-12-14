// Job cards (ADR-073): a person's work for the day from the plan, with their
// timesheet beside it. Everyone sees their own, card and week; the workshop and
// management see everyone's, and a project's manager who is busy (ADR-074); HR
// loads the clock times; the Workshop Manager agrees them.
// Hours, percentages and unallocated time are worked out on the server.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { useAuth } from '../auth';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Alert } from '../components/Alert';
import { Modal } from '../components/Modal';
import { Field, Input, Select, Textarea } from '../components/Field';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { DaysWaiting, NoCardTab, OvertimeTab } from './Timesheets';
import { JobCardSheet } from '../components/JobCardSheet';
import { Unallocated } from '../components/Unallocated';
import { ClockUpload } from '../components/ClockUpload';
import { ClockInput, ClockProblem, nightText, tabDownClocks } from '../components/ClockInput';
import { checkClock, readClock, typeClock, type ClockDraft } from '../lib/clockTime';
import { api, FRONTEND_ONLY } from '../api/client';
import { downloadFrom } from '../api/qualityFile';
import { errorToast } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { addDays, startOfWeek, today, weekAhead } from '../lib/dates';
import { formatDay } from '../lib/projectSchedule';
import { ABSENCE_LABEL, LONG_SHIFT_HOURS, shiftMinutes, type AbsenceKind, CARD_STATUS_LABEL, CARD_STATUS_TONE, hours, overUnder, type ClockDay, type JobCard, type CardStatus, type JobCardDay, type MyJobCards, type TimesheetReport, type Workload } from '../lib/jobCards';

type Tab = 'mine' | 'day' | 'waiting' | 'clock' | 'busy' | 'timesheets' | 'nocard';

export function JobCards() {
  const { hasPermission } = usePermissions();
  const { user } = useAuth();
  const sees = hasPermission('time:view');
  // Everyone's days. Without it, only who is busy, and only for whoever manages an open project: the server says.
  const everyone = sees && hasPermission('workload:view');
  const loads = hasPermission('clock:load');
  // The Director opens on the week ahead (ADR-074), not an Admin, who holds every permission but not the job.
  const director = !!user?.roles?.some((r) => r.toUpperCase() === 'DIRECTOR');
  const mine = useApi<MyJobCards>(FRONTEND_ONLY ? null : '/job-cards/mine');
  const seesWorkload = hasPermission('workload:view') || !!mine.data?.seesWorkload;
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
    ['day', 'Everyone', everyone],
    ['waiting', 'To approve', hasPermission('time:approve')],
    ['timesheets', 'Timesheets', sees],
    ['clock', 'Clock times', loads],
    ['busy', seesWorkload ? 'Who is busy' : 'My week', true],
    ['nocard', 'Days without a card', everyone],
  ];
  const first: Tab = director ? 'busy' : loads && !hasPermission('time:approve') ? 'clock' : everyone ? 'day' : sees ? 'timesheets' : 'mine';
  const open = tab ?? first;
  return (
    <div>
      <PageHeader title="Job cards" description="The day's work from the plan, and the timesheet beside it." />
      <div className="flex flex-wrap gap-1 mb-4" role="tablist" aria-label="Job cards">
        {tabs.filter(([, , show]) => show).map(([id, label]) => (
          <Button key={id} size="sm" role="tab" aria-selected={open === id} variant={open === id ? 'primary' : 'ghost'} onClick={() => { setTab(id); if (id === 'mine' && open !== 'mine') mine.reload(); }}>{label}</Button>
        ))}
      </div>
      {open === 'mine' && <MineTab mine={mine} />}
      {open === 'day' && <DayTab />}
      {open === 'waiting' && (
        <>
          <WaitingTab />
          <DaysWaiting canRecord={hasPermission('time:record')} canApprove={hasPermission('time:approve')} />
        </>
      )}
      {open === 'clock' && <ClockTab />}
      {open === 'busy' && (seesWorkload ? <BusyTab ahead={director} /> : <MyWeekTab />)}
      {open === 'timesheets' && <TimesheetsTab />}
      {open === 'nocard' && <NoCardTab canRecord={hasPermission('time:record')} canApprove={hasPermission('time:approve')} />}
    </div>
  );
}

/** A day, with a step back and on: a day, or with `week` seven. */
function DayPicker({ date, onChange, max, week }: { date: string; onChange: (d: string) => void; max?: string; week?: boolean }) {
  const [by, what] = week ? [7, 'Week'] : [1, 'Day'];
  return (
    <div className="flex items-end gap-2">
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, -by))} aria-label={`${what} before`}><Icon.ChevronLeft size={14} /></Button>
      <Field label={week ? 'Week of' : 'Day'} htmlFor="card-day"><Input id="card-day" type="date" value={date} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} /></Field>
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, by))} disabled={!!max && date >= max} aria-label={`${what} after`}><Icon.ChevronRight size={14} /></Button>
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
  return <Alert tone="info" title={startsOn ? `Job cards start on ${formatDay(startsOn)}` : "Job cards haven't started"} className="mb-4">{startsOn ? 'Until then, days are recorded under Days without a card.' : 'An administrator sets the start date in Settings, under Projects.'}</Alert>;
}

function MineTab({ mine }: { mine: ReturnType<typeof useApi<MyJobCards>> }) {
  return (
    <Loaded from={mine}>
      {(d) => (
        <>
          <NotStarted startsOn={d.startsOn} />
          {!d.person && <EmptyState title="No job card for this sign-in" description="Ask the store to link your account to your name on Recipients." />}
          {d.person && d.cards.length === 0 && <EmptyState title="No job card yet" description="Yours appears here in the morning of each working day, and of a weekend or holiday your manager gives you work for." />}
          <div className="space-y-6">
            {d.cards.map((c, i) => (i === 0 || c.canFill || c.canTakeBack
              ? <JobCardSheet key={c.id} card={c} onSaved={mine.reload} onRefused={mine.reload} />
              : (
                <div key={c.id} className="flex flex-wrap items-center gap-3 text-sm border-b border-surface-100 pb-2">
                  <span className="font-medium">{formatDay(c.workDate)}</span>
                  <Badge tone={CARD_STATUS_TONE[c.status]}>{CARD_STATUS_LABEL[c.status]}</Badge>
                  <span className="text-surface-600">{hours(c.bookedMinutes)} worked</span>
                  <span className="text-surface-600">Unallocated <Unallocated minutes={c.unallocatedMinutes} provisional={c.provisional} /></span>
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
              {!!d.noSignIn?.length && <Alert tone="warning" title={`${d.noSignIn.length} ${d.noSignIn.length === 1 ? 'person has' : 'people have'} no sign-in`} className="mb-4">They can’t fill in their job card, and nobody else can for them: {d.noSignIn.join(', ')}. Create an account for each in Settings, under Users, then choose it as their user account on <Link className="underline" to="/recipients">Recipients</Link>.</Alert>}
              {!!d.absent?.length && <Alert tone="info" title="Away" className="mb-4">{d.absent.map((a) => `${a.name} (${ABSENCE_LABEL[a.kind].toLowerCase()})`).join(', ')}</Alert>}
              {d.clocksMissing > 0 && <Alert tone="warning" title="Waiting for HR" className="mb-4">Clock times are missing for {d.clocksMissing} {d.clocksMissing === 1 ? 'person' : 'people'}, so their timesheets can’t be approved, and their unallocated time is provisional.</Alert>}
              {!d.cards.length && !d.preview && <EmptyState title="No job cards for this day" description={d.workingDay ? 'None were issued.' : 'Not a working day.'} />}
              {!d.cards.length && d.preview && (
                <>
                  <p className="text-sm text-surface-600 mb-2">Not issued yet. This is what the plan would put on them.</p>
                  <div className="overflow-x-auto surface-card">
                    <table className="w-full text-sm" aria-label={`Planned for ${date}`}>
                      <thead><tr className="text-left text-surface-500 border-b border-surface-200"><th className="py-2 px-3">Person</th><th className="py-2 px-2">Work</th><th className="py-2 px-3 text-right">Unallocated</th></tr></thead>
                      <tbody>
                        {d.preview.map((p) => (
                          <tr key={p.recipient.id} className="border-b border-surface-100 align-top">
                            <td className="py-2 px-3 font-medium">{p.recipient.name}</td>
                            <td className="py-2 px-2">{p.lines.length ? p.lines.map((l) => `${l.projectNumber} ${l.stepName} ${hours(l.plannedMinutes)}`).join('; ') : <span className="text-warning-700">Nothing allocated</span>}{p.overbookedMinutes > 0 && <> <Badge tone="danger">Overbooked {hours(p.overbookedMinutes)}</Badge></>}</td>
                            <td className="py-2 px-3 text-right"><Unallocated minutes={p.unallocatedMinutes} provisional /></td>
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
                        <th className="py-2 px-3">Person</th><th className="py-2 px-2">Timesheet</th><th className="py-2 px-2 text-right">Planned</th><th className="py-2 px-2 text-right">Worked</th>
                        <th className="py-2 px-2 text-right">Over or under plan</th><th className="py-2 px-2 text-right">Unallocated</th><th className="py-2 px-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {d.cards.map((c) => {
                        const told = c.status !== 'OPEN' && c.status !== 'RETURNED';
                        return (
                          <tr key={c.id} className="border-b border-surface-100">
                            <td className="py-2 px-3"><span className="font-medium">{c.recipient.name}</span> <span className="text-xs text-surface-500">{c.recipient.trade}</span></td>
                            <td className="py-2 px-2"><Badge tone={CARD_STATUS_TONE[c.status]}>{CARD_STATUS_LABEL[c.status]}</Badge>{c.clock && !c.clock.out && <> <Badge tone="warning">No clock-out</Badge></>}</td>
                            <td className="py-2 px-2 text-right text-num">{hours(c.plannedMinutes)}{c.overbookedMinutes > 0 && <div><Badge tone="danger">Overbooked {hours(c.overbookedMinutes)}</Badge></div>}</td>
                            <td className="py-2 px-2 text-right text-num">{told ? hours(c.bookedMinutes) : '—'}</td>
                            <td className="py-2 px-2 text-right text-num">{overUnder(c.varianceMinutes)}</td>
                            <td className="py-2 px-2 text-right"><Unallocated minutes={c.unallocatedMinutes} provisional={c.provisional} /></td>
                            <td className="py-2 px-3 text-right"><Button size="sm" variant="secondary" onClick={() => setOpenId(c.id)} aria-label={`Open ${c.recipient.name}'s job card`}>Open</Button></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {card && (
                <Modal open onClose={() => setOpenId(null)} size="xl" title={`${card.recipient.name}, ${formatDay(card.workDate)}`}>
                  <JobCardSheet card={card} bare onSaved={() => { setOpenId(null); day.reload(); }} />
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

const STATUSES: CardStatus[] = ['APPROVED', 'SUBMITTED', 'RETURNED', 'OPEN', 'CLOSED'];

/** Every timesheet of a period and where it stands, then the month's approved hours. */
function TimesheetsTab() {
  const toast = useToast();
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState<CardStatus | ''>('');
  const [person, setPerson] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const report = useApi<TimesheetReport>(`/job-cards/timesheets?from=${from}&to=${to}`);
  const people = [...new Map((report.data?.rows ?? []).map((r) => [r.recipient.id, r.recipient.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  // Someone with no timesheet in the new dates isn't a choice there.
  const chosen = people.some(([id]) => id === person) ? person : '';
  const query = new URLSearchParams({ from, to, ...(status ? { status } : {}), ...(chosen ? { recipientId: chosen } : {}) });
  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From" htmlFor="ts-from"><Input id="ts-from" type="date" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="ts-to"><Input id="ts-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        <Field label="Person" htmlFor="ts-person">
          <Select id="ts-person" value={chosen} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
        <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/job-cards/timesheets/export?${query}`, `Timesheets ${from} to ${to}.xlsx`).catch((e: unknown) => { const t = errorToast(e); toast.error(t.title, t.description); })}>Download Excel</Button>
      </div>
      <Loaded from={report}>
        {(d) => {
          // The dates before stay until the new ones come.
          if (d.from !== from || d.to !== to) return <Skeleton h={160} />;
          const theirs = d.rows.filter((r) => !chosen || r.recipient.id === chosen);
          const rows = theirs.filter((r) => !status || r.status === status);
          return (
            <>
              <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
                {(['', ...STATUSES] as const).map((s) => (
                  <Button key={s} size="sm" aria-pressed={status === s} variant={status === s ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>
                    {s ? CARD_STATUS_LABEL[s] : 'All'} ({s ? theirs.filter((r) => r.status === s).length : theirs.length})
                  </Button>
                ))}
              </div>
              {rows.length === 0 ? <EmptyState title="No timesheets" description="None for these dates and choices." /> : (
                <div className="overflow-x-auto surface-card">
                  <table className="w-full text-sm" aria-label="Timesheets">
                    <thead>
                      <tr className="text-left text-surface-500 border-b border-surface-200">
                        <th className="py-2 px-3">Day</th><th className="py-2 px-2">Person</th><th className="py-2 px-2">Status</th><th className="py-2 px-2">Work</th>
                        <th className="py-2 px-2 text-right">Job hours</th><th className="py-2 px-2 text-right">Unallocated</th><th className="py-2 px-2">Clocked</th><th className="py-2 px-2 text-right">For pay</th><th className="py-2 px-2 text-right">Overtime</th><th className="py-2 px-2">Decided by</th><th className="py-2 px-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className="border-b border-surface-100 align-top">
                          <td className="py-2 px-3 whitespace-nowrap">{formatDay(r.workDate)}</td>
                          <td className="py-2 px-2"><span className="font-medium">{r.recipient.name}</span> <span className="text-xs text-surface-500">{r.recipient.trade}</span></td>
                          <td className="py-2 px-2">{r.status ? <Badge tone={CARD_STATUS_TONE[r.status]}>{CARD_STATUS_LABEL[r.status]}</Badge> : <Badge tone="neutral">{r.absence ? ABSENCE_LABEL[r.absence] : 'No job card'}</Badge>}{r.note && <p className="text-xs text-surface-600 mt-1">{r.note}</p>}</td>
                          <td className="py-2 px-2">{r.work.length ? r.work.map((w) => <div key={w.what}>{w.what}{w.minutes > 0 && `, ${hours(w.minutes)}`}</div>) : '—'}</td>
                          <td className="py-2 px-2 text-right text-num">{r.absence ? '—' : hours(r.minutes)}</td>
                          <td className="py-2 px-2 text-right">{r.unallocatedMinutes === null ? '—' : <Unallocated minutes={r.unallocatedMinutes} provisional={r.provisional} />}</td>
                          <td className="py-2 px-2 whitespace-nowrap text-num">{r.clock ? `${r.clock.in}–${r.clock.out ?? 'no out'}` : '—'}</td>
                          <td className="py-2 px-2 text-right text-num">{r.paidMinutes === null ? '—' : hours(r.paidMinutes)}</td>
                          <td className="py-2 px-2 text-right text-num">{r.overtimeMinutes === null ? '—' : hours(r.overtimeMinutes)}</td>
                          <td className="py-2 px-2">{r.decidedBy ?? '—'}{r.decidedOn && <span className="text-xs text-surface-500"> {formatDay(r.decidedOn)}</span>}</td>
                          <td className="py-2 px-3 text-right">{r.kind === 'CARD'
                            ? <Button size="sm" variant="secondary" onClick={() => setOpenId(r.id)} aria-label={`Open ${r.recipient.name}'s timesheet of ${formatDay(r.workDate)}`}>Open</Button>
                            : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <PayTable pay={d.pay.filter((p) => !chosen || p.recipient.id === chosen)} />
            </>
          );
        }}
      </Loaded>
      {openId && <CardModal id={openId} onClose={() => setOpenId(null)} onDone={() => { setOpenId(null); report.reload(); }} />}
      <div className="pt-4"><h2 className="text-base font-semibold">Hours on jobs for the month</h2><p className="text-sm text-surface-600">For costing jobs, not for pay.</p></div>
      <OvertimeTab />
    </section>
  );
}

/** Each person's hours for pay over the period, from the clock times. */
function PayTable({ pay }: { pay: TimesheetReport['pay'] }) {
  if (!pay.length) return null;
  return (
    <div className="pt-4 space-y-2">
      <h2 className="text-base font-semibold">Hours for pay</h2>
      <p className="text-sm text-surface-600">From the clock times, less lunch, whether or not they were worked on a job. Coming in before the day starts isn’t counted, unless work from then was approved.</p>
      <div className="overflow-x-auto surface-card">
        <table className="w-full text-sm" aria-label="Hours for pay">
          <thead>
            <tr className="text-left text-surface-500 border-b border-surface-200">
              <th className="py-2 px-3">Person</th>{['Days', 'Hours', 'Ordinary', 'Weekday OT', 'Saturday', 'Sunday', 'Holiday', 'Leave', 'Sick', 'Absent'].map((h) => <th key={h} className="py-2 px-2 text-right">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {pay.map((p) => (
              <tr key={p.recipient.id} className="border-b border-surface-100">
                <td className="py-2 px-3">{p.recipient.name}{p.noClockOut > 0 && <span className="text-xs text-warning-700"> {p.noClockOut} {p.noClockOut === 1 ? 'day' : 'days'} with no clock-out</span>}</td>
                <td className="py-2 px-2 text-right text-num">{p.days}</td>
                {[p.minutes, p.split.ordinary, p.split.weekdayOvertime, p.split.saturday, p.split.sunday, p.split.holiday].map((m, i) => <td key={i} className={`py-2 px-2 text-right text-num ${i === 0 ? 'font-medium' : ''}`}>{hours(m)}</td>)}
                {[p.leave, p.sick, p.absent].map((n, i) => <td key={i} className="py-2 px-2 text-right text-num">{n || '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CardModal({ id, onClose, onDone }: { id: string; onClose: () => void; onDone: () => void }) {
  const card = useApi<JobCard>(`/job-cards/${id}`);
  const c = card.data;
  return (
    <Modal open onClose={onClose} size="xl" title={c ? `${c.recipient.name}, ${formatDay(c.workDate)}` : 'Timesheet'}>
      <Loaded from={card}>
        {(data) => (
          <>
            <JobCardSheet card={data} bare onSaved={onDone} />
            <Decide card={data} onDone={onDone} />
          </>
        )}
      </Loaded>
    </Modal>
  );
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
      {card.lateWithNoReason && <span className="text-sm text-warning-700">It runs past midnight or the overtime hours, and no reason was given for it.</span>}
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
      <ClockUpload onSaved={day.reload} />
      <h2 className="font-semibold mb-2">Or type the times</h2>
      <div className="mb-4"><DayPicker date={date} onChange={setDate} max={today()} /></div>
      <Loaded from={day}>{(d) => (d.workDate === date ? <><ClockForm key={`${d.workDate}-${JSON.stringify(d.people)}`} day={d} onSaved={day.reload} /><AwayForm key={`away-${d.workDate}`} day={d} onSaved={day.reload} /></> : <Skeleton h={160} />)}</Loaded>
    </section>
  );
}

function ClockForm({ day, onSaved }: { day: ClockDay; onSaved: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState(() => Object.fromEntries(day.people.map((p) => [p.recipient.id, { in: p.clockIn ?? '', out: p.clockOut ?? '', night: !!p.night } as ClockDraft])));
  const [busy, setBusy] = useState(false);
  /** Who has a long shift, waiting to be confirmed. */
  const [long, setLong] = useState<string[]>([]);
  /** Who has something to put right, once saving was tried. */
  const [held, setHeld] = useState<string[]>([]);
  /** The box being typed in: it isn't called wrong until it is left. */
  const [typing, setTyping] = useState<string | null>(null);
  // Only what was changed here is saved: someone else may have loaded the rest meanwhile.
  const changed = day.people.filter((p) => !p.locked && ((p.clockIn ?? '') !== readClock(rows[p.recipient.id]!.in) || (p.clockOut ?? '') !== readClock(rows[p.recipient.id]!.out)));
  const isChanged = (id: string) => changed.some((p) => p.recipient.id === id);
  const atWork = (id: string) => { const c = checkClock(rows[id]!); return c.ok && c.in && c.out ? shiftMinutes(c.in, c.out, c.night) : 0; };
  const isLong = (id: string) => atWork(id) > LONG_SHIFT_HOURS * 60;
  // A time changed after the warning is checked again.
  const put = (id: string, row: ClockDraft) => { setLong([]); setHeld([]); setRows((was) => ({ ...was, [id]: row })); };
  const set = (id: string, k: 'in' | 'out', v: string) => put(id, typeClock(rows[id]!, k, v));

  async function save(sure = false) {
    const open = changed.flatMap((p) => { const c = checkClock(rows[p.recipient.id]!); return c.ok ? [] : [{ p, box: c.box }]; });
    if (open.length) {
      setHeld(open.map(({ p }) => p.recipient.name));
      // Selected, so typing again replaces what is there.
      const first = document.getElementById(`clock-${open[0]!.box}-${open[0]!.p.recipient.id}`) as HTMLInputElement | null;
      first?.focus();
      first?.select();
      return;
    }
    const check = changed.filter((p) => isLong(p.recipient.id));
    if (check.length && !sure) { setLong(check.map((p) => `${p.recipient.name}, ${hours(atWork(p.recipient.id))}`)); return; }
    setLong([]);
    setBusy(true);
    try {
      const people = changed.flatMap((p) => {
        const c = checkClock(rows[p.recipient.id]!);
        return c.ok ? [{ recipientId: p.recipient.id, clockIn: c.in || null, clockOut: c.out || null, ...(c.night ? { night: true } : {}), ...(isLong(p.recipient.id) ? { long: true } : {}) }] : [];
      });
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
    <div onKeyDown={tabDownClocks}>
      <div className="overflow-x-auto surface-card">
        <table className="w-full text-sm" aria-label={`Clock times for ${day.workDate}`}>
          <thead><tr className="text-left text-surface-500 border-b border-surface-200"><th className="py-2 px-3">Person</th><th className="py-2 px-2">Time in</th><th className="py-2 px-2">Time out</th><th className="py-2 px-3 min-w-48">Saved hours, less any lunch</th></tr></thead>
          <tbody>
            {day.people.map((p) => {
              const id = p.recipient.id;
              const r = rows[id]!;
              const c = checkClock(r);
              const wrong = !p.locked && isChanged(id) && !c.ok && typing !== `${id} ${c.box}` ? c : null;
              const box = (k: 'in' | 'out', name: string) => (
                <td className="py-2 px-2" onInput={() => setTyping(`${id} ${k}`)} onBlur={() => setTyping(null)}>
                  <ClockInput id={`clock-${k}-${id}`} stop={k} disabled={p.locked || busy} value={r[k]} onChange={(v) => set(id, k, v)} label={`${name}, ${p.recipient.name}`} invalid={wrong?.box === k} describedBy={`clock-state-${id}`} />
                </td>
              );
              return (
                <tr key={p.recipient.id} className="border-b border-surface-100">
                  <td className="py-2 px-3"><span className="font-medium">{p.recipient.name}</span> <span className="text-xs text-surface-500">{p.recipient.trade}</span></td>
                  {box('in', 'Time in')}
                  {box('out', 'Time out')}
                  <td className="py-2 px-3" id={`clock-state-${id}`} aria-live="polite">
                    {p.locked ? <span className="text-surface-500">{hours(p.atWorkMinutes ?? 0)}, approved</span>
                      : wrong ? <ClockProblem check={wrong} day={day.workDate} name={p.recipient.name} stop="out" onNight={() => { put(id, { ...r, night: true }); document.getElementById(`clock-out-${id}`)?.focus(); }} />
                      : p.absence && !r.in ? <Badge tone="info">{ABSENCE_LABEL[p.absence]}</Badge>
                      : r.in && !r.out ? <Badge tone="warning">No clock-out: counts as zero</Badge>
                        : isChanged(id) ? <span className="text-surface-500">{c.ok && c.night ? `${nightText(c.out, day.workDate)}. ` : ''}{r.in || r.out ? 'Not saved yet' : 'Cleared, not saved yet'}</span>
                          : p.atWorkMinutes === null ? '—' : `${hours(p.atWorkMinutes)}${p.night ? `. ${nightText(p.clockOut!, day.workDate)}` : ''}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {held.length > 0 && <Alert tone="warning" title="Nothing is saved yet" className="mt-4"><p>Check {held.join(', ')}: what to put right is beside {held.length === 1 ? 'the name' : 'each name'}.</p></Alert>}
      {long.length > 0 && (
        <Alert tone="warning" title={`Over ${LONG_SHIFT_HOURS} hours at work`} className="mt-4">
          <p>{long.join('; ')}. Are the times the right way round?</p>
          <div className="flex gap-2 mt-2">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void save(true)}>They are right, save</Button>
            <Button size="sm" variant="ghost" onClick={() => setLong([])}>Change them</Button>
          </div>
        </Alert>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Button variant="primary" loading={busy} disabled={changed.length === 0} onClick={() => void save()} data-clock-stop="save">Save clock times</Button>
        <span className="text-sm text-surface-600">Type 0700 or 07:00. Tab goes down to the next person, then to the times out.</span>
      </div>
    </div>
  );
}

/** Marking someone on leave, sick or absent, for a day or several. */
function AwayForm({ day, onSaved }: { day: ClockDay; onSaved: () => void }) {
  const toast = useToast();
  const [who, setWho] = useState('');
  const [kind, setKind] = useState<AbsenceKind | 'CLEAR'>('LEAVE');
  const [from, setFrom] = useState(day.workDate);
  const [to, setTo] = useState(day.workDate);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      const { days } = await api.put<{ days: string[] }>('/absences', { recipientId: who, kind: kind === 'CLEAR' ? null : kind, from, to });
      const name = day.people.find((p) => p.recipient.id === who)?.recipient.name;
      toast.success(`${name}: ${kind === 'CLEAR' ? 'cleared' : ABSENCE_LABEL[kind].toLowerCase()}, ${days.length} working ${days.length === 1 ? 'day' : 'days'}.`);
      setWho('');
      onSaved();
    } catch (err) { const t = errorToast(err); toast.error(t.title, t.description); } finally {
      setBusy(false);
    }
  }

  return (
    <details className="surface-card p-4 mt-6">
      <summary className="font-medium cursor-pointer">Someone on leave, sick or absent?</summary>
      <div className="flex flex-wrap items-end gap-3 mt-3">
        <Field label="Person away" htmlFor="away-who">
          <Select id="away-who" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose…</option>
            {day.people.map((p) => <option key={p.recipient.id} value={p.recipient.id}>{p.recipient.name}</option>)}
          </Select>
        </Field>
        <Field label="Why" htmlFor="away-kind">
          <Select id="away-kind" value={kind} onChange={(e) => setKind(e.target.value as AbsenceKind | 'CLEAR')}>
            {(Object.keys(ABSENCE_LABEL) as AbsenceKind[]).map((k) => <option key={k} value={k}>{ABSENCE_LABEL[k]}</option>)}
            <option value="CLEAR">Not away after all</option>
          </Select>
        </Field>
        <Field label="First day" htmlFor="away-from"><Input id="away-from" type="date" value={from} onChange={(e) => { if (!e.target.value) return; setFrom(e.target.value); if (to < e.target.value) setTo(e.target.value); }} /></Field>
        <Field label="Last day" htmlFor="away-to"><Input id="away-to" type="date" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        <Button variant="secondary" loading={busy} disabled={!who} onClick={() => void save()}>Save</Button>
      </div>
      <p className="text-sm text-surface-600 mt-2">They get no job card for those days, and none of their time counts as unallocated.</p>
    </details>
  );
}

/** One person's day, as a bar with its hours beside it. */
function BusyDay({ person: { recipient, unallocatedDays, unallocatedFlag, periods } }: { person: Workload['people'][number] }) {
  const p = periods[0]!;
  const sent = p.status !== null && p.status !== 'OPEN' && p.status !== 'RETURNED';
  const full = Math.max((sent ? p.workedMinutes : p.plannedMinutes) + p.unallocatedMinutes, 480);
  return (
    <li className="grid grid-cols-1 sm:grid-cols-[11rem_1fr_18rem] gap-x-4 gap-y-1 items-center text-sm">
      <div><span className="font-medium">{recipient.name}</span> <span className="text-xs text-surface-500">{recipient.trade}</span></div>
      <div className="flex h-5 rounded bg-surface-100 overflow-hidden" aria-hidden="true">
        {sent
          ? <div className="bg-success-500" style={{ width: `${(p.workedMinutes / full) * 100}%` }} />
          : <div className="bg-surface-400" style={{ width: `${(p.plannedMinutes / full) * 100}%` }} />}
        <div className="bg-danger-500" style={{ width: `${(p.unallocatedMinutes / full) * 100}%` }} />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span>{sent ? `${hours(p.workedMinutes)} worked` : `${hours(p.plannedMinutes)} planned, ${p.projected ? 'to come' : 'timesheet not sent'}`}, {hours(p.unallocatedMinutes)} unallocated{!!p.overtimeMinutes && `, ${hours(p.overtimeMinutes)} overtime`}</span>
        {p.provisional && <Badge tone="neutral">Provisional</Badge>}
        {p.overbookedMinutes > 0 && <Badge tone="danger">Overbooked {hours(p.overbookedMinutes)}</Badge>}
        {p.status === 'CLOSED' && <Badge tone="danger">Closed at zero</Badge>}
        {unallocatedFlag && <Badge tone="danger">{unallocatedDays} days unallocated</Badge>}
        {p.noClockOut && <Badge tone="warning">No clock-out</Badge>}
      </div>
    </li>
  );
}

/** "Mon 14 Dec". */
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');

/** Everyone's week: each person's totals, then their hours a day, worked or still to come. */
function BusyWeek({ data }: { data: Workload }) {
  const days = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(data.from, n));
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={`Who is busy, week of ${data.from}`}>
        <thead>
          <tr className="text-left text-surface-500 border-b border-surface-200">
            <th className="py-2 pr-2">Person</th><th className="py-2 px-2 text-right">Planned</th><th className="py-2 px-2 text-right">Worked</th><th className="py-2 px-2 text-right">Unallocated</th>
            {days.map((d) => <th key={d} className="py-2 px-1.5 text-right font-medium">{weekday(d)}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.people.map(({ recipient, totals, unallocatedDays, unallocatedFlag, periods }) => (
            <tr key={recipient.id} className="border-b border-surface-100 align-top">
              <td className="py-2 pr-2"><div className="font-medium">{recipient.name}</div><div className="text-xs text-surface-500">{recipient.trade}</div>{unallocatedFlag && <Badge tone="danger">{unallocatedDays} days unallocated</Badge>}</td>
              <td className="py-2 px-2 text-right text-num whitespace-nowrap">{hours(totals.plannedMinutes)}</td>
              <td className="py-2 px-2 text-right text-num whitespace-nowrap">{hours(totals.workedMinutes)}</td>
              <td className="py-2 px-2 text-right"><Unallocated minutes={totals.unallocatedMinutes} provisional={totals.provisional} /></td>
              {days.map((d) => {
                const p = periods.find((x) => x.from === d);
                if (!p) return <td key={d} className="py-2 px-1.5 text-right text-surface-500">—</td>;
                const sent = p.status !== null && p.status !== 'OPEN' && p.status !== 'RETURNED';
                return (
                  <td key={d} className={`py-2 px-1.5 text-right ${p.projected ? 'bg-surface-50' : ''}`}>
                    <div className="text-num">{hours(sent ? p.workedMinutes : p.plannedMinutes)} <span className="text-xs text-surface-500">{sent ? 'worked' : p.projected ? 'to come' : 'planned'}</span></div>
                    <div className={`text-xs text-num whitespace-nowrap ${p.unallocatedMinutes > 0 ? 'text-warning-700' : 'text-surface-500'}`}>{hours(p.unallocatedMinutes)} unallocated</div>
                    {p.overbookedMinutes > 0 && <Badge tone="danger" title={`${hours(p.overbookedMinutes)} more than the day holds`}>Overbooked</Badge>}
                    {p.status === 'CLOSED' && <Badge tone="danger">Closed at zero</Badge>}
                    {p.noClockOut && <Badge tone="warning">No clock-out</Badge>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Who is busy, a day or a week at a time; days to come are what the plan gives. With `ahead`, it opens on the week ahead. */
function BusyTab({ ahead }: { ahead: boolean }) {
  const coming = weekAhead(today());
  const [week, setWeek] = useState(ahead);
  const [date, setDate] = useState(ahead ? coming : today());
  const [page, setPage] = useState(1);
  const from = week ? startOfWeek(date) : date;
  const to = week ? addDays(from, 6) : date;
  const busy = useApi<Workload>(`/job-cards/workload?from=${from}&to=${to}${page > 1 ? `&page=${page}` : ''}`);
  const go = (d: string, byWeek: boolean) => { setDate(d); setWeek(byWeek); setPage(1); };
  return (
    <section>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div className="flex gap-1" role="group" aria-label="Period">
          <Button size="sm" variant={week ? 'ghost' : 'primary'} aria-pressed={!week} onClick={() => go(date, false)}>Day</Button>
          <Button size="sm" variant={week ? 'primary' : 'ghost'} aria-pressed={week} onClick={() => go(date, true)}>Week</Button>
        </div>
        <DayPicker date={from} onChange={(d) => go(d, week)} week={week} />
        <Button size="sm" variant="secondary" disabled={week && from === coming} onClick={() => go(coming, true)}>Week ahead</Button>
      </div>
      <Loaded from={busy}>
        {(d) => (d.from !== from || d.to !== to ? <Skeleton h={160} /> : d.people.length === 0 ? <EmptyState title={week ? 'No job cards for this week' : 'No job cards for this day'} description={to >= today() ? 'The plan gives nobody work here either.' : undefined} /> : (
          <>
            <dl className="flex flex-wrap gap-x-10 gap-y-3 mb-4">
              {([['Worked on jobs', d.totals.workedMinutes], ['Planned, still to come', d.totals.projectedMinutes || undefined], ['Unallocated', d.totals.unallocatedMinutes], ['Overtime clocked', from > today() ? undefined : d.totals.overtimeMinutes]] as const).map(([label, m]) => m !== undefined && (
                <div key={label}><dt className="text-sm text-surface-500">{label}</dt><dd className="text-2xl font-semibold text-num">{hours(m)}{label === 'Unallocated' && d.totals.provisionalPeople > 0 && <> <Badge tone="neutral">{d.totals.provisionalPeople === d.totals.people ? 'Provisional' : 'Partly provisional'}</Badge></>}</dd></div>
              ))}
            </dl>
            {!!d.totals.overtimeMinutes && d.totals.settledUnallocatedMinutes > 0 && (
              <Alert tone="warning" title={`Overtime ${week ? 'in a week' : 'on a day'} with unallocated hours`} className="mb-4">{hours(d.totals.overtimeMinutes)} of overtime was clocked, with {hours(d.totals.settledUnallocatedMinutes)} unallocated.</Alert>
            )}
            {week ? <BusyWeek data={d} /> : <ul className="space-y-3" aria-label={`Who was busy on ${date}`}>{d.people.map((p) => <BusyDay key={p.recipient.id} person={p} />)}</ul>}
            {(page > 1 || d.nextPage) && (
              <div className="flex items-center gap-2 mt-4 text-sm">
                <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous people</Button>
                <Button size="sm" variant="secondary" disabled={!d.nextPage} onClick={() => setPage(d.nextPage!)}>More people</Button>
                <span className="text-surface-500">{d.totals.people} people. The figures above are for all of them.</span>
              </div>
            )}
            {to >= today() && <p className="text-sm text-surface-600 mt-4">Days to come are what the plan gives if everything goes to plan. They are worked out afresh each time, and nothing is given out until the morning.</p>}
            <p className="text-xs text-surface-500 mt-4">{!week && 'Green is worked on jobs, grey is planned with the timesheet still to come, red is unallocated. '}Plan people’s hours on <Link className="text-brand-600 hover:underline" to="/projects/board">their projects</Link>.</p>
          </>
        ))}
      </Loaded>
    </section>
  );
}

/** Someone's own week, Monday to Sunday: the server sends nobody else's, whatever is asked for (ADR-074). */
function MyWeekTab() {
  const [date, setDate] = useState(today());
  const monday = startOfWeek(date);
  const week = useApi<Workload>(`/job-cards/workload?from=${monday}&to=${addDays(monday, 6)}`);
  return (
    <section>
      <div className="mb-4"><DayPicker date={date} onChange={setDate} week /></div>
      <Loaded from={week}>
        {(d) => {
          if (d.from !== monday) return <Skeleton h={160} />;
          const me = d.people[0];
          if (!me) return <EmptyState title="No job cards this week" description="Your days appear here once you have a card." />;
          const row = (f: (typeof me)['totals']) => (
            <>
              <td className="py-2 px-1 text-right text-num">{hours(f.plannedMinutes)}</td>
              <td className="py-2 px-1 text-right text-num">{hours(f.workedMinutes)}</td>
              <td className="py-2 px-1 text-right text-num">{overUnder(f.varianceMinutes)}</td>
              <td className="py-2 pl-1 text-right"><Unallocated minutes={f.unallocatedMinutes} provisional={f.provisional} /></td>
            </>
          );
          return (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" aria-label="My week">
                <thead>
                  <tr className="text-left text-surface-500 border-b border-surface-200">
                    <th className="py-2 pr-1">Day</th><th className="py-2 px-1 text-right">Planned</th><th className="py-2 px-1 text-right">Worked</th>
                    <th className="py-2 px-1 text-right">Over or under</th><th className="py-2 pl-1 text-right">Unallocated</th>
                  </tr>
                </thead>
                <tbody>
                  {me.periods.map((p) => (
                    <tr key={p.from} className="border-b border-surface-100">
                      <td className="py-2 pr-1"><div className="whitespace-nowrap">{formatDay(p.from)}</div>{p.status ? <Badge tone={CARD_STATUS_TONE[p.status]}>{CARD_STATUS_LABEL[p.status]}</Badge> : <Badge tone="neutral">To come</Badge>}</td>
                      {row(p)}
                    </tr>
                  ))}
                  <tr className="font-medium"><td className="py-2 pr-1">Week</td>{row(me.totals)}</tr>
                </tbody>
              </table>
            </div>
          );
        }}
      </Loaded>
    </section>
  );
}
