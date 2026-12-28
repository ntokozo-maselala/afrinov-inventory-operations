// Tools: what is in store and what is out, with whom, and until when (GET
// /tools). A tool is lent, not used up: check it out to a person until a due
// date, and back in when it returns. A loan past its due date is overdue; far
// enough past, it needs a decision: check it in, change its due date, or write
// it off as lost. Tools come in through Receive stock and are counted on Count stock
// like anything else; they are not issued.
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { PageHeader } from '../components/PageHeader';
import { FilterBar, SearchField, FILTER_WIDTH } from '../components/FilterBar';
import { Field, Select } from '../components/Field';
import { Button } from '../components/Button';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Drawer } from '../components/Modal';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
import { useToast } from '../components/Toast';
import { ChangeDueDateForm, CheckInForm, CheckOutForm, LoanDue, RepairForm } from '../components/ToolLoanForms';
import { usePermissions } from '../hooks/usePermissions';
import { formatDate, formatQuantityText } from '../lib/format';
import { lendable, type OpenLoan, type ToolRepairRow, type ToolRow } from '../api/types';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { Badge } from '../components/Badge';
import { HandoverPanel, type HandoverSlip } from '../components/HandoverPanel';
import { describeReceipt, isConfirmed, useReceiptMode } from '../lib/receipts';
import { anyToCheckIn, formatDay, lostWriteOffStates, repairWriteOffState, unitsText, withUnit, type ToolWriteOffState } from '../lib/toolLoans';
import { NoAccess } from '../components/NoAccess';
import { useAuth } from '../auth';
import { reportsFallback } from '../lib/clientRole';

const VIEWS: Array<{ value: string; label: string; loans?: (l: OpenLoan) => boolean }> = [
  { value: 'all', label: 'All tools' },
  { value: 'out', label: 'Checked out' },
  { value: 'due-soon', label: 'Due soon', loans: (l) => l.state === 'DUE_SOON' },
  { value: 'overdue', label: 'Overdue', loans: (l) => l.overdue },
  { value: 'decide', label: 'Needs a decision', loans: (l) => l.state === 'NEEDS_DECISION' },
  { value: 'in', label: 'In store' },
  { value: 'repair', label: 'Held for repair' },
];

/** What can be lent of a tool, across its locations. */
const canLendAny = (t: ToolRow) => t.locations.some((l) => lendable(l) > 0);

/** What is out on these loans, unit by unit, never added across units (F12-7); empty when nothing is. */
const outText = (loans: Array<{ loan: OpenLoan; unit: string }>) => unitsText(loans.map(({ loan, unit }) => ({ quantity: loan.out, unit })));

export function Tools() {
  // GET /tools needs view:reports: HR and Supervisor are told so, and nothing is read.
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Tools" action="see the store's tools" section={reportsFallback(roles)} />;
  }
  return <ToolsView />;
}

