import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Button } from '../components/Button';
import { Input, Select, Field, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Drawer } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { ClearFirstDialog } from '../components/ClearFirstDialog';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { Alert } from '../components/Alert';
import { usePermissions, useCanManageUsers } from '../hooks/usePermissions';
import { api, type ApiError } from '../api/client';
import { formatDate } from '../lib/format';
import { today } from '../lib/dates';
import { LeftoversNotice, ReceivedNotIssuedNotice } from '../components/LeftoversNotice';
import type { CurrentStockRow } from '../api/types';
import { ClosedProjectToolsNotice, ClosingProjectTools } from '../components/ProjectToolsNotice';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { PROJECT_STATUS_OPTIONS, PROJECT_STATUS_TONE, canCloseProject, isClosedProjectStatus, projectStatusLabel, type ProjectStatus } from '../lib/projectStatus';
import { useAuth } from '../auth';
import { PROCUREMENT_ENABLED } from '../config/features';

interface UserOpt { id: string; name: string; active?: boolean; roles?: Array<{ role: { name: string } }> }

/** Who may be a project's manager: an active person, never a client's (F23-6). The server checks it too. */
const mayManage = (u: UserOpt) => u.active !== false && !(u.roles ?? []).some((r) => r.role.name === 'CLIENT');

/** The longest each field may be, as the server takes it. */
const MAX = { projectNumber: 64, code: 64, name: 200, description: 2000, client: 200, notes: 2000, reason: 500 } as const;

/** The form's fields a server answer may name. */
const FORM_FIELDS = ['projectNumber', 'code', 'name', 'description', 'status', 'managerId', 'client', 'startDate', 'endDate', 'notes', 'reason'] as const;

