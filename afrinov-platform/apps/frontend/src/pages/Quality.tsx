// Quality Control (ADR-049, Quality Control Roadmap phase 2).
//
// QualityPlans (/quality): each project's current Quality Control Plan, for
// Quality, the workshop and management, and where the Quality Engineer drafts
// a new one. ProjectQuality (/quality/:projectNumber): one project's
// plan as the QCP prints it, with its draft revision beside the plan in force.
// The Quality Engineer, or the Workshop Manager, edits a draft (header, stages,
// steps and who takes part in each), starts a revision with a reason, or
// discards a draft; the Workshop Manager, or the Director, approves it or sends
// it back (ADR-055). The plan in force is printed, signed on paper and its scan
// uploaded by the Quality Engineer (ADR-056). QualityWaiting (/quality/waiting,
// "Approvals"): the plans and records waiting on this person.
// The server decides every rule; this page only offers what it would allow.
import { useMemo, useState } from 'react';
import { RecordDialog, RecordsPanel, RecordsWaiting } from './QualityRecords';
import { DataPackPanel } from './DataPack';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth';
import { isClientOnly, usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { Toolbar } from '../components/Toolbar';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Alert } from '../components/Alert';
import { Field, Input, Select, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SearchSelect } from '../components/SearchSelect';
import { Skeleton } from '../components/Skeleton';
import { Icon } from '../components/Icon';
import { NoAccess } from '../components/NoAccess';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { downloadFrom } from '../api/qualityFile';
import { errorToast, presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDateTime } from '../lib/format';
import {
  CHECKS, CHECK_LABEL, PARTIES, PLAN_STATUS_LABEL, PLAN_STATUS_TONE, canApproveQualityPlan, canSeeQualityPlan,
  partiesSignedBy, progressLabel, revisionLabel, silentSteps, stagesInput,
  type PlanProgress, type ProjectQualityPlans, type QualityCheck, type QualityParty, type QualityPlan, type QualityPlanListRow, type QualityPlanStatus, type WaitingPlan, type WaitingIndex,
} from '../lib/quality';

interface ProjectOpt { projectNumber: string; name?: string | null; status?: string; client?: string | null; managerId?: string | null; active?: boolean }

/** Each project's current plan. */
export function QualityPlans() {
  const { hasPermission } = usePermissions();
  const canView = hasPermission('quality:view');
  const canDraft = hasPermission('quality:draft');
  const [status, setStatus] = useState<'' | QualityPlanStatus>('');
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const plans = useApi<QualityPlanListRow[]>(canView ? `/quality-plans${status ? `?status=${status}` : ''}` : null);
  if (!canView) return <NoAccess title="Quality" action="see quality plans" section={{ label: 'Projects', to: '/projects' }} />;

  const needle = q.trim().toLowerCase();
  const rows = (plans.data ?? []).filter((p) => !needle || `${p.projectNumber} ${p.projectName ?? ''} ${p.item} ${p.client ?? ''} ${p.number}`.toLowerCase().includes(needle));
  const columns: DataTableColumn<QualityPlanListRow>[] = [
    { key: 'project', header: 'Project', render: (p) => <span><span className="font-medium">{p.projectNumber}</span>{p.projectName && <span className="text-surface-500"> · {p.projectName}</span>}</span> },
    { key: 'item', header: 'Item', render: (p) => p.item },
    { key: 'client', header: 'Client', render: (p) => p.client ?? '—' },
    { key: 'number', header: 'QCP', render: (p) => <span className="font-mono text-xs">{p.number} · {revisionLabel(p)}</span> },
    { key: 'status', header: 'Status', width: '8rem', render: (p) => <Badge tone={PLAN_STATUS_TONE[p.status]} dot>{PLAN_STATUS_LABEL[p.status]}</Badge> },
    {
      // ADR-061: the plan in force is signed in the system; how far, against what it asks for.
      key: 'signed', header: 'Signed', width: '13rem',
      render: (p) => (p.status !== 'APPROVED' ? <span className="text-surface-500">—</span> : <ProgressFigure progress={p.progress} compact />),
    },
    { key: 'approved', header: 'Approved', width: '12rem', render: (p) => (p.approvedAt ? <span className="text-sm">{formatDateTime(p.approvedAt)}<span className="block text-xs text-surface-500">{p.approvedBy?.name}</span></span> : '—') },
  ];

  return (
    <div>
      <PageHeader
        title="Quality"
        description="Each project's Quality Control Plan: the steps it is made in and who checks each one. Once approved, each step is signed here by the workshop, Quality and the client."
        actions={canDraft ? <Button variant="primary" leadingIcon={<Icon.Plus size={14} />} onClick={() => setCreating(true)}>New plan</Button> : undefined}
      />
      <Toolbar
        left={(
          <>
            <div className="relative w-full sm:w-64">
              <span aria-hidden="true" className="absolute left-2.5 top-2.5 text-surface-400"><Icon.Search /></span>
              <Input className="pl-8" placeholder="Search project, item or client…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search quality plans" />
            </div>
            <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as '' | QualityPlanStatus)} className="w-full sm:w-48">
              <option value="">Current plans</option>
              <option value="DRAFT">Drafts</option>
              <option value="APPROVED">Approved</option>
              <option value="SUPERSEDED">Superseded revisions</option>
            </Select>
          </>
        )}
        right={<span className="text-meta">{plans.loading ? 'Loading…' : `${rows.length} plan${rows.length === 1 ? '' : 's'}`}</span>}
      />
      {plans.error && !plans.stale && <ErrorState error={plans.error} onRetry={plans.reload} />}
      {plans.stale && <StaleDataNotice error={plans.error} onRetry={plans.reload} />}
      {(!plans.error || plans.stale) && (
        <DataTable
          ariaLabel="Quality plans" isLoading={plans.loading} rowKey={(p) => p.id} rows={rows} columns={columns}
          onRowClick={(p) => navigate(`/quality/${encodeURIComponent(p.projectNumber)}`)}
          emptyState={<EmptyState title={needle ? 'No plans match' : 'No quality plans yet'} description={canDraft ? 'Start one with New plan: it begins from the QCP template.' : 'The Quality Engineer drafts each project’s plan.'} />}
        />
      )}
      {creating && <NewPlanDialog onClose={() => setCreating(false)} onCreated={(plan) => navigate(`/quality/${encodeURIComponent(plan.projectNumber)}?edit=1`)} />}
    </div>
  );
}