function ToolsView() {
  const tools = useApi<ToolRow[]>('/tools');
  const { hasPermission } = usePermissions();
  const canLend = hasPermission('tools:lend');
  const canChangeDue = hasPermission('tools:extend');
  // A damaged tool is repaired or written off by the store (system audit B2).
  const canRepair = hasPermission('inventory:adjust');
  const [repairing, setRepairing] = useState<{ tool: ToolRow; repair: ToolRepairRow; mode: 'repaired' | 'write-off' } | null>(null);
  const toast = useToast();
  // The Dashboard and Recipients link here with ?view=overdue or ?q=<name>.
  const [params] = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [view, setView] = useState(() => (VIEWS.some((v) => v.value === params.get('view')) ? params.get('view')! : 'all'));
  const [checkingOut, setCheckingOut] = useState<{ start?: ToolRow } | null>(null);
  const [checkingIn, setCheckingIn] = useState<ToolRow | null>(null);
  const [changingDue, setChangingDue] = useState<{ tool: ToolRow; loan: OpenLoan } | null>(null);
  // A check-out slip the borrower confirms (ADR-034): straight after it posts, or later from its loan.
  const [handover, setHandover] = useState<{ slip: HandoverSlip; later: boolean; summary?: string } | null>(null);
  const receiptMode = useReceiptMode();

  const all = useMemo(() => tools.data ?? [], [tools.data]);
  const loanFilter = VIEWS.find((v) => v.value === view)?.loans;
  const filtered = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const rows = all.filter((t) => {
      if (view === 'out' && !(Number(t.onLoan) > 0)) return false;
      if (loanFilter && !t.loans.some(loanFilter)) return false;
      if (view === 'in' && !(Number(t.inStore) > 0)) return false;
      if (view === 'repair' && !(t.repairs?.length)) return false;
      const hay = `${t.name} ${t.sku} ${t.serialNumber ?? ''} ${t.loans.map((l) => `${l.recipientName ?? ''} ${l.projectNumber ?? ''}`).join(' ')} ${t.locations.map((l) => l.locationName).join(' ')}`.toLowerCase();
      return terms.every((term) => hay.includes(term));
    });
    // In the due-date views, the most overdue first.
    if (!loanFilter) return rows;
    const latest = (t: ToolRow) => Math.max(...t.loans.filter(loanFilter).map((l) => l.daysLate));
    return [...rows].sort((a, b) => latest(b) - latest(a));
  }, [all, q, view, loanFilter]);
  const allLoans = all.flatMap((t) => t.loans.map((loan) => ({ loan, unit: t.unitOfMeasure })));
  const out = outText(allLoans);
  const overdue = outText(allLoans.filter(({ loan }) => loan.overdue));
  const decide = outText(allLoans.filter(({ loan }) => loan.state === 'NEEDS_DECISION'));

  function done(summary: string, slip?: HandoverSlip) {
    setCheckingOut(null);
    setCheckingIn(null);
    setChangingDue(null);
    // The hand-over step first; its toast after, so none covers the panel's buttons.
    if (slip && receiptMode !== 'off') setHandover({ slip, later: false, summary });
    else toast.success(summary);
    tools.reload();
  }

  const columns: DataTableColumn<ToolRow>[] = [
    {
      key: 'tool',
      header: 'Tool',
      render: (t) => (
        <div>
          <Link to={`/materials/${t.materialId}`} className="btn-link">{t.name}</Link>
          <div className="text-xs text-surface-500 font-mono">{t.sku}{t.serialNumber ? ` · S/N ${t.serialNumber}` : ''}</div>
        </div>
      ),
    },
    {
      key: 'in',
      header: 'In store',
      render: (t) => (
        <div>
          <span className="font-mono">{formatQuantityText(t.inStore)}</span> <span className="text-xs text-surface-500">{t.unitOfMeasure}</span>
          {t.locations.length > 0 && <div className="text-xs text-surface-500">{t.locations.map((l) => (t.locations.length > 1 ? `${l.locationName} (${withUnit(l.quantity, t.unitOfMeasure)})` : l.locationName)).join(', ')}</div>}
          {(t.repairs ?? []).map((r) => (
            <div key={r.id} className="mt-1 text-xs">
              <Badge tone="warning" title={r.note ?? undefined}>{withUnit(r.quantity, t.unitOfMeasure)} held for repair</Badge>
              <span className="text-surface-500"> · {r.locationName}{r.note ? ` · ${r.note}` : ''}</span>
              {repairWriteOffState(r)
                ? <WriteOffStateLink state={repairWriteOffState(r)!} label={`${t.name} at ${r.locationName}`} />
                : canRepair && (
                  <div className="flex gap-1 mt-0.5">
                    <Button size="sm" variant="ghost" onClick={() => setRepairing({ tool: t, repair: r, mode: 'repaired' })} aria-label={`Mark ${t.name} at ${r.locationName} repaired`}>Repaired</Button>
                    <Button size="sm" variant="ghost" onClick={() => setRepairing({ tool: t, repair: r, mode: 'write-off' })} aria-label={`Write off ${t.name} at ${r.locationName}`}>Write off</Button>
                  </div>
                )}
            </div>
          ))}
        </div>
      ),
      width: '11rem',
    },
    {
      key: 'out',
      header: 'Out with',
      render: (t) => (t.loans.length === 0
        ? <span className="text-surface-400">—</span>
        : (
          <ul className="text-sm space-y-1.5">
            {t.loans.map((l) => (
              <li key={l.loanId}>
                <span className="font-medium">{l.recipientName ?? 'Not recorded'}</span>
                <span className="text-surface-500"> · {withUnit(l.out, t.unitOfMeasure)} since {formatDate(l.checkedOutAt)}{l.projectNumber ? ` · ${l.projectNumber}` : ''}</span>
                {lostWriteOffStates(l, t.unitOfMeasure).map((s) => <WriteOffStateLink key={s.to} state={s} label={`${t.name} with ${l.recipientName ?? 'its borrower'}`} />)}
                <div className="flex flex-wrap items-center gap-2">
                  <LoanDue loan={l} />
                  <LoanReceipt loan={l} canConfirm={canLend} onConfirm={() => setHandover({ slip: loanSlip(all, l), later: true })} />
                  {canChangeDue && (
                    <Button size="sm" variant="ghost" onClick={() => setChangingDue({ tool: t, loan: l })} aria-label={`Change the due date of ${t.name} for ${l.recipientName ?? 'its borrower'}`}>
                      Change due date
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )),
    },
    ...(canLend ? [{
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right' as const,
      width: '12rem',
      render: (t: ToolRow) => (
        <div className="flex justify-end gap-2">
          {canLendAny(t) && <Button size="sm" variant="secondary" onClick={() => setCheckingOut({ start: t })}>Check out</Button>}
          {/* Not while all that is out is a lost tool waiting for its write-off (F12-4). */}
          {anyToCheckIn(t.loans) && <Button size="sm" variant="secondary" onClick={() => setCheckingIn(t)}>Check in</Button>}
        </div>
      ),
    }] : []),
  ];

  const summary = [`${filtered.length} of ${all.length} tools`, out ? `${out} out` : 'none out'];
  if (overdue) summary.push(`${overdue} overdue`);
  if (decide) summary.push(`${decide} to decide on`);

  return (
    <div>
      <PageHeader
        title="Tools"
        description="Tools are checked out, not used up: check one out to the person taking it until a due date, and check it back in when it returns. New tools come in through Receive stock."
        actions={canLend && (
          <Button variant="primary" size="sm" leadingIcon={<Icon.Wrench size={14} />} onClick={() => setCheckingOut({})} disabled={!all.some(canLendAny)}>
            Check out tools
          </Button>
        )}
      />

      <FilterBar
        onClear={q || view !== 'all' ? () => { setQ(''); setView('all'); } : undefined}
        count={tools.loading ? 'Loading…' : summary.join(' · ')}
      >
        <SearchField id="tools-search" value={q} onChange={setQ} placeholder="Tool, code, serial number, person or project…" />
        <Field label="Show" htmlFor="tools-view" className={FILTER_WIDTH}>
          <Select id="tools-view" value={view} onChange={(e) => setView(e.target.value)}>
            {VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
          </Select>
        </Field>
      </FilterBar>

      <p className="text-sm text-surface-500 mb-3">
        Active tools only. <Link to="/materials?section=TOOLS" className="btn-link">Every tool is on Materials</Link>, and so is the Tooling, PPE &amp; Electrical category, which isn&rsquo;t checked out.
      </p>

      {tools.error && !tools.stale && <ErrorState error={tools.error} onRetry={tools.reload} />}
      {tools.stale && <StaleDataNotice error={tools.error} onRetry={tools.reload} />}
      {(!tools.error || tools.stale) && (
        <DataTable
          ariaLabel="Tools"
          rows={filtered}
          rowKey={(t) => t.materialId}
          columns={columns}
          isLoading={tools.loading}
          emptyState={all.length === 0
            ? <EmptyState title="No tools yet" description="Add tools on Materials with the category Tools, then receive them into the store." />
            : <EmptyState title="No tools match" description="Try clearing the filters." />}
        />
      )}

      {checkingOut && (
        <Drawer open onClose={() => setCheckingOut(null)} title="Check out tools" description="Who takes them, which tools, and when they are due back. They come off the shelf until they are checked in." width="md">
          <CheckOutForm tools={all} start={checkingOut.start} onCancel={() => setCheckingOut(null)} onDone={done} />
        </Drawer>
      )}
      {handover && (
        <HandoverPanel
          slip={handover.slip}
          mode={receiptMode}
          later={handover.later}
          onClose={() => { if (handover.summary) toast.success(handover.summary); setHandover(null); tools.reload(); }}
        />
      )}
      {checkingIn && (
        <Drawer open onClose={() => setCheckingIn(null)} title={`Check in: ${checkingIn.name}`} description="How many came back from each check-out, and in what condition. A lost tool is written off." width="md">
          <CheckInForm tool={checkingIn} onCancel={() => setCheckingIn(null)} onDone={done} />
        </Drawer>
      )}
      {repairing && (
        <Drawer open onClose={() => setRepairing(null)} title={repairing.mode === 'repaired' ? `Repaired: ${repairing.tool.name}` : `Write off: ${repairing.tool.name}`} description={repairing.mode === 'repaired' ? 'It can be lent again.' : 'Written off as damaged. Over the write-off limit, someone else approves it first.'} width="md">
          <RepairForm tool={repairing.tool} repair={repairing.repair} mode={repairing.mode} onCancel={() => setRepairing(null)} onDone={(m) => { setRepairing(null); toast.success(m); tools.reload(); }} />
        </Drawer>
      )}
      {changingDue && (
        <Drawer open onClose={() => setChangingDue(null)} title={`Due date: ${changingDue.tool.name}`} description="A new due date for this check-out, later or earlier, and why." width="md">
          <ChangeDueDateForm tool={changingDue.tool} loan={changingDue.loan} onCancel={() => setChangingDue(null)} onDone={done} />
        </Drawer>
      )}
    </div>
  );
}

/** A check-out slip as the hand-over step shows it: every tool still out on it. */
function loanSlip(tools: ToolRow[], loan: OpenLoan): HandoverSlip {
  const lines = tools.flatMap((t) => t.loans.filter((l) => l.slipId === loan.slipId).map((l) => ({ key: l.loanId, sku: t.sku, name: t.name, quantity: l.quantity, unit: t.unitOfMeasure })));
  return {
    id: loan.slipId!, kind: 'LOAN', recipientId: loan.recipientId, recipientName: loan.recipientName,
    recipientType: loan.recipientType ?? null, note: `Due back ${formatDay(loan.dueOn)}`, lines,
  };
}

/**
 * A tool write-off that is open (ADR-045): waiting for approval, or sent back
 * for changes. Nothing about the tool changes until it is decided, so it is
 * dealt with on Write-offs to approve.
 */
function WriteOffStateLink({ state, label }: { state: ToolWriteOffState; label: string }) {
  return (
    <div className="text-xs mt-0.5">
      <Link to={state.to} className={state.tone === 'warning' ? 'text-warning-700 font-medium underline' : 'text-surface-500 underline'} aria-label={`${state.text}: ${label}`}>
        {state.text}
      </Link>
    </div>
  );
}

/** Whether the borrower confirmed the check-out (ADR-034), and a way to do it now. */
function LoanReceipt({ loan, canConfirm, onConfirm }: { loan: OpenLoan; canConfirm: boolean; onConfirm: () => void }) {
  if (!loan.slipId) return null;
  const d = describeReceipt(loan.receipt, loan.recipientName);
  if (isConfirmed(loan.receipt) && !loan.receipt?.changed) return <Badge tone="success" title={d.text}>Confirmed</Badge>;
  return (
    <span className="inline-flex items-center gap-1">
      <Badge tone={d.tone} title={d.text}>{d.badge}</Badge>
      {canConfirm && !isConfirmed(loan.receipt) && (
        <Button size="sm" variant="ghost" onClick={onConfirm} aria-label={`Confirm the check-out with ${loan.recipientName ?? 'the borrower'}`}>Confirm</Button>
      )}
    </span>
  );
}
