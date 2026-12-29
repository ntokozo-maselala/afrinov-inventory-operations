// A project's data pack (ADR-052) and its index (ADR-053). The index says what
// the pack holds: drafted from the default, edited for the job, and signed off
// in the system by a Quality Engineer alone, as Afrinov Quality, which signs it
// (ADR-071, ADR-077). For a client who asks, it is still printed, signed and
// stamped, and the scan uploaded. The pack follows the index in use; the Quality Engineer generates
// a version (gaps don't stop a draft) and approves the latest one once nothing
// is missing and the index is signed. Everyone who sees the plan can download.
// The server decides every rule.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useAuth } from '../auth';
import { usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Alert } from '../components/Alert';
import { Field, Textarea } from '../components/Field';
import { Modal } from '../components/Modal';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { downloadDataPack, downloadFrom, uploadSignedIndex } from '../api/qualityFile';
import { errorToast } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { formatDateTime } from '../lib/format';
import { formatSize } from '../lib/backups';
import { kindsInWords } from '../lib/dataPackIndex';
import { qualityRoles } from '../lib/quality';
import type { DataPackIndex } from './DataPackIndex';

export interface PackVersion {
  id: string;
  version: number;
  status: 'DRAFT' | 'APPROVED' | 'SUPERSEDED';
  pageCount: number;
  size: number;
  gaps: string[];
  index: { revision: number; signed: boolean } | null;
  generatedBy: { id: string; name: string };
  generatedAt: string;
  approvedBy: { id: string; name: string } | null;
  approvedAt: string | null;
}

/** GET /projects/:projectNumber/data-pack */
export interface PackOverview {
  projectNumber: string;
  number: string;
  hasPlan: boolean;
  index: { id: string; number: string; revision: number; status: 'DRAFT' | 'SIGNED' } | null;
  items: Array<{ key: string; name: string; fixed: string | null; applicable: boolean; records: Array<{ id: string; number: string; title: string; kind: string; files: number }> }>;
  outside: Array<{ id: string; number: string; title: string; kind: string }>;
  /** ADR-082: the kinds of form no applicable item takes. */
  unplaced?: string[];
  gaps: string[];
  packs: PackVersion[];
}

/** GET /projects/:projectNumber/data-pack-index */
interface ProjectIndexes { number: string; signed: DataPackIndex | null; draft: DataPackIndex | null; revisions: Array<{ id: string; revision: number; status: string; signedAt: string | null }> }

const STATUS_TONE = { DRAFT: 'warning', APPROVED: 'success', SUPERSEDED: 'neutral' } as const;
const STATUS_LABEL = { DRAFT: 'Draft', APPROVED: 'Approved', SUPERSEDED: 'Superseded' } as const;

