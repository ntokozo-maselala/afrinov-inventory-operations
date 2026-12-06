// The data pack index (ADR-053): the editor of a project's index and the page
// its draft is edited on. Each index starts from a built-in default list, not
// edited in the app. A project's index is shown and signed on the Data pack tab
// (DataPack.tsx).
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useAuth } from '../auth';
import { usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Input, Select } from '../components/Field';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { NoAccess } from '../components/NoAccess';
import { PageHeader } from '../components/PageHeader';
import { Skeleton } from '../components/Skeleton';
import { Alert } from '../components/Alert';
import { ErrorState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { presentError } from '../lib/errorPresentation';
import { SECTIONS, type DocumentSection } from '../lib/qualityRecords';

export interface IndexItem {
  key?: string | null;
  name: string;
  fixed: 'INDEX' | 'QCP' | null;
  applicable?: boolean;
  defaultSection: DocumentSection | null;
  defaultKinds: string[];
}

/** The index's approval rows (ADR-070): Afrinov Quality signs off first, then Afrinov Workshop. */
export type IndexParty = 'QUALITY' | 'WORKSHOP';
export interface IndexSignOff { by: { id: string; name: string }; role: string; roleLabel: string; initialAndSurname: string; at: string; remark: string | null }

/** GET /projects/:projectNumber/data-pack-index, a revision. */
export interface DataPackIndex {
  id: string;
  number: string;
  revision: number;
  status: 'DRAFT' | 'SIGNED' | 'SUPERSEDED';
  items: Required<IndexItem>[];
  createdBy: { id: string; name: string };
  signedCopy: { fileName: string; contentType: string; size: number; uploadedBy: { name: string } | null; uploadedAt: string } | null;
  /** ADR-070: the sign-offs given in the system, how it was signed, and the latest send-back while Quality hasn't signed off again. */
  signOffs?: Partial<Record<IndexParty, IndexSignOff>>;
  signedIn?: 'SYSTEM' | 'PAPER' | null;
  sentBack?: { note: string; by: { id: string; name: string } | null; at: string } | null;
}

const FORMS = [
  { value: 'NCR', label: 'NCRs' }, { value: 'CONCESSION', label: 'Concessions' },
  { value: 'TECHNICAL_QUERY', label: 'Technical queries' }, { value: 'COC', label: 'COCs' }, { value: 'INSPECTION_REPORT', label: 'Inspection reports' }, { value: 'CYLINDER_TEST', label: 'Pressure tests' },
] as const;

interface Row extends IndexItem { rowKey: number }
let nextRow = 1;
const toRows = (items: IndexItem[]): Row[] => items.map((i) => ({ ...i, rowKey: nextRow++ }));

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const out = [...list];
  const [it] = out.splice(from, 1);
  out.splice(to, 0, it!);
  return out;
}

/**
 * The items, in order: each described, applicable or not (not for the template), and the documents (by section) and
 * forms filed under it by default. The Index and QCP items stay, always applicable.
 */
