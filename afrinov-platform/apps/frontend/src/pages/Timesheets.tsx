// Timesheets (ADR-060): each person's working day, recorded by a timekeeper or
// the Workshop Manager and approved by the Workshop Manager (or the Director
// standing in), never by whoever recorded or changed it. Only an approved day
// counts as hours worked. The server splits every stretch by the overtime
// rules in Settings and prices it; this page shows what it worked out.
import { useMemo, useState } from 'react';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Modal } from '../components/Modal';
import { Field, Input, Select, Textarea } from '../components/Field';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { NoAccess } from '../components/NoAccess';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { api, FRONTEND_ONLY } from '../api/client';
import { errorToast } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { today } from '../lib/dates';
import { formatDay } from '../lib/projectSchedule';
import { formatMoney } from '../lib/poMoney';
import {
  TIMESHEET_STATUS_LABEL, TIMESHEET_STATUS_TONE, clockOf, localTimeFor, minutesText, monthLabel, shiftMonth, stretchesFromSuggestions,
  type Day, type DaySheet, type Suggestion,
} from '../lib/projectControl';

type Tab = 'day' | 'waiting' | 'missing' | 'overtime' | 'activities';

interface BookableStep { stepId: string; stepName: string; scheduleName: string; projectNumber: string; projectName: string | null }
interface Activity { id: string; name: string; active: boolean }

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function Timesheets() {
  const { hasPermission } = usePermissions();
  const canView = hasPermission('time:view');
  const canRecord = hasPermission('time:record');
  const canApprove = hasPermission('time:approve');
  const [tab, setTab] = useState<Tab>('day');
  if (!canView) return <NoAccess title="Timesheets" action="see working days" section={{ label: 'Dashboard', to: '/' }} />;
  if (FRONTEND_ONLY) {
    return (
      <div>
        <PageHeader title="Timesheets" description="Each person's working day, recorded and approved." />
        <EmptyState title="Not in the demo build" description="Timesheets need the platform's server: the demo build doesn't include them." />
      </div>
    );
  }
  const tabs: Array<[Tab, string, boolean]> = [
    ['day', 'Day sheet', true],
    ['waiting', 'Waiting for approval', true],
    ['missing', 'Not recorded', true],
    ['overtime', 'Overtime', true],
    ['activities', 'Workshop activities', canApprove],
  ];
  return (
    <div>
      <PageHeader
        title="Timesheets"
        description="Each person's working day: when they clocked in and out, and what the time went on. Recorded by the timekeeper or the Workshop Manager, approved by the Workshop Manager. Only approved time counts."
      />
      <div className="flex flex-wrap gap-1 mb-4" role="tablist" aria-label="Timesheets">
        {tabs.filter(([, , show]) => show).map(([id, label]) => (
          <Button key={id} size="sm" role="tab" aria-selected={tab === id} variant={tab === id ? 'primary' : 'ghost'} onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>
      {tab === 'day' && <DaySheetTab canRecord={canRecord} canApprove={canApprove} />}
      {tab === 'waiting' && <WaitingTab canRecord={canRecord} canApprove={canApprove} />}
      {tab === 'missing' && <MissingTab />}
      {tab === 'overtime' && <OvertimeTab />}
      {tab === 'activities' && <ActivitiesTab />}
    </div>
  );
}

function FlagBadges({ day }: { day: Day }) {
  const f = day.flags;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {f.missingClockOut && <Badge tone="warning">No clock-out</Badge>}
      {f.pastMidnight && <Badge tone="warning">Past midnight</Badge>}
      {f.pastOvertimeWindow && <Badge tone="warning">Past overtime window</Badge>}
      {f.overDailyLimit && <Badge tone="warning">Over daily overtime limit</Badge>}
      {f.overWeeklyLimit && <Badge tone="warning">Over weekly overtime limit</Badge>}
      {day.entries.some((e) => e.offCrew) && <Badge tone="neutral">Off crew</Badge>}
    </span>
  );
}

function DaySheetTab({ canRecord, canApprove }: { canRecord: boolean; canApprove: boolean }) {
  const [date, setDate] = useState(today());
  const sheet = useApi<DaySheet>(`/timesheets/day/${date}`);
  const [open, setOpen] = useState<{ person: DaySheet['people'][number]['recipient']; day: Day | null; suggestions: Suggestion[] } | null>(null);
  const rows = sheet.data?.people ?? [];
  const recorded = rows.filter((r) => r.timesheet).length;
  return (
    <section>
      <div className="flex flex-wrap items-end gap-2 mb-3">
        <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, -1))} aria-label="Day before"><Icon.ChevronLeft size={14} /></Button>
        <Field label="Day" htmlFor="sheet-day"><Input id="sheet-day" type="date" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} /></Field>
        <Button size="sm" variant="ghost" onClick={() => setDate(addDays(date, 1))} disabled={date >= today()} aria-label="Day after"><Icon.ChevronRight size={14} /></Button>
        {sheet.data && (
          <p className="text-sm text-surface-600 ml-2">
            {formatDay(date)}{!sheet.data.workingDay && <> · <Badge tone="info">Not a working day</Badge></>} · {recorded} of {rows.length} recorded · ordinary time from {sheet.data.ordinaryDayStart.slice(11)}, overtime from {sheet.data.overtimeFrom.slice(11)}
          </p>
        )}
      </div>
      {sheet.error && !sheet.stale && <ErrorState error={sheet.error} onRetry={sheet.reload} />}
      {sheet.stale && <StaleDataNotice error={sheet.error} onRetry={sheet.reload} />}
      {sheet.loading && !sheet.data && <Skeleton h={200} />}
      {sheet.data && rows.length === 0 && (
        <EmptyState title="Nobody to record" description="Days are recorded for active workers and contractors with a trade. Give each their trade on Recipients." />
      )}
      {sheet.data && rows.length > 0 && (
        <div className="overflow-x-auto surface-card">
          <table className="w-full text-sm" aria-label={`Day sheet for ${date}`}>
            <thead>
              <tr className="text-left text-surface-500 border-b border-surface-200">
                <th className="py-2 px-3">Person</th>
                <th className="py-2 px-2">Day</th>
                <th className="py-2 px-2">Clock</th>
                <th className="py-2 px-2 text-right">Worked</th>
                <th className="py-2 px-2 text-right">On projects</th>
                <th className="py-2 px-2 text-right">Overtime</th>
                <th className="py-2 px-2">Flags</th>
                <th className="py-2 px-3"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ recipient, timesheet: t, suggestions }) => (
                <tr key={recipient.id} className="border-b border-surface-100 align-top">
                  <td className="py-2 px-3">
                    <div className="font-medium">{recipient.name}</div>
                    <div className="text-xs text-surface-500">{recipient.trade?.role}</div>
                    {!t && suggestions.length > 0 && (
                      <div className="text-xs text-surface-600 mt-0.5">Plan suggests: {suggestions.map((s) => `${s.stepName} ${Number(s.hours)} h (${s.projectNumber})`).join('; ')}</div>
                    )}
                  </td>
                  <td className="py-2 px-2">{t ? <Badge tone={TIMESHEET_STATUS_TONE[t.status]}>{TIMESHEET_STATUS_LABEL[t.status]}</Badge> : <span className="text-surface-400">Not recorded</span>}</td>
                  <td className="py-2 px-2 whitespace-nowrap">{t ? `${clockOf(t.clockIn, t.workDate)}–${t.clockOut ? clockOf(t.clockOut, t.workDate) : '?'}` : '—'}</td>
                  <td className="py-2 px-2 text-right text-num">{t ? minutesText(t.totals.workedMinutes) : '—'}</td>
                  <td className="py-2 px-2 text-right text-num">{t ? minutesText(t.totals.projectMinutes) : '—'}</td>
                  <td className="py-2 px-2 text-right text-num">{t ? minutesText(t.totals.overtimeMinutes) : '—'}</td>
                  <td className="py-2 px-2">{t && <FlagBadges day={t} />}</td>
                  <td className="py-2 px-3 text-right whitespace-nowrap">
                    {t ? (
                      <Button size="sm" variant="secondary" onClick={() => setOpen({ person: recipient, day: t, suggestions })}>Open</Button>
                    ) : canRecord ? (
                      <Button size="sm" variant="primary" onClick={() => setOpen({ person: recipient, day: null, suggestions })}>Record</Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && (
        <DayDialog
          workDate={date} person={open.person} day={open.day} suggestions={open.suggestions}
          ordinaryStart={sheet.data?.ordinaryDayStart.slice(11) ?? '07:00'}
          canRecord={canRecord} canApprove={canApprove && !!open.day?.canDecide}
          onClose={() => setOpen(null)} onChanged={() => { setOpen(null); sheet.reload(); }}
        />
      )}
    </section>
  );
}

