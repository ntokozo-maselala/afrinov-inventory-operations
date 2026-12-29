// The data pack's sections (ADR-080): one list for every project. Chosen, and
// added, while filing a document before the project has an index, and as an
// index item's "Takes by default"; kept here by the Quality Engineer, who
// renames, orders, retires and restores them. A section is never deleted.
import { useState } from 'react';
import { useAuth } from '../auth';
import { useDocumentSections } from '../hooks/useDocumentSections';
import { usePermissions } from '../hooks/usePermissions';
import { Button } from '../components/Button';
import { Badge } from '../components/Badge';
import { Field, Input, Select } from '../components/Field';
import { ErrorState } from '../components/EmptyState';
import { NoAccess } from '../components/NoAccess';
import { PageHeader } from '../components/PageHeader';
import { Skeleton } from '../components/Skeleton';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { api } from '../api/client';
import { presentError } from '../lib/errorPresentation';
import { useIdempotencyKey } from '../lib/idempotency';
import { similarSections, type DocumentSectionRow } from '../lib/qualityRecords';
import { qualityRoles } from '../lib/quality';

const ADD = '__add__';
// ADR-094: the Director stands in for the Quality Engineer and the Workshop Manager.
const hasRole = (roles: string[] | undefined, ...wanted: string[]) => qualityRoles(roles).some((r) => wanted.includes(r));