export function IndexItemsEditor({ initial, withApplicable, saving, onCancel, onSave, asPage = false }: {
  initial: IndexItem[]; withApplicable: boolean; saving: boolean; onCancel: () => void; onSave: (items: IndexItem[]) => void;
  /** On its own page: a card, Save kept in view, and a warning before changes are lost. */
  asPage?: boolean;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(initial));
  const [start] = useState(() => JSON.stringify(initial));
  const [discarding, setDiscarding] = useState(false);
  // Where a link clicked with changes unsaved was going: followed once the person discards them.
  const [leavingTo, setLeavingTo] = useState<string | null>(null);
  const navigate = useNavigate();
  const set = (i: number, change: Partial<IndexItem>) => setRows((all) => all.map((r, j) => (j === i ? { ...r, ...change } : r)));
  const items = (): IndexItem[] => rows.map(({ rowKey: _rowKey, ...item }) => item);
  const dirty = asPage && JSON.stringify(items()) !== start;
  useLeaveGuard(dirty, setLeavingTo);
  const cancel = () => (dirty ? setDiscarding(true) : onCancel());
  return (
    <div className={asPage ? 'surface-card' : undefined}>
    <div className={asPage ? 'space-y-2 p-4 sm:p-6' : 'space-y-2'}>
      <ol className="space-y-2">
        {rows.map((r, i) => (
          <li key={r.rowKey} className="grid grid-cols-12 gap-2 items-center border-t border-surface-100 pt-2" aria-label={`Item ${i + 1}`}>
            <span className="col-span-1 text-num text-surface-500">{i + 1}.</span>
            <Input className="col-span-11 sm:col-span-5" aria-label={`Item ${i + 1} description`} maxLength={200} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
            {withApplicable && (
              <label className="col-span-6 sm:col-span-2 flex items-center gap-1 text-sm">
                <input type="checkbox" className="h-4 w-4" aria-label={`Item ${i + 1} applicable`} checked={r.fixed ? true : r.applicable !== false} disabled={!!r.fixed} onChange={(e) => set(i, { applicable: e.target.checked })} />
                Applicable
              </label>
            )}
            <div className={`col-span-12 ${withApplicable ? 'sm:col-span-4' : 'sm:col-span-6'} flex justify-end gap-1`}>
              <Button size="sm" variant="ghost" aria-label={`Move item ${i + 1} up`} disabled={i === 0} onClick={() => setRows((all) => move(all, i, i - 1))}>↑</Button>
              <Button size="sm" variant="ghost" aria-label={`Move item ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => setRows((all) => move(all, i, i + 1))}>↓</Button>
              {!r.fixed && <Button size="sm" variant="ghost" aria-label={`Remove item ${i + 1}`} onClick={() => setRows((all) => all.filter((_, j) => j !== i))}><Icon.X size={12} /></Button>}
            </div>
            {r.fixed ? (
              <p className="col-span-11 col-start-2 text-xs text-surface-500">{r.fixed === 'INDEX' ? 'The index itself' : 'The Quality Control Plan with its signatures'}: always in the pack.</p>
            ) : (
              <div className="col-span-11 col-start-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-surface-600">
                <span>Takes by default:</span>
                <Select aria-label={`Item ${i + 1} documents`} className="w-56" value={r.defaultSection ?? ''} onChange={(e) => set(i, { defaultSection: (e.target.value || null) as DocumentSection | null })}>
                  <option value="">No documents</option>
                  {SECTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </Select>
                {FORMS.map((f) => (
                  <label key={f.value} className="flex items-center gap-1">
                    <input type="checkbox" className="h-3.5 w-3.5" checked={r.defaultKinds.includes(f.value)} onChange={(e) => set(i, { defaultKinds: e.target.checked ? [...r.defaultKinds, f.value] : r.defaultKinds.filter((k) => k !== f.value) })} />
                    {f.label}
                  </label>
                ))}
              </div>
            )}
          </li>
        ))}
      </ol>
      <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />} onClick={() => setRows((all) => [...all, ...toRows([{ name: '', fixed: null, applicable: true, defaultSection: null, defaultKinds: [] }])])}>Add item</Button>
    </div>
      <div className={asPage
        ? 'flex justify-end gap-2 border-t border-surface-200 bg-surface-50 px-4 sm:px-6 py-3 rounded-b-lg sticky bottom-0'
        : 'flex justify-end gap-2 pt-2 mt-2 border-t border-surface-200'}>
        <Button variant="ghost" onClick={cancel} disabled={saving}>Cancel</Button>
        <Button variant="primary" loading={saving} onClick={() => onSave(items())}>Save index</Button>
      </div>
      {asPage && (
        <ConfirmDialog
          open={discarding || leavingTo !== null} onClose={() => { setDiscarding(false); setLeavingTo(null); }}
          onConfirm={() => { const to = leavingTo; setDiscarding(false); setLeavingTo(null); if (to) navigate(to); else onCancel(); }}
          title="Discard changes to the index?" description="What you have changed is not saved." confirmLabel="Discard" cancelLabel="Keep editing" destructive
        />
      )}
    </div>
  );
}

/** GET /projects/:projectNumber/data-pack-index: the index in use and its draft, if any. */
interface ProjectIndexes { number: string; signed: DataPackIndex | null; draft: DataPackIndex | null }

/**
 * A project's draft index, edited on its own page opened from the Data pack tab. Only a draft is edited (a signed
 * index changes by a revision), and by the Quality Engineer, as the server asks.
 */
export function EditDataPackIndex() {
  const { projectNumber = '' } = useParams<{ projectNumber: string }>();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const enc = encodeURIComponent(projectNumber);
  const back = `/quality/${enc}?tab=pack`;
  const indexes = useApi<ProjectIndexes>(`/projects/${enc}/data-pack-index`);
  const [saving, setSaving] = useState(false);
  const isQe = (user?.roles ?? []).some((r) => r.toUpperCase() === 'QUALITY_ENGINEER');

  if (!isQe || !hasPermission('quality:manage')) {
    return <NoAccess title="Edit index" action="edit the data pack index" section={{ label: projectNumber, to: back }} />;
  }
  const draft = indexes.data?.draft ?? null;

  async function save(items: IndexItem[]) {
    if (!draft) return;
    setSaving(true);
    try {
      await api.patch(`/data-pack-indexes/${draft.id}`, { items });
      toast.success('Index saved', 'Print it for signing once it is right.');
      navigate(back);
    } catch (err) {
      toast.error('Index not saved', presentError(err).message);
      setSaving(false);
    }
  }

  return (
    <div>
      <PageHeader
        title={draft ? `Edit ${draft.number} Rev ${draft.revision}` : 'Edit index'}
        description="Rename, add, reorder and mark items applicable for this job. Records filed under an item stay with it."
        breadcrumb={[{ label: 'Quality Control', to: '/quality' }, { label: projectNumber, to: `/quality/${enc}` }, { label: 'Data pack', to: back }, { label: 'Edit index' }]}
      />
      {indexes.error && <ErrorState error={indexes.error} onRetry={indexes.reload} />}
      {indexes.loading && !indexes.data && <Skeleton h={300} />}
      {indexes.data && !draft && (
        <Alert tone="info" title="No draft index to edit" className="max-w-2xl">
          A signed index changes by a new revision, started on the Data pack tab. <Link to={back} className="btn-link">Back to the data pack</Link>
        </Alert>
      )}
      {draft && <IndexItemsEditor asPage initial={draft.items} withApplicable saving={saving} onCancel={() => navigate(back)} onSave={(items) => void save(items)} />}
    </div>
  );
}
