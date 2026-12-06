// A project's data pack (ADR-052) and its index (ADR-053). The index says what
// the pack holds: drafted from the default, edited for the job, and signed off
// in the system (ADR-071): Afrinov Quality by a Quality Engineer, which locks
// it, then Afrinov Workshop by the Workshop Manager or the Director, someone
// else, which signs it. The Workshop may send it back with what to change. For
// a client who asks, it is still printed, signed and stamped, and the scan
// uploaded. The pack follows the index in use; the Quality Engineer generates
// a version (gaps don't stop a draft) and approves the latest one once nothing
// is missing and the index is signed. Everyone who sees the plan can download.
// The server decides every rule.
import { useState } from 'react';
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
import type { DataPackIndex, IndexParty } from './DataPackIndex';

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
  gaps: string[];
  packs: PackVersion[];
}

/** GET /projects/:projectNumber/data-pack-index */
interface ProjectIndexes { number: string; signed: DataPackIndex | null; draft: DataPackIndex | null; revisions: Array<{ id: string; revision: number; status: string; signedAt: string | null }> }

const PARTY_LABEL: Record<IndexParty, string> = { QUALITY: 'Afrinov Quality', WORKSHOP: 'Afrinov Workshop' };

const STATUS_TONE = { DRAFT: 'warning', APPROVED: 'success', SUPERSEDED: 'neutral' } as const;
const STATUS_LABEL = { DRAFT: 'Draft', APPROVED: 'Approved', SUPERSEDED: 'Superseded' } as const;

