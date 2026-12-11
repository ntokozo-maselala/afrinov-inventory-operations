import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Button } from '../components/Button';
import { Input, Field, Select, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Drawer } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { Alert } from '../components/Alert';
import { api, type ApiError } from '../api/client';
import type { ToolRow } from '../api/types';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { ResetPinDialog, SetPinDialog } from '../components/RecipientPinDialogs';
import { holdsPin } from '../lib/receipts';

export type RecipientType = 'WORKER' | 'MACHINE' | 'SITE' | 'CONTRACTOR';

export interface Recipient {
  id: string;
  name: string;
  type: RecipientType;
  notes?: string | null;
  active: boolean;
  /** The person's user account, so a slip they issue to themselves shows (system audit F5). */
  userId?: string | null;
  /** Counter PIN (ADR-034): whether one is set, and whether it locked after too many wrong tries. */
  pinSet?: boolean;
  pinLocked?: boolean;
  pinFailedTries?: number;
  /** Unlocks in the last 30 days: each gives more guesses (edge case E6). */
  pinUnlocks30d?: number;
  /** A worker's or contractor's trade, from Labour rates (ADR-060): prices their hours on a project. */
  labourRateId?: string | null;
  labourRate?: { id: string; role: string } | null;
}

export const RECIPIENT_TYPE_LABEL: Record<RecipientType, string> = {
  WORKER: 'Worker',
  MACHINE: 'Machine',
  SITE: 'Site',
  CONTRACTOR: 'Contractor',
};

const TYPE_TONE: Record<RecipientType, 'brand' | 'info' | 'warning' | 'neutral'> = {
  WORKER: 'brand',
  MACHINE: 'neutral',
  SITE: 'info',
  CONTRACTOR: 'warning',
};

