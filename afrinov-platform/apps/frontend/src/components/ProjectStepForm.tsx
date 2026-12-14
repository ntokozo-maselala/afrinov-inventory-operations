// Adding or updating one step of a project schedule (Project Tracking Roadmap,
// Phase 2.3). While the schedule is being planned, a step takes its planned
// dates (the Plan); once it is under way, its Actual dates (where it now stands
// until it finishes, then what happened), progress, as the server allows. When a step's end
// moves, the form offers to move the unfinished steps after it by as many
// working days, the way the workbook's chained dates did, but only when asked.
import { useMemo, useState } from 'react';
import { Modal } from './Modal';
import { Field, Input, Select, Textarea } from './Field';
import { Button } from './Button';
import { Alert } from './Alert';
import { api } from '../api/client';
import { presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { today } from '../lib/dates';
import { expectedEnd, formatDay, stepDays } from '../lib/projectSchedule';
import { workingDaysBetween } from '../lib/workingDays';
import { useApi } from '../hooks/useApi';
import type { ProjectSchedule, ScheduleStep, StepProcurement } from '../api/types';

interface Props {
  schedule: ProjectSchedule;
  /** The step to update; none to add one. */
  step: ScheduleStep | null;
  users: Array<{ id: string; name: string; active?: boolean }>;
  closedDays: ReadonlySet<string>;
  /** Opens the step as finished on this day (the Procurement step once everything has arrived); still to be saved. */
  finishOn?: string;
  /** Where the job's orders come from, for a step that waits for one; none for those who may not see them. */
  ordersPath?: string | null;
  onCancel: () => void;
  onSaved: (schedule: ProjectSchedule, message: string) => void;
}

export function ProjectStepForm({ schedule, step, users, closedDays, finishOn, ordersPath = null, onCancel, onSaved }: Props) {
  const started = schedule.status === 'ACTIVE';
  const adding = step === null;
  const idemAdd = useIdempotencyKey('add-project-step');
  const idemEdit = useIdempotencyKey('update-project-step');

  const [name, setName] = useState(step?.name ?? '');
  const [baselineStart, setBaselineStart] = useState(step?.baselineStart ?? '');
  const [baselineEnd, setBaselineEnd] = useState(step?.baselineEnd ?? '');
  const [forecastStart, setForecastStart] = useState(step?.forecastStart ?? step?.baselineStart ?? '');
  const [forecastEnd, setForecastEnd] = useState(step?.forecastEnd ?? step?.baselineEnd ?? '');
  const finishing = !!finishOn && !!step && !step.done;
  const [progress, setProgress] = useState(finishing ? '100' : String(step?.progress ?? 0));
  const [finished, setFinished] = useState(finishing || (step?.done ?? false));
  // Finishing on a given day: started no later than it (orders can arrive before the step's planned start).
  const startBy = (d: string | null | undefined) => (d && finishOn && d > finishOn ? finishOn : d);
  const [actualStart, setActualStart] = useState(finishing
    ? (startBy(step?.actualStart ?? step?.forecastStart ?? step?.baselineStart) ?? finishOn!)
    : (step?.actualStart ?? ''));
  const [actualEnd, setActualEnd] = useState(step?.actualEnd ?? (finishing ? finishOn : ''));
  const [assigneeId, setAssigneeId] = useState(step?.assignee?.id ?? '');
  const [notes, setNotes] = useState(step?.notes ?? '');
  const [position, setPosition] = useState(String(schedule.steps.length + 1));
  const [reason, setReason] = useState('');
  // Job cards (ADR-073).
  const [phase, setPhase] = useState(step?.phase ?? '');
  const [after, setAfter] = useState<string[]>(step?.after ?? []);
  const [orderId, setOrderId] = useState(step?.orderId ?? '');
  const orders = useApi<StepProcurement>(ordersPath).data?.orders ?? [];
  const phases = [...new Set(schedule.steps.map((s) => s.phase).filter((x): x is string => !!x))];
  const [moveLater, setMoveLater] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Assignable people: active users, plus whoever the step is already assigned to.
  const people = users.filter((u) => u.active !== false || u.id === step?.assignee?.id);

  // The unfinished steps after this one, and how far this one's end has moved.
  const later = step ? schedule.steps.filter((s) => s.position > step.position && !s.done) : [];
  const newEnd = finished ? actualEnd : forecastEnd;
  const oldEnd = step ? expectedEnd(step) : null;
  const shift = useMemo(() => {
    if (!started || !step || !oldEnd || !newEnd) return 0;
    return workingDaysBetween(oldEnd, newEnd, closedDays) ?? 0;
  }, [started, step, oldEnd, newEnd, closedDays]);
  const offerMove = later.length > 0 && shift !== 0;

  function markFinished(on: boolean) {
    setFinished(on);
    if (on) {
      setProgress('100');
      if (!actualStart) setActualStart(forecastStart || baselineStart || today());
      if (!actualEnd) setActualEnd(today());
    } else {
      if (progress === '100') setProgress('90');
      setActualEnd('');
    }
  }

  function check(): string | null {
    if (!name.trim()) return 'Give the step a name.';
    const pairs: Array<[string, string, string]> = adding || !started
      ? [[baselineStart, baselineEnd, 'planned']]
      : [[forecastStart, forecastEnd, 'actual'], [actualStart, actualEnd, 'actual']];
    for (const [a, b, what] of pairs) if (a && b && b < a) return `The ${what} end can’t be before the ${what} start.`;
    if (adding && started) {
      if (!baselineStart || !baselineEnd) return 'A step added to a schedule under way needs its planned start and end.';
      if (!reason.trim()) return 'Say why the step is being added: it changes the plan.';
    }
    if (!adding && started) {
      const p = Number(progress);
      if (!Number.isInteger(p) || p < 0 || p > 100) return 'Progress is a whole number from 0 to 100.';
      // 100% is a finished step, with the days it started and finished: never quietly saved as 99%.
      if (!finished && p === 100) return 'To set 100%, tick “This step is finished” and give the days it started and finished.';
      if (finished && (!actualStart || !actualEnd)) return 'A finished step needs the days it started and finished.';
    }
    return null;
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const problem = check();
    if (problem) { setError(problem); return; }
    // Only what changed: an older step keeps what it has.
    const plan = {
      ...(phase.trim() !== (step?.phase ?? '') ? { phase: phase.trim() || null } : {}),
      ...([...after].sort().join() !== [...(step?.after ?? [])].sort().join() ? { after } : {}),
      ...(orderId !== (step?.orderId ?? '') ? { orderId: orderId || null } : {}),
    };
    setBusy(true);
    try {
      let saved: ProjectSchedule;
      if (adding) {
        const body = {
          name: name.trim(),
          position: Number(position),
          baselineStart: baselineStart || null,
          baselineEnd: baselineEnd || null,
          assigneeId: assigneeId || null,
          notes: notes.trim() || null,
          ...(started ? { reason: reason.trim() } : {}),
          ...plan,
        };
        saved = await api.post<ProjectSchedule>(`/project-schedules/${schedule.id}/steps`, body, { idempotencyKey: idemAdd.keyFor({ scheduleId: schedule.id, ...body }) });
        idemAdd.confirm();
      } else {
        const body = started
          ? {
            ...plan,
            name: name.trim(),
            forecastStart: forecastStart || null,
            forecastEnd: forecastEnd || null,
            progress: finished ? 100 : Math.min(Number(progress), 99),
            actualStart: actualStart || null,
            actualEnd: finished ? actualEnd : null,
            assigneeId: assigneeId || null,
            notes: notes.trim() || null,
            ...(offerMove && moveLater ? { shiftLaterBy: shift } : {}),
          }
          : {
            ...plan,
            name: name.trim(),
            baselineStart: baselineStart || null,
            baselineEnd: baselineEnd || null,
            assigneeId: assigneeId || null,
            notes: notes.trim() || null,
          };
        saved = await api.patch<ProjectSchedule>(`/project-steps/${step.id}`, body, { idempotencyKey: idemEdit.keyFor({ stepId: step.id, ...body }) });
        idemEdit.confirm();
      }
      onSaved(saved, adding ? `${name.trim()} added.` : `${name.trim()} updated.`);
    } catch (err) {
      // A lost answer keeps its key, so trying again replays instead of changing twice.
      idemAdd.resolve(err);
      idemEdit.resolve(err);
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  const planning = adding || !started;
  const planDays = step ? stepDays(step.baselineStart, step.baselineEnd, closedDays) : null;
  return (
    <Modal
      open
      onClose={onCancel}
      title={adding ? `Add a step to ${schedule.name}` : `${step.position}. ${step.name}`}
      description={planning
        ? (started ? 'The schedule is under way, so a new step needs its planned dates and the reason.' : 'Set the planned dates. They are locked when the schedule starts.')
        : `Plan: ${formatDay(step.baselineStart)} to ${formatDay(step.baselineEnd)}${planDays === null ? '' : `, ${planDays} working day${planDays === 1 ? '' : 's'}`}. The plan changes only by a re-plan.`}
      size="lg"
    >
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Field label="Step" htmlFor="step-name" required className="sm:col-span-2">
            <Input id="step-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
          </Field>
          {adding && (
            <Field label="Position" htmlFor="step-position">
              <Select id="step-position" value={position} onChange={(e) => setPosition(e.target.value)}>
                {schedule.steps.map((s) => <option key={s.id} value={s.position}>Before {s.position}. {s.name}</option>)}
                <option value={schedule.steps.length + 1}>At the end</option>
              </Select>
            </Field>
          )}
        </div>

        {planning ? (
          <fieldset className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <legend className="text-sm font-medium text-surface-700 mb-1 sm:col-span-2">Plan</legend>
            <Field label="Planned start" htmlFor="step-bstart" required={started}>
              <Input id="step-bstart" type="date" value={baselineStart} onChange={(e) => setBaselineStart(e.target.value)} />
            </Field>
            <Field label="Planned end" htmlFor="step-bend" required={started}>
              <Input id="step-bend" type="date" value={baselineEnd} onChange={(e) => setBaselineEnd(e.target.value)} />
            </Field>
          </fieldset>
        ) : (
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium text-surface-700 mb-1">
              Actual{!finished && <span className="font-normal text-surface-500"> · not final until the step is finished</span>}
            </legend>
            <div className="flex items-center gap-2">
              <input id="step-finished" type="checkbox" className="h-4 w-4" checked={finished} onChange={(e) => markFinished(e.target.checked)} />
              <label htmlFor="step-finished" className="text-sm">This step is finished</label>
            </div>
            {finished ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Actual start" htmlFor="step-astart" required>
                  <Input id="step-astart" type="date" value={actualStart} onChange={(e) => setActualStart(e.target.value)} />
                </Field>
                <Field label="Actual end" htmlFor="step-aend" required>
                  <Input id="step-aend" type="date" value={actualEnd} onChange={(e) => setActualEnd(e.target.value)} />
                </Field>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <Field label="Actual start" htmlFor="step-fstart" help="When work began, or is now due to begin.">
                    <Input id="step-fstart" type="date" value={forecastStart} onChange={(e) => setForecastStart(e.target.value)} />
                  </Field>
                  <Field label="Actual end" htmlFor="step-fend" help="When it is now due to finish.">
                    <Input id="step-fend" type="date" value={forecastEnd} onChange={(e) => setForecastEnd(e.target.value)} />
                  </Field>
                  <Field label="Progress (%)" htmlFor="step-progress" help={step?.crewCount ?? step?.crew?.length ? 'With job cards on, it comes from the crew’s timesheets.' : '0 to 99 until it is finished.'}>
                    <Input id="step-progress" type="number" inputMode="numeric" min={0} max={99} step={5} value={progress} onChange={(e) => setProgress(e.target.value)} />
                  </Field>
                </div>
                <Field label="Work began on" htmlFor="step-astart2" help="Optional, once work has begun: makes the start final.">
                  <Input id="step-astart2" type="date" value={actualStart} onChange={(e) => { setActualStart(e.target.value); if (e.target.value) setForecastStart(e.target.value); }} />
                </Field>
              </>
            )}
            {offerMove && (
              <div className="surface-muted rounded p-3 flex items-start gap-2">
                <input id="step-move-later" type="checkbox" className="h-4 w-4 mt-0.5" checked={moveLater} onChange={(e) => setMoveLater(e.target.checked)} />
                <label htmlFor="step-move-later" className="text-sm">
                  Move the {later.length === 1 ? 'next step' : `${later.length} unfinished steps after this one`} {Math.abs(shift)} working day{Math.abs(shift) === 1 ? '' : 's'} {shift > 0 ? 'later' : 'earlier'}, as this step now ends {formatDay(newEnd)} instead of {formatDay(oldEnd)}
                </label>
              </div>
            )}
          </fieldset>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Phase" htmlFor="step-phase">
            <Input id="step-phase" list="step-phases" value={phase} onChange={(e) => setPhase(e.target.value)} maxLength={60} />
            <datalist id="step-phases">{phases.map((x) => <option key={x} value={x} />)}</datalist>
          </Field>
          {(orders.length > 0 || orderId) && (
            <Field label="Waits for an order" htmlFor="step-order" help="Done when Stores has received all of it.">
              <Select id="step-order" value={orderId} onChange={(e) => setOrderId(e.target.value)}>
                <option value="">No order</option>
                {orderId && !orders.some((o) => o.id === orderId) && <option value={orderId}>The order chosen before</option>}
                {orders.map((o) => <option key={o.id} value={o.id}>{o.number}</option>)}
              </Select>
            </Field>
          )}
        </div>
        {schedule.steps.some((s) => s.id !== step?.id) && (
          <fieldset>
            <legend className="text-sm font-medium text-surface-700">Must finish first</legend>
            <p className="text-xs text-surface-500 mb-1">This step starts the working day after, and moves when they do.</p>
            <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-3">
              {schedule.steps.filter((s) => s.id !== step?.id).map((s) => (
                <label key={s.id} className="flex items-center gap-2 text-sm py-0.5">
                  <input type="checkbox" className="h-4 w-4" checked={after.includes(s.id)} onChange={(e) => setAfter(e.target.checked ? [...after, s.id] : after.filter((x) => x !== s.id))} />
                  {s.position}. {s.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field label="Assigned to" htmlFor="step-assignee">
          <Select id="step-assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            <option value="">Nobody yet</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
        <Field label="Notes" htmlFor="step-notes">
          <Textarea id="step-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} />
        </Field>
        {adding && started && (
          <Field label="Why is it being added?" htmlFor="step-reason" required help="Kept with the schedule's history.">
            <Input id="step-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
          </Field>
        )}

        {error && <Alert tone="danger" title="Not saved">{error}</Alert>}
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="primary" type="submit" loading={busy}>{adding ? 'Add step' : 'Save step'}</Button>
        </div>
      </form>
    </Modal>
  );
}
