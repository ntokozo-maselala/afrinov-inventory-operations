import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { usePermissions } from '../hooks/usePermissions';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Button } from '../components/Button';
import { Input, Field, Select, Textarea } from '../components/Field';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { Drawer, Modal } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { useToast } from '../components/Toast';
import { Icon } from '../components/Icon';
import { Alert } from '../components/Alert';
import { api, type ApiError } from '../api/client';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { ResetPinDialog, SetPinDialog } from '../components/RecipientPinDialogs';
import { holdsPin } from '../lib/receipts';
import { formatNumber } from '../lib/format';

export type RecipientType = 'WORKER' | 'MACHINE' | 'SITE' | 'CONTRACTOR';

export interface Recipient {
  id: string;
  name: string;
  type: RecipientType;
  notes?: string | null;
  active: boolean;
  /** The person's user account, so a slip they issue to themselves shows (system audit F5). */
  userId?: string | null;
  /**
   * Counter PIN (ADR-034): whether one is set, and whether it locked after too
   * many wrong tries. Only for whoever issues or lends; the wrong tries and
   * unlocks only for the store (F20-5): the server leaves out what a reader
   * may not see.
   */
  pinSet?: boolean;
  pinLocked?: boolean;
  pinFailedTries?: number;
  /** Unlocks in the last 30 days: each gives more guesses (edge case E6). */
  pinUnlocks30d?: number;
  /** A worker's or contractor's trade, from Labour rates (ADR-060): prices their hours on a project. */
  labourRateId?: string | null;
  labourRate?: { id: string; role: string; active?: boolean } | null;
  /**
   * Tools they still have out, and how much of that is overdue, counted on the
   * server for every reader (F20-3): one entry per unit, so a cable in metres
   * never adds to drills counted each.
   */
  toolsOut?: ToolsOutInUnit[];
}

export interface ToolsOutInUnit { unit: string; out: number; overdue: number }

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

// Its own keys only: `in` would take ?type=toString.
const isType = (v: string): v is RecipientType => Object.prototype.hasOwnProperty.call(RECIPIENT_TYPE_LABEL, v);
/** "2", or "12.5 m" for a tool kept in a measured unit. */
const amount = (n: number, unit: string) => (unit === 'each' ? formatNumber(n) : `${formatNumber(n)} ${unit}`);
const toolsOf = (r: Recipient) => r.toolsOut ?? [];
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const listOf = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** What a person loses as a machine or site, as the server names it (F20-2). */
export function personDetailsOf(r: Recipient): string[] {
  return [
    ...(r.pinSet ? ['counter PIN'] : []),
    ...(r.labourRate ? [`trade (${r.labourRate.role})`] : []),
    ...(r.userId ? ['user account'] : []),
  ];
}

/** Why deactivating someone with tools out is asked first (F20-1). */
function toolsOutWarning(r: Recipient): string {
  const tools = toolsOf(r);
  const counted = tools.length === 1 && tools[0]!.unit === 'each' ? tools[0]!.out : null;
  const out = tools.map((t) => (t.unit === 'each' ? plural(t.out, 'tool') : `${amount(t.out, t.unit)} of tools`)).join(' and ');
  const late = tools.filter((t) => t.overdue > 0).map((t) => amount(t.overdue, t.unit)).join(' and ');
  return `${r.name} still has ${out} out${late ? `, ${late} overdue` : ''}. Check ${counted === 1 ? 'it' : 'them'} in first if you can. `
    + `Once deactivated, nothing more can be issued or lent to them; the tools stay on loan to them, and their row stays on this list until the tools come back.`;
}

