// The board of open jobs and My steps (Project Tracking Roadmap, Phase 3.2 and
// 3.3). The board lists every schedule being planned or under way, most at risk
// first, as the server orders them; no job drops off it until it is done or
// cancelled, or its project is completed or cancelled, unlike the workbook's month sheets. My steps lists what is
// assigned to the signed-in user, soonest first. Each job's hours against its
// allowance, and for those who may see money its forecast cost against its
// budget, come from the Project control overview (ADR-060): one definition,
// already cut by the server to what this person may see. Those figures are the
// project's, so a project with two schedules shows them once, on its first row
// (F24-5).
import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, FILTER_WIDTH } from '../components/FilterBar';
import { Field, Select } from '../components/Field';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { Alert } from '../components/Alert';
import { FRONTEND_ONLY } from '../api/client';
import { formatMoney } from '../lib/poMoney';
import { hoursText, varianceTone } from '../lib/projectControl';
import { SCHEDULE_STATUS_LABEL, SCHEDULE_STATUS_TONE, dueOf, formatDay, formatSpan, standingOf } from '../lib/projectSchedule';
import type { BoardRow, MyStep } from '../api/types';

const projectLink = (projectNumber: string) => `/projects/${encodeURIComponent(projectNumber)}`;
/**
 * A manager in a link is a person's id: anything else is ignored, not sent
 * (F24-7). The same shapes the server's z.uuid() takes, so no link it would
 * refuse gets through; the made-up data of frontend-only mode has ids of its own.
 */
const UUID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
const isPersonId = (id: string) => (FRONTEND_ONLY ? id !== '' : UUID.test(id));

function ProgressBar({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex items-center gap-2" aria-label={label}>
      <div className="h-2 w-20 rounded bg-surface-100 overflow-hidden" aria-hidden="true">
        <div className="h-full bg-brand-500" style={{ width: `${value}%` }} />
      </div>
      <span className="text-num text-xs">{value}%</span>
    </div>
  );
}