// The people and places stock is issued to ("Issued To").
export function Recipients() {
  const recipients = useApi<Recipient[]>('/recipients');
  // Tools each recipient has out on loan, and how many of them are overdue, from the Tools page's list.
  const tools = useApi<ToolRow[]>('/tools');
  const toolsOut = new Map<string, ToolsOut>();
  for (const l of (tools.data ?? []).flatMap((t) => t.loans)) {
    if (!l.recipientId) continue;
    const had = toolsOut.get(l.recipientId) ?? { out: 0, overdue: 0 };
    toolsOut.set(l.recipientId, { out: had.out + Number(l.out), overdue: had.overdue + (l.overdue ? Number(l.out) : 0) });
  }
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('recipients:manage');
  const canReturn = hasPermission('inventory:return');
  const [q, setQ] = useState('');
  const [type, setType] = useState<RecipientType | ''>('');
  const [showInactive, setShowInactive] = useState(false);
  const [editing, setEditing] = useState<Recipient | 'new' | null>(null);
  const [pinFor, setPinFor] = useState<{ recipient: Recipient; action: 'set' | 'reset' } | null>(null);
  const toast = useToast();

  const all = recipients.data ?? [];
  const filtered = all.filter((r) => {
    if (!showInactive && !r.active) return false;
    if (type && r.type !== type) return false;
    const needle = q.trim().toLowerCase();
    return !needle || r.name.toLowerCase().includes(needle);
  });

  async function setActive(r: Recipient, active: boolean) {
    try {
      await api.patch(`/recipients/${r.id}`, { active });
      toast.success(active ? `${r.name} reactivated` : `${r.name} deactivated`);
      recipients.reload();
    } catch (err) {
      toast.error('Could not update recipient', (err as ApiError).message);
    }
  }

  async function unlockPin(r: Recipient) {
    try {
      await api.post(`/recipients/${r.id}/pin/unlock`);
      toast.success(`${r.name}’s PIN is unlocked`, 'The same PIN works again.');
      recipients.reload();
    } catch (err) {
      toast.error('Could not unlock the PIN', (err as ApiError).message);
    }
  }

  return (
    <div>
      <PageHeader
        title="Recipients"
        description="The people and places stock is issued to: workers, machines, client sites and contractors."
        actions={canManage && <Button variant="primary" size="sm" leadingIcon={<Icon.Plus size={14} />} onClick={() => setEditing('new')}>Add recipient</Button>}
      />

      <FilterBar count={recipients.loading ? 'Loading…' : `${filtered.length} of ${all.length}`}>
        <SearchField id="recipients-search" value={q} onChange={setQ} placeholder="Name…" />
        <Field label="Type" htmlFor="recipients-type" className={FILTER_WIDTH}>
          <Select id="recipients-type" value={type} onChange={(e) => setType(e.target.value as RecipientType | '')}>
            <option value="">All types</option>
            {(Object.keys(RECIPIENT_TYPE_LABEL) as RecipientType[]).map((t) => <option key={t} value={t}>{RECIPIENT_TYPE_LABEL[t]}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-surface-600 pb-2">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          Show inactive
        </label>
      </FilterBar>

      {recipients.error && !recipients.stale && <ErrorState error={recipients.error} onRetry={recipients.reload} />}
      {recipients.stale && <StaleDataNotice error={recipients.error} onRetry={recipients.reload} />}

      {(!recipients.error || recipients.stale) && (
        <DataTable
          ariaLabel="Recipients"
          isLoading={recipients.loading}
          rowKey={(r) => r.id}
          rows={filtered}
          columns={columns({
            canManage, canReturn, onEdit: setEditing, onSetActive: setActive, toolsOut,
            onPin: (recipient, action) => (action === 'unlock' ? void unlockPin(recipient) : setPinFor({ recipient, action })),
          })}
          emptyState={<EmptyState
            title={q || type ? 'No recipients match your filters' : 'No recipients yet'}
            description={q || type ? 'Try clearing your filters.' : 'Add the workers, machines, sites and contractors stock is issued to.'}
            action={!q && !type && canManage && <Button variant="primary" onClick={() => setEditing('new')}>Add your first recipient</Button>}
          />}
        />
      )}

      {pinFor?.action === 'set' && (
        <SetPinDialog recipient={pinFor.recipient} onClose={() => setPinFor(null)} onSaved={() => { setPinFor(null); recipients.reload(); toast.success(`PIN set for ${pinFor.recipient.name}`); }} />
      )}
      {pinFor?.action === 'reset' && (
        <ResetPinDialog recipient={pinFor.recipient} onClose={() => setPinFor(null)} onSaved={() => { setPinFor(null); recipients.reload(); toast.success(`${pinFor.recipient.name}’s PIN was reset`, 'They can sign until a new PIN is set.'); }} />
      )}

      {editing && (
        <Drawer
          open
          onClose={() => setEditing(null)}
          title={editing === 'new' ? 'Add recipient' : `Edit ${editing.name}`}
          description="Names must be unique, ignoring case."
          width="md"
        >
          <RecipientForm
            initial={editing === 'new' ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={(name) => { setEditing(null); recipients.reload(); toast.success(editing === 'new' ? `${name} added` : `${name} updated`); }}
          />
        </Drawer>
      )}
    </div>
  );
}

/** Tools a recipient has out, and how many of them are past their due date. */
interface ToolsOut { out: number; overdue: number }

function columns({ canManage, canReturn, onEdit, onSetActive, toolsOut, onPin }: {
  onPin: (r: Recipient, action: 'set' | 'reset' | 'unlock') => void;
  canManage: boolean;
  canReturn: boolean;
  toolsOut: Map<string, ToolsOut>;
  onEdit: (r: Recipient) => void;
  onSetActive: (r: Recipient, active: boolean) => void;
}): DataTableColumn<Recipient>[] {
  return [
    { key: 'name', header: 'Name', render: (r) => <span className="font-medium">{r.name}</span> },
    { key: 'type', header: 'Type', render: (r) => <Badge tone={TYPE_TONE[r.type]}>{RECIPIENT_TYPE_LABEL[r.type]}</Badge>, width: '9rem' },
    {
      // Workers and contractors confirm what they take with it; a machine or site, by whoever collects (ADR-034).
      key: 'pin', header: 'Counter PIN', width: '12rem',
      render: (r) => {
        if (!holdsPin(r.type)) return <span className="text-surface-300" title="Whoever collects for it confirms with their own PIN">—</span>;
        const state = r.pinLocked ? <Badge tone="danger">Locked</Badge> : r.pinSet ? <Badge tone="success">Set</Badge> : <Badge tone="warning">Not set</Badge>;
        return (
          <div className="flex flex-wrap items-center gap-1">
            {state}
            {!r.pinLocked && (r.pinFailedTries ?? 0) > 0 && <span className="text-xs text-surface-500">{r.pinFailedTries} wrong</span>}
            {(r.pinUnlocks30d ?? 0) >= 3 && <Badge tone="warning" title="Each unlock allows more guesses. Check who keeps unlocking it in the activity log.">Unlocked {r.pinUnlocks30d}× in 30 days</Badge>}
            {canManage && r.active && (r.pinLocked
              ? <><Button size="sm" variant="ghost" onClick={() => onPin(r, 'unlock')}>Unlock</Button><Button size="sm" variant="ghost" onClick={() => onPin(r, 'reset')}>Reset</Button></>
              : r.pinSet
                ? <Button size="sm" variant="ghost" onClick={() => onPin(r, 'reset')}>Reset</Button>
                : <Button size="sm" variant="ghost" onClick={() => onPin(r, 'set')}>Set PIN</Button>)}
          </div>
        );
      },
    },
    {
      key: 'tools', header: 'Tools checked out', align: 'right' as const, width: '9rem',
      render: (r) => {
        const held = toolsOut.get(r.id);
        if (!held) return <span className="text-surface-300">—</span>;
        return (
          <div>
            <Link to={`/tools?q=${encodeURIComponent(r.name)}`} className="btn-link font-mono">{held.out}</Link>
            {held.overdue > 0 && <div className="text-xs font-medium text-danger-600">{held.overdue} overdue</div>}
          </div>
        );
      },
    },
    {
      // What was issued to them this month, less returns; the report links on to each issue.
      key: 'used', header: 'Stock used', width: '7rem',
      render: (r) => <Link to={`/reports/consumption?recipientId=${encodeURIComponent(r.id)}`} className="btn-link text-sm">This month</Link>,
    },
    ...(canReturn ? [{
      // Unused stock they are bringing back, against the issues it came from.
      key: 'return', header: '', width: '8rem',
      render: (r: Recipient) => <Link to={`/stock/return?recipientId=${encodeURIComponent(r.id)}`} className="btn-link text-sm">Return stock</Link>,
    }] : []),
    { key: 'trade', header: 'Trade', width: '11rem', render: (r) => r.labourRate?.role ?? <span className="text-surface-300">—</span> },
    { key: 'notes', header: 'Notes', render: (r) => r.notes || <span className="text-surface-300">—</span> },
    { key: 'status', header: 'Status', render: (r) => r.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral" dot>Inactive</Badge>, width: '8rem' },
    ...(canManage ? [{
      key: 'actions', header: '', align: 'right' as const, width: '13rem',
      render: (r: Recipient) => (
        <div className="flex items-center justify-end gap-1">
          <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => onEdit(r)}>Edit</Button>
          {r.active
            ? <Button size="sm" variant="ghost" onClick={() => onSetActive(r, false)}>Deactivate</Button>
            : <Button size="sm" variant="ghost" onClick={() => onSetActive(r, true)}>Reactivate</Button>}
        </div>
      ),
    }] : []),
  ];
}

function RecipientForm({ initial, onCancel, onSaved }: {
  initial?: Recipient;
  onCancel: () => void;
  onSaved: (name: string) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [type, setType] = useState<RecipientType>(initial?.type ?? 'WORKER');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [userId, setUserId] = useState(initial?.userId ?? '');
  const [trade, setTrade] = useState(initial?.labourRateId ?? '');
  // The trades in use, by name (ADR-060): the store doesn't see the rates themselves.
  const trades = useApi<Array<{ id: string; role: string }>>('/trades');
  // The trades in use, and the one this person has even once its rate is out of use, so the form shows what is saved.
  const inUse = Array.isArray(trades.data) ? trades.data : [];
  const tradeOptions = [
    ...inUse.map((t) => ({ ...t, inUse: true })),
    ...(initial?.labourRate && !inUse.some((t) => t.id === initial.labourRate!.id) ? [{ ...initial.labourRate, inUse: false }] : []),
  ];
  // Active accounts, for a worker or contractor who signs in too (system audit F5).
  const accounts = useApi<Array<{ id: string; name: string }>>('/users/lookup');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) { setError('Name is required.'); return; }
    setBusy(true);
    try {
      const person = holdsPin(type);
      const body = {
        name: name.trim(), type, notes: notes.trim() || (initial ? null : undefined),
        // Only a person has an account; a machine or site loses its link on the server.
        ...(person ? (initial ? (userId !== (initial.userId ?? '') ? { userId: userId || null } : {}) : (userId ? { userId } : {})) : {}),
        // A trade, for a worker or contractor; a machine or site loses it on the server.
        ...(person ? (initial ? (trade !== (initial.labourRateId ?? '') ? { labourRateId: trade || null } : {}) : (trade ? { labourRateId: trade } : {})) : {}),
      };
      if (initial) await api.patch(`/recipients/${initial.id}`, body);
      else await api.post('/recipients', body);
      onSaved(name.trim());
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Name" htmlFor="rcp-name" required>
        <Input id="rcp-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="e.g. Sabelo, Forklift, Northam Platinum" />
      </Field>
      <Field
        label="Type"
        htmlFor="rcp-type"
        required
        help={type === 'CONTRACTOR'
          // One person on every slip (edge case E9): a contractor's staff don't share one PIN.
          ? 'Add each person who collects as their own contractor, e.g. “Sipho (KTS)”, so each has their own PIN. Set the company itself up as a Site: whoever collects for it is named.'
          : 'Worker, machine, client site or contractor.'}
      >
        <Select id="rcp-type" value={type} onChange={(e) => setType(e.target.value as RecipientType)}>
          {(Object.keys(RECIPIENT_TYPE_LABEL) as RecipientType[]).map((t) => <option key={t} value={t}>{RECIPIENT_TYPE_LABEL[t]}</option>)}
        </Select>
      </Field>
      {holdsPin(type) && (
        <Field label="User account" htmlFor="rcp-user" help="Links their sign-in, so they can fill in their own job card. A slip they issue or lend to themselves then shows on the Dashboard." error={accounts.error ? "Couldn't load the accounts." : null}>
          <Select id="rcp-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">No account</option>
            {(Array.isArray(accounts.data) ? accounts.data : []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
      )}
      {holdsPin(type) && (
        <Field label="Trade" htmlFor="rcp-trade" help="From Labour rates. It prices this person's hours on a project and decides which allowance they count against. Needed to put them on a crew or record their day." error={trades.error ? "Couldn't load the trades." : null}>
          <Select id="rcp-trade" value={trade} onChange={(e) => setTrade(e.target.value)}>
            <option value="">No trade</option>
            {tradeOptions.map((t) => <option key={t.id} value={t.id}>{t.role}{t.inUse ? '' : ' (no longer in use)'}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Notes" htmlFor="rcp-notes">
        <Textarea id="rcp-notes" rows={2} value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Optional, e.g. employee number or company contact" />
      </Field>
      {error && <Alert tone="danger" title="Cannot save">{error}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>{initial ? 'Save changes' : 'Add recipient'}</Button>
      </div>
    </form>
  );
}
