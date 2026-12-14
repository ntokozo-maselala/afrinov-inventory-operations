// A schedule as blocks joined by arrows (ADR-073): each step stands to the
// right of the steps that must finish before it, so what waits for what, and
// what can run side by side, reads at a glance.
import type { ProjectSchedule, ScheduleStep } from '../api/types';
import { crewText, formatSpan } from '../lib/projectSchedule';
import { today } from '../lib/dates';

const W = 200;
const H = 92;
const GAP_X = 56;
const GAP_Y = 20;

/** Where each step goes: its column is one past the furthest step it waits for. */
export function layOutBlocks(steps: ReadonlyArray<Pick<ScheduleStep, 'id' | 'after'>>): Map<string, { col: number; row: number }> {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const cols = new Map<string, number>();
  const colOf = (id: string, path: ReadonlySet<string> = new Set()): number => {
    const known = cols.get(id);
    if (known !== undefined) return known;
    // The server refuses a circle; one must still not hang the page.
    if (path.has(id)) return 0;
    const on = new Set([...path, id]);
    const col = Math.max(-1, ...(byId.get(id)?.after ?? []).filter((a) => byId.has(a)).map((a) => colOf(a, on))) + 1;
    cols.set(id, col);
    return col;
  };
  const rows = new Map<number, number>();
  return new Map(steps.map((s) => {
    const col = colOf(s.id);
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    return [s.id, { col, row }];
  }));
}

/** A link's path. One past other columns runs in the gap under its row, so no block hides it. */
export function linkPath(from: { col: number; row: number }, to: { col: number; row: number }): string {
  const x1 = from.col * (W + GAP_X) + W; const y1 = from.row * (H + GAP_Y) + H / 2;
  const x2 = to.col * (W + GAP_X); const y2 = to.row * (H + GAP_Y) + H / 2;
  const turn = x2 - GAP_X / 2;
  if (to.col - from.col <= 1) return `M${x1} ${y1} H${turn} V${y2} H${x2 - 1}`;
  return `M${x1} ${y1} H${x1 + GAP_X / 2} V${y1 + (H + GAP_Y) / 2} H${turn} V${y2} H${x2 - 1}`;
}

export function ProjectBlocks({ schedule }: { schedule: ProjectSchedule }) {
  const { steps } = schedule;
  const at = layOutBlocks(steps);
  const x = (id: string) => at.get(id)!.col * (W + GAP_X);
  const y = (id: string) => at.get(id)!.row * (H + GAP_Y);
  const width = Math.max(...steps.map((s) => x(s.id))) + W;
  const height = Math.max(...steps.map((s) => y(s.id))) + H + GAP_Y;
  const arrow = `arrow-${schedule.id}`;
  const linked = steps.some((s) => (s.after ?? []).length > 0);
  return (
    <figure aria-label={`Blocks of ${schedule.name}`}>
      {!linked && <p className="text-sm text-surface-500 mb-2">No step waits for another yet. Choose “Must finish first” when updating a step.</p>}
      <div className="overflow-x-auto pb-2">
        <div className="relative" style={{ width, height }}>
          <svg width={width} height={height} className="absolute inset-0 text-surface-400" aria-hidden="true">
            <defs><marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" fill="currentColor" /></marker></defs>
            {steps.flatMap((s) => (s.after ?? []).filter((a) => at.has(a)).map((a) => (
              <path key={`${a}-${s.id}`} d={linkPath(at.get(a)!, at.get(s.id)!)} fill="none" stroke="currentColor" strokeWidth="1.5" markerEnd={`url(#${arrow})`} />
            )))}
          </svg>
          <ol>
            {steps.map((s) => {
              const start = s.actualStart ?? s.forecastStart ?? s.baselineStart;
              const end = s.actualEnd ?? s.forecastEnd ?? s.baselineEnd;
              const late = !!end && ((!!s.baselineEnd && end > s.baselineEnd) || (schedule.status === 'ACTIVE' && !s.done && end < today()));
              const waits = steps.filter((p) => (s.after ?? []).includes(p.id)).map((p) => p.name);
              return (
                <li key={s.id} className={`absolute rounded border bg-surface-0 p-2 text-xs overflow-hidden ${s.done ? 'border-success-500' : late ? 'border-warning-500' : 'border-surface-300'}`}
                  style={{ left: x(s.id), top: y(s.id), width: W, height: H }}>
                  <div className="font-medium text-sm text-surface-900 truncate" title={s.name}>{s.position}. {s.name}</div>
                  <div className="text-surface-600">{start || end ? formatSpan(start, end) : 'No dates yet'}</div>
                  <div className="text-surface-500 truncate">{[s.phase, crewText((s.crew ?? []).map((c) => c.name), s.crewCount) || 'Nobody yet'].filter(Boolean).join(' · ')}</div>
                  <div className={`absolute bottom-2 left-2 ${late ? 'text-warning-700' : 'text-surface-600'}`}>{s.done ? 'Finished' : `${s.progress}% done`}{late && ', late'}</div>
                  {waits.length > 0 && <span className="sr-only">After {waits.join(', ')}</span>}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
    </figure>
  );
}
