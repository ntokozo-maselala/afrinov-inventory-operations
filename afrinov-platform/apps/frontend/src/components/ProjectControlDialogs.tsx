// The project manager's Project Control dialogs (ADR-060): a step's crew with
// planned hours, and the at-risk flag with its reason.
import { useState } from 'react';
import { Modal } from './Modal';
import { Button } from './Button';
import { Field, Input, Select, Textarea } from './Field';
import { Icon } from './Icon';
import { useApi } from '../hooks/useApi';
import { api } from '../api/client';
import { errorToast } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { today } from '../lib/dates';
import { formatDay } from '../lib/projectSchedule';
import type { ProjectSchedule, ScheduleStep } from '../api/types';

interface Candidate { id: string; name: string; type: string; trade: { id: string; role: string } | null }

/** A crew's planned hours as typed: more than 0, to 2 places. */
const HOURS = /^\d{1,4}(\.\d{1,2})?$/;

export function CrewDialog({ projectNumber, schedule, step, onCancel, onSaved }: {
  projectNumber: string; schedule: ProjectSchedule; step: ScheduleStep;
  onCancel: () => void; onSaved: (schedule: ProjectSchedule, message: string) => void;
}) {
  const people = useApi<Candidate[]>(`/projects/${encodeURIComponent(projectNumber)}/crew-candidates`);
  const [rows, setRows] = useState<Array<{ recipientId: string; hours: string; perDay: string }>>(
    (step.crew ?? []).map((c) => ({ recipientId: c.recipientId, hours: String(Number(c.plannedHours)), perDay: c.hoursPerDay ? String(Number(c.hoursPerDay)) : '' })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('project-step-crew');
  const list = people.data ?? [];
  // Someone already on the crew stays choosable, even if no longer offered (inactive since).
  const known = [...list, ...(step.crew ?? []).filter((c) => !list.some((p) => p.id === c.recipientId)).map((c) => ({ id: c.recipientId, name: `${c.name} (inactive)`, type: 'WORKER', trade: c.trade }))];
  // Hours of the rows with a person, to the cent of an hour: floats add 0.1 + 0.2 as 0.30000000000000004.
  const total = Number(rows.filter((r) => r.recipientId).reduce((s, r) => s + (HOURS.test(r.hours) ? Number(r.hours) : 0), 0).toFixed(2));

  const badDaily = (v: string) => v.trim() !== '' && (!HOURS.test(v) || Number(v) <= 0 || Number(v) > 24);

  async function save() {
    setError(null);
    const chosen = rows.filter((r) => r.recipientId);
    if (rows.some((r) => !r.recipientId && (r.hours.trim() !== '' || r.perDay.trim() !== ''))) { setError('Choose a person for each set of hours, or clear the hours.'); return; }
    if (chosen.some((r) => !HOURS.test(r.hours) || Number(r.hours) <= 0)) { setError('Give each person their planned hours: more than 0, to 2 decimal places.'); return; }
    if (new Set(chosen.map((r) => r.recipientId)).size !== chosen.length) { setError('Each person is on the crew once: add their hours together.'); return; }
    if (chosen.some((r) => badDaily(r.perDay))) { setError('Hours a day are more than 0 and at most 24, or blank.'); return; }
    // Hours a day go with every row once anyone has them, so clearing one clears it.
    const daily = rows.some((r) => r.perDay.trim()) || (step.crew ?? []).some((c) => c.hoursPerDay);
    const body = { crew: chosen.map((r) => ({ recipientId: r.recipientId, plannedHours: Number(r.hours), ...(daily ? { hoursPerDay: r.perDay.trim() ? Number(r.perDay) : null } : {}) })) };
    setBusy(true);
    try {
      const saved = await api.put<ProjectSchedule>(`/project-steps/${step.id}/crew`, body, { idempotencyKey: idem.keyFor({ stepId: step.id, ...body }) });
      idem.confirm();
      onSaved(saved, `${step.name}: crew saved, ${total} h planned.`);
    } catch (err) {
      idem.resolve(err);
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onCancel} size="lg"
      title={`Crew for ${step.name}`}
      description={`${schedule.name}. Planned hours are effort, not days: a one-day step can hold 2 hours. Hours already recorded stay when someone is taken off.`}
      footer={(
        <>
          <span className="mr-auto text-sm text-surface-600 text-num">{total} h planned</span>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>Save crew</Button>
        </>
      )}
    >
      <div className="space-y-2">
        {people.error && <p className="text-sm text-danger-700" role="alert">{errorToast(people.error).title}</p>}
        {rows.length === 0 && <p className="text-sm text-surface-500">Nobody on this step yet.</p>}
        {rows.map((r, i) => {
          const person = known.find((p) => p.id === r.recipientId);
          return (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <Field label={i === 0 ? 'Person' : ''} htmlFor={`crew-person-${i}`} className="flex-1 min-w-[14rem]">
                <Select id={`crew-person-${i}`} aria-label={i === 0 ? undefined : `Person ${i + 1}`} value={r.recipientId} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, recipientId: e.target.value } : x)))}>
                  <option value="">Choose a person…</option>
                  {known.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.trade}>{p.name}{p.trade ? ` · ${p.trade.role}` : ' · no trade yet'}</option>
                  ))}
                </Select>
              </Field>
              <Field label={i === 0 ? 'Planned hours' : ''} htmlFor={`crew-hours-${i}`} className="w-32">
                <Input id={`crew-hours-${i}`} inputMode="decimal" className="text-right font-mono" value={r.hours}
                  invalid={r.hours !== '' && !HOURS.test(r.hours)}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))} aria-label={`Planned hours for ${person?.name ?? 'this person'}`} />
              </Field>
              <Field label={i === 0 ? 'Hours a day' : ''} htmlFor={`crew-daily-${i}`} className="w-28">
                <Input id={`crew-daily-${i}`} inputMode="decimal" className="text-right font-mono" value={r.perDay} invalid={badDaily(r.perDay)}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, perDay: e.target.value } : x)))} aria-label={`Hours a day for ${person?.name ?? 'this person'}`} />
              </Field>
              <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Take ${person?.name ?? 'this person'} off the crew`}><Icon.Trash size={12} /></Button>
            </div>
          );
        })}
        <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />} onClick={() => setRows([...rows, { recipientId: '', hours: '', perDay: '' }])}>Add a person</Button>
        <p className="text-xs text-surface-500">Hours a day go on the person’s job card. Left blank, their hours are spread evenly to the step’s end.</p>
        <p className="text-xs text-surface-500">Only workers and contractors with a trade can be on a crew: the trade prices their hours and decides which allowance they count against. Set it on Recipients.</p>
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const isDayOff = (day: string, closed: ReadonlySet<string>) => closed.has(day) || [0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay());
/** Today if it is a weekend or closed day, else the next that is. */
function nextDayOff(closed: ReadonlySet<string>): string {
  let day = today();
  while (!isDayOff(day, closed)) day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  return day;
}

/** Giving out a step's work for a weekend or other closed day (ADR-074): who of its crew, and their hours. */
export function DayOffWorkDialog({ step, closedDays, onCancel, onSaved }: {
  step: ScheduleStep; closedDays: ReadonlySet<string>; onCancel: () => void; onSaved: (schedule: ProjectSchedule, message: string) => void;
}) {
  const given = (day: string) => Object.fromEntries((step.dayOffWork ?? []).filter((w) => w.workDate === day).map((w) => [w.recipientId, String(Number(w.hours))]));
  const [day, setDay] = useState(() => nextDayOff(closedDays));
  const [hours, setHours] = useState<Record<string, string>>(() => given(day));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('project-step-day-off');
  const crew = step.crew ?? [];
  const other = [...new Set((step.dayOffWork ?? []).map((w) => w.workDate))].filter((d) => d !== day && d >= today()).sort();
  const bad = (v: string) => v.trim() !== '' && (!HOURS.test(v.trim()) || Number(v) < 0.25 || Number(v) > 24);

  async function save() {
    setError(null);
    if (!isDayOff(day, closedDays)) { setError(`${formatDay(day)} is a working day: its cards come from the plan. Change the crew instead.`); return; }
    if (crew.some((c) => bad(hours[c.recipientId] ?? ''))) { setError('Hours are from 0.25 to 24, or blank for nobody.'); return; }
    const body = { workDate: day, people: crew.filter((c) => hours[c.recipientId]?.trim()).map((c) => ({ recipientId: c.recipientId, hours: Number(hours[c.recipientId]) })) };
    setBusy(true);
    try {
      const saved = await api.put<ProjectSchedule>(`/project-steps/${step.id}/day-off-work`, body, { idempotencyKey: idem.keyFor({ stepId: step.id, ...body }) });
      idem.confirm();
      onSaved(saved, body.people.length ? `${step.name}: work given out for ${formatDay(day)}.` : `${step.name}: nobody works on ${formatDay(day)}.`);
    } catch (err) {
      idem.resolve(err);
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onCancel} size="md" title={`Weekend or closed-day work on ${step.name}`}
      description="Each person gets a job card that day with these hours on it. Once a card is out, what is on it doesn’t change."
      footer={(
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>Give out the work</Button>
        </>
      )}
    >
      <div className="space-y-3">
        <Field label="Day" htmlFor="day-off-day" required help="A weekend, public holiday or other closed day. One just past can be put in until its deadline.">
          <Input id="day-off-day" type="date" className="w-48" value={day} onChange={(e) => { if (e.target.value) { setDay(e.target.value); setHours(given(e.target.value)); } }} />
        </Field>
        {crew.map((c) => (
          <div key={c.recipientId} className="flex items-center gap-3">
            <label htmlFor={`day-off-${c.recipientId}`} className="flex-1 text-sm">{c.name}{c.trade ? <span className="text-surface-500"> · {c.trade.role}</span> : null}</label>
            <Input id={`day-off-${c.recipientId}`} inputMode="decimal" placeholder="Hours" className="w-28 text-right font-mono" value={hours[c.recipientId] ?? ''} invalid={bad(hours[c.recipientId] ?? '')}
              onChange={(e) => setHours({ ...hours, [c.recipientId]: e.target.value })} aria-label={`Hours for ${c.name}`} />
          </div>
        ))}
        {other.length > 0 && <p className="text-xs text-surface-500">Also given out: {other.map(formatDay).join(', ')}.</p>}
        <p className="text-xs text-surface-500">Only people on the step’s crew are listed. Add someone under Crew first.</p>
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** Opening a finished step again: who redoes the work, the hours it needs, and why (ADR-073). */
export function ReworkDialog({ projectNumber, step, onCancel, onSaved }: {
  projectNumber: string; step: ScheduleStep; onCancel: () => void; onSaved: (schedule: ProjectSchedule, message: string) => void;
}) {
  const people = useApi<Candidate[]>(`/projects/${encodeURIComponent(projectNumber)}/crew-candidates`);
  const [who, setWho] = useState('');
  const [hours, setHours] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bad, setBad] = useState<'who' | 'hours' | 'why' | null>(null);
  const idem = useIdempotencyKey('project-step-rework');
  const refuse = (field: 'who' | 'hours' | 'why', message: string) => { setBad(field); setError(message); };

  async function save() {
    setError(null);
    setBad(null);
    if (!who) return refuse('who', 'Choose who does the work.');
    if (!HOURS.test(hours) || Number(hours) < 0.25 || Number(hours) > 999) return refuse('hours', 'Give the hours it needs, from 0.25 to 999.');
    if (!reason.trim()) return refuse('why', 'Say why it has to be done again.');
    const body = { recipientId: who, hours: Number(hours), reason: reason.trim() };
    setBusy(true);
    try {
      const saved = await api.post<ProjectSchedule>(`/project-steps/${step.id}/rework`, body, { idempotencyKey: idem.keyFor({ stepId: step.id, ...body }) });
      idem.confirm();
      onSaved(saved, `${step.name} is open again for rework.`);
    } catch (err) {
      idem.resolve(err);
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onCancel} size="md" title={`Rework ${step.name}`}
      description="Opens the finished step again. The work is on the person’s job card from the next morning."
      footer={(
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>Open for rework</Button>
        </>
      )}
    >
      <div className="space-y-3">
        {people.error && <p className="text-sm text-danger-700" role="alert">{errorToast(people.error).title}</p>}
        <Field label="Who does it" htmlFor="rework-who" required>
          <Select id="rework-who" invalid={bad === 'who'} value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Choose a person…</option>
            {(people.data ?? []).filter((p) => p.trade).map((p) => <option key={p.id} value={p.id}>{p.name} · {p.trade!.role}</option>)}
          </Select>
        </Field>
        <Field label="Hours needed" htmlFor="rework-hours" required><Input id="rework-hours" invalid={bad === 'hours'} inputMode="decimal" className="w-32" value={hours} onChange={(e) => setHours(e.target.value)} /></Field>
        <Field label="Why" htmlFor="rework-why" required><Textarea id="rework-why" invalid={bad === 'why'} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Weld failed inspection" /></Field>
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

export function AtRiskDialog({ schedule, onCancel, onSaved }: {
  schedule: ProjectSchedule; onCancel: () => void; onSaved: (schedule: ProjectSchedule, message: string) => void;
}) {
  const flagged = !!schedule.atRisk;
  const [reason, setReason] = useState(schedule.atRisk?.reason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(clear: boolean) {
    setError(null);
    if (!clear && !reason.trim()) { setError('Say what puts the job at risk.'); return; }
    setBusy(true);
    try {
      const saved = await api.put<ProjectSchedule>(`/project-schedules/${schedule.id}/at-risk`, { reason: clear ? null : reason.trim() });
      onSaved(saved, clear ? `${schedule.name} is no longer marked at risk.` : `${schedule.name} is marked at risk.`);
    } catch (err) {
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onCancel} size="md"
      title={flagged ? `${schedule.name} is at risk` : `Mark ${schedule.name} at risk`}
      description="Your own judgement, with the reason. It shows on the board and in the project report until you clear it."
      footer={(
        <>
          {flagged && <Button variant="ghost" className="mr-auto" onClick={() => void save(true)} disabled={busy}>No longer at risk</Button>}
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save(false)}>{flagged ? 'Save the reason' : 'Mark at risk'}</Button>
        </>
      )}
    >
      <Field label="Why" htmlFor="at-risk-reason" required>
        <Textarea id="at-risk-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Cylinders late from the supplier" />
      </Field>
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
    </Modal>
  );
}
