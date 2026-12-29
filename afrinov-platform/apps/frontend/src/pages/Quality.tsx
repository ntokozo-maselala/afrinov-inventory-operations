// Quality Control (ADR-049, Quality Control Roadmap phase 2).
//
// QualityPlans (/quality): each project's current Quality Control Plan, for
// Quality, the workshop and management, and where the Quality Engineer drafts
// a new one. ProjectQuality (/quality/:projectNumber): one project's
// plan as the QCP prints it, with its draft revision beside the plan in force.
// The Quality Engineer, or the Workshop Manager, edits a draft (header, stages,
// steps and who takes part in each), starts a revision with a reason, or
// discards a draft; the Workshop Manager, or the Director, approves it or sends
// it back (ADR-055). The plan in force is signed here, column by column
// (ADR-061), or, if the Quality Engineer or the Workshop Manager chooses, by hand:
// printed with its clearances blank, signed on the floor and its scan uploaded,
// which clears it; the plan here stays the roadmap for filing (ADR-085).
// QualityWaiting (/quality/waiting,
// "Approvals"): the plans and records waiting on this person.
// The server decides every rule; this page only offers what it would allow.
import { useMemo, useState } from 'react';
import { RecordDialog, RecordsPanel, RecordsWaiting, newRecordPath } from './QualityRecords';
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
import { Drawer, Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { SearchSelect } from '../components/SearchSelect';
import { Skeleton } from '../components/Skeleton';
import { Icon } from '../components/Icon';
import { NoAccess } from '../components/NoAccess';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { downloadFrom, fetchFrom, uploadPlanSignedCopy } from '../api/qualityFile';
import { FilePreview } from '../components/FilePreview';
import { errorToast, presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDateTime } from '../lib/format';
import {
  CHECKS, CHECK_LABEL, PARTIES, PLAN_STATUS_LABEL, PLAN_STATUS_TONE, canApproveQualityPlan, canSeeQualityPlan, canSignByHand,
  handSigningChecks, partiesSignedBy, signedAnotherColumn, progressLabel, revisionLabel, silentSteps, stagesInput,
  INVITE_STATE_LABEL, INVITE_STATE_TONE, inviteLink, inviteMessage,
  type ClientInvite, type PlanProgress, type PlanSignedCopy, type QualityPlanSigning, type ProjectQualityPlans, type QualityCheck, type QualityParty, type QualityPlan, type QualityPlanListRow, type QualityPlanStatus, type QualityStep, type StepRecord, type WaitingPlan,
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
      // ADR-085: a plan signed by hand is cleared by its scan.
      render: (p) => (p.status !== 'APPROVED' ? <span className="text-surface-500">—</span>
        : p.signedByHand ? <Badge tone="success" dot>Signed by hand</Badge>
          : p.signing === 'HAND' ? <span className="text-sm text-warning-700">By hand: scan to upload</span>
            : <ProgressFigure progress={p.progress} compact />),
    },
    { key: 'approved', header: 'Approved', width: '12rem', render: (p) => (p.approvedAt ? <span className="text-sm">{formatDateTime(p.approvedAt)}<span className="block text-xs text-surface-500">{p.approvedBy?.name}</span></span> : '—') },
  ];

  return (
    <div>
      <PageHeader
        title="Quality"
        description="Each project's Quality Control Plan: the steps it is made in and who checks each one. Once approved, each step is signed here by the workshop, Quality and the client."
        actions={(
          <>
            {/* ADR-080: the shared list of data pack sections. */}
            <Button variant="secondary" onClick={() => navigate('/quality/sections')}>Data pack sections</Button>
            {canDraft && <Button variant="primary" leadingIcon={<Icon.Plus size={14} />} onClick={() => setCreating(true)}>New plan</Button>}
          </>
        )}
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

type Dialog = { kind: 'approve' } | { kind: 'revise' } | { kind: 'discard' } | { kind: 'sendBack' } | { kind: 'invite' };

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
  // ADR-075: the step the Quality Engineer is sending back to the workshop, and a record opened from the plan.
  const [toSendBack, setToSendBack] = useState<string | null>(null);
  // The record to open on the Records tab (from the link's ?record=), opened once:
  // choosing a tab clears it, so coming back to Records later doesn't open it again.
  const [openRecord, setOpenRecord] = useState<string | null>(() => params.get('record'));
  // A record opened from the plan or the data pack opens where it was clicked, never on another tab;
  // a change to it refreshes what that tab shows.
  // Held with its project, so going to another project never leaves this one's record open over it.
  const [recordAt, setRecordAt] = useState<{ projectNumber: string; id: string } | null>(null);
  const recordHere = recordAt?.projectNumber === projectNumber ? recordAt.id : null;
  const setRecordHere = (id: string | null) => setRecordAt(id ? { projectNumber, id } : null);
  const [packChanged, setPackChanged] = useState(0);
  const [invitesChanged, setInvitesChanged] = useState(0);
  const [tab, setTab] = useState<'plan' | 'records' | 'pack'>(() => (params.get('tab') === 'records' ? 'records' : params.get('tab') === 'pack' ? 'pack' : 'plan'));
  const pickTab = (t: 'plan' | 'records' | 'pack') => { setOpenRecord(null); setRecordHere(null); setTab(t); };
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  // The columns this person signs on the plan in force (ADR-061); a client's person sees the plan alone.
  const signs = partiesSignedBy(user);
  const client = isClientOnly(user?.roles);
  // ADR-085: the Quality Engineer or the Workshop Manager chooses how it is signed, uploads its scan and sends a step back.
  const handSigner = canSignByHand(user);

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

  /** Signs several steps in one column at once, all or none (ADR-076). */
  async function signMany(party: QualityParty, stepIds: string[], remark: string | null): Promise<boolean> {
    if (!shown) return false;
    setBusy(true);
    try {
      await api.post(`/quality-plans/${shown.id}/sign-offs`, { party, stepIds, remark });
      toast.success(`${stepIds.length} step${stepIds.length === 1 ? '' : 's'} signed in column ${party}`);
      plans.reload();
      return true;
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
      return false;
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
            {/* ADR-085: the plan with its clearance columns blank, to be signed on the floor. */}
            {shown.status === 'APPROVED' && shown.signing === 'HAND' && !client && (
              <Button
                size="sm" variant="secondary"
                onClick={() => void downloadFrom(`/quality-plans/${shown.id}/print?blank=true`, `${shown.number} QCP Rev ${shown.revision} to sign by hand.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}
              >Print to sign by hand</Button>
            )}
            {/* ADR-086: invite a client's person to sign chosen steps in column C. */}
            {handSigner && !closed && !client && shown.status === 'APPROVED' && (
              <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'invite' })}>Invite client</Button>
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
      {shown && shown.revisionNote && !editing && (
        <Alert tone="info" title={`Why Rev ${shown.revision}`} className="mb-4">{shown.revisionNote}</Alert>
      )}

      {shown && !editing && !client && (
        <div className="flex gap-2 mb-4" role="tablist" aria-label="Quality file">
          <Button size="sm" role="tab" aria-selected={tab === 'plan'} variant={tab === 'plan' ? 'primary' : 'secondary'} onClick={() => pickTab('plan')}>Plan</Button>
          <Button size="sm" role="tab" aria-selected={tab === 'records'} variant={tab === 'records' ? 'primary' : 'secondary'} onClick={() => pickTab('records')}>Records</Button>
          <Button size="sm" role="tab" aria-selected={tab === 'pack'} variant={tab === 'pack' ? 'primary' : 'secondary'} onClick={() => pickTab('pack')}>Data pack</Button>
        </div>
      )}
      {shown && !editing && !client && tab === 'pack' && <DataPackPanel projectNumber={projectNumber} closed={closed} refresh={packChanged} onOpenRecord={setRecordHere} />}
      {shown && !editing && !client && tab === 'records' && (
        <RecordsPanel
          projectNumber={projectNumber} closed={closed} onChanged={plans.reload} initialOpen={openRecord ?? undefined}
        />
      )}
      {shown && !editing && tab === 'plan' && !client && shown.status !== 'SUPERSEDED' && (
        <HandSigningPanel plan={shown} canChoose={handSigner && !closed} onChanged={() => { plans.reload(); setPackChanged((n) => n + 1); }} />
      )}
      {shown && !editing && tab === 'plan' && !client && handSigner && shown.status === 'APPROVED' && (
        <ClientInvitesPanel key={`${shown.id}-${invitesChanged}`} plan={shown} canManage={handSigner && !closed} />
      )}
      {shown && !editing && (tab === 'plan' || client) && (
        <PlanView
          plan={shown}
          // A record on a step opens over the plan; a client's person sees the plan alone.
          onOpenRecord={client ? undefined : setRecordHere}
          signing={shown.status === 'APPROVED' && !closed ? {
            parties: signs, userId: user?.id ?? '', busy, projectNumber, canSendBack: handSigner, invitedSteps: shown.invitedSteps ?? null,
            onSign: (id, party) => setToSign({ stepId: id, party }), onTakeBack: (id, party) => void sign(id, party, true), onSendBack: setToSendBack, onSignMany: signMany,
          } : undefined}
        />
      )}
      {recordHere && !client && (tab === 'plan' || tab === 'pack') && (
        <RecordDialog
          key={recordHere} recordId={recordHere} onClose={() => setRecordHere(null)}
          onChanged={() => { plans.reload(); setPackChanged((n) => n + 1); }}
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
      {shown && toSendBack && (() => {
        const step = shown.stages.flatMap((st) => st.steps).find((x) => x.id === toSendBack);
        return step ? (
          <StepSendBackDialog
            step={step} onClose={() => setToSendBack(null)}
            onSent={() => { setToSendBack(null); plans.reload(); toast.success(`Step ${step.number} sent back`, 'Column A is unsigned until the workshop signs it again.'); }}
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
                <span className="text-surface-500">{r.approvedAt ? `Approved ${formatDateTime(r.approvedAt)}${r.approvedBy ? ` by ${r.approvedBy.name}${r.approvedStandingIn ? ' (standing in)' : ''}` : ''}` : `Started ${formatDateTime(r.createdAt)}`}</span>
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
      {dialog?.kind === 'invite' && shown && (
        <InviteClientDialog plan={shown} sender={user?.name ?? 'Afrinov'} onClose={() => setDialog(null)} onSent={() => setInvitesChanged((n) => n + 1)} />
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

/** Sends a step back to the Afrinov Workshop (ADR-075): column A's clearance is taken back with what to put right. */
function StepSendBackDialog({ step, onClose, onSent }: { step: QualityStep; onClose: () => void; onSent: () => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send() {
    if (!note.trim()) { setError('Say what the workshop is to put right.'); return; }
    setError(null);
    setBusy(true);
    try {
      await api.post(`/quality-plan-steps/${step.id}/send-back`, { note: note.trim() });
      onSent();
    } catch (err) {
      setError(errorToast(err).description ?? errorToast(err).title);
      setBusy(false);
    }
  }
  return (
    <Modal
      open onClose={onClose} title={`Send step ${step.number} back to the workshop?`}
      description={`${step.signOffs?.A ? `${step.signOffs.A.by.name}'s` : 'The'} column A clearance is taken back. The note is shown on the step until column A is signed again.`}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void send()}>Send back</Button>
        </>
      )}
    >
      <Field label="What to put right" htmlFor="qcp-step-send-back" required>
        <Textarea id="qcp-step-send-back" rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. The drawing filed is Rev 0: file the Rev 1 the client approved" />
      </Field>
      {error && <p className="text-sm text-danger-700 mt-2" role="alert">{error}</p>}
    </Modal>
  );
}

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
interface Signing {
  parties: QualityParty[]; userId: string; busy: boolean; projectNumber: string;
  onSign: (stepId: string, party: QualityParty) => void; onTakeBack: (stepId: string, party: QualityParty) => void;
  /** ADR-075, ADR-085: the Quality Engineer or the Workshop Manager sends a step back to the workshop. */
  canSendBack: boolean;
  onSendBack: (stepId: string) => void;
  /** ADR-076: several steps signed in one column at once; true once signed. */
  onSignMany: (party: QualityParty, stepIds: string[], remark: string | null) => Promise<boolean>;
  /** ADR-086: a client's person who came by invite signs only these steps in column C; null for every one. */
  invitedSteps?: string[] | null;
}

/** This person clears this column of the step: their column, not after signing another of the step (ADR-094), and in column C one of their invited steps (ADR-086). */
function signsStep(signing: Signing | undefined, step: QualityStep, col: QualityParty): boolean {
  if (!signing?.parties.includes(col)) return false;
  if (signedAnotherColumn(step, signing.userId, col)) return false;
  return col !== 'C' || !signing.invitedSteps || signing.invitedSteps.includes(step.id);
}

const COLUMN_OF: Record<QualityParty, 'workshopCheck' | 'qualityCheck' | 'clientCheck'> = { A: 'workshopCheck', B: 'qualityCheck', C: 'clientCheck' };

/** The steps a party may sign now: asked of them, not signed, nothing holding it (ADR-076). */
function readyFor(plan: QualityPlan, party: QualityParty, userId?: string): QualityStep[] {
  return plan.stages.flatMap((st) => st.steps).filter((s) => s[COLUMN_OF[party]] !== null && !s.signOffs?.[party] && !s.waiting?.[party]
    // ADR-094: not a second column of a step this person signed.
    && !signedAnotherColumn(s, userId, party)
    // ADR-086: an invited client's person, only the steps of their invites.
    && (party !== 'C' || !plan.invitedSteps || plan.invitedSteps.includes(s.id)));
}

/** Ready to sign (ADR-076): the steps this person may sign now, ticked and signed together, any kind of check. */
function ReadyToSign({ plan, signing, onClose }: { plan: QualityPlan; signing: Signing; onClose: () => void }) {
  const parties = signing.parties.filter((p) => readyFor(plan, p, signing.userId).length > 0);
  const [chosenParty, setParty] = useState<QualityParty | undefined>(parties[0]);
  // Worked out on each render: once a column's last step is signed it leaves `parties`, and the next one shows.
  const party = chosenParty && parties.includes(chosenParty) ? chosenParty : parties[0];
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [remark, setRemark] = useState('');
  const steps = party ? readyFor(plan, party, signing.userId) : [];
  const toggle = (id: string) => setPicked((was) => { const next = new Set(was); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const all = steps.length > 0 && steps.every((s) => picked.has(s.id));
  const chosen = steps.filter((s) => picked.has(s.id));
  const label = PARTIES.find((p) => p.column === party)?.label ?? '';
  return (
    <Drawer
      open onClose={onClose} width="lg" title="Ready to sign"
      description={party ? `Steps you can sign now in column ${party} (${label}): their records are on file and nothing holds them. Tick the ones you have checked.` : 'Nothing is waiting for your signature.'}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={signing.busy}>Close</Button>
          <Button
            variant="primary" loading={signing.busy} disabled={chosen.length === 0}
            onClick={() => void signing.onSignMany(party!, chosen.map((s) => s.id), remark.trim() || null).then((ok) => { if (ok) setPicked(new Set()); })}
          >Sign selected ({chosen.length})</Button>
        </>
      )}
    >
      {parties.length > 1 && (
        <div className="flex gap-2 mb-3" role="group" aria-label="Column">
          {parties.map((p) => <Button key={p} size="sm" variant={p === party ? 'primary' : 'secondary'} onClick={() => { setParty(p); setPicked(new Set()); }}>Column {p}</Button>)}
        </div>
      )}
      {steps.length > 0 && (
        <>
          <label className="flex items-center gap-2 text-sm font-medium border-b border-surface-100 pb-2 mb-1">
            <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(steps.map((s) => s.id)))} />
            Select all ({steps.length})
          </label>
          <ul className="divide-y divide-surface-100 text-sm" aria-label="Steps ready to sign">
            {steps.map((s) => {
              const check = s[COLUMN_OF[party!]];
              return (
                <li key={s.id} className="py-2">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Sign ${s.number} ${s.description}`} />
                    <span className="flex-1">
                      <span className="text-num text-surface-600 mr-2">{s.number}</span>{s.description}
                      {check && <span className="ml-2 font-mono font-semibold text-surface-600" title={CHECK_LABEL[check]}>{check}</span>}
                      {s.records?.some((r) => r.evidence) && <span className="block text-xs text-success-700">Record on file: {s.records.filter((r) => r.evidence).map((r) => r.number).join(', ')}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <Field label="Remark (optional), given with each step signed" htmlFor="qcp-sign-many-remark">
            <Textarea id="qcp-sign-many-remark" rows={2} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </Field>
        </>
      )}
    </Drawer>
  );
}

/** One step of the plan in force, side by side with the table (ADR-076): its records, columns and what waits. */
function StepPanel({ step, signing, onOpenRecord, onClose }: { step: QualityStep; signing?: Signing; onOpenRecord?: (id: string) => void; onClose: () => void }) {
  return (
    <Drawer open onClose={onClose} width="md" title={`Step ${step.number}`} description={step.description}>
      {step.sentBack && (
        <Alert tone="warning" className="mb-3" title={`Sent back by ${step.sentBack.by.name}, ${formatDateTime(step.sentBack.at)}`}>{step.sentBack.note}</Alert>
      )}
      <section className="mb-4 text-sm" aria-label="Verification document">
        <h3 className="text-surface-500 mb-1">Verification document</h3>
        {step.verificationDocument || (step.records ?? []).length > 0
          ? <StepRecords step={step} signing={signing} onOpenRecord={onOpenRecord} />
          : <p className="text-surface-500">None named.</p>}
        {!step.verificationDocument && (step.records ?? []).length === 0 && signing && (signing.parties.includes('A') || signing.parties.includes('B')) && (
          <Link className="text-xs text-surface-500 underline hover:text-danger-700" to={newRecordPath(signing.projectNumber, { kind: 'NCR', stepId: step.id })}>Raise NCR</Link>
        )}
      </section>
      <section className="text-sm" aria-label="Sign-offs">
        <h3 className="text-surface-500 mb-1">Sign-offs</h3>
        <ul className="divide-y divide-surface-100">
          {PARTIES.filter((p) => step[p.key] !== null).map((p) => {
            const col = p.column as QualityParty;
            const off = step.signOffs?.[col];
            const mine = signsStep(signing, step, col);
            const waiting = step.waiting?.[col];
            const check = step[p.key]!;
            return (
              <li key={p.key} className="py-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold w-5">{col}</span>
                  <span className="flex-1">{p.label} <span className="text-surface-500">· {check} {CHECK_LABEL[check]}</span></span>
                  {off ? (
                    <span className="text-brand-700 font-semibold italic" title={formatDateTime(off.at)}>{off.initials}</span>
                  ) : mine && signing ? (
                    <Button size="sm" variant="secondary" disabled={signing.busy || !!waiting} onClick={() => signing.onSign(step.id, col)} aria-label={`Sign-off ${step.number} column ${col} from the panel`}>Sign-off</Button>
                  ) : <span className="text-surface-400">Not signed yet</span>}
                </div>
                {off && <p className="text-xs text-surface-600 ml-7">{off.by.name}, {formatDateTime(off.at)}{off.remark ? `: ${off.remark}` : ''}</p>}
                {!off && waiting && <p className="text-xs text-warning-700 ml-7">{waiting}</p>}
              </li>
            );
          })}
        </ul>
        {/* ADR-075, ADR-085: the Quality Engineer or the Workshop Manager sends it back while A is signed and B and C are not, whether or not B asks anything. */}
        {signing?.canSendBack && step.signOffs?.A && !step.signOffs?.B && !step.signOffs?.C && (
          <button type="button" className="text-xs text-surface-600 underline hover:text-danger-700 mt-1" disabled={signing.busy} onClick={() => signing.onSendBack(step.id)}>Send back to the workshop</button>
        )}
      </section>
      {step.remarks && <p className="text-sm mt-4"><span className="text-surface-500">Remarks: </span>{step.remarks}</p>}
    </Drawer>
  );
}

/**
 * How the plan is signed (ADR-085): in the system, column by column, or by hand. Signed by hand, it is printed with its
 * clearances blank, signed on the floor and its scan uploaded, which clears it at once; the plan here stays the
 * roadmap for filing records, and may still be signed in the system (a client's remarks, column C). The checks before
 * uploading warn; they don't stop the upload.
 */
function HandSigningPanel({ plan, canChoose, onChanged }: { plan: QualityPlan; canChoose: boolean; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [previewing, setPreviewing] = useState<PlanSignedCopy | null>(null);
  const hand = plan.signing === 'HAND';
  const copies = plan.signedCopies ?? [];
  const latest = copies[copies.length - 1];
  const checks = handSigningChecks(plan);
  const warnings = [
    checks.noRecord.length > 0 && `No record filed yet on step${checks.noRecord.length === 1 ? '' : 's'} ${checks.noRecord.join(', ')}.`,
    checks.openNcr.length > 0 && `An NCR is still open on step${checks.openNcr.length === 1 ? '' : 's'} ${checks.openNcr.join(', ')}.`,
  ].filter((w): w is string => !!w);
  if (!hand && !canChoose) return null;

  async function run(work: () => Promise<unknown>, done: string, detail?: string) {
    setBusy(true);
    try {
      await work();
      toast.success(done, detail);
      onChanged();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }
  const choose = (signing: QualityPlanSigning) => void run(
    () => api.put(`/quality-plans/${plan.id}/signing`, { signing }),
    signing === 'HAND' ? `${revisionLabel(plan)} is signed by hand` : `${revisionLabel(plan)} is signed in the system`,
  );
  const upload = (file: File | undefined) => {
    if (!file) return;
    void run(() => uploadPlanSignedCopy(plan.id, file), `Signed plan uploaded`, 'It clears the plan, and goes in the data pack after the plan.');
  };

  return (
    <section className="surface-card p-4 mb-4 text-sm" aria-label="How the plan is signed">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-surface-500">Signed</span>
        {canChoose && !(hand && copies.length > 0) ? (
          <div className="inline-flex gap-1" role="group" aria-label="Signing method">
            <Button size="sm" variant={hand ? 'secondary' : 'primary'} aria-pressed={!hand} disabled={busy} onClick={() => !hand || choose('SYSTEM')}>In the system</Button>
            <Button size="sm" variant={hand ? 'primary' : 'secondary'} aria-pressed={hand} disabled={busy} onClick={() => hand || choose('HAND')}>By hand</Button>
          </div>
        ) : (
          <span className="font-medium">{hand ? 'By hand' : 'In the system'}</span>
        )}
        {hand && plan.status === 'APPROVED' && canChoose && (
          <label className="inline-flex items-center">
            <span className={`btn-secondary btn-sm ${busy ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>{copies.length > 0 ? 'Upload a new scan' : 'Upload signed plan'}</span>
            <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload signed plan" disabled={busy} onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        )}
      </div>
      {hand && (
        <p className="text-surface-600 mt-2">
          {plan.status === 'APPROVED'
            ? 'Print it to sign by hand, sign each step on the floor, then upload the scan: it clears the plan. The plan here stays the roadmap for filing records, and can still be signed here, by the client too.'
            : 'Once approved, it is printed to sign by hand and its scan uploaded.'}
        </p>
      )}
      {hand && plan.status === 'APPROVED' && copies.length === 0 && warnings.length > 0 && (
        <Alert tone="warning" title="Before you upload the signed plan" className="mt-3">
          <ul className="list-disc ml-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </Alert>
      )}
      {latest && (
        <div className="mt-3" role="region" aria-label="Hand-signed scans">
          <p className="text-success-700">Signed by hand: uploaded {formatDateTime(latest.uploadedAt)} by {latest.uploadedBy.name}. The latest scan goes in the data pack after the plan.</p>
          <ul className="mt-1 space-y-1">
            {[...copies].reverse().map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2">
                <button type="button" className="underline hover:text-brand-700" onClick={() => setPreviewing(c)}>{c.fileName}</button>
                <span className="text-xs text-surface-500">{formatDateTime(c.uploadedAt)}, {c.uploadedBy.name}{c.id === latest.id ? ' · in the pack' : ''}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {previewing && <FilePreview key={previewing.id} file={previewing} load={() => fetchFrom(`/quality-plan-signed-copies/${encodeURIComponent(previewing.id)}`)} onClose={() => setPreviewing(null)} />}
    </section>
  );
}

/** Copies text, answering whether it was copied (the browser may refuse). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A new invite's link, shown once (ADR-086): to copy into the sender's own email, with the message ready to paste. */
function InviteLinkView({ link, message, email, expiresAt }: { link: string; message: string; email: string; expiresAt: string }) {
  const toast = useToast();
  const copy = async (text: string, what: string) => {
    if (await copyText(text)) toast.success(`${what} copied`, `Paste it into an email to ${email}.`);
    else toast.error("Couldn't copy", 'Select the text and copy it yourself.');
  };
  return (
    <div className="space-y-3" role="region" aria-label="Invite link">
      <Alert tone="success" title={`Invite ready for ${email}`}>
        Afrinov OMS doesn&apos;t send email yet: copy the message below into an email from your own mailbox. The link works once and expires {formatDateTime(expiresAt)}; anyone holding it can accept, so send it to this address only.
      </Alert>
      <Field label="Link" htmlFor="invite-link">
        <div className="flex gap-2">
          <Input id="invite-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          <Button variant="secondary" onClick={() => void copy(link, 'Link')}>Copy link</Button>
        </div>
      </Field>
      <Field label="Message" htmlFor="invite-message">
        <Textarea id="invite-message" rows={10} readOnly value={message} onFocus={(e) => e.currentTarget.select()} />
      </Field>
      <Button variant="primary" onClick={() => void copy(message, 'Message')}>Copy message</Button>
    </div>
  );
}

/**
 * Invites a client's person to sign chosen steps of the plan in force (ADR-086): the steps with a check in column C,
 * ticked, and the address. The link comes back once, to copy into the sender's own email.
 */
function InviteClientDialog({ plan, sender, onClose, onSent }: { plan: QualityPlan; sender: string; onClose: () => void; onSent: () => void }) {
  const invites = useApi<ClientInvite[]>(`/quality-plans/${plan.id}/client-invites`);
  const cSteps = plan.stages.flatMap((st) => st.steps).filter((s) => s.clientCheck);
  const [email, setEmail] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<{ link: string; message: string; email: string; expiresAt: string } | null>(null);
  // Who each step is already with: an accepted or waiting invite.
  const withWhom = (id: string) => (invites.data ?? []).filter((i) => (i.state === 'ACCEPTED' || i.state === 'WAITING') && i.steps.some((s) => s.id === id)).map((i) => `${i.email}${i.state === 'WAITING' ? ' (waiting)' : ''}`);
  const unsigned = cSteps.filter((s) => !s.signOffs?.C).map((s) => s.id);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function send() {
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError("Enter the client's email address."); return; }
    if (picked.size === 0) { setError('Tick the steps the client is to sign.'); return; }
    setBusy(true);
    try {
      const res = await api.post<{ invite: ClientInvite; token: string }>(`/quality-plans/${plan.id}/client-invites`, { email: email.trim(), stepIds: [...picked] });
      const link = inviteLink(window.location.origin, res.token);
      setMade({
        link, email: res.invite.email, expiresAt: res.invite.expiresAt,
        message: inviteMessage({ sender, planNumber: plan.number, revision: plan.revision, projectNumber: plan.projectNumber, projectName: plan.projectName, steps: res.invite.steps, link, expiresAt: res.invite.expiresAt }),
      });
      onSent();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onClose} size="lg" title={made ? 'Send the invite' : 'Invite client to sign'}
      description={made ? undefined : `${plan.number} Rev ${plan.revision}: tick the steps the client's person is to sign in column C. Only steps with a check in column C can be chosen.`}
      footer={made ? <Button variant="ghost" onClick={onClose}>Done</Button> : (
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => void send()}>Create invite</Button>
        </>
      )}
    >
      {made ? <InviteLinkView {...made} /> : (
        <div className="space-y-3">
          <Field label="Client's email address" htmlFor="invite-to" required help="Their own work address: an Afrinov account's address is refused">
            <Input id="invite-to" type="email" autoComplete="off" maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. inspector@northam.co.za" />
          </Field>
          {cSteps.length === 0 ? (
            <Alert tone="warning" title="No step asks anything of the client">Add a check in column C to the steps the client is to sign, in a revision, then invite them.</Alert>
          ) : (
            <fieldset>
              <legend className="text-sm text-surface-600 mb-1 flex items-center gap-3 w-full">
                <span className="flex-1">Steps to sign ({picked.size} of {cSteps.length})</span>
                <button type="button" className="text-xs underline" onClick={() => setPicked(new Set(unsigned))}>Select the unsigned</button>
                <button type="button" className="text-xs underline" onClick={() => setPicked(new Set())}>Clear</button>
              </legend>
              <ul className="divide-y divide-surface-100 border border-surface-200 rounded max-h-80 overflow-y-auto text-sm">
                {cSteps.map((s) => {
                  const others = withWhom(s.id);
                  return (
                    <li key={s.id}>
                      <label className="flex gap-3 p-2 cursor-pointer hover:bg-surface-50">
                        <input type="checkbox" checked={picked.has(s.id)} onChange={() => toggle(s.id)} aria-label={`Step ${s.number} ${s.description}`} />
                        <span className="text-num text-surface-600 w-10">{s.number}</span>
                        <span className="flex-1">
                          {s.description}
                          {s.signOffs?.C && <span className="block text-xs text-success-700">Signed by {s.signOffs.C.by.name}</span>}
                          {others.length > 0 && <span className="block text-xs text-surface-500">Invited: {others.join(', ')}</span>}
                        </span>
                        <span className="font-mono font-semibold text-surface-600" title={CHECK_LABEL[s.clientCheck!]}>{s.clientCheck}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </fieldset>
          )}
          {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

/** The plan's invites to the client's people (ADR-086): who, which steps, where each stands; sent again or revoked. */
function ClientInvitesPanel({ plan, canManage }: { plan: QualityPlan; canManage: boolean }) {
  const toast = useToast();
  const { user } = useAuth();
  const invites = useApi<ClientInvite[]>(`/quality-plans/${plan.id}/client-invites`);
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<ClientInvite | null>(null);
  const [resent, setResent] = useState<{ link: string; message: string; email: string; expiresAt: string } | null>(null);
  const rows = invites.data ?? [];
  if (rows.length === 0) return null;

  async function resend(i: ClientInvite) {
    setBusy(true);
    try {
      const res = await api.post<{ invite: ClientInvite; token: string }>(`/client-invites/${i.id}/resend`, {});
      const link = inviteLink(window.location.origin, res.token);
      setResent({ link, email: res.invite.email, expiresAt: res.invite.expiresAt, message: inviteMessage({ sender: user?.name ?? 'Afrinov', planNumber: plan.number, revision: plan.revision, projectNumber: plan.projectNumber, projectName: plan.projectName, steps: res.invite.steps, link, expiresAt: res.invite.expiresAt }) });
      invites.reload();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }
  async function revoke(i: ClientInvite) {
    setBusy(true);
    try {
      await api.post(`/client-invites/${i.id}/revoke`, {});
      toast.success(`Invite to ${i.email} revoked`, i.state === 'ACCEPTED' ? 'Its steps are no longer theirs to sign; what they signed stays.' : 'The link no longer works.');
      setRevoking(null);
      invites.reload();
    } catch (err) {
      const t = errorToast(err);
      toast.error(t.title, t.description);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface-card p-4 mb-4 text-sm" aria-label="Client invites">
      <h2 className="font-medium mb-2">Client invites</h2>
      <ul className="divide-y divide-surface-100">
        {rows.map((i) => (
          <li key={i.id} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">{i.acceptedBy ? `${i.acceptedBy.name} · ` : ''}{i.email}</span>
            <Badge tone={INVITE_STATE_TONE[i.state]} dot>{INVITE_STATE_LABEL[i.state]}</Badge>
            <span className="text-surface-600">Steps {i.steps.map((s) => s.number).join(', ')}</span>
            <span className="text-xs text-surface-500 w-full sm:w-auto">
              Sent by {i.invitedBy.name}, {formatDateTime(i.sentAt)}
              {i.state === 'WAITING' ? `; expires ${formatDateTime(i.expiresAt)}` : ''}
              {i.acceptedAt ? `; accepted ${formatDateTime(i.acceptedAt)}` : ''}
              {i.revokedAt ? `; revoked ${formatDateTime(i.revokedAt)}${i.revokedBy ? ` by ${i.revokedBy.name}` : ''}` : ''}
            </span>
            {canManage && (
              <span className="ml-auto flex gap-2">
                {(i.state === 'WAITING' || i.state === 'EXPIRED') && <Button size="sm" variant="secondary" disabled={busy} onClick={() => void resend(i)} aria-label={`Send the invite to ${i.email} again`}>Send again</Button>}
                {i.state !== 'REVOKED' && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRevoking(i)} aria-label={`Revoke the invite to ${i.email}`}>Revoke</Button>}
              </span>
            )}
          </li>
        ))}
      </ul>
      {revoking && (
        <ConfirmDialog
          open onClose={() => setRevoking(null)} onConfirm={() => void revoke(revoking)} loading={busy} destructive
          title={`Revoke the invite to ${revoking.email}?`}
          description={revoking.state === 'ACCEPTED'
            ? `They will no longer sign steps ${revoking.steps.map((s) => s.number).join(', ')}. What they signed stays, and so does their account.`
            : 'The link stops working.'}
          confirmLabel="Revoke"
        />
      )}
      {resent && (
        <Modal open onClose={() => setResent(null)} size="lg" title="Send the invite again" footer={<Button variant="ghost" onClick={() => setResent(null)}>Done</Button>}>
          <InviteLinkView {...resent} />
        </Modal>
      )}
    </section>
  );
}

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

/** The plan as the QCP prints it: header, legend and the steps by stage. The plan in force is signed in the system, column by column (ADR-061). */
function PlanView({ plan, signing, onOpenRecord }: { plan: QualityPlan; signing?: Signing; onOpenRecord?: (id: string) => void }) {
  const [readyOpen, setReadyOpen] = useState(false);
  const [panelStep, setPanelStep] = useState<string | null>(null);
  const ready = signing ? signing.parties.reduce((n, p) => n + readyFor(plan, p, signing.userId).length, 0) : 0;
  const opened = panelStep ? plan.stages.flatMap((st) => st.steps).find((s) => s.id === panelStep) : undefined;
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
          <div><dt className="text-surface-500">{plan.approvedAt ? 'Approved' : 'Drafted by'}</dt><dd>{plan.approvedAt ? `${formatDateTime(plan.approvedAt)}, ${plan.approvedBy?.name ?? ''}${plan.approvedStandingIn ? ' (standing in)' : ''}` : plan.createdBy.name}</dd></div>
          {plan.status === 'APPROVED' && (
            <div className="col-span-2">
              <dt className="text-surface-500">Signed</dt>
              <dd>
                {plan.signedByHand && <Badge tone="success" dot className="mb-1">Signed by hand</Badge>}
                <ProgressFigure progress={plan.progress} />
                {plan.signedByHand && <span className="block text-xs text-surface-500">In the system, as a roadmap: the hand-signed scan clears the plan.</span>}
              </dd>
            </div>
          )}
        </dl>
        <Legend />
      </section>
      {signing && signing.parties.length > 0 && (
        <div className="flex items-center gap-3 mb-3">
          <Button size="sm" variant={ready > 0 ? 'primary' : 'secondary'} disabled={ready === 0} onClick={() => setReadyOpen(true)}>Ready to sign ({ready})</Button>
          <span className="text-xs text-surface-500">Open a step by its number to see its records and sign-offs side by side.</span>
        </div>
      )}
      {readyOpen && signing && <ReadyToSign plan={plan} signing={signing} onClose={() => setReadyOpen(false)} />}
      {opened && <StepPanel step={opened} signing={signing} onOpenRecord={onOpenRecord ? (id) => { setPanelStep(null); onOpenRecord(id); } : undefined} onClose={() => setPanelStep(null)} />}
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
            {plan.stages.map((stage) => <StageRows key={stage.stageNo} stage={stage} signed={plan.status === 'APPROVED'} signing={signing} onOpenRecord={onOpenRecord} onOpenStep={setPanelStep} />)}
          </tbody>
        </table>
      </div>
    </>
  );
}

/** A step's verification document, with the records on it (ADR-075): what shows it was done, and its NCRs. */
function StepRecords({ step, signing, onOpenRecord }: { step: QualityStep; signing?: Signing; onOpenRecord?: (id: string) => void }) {
  const records = (step.records ?? []).filter((r) => r.status !== 'WITHDRAWN');
  const evidence = records.some((r) => r.evidence);
  // Who files records may raise an NCR from the step: the Workshop Manager (A) and the Quality Engineer (B). Other records are added on the Records tab.
  const files = !!signing && (signing.parties.includes('A') || signing.parties.includes('B'));
  const chip = (r: StepRecord) => {
    const ncr = r.kind === 'NCR';
    const open = ncr && (r.status === 'OPEN' || r.status === 'CORRECTED');
    const tone = open ? 'text-danger-700 border-danger-100 bg-danger-50' : ncr ? 'text-surface-500 border-surface-200' : r.evidence ? 'text-success-700 border-success-100 bg-success-50' : 'text-surface-600 border-surface-200';
    // Evidence ticked and green: never the brand's red, which reads as an open NCR.
    const label = `${r.evidence ? '✓ ' : ''}${r.number}${open ? ' open' : ''}`;
    const title = `${r.title}${r.kind === 'DOCUMENT' && !r.files ? ': no file yet' : ''}`;
    return onOpenRecord
      ? <button key={r.id} type="button" className={`text-xs border rounded px-1.5 py-0.5 whitespace-nowrap hover:underline ${tone}`} title={title} onClick={() => onOpenRecord(r.id)}>{label}</button>
      : <span key={r.id} className={`text-xs border rounded px-1.5 py-0.5 whitespace-nowrap ${tone}`} title={title}>{label}</span>;
  };
  return (
    <>
      <span>{step.verificationDocument ?? ''}</span>
      {records.length > 0 && <span className="flex flex-wrap gap-1 mt-1">{records.map(chip)}</span>}
      {signing && step.needsEvidence && !evidence && (
        <span className="block text-xs text-warning-700 mt-1">No record yet: the step is signed once a record of it is filed on the step.</span>
      )}
      {/* Why the viewer's own column waits, besides a missing record (said above) or column A (empty beside it): an open NCR or inspection. */}
      {signing && !(step.needsEvidence && !evidence) && signing.parties.filter((p) => step.waiting?.[p] && (p === 'A' || !!step.signOffs?.A || step.workshopCheck === null)).map((p) => (
        <span key={p} className="block text-xs text-warning-700 mt-1">{step.waiting![p]}</span>
      ))}
      {files && signing && (
        <span className="flex flex-wrap gap-x-3 mt-1 text-xs">
          <Link className="text-surface-500 underline hover:text-danger-700" to={newRecordPath(signing.projectNumber, { kind: 'NCR', stepId: step.id })}>Raise NCR</Link>
        </span>
      )}
    </>
  );
}

function StageRows({ stage, signed, signing, onOpenRecord, onOpenStep }: { stage: QualityPlan['stages'][number]; signed: boolean; signing?: Signing; onOpenRecord?: (id: string) => void; onOpenStep?: (id: string) => void }) {
  return (
    <>
      <tr className="bg-surface-100/60 border-t border-surface-200">
        <td className="p-2 font-semibold">{stage.stageNo}</td>
        <td className="p-2 font-semibold" colSpan={signed ? 10 : 7}>{stage.name}</td>
      </tr>
      {stage.steps.map((s) => (
        <tr key={s.id} className="border-t border-surface-100 align-top">
          <td className="p-2 text-num text-surface-600">
            {signed && onOpenStep
              ? <button type="button" className="underline decoration-dotted underline-offset-2 hover:text-brand-700" aria-label={`Open step ${s.number}`} onClick={() => onOpenStep(s.id)}>{s.number}</button>
              : s.number}
          </td>
          <td className="p-2">
            {s.description}
            {signed && s.sentBack && (
              <span className="block text-xs text-warning-700 bg-warning-50 border-l-2 border-warning-500 px-2 py-1 mt-1" role="note">
                <span className="font-semibold">Sent back by {s.sentBack.by.name}, {formatDateTime(s.sentBack.at)}:</span> {s.sentBack.note}
              </span>
            )}
          </td>
          <td className="p-2 text-surface-700">{signed ? <StepRecords step={s} signing={signing} onOpenRecord={onOpenRecord} /> : s.verificationDocument ?? ''}</td>
          <td className="p-2 text-center">{s.dataBook ? <span aria-label="In the data pack">✓</span> : ''}</td>
          {PARTIES.map((party) => {
            const c = s[party.key];
            return <td key={party.key} className="p-2 text-center font-mono font-semibold" title={c ? `${party.label}: ${CHECK_LABEL[c]}` : undefined}>{c ?? ''}</td>;
          })}
          {signed && PARTIES.map((party) => {
            const col = party.column as QualityParty;
            const off = s.signOffs?.[col];
            const asked = s[party.key] !== null;
            const mine = signsStep(signing, s, col);
            // ADR-075: why it can't be signed yet, as the server words it.
            const waiting = s.waiting?.[col];
            // Column A is taken back only while nothing stands on it.
            const standsOnA = col === 'A' && !!(s.signOffs?.B || s.signOffs?.C);
            // The Quality Engineer or the Workshop Manager may send the step back while A is signed and B and C are not,
            // whether or not column B has a check of its own (the server asks only that; ADR-075, ADR-085).
            const sendBack = col === 'B' && !!signing?.canSendBack && !!s.signOffs?.A && !off && !s.signOffs?.C;
            return (
              <td key={`sign-${party.key}`} className="p-2 text-center">
                {off ? (
                  <span className="inline-flex items-center gap-1" title={`${off.by.name}, ${formatDateTime(off.at)}`}>
                    <span className="font-semibold italic text-brand-700">{off.initials}</span>
                    {signing && off.by.id === signing.userId && !standsOnA && (
                      <button type="button" className="text-surface-400 hover:text-danger-600" aria-label={`Take back ${s.number} column ${col}`} disabled={signing.busy} onClick={() => signing.onTakeBack(s.id, col)}>×</button>
                    )}
                  </span>
                ) : asked && mine && signing ? (
                  <span className="inline-flex flex-col items-center gap-1">
                    <Button
                      size="sm" variant="secondary" disabled={signing.busy || !!waiting} title={waiting}
                      aria-label={`Sign-off ${s.number} column ${col}`} aria-description={waiting} onClick={() => signing.onSign(s.id, col)}
                    >Sign-off</Button>
                    {sendBack && (
                      <button type="button" className="text-xs text-surface-600 underline hover:text-danger-700" disabled={signing.busy} aria-label={`Send ${s.number} back to the workshop`} onClick={() => signing.onSendBack(s.id)}>Send back</button>
                    )}
                  </span>
                ) : sendBack && signing ? (
                  <button type="button" className="text-xs text-surface-600 underline hover:text-danger-700" disabled={signing.busy} aria-label={`Send ${s.number} back to the workshop`} onClick={() => signing.onSendBack(s.id)}>Send back</button>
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
 * those who draft (ADR-055), and records waiting for a decision. The data pack index waits on nobody: the Quality
 * Engineer alone signs it off (ADR-077).
 */
export function QualityWaiting() {
  const { hasPermission } = usePermissions();
  const canWait = hasPermission('quality:waiting');
  const { user } = useAuth();
  const roles = (user?.roles ?? []).map((r) => r.toUpperCase());
  // Concessions, queries and NCRs wait on the Quality Engineer, not on the workshop.
  // Records waiting: the Quality Engineer's, and concessions waiting for the Workshop Manager, as requester or at release (ADR-062).
  // ADR-094: and the Director's, standing in: a release or an approval the Workshop Manager can't give.
  const seesRecords = roles.includes('QUALITY_ENGINEER') || roles.includes('WORKSHOP_MANAGER') || roles.includes('DIRECTOR');
  const plansWaiting = useApi<WaitingPlan[]>(canWait ? '/quality-plans/waiting' : null);
  const approves = canApproveQualityPlan(user);
  const toApprove = (plansWaiting.data ?? []).filter((p) => p.waitingFor === 'APPROVAL');
  const sentBack = (plansWaiting.data ?? []).filter((p) => p.waitingFor === 'CHANGES');
  const [openRecord, setOpenRecord] = useState<string | null>(null);
  // Bumped when a record is decided, so the list of records waiting is read again and the decided one leaves it.
  const [decided, setDecided] = useState(0);
  const navigate = useNavigate();
  if (!canWait) return <NoAccess title="Approvals" action="approve quality plans or decide quality records" section={{ label: 'Quality Control', to: '/quality' }} />;
  const nothing = !plansWaiting.loading && !plansWaiting.error && !approves && !seesRecords && sentBack.length === 0;
  return (
    <div>
      <PageHeader
        title="Approvals"
        description="Plans to approve or change, and the records waiting for your decision."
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