export function DataPackPanel({ projectNumber, closed }: { projectNumber: string; closed: boolean }) {
  const enc = encodeURIComponent(projectNumber);
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const toast = useToast();
  const navigate = useNavigate();
  const overview = useApi<PackOverview>(`/projects/${enc}/data-pack`);
  const indexes = useApi<ProjectIndexes>(`/projects/${enc}/data-pack-index`);
  // Drafting, signing, generating and approving: the Quality Engineer's role, as the server asks.
  const isQe = (user?.roles ?? []).some((r) => r.toUpperCase() === 'QUALITY_ENGINEER');
  const canManage = isQe && hasPermission('quality:manage') && !closed;
  // ADR-071: Afrinov Workshop is signed off by the Workshop Manager, or the Director standing in.
  const signsWorkshop = (user?.roles ?? []).some((r) => ['WORKSHOP_MANAGER', 'DIRECTOR'].includes(r.toUpperCase())) && !closed;
  const [signing, setSigning] = useState<IndexParty | null>(null);
  const [sendingBack, setSendingBack] = useState(false);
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

  async function signOff(party: IndexParty, remark: string | null) {
    if (!current) return;
    if (await act(() => api.post(`/data-pack-indexes/${current.id}/sign-offs`, { party, remark }), party === 'QUALITY' ? `Signed off as Afrinov Quality: Rev ${current.revision} is locked` : `Index Rev ${current.revision} signed`)) setSigning(null);
  }

  if (overview.error && !overview.stale) return <ErrorState error={overview.error} onRetry={overview.reload} />;
  if (!o) return null;
  const latest = o.packs[0];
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
              {current ? `${current.number} · Rev ${current.revision}` : 'What the pack will hold, agreed and signed before it is compiled.'}
            </p>
          </div>
          {current && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={current.status === 'SIGNED' ? 'success' : 'warning'} dot>{current.status === 'SIGNED' ? 'Signed' : quality ? 'Awaiting Workshop sign-off' : 'Not signed'}</Badge>
              {canManage && current.status === 'DRAFT' && !quality && <Button size="sm" variant="secondary" onClick={() => navigate(`/quality/${enc}/data-pack/index/edit`)}>Edit</Button>}
              {/* A draft prints blank, for a client who asks for it signed on paper; one signed off in the system prints with the sign-offs. */}
              {current.status === 'DRAFT' && <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/data-pack-indexes/${current.id}/print`, `${current.number} Index Rev ${current.revision}.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}>Print for signing</Button>}
              {current.signedIn === 'SYSTEM' && <Button size="sm" variant="secondary" onClick={() => void downloadFrom(`/data-pack-indexes/${current.id}/print`, `${current.number} Index Rev ${current.revision}.pdf`).catch((e: Error) => toast.error('Print failed', e.message))}>Print</Button>}
              {canManage && current.status === 'DRAFT' && (
                <label className="inline-flex items-center">
                  <span className="btn-secondary btn-sm cursor-pointer">Upload signed copy</span>
                  <input type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" aria-label="Upload signed copy" onChange={(e) => void uploadSigned(e.target.files?.[0])} disabled={busy} />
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

        {current?.sentBack && (
          <Alert tone="warning" title={`Sent back by ${current.sentBack.by?.name ?? 'the Workshop'}, ${formatDateTime(current.sentBack.at)}`} className="mb-3">
            {current.sentBack.note}
          </Alert>
        )}

        {current && (
          <ol className="text-sm divide-y divide-surface-100">
            {o.items.map((item, n) => (
              <li key={item.key} className={`py-2 flex flex-wrap gap-x-3 ${item.applicable ? '' : 'text-surface-400'}`}>
                <span className="text-num w-6">{n + 1}.</span>
                <span className="flex-1 min-w-[12rem]">
                  {item.name}
                  {!item.fixed && item.applicable && (
                    <span className="block text-xs text-surface-500">{item.records.length ? item.records.map((r) => r.number).join(', ') : 'No records filed under this item yet'}</span>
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
                {/* In the paper's order; Quality signs off first. */}
                {(['WORKSHOP', 'QUALITY'] as const).map((party) => {
                  const s = signOffs[party];
                  const draft = current.status === 'DRAFT';
                  const mineToSign = draft && !s && (party === 'QUALITY' ? canManage : signsWorkshop && !!quality && quality.by.id !== user?.id);
                  // Sending back needs no second person: whoever signs for the Workshop may send it back, even one who signed for Quality.
                  const mayReturn = draft && !s && party === 'WORKSHOP' && signsWorkshop && !!quality;
                  return (
                    <tr key={party} className="border-t border-surface-200">
                      <th scope="row" className="p-2 text-left font-normal">{PARTY_LABEL[party]}</th>
                      <td className="p-2">{s ? <span title={`${s.by.name}, ${s.roleLabel}`}>{s.initialAndSurname}</span> : '—'}</td>
                      <td className="p-2">{s ? <span>Signed off in system{s.remark && <span className="block text-xs text-surface-500">{s.remark}</span>}</span> : '—'}</td>
                      <td className="p-2">{s ? formatDateTime(s.at) : '—'}</td>
                      <td className="p-2 text-right whitespace-nowrap">
                        {mineToSign && <Button size="sm" variant="primary" disabled={busy} aria-label={`Sign-off as ${PARTY_LABEL[party]}`} onClick={() => setSigning(party)}>Sign-off</Button>}
                        {mayReturn && <Button size="sm" variant="ghost" disabled={busy} className="ml-1" onClick={() => setSendingBack(true)}>Send back</Button>}
                        {draft && s && s.by.id === user?.id && !closed && <Button size="sm" variant="ghost" loading={busy} onClick={() => void act(() => api.del(`/data-pack-indexes/${current.id}/sign-offs/${party}`), 'Sign-off taken back')}>Take back</Button>}
                        {draft && !s && party === 'WORKSHOP' && signsWorkshop && quality?.by.id === user?.id && <span className="text-xs text-surface-500">Signed off by someone else</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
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
          ? <p className="text-sm text-success-700">Nothing is missing: a version generated now can be approved.</p>
          : <ul className="list-disc pl-5 text-sm space-y-1">{o.gaps.map((g) => <li key={g}>{g}</li>)}</ul>}
        {canManage && (
          <div className="mt-4">
            <Button variant="primary" loading={busy} disabled={!o.hasPlan || !current} onClick={() => void act(() => api.post(`/projects/${enc}/data-packs`, {}, { idempotencyKey: packKey.keyFor({ projectNumber, at: o.packs.length }) }), 'New version generated', packKey)}>
              {o.packs.length ? 'Generate a new version' : 'Generate the data pack'}
            </Button>
            {o.gaps.length > 0 && <p className="text-xs text-surface-500 mt-2">A version with gaps is a draft to check; it is approved once they are closed.</p>}
          </div>
        )}
      </section>

      <section aria-label="Versions">
        <h2 className="text-h3 text-surface-900 mb-2">Versions</h2>
        <DataTable
          ariaLabel="Data pack versions" isLoading={overview.loading} rowKey={(p) => p.id} rows={o.packs} columns={columns}
          emptyState={<EmptyState title="No version yet" description={canManage ? 'Generate the data pack to check it.' : 'The Quality Engineer generates the data pack.'} />}
        />
      </section>

      {signing && current && (
        <IndexSignOffDialog
          party={signing} revision={current.revision} projectNumber={projectNumber} replaces={idx?.signed && idx.signed.id !== current.id ? idx.signed.revision : null}
          busy={busy} onClose={() => setSigning(null)} onSign={(remark) => void signOff(signing, remark)}
        />
      )}
      {sendingBack && current && (
        <IndexSendBackDialog
          busy={busy} onClose={() => setSendingBack(false)}
          onSend={(note) => void act(() => api.post(`/data-pack-indexes/${current.id}/send-back`, { note }), `Rev ${current.revision} sent back to Quality`).then((ok) => { if (ok) setSendingBack(false); })}
        />
      )}
      {approving && (
        <ConfirmDialog
          open onClose={() => setApproving(null)} loading={busy}
          onConfirm={() => void act(() => api.post(`/data-packs/${approving.id}/approve`, {}), `Version ${approving.version} approved`).then(() => setApproving(null))}
          title={`Approve version ${approving.version}?`}
          description={o.packs.some((p) => p.status === 'APPROVED')
            ? 'It replaces the version approved before, as the pack that goes to the client with the job.'
            : 'It becomes the pack that goes to the client with the job. A later version, once approved, replaces it.'}
          confirmLabel="Approve"
        />
      )}
    </section>
  );
}

/** Signing off the index (ADR-071): what the sign-off means, and a remark if wanted. */
function IndexSignOffDialog({ party, revision, projectNumber, replaces, busy, onClose, onSign }: {
  party: IndexParty; revision: number; projectNumber: string; replaces: number | null; busy: boolean; onClose: () => void; onSign: (remark: string | null) => void;
}) {
  const [remark, setRemark] = useState('');
  const meaning = party === 'QUALITY'
    ? `You confirm, as Afrinov Quality, that Rev ${revision} lists what the data pack for ${projectNumber} will hold. The index is locked until you take it back or the Workshop sends it back.`
    : `You confirm Rev ${revision} of the index for ${projectNumber} as Afrinov Workshop. The index is signed${replaces !== null ? ` and replaces Rev ${replaces}` : ''}; it then changes only by a new revision.`;
  return (
    <Modal
      open onClose={onClose} title={`Sign-off index Rev ${revision} as ${PARTY_LABEL[party]}?`} description={meaning}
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

/** Sending the index back to Quality with what to change (ADR-071), which takes back Quality's sign-off. */
function IndexSendBackDialog({ busy, onClose, onSend }: { busy: boolean; onClose: () => void; onSend: (note: string) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal
      open onClose={onClose} title="Send the index back?"
      description="Afrinov Quality's sign-off is taken back, so the Quality Engineer can change the index and sign it off again."
      footer={(
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant="primary" loading={busy} disabled={!note.trim()} onClick={() => onSend(note.trim())}>Send back</Button>
        </>
      )}
    >
      <Field label="What should change" htmlFor="index-send-back" required>
        <Textarea id="index-send-back" rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Make Welder Qualifications applicable" />
      </Field>
    </Modal>
  );
}
