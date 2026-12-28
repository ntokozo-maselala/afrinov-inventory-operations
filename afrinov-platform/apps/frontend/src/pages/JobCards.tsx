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
import { EmptyState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { Loaded } from '../components/Loaded';
import { PersonName } from '../components/PersonName';
import { PersonWeek } from '../components/PersonWeek';
import { RangePicker } from '../components/RangePicker';
import { BusyDay, BusyRange } from '../components/WhoIsBusy';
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
import { addDays, today, weekAhead } from '../lib/dates';
import { dayOf, rangeOf, type DateRange } from '../lib/range';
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
      {open === 'busy' && (seesWorkload ? <BusyTab ahead={director} /> : <MyWeek />)}
      {open === 'timesheets' && <TimesheetsTab opens={seesWorkload} />}
      {open === 'nocard' && <NoCardTab canRecord={hasPermission('time:record')} canApprove={hasPermission('time:approve')} />}
    </div>
  );
}

/** A day, with a step back and on. */
function DayPicker({ date, onChange, max }: { date: string; onChange: (d: string) => void; max: string }) {
  return (
    <div className="flex items-end gap-2">
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, -1))} aria-label="Day before"><Icon.ChevronLeft size={14} /></Button>
      <Field label="Day" htmlFor="card-day"><Input id="card-day" type="date" value={date} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} /></Field>
      <Button size="sm" variant="ghost" onClick={() => onChange(addDays(date, 1))} disabled={date >= max} aria-label="Day after"><Icon.ChevronRight size={14} /></Button>
    </div>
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

/** Someone chosen from a list, with the day their week opens on. */
interface Chosen { id: string; name: string; day: string }

/** Someone's week, and from it a day's card, which closes back to the week. */
function PersonModal({ person, onClose, onChanged }: { person: Chosen; onClose: () => void; onChanged: () => void }) {
  const [date, setDate] = useState(person.day);
  const [cardId, setCardId] = useState<string | null>(null);
  if (cardId) return <CardModal id={cardId} back="Back to the week" onClose={() => setCardId(null)} onDone={() => { setCardId(null); onChanged(); }} />;
  return (
    <Modal open onClose={onClose} size="xl" title={`${person.name}’s week`} footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      <PersonWeek person={person} date={date} onDate={setDate} onOpenCard={setCardId} />
    </Modal>
  );
}

/** The pages of a list that comes so many at a time; nothing when it is all there. */
function Pager({ page, next, onPage, what, children }: { page: number; next: number | null; onPage: (p: number) => void; what: string; children: React.ReactNode }) {
  if (page === 1 && !next) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 mt-4 text-sm">
      <Button size="sm" variant="secondary" disabled={page === 1} onClick={() => onPage(page - 1)}>Previous {what}</Button>
      <Button size="sm" variant="secondary" disabled={!next} onClick={() => onPage(next!)}>More {what}</Button>
      <span className="text-surface-500">{children}</span>
    </div>
  );
}

const workloadPath = (r: DateRange, page: number) => `/job-cards/workload?from=${r.from}&to=${r.to}${page > 1 ? `&page=${page}` : ''}`;

/** Everyone's job cards: a day's, each to open, or each person's totals over longer. */
function DayTab() {
  const [range, setRange] = useState(() => rangeOf('day', today()));
  return (
    <section>
      <div className="mb-4"><RangePicker value={range} onChange={setRange} /></div>
      {range.from === range.to ? <EveryoneDay date={range.from} /> : <EveryoneRange key={`${range.from} ${range.to}`} range={range} />}
    </section>
  );
}