/** Drafts Rev 0 from the template: the project (unless given) and the header from the client order. */
function NewPlanDialog({ projectNumber: fixedProject, onClose, onCreated }: { projectNumber?: string; onClose: () => void; onCreated: (plan: QualityPlan) => void }) {
  const toast = useToast();
  const projects = useApi<ProjectOpt[]>(fixedProject ? null : '/projects?active=true');
  // Opened from a project's page: that project, read for its client.
  const fixed = useApi<ProjectOpt>(fixedProject ? `/projects/${encodeURIComponent(fixedProject)}` : null);
  const [projectNumber, setProjectNumber] = useState(fixedProject ?? '');
  const chosen = fixedProject ? fixed.data : (projects.data ?? []).find((p) => p.projectNumber === projectNumber);
  const [item, setItem] = useState('');
  const [quantity, setQuantity] = useState('');
  const [clientOrderNumber, setClientOrderNumber] = useState('');
  const [drawingNumber, setDrawingNumber] = useState('');
  const [drawingRevision, setDrawingRevision] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('quality-plan-create');
  const options = (projects.data ?? [])
    .filter((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED')
    .map((p) => ({ value: p.projectNumber, label: `${p.projectNumber}${p.name ? ` · ${p.name}` : ''}`, detail: p.client ?? undefined }));

  async function save() {
    setError(null);
    if (!projectNumber) { setError('Choose the project.'); return; }
    if (!item.trim()) { setError('Say what the plan is for: the item, equipment or service.'); return; }
    const body = { item: item.trim(), quantity: quantity.trim() || null, clientOrderNumber: clientOrderNumber.trim() || null, drawingNumber: drawingNumber.trim() || null, drawingRevision: drawingRevision.trim() || null };
    setBusy(true);
    try {
      const plan = await api.post<QualityPlan>(`/projects/${encodeURIComponent(projectNumber)}/quality-plans`, body, { idempotencyKey: idem.keyFor({ projectNumber, ...body }) });
      idem.confirm();
      toast.success(`${plan.number} drafted`, 'Rewrite stage 3 for the item, then approve it.');
      onCreated(plan);
    } catch (err) {
      idem.resolve(err);
      setError(presentError(err).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onClose} size="md" title="New quality plan"
      description="Starts from the QCP template: document review, material control and workshop fabrication. Stage 3 is then rewritten for the item."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>Draft plan</Button>
        </>
      )}
    >
      <div className="space-y-3">
        {!fixedProject && (
          <Field label="Project" htmlFor="qcp-project" required>
            <SearchSelect id="qcp-project" value={projectNumber} onChange={setProjectNumber} options={options} placeholder={projects.loading ? 'Loading projects…' : 'Type a project number or name…'} />
          </Field>
        )}
        {/* The paper header's job, supplier and client, from the project chosen: shown to check, not typed. */}
        {chosen && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Job number" htmlFor="qcp-job"><Input id="qcp-job" value={chosen.projectNumber} readOnly disabled /></Field>
            <Field label="Supplier" htmlFor="qcp-supplier" help="Afrinov makes the item"><Input id="qcp-supplier" value="Afrinov (Pty) Ltd" readOnly disabled /></Field>
            <Field label="Client" htmlFor="qcp-client" help={chosen.client ? 'From the project' : 'Not set on the project'}><Input id="qcp-client" value={chosen.client ?? ''} readOnly disabled /></Field>
          </div>
        )}
        <Field label="Item, equipment or service" htmlFor="qcp-item" required>
          <Input id="qcp-item" maxLength={300} value={item} onChange={(e) => setItem(e.target.value)} placeholder="e.g. Hot Air Distribution Outlet Manifold" />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Quantity" htmlFor="qcp-qty"><Input id="qcp-qty" maxLength={50} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label="Client order number" htmlFor="qcp-order"><Input id="qcp-order" maxLength={100} value={clientOrderNumber} onChange={(e) => setClientOrderNumber(e.target.value)} /></Field>
          <Field label="Drawing number" htmlFor="qcp-drawing"><Input id="qcp-drawing" maxLength={100} value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)} /></Field>
          <Field label="Drawing rev" htmlFor="qcp-drawing-rev" help="The drawing's revision, e.g. 0"><Input id="qcp-drawing-rev" maxLength={20} value={drawingRevision} onChange={(e) => setDrawingRevision(e.target.value)} /></Field>
        </div>
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

type Dialog = { kind: 'approve' } | { kind: 'revise' } | { kind: 'discard' } | { kind: 'sendBack' };