// The people and places stock is issued to ("Issued To").
export function Recipients() {
  const recipients = useApi<Recipient[]>('/recipients');
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('recipients:manage');
  const canReturn = hasPermission('inventory:return');
  // The Workshop Manager keeps the labour rates, so sets a person's trade too (F20-4).
  const canSetTrade = !canManage && hasPermission('trade:set');
  // Whoever works the counter sees whether a PIN is set or locked; the server sends nobody else any of it (F20-5).
  const seesPins = canManage || hasPermission('inventory:issue') || hasPermission('tools:lend');
  // Tools and Stock used are behind view:reports, so a link to them is offered only to those who can open them (F20-3).
  const seesReports = hasPermission('reports:view');

  // Search, Type and Show inactive live in the link, so a reload keeps them and the view can be shared (F20-6).
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const q = params.get('q') ?? '';
  const typeParam = params.get('type') ?? '';
  const type: RecipientType | '' = isType(typeParam) ? typeParam : '';
  const showInactive = params.get('inactive') === '1';

  const [editing, setEditing] = useState<Recipient | 'new' | null>(null);
  const [pinFor, setPinFor] = useState<{ recipient: Recipient; action: 'set' | 'reset' } | null>(null);
  const [tradeFor, setTradeFor] = useState<Recipient | null>(null);
  const [deactivating, setDeactivating] = useState<{ recipient: Recipient; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const all = recipients.data ?? [];
  const needle = q.trim().toLowerCase();
  const filtered = all.filter((r) => {
    // Someone inactive who still has tools out stays in view, so the tools aren't forgotten (F20-1).
    if (!showInactive && !r.active && toolsOf(r).length === 0) return false;
    if (type && r.type !== type) return false;
    // A name, or the notes, where an employee number is kept (F20-6).
    return !needle || r.name.toLowerCase().includes(needle) || (r.notes ?? '').toLowerCase().includes(needle);
  });

  async function setActive(r: Recipient, active: boolean, confirmToolsOut = false) {
    setBusy(true);
    try {
      await api.patch(`/recipients/${r.id}`, { active, ...(confirmToolsOut ? { confirmToolsOut: true } : {}) });
      setDeactivating(null);
      if (active) toast.success(`${r.name} reactivated`);
      else toast.success(`${r.name} deactivated`, confirmToolsOut ? 'Their row stays on the list until the tools come back.' : undefined);
      recipients.reload();
    } catch (err) {
      const e = err as ApiError;
      // A tool lent since the page loaded: the server names it, and asks as the page would have (F20-1).
      if (!active && !confirmToolsOut && e.details?.confirm === 'TOOLS_OUT') setDeactivating({ recipient: r, message: e.message });
      else toast.error('Could not update recipient', e.message);
    } finally {
      setBusy(false);
    }
  }

  function deactivate(r: Recipient) {
    if (toolsOf(r).length > 0) setDeactivating({ recipient: r, message: toolsOutWarning(r) });
    else void setActive(r, false);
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

  const filtering = !!(q || type);

  return (
    <div>
      <PageHeader
        title="Recipients"
        description="The people and places stock is issued to: workers, machines, client sites and contractors."
        actions={canManage && <Button variant="primary" size="sm" leadingIcon={<Icon.Plus size={14} />} onClick={() => setEditing('new')}>Add recipient</Button>}
      />

      <FilterBar count={recipients.loading ? 'Loading…' : `${filtered.length} of ${all.length}`}>
        <SearchField id="recipients-search" value={q} onChange={(v) => setParam('q', v)} placeholder="Name or notes…" />
        <Field label="Type" htmlFor="recipients-type" className={FILTER_WIDTH}>
          <Select id="recipients-type" value={type} onChange={(e) => setParam('type', e.target.value)}>
            <option value="">All types</option>
            {(Object.keys(RECIPIENT_TYPE_LABEL) as RecipientType[]).map((t) => <option key={t} value={t}>{RECIPIENT_TYPE_LABEL[t]}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm text-surface-600 pb-2">
          <input type="checkbox" checked={showInactive} onChange={(e) => setParam('inactive', e.target.checked ? '1' : '')} />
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
            canManage, canReturn, canSetTrade, seesPins, seesReports, busy,
            onEdit: setEditing, onDeactivate: deactivate, onReactivate: (r) => void setActive(r, true), onTrade: setTradeFor,
            onPin: (recipient, action) => (action === 'unlock' ? void unlockPin(recipient) : setPinFor({ recipient, action })),
          })}
          emptyState={<EmptyState
            title={filtering ? 'No recipients match your filters' : 'No recipients yet'}
            description={filtering ? 'Try clearing your filters.' : 'Add the workers, machines, sites and contractors stock is issued to.'}
            action={!filtering && canManage && <Button variant="primary" onClick={() => setEditing('new')}>Add your first recipient</Button>}
          />}
        />
      )}

      {deactivating && (
        <ConfirmDialog
          open
          onClose={() => setDeactivating(null)}
          onConfirm={() => void setActive(deactivating.recipient, false, true)}
          title={`Deactivate ${deactivating.recipient.name}?`}
          description={deactivating.message}
          confirmLabel="Deactivate anyway"
          destructive
          loading={busy}
        />
      )}

      {pinFor?.action === 'set' && (
        <SetPinDialog recipient={pinFor.recipient} onClose={() => setPinFor(null)} onSaved={() => { setPinFor(null); recipients.reload(); toast.success(`PIN set for ${pinFor.recipient.name}`); }} />
      )}
      {pinFor?.action === 'reset' && (
        <ResetPinDialog recipient={pinFor.recipient} onClose={() => setPinFor(null)} onSaved={() => { setPinFor(null); recipients.reload(); toast.success(`${pinFor.recipient.name}’s PIN was reset`, 'They can sign until a new PIN is set.'); }} />
      )}
      {tradeFor && (
        <TradeDialog recipient={tradeFor} onClose={() => setTradeFor(null)} onSaved={() => { setTradeFor(null); recipients.reload(); toast.success(`${tradeFor.name}’s trade is saved`); }} />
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

/** A trade out of use on Labour rates is marked, in the list as in the form (F20-9). */
function TradeName({ trade }: { trade: { role: string; active?: boolean } }) {
  return (
    <span>
      {trade.role}
      {trade.active === false && <span className="block text-xs text-warning-700">No longer in use</span>}
    </span>
  );
}

function columns({ canManage, canReturn, canSetTrade, seesPins, seesReports, busy, onEdit, onDeactivate, onReactivate, onTrade, onPin }: {
  canManage: boolean;
  canReturn: boolean;
  canSetTrade: boolean;
  seesPins: boolean;
  seesReports: boolean;
  busy: boolean;
  onEdit: (r: Recipient) => void;
  onDeactivate: (r: Recipient) => void;
  onReactivate: (r: Recipient) => void;
  onTrade: (r: Recipient) => void;
  onPin: (r: Recipient, action: 'set' | 'reset' | 'unlock') => void;
}): DataTableColumn<Recipient>[] {
  return [
    {
      // The notes sit under the name, on one line, so the table stays readable (F20-8).
      key: 'name', header: 'Name',
      render: (r) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{r.name}</span>
            {!r.active && <Badge tone="neutral" dot>Inactive</Badge>}
          </div>
          {r.notes && <div className="max-w-[24rem] truncate text-xs text-surface-500" title={r.notes}>{r.notes}</div>}
        </div>
      ),
    },
    { key: 'type', header: 'Type', render: (r) => <Badge tone={TYPE_TONE[r.type]}>{RECIPIENT_TYPE_LABEL[r.type]}</Badge>, width: '8rem' },
    ...(seesPins ? [{
      // Workers and contractors confirm what they take with it; a machine or site, by whoever collects (ADR-034).
      key: 'pin', header: 'Counter PIN', width: '12rem',
      render: (r: Recipient) => {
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
    }] : []),
    {
      key: 'trade', header: 'Trade', width: '11rem',
      render: (r) => {
        if (!holdsPin(r.type)) return <span className="text-surface-300">—</span>;
        return (
          <div className="flex flex-wrap items-center gap-1">
            {r.labourRate ? <TradeName trade={r.labourRate} /> : <span className="text-surface-300">—</span>}
            {canSetTrade && r.active && (
              <Button size="sm" variant="ghost" onClick={() => onTrade(r)} aria-label={`Set ${r.name}’s trade`}>{r.labourRate ? 'Change' : 'Set trade'}</Button>
            )}
          </div>
        );
      },
    },
    {
      // Counted on the server, so every reader sees them; the link only for those who can open Tools (F20-3).
      key: 'tools', header: 'Tools out', align: 'right' as const, width: '7rem',
      render: (r) => {
        const tools = toolsOf(r);
        if (tools.length === 0) return <span className="text-surface-300">—</span>;
        const out = tools.map((t) => amount(t.out, t.unit)).join(' + ');
        const late = tools.filter((t) => t.overdue > 0).map((t) => amount(t.overdue, t.unit)).join(' + ');
        return (
          <div>
            {seesReports
              ? <Link to={`/tools?q=${encodeURIComponent(r.name)}`} className="btn-link font-mono">{out}</Link>
              : <span className="font-mono">{out}</span>}
            {late && <div className="text-xs font-medium text-danger-600">{late} overdue</div>}
          </div>
        );
      },
    },
    ...(seesReports || canReturn ? [{
      // What was issued to them this month, less returns; and unused stock they bring back. One column (F20-8).
      key: 'stock', header: 'Stock', width: '8rem',
      render: (r: Recipient) => (
        <div className="flex flex-col items-start text-sm">
          {seesReports && <Link to={`/reports/consumption?recipientId=${encodeURIComponent(r.id)}`} className="btn-link">Used this month</Link>}
          {canReturn && <Link to={`/stock/return?recipientId=${encodeURIComponent(r.id)}`} className="btn-link">Return stock</Link>}
        </div>
      ),
    }] : []),
    ...(canManage ? [{
      key: 'actions', header: '', align: 'right' as const, width: '12rem',
      render: (r: Recipient) => (
        <div className="flex items-center justify-end gap-1">
          <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => onEdit(r)}>Edit</Button>
          {r.active
            ? <Button size="sm" variant="ghost" onClick={() => onDeactivate(r)} disabled={busy}>Deactivate</Button>
            : <Button size="sm" variant="ghost" onClick={() => onReactivate(r)} disabled={busy}>Reactivate</Button>}
        </div>
      ),
    }] : []),
  ];
}

type Trade = { id: string; role: string; inUse: boolean };

/** The trades in use, by name (ADR-060), and the one this person has even once its rate is out of use, so a form shows what is saved. */
function useTradeOptions(initial?: Recipient): { options: Trade[]; error: boolean } {
  const trades = useApi<Array<{ id: string; role: string }>>('/trades');
  const inUse = Array.isArray(trades.data) ? trades.data : [];
  const options = [
    ...inUse.map((t) => ({ ...t, inUse: true })),
    ...(initial?.labourRate && !inUse.some((t) => t.id === initial.labourRate!.id) ? [{ id: initial.labourRate.id, role: initial.labourRate.role, inUse: false }] : []),
  ];
  return { options, error: !!trades.error };
}

/** A person's trade, for the Workshop Manager, who keeps the labour rates (F20-4). */
function TradeDialog({ recipient, onClose, onSaved }: { recipient: Recipient; onClose: () => void; onSaved: () => void }) {
  const [trade, setTrade] = useState(recipient.labourRateId ?? '');
  const { options, error: loadError } = useTradeOptions(recipient);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api.put(`/recipients/${recipient.id}/trade`, { labourRateId: trade || null });
      onSaved();
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${recipient.name}’s trade`}
      description="From Labour rates. It prices their hours on a project and decides which allowance they count against."
      size="sm"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" onClick={() => void save()} loading={busy} disabled={trade === (recipient.labourRateId ?? '')}>Save trade</Button>
      </>}
    >
      <Field label="Trade" htmlFor="trade-only" error={loadError ? "Couldn't load the trades." : null}>
        <Select id="trade-only" value={trade} onChange={(e) => setTrade(e.target.value)}>
          <option value="">No trade</option>
          {options.map((t) => <option key={t.id} value={t.id}>{t.role}{t.inUse ? '' : ' (no longer in use)'}</option>)}
        </Select>
      </Field>
      {error && <Alert tone="danger" title="Not saved" className="mt-3">{error}</Alert>}
    </Modal>
  );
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
  const { options: tradeOptions, error: tradesError } = useTradeOptions(initial);
  // The accounts this recipient may be linked to: none linked to someone else, and not the system's own Admin (F20-7).
  const accounts = useApi<Array<{ id: string; name: string }>>(`/users/lookup?forRecipient=${encodeURIComponent(initial?.id ?? 'new')}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the server named, when it saw more than this form did (a PIN set meanwhile).
  const [serverDrops, setServerDrops] = useState<string[] | null>(null);
  // A person made a machine or site loses these, and changing back won't bring them back (F20-2).
  const leaving = !!initial && holdsPin(initial.type) && !holdsPin(type);
  const drops = leaving ? (serverDrops ?? personDetailsOf(initial)) : [];
  const first = initial?.name.split(' ')[0] ?? '';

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
        // The warning was on the form when this was saved.
        ...(drops.length > 0 ? { confirmDropPerson: true } : {}),
      };
      if (initial) await api.patch(`/recipients/${initial.id}`, body);
      else await api.post('/recipients', body);
      onSaved(name.trim());
    } catch (err) {
      const e = err as ApiError;
      const named = e.details?.confirm === 'DROP_PERSON' && Array.isArray(e.details.drops) ? (e.details.drops as string[]) : null;
      // A PIN, trade or account given meanwhile: show what goes now, and the next save confirms it.
      if (named && leaving) { setServerDrops(named); setError(null); }
      else setError(e.message);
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
        <Select id="rcp-type" value={type} onChange={(e) => { setType(e.target.value as RecipientType); setServerDrops(null); }}>
          {(Object.keys(RECIPIENT_TYPE_LABEL) as RecipientType[]).map((t) => <option key={t} value={t}>{RECIPIENT_TYPE_LABEL[t]}</option>)}
        </Select>
      </Field>
      {drops.length > 0 && (
        <Alert tone="warning" title={`This takes away ${first}’s ${listOf(drops)}`}>
          A {RECIPIENT_TYPE_LABEL[type].toLowerCase()} has none of these. Changing {first} back to a {RECIPIENT_TYPE_LABEL[initial!.type].toLowerCase()} later won’t bring {drops.length === 1 ? 'it' : 'them'} back:
          {' '}a PIN is chosen again at the counter, and a trade or account set again.
        </Alert>
      )}
      {holdsPin(type) && (
        <Field label="User account" htmlFor="rcp-user" help="Links their sign-in, so they can fill in their own job card. A slip they issue or lend to themselves then shows on the Dashboard. Accounts already linked to someone else aren’t listed." error={accounts.error ? "Couldn't load the accounts." : null}>
          <Select id="rcp-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">No account</option>
            {(Array.isArray(accounts.data) ? accounts.data : []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </Select>
        </Field>
      )}
      {holdsPin(type) && (
        <Field label="Trade" htmlFor="rcp-trade" help="From Labour rates. It prices this person's hours on a project and decides which allowance they count against. Needed to put them on a crew or record their day." error={tradesError ? "Couldn't load the trades." : null}>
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
        <Button variant="primary" type="submit" loading={busy}>
          {!initial ? 'Add recipient' : drops.length > 0 ? `Save as a ${RECIPIENT_TYPE_LABEL[type].toLowerCase()}` : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