export function ProjectBoard() {
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'mine' ? 'mine' : 'board';
  const rawManager = params.get('manager') ?? '';
  const managerId = isPersonId(rawManager) ? rawManager : '';
  const badManager = rawManager !== '' && !managerId;
  const onlyMine = params.get('assigned') === 'me';
  const { user } = useAuth();

  const query = new URLSearchParams();
  if (managerId) query.set('managerId', managerId);
  if (onlyMine && user?.id) query.set('assigneeId', user.id);
  // "Only mine" waits for the signed-in user, rather than showing every job under a ticked box.
  const waiting = onlyMine && !user?.id;
  const board = useApi<BoardRow[]>(view === 'board' && !waiting ? `/project-board${query.size ? `?${query.toString()}` : ''}` : null);
  // Every manager, from the unfiltered board, so choosing one doesn't empty the list of others;
  // asked for only when a filter is on, as the unfiltered board already is that list.
  const everyone = useApi<BoardRow[]>(view === 'board' && query.size > 0 ? '/project-board' : null);
  const allRows = query.size > 0 ? everyone.data : board.data;
  const mine = useApi<MyStep[]>(view === 'mine' ? '/my-project-steps' : null);
  // Hours and, where the server sends them, money per job. Not in the demo build, which has no figures.
  const overview = useApi<OverviewRow[]>(view === 'board' && !FRONTEND_ONLY ? '/project-control/overview' : null);
  const columns = useMemo(() => {
    const byProject = new Map((Array.isArray(overview.data) ? overview.data : []).map((o) => [o.projectNumber, o]));
    const money = [...byProject.values()].some((o) => o.budgetCost !== null || o.forecastCost !== null);
    // The first row of each project, in the board's order: its figures go there alone.
    const firstOf = new Map<string, BoardRow>();
    for (const r of board.data ?? []) if (!firstOf.has(r.projectNumber)) firstOf.set(r.projectNumber, r);
    return boardColumns(byProject, money, firstOf);
  }, [overview.data, board.data]);

  const managers = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of allRows ?? []) if (r.manager) seen.set(r.manager.id, r.manager.name);
    return [...seen].sort((a, b) => a[1].localeCompare(b[1]));
  }, [allRows]);
  // A manager in the link with no open job: the picker still says who is chosen (F24-7).
  const unknownManager = managerId !== '' && !!allRows && !managers.some(([id]) => id === managerId);

  function set(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  }

  const pastDue = (board.data ?? []).filter((r) => r.totals.daysPastDue !== null).length;
  // Late against plan, or behind today: the same judgement as the Finish column (F24-1).
  const late = (board.data ?? []).filter((r) => standingOf(r).late).length;
  // Each tab keeps the filters: only the view changes (F24-7).
  function showView(next: 'board' | 'mine') { set('view', next === 'mine' ? 'mine' : null); }

  return (
    <div>
      <PageHeader
        title="Project board"
        description="Every job being planned or under way, the ones most at risk first. A job stays here until its schedule is done or cancelled, or its project is closed."
        breadcrumb={[{ label: 'Projects', to: '/projects' }, { label: 'Board' }]}
      />
      <div className="flex gap-1 mb-4" role="tablist" aria-label="Board views">
        <Button role="tab" aria-selected={view === 'board'} size="sm" variant={view === 'board' ? 'primary' : 'ghost'} onClick={() => showView('board')}>Open jobs</Button>
        <Button role="tab" aria-selected={view === 'mine'} size="sm" variant={view === 'mine' ? 'primary' : 'ghost'} onClick={() => showView('mine')}>My steps</Button>
      </div>

      {view === 'board' ? (
        <>
          <FilterBar
            onClear={rawManager || onlyMine ? () => setParams({}, { replace: true }) : undefined}
            count={board.loading ? 'Loading…' : `${board.data?.length ?? 0} open · ${late} late · ${pastDue} past the due date`}
          >
            <Field label="Manager" htmlFor="board-manager" className={FILTER_WIDTH}>
              <Select id="board-manager" value={managerId} onChange={(e) => set('manager', e.target.value || null)}>
                <option value="">All managers</option>
                {managers.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                {unknownManager && <option value={managerId}>Someone with no open jobs</option>}
              </Select>
            </Field>
            <label className="flex items-center gap-1.5 text-sm text-surface-700 pb-2">
              <input type="checkbox" checked={onlyMine} onChange={(e) => set('assigned', e.target.checked ? 'me' : null)} />
              Only jobs with steps assigned to me
            </label>
          </FilterBar>
          {badManager && (
            <Alert className="mb-3" title="This link’s manager isn’t one the board knows, so every manager’s jobs are shown.">
              Pick a manager above, or clear the filters.
            </Alert>
          )}
          {board.error && !board.stale && <ErrorState error={board.error} onRetry={board.reload} />}
          {board.stale && <StaleDataNotice error={board.error} onRetry={board.reload} />}
          {/* The hours and cost columns come from their own request: say so when it fails, rather than show blanks. */}
          {overview.error && !board.error && (
            <StaleDataNotice error={overview.error} onRetry={overview.reload} label={overview.stale ? 'Could not refresh hours and cost' : 'Hours and cost could not be loaded'} />
          )}
          {(!board.error || board.stale) && (
            <DataTable<BoardRow>
              ariaLabel="Open jobs"
              isLoading={board.loading}
              rowKey={(r) => r.scheduleId}
              rows={board.data ?? []}
              columns={columns}
              emptyState={<EmptyState title={managerId || onlyMine ? 'No open jobs match' : 'No open jobs'} description={managerId || onlyMine ? 'Try clearing the filters.' : 'Jobs appear here once a schedule is added to a project.'} />}
            />
          )}
        </>
      ) : (
        <>
          {mine.error && !mine.stale && <ErrorState error={mine.error} onRetry={mine.reload} />}
          {mine.stale && <StaleDataNotice error={mine.error} onRetry={mine.reload} />}
          {(!mine.error || mine.stale) && (
            <DataTable<MyStep>
              ariaLabel="My steps"
              isLoading={mine.loading}
              rowKey={(s) => s.stepId}
              rows={mine.data ?? []}
              columns={myColumns}
              emptyState={<EmptyState title="Nothing assigned to you" description="Steps assigned to you on open schedules appear here, soonest first." />}
            />
          )}
        </>
      )}
    </div>
  );
}

/** A job's figures from GET /project-control/overview: hours, and money only for those who may see it. */
interface OverviewRow {
  projectNumber: string;
  hours: { allowed: string; planned?: string; booked: string; forecast: string };
  budgetCost: string | null;
  forecastCost: string | null;
  variance: string | null;
}

/** A job's hours and cost are its project's: a later schedule of the same project points to the first row (F24-5). */
function SameAs({ first }: { first: BoardRow }) {
  return <span className="text-xs text-surface-500">With {first.name}</span>;
}

