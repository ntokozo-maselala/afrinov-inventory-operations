// Project control (ADR-060): every open job at a glance for management:
// progress, lateness, hours against allowance and, for those who may see it,
// budget against forecast, with each job's warnings. Built on the server from
// the same definitions as the project page.
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { Badge } from '../components/Badge';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { FRONTEND_ONLY } from '../api/client';
import { formatMoney } from '../lib/poMoney';
import { formatDay } from '../lib/projectSchedule';
import { hoursText, varianceTone, type Signal } from '../lib/projectControl';

interface OverviewRow {
  projectNumber: string; name: string | null; manager: { id: string; name: string } | null;
  progress: number | null; daysLate: number | null; forecastEnd: string | null; daysPastDue: number | null; atRisk: boolean;
  hours: { allowed: string; booked: string; forecast: string };
  budgetCost: string | null; forecastCost: string | null; variance: string | null;
  signals: Signal[];
}

export function ProjectControl() {
  const rows = useApi<OverviewRow[]>(FRONTEND_ONLY ? null : '/project-control/overview');
  const money = (rows.data ?? []).some((r) => r.budgetCost !== null || r.forecastCost !== null);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  // The server lets the manager of an open job see Capacity whatever their role; the menu
  // goes by role, so a manager who has no Capacity in it finds it here.
  const managesOne = !!user && (rows.data ?? []).some((r) => r.manager?.id === user.id);
  return (
    <div>
      <PageHeader
        actions={!hasPermission('capacity:view') && managesOne ? <Link className="link text-sm" to="/capacity">Capacity: the workshop&apos;s load</Link> : undefined}
        title="Project control"
        description="Every job with a schedule being planned or under way: how far along it is, hours against the quotation's allowance and, where you may see it, cost against the budget. Open a job for its detail and report."
        breadcrumb={[{ label: 'Projects', to: '/projects' }, { label: 'Project control' }]}
      />
      {FRONTEND_ONLY && <EmptyState title="Not in the demo build" description="Project control needs the platform's server." />}
      {rows.error && !rows.stale && <ErrorState error={rows.error} onRetry={rows.reload} />}
      {rows.stale && <StaleDataNotice error={rows.error} onRetry={rows.reload} />}
      {rows.loading && !rows.data && <Skeleton h={200} />}
      {rows.data && rows.data.length === 0 && <EmptyState title="No open jobs" description="A job shows here once its schedule is added on the project's page." />}
      {rows.data && rows.data.length > 0 && (
        <div className="surface-card overflow-x-auto">
          <table className="w-full text-sm" aria-label="Open jobs">
            <thead>
              <tr className="text-left text-surface-500 border-b border-surface-200">
                <th className="py-2 px-3">Job</th>
                <th className="py-2 px-2 text-right">Done</th>
                <th className="py-2 px-2">Against plan</th>
                <th className="py-2 px-2 text-right">Hours booked</th>
                <th className="py-2 px-2 text-right">Forecast / allowed</th>
                {money && <th className="py-2 px-2 text-right">Budget</th>}
                {money && <th className="py-2 px-2 text-right">Forecast cost</th>}
                <th className="py-2 px-3">Needs attention</th>
              </tr>
            </thead>
            <tbody>
              {rows.data.map((r) => (
                <tr key={r.projectNumber} className="border-b border-surface-100 align-top">
                  <td className="py-2 px-3">
                    <Link className="link font-medium" to={`/projects/${encodeURIComponent(r.projectNumber)}`}>{r.projectNumber}</Link>
                    {r.atRisk && <Badge tone="danger" className="ml-2">At risk</Badge>}
                    <div className="text-xs text-surface-500">{r.name}{r.manager && ` · ${r.manager.name}`}</div>
                  </td>
                  <td className="py-2 px-2 text-right text-num">{r.progress === null ? '—' : `${r.progress}%`}</td>
                  <td className="py-2 px-2 whitespace-nowrap">
                    {r.daysLate === null ? '—' : r.daysLate > 0 ? <span className="text-warning-700">{r.daysLate} day{r.daysLate === 1 ? '' : 's'} behind</span> : 'On plan'}
                    {r.forecastEnd && <div className="text-xs text-surface-500">finish {formatDay(r.forecastEnd)}{r.daysPastDue ? `, ${r.daysPastDue} day${r.daysPastDue === 1 ? '' : 's'} past due` : ''}</div>}
                  </td>
                  <td className="py-2 px-2 text-right text-num">{hoursText(r.hours.booked)}</td>
                  <td className={`py-2 px-2 text-right text-num ${Number(r.hours.forecast) > Number(r.hours.allowed) && Number(r.hours.allowed) > 0 ? 'text-warning-700' : ''}`}>
                    {hoursText(r.hours.forecast)} / {Number(r.hours.allowed) > 0 ? hoursText(r.hours.allowed) : 'no budget'}
                  </td>
                  {money && <td className="py-2 px-2 text-right text-num">{formatMoney(r.budgetCost)}</td>}
                  {money && (
                    <td className={`py-2 px-2 text-right text-num ${varianceTone(r.variance) === 'danger' ? 'text-danger-700' : ''}`}>
                      {formatMoney(r.forecastCost)}
                      {r.variance && <div className="text-xs">{Number(r.variance) > 0 ? `${formatMoney(r.variance)} over` : 'within budget'}</div>}
                    </td>
                  )}
                  <td className="py-2 px-3 text-xs">{r.signals.length === 0 ? <span className="text-surface-400">Nothing</span> : r.signals.map((s, i) => <div key={i}>{s.text}</div>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