export function DataPackPanel({ projectNumber, closed, onOpenRecord, refresh = 0 }: {
  projectNumber: string; closed: boolean;
  /** Opens a filed record, over this tab. */
  onOpenRecord?: (id: string) => void;
  /** Raised when a record opened from here has changed: the pack and its index are read again. */
  refresh?: number;
}) {
  const enc = encodeURIComponent(projectNumber);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const toast = useToast();
  const navigate = useNavigate();
  const overview = useApi<PackOverview>(`/projects/${enc}/data-pack`);
  const indexes = useApi<ProjectIndexes>(`/projects/${enc}/data-pack-index`);
  // Drafting, signing, generating and approving: the Quality Engineer's role, as the server asks.
  // ADR-094: the Director stands in for the Quality Engineer.
  const isQe = qualityRoles(user?.roles).includes('QUALITY_ENGINEER');
  const canManage = isQe && hasPermission('quality:manage') && !closed;
  // ADR-077: the Quality Engineer alone signs the index off, as Afrinov Quality.
  const [signing, setSigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [approving, setApproving] = useState<PackVersion | null>(null);
  const packKey = useIdempotencyKey('data-pack-generate');
  const indexKey = useIdempotencyKey('data-pack-index-create');
  const reviseKey = useIdempotencyKey('data-pack-index-revise');
  const o = overview.data;
  // A hard failure of the index's request (a permission lost, say) shows its error only, never the copy kept from before.
  const indexFailed = !!indexes.error && !indexes.stale;
  const idx = indexFailed ? null : indexes.data;
  const current = idx?.draft ?? idx?.signed ?? null;
  const signOffs = current?.signOffs ?? {};
  const quality = signOffs.QUALITY;
  const reload = () => { overview.reload(); indexes.reload(); };
  // Reloads when a record changes while the panel is open; a panel opened later already loads it fresh.
  const refreshSeen = useRef(refresh);
  useEffect(() => {
    if (refresh === refreshSeen.current) return;
    refreshSeen.current = refresh;
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh]);

  /** Runs an action; true once it succeeded, so a dialog stays open, with what was typed, when it fails. */
  async function act(fn: () => Promise<unknown>, done: string, key?: ReturnType<typeof useIdempotencyKey>): Promise<boolean> {
    setBusy(true);
    try {
      await fn();
      key?.confirm();
      toast.success(done);
      reload();
      return true;
    } catch (err) {
      key?.resolve(err);
      const t = errorToast(err);
      toast.error(t.title, t.description);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function uploadSigned(file: File | undefined) {
    if (!file || !current) return;
    await act(() => uploadSignedIndex(current.id, file), `Index Rev ${current.revision} signed`);
  }

  async function signOff(remark: string | null) {
    if (!current) return;
    if (await act(() => api.post(`/data-pack-indexes/${current.id}/sign-offs`, { party: 'QUALITY', remark }), `Index Rev ${current.revision} signed`)) setSigning(false);
  }

  if (overview.error && !overview.stale) return <ErrorState error={overview.error} onRetry={overview.reload} />;
  if (!o) return null;
  const latest = o.packs[0];
  // ADR-083: a draft index is signed off only once every applicable item has something filed under it.
  const unfilled = current?.status === 'DRAFT' && o.index?.id === current.id ? o.items.filter((i) => !i.fixed && i.applicable && i.records.length === 0).map((i) => i.name) : [];
  const waitsForRecords = unfilled.length > 0;
  // ADR-083: generated only once nothing is missing; the version is then reviewed and approved.
  const canGenerate = o.hasPlan && !!current && o.gaps.length === 0;
  const columns: DataTableColumn<PackVersion>[] = [
    { key: 'version', header: 'Version', width: '6rem', render: (p) => <span className="text-num font-medium">v{p.version}</span> },
    { key: 'status', header: 'Status', width: '8rem', render: (p) => <Badge tone={STATUS_TONE[p.status]} dot>{STATUS_LABEL[p.status]}</Badge> },
    { key: 'index', header: 'Index', width: '9rem', render: (p) => (p.index ? `Rev ${p.index.revision}${p.index.signed ? '' : ' (unsigned)'}` : '—') },
    { key: 'pages', header: 'Pages', align: 'right', width: '5rem', className: 'text-num', render: (p) => p.pageCount },
    { key: 'size', header: 'Size', align: 'right', width: '6rem', render: (p) => formatSize(p.size) },
    { key: 'generated', header: 'Generated', render: (p) => <span className="text-sm">{formatDateTime(p.generatedAt)}<span className="block text-xs text-surface-500">{p.generatedBy.name}</span></span> },
    { key: 'approved', header: 'Approved', render: (p) => (p.approvedAt ? <span className="text-sm">{formatDateTime(p.approvedAt)}<span className="block text-xs text-surface-500">{p.approvedBy?.name}</span></span> : '—') },
    { key: 'gaps', header: 'Gaps', align: 'right', width: '5rem', className: 'text-num', render: (p) => p.gaps.length },
    {
      key: 'actions', header: '', align: 'right', width: '14rem',
      render: (p) => (
        <span className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => void downloadDataPack(p.id, `${o.number} Data Pack v${p.version}.pdf`).catch((e: Error) => toast.error('Download failed', e.message))}>Download</Button>
          {canManage && p.status === 'DRAFT' && p.id === latest?.id && <Button size="sm" variant="primary" onClick={() => setApproving(p)}>Approve</Button>}
        </span>
      ),
    },
  ];

  return (
    <section aria-label="Data pack" className="space-y-6">
      {overview.stale && <StaleDataNotice error={overview.error} onRetry={overview.reload} />}
      {!o.hasPlan && <Alert tone="info" title="No plan in force">The data pack is generated from the approved quality plan.</Alert>}

      <section className="surface-card p-4" aria-label="Index">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div>
            <h2 className="text-h3 text-surface-900">Index</h2>
            <p className="text-xs text-surface-500">
              {current ? `${current.number} · Rev ${current.revision}` : 'What the pack will hold, signed off once every applicable item has its records.'}
            </p>
          </div>
          {current && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={current.status === 'SIGNED' ? 'success' : 'warning'} dot>{current.status === 'SIGNED' ? 'Signed' : 'Not signed'}</Badge>
              {canManage && current.status === 'DRAFT' && <Button size="sm" variant="secondary" onClick={() => navigate(`/quality/${enc}/data-pack/index/edit`)}>Edit</Button>}
              {/* A draft prints blank, for a client who asks for it signed on paper; one signed off in the system prints with the sign-offs. */}
              {current.status === 'DRAFT' && <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/data-pack-indexes/${current.id}/print`, `${current.number} Index Rev ${current.revision}.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}>Print for signing</Button>}
              {current.signedIn === 'SYSTEM' && <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/data-pack-indexes/${current.id}/print`, `${current.number} Index Rev ${current.revision}.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}>Print</Button>}
              {canManage && current.status === 'DRAFT' && (
                <label className="inline-flex items-center">
                  <span className={`btn-secondary btn-sm ${waitsForRecords ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>Upload signed copy</span>
                  <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload signed copy" onChange={(e) => void uploadSigned(e.target.files?.[0])} disabled={busy || waitsForRecords} />
                </label>
              )}
              {current.signedCopy && <Button size="sm" variant="ghost" onClick={() => void downloadFrom(`/data-pack-indexes/${current.id}/signed-copy`, current.signedCopy!.fileName).catch((e: Error) => toast.error('Download failed', e.message))}>Signed copy</Button>}
              {canManage && current.status === 'SIGNED' && !idx?.draft && (
                <Button size="sm" variant="ghost" loading={busy} onClick={() => void act(() => api.post(`/data-pack-indexes/${current.id}/revisions`, {}, { idempotencyKey: reviseKey.keyFor({ id: current.id }) }), `Rev ${current.revision + 1} started: Rev ${current.revision} stays signed until it is`, reviseKey)}>New revision</Button>
              )}
            </div>
          )}
        </div>

        {/* The index's own request decides what shows: its error, a stale copy's notice, or "no index" only once it has answered. */}
        {indexes.error && !indexes.stale && <ErrorState error={indexes.error} onRetry={indexes.reload} />}
        {indexes.stale && <StaleDataNotice error={indexes.error} onRetry={indexes.reload} />}
        {!current && idx && !indexes.error && (
          <EmptyState
            title="No index yet"
            description={canManage ? 'Draft it from the default index, then edit it for the job.' : 'The Quality Engineer drafts the index.'}
            action={canManage ? <Button variant="primary" loading={busy} onClick={() => void act(() => api.post(`/projects/${enc}/data-pack-index`, {}, { idempotencyKey: indexKey.keyFor({ projectNumber }) }), 'Index drafted from the default', indexKey)}>Draft from the default</Button> : undefined}
          />
        )}

        {current && current.status === 'DRAFT' && idx?.signed && (
          <Alert tone="info" title={`Rev ${current.revision} is being drafted`} className="mb-3">Rev {idx.signed.revision} stays the signed index until this revision is signed.</Alert>
        )}

        {current && (
          <ol className="text-sm divide-y divide-surface-100">
            {o.items.map((item, n) => (
              <li key={item.key} className={`py-2 flex flex-wrap gap-x-3 ${item.applicable ? '' : 'text-surface-400'}`}>
                <span className="text-num w-6">{n + 1}.</span>
                <span className="flex-1 min-w-[12rem]">
                  {item.name}
                  {!item.fixed && item.applicable && (
                    <span className="block text-xs text-surface-500">{item.records.length
                      ? item.records.map((r, n) => (
                        <span key={r.id}>{n > 0 && '; '}{onOpenRecord
                          ? <button type="button" className="btn-link text-left" onClick={() => onOpenRecord(r.id)}>{r.number} {r.title}</button>
                          : <>{r.number} {r.title}</>}</span>
                      ))
                      : 'No records filed under this item yet'}</span>
                  )}
                </span>
                <span className="text-xs">{item.applicable ? 'Applicable' : 'Not applicable'}</span>
              </li>
            ))}
          </ol>
        )}

        {current && current.signedIn !== 'PAPER' && (
          <div className="mt-4">
            <h3 className="text-sm font-medium text-surface-900 mb-1">Approval</h3>
            <table className="w-full text-sm border border-surface-200" aria-label="Approval">
              <thead className="bg-surface-50 text-xs text-surface-600">
                <tr><th className="p-2 text-left" scope="col"><span className="sr-only">Party</span></th><th className="p-2 text-left" scope="col">Initial &amp; surname</th><th className="p-2 text-left" scope="col">Signature</th><th className="p-2 text-left" scope="col">Date</th><th className="p-2" scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {/* ADR-077: the Quality Engineer alone approves the index; their sign-off signs it. */}
                <tr className="border-t border-surface-200">
                  <th scope="row" className="p-2 text-left font-normal">Afrinov Quality</th>
                  <td className="p-2">{quality ? <span title={`${quality.by.name}, ${quality.roleLabel}`}>{quality.initialAndSurname}</span> : '—'}</td>
                  <td className="p-2">{quality ? <span>Signed off in system{quality.remark && <span className="block text-xs text-surface-500">{quality.remark}</span>}</span> : '—'}</td>
                  <td className="p-2">{quality ? formatDateTime(quality.at) : '—'}</td>
                  <td className="p-2 text-right whitespace-nowrap">
                    {current.status === 'DRAFT' && !quality && canManage && <Button size="sm" variant="primary" disabled={busy || waitsForRecords} aria-label="Sign-off as Afrinov Quality" onClick={() => setSigning(true)}>Sign-off</Button>}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {waitsForRecords && (
          <p className="text-xs text-surface-600 mt-2" role="status" aria-label="Sign-off waits">
            Signed off once something is filed under every applicable item. Still nothing under: {unfilled.join(', ')}. File a record under each, or mark it not applicable.
          </p>
        )}

        {(o.unplaced ?? []).length > 0 && (
          <p className="text-xs text-warning-700 mt-3" role="status">
            {kindsInWords(o.unplaced!)} {o.unplaced!.length === 1 ? 'has' : 'have'} no item on this index: a record of {o.unplaced!.length === 1 ? 'this kind' : 'these kinds'} would be left out of the pack unless filed under an item by hand, from the record.
          </p>
        )}
        {o.outside.length > 0 && (
          <p className="text-xs text-surface-600 mt-3">
            Not in the pack (no applicable item takes {o.outside.length === 1 ? 'it' : 'them'}): {o.outside.map((r) => `${r.number} ${r.title}`).join('; ')}. File {o.outside.length === 1 ? 'it' : 'them'} under an item from the record, or make the item applicable.
          </p>
        )}
      </section>

      <section className="surface-card p-4" aria-label="Gaps">
        <h2 className="text-h3 text-surface-900 mb-1">What is missing</h2>
        {o.gaps.length === 0
          ? <p className="text-sm text-success-700">Nothing is missing: generate the data pack, review it, then approve it.</p>
          : <ul className="list-disc pl-5 text-sm space-y-1">{o.gaps.map((g) => <li key={g}>{g}</li>)}</ul>}
        {canManage && (
          <div className="mt-4">
            <Button variant="primary" loading={busy} disabled={!canGenerate} onClick={() => void act(() => api.post(`/projects/${enc}/data-packs`, {}, { idempotencyKey: packKey.keyFor({ projectNumber, at: o.packs.length }) }), 'New version generated', packKey)}>
              {o.packs.length ? 'Generate a new version' : 'Generate the data pack'}
            </Button>
            {o.gaps.length > 0 && <p className="text-xs text-surface-500 mt-2">Generated once everything above is closed.</p>}
          </div>
        )}
      </section>

      <section aria-label="Versions">
        <h2 className="text-h3 text-surface-900 mb-2">Versions</h2>
        <DataTable
          ariaLabel="Data pack versions" isLoading={overview.loading} rowKey={(p) => p.id} rows={o.packs} columns={columns}
          emptyState={<EmptyState title="No version yet" description={canManage ? 'Generated once nothing is missing, then reviewed and approved.' : 'The Quality Engineer generates the data pack once nothing is missing.'} />}
        />
      </section>

      {signing && current && (
        <IndexSignOffDialog
          revision={current.revision} projectNumber={projectNumber} replaces={idx?.signed && idx.signed.id !== current.id ? idx.signed.revision : null}
          busy={busy} onClose={() => setSigning(false)} onSign={(remark) => void signOff(remark)}
        />
      )}
      {approving && (
        <ConfirmDialog
          open onClose={() => setApproving(null)} loading={busy}
          onConfirm={() => void act(() => api.post(`/data-packs/${approving.id}/approve`, {}), `Version ${approving.version} approved`).then(() => setApproving(null))}
          title={`Approve version ${approving.version}?`}
          description={o.packs.some((p) => p.status === 'APPROVED')
            ? 'Download and review it first. It replaces the version approved before, as the pack that goes to the client with the job.'
            : 'Download and review it first. It becomes the pack that goes to the client with the job; a later version, once approved, replaces it.'}
          confirmLabel="Approve"
        />
      )}
    </section>
  );
}

/** Signing off the index as Afrinov Quality (ADR-077): what the sign-off means, and a remark if wanted. */
function IndexSignOffDialog({ revision, projectNumber, replaces, busy, onClose, onSign }: {
  revision: number; projectNumber: string; replaces: number | null; busy: boolean; onClose: () => void; onSign: (remark: string | null) => void;
}) {
  const [remark, setRemark] = useState('');
  const meaning = `You confirm, as Afrinov Quality, that Rev ${revision} lists what the data pack for ${projectNumber} will hold. The index is signed${replaces !== null ? ` and replaces Rev ${replaces}` : ''}; it then changes only by a new revision.`;
  return (
    <Modal
      open onClose={onClose} title={`Sign-off index Rev ${revision} as Afrinov Quality?`} description={meaning}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={() => onSign(remark.trim() || null)}>Sign-off</Button>
        </>
      )}
    >
      <Field label="Remark (optional)" htmlFor="index-sign-remark">
        <Textarea id="index-sign-remark" rows={3} maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} />
      </Field>
    </Modal>
  );
}
