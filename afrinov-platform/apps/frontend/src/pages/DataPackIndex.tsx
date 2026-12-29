// The data pack index (ADR-053): the editor of a project's index and the page
// its draft is edited on. Each index starts from a built-in default list, not
// edited in the app. A project's index is shown and signed on the Data pack tab
// (DataPack.tsx).
import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { useAuth } from '../auth';
import { usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Input } from '../components/Field';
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
import { useIdempotencyKey } from '../lib/idempotency';
import { resumePath } from '../lib/recordDraft';
import { fetchQualityFile } from '../api/qualityFile';
import { FilePreview } from '../components/FilePreview';
import type { DocumentSection } from '../lib/qualityRecords';
import { qualityRoles } from '../lib/quality';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { FORM_KINDS, itemOf, kindsInWords, placeRecords, unplacedKinds, type PlacingItem, type PlacingRecord } from '../lib/dataPackIndex';

export interface IndexItem {
  key?: string | null;
  name: string;
  fixed: 'INDEX' | 'QCP' | null;
  applicable?: boolean;
  defaultSection: DocumentSection | null;
  defaultKinds: string[];
}

/** The index's approval row: Afrinov Quality alone signs it off (ADR-077, amending ADR-071). */
export type IndexParty = 'QUALITY';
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
  /** ADR-077: Afrinov Quality's sign-off in the system, which signs the index, and how it was signed. */
  signOffs?: Partial<Record<IndexParty, IndexSignOff>>;
  signedIn?: 'SYSTEM' | 'PAPER' | null;
}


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
export function IndexItemsEditor({ initial, withApplicable, saving, onCancel, onSave, asPage = false, records, recordHref, startWithNew = false }: {
  initial: IndexItem[]; withApplicable: boolean; saving: boolean; onCancel: () => void;
  /** The items, and where the item it was opened to add now stands (null if taken out again). */
  onSave: (items: IndexItem[], newAt: number | null) => void;
  /** ADR-082: opened from a record to add an item, which starts below the others, ready to name. */
  startWithNew?: boolean;
  /** ADR-082: the project's records, to show what each item holds as it is edited. */
  records?: PlacingRecord[];
  /** Where a filed record opens: in a new tab, so the edits on this page are kept. */
  recordHref?: (id: string) => string;
  /** On its own page: a card, Save kept in view, and a warning before changes are lost. */
  asPage?: boolean;
}) {
  const [rows, setRows] = useState<Row[]>(() => toRows(startWithNew ? [...initial, blankItem()] : initial));
  const [newRow] = useState<number | null>(() => (startWithNew ? rows.at(-1)!.rowKey : null));
  // A filed record with a single file is shown as that file, here, before anyone saves it.
  const [previewing, setPreviewing] = useState<PlacingRecord | null>(null);
  // The rows there before: the item added for a record is the last row not among them, the one opened with or one
  // added in its place.
  const [startKeys] = useState(() => new Set(rows.filter((r) => r.rowKey !== newRow).map((r) => r.rowKey)));
  // ADR-082: what an item takes automatically is shown as a line, not edited here.
  const sections = useDocumentSections();
  const placed = records ? placeRecords(rows, records) : null;
  const unplaced = unplacedKinds(rows);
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
            <Input className="col-span-11 sm:col-span-5" aria-label={`Item ${i + 1} description`} maxLength={200} autoFocus={r.rowKey === newRow} value={r.name} onChange={(e) => set(i, { name: e.target.value })} />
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
              <div className="col-span-11 col-start-2 space-y-1 text-xs text-surface-600">
                <p>
                  Goes here automatically:{' '}
                  <span className="font-medium text-surface-800">{automatic(r, rows, sections.labelOf)}</span>
                </p>
                {placed && (
                  <p aria-label={`Item ${i + 1} filed`}>
                    {withApplicable && r.applicable === false
                      ? 'Not applicable: nothing under it goes in the pack.'
                      : placed.get(r)!.length > 0
                        ? <>Filed:{' '}{placed.get(r)!.map((x, n) => (
                          <span key={x.id}>{n > 0 && '; '}{recordHref && x.files === 1
                            ? <button type="button" className="btn-link" title="Shows its file; download it from there" onClick={() => setPreviewing(x)}>{x.number} {x.title}</button>
                            : recordHref
                            ? <Link to={recordHref(x.id)} target="_blank" rel="noreferrer" className="btn-link" title="Opens the record in a new tab">{x.number} {x.title}</Link>
                            : <span className="text-surface-800">{x.number} {x.title}</span>}</span>
                        ))}</>
                        : 'Nothing filed yet.'}
                  </p>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
      {unplaced.length > 0 && (
        <Alert tone="warning" title={`${kindsInWords(unplaced)} ${unplaced.length === 1 ? 'has' : 'have'} no item on this index`}>
          A record of {unplaced.length === 1 ? 'this kind' : 'these kinds'} would be left out of the data pack. It goes in only if filed under an item by hand, from the record.
        </Alert>
      )}
      <Button size="sm" variant="secondary" leadingIcon={<Icon.Plus size={12} />} onClick={() => setRows((all) => [...all, ...toRows([blankItem()])])}>Add item</Button>
    </div>
      <div className={asPage
        ? 'flex justify-end gap-2 border-t border-surface-200 bg-surface-50 px-4 sm:px-6 py-3 rounded-b-lg sticky bottom-0'
        : 'flex justify-end gap-2 pt-2 mt-2 border-t border-surface-200'}>
        <Button variant="ghost" onClick={cancel} disabled={saving}>Cancel</Button>
        <Button variant="primary" loading={saving} onClick={() => { let at = -1; if (startWithNew) rows.forEach((r, j) => { if (!startKeys.has(r.rowKey)) at = j; }); onSave(items(), at >= 0 ? at : null); }}>Save index</Button>
      </div>
      {previewing && <FilePreview key={previewing.id} file={{ fileName: `${previewing.number} ${previewing.title}` }} load={() => singleFile(previewing.id)} onClose={() => setPreviewing(null)} />}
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

/** A record's only file, as filed: found on the record, then fetched. */
async function singleFile(recordId: string): Promise<{ blob: Blob; fileName: string }> {
  const r = await api.get<{ files: Array<{ id: string; fileName: string }> }>(`/quality-records/${encodeURIComponent(recordId)}`);
  const file = r.files[0];
  // Domain wording, shown as written (INVALID_STATE passes the client's check): the file went after the list loaded.
  if (!file) throw { code: 'INVALID_STATE', message: 'The record has no file now: open it from the Records tab.' };
  return { blob: await fetchQualityFile(file.id), fileName: file.fileName };
}

const blankItem = (): IndexItem => ({ name: '', fixed: null, applicable: true, defaultSection: null, defaultKinds: [] });

/**
 * What an item takes automatically, in words: its documents' section and the forms the pack places under it, as
 * itemOf places them (an inspection report or pressure test with the section it falls back to on an older index).
 */
function automatic<T extends PlacingItem>(r: T, all: T[], labelOf: (code: string | null | undefined) => string): string {
  if (r.applicable === false) return 'nothing while it is not applicable';
  const forms = FORM_KINDS.filter((k) => itemOf(all, { kind: k.value, section: null, indexItemKey: null }) === r).map((k) => k.label);
  const parts = [...(r.defaultSection ? [`documents in ${labelOf(r.defaultSection)}`] : []), ...forms];
  return parts.length ? parts.join(', ') : 'nothing: only what is filed under it by name';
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
  const [params] = useSearchParams();
  const toast = useToast();
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const enc = encodeURIComponent(projectNumber);
  // ADR-082: opened from a new record to add an item; saving, or cancelling, goes back to the record.
  const forRecord = params.get('add') === '1' && params.get('from') === 'record';
  const back = `/quality/${enc}?tab=pack`;
  const reviseKey = useIdempotencyKey('data-pack-index-revise');
  const indexes = useApi<ProjectIndexes>(`/projects/${enc}/data-pack-index`);
  const records = useApi<PlacingRecord[]>(`/projects/${enc}/quality-records`);
  const [saving, setSaving] = useState(false);
  // ADR-094: the Director stands in for the Quality Engineer.
  const isQe = qualityRoles(user?.roles).includes('QUALITY_ENGINEER');

  if (!isQe || !hasPermission('quality:manage')) {
    return <NoAccess title="Edit index" action="edit the data pack index" section={{ label: projectNumber, to: back }} />;
  }
  const draft = indexes.data?.draft ?? null;
  // A signed index with no draft is edited for a record as its next revision, started only when saved.
  const signed = forRecord && !draft ? indexes.data?.signed ?? null : null;
  const editing = draft ?? signed;

  async function save(items: IndexItem[], newAt: number | null) {
    if (!editing) return;
    setSaving(true);
    try {
      let target = draft;
      if (!target) {
        // Keyed by the signed revision: a retry after a failed save replays the revision rather than starting another.
        target = await api.post<DataPackIndex>(`/data-pack-indexes/${signed!.id}/revisions`, {}, { idempotencyKey: reviseKey.keyFor({ id: signed!.id }) });
      }
      const saved = await api.patch<DataPackIndex>(`/data-pack-indexes/${target.id}`, { items });
      reviseKey.confirm();
      if (forRecord) {
        const added = newAt !== null ? saved.items[newAt] : undefined;
        toast.success(draft ? 'Index saved' : `Rev ${target.revision} of the index started`, added ? `${added.name} added: your record is filed under it.` : 'Back to your record.');
        navigate(resumePath(projectNumber, added?.key));
      } else {
        toast.success('Index saved', 'Print it for signing once it is right.');
        navigate(back);
      }
    } catch (err) {
      reviseKey.resolve(err);
      toast.error('Index not saved', presentError(err).message);
      setSaving(false);
    }
  }
  const leave = () => navigate(forRecord ? resumePath(projectNumber) : back);

  return (
    <div>
      <PageHeader
        title={draft ? `Edit ${draft.number} Rev ${draft.revision}` : signed ? `Edit ${signed.number}: Rev ${signed.revision + 1}` : 'Edit index'}
        description="Rename, add, reorder and mark items applicable for this job. Records filed under an item stay with it."
        breadcrumb={[{ label: 'Quality Control', to: '/quality' }, { label: projectNumber, to: `/quality/${enc}` }, { label: 'Data pack', to: back }, { label: 'Edit index' }]}
      />
      {indexes.error && <ErrorState error={indexes.error} onRetry={indexes.reload} />}
      {indexes.loading && !indexes.data && <Skeleton h={300} />}
      {forRecord && editing && (
        <Alert tone="info" title="Add the item your record goes under" className="max-w-3xl mb-3">
          Name it. Saving takes you back to your record with the item chosen{signed ? `, and starts Rev ${signed.revision + 1}, which is signed again; Rev ${signed.revision} stays in force until then` : ''}.
        </Alert>
      )}
      {indexes.data && !editing && (
        <Alert tone="info" title="No draft index to edit" className="max-w-2xl">
          A signed index changes by a new revision, started on the Data pack tab. <Link to={back} className="btn-link">Back to the data pack</Link>
        </Alert>
      )}
      {editing && <IndexItemsEditor asPage initial={editing.items} withApplicable startWithNew={forRecord} records={records.data ?? undefined} recordHref={(id) => `/quality/${enc}?tab=records&record=${encodeURIComponent(id)}`} saving={saving} onCancel={leave} onSave={(items, newAt) => void save(items, newAt)} />}
    </div>
  );
}