interface Project {
  projectNumber: string;
  name?: string | null;
  code?: string | null;
  description?: string | null;
  status: 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'CANCELLED';
  managerId?: string | null;
  manager?: { id: string; name: string } | null;
  client?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  notes?: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

const STATUS_OPTIONS = PROJECT_STATUS_OPTIONS;

const FILTER_OPTIONS = [
  { value: '', label: 'All statuses' },
  ...STATUS_OPTIONS,
];

const STATUS_TONE = PROJECT_STATUS_TONE;

interface ProjectFormProps {
  initial?: Partial<Project>;
  /** manage:projects. Without it, a project's own manager changes only its status (F23-3). */
  canEdit: boolean;
  onCancel: () => void;
  onSaved: (msg: string) => void;
}

function ProjectForm({ initial, canEdit, onCancel, onSaved }: ProjectFormProps) {
  const editing = !!initial?.projectNumber;
  const [projectNumber, setNumber] = useState(initial?.projectNumber ?? '');
  const [name, setName] = useState(initial?.name ?? '');
  const [code, setCode] = useState(initial?.code ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [status, setStatus] = useState<Project['status']>(initial?.status ?? 'PLANNING');
  const [managerId, setManagerId] = useState(initial?.managerId ?? '');
  const [client, setClient] = useState(initial?.client ?? '');
  const [startDate, setStartDate] = useState(initial?.startDate?.slice(0, 10) ?? '');
  const [endDate, setEndDate] = useState(initial?.endDate?.slice(0, 10) ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [reason, setReason] = useState('');

  // Only an Admin may read the user list (manage:users), so only an Admin is
  // offered the managers to choose from. Anyone else who sets up projects sees
  // the manager as it stands, rather than a list that fails to load.
  const canChooseManager = useCanManageUsers();
  const users = useApi<UserOpt[]>(canChooseManager ? '/users' : null);
  // Active people only, and the manager it has now, so the form shows what is saved (F23-6).
  const managerOptions = (users.data ?? []).filter((u) => mayManage(u) || u.id === initial?.managerId);
  // Completing, cancelling, reopening and handing it to another manager take
  // an Admin or its manager (system audit E3); a new project is anyone's to set up.
  const { user } = useAuth();
  const mayClose = !editing || canCloseProject(user, initial?.managerId);
  // Its own manager, or someone holding close:project, without manage:projects
  // changes only its status (F23-3).
  const detailsLocked = editing && !canEdit;
  // A completed or cancelled project set open again is reopened, with a reason (F23-5).
  const wasClosed = editing && isClosedProjectStatus(initial?.status);
  const reopening = wasClosed && !isClosedProjectStatus(status);
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation(null);
    setFieldErrors({});
    const errs: Record<string, string> = {};
    if (!projectNumber.trim()) errs.projectNumber = 'Project number is required.';
    if (!name.trim()) errs.name = 'Project name is required.';
    if (startDate && endDate && new Date(endDate).getTime() < new Date(startDate).getTime()) {
      errs.endDate = 'End date cannot be earlier than start date.';
    }
    if (reopening && !reason.trim()) errs.reason = 'Say why the project is being reopened.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setValidation('Please correct the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      // On an edit an emptied field is sent as null, so it clears (F23-1); a new project leaves it out.
      const text = (v: string | null | undefined) => (v ?? '').trim() || (editing ? null : undefined);
      const day = (v: string) => (v ? new Date(v).toISOString() : editing ? null : undefined);
      const payload: Record<string, unknown> = detailsLocked
        ? { status }
        : {
            projectNumber: projectNumber.trim(),
            name: name.trim(),
            code: text(code),
            description: text(description),
            status,
            client: text(client),
            startDate: day(startDate),
            endDate: day(endDate),
            notes: text(notes),
            // Only an Admin chooses the manager; anyone else leaves it as it is.
            ...(canChooseManager ? { managerId: managerId || (editing ? null : undefined) } : {}),
          };
      if (reopening) payload.reason = reason.trim();
      if (editing) {
        delete payload.projectNumber;
        await api.patch(`/projects/${encodeURIComponent(initial!.projectNumber!)}`, payload);
        onSaved(`Project ${initial!.projectNumber} updated.`);
      } else {
        await api.post('/projects', payload);
        onSaved(`Project ${projectNumber.trim()} added.`);
      }
    }
    catch (err) {
      // Each refusal is shown once, in the form, on the field it names (F23-2, F23-12).
      const e = err as ApiError;
      const details = (e.details ?? {}) as { field?: string; fieldErrors?: Record<string, unknown> };
      const named = FORM_FIELDS.find((f) => f === details.field);
      if (e.code === 'CONFLICT') {
        setFieldErrors({ [named ?? 'code']: e.message });
      } else if (e.code === 'VALIDATION_ERROR') {
        const fromSchema = Object.keys(details.fieldErrors ?? {}).filter((k) => (FORM_FIELDS as readonly string[]).includes(k));
        if (named) {
          setFieldErrors({ [named]: e.message });
        } else if (fromSchema.length > 0) {
          setFieldErrors(Object.fromEntries(fromSchema.map((k) => [k, 'Check this field.'])));
          setValidation('Please correct the highlighted fields.');
        } else {
          setValidation(e.message);
        }
      } else if (e.code === 'INVALID_STATE') {
        // Closing it while something still depends on it (system audit E1): the server lists what.
        setValidation(e.message);
      } else if (e.code === 'FORBIDDEN') {
        setValidation(canEdit && !mayClose ? "Only an Admin or the project's manager completes, cancels, reopens or hands on a project." : e.message);
      } else {
        setValidation(e.message || 'We couldn\u2019t save the project. Please try again.');
      }
    }
    finally { setBusy(false); }
  }

  const statusHelp = !mayClose
    ? (wasClosed ? 'Only an Admin or the project’s manager reopens it.' : 'Only an Admin or the project’s manager completes or cancels it.')
    : undefined;

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-surface-500">
        A project groups operational work and ties consumption back to a client job.
      </p>
      {detailsLocked && (
        <Alert tone="info" title={user?.id && initial?.managerId === user.id ? "You manage this project" : "You may close this project"}>
          You complete, cancel or reopen it here. Its details, and who manages it, are kept by those who manage projects and an Admin.
        </Alert>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Project number" htmlFor="pj-num" required error={fieldErrors.projectNumber} help="Canonical identifier used by inventory transactions (e.g. AFRI-1325).">
          <Input id="pj-num" value={projectNumber} onChange={(e) => setNumber(e.target.value)} placeholder="e.g. AFRI-1325" invalid={!!fieldErrors.projectNumber} required disabled={editing} maxLength={MAX.projectNumber} />
        </Field>
        <Field label="Project code" htmlFor="pj-code" error={fieldErrors.code} help="Optional short code. Must be unique, in any capitals.">
          <Input id="pj-code" value={code ?? ''} onChange={(e) => setCode(e.target.value)} placeholder="e.g. PRJ-001" invalid={!!fieldErrors.code} disabled={detailsLocked} maxLength={MAX.code} />
        </Field>
      </div>

      <Field label="Project name" htmlFor="pj-name" required error={fieldErrors.name}>
        <Input id="pj-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hydroscand line build Q4" invalid={!!fieldErrors.name} required disabled={detailsLocked} maxLength={MAX.name} />
      </Field>

      <Field label="Description" htmlFor="pj-desc" error={fieldErrors.description}>
        <Textarea id="pj-desc" rows={2} value={description ?? ''} onChange={(e) => setDescription(e.target.value)} placeholder="Optional description" disabled={detailsLocked} maxLength={MAX.description} />
      </Field>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Status" htmlFor="pj-status" help={statusHelp} error={fieldErrors.status}>
          <Select id="pj-status" value={status} onChange={(e) => setStatus(e.target.value as Project['status'])}>
            {STATUS_OPTIONS.map((o) => {
              // Without the close right, a closed status can't be chosen, and a closed project can't be reopened.
              const off = !mayClose && o.value !== initial?.status && (isClosedProjectStatus(o.value) || wasClosed);
              return <option key={o.value} value={o.value} disabled={off}>{o.label}</option>;
            })}
          </Select>
        </Field>
        {canChooseManager ? (
          <Field label="Project manager" htmlFor="pj-mgr" help={mayClose ? 'Optional. An active person responsible for the project.' : 'Only an Admin or the project’s manager hands it to another manager.'} error={fieldErrors.managerId ?? (users.error ? "Couldn't load users. Close and reopen to try again." : null)}>
            <Select id="pj-mgr" value={managerId ?? ''} onChange={(e) => setManagerId(e.target.value)} disabled={!mayClose} invalid={!!fieldErrors.managerId}>
              <option value="">Unassigned</option>
              {managerOptions.map((u) => <option key={u.id} value={u.id}>{u.name}{mayManage(u) ? '' : ' (inactive)'}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label="Project manager" htmlFor="pj-mgr" help="An Admin assigns the project manager.">
            <Select id="pj-mgr" value={managerId ?? ''} disabled>
              <option value={managerId ?? ''}>{initial?.manager?.name ?? 'Unassigned'}</option>
            </Select>
          </Field>
        )}
      </div>

      {reopening && (
        <Field label="Why reopen it?" htmlFor="pj-reason" required error={fieldErrors.reason} help="Kept with the change in the project's history.">
          <Input id="pj-reason" value={reason} onChange={(e) => setReason(e.target.value)} invalid={!!fieldErrors.reason} maxLength={MAX.reason} required />
        </Field>
      )}

      <ClosingProjectTools projectNumber={initial?.projectNumber} status={status} />

      <Field label="Client" htmlFor="pj-client" error={fieldErrors.client}>
        <Input id="pj-client" value={client ?? ''} onChange={(e) => setClient(e.target.value)} placeholder="Optional client name" disabled={detailsLocked} maxLength={MAX.client} />
      </Field>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Start date" htmlFor="pj-start" error={fieldErrors.startDate}>
          <Input id="pj-start" type="date" value={startDate ?? ''} onChange={(e) => setStartDate(e.target.value)} disabled={detailsLocked} />
        </Field>
        <Field label="End date" htmlFor="pj-end" error={fieldErrors.endDate}>
          <Input id="pj-end" type="date" value={endDate ?? ''} onChange={(e) => setEndDate(e.target.value)} invalid={!!fieldErrors.endDate} disabled={detailsLocked} />
        </Field>
      </div>

      <Field label="Notes" htmlFor="pj-notes" error={fieldErrors.notes}>
        <Textarea id="pj-notes" rows={2} value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} placeholder="Optional notes" disabled={detailsLocked} maxLength={MAX.notes} />
      </Field>

      {validation && <Alert tone="danger" title="Cannot save">{validation}</Alert>}

      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>{editing ? 'Save project' : 'Add project'}</Button>
      </div>
    </form>
  );
}

export function Projects() {
  const projects = useApi<Project[]>('/projects');
  // Project material received and not yet issued (Project Material Through the Store Roadmap, Phase 4).
  const stock = useApi<CurrentStockRow[]>('/reports/current-stock');
  // The search, status and Active only are kept in the address, so coming back from a
  // project, or a link, opens the same view (F23-11).
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const rawStatus = params.get('status') ?? '';
  const statusKnown = !rawStatus || STATUS_OPTIONS.some((o) => o.value === rawStatus);
  // A status the page doesn't know is ignored, and said so (F23-12).
  const statusFilter = statusKnown ? rawStatus : '';
  // A closed status shows closed projects, from a link as when picked (F23-11).
  const activeOnly = params.get('active') !== 'false' && !isClosedProjectStatus(statusFilter);
  const setParam = (changes: Record<string, string | null>) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    return next;
  }, { replace: true });
  const setQ = (v: string) => setParam({ q: v || null });
  // A closed status shows closed projects, so it clears Active only (F23-11).
  const setStatusFilter = (v: string) => setParam({ status: v || null, ...(isClosedProjectStatus(v) ? { active: 'false' } : {}) });
  // Ticking Active only again lets go of a closed status it can't show.
  const setActiveOnly = (v: boolean) => setParam(v ? { active: null, ...(isClosedProjectStatus(statusFilter) ? { status: null } : {}) } : { active: 'false' });
  const [drawer, setDrawer] = useState<{ mode: 'add' } | { mode: 'edit'; project: Project } | null>(null);
  const [archive, setArchive] = useState<Project | null>(null);
  const [archiving, setArchiving] = useState(false);
  const toast = useToast();
  // Adding, editing and archiving need manage:projects on the server.
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('projects:manage');
  const { user } = useAuth();
  // A project's orders are Procurement's: shown to those who see project orders,
  // while procurement is on (off, the order pages aren't there: Qodo, PR #131).
  const canSeeOrders = PROCUREMENT_ENABLED && hasPermission('orders:view');

  const filtered = useMemo(() => {
    if (!projects.data) return [];
    const needle = q.trim().toLowerCase();
    return projects.data.filter((p) => {
      if (activeOnly && !p.active) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (needle) {
        const hay = `${p.projectNumber} ${p.name ?? ''} ${p.code ?? ''} ${p.client ?? ''} ${p.manager?.name ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [projects.data, q, statusFilter, activeOnly]);

  async function performArchive() {
    if (!archive) return;
    setArchiving(true);
    try {
      await api.del(`/projects/${encodeURIComponent(archive.projectNumber)}`);
      toast.success(`Project ${archive.projectNumber} archived.`);
      setArchive(null);
      projects.reload();
    }
    catch (err) {
      toast.error('Could not archive project', (err as ApiError).message);
      projects.reload();
    }
    finally { setArchiving(false); }
  }

  return (
    <div>
      <PageHeader
        title="Projects"
        description="Manage projects and their lifecycle. Inventory consumption is tracked per project number."
        actions={canManage && (
          <Button variant="primary" size="sm" leadingIcon={<Icon.Plus size={14} />} onClick={() => setDrawer({ mode: 'add' })}>
            Add project
          </Button>
        )}
      />

      <ReceivedNotIssuedNotice rows={stock.data ?? []} className="mb-4" />
      {stock.error && !stock.data && (
        // Without the stock, an empty list would read as nothing waiting (Qodo, PR #146).
        <Alert tone="warning" title="Project material received and not yet issued couldn’t be loaded" className="mb-4">
          <button type="button" className="btn-link" onClick={() => stock.reload()}>Try again</button>
        </Alert>
      )}
      <LeftoversNotice className="mb-4" />
      <ClosedProjectToolsNotice projects={projects.data ?? []} className="mb-4" />

      {!statusKnown && (
        <Alert tone="info" title="That link's status isn't one of the five" className="mb-4">
          Showing every status instead.
        </Alert>
      )}

      <FilterBar
        onClear={q || rawStatus || !activeOnly ? () => setParams(new URLSearchParams(), { replace: true }) : undefined}
        count={projects.loading ? 'Loading…' : `${filtered.length} of ${projects.data?.length ?? 0}`}
      >
        <SearchField id="projects-search" value={q} onChange={setQ} placeholder="Number, name, client…" />
        <Field label="Status" htmlFor="projects-status" className={FILTER_WIDTH}>
          <Select id="projects-status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            {FILTER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-1.5 text-sm text-surface-700 pb-2">
          <input type="checkbox" checked={activeOnly} onChange={(e) => setActiveOnly(e.target.checked)} />
          Active only
        </label>
      </FilterBar>

      {projects.error && !projects.stale && <ErrorState error={projects.error} onRetry={projects.reload} />}
      {projects.stale && <StaleDataNotice error={projects.error} onRetry={projects.reload} />}

      {(!projects.error || projects.stale) && (
        <DataTable<Project>
          ariaLabel="Projects"
          isLoading={projects.loading}
          rowKey={(p) => p.projectNumber}
          rows={filtered}
          columns={columns({
            canSeeOrders,
            // Its own manager edits it too, for its status only (F23-3).
            // As the server allows: manage:projects, close:project, or its manager.
            mayEdit: (p) => canManage || canCloseProject(user, p.managerId),
            onEdit: (p) => setDrawer({ mode: 'edit', project: p }),
            onArchive: (p) => setArchive(p),
            mayClose: (p) => canCloseProject(user, p.managerId),
          })}
          emptyState={
            <EmptyState
              title={q || statusFilter || (activeOnly && (projects.data?.length ?? 0) > 0) ? 'No projects match your filters' : 'No projects yet'}
              description={q || statusFilter || (activeOnly && (projects.data?.length ?? 0) > 0) ? 'Try clearing your filters.' : 'Create your first project to start linking inventory consumption.'}
              action={!q && !statusFilter && !(projects.data?.length) && canManage ? <Button variant="primary" onClick={() => setDrawer({ mode: 'add' })}>Add your first project</Button> : undefined}
            />
          }
        />
      )}

      {drawer && (
        <Drawer
          open
          onClose={() => setDrawer(null)}
          title={drawer.mode === 'edit' ? `Edit ${drawer.project.projectNumber}` : 'Add project'}
          description={drawer.mode === 'edit' ? 'Update project details.' : 'Define a new project for inventory and operational reporting.'}
          width="lg"
        >
          <ProjectForm
            initial={drawer.mode === 'edit' ? drawer.project : undefined}
            canEdit={canManage}
            onCancel={() => setDrawer(null)}
            onSaved={(msg) => { setDrawer(null); projects.reload(); toast.success(msg); }}
          />
        </Drawer>
      )}

      {/* System audit E1: a project is cancelled only once nothing still depends on it. */}
      {archive && (
        <ClearFirstDialog
          onClose={() => setArchive(null)}
          onConfirm={() => void performArchive()}
          title={`Archive project ${archive.projectNumber}?`}
          description="Archiving cancels the project, so it takes no more stock, tools or orders. Its history stays, and stock still held for it shows under Leftovers to move to Stores. To reopen it, change its status."
          checkPath={`/projects/${encodeURIComponent(archive.projectNumber)}/closing-check?to=CANCELLED`}
          blockedIntro="It can't be archived yet: deliveries, loans or write-offs would land on a cancelled job. First deal with:"
          confirmLabel="Archive"
          loading={archiving}
        />
      )}
    </div>
  );
}

/** Stock used on this project, from its start date when it has one that has passed, else this month. */
function stockUsedLink(p: Project): string {
  const q = new URLSearchParams({ projectNumber: p.projectNumber });
  const start = p.startDate?.slice(0, 10);
  if (start && start <= today()) { q.set('from', start); q.set('to', today()); }
  return `/reports/consumption?${q.toString()}`;
}

/**
 * Return project columns with stock usage and, for those who see project orders, an orders link.
 * Where `mayEdit` allows, add buttons that call `onEdit` or `onArchive` with the row;
 * archiving is disabled for inactive projects.
 */
function columns({ canSeeOrders, mayEdit, onEdit, onArchive, mayClose }: { canSeeOrders: boolean; mayEdit: (p: Project) => boolean; onEdit: (p: Project) => void; onArchive: (p: Project) => void; mayClose: (p: Project) => boolean }): DataTableColumn<Project>[] {
  return [
    // A project's page holds its schedules (Project Tracking Roadmap, Phase 2).
    { key: 'num', header: 'Number', render: (p) => <Link to={`/projects/${encodeURIComponent(p.projectNumber)}`} className="font-mono btn-link">{p.projectNumber}</Link>, width: '10rem' },
    { key: 'name', header: 'Name', render: (p) => <span className="font-medium">{p.name ?? <span className="text-surface-300">—</span>}</span> },
    { key: 'code', header: 'Code', render: (p) => p.code ? <span className="font-mono">{p.code}</span> : <span className="text-surface-300">—</span>, width: '10rem' },
    { key: 'client', header: 'Client', render: (p) => p.client ?? <span className="text-surface-300">—</span>, width: '12rem' },
    { key: 'mgr', header: 'Manager', render: (p) => p.manager?.name ?? <span className="text-surface-300">—</span>, width: '12rem' },
    // The status in words, as the project page shows it (F23-9).
    { key: 'status', header: 'Status', render: (p) => <Badge tone={STATUS_TONE[p.status as ProjectStatus]} dot>{projectStatusLabel(p.status)}</Badge>, width: '10rem' },
    { key: 'start', header: 'Start', render: (p) => p.startDate ? <span className="text-meta">{formatDate(p.startDate)}</span> : <span className="text-surface-300">—</span>, width: '10rem' },
    { key: 'used', header: 'Stock used', render: (p) => <Link to={stockUsedLink(p)} className="btn-link text-sm">View</Link>, width: '7rem' },
    // A project's material is what its orders buy: items have no project of their own (Project on the Order Roadmap, Phase 3).
    ...(canSeeOrders ? [{
      key: 'orders', header: 'Orders', width: '7rem',
      render: (p: Project) => <Link to={`/purchase-orders?project=${encodeURIComponent(p.projectNumber)}`} className="btn-link text-sm" aria-label={`Orders for ${p.projectNumber}`}>View</Link>,
    }] : []),
    {
      key: 'actions', header: '', align: 'right' as const, width: '12rem',
      render: (p: Project) => mayEdit(p) ? (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => onEdit(p)}>Edit</Button>
          {mayClose(p) && <Button size="sm" variant="ghost" leadingIcon={<Icon.Trash size={12} />} onClick={() => onArchive(p)} disabled={!p.active}>Archive</Button>}
        </div>
      ) : null,
    },
  ];
}