interface StretchRow { start: string; end: string; target: string; note: string }

/** "step:<id>" or "activity:<id>". */
const targetOf = (e: { step: { id: string } | null; activity: { id: string } | null }) => (e.step ? `step:${e.step.id}` : e.activity ? `activity:${e.activity.id}` : '');

/** Recording, changing and deciding on one person's day. */
function DayDialog({ workDate, person, day, suggestions, ordinaryStart, canRecord, canApprove, onClose, onChanged }: {
  workDate: string; person: DaySheet['people'][number]['recipient']; day: Day | null; suggestions: Suggestion[]; ordinaryStart: string;
  canRecord: boolean; canApprove: boolean; onClose: () => void; onChanged: () => void;
}) {
  const toast = useToast();
  const editable = canRecord && (!day || day.status === 'DRAFT' || day.status === 'RETURNED');
  const steps = useApi<BookableStep[]>(editable ? '/timesheets/bookable-steps' : null);
  const activities = useApi<Activity[]>(editable ? '/work-activities' : null);
  const history = useApi<Array<{ seq: number; kind: string; at: string; actor: { name: string }; reason: string | null }>>(day ? `/timesheets/${day.id}/history` : null);
  const [current, setCurrent] = useState<Day | null>(day);
  const [clockIn, setClockIn] = useState(day ? day.clockIn.slice(11) : ordinaryStart);
  const [clockOut, setClockOut] = useState(day?.clockOut ? day.clockOut.slice(11) : '');
  const [note, setNote] = useState(day?.note ?? '');
  const [rows, setRows] = useState<StretchRow[]>(() => day
    ? day.entries.map((e) => ({ start: e.start.slice(11), end: e.end.slice(11), target: targetOf(e), note: e.note ?? '' }))
    : stretchesFromSuggestions(ordinaryStart, suggestions).map((s) => ({ start: s.start, end: s.end, target: `step:${s.stepId}`, note: '' })));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idemCreate = useIdempotencyKey('timesheet-create');
  const idemDecide = useIdempotencyKey('timesheet-decision');

  const stepOptions = useMemo(() => {
    const byProject = new Map<string, BookableStep[]>();
    for (const s of steps.data ?? []) byProject.set(s.projectNumber, [...(byProject.get(s.projectNumber) ?? []), s]);
    return [...byProject.entries()];
  }, [steps.data]);
  // A stretch already on a step no longer offered (its schedule done since) keeps it.
  const kept = (day?.entries ?? []).filter((e) => e.step && !(steps.data ?? []).some((s) => s.stepId === e.step!.id));

  function body() {
    const at = (hhmm: string) => localTimeFor(workDate, clockIn, hhmm);
    const inAt = `${workDate}T${clockIn}`;
    if (!/^\d{2}:\d{2}$/.test(clockIn)) throw new Error('Give the clock-in as HH:MM.');
    const out = clockOut ? at(clockOut) : null;
    if (clockOut && !out) throw new Error('Give the clock-out as HH:MM.');
    const entries = rows.filter((r) => r.start || r.end || r.target).map((r, i) => {
      const start = at(r.start);
      const end = at(r.end);
      if (!start || !end) throw new Error(`Give stretch ${i + 1} its start and end as HH:MM.`);
      if (!r.target) throw new Error(`Say what stretch ${i + 1} was spent on.`);
      const [kind, id] = r.target.split(':') as ['step' | 'activity', string];
      return { start, end, ...(kind === 'step' ? { stepId: id } : { activityId: id }), note: r.note.trim() || null };
    });
    return { clockIn: inAt, clockOut: out, note: note.trim() || null, entries };
  }

  async function run(fn: () => Promise<Day | void>) {
    setError(null);
    setBusy(true);
    try {
      const d = await fn();
      if (d) setCurrent(d);
    } catch (err) {
      setError(err instanceof Error && !('code' in err) ? err.message : errorToast(err).description || errorToast(err).title);
    } finally {
      setBusy(false);
    }
  }

  const save = (thenSubmit: boolean) => run(async () => {
    const b = body();
    let saved: Day;
    if (!current) {
      const payload = { recipientId: person.id, workDate, ...b };
      try {
        saved = await api.post<Day>('/timesheets', payload, { idempotencyKey: idemCreate.keyFor(payload) });
        idemCreate.confirm();
      } catch (err) { idemCreate.resolve(err); throw err; }
    } else {
      saved = await api.put<Day>(`/timesheets/${current.id}`, b);
    }
    setCurrent(saved);
    if (!thenSubmit) {
      toast.success(`${person.name}'s day saved as a draft.`);
      return saved;
    }
    const submitted = await api.post<Day>(`/timesheets/${saved.id}/submit`);
    toast.success(`${person.name}'s day sent for approval.`);
    onChanged();
    return submitted;
  });

  const decide = (path: 'approve' | 'return' | 'reopen') => run(async () => {
    if (path !== 'approve' && !reason.trim()) throw new Error(path === 'return' ? 'Say what to put right.' : 'Say what needs correcting.');
    const payload = path === 'approve' ? undefined : { reason: reason.trim() };
    try {
      const d = await api.post<Day>(`/timesheets/${current!.id}/${path}`, payload, { idempotencyKey: idemDecide.keyFor({ id: current!.id, path, payload }) });
      idemDecide.confirm();
      toast.success(path === 'approve' ? `${person.name}'s day approved.` : path === 'return' ? `${person.name}'s day sent back.` : `${person.name}'s day reopened for correction.`);
      onChanged();
      return d;
    } catch (err) { idemDecide.resolve(err); throw err; }
  });

  const discard = () => run(async () => {
    await api.del(`/timesheets/${current!.id}`);
    toast.success('Draft deleted.');
    onChanged();
  });

  const status = current?.status ?? 'DRAFT';
  const t = current?.totals;
  return (
    <Modal
      open onClose={onClose} size="lg"
      title={`${person.name}, ${formatDay(workDate)}`}
      description={`${person.trade?.role ?? 'No trade'}. Times are South African. A time before the clock-in is read as the next morning, for a night shift.`}
      footer={(
        <>
          {current && current.status === 'DRAFT' && canRecord && (
            <Button variant="ghost" className="mr-auto" onClick={() => void discard()} disabled={busy}>Delete draft</Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>
          {editable && <Button variant="secondary" loading={busy} onClick={() => void save(false)}>Save draft</Button>}
          {editable && <Button variant="primary" loading={busy} onClick={() => void save(true)}>Submit for approval</Button>}
          {canApprove && status === 'SUBMITTED' && <Button variant="secondary" loading={busy} onClick={() => void decide('return')}>Send back</Button>}
          {canApprove && status === 'SUBMITTED' && <Button variant="primary" loading={busy} onClick={() => void decide('approve')}>Approve</Button>}
          {canApprove && status === 'APPROVED' && <Button variant="secondary" loading={busy} onClick={() => void decide('reopen')}>Reopen for correction</Button>}
        </>
      )}
    >
      <div className="space-y-4">
        {current && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge tone={TIMESHEET_STATUS_TONE[status]}>{TIMESHEET_STATUS_LABEL[status]}</Badge>
            <FlagBadges day={current} />
            {current.returnReason && status === 'RETURNED' && <span className="text-warning-700">Sent back: {current.returnReason}</span>}
          </div>
        )}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <Field label="Clock-in" htmlFor="day-in" required>
            <Input id="day-in" type="time" value={clockIn} onChange={(e) => setClockIn(e.target.value)} disabled={!editable} />
          </Field>
          <Field label="Clock-out" htmlFor="day-out" help="Leave blank while it is missing">
            <Input id="day-out" type="time" value={clockOut} onChange={(e) => setClockOut(e.target.value)} disabled={!editable} />
          </Field>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-surface-800 mb-1">What the time went on</h3>
          <div className="space-y-2">
            {rows.map((r, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Field label={i === 0 ? 'From' : ''} htmlFor={`st-start-${i}`} className="w-28">
                  <Input id={`st-start-${i}`} type="time" value={r.start} disabled={!editable} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                </Field>
                <Field label={i === 0 ? 'To' : ''} htmlFor={`st-end-${i}`} className="w-28">
                  <Input id={`st-end-${i}`} type="time" value={r.end} disabled={!editable} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                </Field>
                <Field label={i === 0 ? 'On' : ''} htmlFor={`st-on-${i}`} className="flex-1 min-w-[16rem]">
                  {editable ? (
                    <Select id={`st-on-${i}`} value={r.target} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, target: e.target.value } : x)))}>
                      <option value="">Choose a step or activity…</option>
                      {stepOptions.map(([projectNumber, list]) => (
                        <optgroup key={projectNumber} label={`${projectNumber}${list[0]?.projectName ? ` · ${list[0].projectName}` : ''}`}>
                          {list.map((s) => <option key={s.stepId} value={`step:${s.stepId}`}>{s.stepName} ({s.scheduleName})</option>)}
                        </optgroup>
                      ))}
                      {kept.length > 0 && (
                        <optgroup label="Kept from this day">
                          {kept.map((e) => <option key={e.id} value={`step:${e.step!.id}`}>{e.step!.projectNumber}: {e.step!.name}</option>)}
                        </optgroup>
                      )}
                      <optgroup label="Workshop activities">
                        {(activities.data ?? []).map((a) => <option key={a.id} value={`activity:${a.id}`}>{a.name}</option>)}
                      </optgroup>
                    </Select>
                  ) : (
                    <div className="text-sm py-1">
                      {current?.entries[i]?.step ? `${current.entries[i]!.step!.projectNumber}: ${current.entries[i]!.step!.name}` : current?.entries[i]?.activity?.name ?? '—'}
                      {/* Under its own stretch, however long, so it never wraps onto the next row. */}
                      {current?.entries[i] && (
                        <div className="text-xs text-surface-500">
                          {minutesText(current.entries[i]!.minutes)}
                          {current.entries[i]!.minutes - current.entries[i]!.split.ordinary > 0 && `, of which ${minutesText(current.entries[i]!.minutes - current.entries[i]!.split.ordinary)} overtime`}
                          {current.entries[i]!.cost && ` · ${formatMoney(current.entries[i]!.cost)}`}
                        </div>
                      )}
                    </div>
                  )}
                </Field>
                {editable && <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove stretch ${i + 1}`}><Icon.Trash size={12} /></Button>}
              </div>
            ))}
            {editable && (
              <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />}
                onClick={() => setRows([...rows, { start: rows.at(-1)?.end ?? clockIn, end: '', target: '', note: '' }])}>Add a stretch</Button>
            )}
          </div>
          {editable && <p className="text-xs text-surface-500 mt-1">Leave breaks out: time between the clock times and on no stretch shows as unbooked.</p>}
        </div>

        <Field label="Note" htmlFor="day-note" help="Needed when the day runs past midnight or past the overtime window">
          <Textarea id="day-note" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} disabled={!editable} />
        </Field>

        {t && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-sm" aria-label="The day's totals">
            <div><div className="text-xs text-surface-500">Present</div><div className="text-num">{minutesText(t.attendanceMinutes)}</div></div>
            <div><div className="text-xs text-surface-500">Worked</div><div className="text-num">{minutesText(t.workedMinutes)}</div></div>
            <div><div className="text-xs text-surface-500">On projects</div><div className="text-num">{minutesText(t.projectMinutes)}</div></div>
            <div><div className="text-xs text-surface-500">Unbooked</div><div className="text-num">{minutesText(t.unbookedMinutes)}</div></div>
            <div>
              <div className="text-xs text-surface-500">Overtime</div>
              <div className="text-num">{minutesText(t.overtimeMinutes)}</div>
              {t.overtimeMinutes > 0 && (
                <div className="text-xs text-surface-500">
                  {[['weekday', t.split.weekdayOvertime], ['Saturday', t.split.saturday], ['Sunday', t.split.sunday], ['holiday', t.split.holiday]]
                    .filter(([, m]) => (m as number) > 0).map(([k, m]) => `${minutesText(m as number)} ${k}`).join(', ')}
                </div>
              )}
            </div>
          </div>
        )}
        {current && (status === 'SUBMITTED' || status === 'APPROVED') && canApprove && (
          <Field label={status === 'SUBMITTED' ? 'If you send it back, say what to put right' : 'If you reopen it, say what needs correcting'} htmlFor="day-reason">
            <Input id="day-reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {history.data && history.data.length > 0 && (
          <details className="text-xs text-surface-600">
            <summary className="cursor-pointer">History ({history.data.length})</summary>
            <ul className="mt-1 space-y-0.5">
              {history.data.map((h) => <li key={h.seq}>{new Date(h.at).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' })}: {h.kind.toLowerCase()} by {h.actor.name}{h.reason ? `: ${h.reason}` : ''}</li>)}
            </ul>
          </details>
        )}
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function WaitingTab({ canRecord, canApprove }: { canRecord: boolean; canApprove: boolean }) {
  const waiting = useApi<Day[]>('/timesheets/waiting');
  const [open, setOpen] = useState<Day | null>(null);
  if (waiting.error && !waiting.stale) return <ErrorState error={waiting.error} onRetry={waiting.reload} />;
  if (!waiting.data) return <Skeleton h={160} />;
  const notice = waiting.stale && <StaleDataNotice error={waiting.error} onRetry={waiting.reload} />;
  if (waiting.data.length === 0) return <>{notice}<EmptyState title="Nothing waiting" description="Every submitted day has been decided." /></>;
  return (
    <>
    {notice}
    <section className="surface-card overflow-x-auto">
      <table className="w-full text-sm" aria-label="Days waiting for approval">
        <thead>
          <tr className="text-left text-surface-500 border-b border-surface-200">
            <th className="py-2 px-3">Day</th><th className="py-2 px-2">Person</th><th className="py-2 px-2 text-right">Worked</th>
            <th className="py-2 px-2 text-right">Overtime</th><th className="py-2 px-2">Flags</th><th className="py-2 px-2">Recorded by</th><th className="py-2 px-3"></th>
          </tr>
        </thead>
        <tbody>
          {waiting.data.map((d) => (
            <tr key={d.id} className="border-b border-surface-100">
              <td className="py-2 px-3 whitespace-nowrap">{formatDay(d.workDate)}</td>
              <td className="py-2 px-2">{d.recipient.name}</td>
              <td className="py-2 px-2 text-right text-num">{minutesText(d.totals.workedMinutes)}</td>
              <td className="py-2 px-2 text-right text-num">{minutesText(d.totals.overtimeMinutes)}</td>
              <td className="py-2 px-2"><FlagBadges day={d} /></td>
              <td className="py-2 px-2">{d.recordedBy.name}</td>
              <td className="py-2 px-3 text-right">
                <Button size="sm" variant={d.canDecide ? 'primary' : 'secondary'} onClick={() => setOpen(d)}>{d.canDecide ? 'Decide' : 'Open'}</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!canApprove && <p className="text-xs text-surface-500 p-3">The Workshop Manager, or the Director standing in, decides on these.</p>}
      {canApprove && waiting.data.some((d) => !d.canDecide) && <p className="text-xs text-surface-500 p-3">Days you recorded or changed are decided by someone else.</p>}
      {open && (
        <DayDialog workDate={open.workDate} person={open.recipient} day={open} suggestions={[]} ordinaryStart={open.clockIn.slice(11)}
          canRecord={canRecord} canApprove={canApprove && !!open.canDecide} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); waiting.reload(); }} />
      )}
    </section>
    </>
  );
}

function MissingTab() {
  const [to, setTo] = useState(today());
  const from = addDays(to, -13);
  const missing = useApi<{ workingDays: number; people: number; missing: Array<{ workDate: string; people: Array<{ id: string; name: string; trade: string | null }> }> }>(`/timesheets/missing?from=${from}&to=${to}`);
  return (
    <section>
      <div className="flex items-end gap-2 mb-3">
        <Field label="Two weeks to" htmlFor="missing-to"><Input id="missing-to" type="date" value={to} max={today()} onChange={(e) => e.target.value && setTo(e.target.value)} /></Field>
        <p className="text-sm text-surface-600">Working days from {formatDay(from)} to {formatDay(to)} with someone&apos;s day not recorded. Leave isn&apos;t recorded in the platform, so this is a prompt, not a rule.</p>
      </div>
      {missing.error && !missing.stale && <ErrorState error={missing.error} onRetry={missing.reload} />}
      {missing.stale && <StaleDataNotice error={missing.error} onRetry={missing.reload} />}
      {missing.data && missing.data.missing.length === 0 && <EmptyState title="Nothing missing" description="Every working day in the fortnight is recorded for everyone." />}
      {missing.data && missing.data.missing.length > 0 && (
        <ul className="space-y-2">
          {missing.data.missing.map((m) => (
            <li key={m.workDate} className="surface-card p-3 text-sm">
              <span className="font-medium">{formatDay(m.workDate)}</span>: {m.people.map((p) => p.name).join(', ')}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface OvertimeHours { ordinary: string; weekdayOvertime: string; saturday: string; sunday: string; holiday: string; overtime: string }

function OvertimeTab() {
  const [month, setMonth] = useState(today().slice(0, 7));
  const ot = useApi<{
    total: OvertimeHours; daysNotApproved: number;
    byPerson: Array<{ recipientId: string; name: string; trade: string | null; hours: OvertimeHours; cost: string | null }>;
    byProject: Array<{ projectNumber: string | null; hours: OvertimeHours; cost: string | null }>;
  }>(`/overtime?month=${month}`);
  const cols = (h: OvertimeHours) => (
    <>
      <td className="py-2 px-2 text-right text-num">{Number(h.ordinary)}</td>
      <td className="py-2 px-2 text-right text-num">{Number(h.weekdayOvertime)}</td>
      <td className="py-2 px-2 text-right text-num">{Number(h.saturday)}</td>
      <td className="py-2 px-2 text-right text-num">{Number(h.sunday)}</td>
      <td className="py-2 px-2 text-right text-num">{Number(h.holiday)}</td>
      <td className="py-2 px-2 text-right text-num font-medium">{Number(h.overtime)}</td>
    </>
  );
  const head = (first: string, money: boolean) => (
    <tr className="text-left text-surface-500 border-b border-surface-200">
      <th className="py-2 px-3">{first}</th><th className="py-2 px-2 text-right">Ordinary h</th><th className="py-2 px-2 text-right">Weekday OT h</th>
      <th className="py-2 px-2 text-right">Saturday h</th><th className="py-2 px-2 text-right">Sunday h</th><th className="py-2 px-2 text-right">Holiday h</th>
      <th className="py-2 px-2 text-right">Overtime h</th>{money && <th className="py-2 px-3 text-right">Cost</th>}
    </tr>
  );
  const money = !!ot.data?.byPerson.some((p) => p.cost !== null);
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Month before"><Icon.ChevronLeft size={14} /></Button>
        <span className="font-medium">{monthLabel(month)}</span>
        <Button size="sm" variant="ghost" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Month after"><Icon.ChevronRight size={14} /></Button>
        <span className="text-sm text-surface-500">Approved days only, by the day each shift began.{ot.data && ot.data.daysNotApproved > 0 && ` ${ot.data.daysNotApproved} ${ot.data.daysNotApproved === 1 ? 'day' : 'days'} in the month not approved yet.`}</span>
      </div>
      {ot.error && !ot.stale && <ErrorState error={ot.error} onRetry={ot.reload} />}
      {ot.stale && <StaleDataNotice error={ot.error} onRetry={ot.reload} />}
      {ot.data && (
        <>
          <div className="surface-card overflow-x-auto">
            <table className="w-full text-sm" aria-label="Overtime by person">
              <thead>{head('Person', money)}</thead>
              <tbody>
                {ot.data.byPerson.map((p) => (
                  <tr key={p.recipientId} className="border-b border-surface-100">
                    <td className="py-2 px-3">{p.name}<span className="text-xs text-surface-500"> {p.trade}</span></td>
                    {cols(p.hours)}
                    {money && <td className="py-2 px-3 text-right text-num">{formatMoney(p.cost)}</td>}
                  </tr>
                ))}
                <tr className="font-medium"><td className="py-2 px-3">All</td>{cols(ot.data.total)}{money && <td />}</tr>
              </tbody>
            </table>
          </div>
          <div className="surface-card overflow-x-auto">
            <table className="w-full text-sm" aria-label="Overtime by project">
              <thead>{head('Project', money)}</thead>
              <tbody>
                {ot.data.byProject.map((p) => (
                  <tr key={p.projectNumber ?? 'none'} className="border-b border-surface-100">
                    <td className="py-2 px-3">{p.projectNumber ?? 'Workshop activities'}</td>
                    {cols(p.hours)}
                    {money && <td className="py-2 px-3 text-right text-num">{formatMoney(p.cost)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-surface-500">Overtime prices time against the project at the trade&apos;s quoted rate and the multipliers in Settings. It isn&apos;t payroll.</p>
        </>
      )}
    </section>
  );
}

function ActivitiesTab() {
  const toast = useToast();
  const list = useApi<Activity[]>('/work-activities?all=true');
  const [name, setName] = useState('');
  async function add() {
    if (!name.trim()) return;
    try {
      await api.post('/work-activities', { name: name.trim() });
      setName('');
      toast.success('Activity added.');
      list.reload();
    } catch (err) { const t = errorToast(err); toast.error(t.title, t.description); }
  }
  async function toggle(a: Activity) {
    try {
      await api.patch(`/work-activities/${a.id}`, { active: !a.active });
      list.reload();
    } catch (err) { const t = errorToast(err); toast.error(t.title, t.description); }
  }
  return (
    <section className="max-w-xl space-y-3">
      <p className="text-sm text-surface-600">What time not on a project goes on. One no longer used is switched off, never deleted, so old days keep its name.</p>
      <div className="flex gap-2">
        <Input aria-label="New activity" placeholder="Machine setting" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        <Button variant="primary" onClick={() => void add()}>Add</Button>
      </div>
      {list.error && !list.stale && <ErrorState error={list.error} onRetry={list.reload} />}
      {list.stale && <StaleDataNotice error={list.error} onRetry={list.reload} />}
      {list.loading && !list.data && <Skeleton h={120} />}
      {list.data && (
        <ul className="surface-card divide-y divide-surface-100">
          {list.data.map((a) => (
            <li key={a.id} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className={a.active ? '' : 'text-surface-400'}>{a.name}{!a.active && ' (not in use)'}</span>
              <Button size="sm" variant="ghost" onClick={() => void toggle(a)}>{a.active ? 'Stop using' : 'Use again'}</Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
