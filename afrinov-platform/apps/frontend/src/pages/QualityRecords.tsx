// A project's quality records (ADR-051, Quality Control Roadmap phase 4): the
// NCRs, concessions, technical queries and Certificates of Conformance Afrinov
// fills, with the fields of its paper forms, and the documents filed as they
// come, each with its files. Shown on the project's quality plan page; a new
// record is raised on a page of its own (/quality/:projectNumber/records/new).
// The server decides every rule; this page offers only what it would allow.
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { useAuth } from '../auth';
import { usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Field, Input, Select, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NoAccess } from '../components/NoAccess';
import { PageHeader } from '../components/PageHeader';
import { Skeleton } from '../components/Skeleton';
import { Icon } from '../components/Icon';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { downloadFrom, fetchQualityFile, uploadQualityFile, uploadRecordSignedCopy } from '../api/qualityFile';
import { FilePreview } from '../components/FilePreview';
import { presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDate, formatDateTime } from '../lib/format';
import { formatSize } from '../lib/backups';
import {
  CONCESSION_AFFECTS, CONCESSION_CHANGES, CONCESSION_ROWS, ROW_ACTION, ROW_TITLE, approvalsOf, rejectionOf, type ConcessionRow, INSPECTION_INSTRUMENTS, KIND_FORM, KIND_LABEL, KIND_PLURAL, KIND_SHORT, NCR_SOURCES, STARTING_ROWS, STATUS_LABEL, STATUS_TONE,
  INSPECTION_NOTICE_DAYS, INSPECTION_POINTS, INSPECTION_TYPES, SIGNED_FORMS, eventLabel, kindsRaisedBy, recordActions, word, PREPARE_LABEL, REPORT_KINDS, isTest,
  type DocumentSection, type QualityRecord, type RecordKind, type RecordRow, type RequestItem, type WaitingRecord,
} from '../lib/qualityRecords';
import { today } from '../lib/dates';
import { addItemPath, holdRecordDraft, takeRecordDraft, type RecordDraft } from '../lib/recordDraft';
import type { ReadingPart } from '../lib/inspection';
import { ReadingsPanel, ReportSignatures } from './InspectionReadings';
import { CylinderDetails, CylinderPanel } from './CylinderTest';
import { FlowDetails, FlowPanel } from './FlowTest';
import { blankFlowSheet, flowSheetOf, type FlowSheet } from '../lib/flowTest';
import { SectionPicker } from './DocumentSections';
import { TEST_TYPE_LABEL, blankSheet, certificateScans, sheetOf, type TestAttempt, type TestSheet } from '../lib/cylinderTest';