/** One project's plan: the one in force and its draft revision. */
export function ProjectQuality() {
  const { projectNumber = '' } = useParams<{ projectNumber: string }>();
  const enc = encodeURIComponent(projectNumber);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const project = useApi<ProjectOpt>(`/projects/${enc}`);
  const canView = canSeeQualityPlan(user, project.data?.managerId, hasPermission('quality:view'));
  const plans = useApi<ProjectQualityPlans>(project.data && canView ? `/projects/${enc}/quality-plans` : null);
  // Drafting: the Quality Engineer or the Workshop Manager; approving or sending back: the Workshop Manager or the Director (ADR-055).
  const canDraft = hasPermission('quality:draft');
  const canApprove = canApproveQualityPlan(user);
  const closed = project.data ? project.data.status === 'COMPLETED' || project.data.status === 'CANCELLED' || project.data.active === false : false;
  const [showing, setShowing] = useState<'draft' | 'approved' | null>(null);
  // A plan just drafted opens in Edit, as the next thing done is rewriting it for the item.
  const [params] = useSearchParams();
  const [editRequested, setEditing] = useState(() => params.get('edit') === '1');
  const [creating, setCreating] = useState(false);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // ADR-066: the step and column being signed, asked for an optional remark first.
  const [toSign, setToSign] = useState<{ stepId: string; party: QualityParty } | null>(null);
  const [tab, setTab] = useState<'plan' | 'records' | 'pack'>(() => (params.get('tab') === 'records' ? 'records' : params.get('tab') === 'pack' ? 'pack' : 'plan'));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  // The columns this person signs on the plan in force (ADR-061); a client's person sees the plan alone.
  const signs = partiesSignedBy(user);
  const client = isClientOnly(user?.roles);

  if (project.data && !canView) return <NoAccess title="Quality plan" action="see this project's quality plan" section={{ label: 'Projects', to: `/projects/${enc}` }} />;

  const data = plans.data;
  const shown = data ? ((showing ?? (data.draft ? 'draft' : 'approved')) === 'draft' ? data.draft ?? data.approved : data.approved ?? data.draft) : null;
  // Editing is only ever of a draft this person may change; an address asking for it on an approved plan shows the plan.
  const editing = editRequested && !!shown && shown.status === 'DRAFT' && canDraft && !closed;

  async function act(kind: 'approve' | 'discard') {
    if (!shown) return;
    setBusy(true);
    try {
      if (kind === 'approve') {
        await api.post(`/quality-plans/${shown.id}/approve`, {});
        toast.success(`${shown.number} Rev ${shown.revision} approved`, shown.revision > 0 ? 'It replaces the revision before it.' : undefined);
      } else {
        await api.del(`/quality-plans/${shown.id}`);
        toast.success(`${revisionLabel(shown)} discarded`);
      }
      setDialog(null);
      setShowing(null);
      plans.reload();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }

  /** Clears a column of a step, with an optional remark (ADR-066), or takes back one's own clearance (ADR-061). */
  async function sign(stepId: string, party: QualityParty, takeBack = false, remark: string | null = null) {
    setBusy(true);
    try {
      if (takeBack) await api.del(`/quality-plan-steps/${stepId}/sign-offs/${party}`);
      else await api.post(`/quality-plan-steps/${stepId}/sign-offs`, { party, remark });
      setToSign(null);
      plans.reload();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }

  const p = project.data;
  return (
    <div>
      <PageHeader
        title={data ? `${data.number}${shown ? ` · ${revisionLabel(shown)}` : ''}` : 'Quality plan'}
        description={p ? `${p.projectNumber}${p.name ? ` · ${p.name}` : ''}${p.client ? ` · ${p.client}` : ''}` : undefined}
        breadcrumb={[{ label: 'Quality Control', to: '/quality' }, { label: projectNumber }]}
        actions={shown && !editing && (
          <>
            <Badge tone={PLAN_STATUS_TONE[shown.status]} dot>{PLAN_STATUS_LABEL[shown.status]}</Badge>
            {canDraft && !closed && shown.status === 'DRAFT' && (
              <>
                <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => setEditing(true)}>Edit</Button>
                <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'discard' })}>Discard draft</Button>
              </>
            )}
            {canApprove && !closed && shown.status === 'DRAFT' && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'sendBack' })}>Send back</Button>
                <Button size="sm" variant="primary" onClick={() => setDialog({ kind: 'approve' })}>Approve</Button>
              </>
            )}
            {shown.status === 'APPROVED' && (
              <Button
                size="sm" variant="secondary"
                onClick={() => void downloadFrom(`/quality-plans/${shown.id}/print`, `${shown.number} QCP Rev ${shown.revision}.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}
              >Print</Button>
            )}
            {canDraft && !closed && shown.status === 'APPROVED' && !data?.draft && (
              <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'revise' })}>New revision</Button>
            )}
          </>
        )}
      />

      {project.error?.code === 'NOT_FOUND' && (
        // An old link, or a project since removed: say so and lead back, rather than a generic error.
        <EmptyState
          title={`There is no project ${projectNumber}`}
          description="It may have been removed, or the link is out of date. Choose a plan from Quality Control."
          action={<Link to="/quality" className="btn-primary btn-sm">Back to Quality Control</Link>}
        />
      )}
      {project.error && project.error.code !== 'NOT_FOUND' && !project.stale && <ErrorState error={project.error} onRetry={project.reload} />}
      {plans.error && !plans.stale && <ErrorState error={plans.error} onRetry={plans.reload} />}
      {plans.stale && <StaleDataNotice error={plans.error} onRetry={plans.reload} />}
      {(project.loading || plans.loading) && !data && <Skeleton h={200} />}

      {data && !shown && (
        <EmptyState
          title="No quality plan yet"
          description={canDraft ? 'Draft this project’s plan from the QCP template, then rewrite stage 3 for the item.' : 'The Quality Engineer drafts each project’s plan.'}
          action={canDraft && !closed ? <Button variant="primary" onClick={() => setCreating(true)}>Draft from template</Button> : undefined}
        />
      )}

      {data && data.draft && data.approved && !editing && (
        <div className="flex flex-wrap items-center gap-2 mb-4" role="group" aria-label="Revision shown">
          <Button size="sm" variant={shown?.id === data.draft.id ? 'primary' : 'secondary'} onClick={() => setShowing('draft')}>{revisionLabel(data.draft)}</Button>
          <Button size="sm" variant={shown?.id === data.approved.id ? 'primary' : 'secondary'} onClick={() => setShowing('approved')}>Rev {data.approved.revision} in force</Button>
        </div>
      )}

      {shown && shown.status === 'DRAFT' && !editing && canApprove && silentSteps(shown.stages).length > 0 && (
        <Alert tone="warning" title="Not ready to approve" className="mb-4">
          Say how Workshop or Quality takes part in: {silentSteps(shown.stages).slice(0, 5).join(', ')}{silentSteps(shown.stages).length > 5 ? '…' : ''}.
        </Alert>
      )}
      {shown && shown.status === 'DRAFT' && shown.sentBack && !editing && (
        <Alert
          tone={shown.sentBack.changedSince ? 'info' : 'warning'} className="mb-4"
          title={`Sent back${shown.sentBack.by ? ` by ${shown.sentBack.by.name}` : ''}, ${formatDateTime(shown.sentBack.at)}${shown.sentBack.changedSince ? ': changed since' : ''}`}
        >
          {shown.sentBack.note}
        </Alert>
      )}
      {/* How the plan is signed: shown with the plan, not over the records or the data pack. */}
      {shown && shown.status === 'APPROVED' && !editing && (tab === 'plan' || client) && shown.progress && shown.progress.cleared < shown.progress.required && (
        <Alert tone="info" title="Signed here, step by step" className="mb-4">
          Each step is signed as the work is done, in the columns it asks for: A by the Workshop Manager, B by the Quality Engineer, C by the client.
          {signs.length > 0 && !closed ? ` You sign column ${signs.join(' and ')}.` : ''} The project is completed once every step is signed.
        </Alert>
      )}
      {shown && shown.revisionNote && !editing && (
        <Alert tone="info" title={`Why Rev ${shown.revision}`} className="mb-4">{shown.revisionNote}</Alert>
      )}

      {shown && !editing && !client && (
        <div className="flex gap-2 mb-4" role="tablist" aria-label="Quality file">
          <Button size="sm" role="tab" aria-selected={tab === 'plan'} variant={tab === 'plan' ? 'primary' : 'secondary'} onClick={() => setTab('plan')}>Plan</Button>
          <Button size="sm" role="tab" aria-selected={tab === 'records'} variant={tab === 'records' ? 'primary' : 'secondary'} onClick={() => setTab('records')}>Records</Button>
          <Button size="sm" role="tab" aria-selected={tab === 'pack'} variant={tab === 'pack' ? 'primary' : 'secondary'} onClick={() => setTab('pack')}>Data pack</Button>
        </div>
      )}
      {shown && !editing && !client && tab === 'pack' && <DataPackPanel projectNumber={projectNumber} closed={closed} />}
      {shown && !editing && !client && tab === 'records' && (
        <RecordsPanel
          projectNumber={projectNumber} closed={closed} onChanged={plans.reload} initialOpen={params.get('record') ?? undefined}
        />
      )}
      {shown && !editing && (tab === 'plan' || client) && (
        <PlanView
          plan={shown}
          signing={shown.status === 'APPROVED' && !closed ? { parties: signs, userId: user?.id ?? '', busy, onSign: (id, party) => setToSign({ stepId: id, party }), onTakeBack: (id, party) => void sign(id, party, true) } : undefined}
        />
      )}
      {shown && toSign && (() => {
        const step = shown.stages.flatMap((st) => st.steps).find((x) => x.id === toSign.stepId);
        return step ? (
          <SignDialog
            stepLabel={`${step.number} ${step.description}`} party={toSign.party} busy={busy}
            onClose={() => setToSign(null)} onSign={(remark) => void sign(toSign.stepId, toSign.party, false, remark)}
          />
        ) : null;
      })()}
      {shown && editing && (
        <PlanEditor plan={shown} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); plans.reload(); toast.success('Plan saved'); }} />
      )}

      {data && data.revisions.length > 1 && !editing && (
        <section className="mt-8">
          <h2 className="text-h3 text-surface-900 mb-2">Revisions</h2>
          <ul className="surface-card divide-y divide-surface-100 text-sm">
            {data.revisions.map((r) => (
              <li key={r.id} className="p-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium">Rev {r.revision}</span>
                <Badge tone={PLAN_STATUS_TONE[r.status]}>{PLAN_STATUS_LABEL[r.status]}</Badge>
                <span className="text-surface-500">{r.approvedAt ? `Approved ${formatDateTime(r.approvedAt)}${r.approvedBy ? ` by ${r.approvedBy.name}` : ''}` : `Started ${formatDateTime(r.createdAt)}`}</span>
                {r.revisionNote && <span className="text-surface-700 w-full sm:w-auto">{r.revisionNote}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {creating && <NewPlanDialog projectNumber={projectNumber} onClose={() => setCreating(false)} onCreated={() => { setCreating(false); setEditing(true); plans.reload(); }} />}
      {dialog?.kind === 'revise' && shown && (
        <ReviseDialog plan={shown} onClose={() => setDialog(null)} onSaved={(rev) => { setDialog(null); setShowing('draft'); plans.reload(); toast.success(`Rev ${rev.revision} started`, `Rev ${shown.revision} stays in force until it is approved.`); }} />
      )}
      {dialog?.kind === 'approve' && shown && (
        <ConfirmDialog
          open onClose={() => setDialog(null)} onConfirm={() => void act('approve')} loading={busy}
          title={`Approve ${shown.number} Rev ${shown.revision}?`}
          description={shown.revision > 0 && data?.approved
            ? `It replaces Rev ${data.approved.revision} as the plan in force. After approval it can only change by a new revision.`
            : 'After approval it can only change by a new revision.'}
          confirmLabel="Approve"
        />
      )}
      {dialog?.kind === 'sendBack' && shown && (
        <SendBackDialog plan={shown} onClose={() => setDialog(null)} onSent={() => { setDialog(null); plans.reload(); toast.success(`${revisionLabel(shown)} sent back`, 'It waits on the Quality Engineer until it is changed.'); }} />
      )}
      {dialog?.kind === 'discard' && shown && (
        <ConfirmDialog
          open onClose={() => setDialog(null)} onConfirm={() => void act('discard')} loading={busy} destructive
          title={`Discard ${revisionLabel(shown)}?`}
          description={shown.revision > 0 ? `Rev ${shown.revision - 1} stays in force. The draft and its changes are deleted.` : 'The project is left with no quality plan. The draft and its changes are deleted.'}
          confirmLabel="Discard"
        />
      )}
      {p && <p className="text-xs text-surface-500 mt-6"><Link to={`/projects/${enc}`} className="underline">Open project {p.projectNumber}</Link></p>}
    </div>
  );
}

/** Sends a draft back to whoever drafts it, saying what to change (ADR-055). */
function SendBackDialog({ plan, onClose, onSent }: { plan: QualityPlan; onClose: () => void; onSent: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    if (!note.trim()) { setError('Say what should change before it is approved.'); return; }
    setError(null);
    setBusy(true);
    try {
      await api.post(`/quality-plans/${plan.id}/send-back`, { note: note.trim() });
      onSent();
    } catch (err) {
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }
  return (
    <Modal
      open onClose={onClose} title={`Send back ${revisionLabel(plan)}?`}
      description="It stays a draft. The note is shown on it, and it waits on the Quality Engineer until it is changed."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void send()}>Send back</Button>
        </>
      )}
    >
      <Field label="What should change" htmlFor="qcp-send-back" required>
        <Textarea id="qcp-send-back" rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Add a hydro test after welding, as a hold point for Quality" />
      </Field>
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
    </Modal>
  );
}

/** The plan as the QCP prints it: header, legend and the steps by stage. The plan in force is signed on paper (ADR-056). */
/** Signing a step's column (ADR-061), with a remark of one's own if wanted (ADR-066). */
function SignDialog({ stepLabel, party, busy, onClose, onSign }: { stepLabel: string; party: QualityParty; busy: boolean; onClose: () => void; onSign: (remark: string | null) => void }) {
  const [remark, setRemark] = useState('');
  const label = PARTIES.find((p) => p.column === party)?.label ?? party;
  return (
    <Modal
      open onClose={onClose} title={`Sign-off ${stepLabel}, column ${party}?`}
      description={`You clear it as ${label}, with today's date. A remark is optional; it is shown with your initials and printed in the plan's Remarks column.`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => onSign(remark.trim() || null)}>Sign-off</Button>
        </>
      )}
    >
      <Field label="Remark (optional)" htmlFor="qcp-sign-remark">
        <Textarea id="qcp-sign-remark" rows={3} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. Witnessed with the client's representative, see DIR-1450-003" />
      </Field>
    </Modal>
  );
}

/** Signing the plan in force (ADR-061): the columns this person clears, and what to do on a click. */
interface Signing { parties: QualityParty[]; userId: string; busy: boolean; onSign: (stepId: string, party: QualityParty) => void; onTakeBack: (stepId: string, party: QualityParty) => void }

/** How far the plan in force is signed: the clearances given against those asked for (ADR-061). */
function ProgressFigure({ progress, compact = false }: { progress: PlanProgress | undefined; compact?: boolean }) {
  const pct = progress && progress.required > 0 ? Math.round((progress.cleared / progress.required) * 100) : 0;
  const done = !!progress && progress.required > 0 && progress.cleared === progress.required;
  return (
    <span className={`inline-flex flex-col gap-1 ${compact ? 'w-40' : 'w-56'}`}>
      <span className={`text-sm ${done ? 'text-success-700' : ''}`}>{progressLabel(progress)}{progress && progress.required > 0 ? ` (${pct}%)` : ''}</span>
      <span className="h-1.5 rounded bg-surface-200 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Signed">
        <span className={`block h-full ${done ? 'bg-success-600' : 'bg-brand-600'}`} style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

function PlanView({ plan, signing }: { plan: QualityPlan; signing?: Signing }) {
  return (
    <>
      <section className="surface-card p-4 mb-4">
        <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-sm">
          {/* As the paper header: the job and plan numbers, the supplier (Afrinov, which makes the item), and the client. */}
          <div><dt className="text-surface-500">Job number</dt><dd className="font-medium">{plan.projectNumber}</dd></div>
          <div><dt className="text-surface-500">QCP No</dt><dd className="font-medium">{plan.qcpNo}</dd></div>
          <div className="col-span-2"><dt className="text-surface-500">Supplier</dt><dd>Afrinov (Pty) Ltd</dd></div>
          <div className="col-span-2"><dt className="text-surface-500">Client</dt><dd>{plan.client ?? '—'}</dd></div>
          <div className="col-span-2"><dt className="text-surface-500">Item / equipment / service</dt><dd className="font-medium">{plan.item}</dd></div>
          <div><dt className="text-surface-500">Quantity</dt><dd>{plan.quantity ?? '—'}</dd></div>
          <div><dt className="text-surface-500">Client order</dt><dd>{plan.clientOrderNumber ?? '—'}</dd></div>
          <div><dt className="text-surface-500">Drawing</dt><dd>{plan.drawingNumber ? `${plan.drawingNumber}${plan.drawingRevision ? ` Rev ${plan.drawingRevision}` : ''}` : '—'}</dd></div>
          <div><dt className="text-surface-500">{plan.approvedAt ? 'Approved' : 'Drafted by'}</dt><dd>{plan.approvedAt ? `${formatDateTime(plan.approvedAt)}, ${plan.approvedBy?.name ?? ''}` : plan.createdBy.name}</dd></div>
          {plan.status === 'APPROVED' && (
            <div className="col-span-2">
              <dt className="text-surface-500">Signed</dt>
              <dd><ProgressFigure progress={plan.progress} /></dd>
            </div>
          )}
        </dl>
        <Legend />
      </section>
      <div className="surface-card overflow-x-auto">
        <table className="w-full text-sm" aria-label="Quality Control Plan steps">
          <thead className="bg-surface-50 text-left text-surface-600">
            <tr>
              <th className="p-2 w-12">No</th>
              <th className="p-2">Description</th>
              <th className="p-2">Verification document</th>
              <th className="p-2 text-center" title="The record goes in the data pack">Data book</th>
              {PARTIES.map((party) => <th key={party.key} className="p-2 text-center w-14" title={party.label}>{party.column}</th>)}
              {plan.status === 'APPROVED' && PARTIES.map((party) => <th key={`sign-${party.key}`} className="p-2 text-center w-20" title={`Cleared by ${party.label}`}>Sign-off {party.column}</th>)}
              <th className="p-2">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {plan.stages.map((stage) => <StageRows key={stage.stageNo} stage={stage} signed={plan.status === 'APPROVED'} signing={signing} />)}
          </tbody>
        </table>
      </div>
    </>
  );
}

function StageRows({ stage, signed, signing }: { stage: QualityPlan['stages'][number]; signed: boolean; signing?: Signing }) {
  return (
    <>
      <tr className="bg-surface-100/60 border-t border-surface-200">
        <td className="p-2 font-semibold">{stage.stageNo}</td>
        <td className="p-2 font-semibold" colSpan={signed ? 10 : 7}>{stage.name}</td>
      </tr>
      {stage.steps.map((s) => (
        <tr key={s.id} className="border-t border-surface-100 align-top">
          <td className="p-2 text-num text-surface-600">{s.number}</td>
          <td className="p-2">{s.description}</td>
          <td className="p-2 text-surface-700">{s.verificationDocument ?? ''}</td>
          <td className="p-2 text-center">{s.dataBook ? <span aria-label="In the data pack">✓</span> : ''}</td>
          {PARTIES.map((party) => {
            const c = s[party.key];
            return <td key={party.key} className="p-2 text-center font-mono font-semibold" title={c ? `${party.label}: ${CHECK_LABEL[c]}` : undefined}>{c ?? ''}</td>;
          })}
          {signed && PARTIES.map((party) => {
            const col = party.column as QualityParty;
            const off = s.signOffs?.[col];
            const asked = s[party.key] !== null;
            const mine = !!signing?.parties.includes(col);
            return (
              <td key={`sign-${party.key}`} className="p-2 text-center">
                {off ? (
                  <span className="inline-flex items-center gap-1" title={`${off.by.name}, ${formatDateTime(off.at)}`}>
                    <span className="font-semibold italic text-brand-700">{off.initials}</span>
                    {signing && off.by.id === signing.userId && (
                      <button type="button" className="text-surface-400 hover:text-danger-600" aria-label={`Take back ${s.number} column ${col}`} disabled={signing.busy} onClick={() => signing.onTakeBack(s.id, col)}>×</button>
                    )}
                  </span>
                ) : asked && mine && signing ? (
                  <Button size="sm" variant="secondary" disabled={signing.busy} aria-label={`Sign-off ${s.number} column ${col}`} onClick={() => signing.onSign(s.id, col)}>Sign-off</Button>
                ) : asked ? <span className="text-surface-400" aria-label="Not signed yet">…</span> : ''}
              </td>
            );
          })}
          <td className="p-2 text-surface-700">
            {s.remarks ?? ''}
            {PARTIES.map((party) => {
              const off = s.signOffs?.[party.column as QualityParty];
              return off?.remark ? (
                <p key={party.key} className="text-xs mt-1" title={`${off.by.name}, ${formatDateTime(off.at)}`}>
                  <span className="font-semibold text-brand-700">{party.column} ({off.initials}):</span> {off.remark}
                </p>
              ) : null;
            })}
          </td>
        </tr>
      ))}
    </>
  );
}

function Legend() {
  return (
    <p className="text-xs text-surface-500 mt-3">
      {PARTIES.map((p) => `${p.column} ${p.label}`).join(' · ')}
      <span className="mx-2" aria-hidden="true">|</span>
      {CHECKS.map((c) => `${c} ${CHECK_LABEL[c]}`).join(' · ')}
    </p>
  );
}

// ── Editing a draft ────────────────────────────────────────────────────────

interface DraftStep {
  key: number;
  description: string;
  verificationDocument: string;
  dataBook: boolean;
  workshopCheck: QualityCheck | '';
  qualityCheck: QualityCheck | '';
  clientCheck: QualityCheck | '';
  remarks: string;
}
interface DraftStage { key: number; name: string; steps: DraftStep[] }

let nextKey = 1;
const blankStep = (): DraftStep => ({ key: nextKey++, description: '', verificationDocument: '', dataBook: false, workshopCheck: '', qualityCheck: '', clientCheck: '', remarks: '' });

function toDraft(plan: QualityPlan): DraftStage[] {
  return plan.stages.map((s) => ({
    key: nextKey++,
    name: s.name,
    steps: s.steps.map((st) => ({
      key: nextKey++,
      description: st.description,
      verificationDocument: st.verificationDocument ?? '',
      dataBook: st.dataBook,
      workshopCheck: st.workshopCheck ?? '',
      qualityCheck: st.qualityCheck ?? '',
      clientCheck: st.clientCheck ?? '',
      remarks: st.remarks ?? '',
    })),
  }));
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it!);
  return out;
}

/** Header, stages and steps of a draft, saved together. */
function PlanEditor({ plan, onCancel, onSaved }: { plan: QualityPlan; onCancel: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [item, setItem] = useState(plan.item);
  const [quantity, setQuantity] = useState(plan.quantity ?? '');
  const [clientOrderNumber, setClientOrderNumber] = useState(plan.clientOrderNumber ?? '');
  const [drawingNumber, setDrawingNumber] = useState(plan.drawingNumber ?? '');
  const [drawingRevision, setDrawingRevision] = useState(plan.drawingRevision ?? '');
  const initial = useMemo(() => toDraft(plan), [plan]);
  const [stages, setStages] = useState<DraftStage[]>(initial);
  const [busy, setBusy] = useState(false);

  const setStage = (i: number, change: Partial<DraftStage>) => setStages((all) => all.map((s, j) => (j === i ? { ...s, ...change } : s)));
  const setStep = (i: number, k: number, change: Partial<DraftStep>) =>
    setStages((all) => all.map((s, j) => (j === i ? { ...s, steps: s.steps.map((st, m) => (m === k ? { ...st, ...change } : st)) } : s)));

  async function save() {
    if (!item.trim()) { toast.error('Item missing', 'Say what the plan is for: the item, equipment or service.'); return; }
    const body = {
      item: item.trim(), quantity: quantity.trim() || null, clientOrderNumber: clientOrderNumber.trim() || null,
      drawingNumber: drawingNumber.trim() || null, drawingRevision: drawingRevision.trim() || null,
      stages: stagesInput(stages.map((s, i) => ({
        stageNo: i + 1, name: s.name,
        steps: s.steps.map((st, k) => ({
          id: String(st.key), number: `${i + 1}.${k + 1}`, description: st.description, verificationDocument: st.verificationDocument.trim() || null,
          dataBook: st.dataBook, workshopCheck: st.workshopCheck || null, qualityCheck: st.qualityCheck || null, clientCheck: st.clientCheck || null, remarks: st.remarks.trim() || null,
        })),
      }))),
    };
    setBusy(true);
    try {
      await api.patch(`/quality-plans/${plan.id}`, body);
      onSaved();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <section className="surface-card p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          {/* The paper header's job, plan number, supplier and client: from the project and the system, not edited here. */}
          <Field label="Job number" htmlFor="ed-job"><Input id="ed-job" value={plan.projectNumber} readOnly disabled /></Field>
          <Field label="QCP No" htmlFor="ed-qcp-no"><Input id="ed-qcp-no" value={plan.qcpNo} readOnly disabled /></Field>
          <Field label="Supplier" htmlFor="ed-supplier" className="lg:col-span-2"><Input id="ed-supplier" value="Afrinov (Pty) Ltd" readOnly disabled /></Field>
          <Field label="Client" htmlFor="ed-client" className="lg:col-span-2"><Input id="ed-client" value={plan.client ?? ''} readOnly disabled /></Field>
          <Field label="Item, equipment or service" htmlFor="ed-item" required className="sm:col-span-2 lg:col-span-3"><Input id="ed-item" maxLength={300} value={item} onChange={(e) => setItem(e.target.value)} /></Field>
          <Field label="Quantity" htmlFor="ed-qty"><Input id="ed-qty" maxLength={50} value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label="Client order number" htmlFor="ed-order" className="lg:col-span-2"><Input id="ed-order" maxLength={100} value={clientOrderNumber} onChange={(e) => setClientOrderNumber(e.target.value)} /></Field>
          <Field label="Drawing number" htmlFor="ed-drawing" className="lg:col-span-3"><Input id="ed-drawing" maxLength={100} value={drawingNumber} onChange={(e) => setDrawingNumber(e.target.value)} /></Field>
          {/* The drawing's issue the plan is checked against, not the plan's own revision. */}
          <Field label="Drawing rev" htmlFor="ed-drawing-rev" help="The drawing's revision, e.g. 0"><Input id="ed-drawing-rev" maxLength={20} value={drawingRevision} onChange={(e) => setDrawingRevision(e.target.value)} /></Field>
        </div>
        <Legend />
      </section>

      {stages.map((stage, i) => (
        <section key={stage.key} className="surface-card p-4" aria-label={`Stage ${i + 1}`}>
          <div className="flex flex-wrap items-end gap-2 mb-3">
            <span className="font-semibold text-surface-700 pb-2">{i + 1}</span>
            <Field label="Stage" htmlFor={`stage-${stage.key}`} className="flex-1 min-w-[12rem]">
              <Input id={`stage-${stage.key}`} maxLength={100} value={stage.name} onChange={(e) => setStage(i, { name: e.target.value })} />
            </Field>
            <Button size="sm" variant="ghost" aria-label={`Move stage ${i + 1} up`} disabled={i === 0} onClick={() => setStages((all) => move(all, i, i - 1))}>↑</Button>
            <Button size="sm" variant="ghost" aria-label={`Move stage ${i + 1} down`} disabled={i === stages.length - 1} onClick={() => setStages((all) => move(all, i, i + 1))}>↓</Button>
            <Button size="sm" variant="ghost" aria-label={`Remove stage ${i + 1}`} onClick={() => setStages((all) => all.filter((_, j) => j !== i))}>Remove stage</Button>
          </div>
          <div className="space-y-2">
            {stage.steps.map((st, k) => (
              <div key={st.key} className="grid grid-cols-12 gap-2 items-start border-t border-surface-100 pt-2" aria-label={`Step ${i + 1}.${k + 1}`}>
                <span className="col-span-12 sm:col-span-1 text-num text-surface-600 pt-2">{i + 1}.{k + 1}</span>
                <Input className="col-span-12 sm:col-span-4" aria-label={`Step ${i + 1}.${k + 1} description`} maxLength={300} value={st.description} onChange={(e) => setStep(i, k, { description: e.target.value })} placeholder="What is done or checked" />
                <Input className="col-span-12 sm:col-span-3" aria-label={`Step ${i + 1}.${k + 1} verification document`} maxLength={200} value={st.verificationDocument} onChange={(e) => setStep(i, k, { verificationDocument: e.target.value })} placeholder="Verification document" />
                <div className="col-span-12 sm:col-span-4 flex flex-wrap items-center gap-2">
                  {PARTIES.map((party) => (
                    <Select
                      key={party.key} aria-label={`Step ${i + 1}.${k + 1} ${party.label}`} title={party.label} className="w-16"
                      value={st[party.key]} onChange={(e) => setStep(i, k, { [party.key]: e.target.value as QualityCheck | '' })}
                    >
                      <option value="">{party.column} –</option>
                      {CHECKS.map((c) => <option key={c} value={c}>{party.column} {c}</option>)}
                    </Select>
                  ))}
                  <label className="flex items-center gap-1 text-xs text-surface-700" title="The record goes in the data pack">
                    <input type="checkbox" className="h-4 w-4" checked={st.dataBook} onChange={(e) => setStep(i, k, { dataBook: e.target.checked })} />
                    Data book
                  </label>
                </div>
                <Textarea className="col-span-12 sm:col-span-8 sm:col-start-2" rows={1} aria-label={`Step ${i + 1}.${k + 1} remarks`} maxLength={500} value={st.remarks} onChange={(e) => setStep(i, k, { remarks: e.target.value })} placeholder="Remarks" />
                <div className="col-span-12 sm:col-span-3 flex gap-1 justify-end">
                  <Button size="sm" variant="ghost" aria-label={`Move step ${i + 1}.${k + 1} up`} disabled={k === 0} onClick={() => setStage(i, { steps: move(stage.steps, k, k - 1) })}>↑</Button>
                  <Button size="sm" variant="ghost" aria-label={`Move step ${i + 1}.${k + 1} down`} disabled={k === stage.steps.length - 1} onClick={() => setStage(i, { steps: move(stage.steps, k, k + 1) })}>↓</Button>
                  <Button size="sm" variant="ghost" aria-label={`Remove step ${i + 1}.${k + 1}`} onClick={() => setStage(i, { steps: stage.steps.filter((_, m) => m !== k) })}><Icon.X size={12} /></Button>
                </div>
              </div>
            ))}
          </div>
          <Button size="sm" variant="secondary" className="mt-3" leadingIcon={<Icon.Plus size={12} />} onClick={() => setStage(i, { steps: [...stage.steps, blankStep()] })}>Add step</Button>
        </section>
      ))}

      <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />} onClick={() => setStages((all) => [...all, { key: nextKey++, name: '', steps: [blankStep()] }])}>Add stage</Button>

      <div className="flex justify-end gap-2 sticky bottom-0 bg-white/90 py-3 border-t border-surface-200">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={() => void save()}>Save plan</Button>
      </div>
    </div>
  );
}

/** Starts a new revision of the plan in force, with the reason. */
function ReviseDialog({ plan, onClose, onSaved }: { plan: QualityPlan; onClose: () => void; onSaved: (rev: QualityPlan) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('quality-plan-revise');

  async function save() {
    setError(null);
    if (!note.trim()) { setError('Say why the plan is being revised.'); return; }
    setBusy(true);
    try {
      const rev = await api.post<QualityPlan>(`/quality-plans/${plan.id}/revisions`, { note: note.trim() }, { idempotencyKey: idem.keyFor({ id: plan.id, note: note.trim() }) });
      idem.confirm();
      onSaved(rev);
    } catch (err) {
      idem.resolve(err);
      setError(presentError(err).message);
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onClose} size="md" title={`New revision of ${plan.number}`}
      description={`Rev ${plan.revision + 1} starts as a copy of Rev ${plan.revision}, which stays in force until the new one is approved.`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void save()}>Start revision</Button>
        </>
      )}
    >
      <Field label="Why it is being revised" htmlFor="rev-note" required help="Kept with the revision, e.g. a concession or a drawing change.">
        <Textarea id="rev-note" rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
    </Modal>
  );
}

/**
 * Approvals (/quality/waiting): plans to approve for the Workshop Manager and the Director, plans sent back for
 * those who draft (ADR-055), data pack indexes to sign off or sent back (ADR-071), and records waiting for a decision.
 */
export function QualityWaiting() {
  const { hasPermission } = usePermissions();
  const canWait = hasPermission('quality:waiting');
  const { user } = useAuth();
  const roles = (user?.roles ?? []).map((r) => r.toUpperCase());
  // Concessions, queries and NCRs wait on the Quality Engineer, not on the workshop.
  // Records waiting: the Quality Engineer's, and concessions waiting for the Workshop Manager, as requester or at release (ADR-062).
  const seesRecords = roles.includes('QUALITY_ENGINEER') || roles.includes('WORKSHOP_MANAGER');
  const plansWaiting = useApi<WaitingPlan[]>(canWait ? '/quality-plans/waiting' : null);
  const approves = canApproveQualityPlan(user);
  const toApprove = (plansWaiting.data ?? []).filter((p) => p.waitingFor === 'APPROVAL');
  const sentBack = (plansWaiting.data ?? []).filter((p) => p.waitingFor === 'CHANGES');
  // ADR-071: indexes Quality has signed off, for the Workshop; indexes sent back, for Quality.
  const indexesWaiting = useApi<WaitingIndex[]>(canWait ? '/data-pack-indexes/waiting' : null);
  const indexesToSign = (indexesWaiting.data ?? []).filter((x) => x.waitingFor === 'SIGN_OFF');
  const indexesBack = (indexesWaiting.data ?? []).filter((x) => x.waitingFor === 'CHANGES');
  const [openRecord, setOpenRecord] = useState<string | null>(null);
  // Bumped when a record is decided, so the list of records waiting is read again and the decided one leaves it.
  const [decided, setDecided] = useState(0);
  const navigate = useNavigate();
  if (!canWait) return <NoAccess title="Approvals" action="approve quality plans or decide quality records" section={{ label: 'Quality Control', to: '/quality' }} />;
  const nothing = !plansWaiting.loading && !plansWaiting.error && !approves && !seesRecords && sentBack.length === 0 && indexesBack.length === 0;
  const toPack = (x: WaitingIndex) => navigate(`/quality/${encodeURIComponent(x.projectNumber)}?tab=pack`);
  return (
    <div>
      <PageHeader
        title="Approvals"
        description="Plans to approve or change, indexes to sign off, and the records waiting for your decision."
        breadcrumb={[{ label: 'Quality Control', to: '/quality' }, { label: 'Approvals' }]}
      />
      {plansWaiting.error && !plansWaiting.stale && <ErrorState error={plansWaiting.error} onRetry={plansWaiting.reload} />}
      {plansWaiting.stale && <StaleDataNotice error={plansWaiting.error} onRetry={plansWaiting.reload} />}
      {approves && (
        <section className="mb-8" aria-label="Plans to approve">
          <h2 className="text-h3 text-surface-900 mb-2">Plans to approve</h2>
          <DataTable
            ariaLabel="Plans to approve" isLoading={plansWaiting.loading} rowKey={(p) => p.id} rows={toApprove}
            columns={[
              { key: 'project', header: 'Project', render: (p) => <span><span className="font-medium">{p.projectNumber}</span>{p.projectName && <span className="text-surface-500"> · {p.projectName}</span>}<span className="block text-xs text-surface-500">{p.item}</span></span> },
              { key: 'plan', header: 'Plan', width: '16rem', render: (p) => <span className="text-sm">{p.number} Rev {p.revision}<span className="block text-xs text-surface-500">Drafted by {p.createdBy.name}</span></span> },
              { key: 'changed', header: 'Last changed', width: '11rem', render: (p) => <span className="text-sm">{formatDateTime(p.updatedAt)}</span> },
            ]}
            onRowClick={(p) => navigate(`/quality/${encodeURIComponent(p.projectNumber)}`)}
            emptyState={<EmptyState title="No plans to approve" description="A draft appears here once every step says how Workshop or Quality takes part." />}
          />
        </section>
      )}
      {sentBack.length > 0 && (
        <section className="mb-8" aria-label="Plans sent back">
          <h2 className="text-h3 text-surface-900 mb-2">Plans sent back</h2>
          <DataTable
            ariaLabel="Plans sent back" rowKey={(p) => p.id} rows={sentBack}
            columns={[
              { key: 'project', header: 'Project', render: (p) => <span><span className="font-medium">{p.projectNumber}</span>{p.projectName && <span className="text-surface-500"> · {p.projectName}</span>}<span className="block text-xs text-surface-500">{p.number} Rev {p.revision}</span></span> },
              { key: 'note', header: 'What to change', render: (p) => <span className="text-sm">{p.sentBack?.note}<span className="block text-xs text-surface-500">{p.sentBack?.by?.name}{p.sentBack ? `, ${formatDateTime(p.sentBack.at)}` : ''}</span></span> },
            ]}
            onRowClick={(p) => navigate(`/quality/${encodeURIComponent(p.projectNumber)}`)}
          />
        </section>
      )}
      {approves && (
        <section className="mb-8" aria-label="Indexes to sign off">
          <h2 className="text-h3 text-surface-900 mb-2">Indexes to sign off</h2>
          {indexesWaiting.error && !indexesWaiting.stale && <ErrorState error={indexesWaiting.error} onRetry={indexesWaiting.reload} />}
          {indexesWaiting.stale && <StaleDataNotice error={indexesWaiting.error} onRetry={indexesWaiting.reload} />}
          {!(indexesWaiting.error && !indexesWaiting.stale) && <DataTable
            ariaLabel="Indexes to sign off" isLoading={indexesWaiting.loading} rowKey={(x) => x.id} rows={indexesToSign}
            columns={[
              { key: 'project', header: 'Project', render: (x) => <span><span className="font-medium">{x.projectNumber}</span>{x.projectName && <span className="text-surface-500"> · {x.projectName}</span>}</span> },
              { key: 'index', header: 'Index', width: '16rem', render: (x) => <span className="text-sm">{x.number} Rev {x.revision}</span> },
              { key: 'quality', header: 'Afrinov Quality', width: '14rem', render: (x) => <span className="text-sm">{x.signOffs.QUALITY?.by.name}<span className="block text-xs text-surface-500">{x.signOffs.QUALITY ? formatDateTime(x.signOffs.QUALITY.at) : ''}</span></span> },
            ]}
            onRowClick={toPack}
            emptyState={<EmptyState title="No indexes to sign off" description="An index appears here once Afrinov Quality has signed it off." />}
          />}
        </section>
      )}
      {indexesBack.length > 0 && (
        <section className="mb-8" aria-label="Indexes sent back">
          <h2 className="text-h3 text-surface-900 mb-2">Indexes sent back</h2>
          <DataTable
            ariaLabel="Indexes sent back" rowKey={(x) => x.id} rows={indexesBack}
            columns={[
              { key: 'project', header: 'Project', render: (x) => <span><span className="font-medium">{x.projectNumber}</span><span className="block text-xs text-surface-500">{x.number} Rev {x.revision}</span></span> },
              { key: 'note', header: 'What to change', render: (x) => <span className="text-sm">{x.sentBack?.note}<span className="block text-xs text-surface-500">{x.sentBack?.by?.name}{x.sentBack ? `, ${formatDateTime(x.sentBack.at)}` : ''}</span></span> },
            ]}
            onRowClick={toPack}
          />
        </section>
      )}
      {seesRecords && (
        <section>
          <h2 className="text-h3 text-surface-900 mb-2">Records to decide</h2>
          <RecordsWaiting key={decided} onOpen={(r) => setOpenRecord(r.id)} />
        </section>
      )}
      {nothing && <EmptyState title="Nothing waiting for you" description="Plans sent back to you for changes appear here." />}
      {openRecord && <RecordDialog recordId={openRecord} onClose={() => setOpenRecord(null)} onChanged={() => setDecided((n) => n + 1)} />}
    </div>
  );
}