/** The new section's name, with the sections it is like shown before it is added. */
function AddSection({ id, sections, onAdded, onCancel }: {
  id: string; sections: DocumentSectionRow[]; onAdded: (s: DocumentSectionRow) => void; onCancel?: () => void;
}) {
  const toast = useToast();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const idem = useIdempotencyKey('document-section-create');
  const like = similarSections(label, sections);

  async function add() {
    setError(null);
    if (!label.trim()) { setError('Name the section.'); return; }
    const body = { label: label.trim() };
    setBusy(true);
    try {
      const made = await api.post<DocumentSectionRow>('/quality-document-sections', body, { idempotencyKey: idem.keyFor(body) });
      idem.confirm();
      toast.success(`${made.label} added to the data pack sections`);
      setLabel('');
      onAdded(made);
    } catch (err) {
      idem.resolve(err);
      setError(presentError(err).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-md border border-surface-200 bg-surface-50 p-3">
      <Field label="New section" htmlFor={id} help="For every project: it is added to the shared list.">
        <div className="flex gap-2">
          <Input id={id} maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Hardness reports" />
          <Button type="button" variant="primary" loading={busy} onClick={() => void add()}>Add</Button>
          {onCancel && <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>}
        </div>
      </Field>
      {like.length > 0 && (
        <div className="text-sm text-warning-800" role="status">
          <p>Like a section already on the list:</p>
          <ul className="mt-1 flex flex-wrap gap-2">
            {like.map((s) => (
              <li key={s.code}>
                {s.active
                  ? <Button type="button" size="sm" variant="secondary" onClick={() => onAdded(s)}>Use {s.label}</Button>
                  : <span className="text-surface-600">{s.label} (retired: the Quality Engineer can restore it)</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="text-sm text-danger-700" role="alert">{error}</p>}
    </div>
  );
}

/**
 * A section of the shared list, with "Add a section…" for one not on it. Offers the active sections, and the one
 * chosen even if it has since been retired, so a choice already made is shown as it is.
 */
export function SectionPicker({ id, ariaLabel, value, onChange, allowAdd = true, emptyLabel = 'Choose…', className }: {
  id: string; ariaLabel?: string; value: string; onChange: (code: string) => void; allowAdd?: boolean; emptyLabel?: string; className?: string;
}) {
  const sections = useDocumentSections();
  const [adding, setAdding] = useState(false);
  const shown = sections.all.filter((s) => s.active || s.code === value);
  return (
    <div className="space-y-2">
      <Select id={id} aria-label={ariaLabel} className={className} value={adding ? ADD : value} onChange={(e) => {
        if (e.target.value === ADD) { setAdding(true); return; }
        setAdding(false);
        onChange(e.target.value);
      }}>
        <option value="">{emptyLabel}</option>
        {shown.map((s) => <option key={s.code} value={s.code}>{s.label}{s.active ? '' : ' (retired)'}</option>)}
        {allowAdd && <option value={ADD}>Add a section…</option>}
      </Select>
      {adding && (
        <AddSection
          id={`${id}-new`} sections={sections.all}
          onAdded={(s) => { setAdding(false); sections.reload(); onChange(s.code); }}
          onCancel={() => setAdding(false)}
        />
      )}
    </div>
  );
}

/** /quality/sections: the shared list, kept by the Quality Engineer. */
export function DocumentSections() {
  const { user } = useAuth();
  const { hasPermission } = usePermissions();
  const toast = useToast();
  const files = hasRole(user?.roles, 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER');
  const keeps = hasRole(user?.roles, 'QUALITY_ENGINEER');
  const sees = files || hasPermission('quality:view');
  const sections = useDocumentSections(sees);
  const [renaming, setRenaming] = useState<{ code: string; label: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  if (!sees) return <NoAccess title="Data pack sections" action="see the data pack sections" section={{ label: 'Quality', to: '/quality' }} />;

  async function change(s: DocumentSectionRow, body: Record<string, unknown>, done: string) {
    setBusy(s.code);
    try {
      await api.patch(`/quality-document-sections/${encodeURIComponent(s.code)}`, body);
      toast.success(done);
      setRenaming(null);
      sections.reload();
    } catch (err) {
      toast.error('Not changed', presentError(err).message);
    } finally {
      setBusy(null);
    }
  }

  const list = sections.all;
  return (
    <div>
      <PageHeader
        title="Data pack sections"
        description="One list for every project: where a document goes in the data pack before the project has an index, and what an index item takes by default. Sections are added while filing; a section no longer used is retired, never deleted, and stays on the records and index items that name it."
        breadcrumb={[{ label: 'Quality', to: '/quality' }, { label: 'Data pack sections' }]}
        actions={files && !adding ? <Button variant="primary" leadingIcon={<Icon.Plus size={14} />} onClick={() => setAdding(true)}>Add a section</Button> : undefined}
      />
      {adding && (
        <div className="mb-4">
          <AddSection id="section-new" sections={list} onAdded={() => { setAdding(false); sections.reload(); }} onCancel={() => setAdding(false)} />
        </div>
      )}
      {sections.error && <ErrorState error={sections.error} onRetry={sections.reload} />}
      {sections.loading && !sections.data && <Skeleton h={300} />}
      {sections.data && (
        <div className="bg-white border border-surface-200 rounded-lg shadow-sm overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-surface-50 text-left text-surface-600">
              <tr><th className="px-3 py-2 w-12">#</th><th className="px-3 py-2">Section</th><th className="px-3 py-2 w-28">Status</th>{keeps && <th className="px-3 py-2 w-80"><span className="sr-only">Actions</span></th>}</tr>
            </thead>
            <tbody className="divide-y divide-surface-100">
              {list.map((s, i) => (
                <tr key={s.code} className={s.active ? '' : 'text-surface-500'}>
                  <td className="px-3 py-2 tabular-nums">{i + 1}</td>
                  <td className="px-3 py-2">
                    {renaming?.code === s.code ? (
                      <div className="flex gap-2">
                        <Input aria-label={`New name for ${s.label}`} maxLength={80} value={renaming.label} onChange={(e) => setRenaming({ code: s.code, label: e.target.value })} />
                        <Button size="sm" variant="primary" loading={busy === s.code} onClick={() => void change(s, { label: renaming.label }, `Renamed ${renaming.label.trim()}`)}>Save</Button>
                        <Button size="sm" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
                      </div>
                    ) : s.label}
                  </td>
                  <td className="px-3 py-2">{s.active ? <Badge tone="success">In use</Badge> : <Badge tone="neutral">Retired</Badge>}</td>
                  {keeps && (
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" aria-label={`Move ${s.label} up`} disabled={i === 0 || !!busy} onClick={() => void change(s, { position: i }, `${s.label} moved up`)}>↑</Button>
                        <Button size="sm" variant="ghost" aria-label={`Move ${s.label} down`} disabled={i === list.length - 1 || !!busy} onClick={() => void change(s, { position: i + 2 }, `${s.label} moved down`)}>↓</Button>
                        <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setRenaming({ code: s.code, label: s.label })}>Rename</Button>
                        {s.active
                          ? s.code !== 'OTHER' && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void change(s, { active: false }, `${s.label} retired`)}>Retire</Button>
                          : <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void change(s, { active: true }, `${s.label} restored`)}>Restore</Button>}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