/** The earliest day an inspection may be proposed for: the form's 48 hours' notice (ADR-063). */
export function earliestInspection(from: string = today()): string {
  return new Date(Date.parse(`${from}T12:00:00Z`) + INSPECTION_NOTICE_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export interface StepOption { id: string; number: string; description: string }

interface IndexItemOption { key: string; name: string; fixed: string | null; applicable?: boolean; defaultSection?: string | null }
interface IndexInUse { revision: number; items: IndexItemOption[] }
/**
 * The project's index in use (its draft, else the signed one): whether it has one, and the items records can be
 * filed under, without the Index and QCP. `signedOnly` is the signed revision when no draft is open: adding an item
 * to it starts the next revision (ADR-082). `failed` is a load that failed: it says nothing of whether there is an index.
 */
function useProjectIndex(projectNumber: string): { loaded: boolean; failed: unknown; retry: () => void; hasIndex: boolean; items: IndexItemOption[]; signedOnly: IndexInUse | null } {
  // Not asked for until the project is known: a record's dialog learns it only once the record has loaded.
  const idx = useApi<{ draft: IndexInUse | null; signed: IndexInUse | null }>(projectNumber ? `/projects/${encodeURIComponent(projectNumber)}/data-pack-index` : null);
  const inUse = idx.data ? idx.data.draft ?? idx.data.signed : null;
  return {
    loaded: !!idx.data || !!idx.error, failed: idx.data ? null : idx.error, retry: idx.reload, hasIndex: !!inUse, items: inUse?.items.filter((i) => !i.fixed) ?? [],
    signedOnly: idx.data && !idx.data.draft ? idx.data.signed : null,
  };
}

/** The choice in the index item list that opens the index editor with a new item (ADR-082). */
const ADD_ITEM = '__add_item__';
const useIndexItems = (projectNumber: string) => useProjectIndex(projectNumber).items;

/** The project's records, newest change last, with the means to raise one. */
export function RecordsPanel({ projectNumber, closed, onChanged, initialOpen }: {
  projectNumber: string; closed: boolean; onChanged?: () => void; initialOpen?: string;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const enc = encodeURIComponent(projectNumber);
  const [kind, setKind] = useState<'' | RecordKind>('');
  const records = useApi<RecordRow[]>(`/projects/${enc}/quality-records${kind ? `?kind=${kind}` : ''}`);
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  const raises = kindsRaisedBy(user).length > 0 && !closed;
  const sections = useDocumentSections();
  const columns: DataTableColumn<RecordRow>[] = [
    { key: 'number', header: 'Number', width: '11rem', render: (r) => <span className="font-mono text-xs">{r.number}</span> },
    { key: 'kind', header: 'Kind', width: '8rem', render: (r) => KIND_SHORT[r.kind] },
    { key: 'title', header: 'Title', render: (r) => <span>{r.title}{r.section && <span className="block text-xs text-surface-500">{sections.labelOf(r.section)}{r.documentRevision ? ` · Rev ${r.documentRevision}` : ''}</span>}</span> },
    { key: 'step', header: 'Step', width: '6rem', render: (r) => (r.step ? <span title={r.step.description}>{r.step.number}</span> : '—') },
    { key: 'files', header: 'Files', align: 'right', width: '4rem', className: 'text-num', render: (r) => r.files },
    { key: 'status', header: 'Status', width: '10rem', render: (r) => <Badge tone={STATUS_TONE[r.status]} dot>{STATUS_LABEL[r.status]}</Badge> },
  ];
  return (
    <section aria-label="Records">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <Select aria-label="Kind of record" value={kind} onChange={(e) => setKind(e.target.value as '' | RecordKind)} className="w-full sm:w-56">
          <option value="">All records</option>
          {(Object.keys(KIND_LABEL) as RecordKind[]).map((k) => <option key={k} value={k}>{KIND_PLURAL(k)}</option>)}
        </Select>
        {raises && <Button variant="primary" size="sm" leadingIcon={<Icon.Plus size={12} />} onClick={() => navigate(newRecordPath(projectNumber))}>New record</Button>}
      </div>
      {records.error && !records.stale && <ErrorState error={records.error} onRetry={records.reload} />}
      {records.stale && <StaleDataNotice error={records.error} onRetry={records.reload} />}
      {(!records.error || records.stale) && (
        <DataTable
          ariaLabel="Quality records" isLoading={records.loading} rowKey={(r) => r.id} rows={records.data ?? []} columns={columns}
          onRowClick={(r) => setOpen(r.id)}
          emptyState={<EmptyState title="No records yet" description="NCRs, concessions, technical queries, certificates and the documents filed for this project appear here." />}
        />
      )}
      {open && <RecordDialog recordId={open} onClose={() => setOpen(null)} onChanged={() => { records.reload(); onChanged?.(); }} />}
    </section>
  );
}

function Checks({ legend, options, value, onChange }: { legend: string; options: ReadonlyArray<{ value: string; label: string }>; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-surface-700 mb-1">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((o) => (
          <label key={o.value} className="flex items-center gap-1 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface FeatureRow { feature: string; nominal: string; tolerance: string; instrument: string; instrumentId: string }
interface PartRow { partNo: string; name: string; features: FeatureRow[] }
const blankFeature = (): FeatureRow => ({ feature: '', nominal: '', tolerance: '', instrument: '', instrumentId: '' });

/** The instrument a feature is measured with: one of the floor's, or another typed in. */
function InstrumentPicker({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  const listed = (INSPECTION_INSTRUMENTS as readonly string[]).includes(value);
  // Typed when the value is one not listed; the flag only holds the empty box just after Other… is chosen.
  const [other, setOther] = useState(false);
  if ((value !== '' && !listed) || (other && value === '')) {
    return (
      <Input
        className={className} aria-label={label} placeholder="Type the instrument" maxLength={100} value={value} autoFocus
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => { if (!value.trim()) { setOther(false); onChange(''); } }}
      />
    );
  }
  return (
    <Select
      className={className} aria-label={label} value={listed ? value : ''}
      onChange={(e) => { if (e.target.value === '__other') { setOther(true); onChange(''); } else onChange(e.target.value); }}
    >
      <option value="">Instrument</option>
      {INSPECTION_INSTRUMENTS.map((x) => <option key={x} value={x}>{x}</option>)}
      <option value="__other">Other…</option>
    </Select>
  );
}

/** A part as the paper starts it: rows A to L, blank (ADR-059). */
const blankPart = (): PartRow => ({ partNo: '', name: '', features: Array.from({ length: STARTING_ROWS }, blankFeature) });

/**
 * The parts of an inspection report and what to measure on each, laid out as the paper sheet: a band with the part
 * number and name, then the rows A, B, C… with the sheet's columns. Each part starts with rows A to L; a row not needed
 * is removed, and one left blank prints empty for the floor to fill in.
 */
function PartsEditor({ parts, onChange, fixed = false }: { parts: PartRow[]; onChange: (p: PartRow[]) => void; fixed?: boolean }) {
  const setPart = (i: number, change: Partial<PartRow>) => onChange(parts.map((p, j) => (j === i ? { ...p, ...change } : p)));
  const setFeature = (i: number, n: number, change: Partial<FeatureRow>) => setPart(i, { features: parts[i]!.features.map((f, m) => (m === n ? { ...f, ...change } : f)) });
  const cell = 'border border-surface-200 p-1';
  return (
    <div className="space-y-4">
      {parts.map((p, i) => (
        <fieldset key={i} className="border border-surface-300 rounded" aria-label={`Part ${i + 1}`}>
          {fixed ? (
            // ADR-063: the request's item, its number and description, not changed here.
            <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
              <span className="font-semibold" data-testid={`part-${i + 1}-number`}>{p.partNo}</span>
              <span className="text-surface-400" aria-hidden="true">|</span>
              <span>{p.name}</span>
              <span className="sm:ml-auto text-xs text-surface-500">From the request</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2">
              <Input className="w-full sm:w-72 font-semibold" aria-label={`Part ${i + 1} number`} placeholder="Part no., e.g. AFRI-05CB-032-1C-000" maxLength={100} value={p.partNo} onChange={(e) => setPart(i, { partNo: e.target.value })} />
              <span className="hidden sm:inline text-surface-400" aria-hidden="true">|</span>
              <Input className="w-full sm:w-64" aria-label={`Part ${i + 1} name`} placeholder="Name, e.g. Secondary Manifold" maxLength={200} value={p.name} onChange={(e) => setPart(i, { name: e.target.value })} />
              <Button size="sm" variant="ghost" className="sm:ml-auto" onClick={() => onChange(parts.filter((_, j) => j !== i))} disabled={parts.length === 1}>Remove part</Button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse min-w-[44rem]">
              <thead className="bg-surface-50 text-surface-600">
                <tr>
                  <th className={`${cell} w-10`}>Item</th>
                  <th className={cell}>Feature / Description</th>
                  <th className={`${cell} w-24`}>Nominal</th>
                  <th className={`${cell} w-24`}>Tolerance</th>
                  <th className={`${cell} w-44`}>Instrument Used</th>
                  <th className={`${cell} w-28`}>Instrument ID</th>
                  <th className={`${cell} w-10`}><span className="sr-only">Remove</span></th>
                </tr>
              </thead>
              <tbody>
                {p.features.map((f, n) => {
                  const L = String.fromCharCode(65 + n);
                  return (
                    <tr key={n}>
                      <td className={`${cell} text-center text-surface-600`}>{L}</td>
                      <td className={cell}><Input aria-label={`Part ${i + 1} feature ${L}`} placeholder="Blank: written in on the floor" maxLength={200} value={f.feature} onChange={(e) => setFeature(i, n, { feature: e.target.value })} /></td>
                      <td className={cell}><Input aria-label={`Part ${i + 1} feature ${L} nominal`} maxLength={50} value={f.nominal} onChange={(e) => setFeature(i, n, { nominal: e.target.value })} /></td>
                      <td className={cell}><Input aria-label={`Part ${i + 1} feature ${L} tolerance`} placeholder="±" maxLength={50} value={f.tolerance} onChange={(e) => setFeature(i, n, { tolerance: e.target.value })} /></td>
                      <td className={cell}><InstrumentPicker label={`Part ${i + 1} feature ${L} instrument`} value={f.instrument} onChange={(v) => setFeature(i, n, { instrument: v })} /></td>
                      <td className={cell}><Input aria-label={`Part ${i + 1} feature ${L} instrument ID`} maxLength={50} value={f.instrumentId} onChange={(e) => setFeature(i, n, { instrumentId: e.target.value })} /></td>
                      <td className={`${cell} text-center`}>
                        <Button size="sm" variant="ghost" aria-label={`Remove row ${L} of part ${i + 1}`} disabled={p.features.length === 1} onClick={() => setPart(i, { features: p.features.filter((_, m) => m !== n) })}><Icon.X size={12} /></Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="p-2">
            <Button size="sm" variant="ghost" leadingIcon={<Icon.Plus size={12} />} disabled={p.features.length >= 26} onClick={() => setPart(i, { features: [...p.features, blankFeature()] })}>Add row</Button>
          </div>
        </fieldset>
      ))}
      {!fixed && <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />} disabled={parts.length >= 20} onClick={() => onChange([...parts, blankPart()])}>Add part</Button>}
    </div>
  );
}

/** A request's items as FORM-AFRI-QAS-008 lists them: item number (as per order) and description, each a part of its report. */
function ItemsEditor({ items, onChange }: { items: RequestItem[]; onChange: (v: RequestItem[]) => void }) {
  const setItem = (i: number, change: Partial<RequestItem>) => onChange(items.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const cell = 'border border-surface-200 p-1';
  return (
    <fieldset aria-label="Items">
      <legend className="text-sm font-medium text-surface-700 mb-1">Items <span className="text-danger-600" aria-hidden="true">*</span></legend>
      <table className="w-full text-sm border-collapse">
        <thead className="bg-surface-50 text-surface-600">
          <tr><th className={`${cell} w-64 text-left`}>Item no (as per order)</th><th className={`${cell} text-left`}>Item(s) description</th><th className={`${cell} w-10`}><span className="sr-only">Remove</span></th></tr>
        </thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td className={cell}><Input aria-label={`Item ${i + 1} number`} maxLength={100} placeholder="e.g. AFRI-05CB-032-1C-000" value={it.itemNo} onChange={(e) => setItem(i, { itemNo: e.target.value })} /></td>
              <td className={cell}><Input aria-label={`Item ${i + 1} description`} maxLength={200} placeholder="e.g. Secondary Manifold" value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} /></td>
              <td className={`${cell} text-center`}>
                <Button size="sm" variant="ghost" aria-label={`Remove item ${i + 1}`} disabled={items.length === 1} onClick={() => onChange(items.filter((_, j) => j !== i))}><Icon.X size={12} /></Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Button size="sm" variant="ghost" className="mt-1" leadingIcon={<Icon.Plus size={12} />} disabled={items.length >= 20} onClick={() => onChange([...items, { itemNo: '', description: '' }])}>Add item</Button>
    </fieldset>
  );
}

type NewRecordInitial = { kind?: RecordKind; stepId?: string; section?: DocumentSection; requestId?: string };

/** Where a new record is raised: the kind and step it starts from, if any. */
export function newRecordPath(projectNumber: string, initial: NewRecordInitial = {}): string {
  const q = new URLSearchParams();
  if (initial.kind) q.set('kind', initial.kind);
  if (initial.stepId) q.set('step', initial.stepId);
  if (initial.section) q.set('section', initial.section);
  if (initial.requestId) q.set('request', initial.requestId);
  const qs = q.toString();
  return `/quality/${encodeURIComponent(projectNumber)}/records/new${qs ? `?${qs}` : ''}`;
}

const KIND_DESCRIPTION = (kind: RecordKind): string => (kind === 'CONCESSION'
  ? 'As FORM-AFRI-QAS-003, approved here: Quality and Engineering by two Quality Engineers, you as the requester, then released by the Workshop Manager.'
  : kind === 'INSPECTION_REQUEST'
  ? 'As FORM-AFRI-QAS-008: asks for a step of the approved plan to be inspected, with 48 hours\' notice, raised by the Workshop Manager or a Quality Engineer and printed with your name and role. The Quality Engineer prepares the inspection report from it, and the step\'s Quality and client clearances wait until that report is closed.'
  : KIND_FORM[kind]
  ? `As ${KIND_FORM[kind]}.`
  : kind === 'COC' ? 'Filled from the plan in force: order, item, drawing and quantity. Add the part number and, in Remarks, what it certifies; a job may have a certificate for each scope. Print it, have it signed and stamped, and upload the signed copy.'
    : kind === 'CYLINDER_TEST' ? 'Prepared from a request for inspection that asks for a pressure test: one sheet per item. Pick the test each item takes: a single or double acting cylinder test, on the Hydraulic Cylinder Test Report Sheet, or a mechanical seal test, on the Mechanical Seal Test Report Sheet; and enter its details here. Then print the blank sheet for the floor, upload the handwritten sheet once the test is done, enter its figures as written and submit; once every item has passed, the pressure test certificate is issued.'
    : kind === 'FLOW_TEST' ? 'Prepared from a request for inspection that asks for a flow test: one Water Flow Test Report Sheet per item. Enter what the datasheet gives here, or later from the sheet. Then print the blank sheet for the floor, upload the handwritten sheet once the test is done, enter its figures as written and submit; once every item has passed, the flow test certificate is issued.'
    : kind === 'INSPECTION_REPORT' ? 'Prepared from a request for inspection: its items are the parts. Add what to measure on each; the readings are then entered on screen, submitted, reviewed by a Quality Engineer and approved by the Workshop Manager.'
      : 'A certificate, procedure, report, photo or the client\'s signed copy, with its files.');

/** /quality/:projectNumber/records/new: a record raised on a page of its own, with room for the longer forms. */
export function NewQualityRecord() {
  const { projectNumber = '' } = useParams<{ projectNumber: string }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const enc = encodeURIComponent(projectNumber);
  const plans = useApi<{ approved: PlanFigures | null; draft: PlanFigures | null }>(`/projects/${enc}/quality-plans`);
  const kindParam = params.get('kind') as RecordKind | null;
  const initial: NewRecordInitial = {
    ...(kindParam && kindParam in KIND_LABEL ? { kind: kindParam } : {}),
    ...(params.get('step') ? { stepId: params.get('step')! } : {}),
    ...(params.get('section') ? { section: params.get('section') as DocumentSection } : {}),
    ...(params.get('request') ? { requestId: params.get('request')! } : {}),
  };
  const back = `/quality/${enc}?tab=records`;
  // ADR-082: back from adding an index item, the record put aside, with the new item chosen.
  // Taken whether or not the address says so: browser Back from the index editor comes here without it.
  const [resumed] = useState(() => takeRecordDraft(projectNumber));
  const resumedItem = resumed ? params.get('item') : null;

  if (kindsRaisedBy(user).length === 0) {
    return <NoAccess title="New quality record" action="raise quality records" section={{ label: projectNumber, to: `/quality/${enc}` }} />;
  }
  const plan = plans.data ? plans.data.approved ?? plans.data.draft : null;
  const allSteps = plan ? plan.stages.flatMap((st) => st.steps.map((x): StepOption => ({ id: x.id, number: x.number, description: x.description }))) : [];
  const steps = allSteps;

  return (
    <div>
      <PageHeader
        title="New record"
        description={`${projectNumber} · NCRs, concessions, technical queries, requests for inspection, inspection reports, certificates and documents for the data pack.`}
        breadcrumb={[{ label: 'Quality Control', to: '/quality' }, { label: projectNumber, to: back }, { label: 'New record' }]}
      />
      {plans.error && <ErrorState error={plans.error} onRetry={plans.reload} />}
      {plans.loading && !plans.data && <Skeleton h={300} />}
      {plans.data && (
        <NewRecordForm
          projectNumber={projectNumber} steps={steps} initial={initial} planInForce={plans.data.approved}
          resumed={resumed} resumedItem={resumedItem}
          onCancel={() => navigate(back)}
          onCreated={(r) => navigate(`/quality/${enc}?tab=records&record=${encodeURIComponent(r.id)}`)}
        />
      )}
    </div>
  );
}

/** What the new record page reads of a plan: its steps, and the figures a certificate is filled from. */
interface PlanFigures {
  stages: Array<{ steps: StepOption[] }>;
  client?: string | null; clientOrderNumber?: string | null; item?: string; quantity?: string | null; drawingNumber?: string | null;
}

/** The wording the server puts on a certificate unless another is given. */
export const COC_STATEMENT = 'This document certifies that the item(s) submitted and mentioned above were manufactured according to the approved drawing.';

/** Raises a record: its kind's form, the step it belongs to, and for a document its section and files. */
export function NewRecordForm({ projectNumber, steps, initial, planInForce, resumed, resumedItem, onCancel, onCreated }: {
  projectNumber: string; steps: StepOption[]; initial?: NewRecordInitial; planInForce?: PlanFigures | null;
  /** ADR-082: a record put aside to add an index item, and the item added for it. */
  resumed?: RecordDraft | null; resumedItem?: string | null;
  onCancel: () => void; onCreated: (r: QualityRecord) => void;
}) {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  // Who edits the index (EditDataPackIndex) may add an item to it from here.
  const addsIndexItems = (user?.roles ?? []).some((r) => r.toUpperCase() === 'QUALITY_ENGINEER') && hasPermission('quality:manage');
  const toast = useToast();
  // A certificate is issued against the approved plan: not offered before it, unless asked for by the address.
  const issuesCoc = kindsRaisedBy(user).includes('COC');
  const cocWaits = issuesCoc && !planInForce;
  const kinds = kindsRaisedBy(user).filter((k) => k !== 'COC' || !cocWaits || initial?.kind === 'COC');
  const [kind, setKind] = useState<RecordKind>((resumed?.kind as RecordKind | undefined) ?? initial?.kind ?? kinds[0] ?? 'NCR');
  const [stepId, setStepId] = useState(resumed?.stepId ?? initial?.stepId ?? '');
  const [title, setTitle] = useState(resumed?.title ?? '');
  const [section, setSection] = useState<DocumentSection | ''>(initial?.section ?? '');
  const [revision, setRevision] = useState(resumed?.revision ?? '');
  const [f, setF] = useState<Record<string, string>>(resumed?.fields ?? {});
  const [lists, setLists] = useState<Record<string, string[]>>(resumed?.lists ?? {});
  const [files, setFiles] = useState<File[]>(resumed?.files ?? []);
  const [indexItemKey, setIndexItemKey] = useState(resumedItem ?? '');
  // Files brought back from before the index was edited: the file box can't show them, so they are listed.
  const [keptFiles, setKeptFiles] = useState((resumed?.files.length ?? 0) > 0);
  const [askingRevision, setAskingRevision] = useState(false);
  const [parts, setParts] = useState<PartRow[]>(() => [blankPart()]);
  // ADR-063: a request's items; a report's request, whose items are its parts.
  const [items, setItems] = useState<RequestItem[]>([{ itemNo: '', description: '' }]);
  const [requestId, setRequestId] = useState(initial?.requestId ?? '');
  const requests = useApi<RecordRow[]>(REPORT_KINDS.includes(kind) ? `/projects/${encodeURIComponent(projectNumber)}/quality-records?kind=INSPECTION_REQUEST` : null);
  // ADR-065: a request offered for a report it asks for and hasn't had prepared yet.
  const openRequests = (requests.data ?? []).filter((q) => q.status === 'OPEN' && (q.reportsAsked ?? ['INSPECTION_REPORT']).includes(kind) && !(q.reportsPrepared ?? []).includes(kind));
  const [sheets, setSheets] = useState<TestSheet[]>([]);
  const [flowSheets, setFlowSheets] = useState<FlowSheet[]>([]);
  const requestSteps = planInForce ? planInForce.stages.flatMap((st) => st.steps) : [];
  const requestBlocked = kind === 'INSPECTION_REQUEST' && !planInForce;
  const index = useProjectIndex(projectNumber);
  const indexItems = index.items;
  // ADR-080: with an index, a document is filed under one of its items, open to records, and takes its section.
  const fileUnderItems = indexItems.filter((i) => i.applicable !== false);
  const sectionNames = useDocumentSections();
  const chosenItem = fileUnderItems.find((i) => i.key === indexItemKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('quality-record-create');
  useEffect(() => {
    if (!REPORT_KINDS.includes(kind) || !requestId) return undefined;
    let live = true;
    api.get<QualityRecord>(`/quality-records/${encodeURIComponent(requestId)}`).then((q) => {
      if (!live) return;
      const its = (q.fields.items as RequestItem[] | undefined) ?? [];
      setParts(its.map((it) => ({ partNo: it.itemNo, name: it.description, features: Array.from({ length: STARTING_ROWS }, blankFeature) })));
      setSheets(its.map((it) => blankSheet(it.itemNo, it.description)));
      setFlowSheets(its.map((it) => blankFlowSheet(it.itemNo, it.description)));
    }).catch((err: unknown) => { if (live) setError(presentError(err).message); });
    return () => { live = false; };
  }, [kind, requestId]);
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  // A certificate is filled from the plan in force, shown so it can be checked and changed before it is issued.
  const cocDefaults: Record<string, string> = {
    orderNumber: planInForce?.clientOrderNumber ?? '', itemDescription: planInForce?.item ?? '', deliveryAddress: planInForce?.client ?? '',
    drawingNumber: planInForce?.drawingNumber ?? '', quantity: planInForce?.quantity ?? '', statement: COC_STATEMENT, issueDate: today(),
  };
  const prefilled: Record<string, string> = kind === 'COC' ? cocDefaults : {};
  /** A certificate field as shown: what was typed, else the plan's figure. */
  const cv = (k: string) => f[k] ?? cocDefaults[k] ?? '';
  const cocs = useApi<RecordRow[]>(kind === 'COC' ? `/projects/${encodeURIComponent(projectNumber)}/quality-records?kind=COC` : null);
  const job = projectNumber.replace(/^AFRI-/i, '');
  const cocNumber = cocs.data ? (cocs.data.length === 0 ? `AFRI-COC-${job}` : `AFRI-COC-${job}-${cocs.data.length + 1}`) : '';
  const cocBlocked = kind === 'COC' && !planInForce;
  const [saved, setSaved] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const navigate = useNavigate();
  // Anything typed, chosen or attached, the kind, step and section among them: leaving would lose it.
  const dirty = !saved && (!!title.trim() || !!revision.trim() || !!indexItemKey || files.length > 0
    || kind !== (initial?.kind ?? kinds[0] ?? 'NCR') || stepId !== (initial?.stepId ?? '') || section !== (initial?.section ?? '')
    || Object.entries(f).some(([k, v]) => v.trim() && v !== (prefilled[k] ?? '')) || Object.values(lists).some((v) => v.length > 0)
    // A report's parts are its request's items: only what is entered on them counts, rows removed or added included.
    || parts.some((p) => p.features.length !== STARTING_ROWS || p.features.some((x) => Object.values(x).some(Boolean)))
    // A test's sheets: anything changed from the blank sheet of its item, the test picked among them.
    || sheets.some((s) => JSON.stringify(s) !== JSON.stringify(blankSheet(s.serialNo, s.description)))
    || flowSheets.some((s) => JSON.stringify(s) !== JSON.stringify(blankFlowSheet(s.serialNo, s.description)))
    || items.some((x) => x.itemNo.trim() || x.description.trim()) || requestId !== (initial?.requestId ?? ''));
  useLeaveGuard(dirty, setLeavingTo);
  const cancel = () => (dirty ? setDiscarding(true) : onCancel());

  /** ADR-082: puts the record aside and opens the index editor with a new item; saving there brings it back. */
  function addIndexItem() {
    holdRecordDraft(projectNumber, { kind, stepId, title, revision, fields: f, lists, files });
    navigate(addItemPath(projectNumber));
  }

  /** An item chosen, or "Add an item…": a signed index changes only by a revision, said before it is started. */
  function chooseItem(e: { target: { value: string } }) {
    if (e.target.value !== ADD_ITEM) { setIndexItemKey(e.target.value); return; }
    if (index.signedOnly) setAskingRevision(true); else addIndexItem();
  }

  async function save() {
    setError(null);
    if (kind === 'DOCUMENT' && index.failed) { setError("The project's data pack index couldn't be loaded: try again before filing the document."); return; }
    if (kind === 'DOCUMENT' && index.hasIndex && !indexItemKey) { setError('Choose the data pack index item the document is filed under.'); return; }
    if (kind === 'DOCUMENT' && !index.hasIndex && !section) { setError('Choose the data pack section the document goes in.'); return; }
    if (kind === 'INSPECTION_REQUEST') {
      if (!stepId) { setError('Choose the step of the plan to be inspected.'); return; }
      if (items.some((x) => !x.itemNo.trim() || !x.description.trim())) { setError('Give every item its item number and description.'); return; }
      if (!(lists.inspectionTypes ?? []).length) { setError('Tick at least one type of inspection.'); return; }
      if (!f.proposedDate) { setError('Give the proposed date of the inspection.'); return; }
      if (f.proposedDate < earliestInspection()) { setError(`An inspection is requested with 48 hours' notice: propose ${earliestInspection()} or later.`); return; }
    }
    if (REPORT_KINDS.includes(kind) && !requestId) { setError(`Choose the request for inspection the ${isTest(kind) ? 'test' : 'report'} is prepared from.`); return; }
    const fields: Record<string, unknown> = {
      ...prefilled, ...f, ...lists, ...(kind === 'INSPECTION_REPORT' ? { parts } : {}), ...(kind === 'CYLINDER_TEST' ? { sheets } : {}), ...(kind === 'FLOW_TEST' ? { sheets: flowSheets } : {}),
      ...(kind === 'INSPECTION_REQUEST' ? { items: items.map((x) => ({ itemNo: x.itemNo.trim(), description: x.description.trim() })) } : {}),
    };
    const body = {
      kind, stepId: REPORT_KINDS.includes(kind) ? null : stepId || null, title: title.trim() || null, fields,
      ...(kind === 'DOCUMENT' ? { ...(index.hasIndex ? {} : { section: section || null }), documentRevision: revision.trim() || null } : {}),
      ...(indexItemKey && kind !== 'INSPECTION_REQUEST' ? { indexItemKey } : {}),
      ...(REPORT_KINDS.includes(kind) ? { inspectionRequestId: requestId } : {}),
    };
    setBusy(true);
    try {
      const made = await api.post<QualityRecord>(`/projects/${encodeURIComponent(projectNumber)}/quality-records`, body, { idempotencyKey: idem.keyFor(body) });
      idem.confirm();
      for (const file of files) {
        try { await uploadQualityFile(made.id, file); } catch (err) { toast.error(`${file.name} not added`, presentError(err).message); }
      }
      toast.success(`${made.number} ${made.kind === 'COC' ? 'issued' : made.kind === 'DOCUMENT' ? 'filed' : REPORT_KINDS.includes(made.kind) ? 'prepared' : made.kind === 'INSPECTION_REQUEST' ? 'sent to Quality' : 'raised'}`);
      setSaved(true);
      onCreated(made);
    } catch (err) {
      idem.resolve(err);
      setError(presentError(err).message);
      setBusy(false);
    }
  }

  return (
    // Not a <form>: Enter in a field, or a button without a type, must not raise a half-filled record.
    <div role="form" aria-label="New record" className="bg-white border border-surface-200 rounded-lg shadow-sm">
      <div className="space-y-4 p-4 sm:p-6">
        <p className="text-sm text-surface-600">{KIND_DESCRIPTION(kind)}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Kind" htmlFor="rec-kind" required help={cocWaits && kind !== 'COC' ? 'Certificate of Conformance: available once the plan is approved.' : undefined}>
            <Select id="rec-kind" value={kind} onChange={(e) => setKind(e.target.value as RecordKind)}>
              {kinds.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </Select>
          </Field>
          {REPORT_KINDS.includes(kind) ? (
            <Field label="Request for inspection" htmlFor="rec-request" required help={requests.data && openRequests.length === 0 ? (kind === 'CYLINDER_TEST' ? 'No request asking for a pressure test is waiting: the Workshop Manager raises one first, ticking Pressure test.' : kind === 'FLOW_TEST' ? 'No request asking for a flow test is waiting: the Workshop Manager raises one first, ticking Flow test.' : 'No request is waiting for its report: the Workshop Manager raises one first.') : 'Its items are the report\'s parts; the report is on its step.'}>
              <Select id="rec-request" value={requestId} onChange={(e) => {
                // Nothing to type into until the new request's items are in: what was entered for another request isn't kept.
                setRequestId(e.target.value); setParts([]); setSheets([]); setFlowSheets([]);
              }}>
                <option value="">Choose…</option>
                {openRequests.map((q) => <option key={q.id} value={q.id}>{q.number} · {q.title}</option>)}
              </Select>
            </Field>
          ) : (
            <Field
              label={kind === 'INSPECTION_REQUEST' ? 'Operation (as per QCP)' : 'QCP step it concerns'} htmlFor="rec-step" required={kind === 'INSPECTION_REQUEST'}
              help={kind === 'COC' ? 'Usually Release to Client.' : kind === 'INSPECTION_REQUEST' ? 'The step of the approved plan to inspect: its Quality check point is ticked on the form.' : undefined}
            >
              <Select id="rec-step" value={stepId} onChange={(e) => setStepId(e.target.value)}>
                <option value="">{kind === 'INSPECTION_REQUEST' ? 'Choose…' : 'Not one step'}</option>
                {(kind === 'INSPECTION_REQUEST' ? requestSteps : steps).map((s) => <option key={s.id} value={s.id}>{s.number} {s.description}</option>)}
              </Select>
            </Field>
          )}
        </div>

        {kind === 'INSPECTION_REQUEST' && !requestBlocked && (
          <fieldset className="space-y-4" aria-label="Request for inspection">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="To" htmlFor="rec-rfi-to" help="Quality, unless another."><Input id="rec-rfi-to" maxLength={200} value={f.to ?? ''} onChange={set('to')} placeholder="Quality" /></Field>
              <Field label="Attention" htmlFor="rec-rfi-att"><Input id="rec-rfi-att" maxLength={200} value={f.attention ?? ''} onChange={set('attention')} placeholder="e.g. Quality Engineer" /></Field>
              <Field label="Company" htmlFor="rec-rfi-co" help="Afrinov (Pty) Ltd, unless another."><Input id="rec-rfi-co" maxLength={200} value={f.company ?? ''} onChange={set('company')} placeholder="Afrinov (Pty) Ltd" /></Field>
              <Field label="PO number" htmlFor="rec-rfi-po" help="The plan's client order, unless another."><Input id="rec-rfi-po" maxLength={100} value={f.poNumber ?? ''} onChange={set('poNumber')} placeholder={planInForce?.clientOrderNumber ?? ''} /></Field>
            </div>
            <ItemsEditor items={items} onChange={setItems} />
            <Checks legend="Type of inspection" options={INSPECTION_TYPES} value={lists.inspectionTypes ?? []} onChange={(v) => setLists((x) => ({ ...x, inspectionTypes: v }))} />
            {(lists.inspectionTypes ?? []).includes('OTHER') && (
              <Field label="Other inspection" htmlFor="rec-rfi-other" required><Input id="rec-rfi-other" maxLength={200} value={f.otherType ?? ''} onChange={set('otherType')} /></Field>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Additional parties involved" htmlFor="rec-rfi-parties" className="sm:col-span-2"><Input id="rec-rfi-parties" maxLength={500} value={f.additionalParties ?? ''} onChange={set('additionalParties')} /></Field>
              <Field label="Their point" htmlFor="rec-rfi-ppoint">
                <Select id="rec-rfi-ppoint" value={f.partiesPoint ?? ''} onChange={set('partiesPoint')}>
                  <option value="">None</option>
                  {INSPECTION_POINTS.map((p) => <option key={p} value={p}>{word(p)}</option>)}
                </Select>
              </Field>
            </div>
            <Field label="Inspection required" htmlFor="rec-rfi-req"><Textarea id="rec-rfi-req" rows={2} maxLength={2000} value={f.inspectionRequired ?? ''} onChange={set('inspectionRequired')} /></Field>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Proposed date" htmlFor="rec-rfi-date" required help={`48 hours' notice: ${earliestInspection()} or later.`}><Input id="rec-rfi-date" type="date" min={earliestInspection()} value={f.proposedDate ?? ''} onChange={set('proposedDate')} /></Field>
              <Field label="Contact person" htmlFor="rec-rfi-contact" help="You, unless another."><Input id="rec-rfi-contact" maxLength={200} value={f.contactPerson ?? ''} onChange={set('contactPerson')} placeholder={user?.name ?? ''} /></Field>
              <Field label="Contact number" htmlFor="rec-rfi-phone" help="Your profile's telephone, unless another."><Input id="rec-rfi-phone" maxLength={30} value={f.contactNumber ?? ''} onChange={set('contactNumber')} /></Field>
            </div>
            <Field label="Physical address" htmlFor="rec-rfi-addr" help="The workshop, unless another."><Input id="rec-rfi-addr" maxLength={500} value={f.physicalAddress ?? ''} onChange={set('physicalAddress')} placeholder="Unit 9 & 11, 546 Constantia Office Park, 16th Road, Randjespark, Midrand, 1685" /></Field>
            <p className="text-xs text-surface-500">Requested by you: printed as &quot;Requested in Afrinov OMS&quot; with today&apos;s date. Attach the 1st line inspection report under Files, if there is one.</p>
          </fieldset>
        )}

        {kind === 'DOCUMENT' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {!index.loaded ? <Skeleton h={60} className="sm:col-span-2" /> : index.failed ? (
                <ErrorState className="sm:col-span-2" error={index.failed} onRetry={index.retry} />
              ) : index.hasIndex ? (
                <Field
                  label="Data pack index item" htmlFor="rec-index" required className="sm:col-span-2"
                  help={chosenItem ? `Goes in the data pack under this item, in ${sectionNames.labelOf(chosenItem.defaultSection ?? 'OTHER')}.` : "Where it goes in the data pack: an item of the project's index."}
                >
                  <Select id="rec-index" value={indexItemKey} onChange={chooseItem}>
                    <option value="">Choose…</option>
                    {fileUnderItems.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
                    {addsIndexItems && <option value={ADD_ITEM}>Add an item to the index…</option>}
                  </Select>
                </Field>
              ) : (
                <Field label="Data pack section" htmlFor="rec-section" required className="sm:col-span-2" help="The project has no data pack index yet: choose the section, or add one.">
                  <SectionPicker id="rec-section" value={section} onChange={(code) => setSection(code)} />
                </Field>
              )}
              <Field label="Revision" htmlFor="rec-rev"><Input id="rec-rev" maxLength={20} value={revision} onChange={(e) => setRevision(e.target.value)} /></Field>
            </div>
            <Field label="What it is" htmlFor="rec-title" required><Input id="rec-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Mill certificate, 65NB pipe, heat SY220506AS12" /></Field>
            <Field label="Description" htmlFor="rec-desc"><Textarea id="rec-desc" rows={2} maxLength={2000} value={f.description ?? ''} onChange={set('description')} /></Field>
          </>
        )}

        {kind === 'NCR' && (
          <>
            <Field label="Type of report" htmlFor="rec-type">
              <Select id="rec-type" value={f.reportType ?? 'NON_CONFORMANCE'} onChange={set('reportType')}>
                <option value="NON_CONFORMANCE">Non-conformance</option>
                <option value="CUSTOMER_COMPLAINT">Customer complaint</option>
              </Select>
            </Field>
            <Checks legend="Source of the non-conformity" options={NCR_SOURCES.map((s) => ({ value: s, label: word(s) }))} value={lists.sources ?? []} onChange={(v) => setLists((x) => ({ ...x, sources: v }))} />
            <Field label="Description of the non-conformity" htmlFor="rec-ncr" required><Textarea id="rec-ncr" rows={3} maxLength={4000} value={f.description ?? ''} onChange={set('description')} /></Field>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Field label="Responsible person" htmlFor="rec-resp"><Input id="rec-resp" maxLength={200} value={f.responsiblePerson ?? ''} onChange={set('responsiblePerson')} /></Field>
              <Field label="Estimated cost" htmlFor="rec-cost"><Input id="rec-cost" maxLength={50} value={f.estimatedCost ?? ''} onChange={set('estimatedCost')} /></Field>
              <Field label="Document reference" htmlFor="rec-ref"><Input id="rec-ref" maxLength={200} value={f.documentReference ?? ''} onChange={set('documentReference')} /></Field>
            </div>
          </>
        )}

        {kind === 'CONCESSION' && (
          <>
            <Checks legend="Kind of change" options={CONCESSION_CHANGES} value={lists.changes ?? []} onChange={(v) => setLists((x) => ({ ...x, changes: v }))} />
            <Field label="The deviation submitted for approval" htmlFor="rec-dev" required><Textarea id="rec-dev" rows={3} maxLength={4000} value={f.deviation ?? ''} onChange={set('deviation')} /></Field>
            <Field label="Reason for the deviation" htmlFor="rec-reason" required><Textarea id="rec-reason" rows={2} maxLength={2000} value={f.reason ?? ''} onChange={set('reason')} /></Field>
            <Field label="Effect on delivery, completion and cost" htmlFor="rec-effect" help="None, unless it has one."><Input id="rec-effect" maxLength={1000} value={f.effect ?? ''} onChange={set('effect')} placeholder="None" /></Field>
            <Checks legend="Will the deviation affect" options={CONCESSION_AFFECTS.map((a) => ({ value: a, label: a === 'LIFE' ? 'Life of item' : word(a) }))} value={lists.affects ?? []} onChange={(v) => setLists((x) => ({ ...x, affects: v }))} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Manufacturer / Supplier" htmlFor="rec-sup" help="Afrinov (Pty) Ltd, unless a supplier's."><Input id="rec-sup" maxLength={200} value={f.supplier ?? ''} onChange={set('supplier')} placeholder="Afrinov (Pty) Ltd" /></Field>
              <Field label="Description" htmlFor="rec-cr-desc" help="The plan's item, unless another."><Input id="rec-cr-desc" maxLength={300} value={f.description ?? ''} onChange={set('description')} /></Field>
              <Field label="Drawing number" htmlFor="rec-drw" help="The plan's drawing, unless another."><Input id="rec-drw" maxLength={100} value={f.drawingNumber ?? ''} onChange={set('drawingNumber')} /></Field>
            </div>
          </>
        )}

        {kind === 'TECHNICAL_QUERY' && (
          <>
            <Field label="Title of the query" htmlFor="rec-tq-title" required><Input id="rec-tq-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Query from the fabricator" htmlFor="rec-query" required><Textarea id="rec-query" rows={3} maxLength={4000} value={f.query ?? ''} onChange={set('query')} /></Field>
            <Field label="Proposed solution" htmlFor="rec-sol"><Textarea id="rec-sol" rows={2} maxLength={4000} value={f.proposedSolution ?? ''} onChange={set('proposedSolution')} /></Field>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Addressed to" htmlFor="rec-to"><Input id="rec-to" maxLength={200} value={f.addressedTo ?? ''} onChange={set('addressedTo')} /></Field>
              <Field label="Response needed by" htmlFor="rec-by"><Input id="rec-by" type="date" value={f.responseRequestedBy ?? ''} onChange={set('responseRequestedBy')} /></Field>
              <Field label="Area affected" htmlFor="rec-area"><Input id="rec-area" maxLength={500} value={f.areaAffected ?? ''} onChange={set('areaAffected')} /></Field>
              <Field label="Documents and drawings affected" htmlFor="rec-docs"><Input id="rec-docs" maxLength={1000} value={f.documentsAffected ?? ''} onChange={set('documentsAffected')} /></Field>
            </div>
            <Field label="Action required (manpower, material, time, cost)" htmlFor="rec-act"><Textarea id="rec-act" rows={2} maxLength={1000} value={f.actionRequired ?? ''} onChange={set('actionRequired')} /></Field>
          </>
        )}

        {kind === 'CYLINDER_TEST' && (
          <fieldset className="space-y-4" aria-label="Pressure test">
            <div className="border border-surface-300 rounded text-center py-2">
              <p className="font-semibold tracking-wide">PRESSURE TEST</p>
              <p className="text-xs text-surface-600">A sheet per item, for the test it takes: single or double acting cylinder, or mechanical seal</p>
            </div>
            {requestId
              ? sheets.map((sh, i) => (
                <fieldset key={sh.serialNo} className="border border-surface-300 rounded" aria-label={`Item ${sh.serialNo}`}>
                  <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
                    <span className="font-semibold" data-testid={`cylinder-${i + 1}-serial`}>{sh.serialNo}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{sh.description}</span>
                    <span className="sm:ml-auto text-xs text-surface-500">From the request</span>
                  </div>
                  <div className="p-2"><CylinderDetails sheet={sh} onChange={(x) => setSheets((all) => all.map((y, j) => (j === i ? x : y)))} /></div>
                </fieldset>
              ))
              : <p className="text-sm text-surface-500">Choose the request for inspection: its items are the cylinders and seals tested.</p>}
          </fieldset>
        )}

        {kind === 'FLOW_TEST' && (
          <fieldset className="space-y-4" aria-label="Flow test">
            <div className="border border-surface-300 rounded text-center py-2">
              <p className="font-semibold tracking-wide">WATER FLOW TEST</p>
              <p className="text-xs text-surface-600">A Water Flow Test Report Sheet per item: its datasheet figures, if known now</p>
            </div>
            {requestId
              ? flowSheets.map((sh, i) => (
                <fieldset key={sh.serialNo} className="border border-surface-300 rounded" aria-label={`Item ${sh.serialNo}`}>
                  <div className="flex flex-wrap items-center gap-2 border-b border-surface-300 bg-surface-50 p-2 text-sm">
                    <span className="font-semibold">{sh.serialNo}</span><span className="text-surface-400" aria-hidden="true">|</span><span>{sh.description}</span>
                    <span className="sm:ml-auto text-xs text-surface-500">From the request</span>
                  </div>
                  <div className="p-2"><FlowDetails sheet={sh} onChange={(x) => setFlowSheets((all) => all.map((y, j) => (j === i ? x : y)))} /></div>
                </fieldset>
              ))
              : <p className="text-sm text-surface-500">Choose the request for inspection: its items are the equipment tested.</p>}
          </fieldset>
        )}

        {kind === 'INSPECTION_REPORT' && (
          <fieldset className="space-y-4" aria-label="Dimensional inspection report">
            <div className="border border-surface-300 rounded text-center py-2">
              <p className="font-semibold tracking-wide">DIMENSIONAL INSPECTION REPORT</p>
              <p className="text-xs text-surface-600">{f.variant === 'EXTERNAL' ? 'EXTERNAL | GA DRAWING REFERENCE' : 'INTERNAL USE ONLY | DETAILED DRAWING REFERENCE'}</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 border border-surface-200 rounded divide-y sm:divide-y-0 divide-surface-200 text-sm">
              <div className="divide-y divide-surface-200 sm:border-r border-surface-200">
                <div className="grid grid-cols-3 items-center"><span className="px-2 font-medium">Document No.</span><span className="col-span-2 px-2 py-2 text-surface-500">Given when it is prepared</span></div>
                <div className="grid grid-cols-3 items-center"><span className="px-2 font-medium">Project No.</span><span className="col-span-2 px-2 py-2">{projectNumber}</span></div>
                <div className="grid grid-cols-3 items-center"><label htmlFor="rec-ir-drw" className="px-2 font-medium">Drawing No.</label><div className="col-span-2 p-1"><Input id="rec-ir-drw" maxLength={100} value={f.drawingNumber ?? ''} onChange={set('drawingNumber')} placeholder="The plan's drawing" /></div></div>
                <div className="grid grid-cols-3 items-center"><label htmlFor="rec-ir-desc" className="px-2 font-medium">Description</label><div className="col-span-2 p-1"><Input id="rec-ir-desc" maxLength={300} value={f.description ?? ''} onChange={set('description')} placeholder="The plan's item" /></div></div>
              </div>
              <div className="divide-y divide-surface-200">
                <div className="grid grid-cols-3 items-center"><span className="px-2 font-medium">Revision</span><span className="col-span-2 px-2 py-2">0</span></div>
                <div className="grid grid-cols-3 items-center"><label htmlFor="rec-ir-date" className="px-2 font-medium">Date</label><div className="col-span-2 p-1"><Input id="rec-ir-date" type="date" value={f.inspectionDate ?? ''} onChange={set('inspectionDate')} /></div></div>
                <div className="grid grid-cols-3 items-center"><label htmlFor="rec-variant" className="px-2 font-medium">Drawing Type</label><div className="col-span-2 p-1">
                  <Select id="rec-variant" value={f.variant ?? 'INTERNAL'} onChange={set('variant')}>
                    <option value="INTERNAL">Detailed drawing (internal)</option>
                    <option value="EXTERNAL">General Arrangement (external)</option>
                  </Select>
                </div></div>
                <div className="grid grid-cols-3 items-center"><span className="px-2 font-medium">Quality Engineer</span><span className="col-span-2 px-2 py-2">{user?.name ?? ''}</span></div>
              </div>
            </div>
            {requestId
              ? <PartsEditor parts={parts} onChange={setParts} fixed />
              : <p className="text-sm text-surface-500">Choose the request for inspection: its items are the parts measured.</p>}
          </fieldset>
        )}

        {kind === 'COC' && !cocBlocked && (
          <fieldset className="space-y-3" aria-label="Certificate of Conformance">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field label="Order number" htmlFor="rec-coc-order" help="The plan's client order, unless another."><Input id="rec-coc-order" maxLength={100} value={cv('orderNumber')} onChange={set('orderNumber')} /></Field>
              <Field label="Certificate number" htmlFor="rec-coc-number" help="Given when it is issued."><Input id="rec-coc-number" value={cocNumber} readOnly disabled /></Field>
              <Field label="Date" htmlFor="rec-coc-date" help="Printed on the certificate: today, unless another."><Input id="rec-coc-date" type="date" value={cv('issueDate')} onChange={set('issueDate')} /></Field>
              <Field label="Part number" htmlFor="rec-coc-part" help="Optional, with its revision, e.g. CH9753 Rev E."><Input id="rec-coc-part" maxLength={100} value={cv('partNumber')} onChange={set('partNumber')} /></Field>
              <Field label="Item description" htmlFor="rec-coc-item" className="sm:col-span-2"><Input id="rec-coc-item" maxLength={300} value={cv('itemDescription')} onChange={set('itemDescription')} /></Field>
              <Field label="Delivery address" htmlFor="rec-addr" help="The project's client, unless another." className="sm:col-span-2"><Input id="rec-addr" maxLength={500} value={cv('deliveryAddress')} onChange={set('deliveryAddress')} /></Field>
              <Field label="Drawing number" htmlFor="rec-coc-drw" help="The plan's drawing, or e.g. As Per Sample."><Input id="rec-coc-drw" maxLength={100} value={cv('drawingNumber')} onChange={set('drawingNumber')} /></Field>
              <Field label="Quantity" htmlFor="rec-coc-qty" help="The plan's quantity, unless a part delivery."><Input id="rec-coc-qty" maxLength={50} value={cv('quantity')} onChange={set('quantity')} /></Field>
              <Field label="Afrinov Quality Representative" htmlFor="rec-coc-rep" help="Whoever issues it." className="sm:col-span-2"><Input id="rec-coc-rep" value={user?.name ?? ''} readOnly disabled /></Field>
            </div>
            <Field label="Remarks" htmlFor="rec-coc-remarks" help="Optional: what this certificate covers, e.g. Seals inspected as per the BOM, dimensionally and visually found OK. A job may have a certificate for each.">
              <Textarea id="rec-coc-remarks" rows={2} maxLength={300} value={cv('remarks')} onChange={set('remarks')} />
            </Field>
            <Field label="Statement" htmlFor="rec-coc-statement"><Textarea id="rec-coc-statement" rows={2} maxLength={1000} value={cv('statement')} onChange={set('statement')} /></Field>
          </fieldset>
        )}

        {indexItems.length > 0 && kind !== 'INSPECTION_REQUEST' && kind !== 'DOCUMENT' && (
          <Field label="Data pack index item" htmlFor="rec-index" help="Where it goes in the data pack. Left as is, the item that takes this kind of record.">
            <Select id="rec-index" value={indexItemKey} onChange={chooseItem}>
              <option value="">By its section or kind</option>
              {fileUnderItems.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
              {/* Not on a report: its readings, entered against a request, aren't put aside. */}
              {addsIndexItems && !REPORT_KINDS.includes(kind) && <option value={ADD_ITEM}>Add an item to the index…</option>}
            </Select>
          </Field>
        )}

        {kind !== 'COC' && !REPORT_KINDS.includes(kind) && (
          <Field label="Files" htmlFor="rec-files" help="PDF, JPEG or PNG, up to 10 MB each. More can be added later.">
            <input id="rec-files" type="file" multiple accept="application/pdf,image/jpeg,image/png" className="text-sm" onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setKeptFiles(false); }} />
            {keptFiles && <p className="mt-1 text-xs text-surface-600" aria-label="Files kept">Kept from before: {files.map((x) => x.name).join(', ')}. Choosing files replaces them.</p>}
          </Field>
        )}
        {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-surface-200 bg-surface-50 px-4 sm:px-6 py-3 rounded-b-lg sticky bottom-0">
        {cocBlocked && <p className="text-sm text-warning-700 sm:mr-auto" role="status">Approve the plan first: a certificate is issued against the approved plan.</p>}
        {requestBlocked && <p className="text-sm text-warning-700 sm:mr-auto" role="status">Approve the plan first: an inspection is requested on a step of the approved plan.</p>}
        <Button type="button" variant="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
        <Button type="button" variant="primary" loading={busy} disabled={cocBlocked || requestBlocked} onClick={() => void save()}>{kind === 'COC' ? 'Issue certificate' : kind === 'DOCUMENT' ? 'File document' : kind === 'INSPECTION_REPORT' ? 'Prepare report' : isTest(kind) ? 'Prepare test' : kind === 'INSPECTION_REQUEST' ? 'Send request' : 'Raise'}</Button>
      </div>
      <ConfirmDialog
        open={discarding || leavingTo !== null} onClose={() => { setDiscarding(false); setLeavingTo(null); }}
        onConfirm={() => { const to = leavingTo; setDiscarding(false); setLeavingTo(null); if (to) navigate(to); else onCancel(); }}
        title="Discard this record?" description="What you have entered is not saved." confirmLabel="Discard" cancelLabel="Keep editing" destructive
      />
      {index.signedOnly && (
        <ConfirmDialog
          open={askingRevision} onClose={() => setAskingRevision(false)}
          onConfirm={() => { setAskingRevision(false); addIndexItem(); }}
          title={`Start Rev ${index.signedOnly.revision + 1} of the index?`}
          description={`Rev ${index.signedOnly.revision} is signed, so adding an item makes a new revision, started when you save the index. It has to be signed again before a data pack is approved; Rev ${index.signedOnly.revision} stays in force until then. What you have entered here is kept.`}
          confirmLabel="Add an item" cancelLabel="Keep the index as it is"
        />
      )}
    </div>
  );
}

/** The fields of a record, as its form prints them. */
function FieldList({ record }: { record: QualityRecord }) {
  const f = record.fields as Record<string, unknown>;
  const sections = useDocumentSections(record.kind === 'DOCUMENT');
  const rows: Array<[string, unknown]> = (() => {
    const list = (v: unknown) => (Array.isArray(v) && v.length ? (v as string[]).map(word).join(', ') : null);
    switch (record.kind) {
      case 'NCR': {
        const c = f.correction as Record<string, string | null> | undefined;
        const cl = f.closing as { effective: boolean; satisfied: boolean; comments: string | null } | undefined;
        return [
          ['Type', f.reportType === 'CUSTOMER_COMPLAINT' ? 'Customer complaint' : 'Non-conformance'], ['Source', list(f.sources)], ['Description', f.description],
          ['Order', f.orderNumber], ['Responsible person', f.responsiblePerson], ['Estimated cost', f.estimatedCost], ['Document reference', f.documentReference],
          ['Corrective action', c?.action], ['By who', c?.byWho], ['By when', c?.byWhen], ['Completed', c?.completedOn],
          ['Action effective', cl ? (cl.effective ? 'Yes' : 'No') : null], ['Originator satisfied', cl ? (cl.satisfied ? 'Yes' : 'No') : null], ['Closing comments', cl?.comments],
        ];
      }
      case 'CONCESSION':
        return [
          ['Change', list(f.changes)], ['Deviation', f.deviation], ['Reason', f.reason], ['Effect on delivery, completion, cost', f.effect], ['Affects', list(f.affects)],
          ['Manufacturer / Supplier', f.supplier], ['Description', f.description], ['Drawing', f.drawingNumber], ['Order', f.orderNumber],
        ];
      case 'TECHNICAL_QUERY':
        return [
          ['Query', f.query], ['Proposed solution', f.proposedSolution], ['Addressed to', f.addressedTo], ['Area affected', f.areaAffected],
          ['Documents affected', f.documentsAffected], ['Action required', f.actionRequired], ['Response needed by', f.responseRequestedBy], ['Response', f.response], ['Closed', f.closedOn],
        ];
      case 'COC':
        return [['Date', typeof f.issueDate === 'string' ? formatDate(f.issueDate) : null], ['Order', f.orderNumber], ['Item', f.itemDescription], ['Part number', f.partNumber], ['Delivery address', f.deliveryAddress], ['Drawing', f.drawingNumber], ['Quantity', f.quantity], ['Remarks', f.remarks], ['Statement', f.statement]];
      case 'DOCUMENT':
        return [['Section', record.section ? sections.labelOf(record.section) : null], ['Revision', record.documentRevision], ['Description', f.description]];
      case 'INSPECTION_REQUEST': {
        const point = (p: unknown) => (typeof p === 'string' ? ` (${word(p)})` : '');
        const types = Array.isArray(f.inspectionTypes)
          ? (f.inspectionTypes as string[]).map((t) => (t === 'OTHER' && f.otherType ? `Other: ${String(f.otherType)}` : INSPECTION_TYPES.find((x) => x.value === t)?.label ?? word(t))).join(', ')
          : null;
        return [
          ['Requested by', `${record.createdBy.name}, ${f.requestedAs === 'QUALITY_ENGINEER' ? 'Quality Engineer' : 'Workshop Manager'}`],
          ['Operation (as per QCP)', f.operation ? `${String(f.operation)}${point(f.point)}` : null], ['Proposed date', f.proposedDate],
          ['To', f.to], ['Attention', f.attention], ['Company', f.company], ['PO number', f.poNumber],
          ['Items', Array.isArray(f.items) ? (f.items as RequestItem[]).map((x) => `${x.itemNo}  ${x.description}`).join('\n') : null],
          ['Type of inspection', types], ['Additional parties', f.additionalParties ? `${String(f.additionalParties)}${point(f.partiesPoint)}` : null],
          ['Inspection required', f.inspectionRequired], ['Contact person', f.contactPerson], ['Contact number', f.contactNumber], ['Physical address', f.physicalAddress],
        ];
      }
      case 'CYLINDER_TEST':
        return [
          ['Request for inspection', record.inspectionRequest?.number ?? null],
          ['Result', f.result === 'PASS' ? 'Pass' : f.result === 'FAIL' ? 'Fail' : Array.isArray(f.attempts) && f.attempts.length > 0 ? `Being retested: attempt ${f.attempts.length} failed` : null],
          // ADR-072: every attempt, the failed ones included.
          ['Attempts', Array.isArray(f.attempts) && f.attempts.length > 0 ? (f.attempts as TestAttempt[]).map((a) => `Attempt ${a.number}, ${a.testDate}: ${a.sheets.map((s) => `${s.serialNo} ${s.result === 'PASS' ? 'pass' : `fail${s.ncrRef ? ` (${s.ncrRef})` : ''}`}`).join(', ')}`).join('\n') : null],
          ['Items tested', Array.isArray(f.sheets) ? (f.sheets as Array<Parameters<typeof sheetOf>[0]>).map(sheetOf).map((x) => `${x.serialNo} ${x.description}, ${TEST_TYPE_LABEL[x.testType].toLowerCase()}${x.result ? `: ${x.result === 'PASS' ? 'pass' : `fail${x.ncrRef ? `, ${x.ncrRef}` : ''}`}` : ''}`).join('\n') : null],
        ];
      case 'FLOW_TEST':
        return [
          ['Request for inspection', record.inspectionRequest?.number ?? null],
          ['Result', f.result === 'PASS' ? 'Pass' : Array.isArray(f.attempts) && f.attempts.length > 0 ? `Being retested: attempt ${f.attempts.length} failed` : null],
          ['Attempts', Array.isArray(f.attempts) && f.attempts.length > 0 ? (f.attempts as TestAttempt[]).map((a) => `Attempt ${a.number}, ${a.testDate}: ${a.sheets.map((s) => `${s.serialNo} ${s.result === 'PASS' ? 'pass' : `fail${s.ncrRef ? ` (${s.ncrRef})` : ''}`}`).join(', ')}`).join('\n') : null],
          ['Items tested', Array.isArray(f.sheets) ? (f.sheets as Array<Parameters<typeof flowSheetOf>[0]>).map(flowSheetOf).map((x) => `${x.serialNo} ${x.description}${x.ratedFlow ? `, rated ${x.ratedFlow} L/min` : ''}${x.result ? `: ${x.result === 'PASS' ? 'pass' : `fail${x.ncrRef ? `, ${x.ncrRef}` : ''}`}` : ''}`).join('\n') : null],
        ];
      case 'INSPECTION_REPORT':
        return [
          ['Request for inspection', record.inspectionRequest?.number ?? null],
          ['Report', f.variant === 'EXTERNAL' ? 'External: GA drawing' : 'Internal: detailed drawing'], ['Drawing', f.drawingNumber], ['Description', f.description],
          ['Quality Engineer', f.qualityEngineer], ['Date', f.inspectionDate],
          ['Disposition', f.disposition === 'ACCEPTED' ? 'Accepted' : f.disposition === 'REJECTED' ? 'Rejected' : null],
          ['Parts', Array.isArray(f.parts) ? (f.parts as Array<{ partNo: string; name: string; features: unknown[]; disposition?: string; ncrRef?: string | null }>).map((p) => `${p.partNo}${p.name ? ` ${p.name}` : ''} (${p.features.length} row${p.features.length === 1 ? '' : 's'})${p.disposition ? `: ${p.disposition === 'ACCEPTED' ? 'accepted' : 'rejected'}${p.ncrRef ? `, ${p.ncrRef}` : ''}` : ''}`).join('\n') : null],
        ];
    }
  })();
  return (
    <dl className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
      {rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => (
        <div key={k} className={String(v).length > 60 ? 'sm:col-span-3' : ''}>
          <dt className="text-surface-500">{k}</dt>
          <dd className="whitespace-pre-line">{String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

type Acting = null | 'correct' | 'closeNcr' | 'closeReport' | 'reject' | 'answer' | 'withdraw' | 'sendBack';

/** What the Print button prints: a COC to sign, a test's blank sheet or its certificate (ADR-084, ADR-089), else the form. */
function printLabel(r: QualityRecord) {
  if (SIGNED_FORMS.includes(r.kind)) return 'Print to sign';
  if (!isTest(r.kind)) return 'Print';
  if (r.fields.certificate) return 'Print certificate to sign';
  return r.status === 'OPEN' ? 'Print blank test sheet' : 'Print results';
}

/** One record: its fields, files, its history, and what this person may do with it now. */
export function RecordDialog({ recordId, onClose, onChanged }: { recordId: string; onClose: () => void; onChanged: () => void }) {
  const { user } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const rec = useApi<QualityRecord>(`/quality-records/${encodeURIComponent(recordId)}`);
  const [acting, setActing] = useState<Acting>(null);
  // A file shown before it is saved (opened from its name), with Download there.
  const [previewing, setPreviewing] = useState<{ id: string; fileName: string } | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [effective, setEffective] = useState<'' | 'yes' | 'no'>('');
  const [satisfied, setSatisfied] = useState<'' | 'yes' | 'no'>('');
  // A disposition and NCR reference per part, as written on the signed sheet (ADR-059).
  const [dispositions, setDispositions] = useState<Array<{ disposition: string; ncrRef: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A concession row about to be approved, waiting for the confirmation (ADR-062).
  const [confirming, setConfirming] = useState<ConcessionRow | null>(null);
  // An inspection report's review or approval, waiting for the confirmation (ADR-064).
  const [signing, setSigning] = useState<null | 'REVIEW' | 'APPROVE'>(null);
  const r = rec.data;
  const can = r ? recordActions(r, user) : null;
  const indexItems = useIndexItems(r?.projectNumber ?? '');
  const files = (user?.roles ?? []).some((x) => ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'].includes(x.toUpperCase()));

  async function fileUnder(key: string) {
    setError(null);
    setBusy(true);
    try {
      await api.patch(`/quality-records/${recordId}/index-item`, { indexItemKey: key || null });
      toast.success(key ? 'Filed under the item chosen' : 'Filed by its section or kind');
      rec.reload();
      onChanged();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }
  const set = (k: string) => (e: { target: { value: string } }) => setForm((x) => ({ ...x, [k]: e.target.value }));

  async function send(body: Record<string, unknown>, message: string) {
    setError(null);
    setBusy(true);
    try {
      await api.post(`/quality-records/${recordId}/actions`, body);
      toast.success(message);
      setActing(null);
      setForm({});
      rec.reload();
      onChanged();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    if (!r) return;
    const note = form.note?.trim() || null;
    if (acting === 'correct') {
      if (!form.action?.trim()) { setError('Describe the corrective or preventive action taken.'); return; }
      void send({ action: 'CORRECT', data: { action: form.action.trim(), byWho: form.byWho || null, byWhen: form.byWhen || null, completedOn: form.completedOn || null } }, `${r.number}: corrective action recorded`);
    } else if (acting === 'closeNcr') {
      if (!effective || !satisfied) { setError('Say whether the action is effective and whether the originator is satisfied.'); return; }
      void send({ action: 'CLOSE', note, data: { effective: effective === 'yes', satisfied: satisfied === 'yes' } }, effective === 'yes' && satisfied === 'yes' ? `${r.number} closed` : `${r.number} reopened: ${effective === 'yes' ? 'the originator is not satisfied' : 'the action was not effective'}`);
    } else if (acting === 'closeReport') {
      const parts = (r.fields.parts as Array<{ partNo: string }> | undefined) ?? [];
      const missing = parts.find((_, i) => !['ACCEPTED', 'REJECTED'].includes(dispositions[i]?.disposition ?? ''));
      if (missing) { setError(`Say whether ${missing.partNo} is accepted or rejected.`); return; }
      if (!note && parts.some((_, i) => dispositions[i]!.disposition === 'REJECTED' && !dispositions[i]!.ncrRef.trim())) { setError('Give the NCR raised for each rejected part, or say what was rejected.'); return; }
      void send({ action: 'CLOSE', note, data: { parts: parts.map((_, i) => ({ disposition: dispositions[i]!.disposition, ncrRef: dispositions[i]!.ncrRef.trim() || null })) } }, `${r.number} closed`);
    } else if (acting === 'reject') {
      if (!note) { setError('Give the reasons for rejecting it.'); return; }
      void send({ action: 'REJECT', note, data: { as: can?.rejectAs } }, `${r.number} rejected`);
    } else if (acting === 'answer') {
      if (!form.response?.trim()) { setError('Give the response.'); return; }
      void send({ action: 'ANSWER', data: { response: form.response.trim() } }, `${r.number} answered`);
    } else if (acting === 'sendBack') {
      if (!note) { setError('Say what is to be measured again or corrected.'); return; }
      void send({ action: 'SEND_BACK', note }, `${r.number} sent back`);
    } else if (acting === 'withdraw') {
      if (!note) { setError('Say why it is withdrawn.'); return; }
      void send({ action: 'WITHDRAW', note }, `${r.number} withdrawn`);
    }
  }

  async function addFiles(list: FileList | null) {
    if (!list || !r) return;
    setError(null);
    setBusy(true);
    for (const file of Array.from(list)) {
      try { await uploadQualityFile(r.id, file); } catch (err) { setError(`${file.name}: ${presentError(err).message}`); }
    }
    setBusy(false);
    rec.reload();
    onChanged();
  }

  async function uploadSigned(file: File | undefined) {
    if (!file || !r) return;
    setError(null);
    setBusy(true);
    try {
      await uploadRecordSignedCopy(r.id, file);
      toast.success('Signed copy uploaded', isTest(r.kind) ? 'The signed certificate goes in the data pack, before the handwritten sheets.' : 'It takes the printed page\'s place in the data pack.');
      rec.reload();
      onChanged();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  /** ADR-084: the scan of the handwritten sheet of the attempt being entered. */
  async function uploadSheet(file: File) {
    if (!r) return;
    setError(null);
    setBusy(true);
    try {
      await uploadRecordSignedCopy(r.id, file);
      toast.success('Handwritten sheet uploaded', 'Enter its figures as written, then submit the attempt.');
      rec.reload();
      onChanged();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeFile(fileId: string, name: string) {
    setError(null);
    setBusy(true);
    try {
      await api.del(`/quality-files/${fileId}`);
      toast.success(`${name} removed`);
      rec.reload();
      onChanged();
    } catch (err) {
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open onClose={onClose} size={r && REPORT_KINDS.includes(r.kind) ? 'xl' : 'lg'} title={r ? `${r.number} · ${r.title}` : 'Record'}
      description={r ? `${KIND_LABEL[r.kind]}${r.step ? ` on step ${r.step.number} ${r.step.description}` : ''} · raised by ${r.createdBy.name}, ${formatDateTime(r.createdAt)}` : undefined}
      footer={<Button variant="ghost" onClick={onClose} disabled={busy}>Close</Button>}
    >
      {rec.error && <ErrorState error={rec.error} onRetry={rec.reload} />}
      {r && can && (
        <div className="space-y-4">
          <Badge tone={STATUS_TONE[r.status]} dot>{STATUS_LABEL[r.status]}</Badge>
          <FieldList record={r} />
          {indexItems.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="rec-dialog-index" className="text-surface-500">Data pack index item</label>
              <Select id="rec-dialog-index" className="w-64" value={r.indexItemKey ?? ''} disabled={!files || busy} onChange={(e) => void fileUnder(e.target.value)}>
                <option value="">By its section or kind</option>
                {indexItems.map((i) => <option key={i.key} value={i.key}>{i.name}</option>)}
              </Select>
            </div>
          )}

          <section aria-label="Files">
            <h3 className="text-sm font-semibold mb-1">Files</h3>
            {r.files.length === 0 && <p className="text-sm text-surface-500">No files yet.</p>}
            <ul className="divide-y divide-surface-100 text-sm">
              {r.files.map((file) => (
                <li key={file.id} className="py-1 flex flex-wrap items-center gap-2">
                  <button type="button" className="underline text-left" title="Shows the file; download it from there" onClick={() => setPreviewing(file)}>{file.fileName}</button>
                  {file.signedCopy && <Badge tone="success">{!isTest(r.kind) ? 'Signed copy' : certificateScans(r.fields, r.files).includes(file) ? 'Signed certificate' : 'Handwritten sheet'}</Badge>}
                  <span className="text-xs text-surface-500">{formatSize(file.size)} · {file.uploadedBy.name}, {formatDateTime(file.uploadedAt)}</span>
                  {can.removeFile(file.uploadedBy.id) && <Button size="sm" variant="ghost" aria-label={`Remove ${file.fileName}`} onClick={() => void removeFile(file.id, file.fileName)}>Remove</Button>}
                </li>
              ))}
            </ul>
            {can.addFiles && (
              <label className="mt-2 inline-flex items-center gap-2 text-sm">
                <span className="btn-secondary btn-sm">Add files</span>
                <input type="file" multiple accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Add files" onChange={(e) => void addFiles(e.target.files)} />
              </label>
            )}
          </section>


          {(can.print || can.uploadSigned) && (
            <div className="flex flex-wrap items-center gap-2" aria-label="Printed form">
              {can.print && <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/quality-records/${r.id}/print`, `${r.number}.pdf`).catch((e: Error) => setError(e.message))}>{printLabel(r)}</Button>}
              {can.uploadSigned && (
                <label className="inline-flex items-center">
                  <span className="btn-secondary btn-sm cursor-pointer">Upload signed copy</span>
                  <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload signed copy" disabled={busy} onChange={(e) => void uploadSigned(e.target.files?.[0])} />
                </label>
              )}
              {SIGNED_FORMS.includes(r.kind) && !r.files.some((x) => x.signedCopy) && <span className="text-xs text-surface-500">Not signed yet: the data pack shows the printed form until the signed copy is uploaded.</span>}
              {r.kind === 'CYLINDER_TEST' && can.uploadSigned && certificateScans(r.fields, r.files).length === 0 && <span className="text-xs text-surface-500">Certificate not signed yet: print it, have it signed by the Workshop Manager and the Quality Engineer, and upload the scan. The data pack waits for it.</span>}
              {r.kind === 'FLOW_TEST' && can.uploadSigned && certificateScans(r.fields, r.files).length === 0 && <span className="text-xs text-surface-500">Certificate not signed yet: print it, have it signed by the tester, the witness and Quality, and upload the scan. The data pack waits for it.</span>}
            </div>
          )}

          {r.kind === 'CYLINDER_TEST' && (
            // ADR-065, ADR-067: entered and verified on screen; ADR-084: from its handwritten sheets, then certified.
            <CylinderPanel
              key={r.updatedAt} fields={r.fields} editable={can.enterCylinder} busy={busy} files={r.files}
              onUploadSheet={can.uploadSheet ? (f) => void uploadSheet(f) : undefined} onOpenFile={(f) => setPreviewing(f)}
              canIssue={can.issueCertificate} onIssue={() => void send({ action: 'ISSUE' }, `${r.number}: pressure test certificate issued`)}
              onSave={(data) => void send({ action: 'MEASURE', data }, 'Results saved')}
              onSubmit={(data) => void send({ action: 'SUBMIT', data }, `${r.number} submitted: anything failed is tested again; once every item has passed, the certificate is issued`)}
            />
          )}

          {r.kind === 'FLOW_TEST' && (
            // ADR-089: as the pressure test, on the Water Flow Test Report Sheet.
            <FlowPanel
              key={r.updatedAt} fields={r.fields} editable={can.enterCylinder} busy={busy} files={r.files}
              onUploadSheet={can.uploadSheet ? (f) => void uploadSheet(f) : undefined} onOpenFile={(f) => setPreviewing(f)}
              canIssue={can.issueCertificate} onIssue={() => void send({ action: 'ISSUE' }, `${r.number}: flow test certificate issued`)}
              onSave={(data) => void send({ action: 'MEASURE', data }, 'Results saved')}
              onSubmit={(data) => void send({ action: 'SUBMIT', data }, `${r.number} submitted: anything failed is tested again; once every item has passed, the certificate is issued`)}
            />
          )}

          {r.kind === 'INSPECTION_REPORT' && !r.files.some((x) => x.signedCopy) && (
            // ADR-064: measured and signed on screen.
            <>
              <ReadingsPanel
                key={r.updatedAt} parts={(r.fields.parts as ReadingPart[] | undefined) ?? []} editable={can.measure} busy={busy}
                onSave={(parts) => void send({ action: 'MEASURE', data: { parts } }, 'Readings saved')}
                onSubmit={(parts) => void send({ action: 'SUBMIT', data: { parts } }, `${r.number} submitted`)}
              />
              <ReportSignatures fields={r.fields} internal={r.fields.variant !== 'EXTERNAL'} />
            </>
          )}

          {r.kind === 'INSPECTION_REQUEST' && (
            // ADR-063: the report prepared from it; the step's Quality and client clearances wait until it is closed.
            <section aria-label="Inspection report">
              <h3 className="text-sm font-semibold text-surface-900 mb-1">Reports</h3>
              <p className="text-xs text-surface-500 mb-1">It asks for: {(r.reportsAsked ?? ['INSPECTION_REPORT']).map((k) => KIND_LABEL[k].toLowerCase()).join(' and ')}.</p>
              {(r.inspectionReports ?? []).length === 0
                ? <p className="text-sm text-surface-500">{r.status === 'OPEN' ? 'Not prepared yet: the Quality Engineer prepares it from this request.' : 'None.'}</p>
                : (
                  <ul className="text-sm">
                    {(r.inspectionReports ?? []).map((x) => <li key={x.id}><span className="font-mono text-xs mr-2">{x.number}</span><span className="mr-2">{KIND_LABEL[x.kind ?? 'INSPECTION_REPORT']}</span><Badge tone={STATUS_TONE[x.status]} dot>{STATUS_LABEL[x.status]}</Badge></li>)}
                  </ul>
                )}
              {r.status === 'OPEN' && r.step && <p className="text-xs text-surface-500 mt-1">Step {r.step.number}&apos;s Quality and client clearances wait until its report is closed.</p>}
            </section>
          )}

          {r.kind === 'CONCESSION' && (
            // ADR-062: each row of the form, approved on screen.
            <section aria-label="Approvals">
              <h3 className="text-sm font-semibold text-surface-900 mb-1">Approvals</h3>
              <ul className="text-sm divide-y divide-surface-100 surface-card">
                {CONCESSION_ROWS.map((row) => {
                  const a = approvalsOf(r)[row];
                  return (
                    <li key={row} className="flex flex-wrap justify-between gap-2 px-3 py-2">
                      <span className="text-surface-700">{ROW_TITLE[row]}{row === 'REQUESTER' ? ` (${r.createdBy.name})` : ''}</span>
                      {a ? <span><span className="font-medium">{a.by}</span> <span className="text-success-700">Approved</span> <span className="text-surface-500">{formatDateTime(a.at)}</span></span>
                        : <span className="text-surface-500">{r.status === 'PENDING' ? 'Waiting' : '—'}</span>}
                    </li>
                  );
                })}
              </ul>
              {rejectionOf(r) && (
                <p className="text-sm text-danger-700 mt-2">Rejected by {rejectionOf(r)!.by} ({ROW_TITLE[rejectionOf(r)!.as]}), {formatDateTime(rejectionOf(r)!.at)}: {rejectionOf(r)!.reasons}</p>
              )}
            </section>
          )}

          {!acting && (
            <div className="flex flex-wrap gap-2 border-t border-surface-100 pt-3">
              {can.prepareKinds.map((k) => <Button key={k} size="sm" variant="primary" onClick={() => navigate(newRecordPath(r.projectNumber, { kind: k, requestId: r.id }))}>{PREPARE_LABEL[k]}</Button>)}
              {can.review && <Button size="sm" variant="primary" loading={busy} onClick={() => setSigning('REVIEW')}>Review</Button>}
              {can.approveReport && <Button size="sm" variant="primary" loading={busy} onClick={() => setSigning('APPROVE')}>Approve</Button>}
              {(can.sendBack || can.sendBackCylinder) && <Button size="sm" variant="ghost" onClick={() => setActing('sendBack')}>Send back</Button>}
              {can.closeReport && <Button size="sm" variant="primary" onClick={() => { setDispositions(((r.fields.parts as unknown[] | undefined) ?? []).map(() => ({ disposition: '', ncrRef: '' }))); setActing('closeReport'); }}>Close with disposition</Button>}
              {can.correct && <Button size="sm" variant="primary" onClick={() => setActing('correct')}>Record corrective action</Button>}
              {can.closeNcr && <Button size="sm" variant="primary" onClick={() => setActing('closeNcr')}>Close NCR</Button>}
              {can.approveRows.map((row) => <Button key={row} size="sm" variant="primary" loading={busy} onClick={() => setConfirming(row)}>{ROW_ACTION[row]}</Button>)}
              {can.rejectAs && <Button size="sm" variant="danger" onClick={() => setActing('reject')}>Reject</Button>}
              {can.answer && <Button size="sm" variant="primary" onClick={() => setActing('answer')}>Answer</Button>}
              {can.closeQuery && <Button size="sm" variant="primary" loading={busy} onClick={() => void send({ action: 'CLOSE' }, `${r.number} closed`)}>Close query</Button>}
              {can.withdraw && <Button size="sm" variant="ghost" onClick={() => setActing('withdraw')}>Withdraw</Button>}
            </div>
          )}

          {previewing && <FilePreview key={previewing.id} file={previewing} load={() => fetchQualityFile(previewing.id)} onClose={() => setPreviewing(null)} />}

          {confirming && (
            <ConfirmDialog
              open onClose={() => setConfirming(null)} loading={busy}
              onConfirm={() => { const row = confirming; setConfirming(null); void send({ action: 'APPROVE', data: { as: row } }, row === 'RELEASE' ? `${r.number} released: approved` : `${r.number} approved as ${ROW_TITLE[row]}`); }}
              title={`${ROW_ACTION[confirming]}?`}
              description={confirming === 'RELEASE' ? 'Releasing approves the concession. Your name and today\'s date go on the form.' : 'Your name, "Approved" and today\'s date go on the form, in this row. Once anyone has approved it, the concession no longer changes.'}
              confirmLabel={ROW_ACTION[confirming]}
            />
          )}

          {signing && (
            <ConfirmDialog
              open onClose={() => setSigning(null)} loading={busy}
              onConfirm={() => { const step = signing; setSigning(null); void send({ action: step }, step === 'REVIEW' ? `${r.number} reviewed` : `${r.number} approved`); }}
              title={signing === 'REVIEW' ? 'Review this report?' : 'Approve this report?'}
              description={signing === 'REVIEW' ? 'Your name, "Approved" and today\'s date go in the Reviewed by row.' : 'Your name, "Approved" and today\'s date go in the Approved by row. The report is done, and its request for inspection closes.'}
              confirmLabel={signing === 'REVIEW' ? 'Review' : 'Approve'}
            />
          )}

          {acting && (
            <section className="space-y-3 border-t border-surface-100 pt-3" aria-label="Action">
              {acting === 'correct' && (
                <>
                  <Field label="Preventive or corrective action" htmlFor="act-action" required><Textarea id="act-action" rows={3} maxLength={4000} value={form.action ?? ''} onChange={set('action')} /></Field>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <Field label="By who" htmlFor="act-who"><Input id="act-who" maxLength={200} value={form.byWho ?? ''} onChange={set('byWho')} /></Field>
                    <Field label="By when" htmlFor="act-when"><Input id="act-when" type="date" value={form.byWhen ?? ''} onChange={set('byWhen')} /></Field>
                    <Field label="Date completed" htmlFor="act-done"><Input id="act-done" type="date" value={form.completedOn ?? ''} onChange={set('completedOn')} /></Field>
                  </div>
                </>
              )}
              {acting === 'closeNcr' && (
                <>
                  <Field label="Is the corrective or preventive action effective?" htmlFor="act-eff" required>
                    <Select id="act-eff" value={effective} onChange={(e) => setEffective(e.target.value as '' | 'yes' | 'no')}>
                      <option value="">Choose…</option><option value="yes">Yes</option><option value="no">No: send it back to be corrected</option>
                    </Select>
                  </Field>
                  <Field label="Is the originator satisfied with the action?" htmlFor="act-sat" required>
                    <Select id="act-sat" value={satisfied} onChange={(e) => setSatisfied(e.target.value as '' | 'yes' | 'no')}>
                      <option value="">Choose…</option><option value="yes">Yes</option><option value="no">No</option>
                    </Select>
                  </Field>
                  <Field label="Comments" htmlFor="act-note"><Textarea id="act-note" rows={2} maxLength={2000} value={form.note ?? ''} onChange={set('note')} /></Field>
                </>
              )}
              {acting === 'closeReport' && (
                <>
                  <p className="text-sm text-surface-600">Each part&apos;s disposition, as written on the signed sheet.</p>
                  <table className="w-full text-sm" aria-label="Disposition of each part">
                    <thead className="text-left text-surface-600"><tr><th className="py-1">Part No.</th><th className="py-1">Disposition</th><th className="py-1">If rejected: NCR No.</th></tr></thead>
                    <tbody>
                      {((r.fields.parts as Array<{ partNo: string; name: string }> | undefined) ?? []).map((p, i) => (
                        <tr key={i} className="align-top">
                          <td className="py-1 pr-2">{p.partNo}{p.name && <span className="block text-xs text-surface-500">{p.name}</span>}</td>
                          <td className="py-1 pr-2">
                            <Select aria-label={`Disposition of ${p.partNo}`} value={dispositions[i]?.disposition ?? ''} onChange={(e) => setDispositions((all) => all.map((d, j) => (j === i ? { ...d, disposition: e.target.value } : d)))}>
                              <option value="">Choose…</option><option value="ACCEPTED">Accept</option><option value="REJECTED">Reject</option>
                            </Select>
                          </td>
                          <td className="py-1">
                            <Input aria-label={`NCR No. for ${p.partNo}`} maxLength={100} disabled={dispositions[i]?.disposition !== 'REJECTED'} value={dispositions[i]?.ncrRef ?? ''} onChange={(e) => setDispositions((all) => all.map((d, j) => (j === i ? { ...d, ncrRef: e.target.value } : d)))} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Field label="Note" htmlFor="act-note" help="What was rejected, if no NCR is given.">
                    <Textarea id="act-note" rows={2} maxLength={2000} value={form.note ?? ''} onChange={set('note')} />
                  </Field>
                </>
              )}
              {acting === 'answer' && (
                <Field label="Response" htmlFor="act-resp" required><Textarea id="act-resp" rows={3} maxLength={4000} value={form.response ?? ''} onChange={set('response')} /></Field>
              )}
              {(acting === 'reject' || acting === 'withdraw' || acting === 'sendBack') && (
                <Field label={acting === 'reject' ? `Reasons for rejecting it, as ${can?.rejectAs ? ROW_TITLE[can.rejectAs] : ''}` : acting === 'sendBack' ? 'What is to be measured again or corrected' : 'Why it is withdrawn'} htmlFor="act-reason" required>
                  <Textarea id="act-reason" rows={2} maxLength={2000} value={form.note ?? ''} onChange={set('note')} />
                </Field>
              )}
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => { setActing(null); setError(null); }} disabled={busy}>Cancel</Button>
                <Button size="sm" variant={acting === 'reject' || acting === 'withdraw' ? 'danger' : 'primary'} loading={busy} onClick={submit}>
                  {{ correct: 'Save action', closeNcr: 'Close NCR', closeReport: 'Close report', reject: 'Reject', answer: 'Send answer', withdraw: 'Withdraw', sendBack: 'Send back' }[acting]}
                </Button>
              </div>
            </section>
          )}

          <section aria-label="History">
            <h3 className="text-sm font-semibold mb-1">History</h3>
            <ul className="text-sm space-y-1">
              {r.events.map((e) => (
                <li key={e.id}><span className="font-medium">{eventLabel(e.action, e.data)}</span> by {e.actor.name}, {formatDateTime(e.at)}{e.note && <span className="block text-surface-600">{e.note}</span>}</li>
              ))}
            </ul>
          </section>
          {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  );
}

/** Records waiting on the Quality Engineer: concessions to sign and decide, queries to answer or close, NCRs to close. */
export function RecordsWaiting({ onOpen }: { onOpen: (r: WaitingRecord) => void }) {
  const waiting = useApi<WaitingRecord[]>('/quality-records/waiting');
  const columns: DataTableColumn<WaitingRecord>[] = [
    { key: 'project', header: 'Project', render: (w) => <span><span className="font-medium">{w.projectNumber}</span>{w.projectName && <span className="text-surface-500"> · {w.projectName}</span>}</span> },
    { key: 'record', header: 'Record', render: (w) => <span><span className="font-mono text-xs mr-2">{w.number}</span>{w.title}</span> },
    { key: 'kind', header: 'Kind', width: '8rem', render: (w) => KIND_SHORT[w.kind] },
    { key: 'for', header: 'Waiting for', width: '12rem', render: (w) => w.waitingFor },
  ];
  return (
    <>
      {waiting.error && !waiting.stale && <ErrorState error={waiting.error} onRetry={waiting.reload} />}
      {(!waiting.error || waiting.stale) && (
        <DataTable
          ariaLabel="Records to decide" isLoading={waiting.loading} rowKey={(w) => w.id} rows={waiting.data ?? []} columns={columns} onRowClick={onOpen}
          emptyState={<EmptyState title="No records waiting for you" />}
        />
      )}
    </>
  );
}
