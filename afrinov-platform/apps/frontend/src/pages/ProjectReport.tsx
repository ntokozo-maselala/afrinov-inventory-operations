// The project report (ADR-060): schedule, hours, spend, material and quality
// on one page, with when it was worked out, cut to what the person pulling it
// may see: on screen, printed, or downloaded as Excel or PDF
// (projectReportExport.ts). Each copy says what its figures can't show.
import { useParams, Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { Button } from '../components/Button';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { Skeleton } from '../components/Skeleton';
import { ProjectControlPanel } from '../components/ProjectControlPanel';
import { DownloadMenu } from '../components/DownloadMenu';
import { downloadProjectReport } from '../lib/projectReportExport';
import { FRONTEND_ONLY } from '../api/client';
import { formatDay } from '../lib/projectSchedule';
import { projectStatusLabel } from '../lib/projectStatus';
import type { ControlFigures } from '../lib/projectControl';

export function ProjectReport() {
  const { projectNumber = '' } = useParams<{ projectNumber: string }>();
  const enc = encodeURIComponent(projectNumber);
  const figures = useApi<ControlFigures>(FRONTEND_ONLY ? null : `/projects/${enc}/control`);
  // A refresh refused (FORBIDDEN) keeps the old figures in data: use them only while they are merely stale.
  const f = !figures.error || figures.stale ? figures.data : null;
  return (
    <div className="print:text-[11px]">
      <div className="print:hidden">
        <PageHeader
          title={`Report: ${projectNumber}`}
          breadcrumb={[{ label: 'Projects', to: '/projects' }, { label: projectNumber, to: `/projects/${enc}` }, { label: 'Report' }]}
          actions={f && (
            <>
              <DownloadMenu onDownload={(format) => downloadProjectReport(f, format)} />
              <Button variant="secondary" onClick={() => window.print()}>Print</Button>
            </>
          )}
        />
      </div>
      {FRONTEND_ONLY && <EmptyState title="Not in the demo build" description="The project report needs the platform's server." />}
      {/* A failed refresh keeps the last figures, said to be stale; only a failure with nothing to show is an error. */}
      {figures.error && !figures.stale && <ErrorState error={figures.error} onRetry={figures.reload} />}
      {figures.stale && <div className="print:hidden"><StaleDataNotice error={figures.error} onRetry={figures.reload} /></div>}
      {figures.loading && !f && <Skeleton h={300} />}
      {f && (
        <article className="surface-card p-6 print:shadow-none print:border-0 print:p-0" aria-label={`Project report ${projectNumber}`}>
          <header className="mb-4 border-b border-surface-200 pb-3">
            <h1 className="text-h2 text-surface-900">{f.project.projectNumber}{f.project.name ? ` · ${f.project.name}` : ''}</h1>
            <p className="text-sm text-surface-600">
              {f.project.client && <>Client: {f.project.client} · </>}
              Manager: {f.project.manager?.name ?? 'not set'} · Status: {projectStatusLabel(f.project.status)}
            </p>
            <p className="text-xs text-surface-500 mt-1">
              Worked out {new Date(f.asOf).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg' })} (South African time).
              {!f.spend && ' Rand figures are left out of this copy: they are for management and the project\'s own manager.'}
            </p>
          </header>
          <section className="mb-4" aria-label="Schedules">
            <h3 className="text-sm font-semibold text-surface-800 mb-1">Schedules</h3>
            <ul className="text-sm">
              {f.schedules.map((s) => (
                <li key={s.id}>
                  {s.name}: {s.status.toLowerCase()}, {s.totals.progress}% done
                  {s.totals.daysLate !== null && s.totals.daysLate > 0 && `, ${s.totals.daysLate} working days behind`}
                  {s.dueDate && `, due ${formatDay(s.dueDate)}`}
                  {s.atRisk && <span className="text-danger-700">. At risk: {s.atRisk.reason}</span>}
                </li>
              ))}
            </ul>
          </section>
          <ProjectControlPanel figures={f} printing />
          <p className="text-xs text-surface-500 mt-4 print:hidden"><Link className="link" to={`/projects/${enc}`}>Back to the project</Link></p>
        </article>
      )}
    </div>
  );
}