const boardColumns = (byProject: Map<string, OverviewRow>, money: boolean, firstOf: Map<string, BoardRow>): DataTableColumn<BoardRow>[] => {
  const repeat = (r: BoardRow) => { const first = firstOf.get(r.projectNumber); return first && first.scheduleId !== r.scheduleId ? first : null; };
  return [
    {
      key: 'project', header: 'Project', render: (r) => (
        <div>
          <Link to={projectLink(r.projectNumber)} className="font-mono btn-link whitespace-nowrap">{r.projectNumber}</Link>
          {r.projectName && <div className="text-xs text-surface-500 truncate max-w-44">{r.projectName}</div>}
        </div>
      ),
    },
    { key: 'schedule', header: 'Schedule', render: (r) => (
      <div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{r.name}<Badge tone={SCHEDULE_STATUS_TONE[r.status]} dot>{SCHEDULE_STATUS_LABEL[r.status]}</Badge>
          {/* The project's own status, where it stops work (F24-3). */}
          {r.projectStatus === 'ON_HOLD' && <Badge tone="warning">Project on hold</Badge>}
          {/* The project manager's own flag, with why (ADR-060). */}
          {r.atRisk && <Badge tone="danger" title={r.atRisk.reason}>At risk</Badge>}
        </div>
        {r.atRisk && <div className="text-xs text-danger-700 truncate max-w-56">{r.atRisk.reason}</div>}
      </div>
    ) },
    { key: 'manager', header: 'Manager', render: (r) => r.manager?.name ?? <span className="text-surface-300">—</span>, width: '8rem' },
    { key: 'progress', header: 'Progress', width: '9rem', render: (r) => (
      <div>
        <ProgressBar value={r.totals.progress} label={`${r.totals.progress}% done, ${r.stepsDone} of ${r.steps} steps`} />
        {r.totals.currentStep && <div className="text-xs text-surface-500 mt-0.5">Now on {r.totals.currentStep.name}</div>}
      </div>
    ) },
    {
      // When it should finish and how that stands against the plan, in one column (F24-8).
      key: 'finish', header: 'Finish', width: '10rem', render: (r) => {
        const s = standingOf(r);
        return (
          <div>
            <div className="whitespace-nowrap">{formatDay(r.totals.forecastEnd)}</div>
            {s.tone === 'neutral' ? <div className="text-xs text-surface-500">{s.text}</div> : <Badge tone={s.tone} dot>{s.text}</Badge>}
            {s.note && <div className="text-xs text-surface-500 mt-0.5">{s.note}</div>}
          </div>
        );
      },
    },
    {
      key: 'due', header: 'Due', width: '9rem', render: (r) => r.dueDate ? (
        <div>
          <span className="whitespace-nowrap">{formatDay(r.dueDate)}</span>
          {r.totals.daysPastDue !== null && <div className="text-xs text-danger-600">Finishing {r.totals.daysPastDue} working day{r.totals.daysPastDue === 1 ? '' : 's'} after</div>}
        </div>
      ) : <span className="text-surface-300">—</span>,
    },
    {
      key: 'hours', header: 'Hours', width: '8rem', align: 'right', render: (r) => {
        const first = repeat(r);
        if (first) return <SameAs first={first} />;
        const o = byProject.get(r.projectNumber);
        if (!o) return <span className="text-surface-300">—</span>;
        const allowed = Number(o.hours.allowed), forecast = Number(o.hours.forecast), planned = Number(o.hours.planned ?? 0);
        const over = allowed > 0 && forecast > allowed;
        // With no allowance, the hours planned on the crews show (F24-6): the plan, never booked or waiting time.
        const sub = allowed > 0 ? `of ${hoursText(o.hours.allowed)}${over ? `, forecast ${hoursText(o.hours.forecast)}` : ''}`
          : planned > 0 ? `${hoursText(o.hours.planned ?? '0')} planned, none allowed` : 'nothing planned';
        return (
          <div className="text-num" aria-label={allowed > 0 ? `${hoursText(o.hours.booked)} booked of ${hoursText(o.hours.allowed)} allowed` : `${hoursText(o.hours.booked)} booked, ${sub}`}>
            <span className="whitespace-nowrap">{hoursText(o.hours.booked)}</span>
            <div className={`text-xs ${over ? 'text-warning-700' : 'text-surface-500'}`}>{sub}</div>
          </div>
        );
      },
    },
    ...(money ? [{
      key: 'budget', header: 'Forecast cost', width: '9rem', align: 'right' as const, render: (r: BoardRow) => {
        const first = repeat(r);
        if (first) return <SameAs first={first} />;
        const o = byProject.get(r.projectNumber);
        if (!o || o.forecastCost === null) return <span className="text-surface-300">—</span>;
        if (Number(o.forecastCost) === 0 && !o.budgetCost) return <span className="text-xs text-surface-500">nothing planned</span>;
        return (
          <div className={`text-num ${varianceTone(o.variance) === 'danger' ? 'text-danger-700' : ''}`}>
            <span className="whitespace-nowrap">{formatMoney(o.forecastCost)}</span>
            <div className="text-xs text-surface-500">{o.budgetCost ? `budget ${formatMoney(o.budgetCost)}` : 'no budget'}</div>
          </div>
        );
      },
    }] : []),
  ];
};

const myColumns: DataTableColumn<MyStep>[] = [
  { key: 'step', header: 'Step', render: (s) => <span className="font-medium">{s.name}</span> },
  {
    key: 'where', header: 'Project and schedule', render: (s) => (
      <div>
        <Link to={projectLink(s.projectNumber)} className="font-mono btn-link">{s.projectNumber}</Link>
        <span className="text-surface-500"> · {s.scheduleName}</span>
        {s.projectName && <div className="text-xs text-surface-500">{s.projectName}</div>}
      </div>
    ),
  },
  { key: 'when', header: 'Start – end', width: '13rem', render: (s) => formatSpan(s.expectedStart, s.expectedEnd) },
  { key: 'progress', header: 'Progress', width: '9rem', render: (s) => <ProgressBar value={s.progress} label={`${s.progress}% done`} /> },
  { key: 'due', header: '', width: '9rem', render: (s) => { const d = dueOf(s); return <Badge tone={d.tone} dot>{d.text}</Badge>; } },
];