function EveryoneRange({ range }: { range: DateRange }) {
  const [page, setPage] = useState(1);
  const [person, setPerson] = useState<Chosen | null>(null);
  const busy = useApi<Workload>(workloadPath(range, page));
  return (
    <>
      <Loaded from={busy} path={workloadPath(range, page)}>
        {(d) => (d.people.length === 0 ? <EmptyState title="No job cards for these dates" /> : (
          <>
            <div className="overflow-x-auto surface-card">
              <table className="w-full text-sm" aria-label={`Job cards, ${range.from} to ${range.to}`}>
                <thead>
                  <tr className="text-left text-surface-500 border-b border-surface-200">
                    <th className="py-2 px-3">Person</th><th className="py-2 px-2 text-right">Days</th><th className="py-2 px-2 text-right">Planned</th><th className="py-2 px-2 text-right">Worked so far</th>
                    <th className="py-2 px-2 text-right">Over or under plan</th><th className="py-2 px-3 text-right">Unallocated</th>
                  </tr>
                </thead>
                <tbody>
                  {d.people.map(({ recipient, totals }) => (
                    <tr key={recipient.id} className="border-b border-surface-100">
                      <td className="py-2 px-3"><PersonName recipient={recipient} onOpen={() => setPerson({ ...recipient, day: dayOf(range, today()) })} /></td>
                      <td className="py-2 px-2 text-right text-num">{totals.days}</td>
                      <td className="py-2 px-2 text-right text-num">{hours(totals.plannedMinutes)}</td>
                      <td className="py-2 px-2 text-right text-num">{hours(totals.workedMinutes)}</td>
                      <td className="py-2 px-2 text-right text-num">{overUnder(totals.varianceMinutes)}</td>
                      <td className="py-2 px-3 text-right"><Unallocated minutes={totals.unallocatedMinutes} provisional={totals.provisional} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} next={d.nextPage} onPage={setPage} what="people">{d.totals.people} people.</Pager>
            <p className="text-sm text-surface-600 mt-2">Over or under plan counts sent timesheets only.{d.totals.projectedMinutes > 0 && ' Days to come are what the plan gives.'}</p>
          </>
        ))}
      </Loaded>
      {person && <PersonModal person={person} onClose={() => setPerson(null)} onChanged={busy.reload} />}
    </>
  );
}

function EveryoneDay({ date }: { date: string }) {
  const toast = useToast();
  const [person, setPerson] = useState<Chosen | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const day = useApi<JobCardDay>(`/job-cards/day/${date}`);
  return (
    <>
      {day.data && day.data.cards.length > 0 && (
        <div className="mb-4">
          <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/job-cards/day/${date}/print`, `Job cards ${date}.pdf`).catch((e: unknown) => { const t = errorToast(e); toast.error(t.title, t.description); })}>Print them all</Button>
        </div>
      )}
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
                            <td className="py-2 px-3"><PersonName recipient={c.recipient} onOpen={() => setPerson({ ...c.recipient, day: date })} /></td>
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
      {person && <PersonModal person={person} onClose={() => setPerson(null)} onChanged={day.reload} />}
    </>
  );
}

const STATUSES: CardStatus[] = ['APPROVED', 'SUBMITTED', 'RETURNED', 'OPEN', 'CLOSED'];

/**
 * Every timesheet of a period and where it stands, then the month's approved
 * hours. With `opens`, a name opens the person's week.
 */
function TimesheetsTab({ opens }: { opens: boolean }) {
  const toast = useToast();
  const [range, setRange] = useState(() => rangeOf('month', today()));
  const [status, setStatus] = useState<CardStatus | ''>('');
  const [chosen, setChosen] = useState<{ id: string; name: string } | null>(null);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [person, setPerson] = useState<Chosen | null>(null);
  const { from, to } = range;
  const query = new URLSearchParams({ from, to, ...(status ? { status } : {}), ...(chosen ? { recipientId: chosen.id } : {}) });
  const path = `/job-cards/timesheets?${query}${page > 1 ? `&page=${page}` : ''}`;
  const report = useApi<TimesheetReport>(path);
  // The last answer for these dates: the choices stay in place while the next rows come.
  const [last, setLast] = useState<TimesheetReport | null>(null);
  if (report.data && report.data !== last) setLast(report.data);
  const known = last?.from === from && last.to === to ? last : null;
  // Someone with nothing in the new dates is still the one chosen.
  const people = [...(known?.people ?? []), ...(chosen && !known?.people.some((p) => p.id === chosen.id) ? [chosen] : [])];
  return (
    <section className="space-y-4">
      <RangePicker value={range} onChange={(r) => { setRange(r); setPage(1); }}>
        <Field label="Person" htmlFor="ts-person">
          <Select id="ts-person" value={chosen?.id ?? ''} onChange={(e) => { setChosen(people.find((p) => p.id === e.target.value) ?? null); setPage(1); }}>
            <option value="">Everyone</option>
            {people.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
        </Field>
        <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/job-cards/timesheets/export?${query}`, `Timesheets ${from} to ${to}.xlsx`).catch((e: unknown) => { const t = errorToast(e); toast.error(t.title, t.description); })}>Download Excel</Button>
      </RangePicker>
      {known && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Show">
          {(['', ...STATUSES] as const).map((s) => (
            <Button key={s} size="sm" aria-pressed={status === s} variant={status === s ? 'primary' : 'ghost'} onClick={() => { setStatus(s); setPage(1); }}>
              {s ? CARD_STATUS_LABEL[s] : 'All'} ({known.counts[s || 'all']})
            </Button>
          ))}
        </div>
      )}
      <Loaded from={report} path={path}>
        {(d) => {
          const { rows } = d;
          return (
            <>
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
                          <td className="py-2 px-2"><PersonName recipient={r.recipient} onOpen={opens ? () => setPerson({ ...r.recipient, day: r.workDate }) : undefined} /></td>
                          <td className="py-2 px-2">{r.status ? <Badge tone={CARD_STATUS_TONE[r.status]}>{CARD_STATUS_LABEL[r.status]}</Badge> : <Badge tone="neutral">{r.absence ? ABSENCE_LABEL[r.absence] : 'No job card'}</Badge>}{r.note && <p className="text-xs text-surface-600 mt-1">{r.note}</p>}</td>
                          <td className="py-2 px-2">{r.work.length ? r.work.map((w) => <div key={w.what}>{w.what}{w.minutes > 0 && `, ${hours(w.minutes)}`}</div>) : '—'}</td>
                          <td className="py-2 px-2 text-right text-num">{r.absence ? '—' : hours(r.minutes)}</td>
                          <td className="py-2 px-2 text-right">{r.unallocatedMinutes === null ? '—' : <Unallocated minutes={r.unallocatedMinutes} provisional={r.provisional} />}</td>
                          <td className="py-2 px-2 whitespace-nowrap text-num">{r.clock ? `${r.clock.in}–${r.clock.out ?? 'no out'}` : '—'}</td>
                          <td className="py-2 px-2 text-right text-num">{r.paidMinutes === null ? '—' : hours(r.paidMinutes)}</td>
                          <td className="py-2 px-2 text-right text-num">{r.overtimeMinutes === null ? '—' : hours(r.overtimeMinutes)}</td>
                          <td className="py-2 px-2">{r.decidedBy ?? '—'}{r.decidedBy && r.decidedStandIn ? ' (standing in)' : ''}{r.decidedOn && <span className="text-xs text-surface-500"> {formatDay(r.decidedOn)}</span>}</td>
                          <td className="py-2 px-3 text-right">{r.kind === 'CARD'
                            ? <Button size="sm" variant="secondary" onClick={() => setOpenId(r.id)} aria-label={`Open ${r.recipient.name}'s timesheet of ${formatDay(r.workDate)}`}>Open</Button>
                            : null}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <Pager page={page} next={d.nextPage} onPage={setPage} what="timesheets">{d.counts[status || 'all']} timesheets, 100 at a time. The counts above and the hours for pay are for all of them.</Pager>
              <PayTable pay={d.pay} />
            </>
          );
        }}
      </Loaded>
      {openId && <CardModal id={openId} onClose={() => setOpenId(null)} onDone={() => { setOpenId(null); report.reload(); }} />}
      {person && <PersonModal person={person} onClose={() => setPerson(null)} onChanged={report.reload} />}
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

/** A card opened from a list; with `back`, a button that says what closing it goes back to. */
function CardModal({ id, back, onClose, onDone }: { id: string; back?: string; onClose: () => void; onDone: () => void }) {
  const card = useApi<JobCard>(`/job-cards/${id}`);
  const c = card.data;
  return (
    <Modal open onClose={onClose} size="xl" title={c ? `${c.recipient.name}, ${formatDay(c.workDate)}` : 'Timesheet'} footer={back && <Button variant="secondary" onClick={onClose}>{back}</Button>}>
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

/** Who is busy, over any dates; days to come are what the plan gives. With `ahead`, it opens on the week ahead. */
function BusyTab({ ahead }: { ahead: boolean }) {
  const coming = weekAhead(today());
  const [range, setRange] = useState(() => (ahead ? rangeOf('week', coming) : rangeOf('day', today())));
  const [page, setPage] = useState(1);
  const [person, setPerson] = useState<Chosen | null>(null);
  const { from, to } = range;
  const oneDay = from === to;
  const busy = useApi<Workload>(workloadPath(range, page));
  const go = (r: DateRange) => { setRange(r); setPage(1); };
  const open = (r: { id: string; name: string }) => setPerson({ ...r, day: dayOf(range, today()) });
  return (
    <section>
      <div className="mb-4">
        <RangePicker value={range} onChange={go}>
          <Button size="sm" variant="secondary" disabled={range.by === 'week' && from === coming} onClick={() => go(rangeOf('week', coming))}>Week ahead</Button>
        </RangePicker>
      </div>
      <Loaded from={busy} path={workloadPath(range, page)}>
        {(d) => (d.people.length === 0 ? <EmptyState title={oneDay ? 'No job cards for this day' : 'No job cards for these dates'} description={to >= today() ? 'The plan gives nobody work here either.' : undefined} /> : (
          <>
            <dl className="flex flex-wrap gap-x-10 gap-y-3 mb-4">
              {([['Worked on jobs', d.totals.workedMinutes], ['Planned, still to come', d.totals.projectedMinutes || undefined], ['Unallocated', d.totals.unallocatedMinutes], ['Overtime clocked', from > today() ? undefined : d.totals.overtimeMinutes]] as const).map(([label, m]) => m !== undefined && (
                <div key={label}><dt className="text-sm text-surface-500">{label}</dt><dd className="text-2xl font-semibold text-num">{hours(m)}{label === 'Unallocated' && d.totals.provisionalPeople > 0 && <> <Badge tone="neutral">{d.totals.provisionalPeople === d.totals.people ? 'Provisional' : 'Partly provisional'}</Badge></>}</dd></div>
              ))}
            </dl>
            {!!d.totals.overtimeMinutes && d.totals.settledUnallocatedMinutes > 0 && (
              <Alert tone="warning" title={oneDay ? 'Overtime on a day with unallocated hours' : 'Overtime and unallocated hours in the same dates'} className="mb-4">{hours(d.totals.overtimeMinutes)} of overtime was clocked, with {hours(d.totals.settledUnallocatedMinutes)} unallocated.</Alert>
            )}
            {oneDay ? <ul className="space-y-3" aria-label={`Who was busy on ${from}`}>{d.people.map((p) => <BusyDay key={p.recipient.id} person={p} onOpen={() => open(p.recipient)} />)}</ul> : <BusyRange data={d} onOpen={open} />}
            <Pager page={page} next={d.nextPage} onPage={setPage} what="people">{d.totals.people} people. The figures above are for all of them.</Pager>
            {d.people.some((p) => p.periods.some((x) => x.projected)) && <p className="text-sm text-surface-600 mt-4">Days to come are what the plan gives if everything goes to plan. They are worked out afresh each time, and nothing is given out until the morning.</p>}
            <p className="text-xs text-surface-500 mt-4">{oneDay && 'Green is worked on jobs, grey is planned with the timesheet still to come, red is unallocated. '}{d.by !== 'day' && 'Each column is the hours worked of those planned. '}Plan people’s hours on <Link className="text-brand-600 hover:underline" to="/projects/board">their projects</Link>.</p>
          </>
        ))}
      </Loaded>
      {person && <PersonModal person={person} onClose={() => setPerson(null)} onChanged={busy.reload} />}
    </section>
  );
}

/** Someone's own week: the server sends nobody else's, whatever is asked for (ADR-074). */
function MyWeek() {
  const [date, setDate] = useState(today());
  return <PersonWeek date={date} onDate={setDate} />;
}
