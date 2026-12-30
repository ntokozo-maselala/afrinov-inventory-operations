import { useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../components/Button';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { Badge } from '../components/Badge';
import { EmptyState } from '../components/EmptyState';
import { StockStatusBadge } from '../components/StockStatusBadge';
import { useApi } from '../hooks/useApi';
import { useStatusBands } from '../hooks/useStatusBands';
import { formatNumber, formatDateTime } from '../lib/format';
import { orderKindOf } from '../lib/orderKind';
import { formatCurrency } from '../lib/currency';
import { categoryLabel } from '../lib/categories';
import type { ReportResult, ReportInventoryLine } from '../api/reportTypes';
import type { StockStatusItem } from './StockStatus';
import type { ToolRow } from '../api/types';
import { LOCATION_STATUS_LABEL, loanText } from '../lib/stockStatus';
import { usePermissions, PERMISSION_ROLES } from '../hooks/usePermissions';
import { useAuth } from '../auth';
import { NoAccess } from '../components/NoAccess';
import { reportsFallback } from '../lib/clientRole';
import { activeAdminCount, MIN_ADMINS } from '../lib/admins';
import { dashboardNotice, type BackupHealth } from '../lib/backups';
import { reconciliationCard, type ReconciliationHealth } from '../lib/stockReconciliation';
import { PROCUREMENT_ENABLED } from '../config/features';
import { useReceiptModeSetting } from '../lib/receipts';
import { DashboardLocationDonut, DashboardValueBarChart, type RoomOf } from './DashboardCharts';
import './Dashboard.css';

/** GET /reports/stock-value: current stock on hand, valued per category. */
export interface StockValue {
  currency: string;
  categories: Array<{ category: string; items: number; itemsInStock: number; value: number; unpriced: number; share: number }>;
  total: { items: number; itemsInStock: number; value: number; unpriced: number };
  /** Stores and Projects totals (materials sections roadmap, Phase 4). */
  sections?: Record<'STORES' | 'PROJECTS', { items: number; itemsInStock: number; value: number; unpriced: number }>;
  /** Projects material per project; null projectNumber for items with no project yet. */
  projects?: Array<{
    projectNumber: string | null; name: string | null; status: string | null; items: number; itemsInStock: number; value: number; unpriced: number;
    /** Items held as Stores stock, left from before: the only stock Move to Stores takes. */
    leftovers?: number;
  }>;
  /** Stores only: Projects material is bought per job, so never urgent or out of stock. */
  status: { URGENT: number; WARNING: number; OK: number; NOT_SET: number; outOfStock: number };
}

const STATUS_TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = {
  IN_STOCK: 'success',
  LOW_STOCK: 'warning',
  OUT_OF_STOCK: 'danger',
};

/**
 * The orders the signed-in approver can approve now (every line priced, the
 * total within their limit, as the server decides), and how many more are
 * pending but need prices or a higher limit. Links to their approval queue.
 */
function approvalCard(mine: Waiting[], pending: Waiting[] | null, sides: { projects: boolean; stores: boolean }) {
  // Only the kinds this person signs count as "more": someone who signs Stores
  // orders alone isn't told about project orders (Qodo, PR #120).
  const theirs = pending?.filter((o) => (orderKindOf(o) === 'projects' ? sides.projects : sides.stores)) ?? null;
  const others = theirs ? Math.max(0, theirs.length - mine.length) : 0;
  const more = others === 1 ? '1 more waiting on prices or someone else' : `${formatNumber(others)} more waiting on prices or someone else`;
  // Each side approves in its own section (Stores and Procurement Separation
  // Roadmap): stock orders in Order stock, project orders in Procurement.
  // Someone who approves both opens the side that has orders waiting.
  const projectsWaiting = mine.filter((o) => orderKindOf(o) === 'projects').length;
  const storesWaiting = mine.length - projectsWaiting;
  const toProjects = sides.projects && (!sides.stores || projectsWaiting > 0 || storesWaiting === 0);
  const both = projectsWaiting > 0 && storesWaiting > 0
    ? ` (${formatNumber(projectsWaiting)} purchase, ${formatNumber(storesWaiting)} stock)`
    : '';
  return {
    label: 'Pending Approvals', value: formatNumber(mine.length),
    tone: mine.length > 0 ? 'warning' as const : 'neutral' as const,
    note: mine.length > 0
      ? (others > 0 ? `waiting for you${both} · ${more}` : `waiting for your approval${both}`)
      : (others > 0 ? more : 'nothing waiting for you'),
    to: toProjects ? '/purchase-orders?status=mine' : '/stock/orders?status=mine',
  };
}

/**
 * For someone who may approve but holds no signing role (an Admin): the orders
 * waiting for their signers, not a queue of their own that is always empty.
 */
function waitingForSignersCard(pending: Waiting[] | null, sides: { projects: boolean; stores: boolean }, failed = false) {
  if (failed) return { label: 'Orders waiting', value: 'Unavailable', tone: 'neutral' as const, note: 'Orders could not be loaded', to: undefined };
  const theirs = pending?.filter((o) => (orderKindOf(o) === 'projects' ? sides.projects : sides.stores)) ?? null;
  const projects = theirs?.filter((o) => orderKindOf(o) === 'projects').length ?? 0;
  return {
    label: 'Orders waiting', value: theirs === null ? '—' : formatNumber(theirs.length), tone: 'neutral' as const,
    note: theirs === null ? 'Loading orders' : theirs.length === 0 ? 'none waiting to be signed' : 'for their signers · you sign only with a signing role',
    to: sides.projects && (!sides.stores || projects > 0) ? '/purchase-orders' : '/stock/orders',
  };
}

/** An order in an approval queue: its project tells which side approves it. */
interface Waiting { projectNumber?: string | null }

/** Tools out on loan, how many are overdue and how many need a decision, linking to the Tools page. */
function toolsCard(tools: ToolRow[]) {
  const loans = tools.flatMap((tool) => tool.loans);
  const count = (of: typeof loans) => of.reduce((n, loan) => n + Number(loan.out), 0);
  const out = count(loans);
  const overdue = count(loans.filter((loan) => loan.overdue));
  const decide = count(loans.filter((loan) => loan.state === 'NEEDS_DECISION'));
  const note = out === 0 ? 'all in store'
    : overdue === 0 ? 'none overdue'
      : decide > 0 ? `${formatNumber(overdue)} overdue, ${formatNumber(decide)} need${decide === 1 ? 's' : ''} a decision`
        : `${formatNumber(overdue)} overdue`;
  return {
    label: 'Tools checked out', value: formatNumber(out),
    tone: overdue > 0 ? 'danger' as const : 'neutral' as const,
    note,
    to: decide > 0 ? '/tools?view=decide' : overdue > 0 ? '/tools?view=overdue' : '/tools?view=out',
  };
}

const HEALTH_SEGMENTS = [
  { key: 'URGENT', label: 'Urgent', color: 'bg-danger-500', text: 'text-danger-700' },
  { key: 'WARNING', label: 'Warning', color: 'bg-warning-500', text: 'text-warning-700' },
  { key: 'OK', label: 'In range', color: 'bg-success-500', text: 'text-success-700' },
  { key: 'NOT_SET', label: 'No required stock', color: 'bg-surface-400', text: 'text-surface-500' },
] as const;

/** The Stores totals the status counts belong to (the overall totals from a server without sections). */
interface PendingReceipts { since: string; days: number; issues: number; loans: number; oldestAt: string | null; disputed: number; oldestDisputedAt: string | null }

/** Slips of the last 30 days nobody has confirmed (ADR-034), linking to them. */
function receiptCard(p: PendingReceipts) {
  const total = p.issues + p.loans;
  const parts = [p.issues ? `${formatNumber(p.issues)} issue${p.issues === 1 ? '' : 's'}` : null, p.loans ? `${formatNumber(p.loans)} tool loan${p.loans === 1 ? '' : 's'}` : null].filter(Boolean);
  return {
    label: 'Slips not confirmed',
    value: formatNumber(total),
    tone: total > 0 ? 'warning' as const : 'neutral' as const,
    note: total === 0 ? `none in the last ${p.days} days` : `${parts.join(', ')} · last ${p.days} days`,
    to: p.issues > 0 ? `/movements?report=issued&view=cards&from=${p.since.slice(0, 10)}&receipt=unconfirmed` : p.loans > 0 ? '/tools?view=out' : undefined,
  };
}

/**
 * Slips the person collecting said were wrong, of any age, for whoever corrects
 * them: the store controller, with Admin as cover (edge case E2, owner's answer).
 */
function disputedCard(p: PendingReceipts) {
  return {
    label: 'Disputed slips',
    value: formatNumber(p.disputed),
    tone: 'danger' as const,
    note: 'said to be wrong · check and correct',
    to: `/movements?report=issued&view=cards&from=${(p.oldestDisputedAt ?? p.since).slice(0, 10)}&receipt=disputed`,
  };
}

function stores(v: StockValue): { items: number; itemsInStock: number } {
  return v.sections?.STORES ?? v.total;
}

/** For Admins while fewer than two hold the role (ADR-036): nobody could reset a lone Admin's password. */
function adminsCard(count: number) {
  return {
    label: 'Admins',
    value: formatNumber(count),
    tone: 'warning' as const,
    note: `keep ${MIN_ADMINS} · one resets the other's password`,
    to: '/settings/users',
  };
}

/**
 * For Admins while a two-person check is switched off (system audit C9): the
 * second person is gone until it is switched back on.
 */
export function checksOffCard(values: Record<string, unknown> | null | undefined, procurement: boolean) {
  if (!values) return null;
  const off = [
    values['inventory.requireWriteOffApproval'] === false ? 'write-off approval' : null,
    procurement && values['purchaseOrders.requireApprovalBeforeProcessing'] === false ? 'order approval' : null,
  ].filter((x): x is string => !!x);
  if (off.length === 0) return null;
  return {
    label: 'Second person', value: 'Off', tone: 'warning' as const,
    note: `${off.join(' and ')} switched off`,
    to: off[0] === 'write-off approval' ? '/settings/inventory' : '/settings/purchase-orders',
  };
}

/** Defaults the workbook import applied, still to confirm or put right (ADR-048). */
export function dataChecksCard(s: { open: number } | null | undefined, pricesOnly = false) {
  if (!s || !(s.open > 0)) return null;
  // Whoever sets prices sees only the prices the import left to settle (F22-2).
  return { label: 'Data to check', value: formatNumber(s.open), tone: 'warning' as const, note: pricesOnly ? 'prices the workbook import left to settle' : 'defaults the workbook import took', to: '/data-to-check' };
}

/** Write-offs waiting for approval, and how long the oldest has (system audit C8). */
export function writeOffsWaitingCard(s: { waiting: number; oldestDays: number | null } | null | undefined) {
  if (!s || !(s.waiting > 0)) return null;
  const old = s.oldestDays ?? 0;
  return {
    label: 'Write-offs waiting', value: formatNumber(s.waiting), tone: old >= 7 ? 'warning' as const : 'neutral' as const,
    note: old === 0 ? 'oldest asked for today' : `oldest waiting ${old} day${old === 1 ? '' : 's'}`,
    to: '/stock/write-offs',
  };
}

/** The person's own adjustments an approver sent back to them for changes (ADR-044): nothing is posted until they send them again. */
export function writeOffsSentBackCard(s: { sentBackToMe?: number } | null | undefined) {
  if (!s || !((s.sentBackToMe ?? 0) > 0)) return null;
  return {
    label: 'Sent back to you', value: formatNumber(s.sentBackToMe!), tone: 'warning' as const,
    note: s.sentBackToMe === 1 ? 'adjustment to change and send again' : 'adjustments to change and send again',
    to: '/stock/write-offs',
  };
}

/** Project issues waiting for the Workshop Manager (ADR-043): material stays in the store until then. */
export function issuesWaitingCard(s: { waiting: number; oldestDays: number | null } | null | undefined) {
  if (!s || !(s.waiting > 0)) return null;
  const old = s.oldestDays ?? 0;
  return {
    label: 'Issues to approve', value: formatNumber(s.waiting), tone: old >= 2 ? 'warning' as const : 'neutral' as const,
    note: old === 0 ? 'oldest asked for today' : `oldest waiting ${old} day${old === 1 ? '' : 's'}`,
    to: '/stock/issue-approvals',
  };
}

/** Slips someone issued or lent to themselves in the last 30 days (system audit F5). */
export interface SelfIssued { days: number; slips: Array<{ issueId: string; kind: 'ISSUE' | 'LOAN'; postedAt: string; by: { id: string; name: string } }> }

export function selfIssuedCard(data: SelfIssued | null | undefined) {
  if (!data || !Array.isArray(data.slips) || data.slips.length === 0) return null;
  const names = [...new Set(data.slips.map((x) => x.by.name))];
  return {
    label: 'Issued to themselves', value: formatNumber(data.slips.length), tone: 'warning' as const,
    note: `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` and ${names.length - 2} more` : ''} · last ${data.days} days`,
    to: `/movements?report=issued&from=${data.slips.at(-1)!.postedAt.slice(0, 10)}`,
  };
}

/** For Admins when backups failed, are late, stay on the server, or no restore was tested lately (ADR-037). */
function backupCard(h: BackupHealth) {
  const notice = dashboardNotice(h);
  if (!notice) return null;
  const value = h.backup.state !== 'OK'
    ? { NONE: 'None', FAILED: 'Failed', LATE: 'Late', LOCAL_ONLY: 'On server only' }[h.backup.state]
    : { NONE: 'Untested', FAILED: 'Test failed', DUE: 'Test due', OK: '' }[h.restoreTest.state];
  return { label: 'Backups', value, tone: notice.tone === 'danger' ? 'danger' as const : 'warning' as const, note: notice.title, to: '/settings/data' };
}

/**
 * The Dashboard reads only stock reports (view:reports). Someone who may not
 * read them (HR, a supervisor) is told so, instead of a page of empty panels.
 */
export function Dashboard() {
  const { hasPermission } = usePermissions();
  const roles = useAuth().user?.roles;
  if (!hasPermission('reports:view')) {
    return <NoAccess title="Dashboard" action="see the stock dashboard" section={reportsFallback(roles)} />;
  }
  return <DashboardView />;
}

function DashboardView() {
  const { hasPermission } = usePermissions();
  // Whether this person signs any order at all: an Admin passes every permission
  // check, but signs an order only when they also hold a signing role.
  const roles = (useAuth().user?.roles ?? []).map((r) => r.toUpperCase());
  const holds = (permission: 'orders:approve' | 'stores:approve') => (PERMISSION_ROLES[permission] as readonly string[]).some((r) => roles.includes(r));
  // Each kind of order has its signers, and the server picks which are waiting on them.
  const approvesProjects = PROCUREMENT_ENABLED && hasPermission('orders:approve');
  const approvesStores = PROCUREMENT_ENABLED && hasPermission('stores:approve');
  const canApprove = approvesProjects || approvesStores;
  const signsProjects = approvesProjects && holds('orders:approve');
  const signsStores = approvesStores && holds('stores:approve');

  const { data: report, loading, error, reload } = useApi<ReportResult>('/reports/inventory?range=ALL&stockStatus=ALL&itemStatus=ACTIVE&page=1&pageSize=200');
  const { data: lowStock, loading: lowStockLoading, error: lowStockError, reload: reloadLowStock } = useApi<StockStatusItem[]>('/reports/low-stock');
  const { data: value, loading: valueLoading, error: valueError, reload: reloadValue } = useApi<StockValue>('/reports/stock-value');
  // The projects with material in the store: held for them, or left from before.
  const heldFor = (value?.projects ?? []).filter((p) => p.projectNumber && p.itemsInStock > 0).length;
  const { data: tools, loading: toolsLoading, error: toolsError, reload: reloadTools } = useApi<ToolRow[]>('/tools');
  // The room each location stands in, for the chart's By room view.
  const { data: locationList, error: locationsError, reload: reloadLocations } = useApi<Array<{ id: string; parent?: { id: string; name: string } | null }>>('/locations');
  const roomOf = useMemo<RoomOf>(() => new Map((Array.isArray(locationList) ? locationList : [])
    .filter((l) => l.parent).map((l) => [l.id, { id: l.parent!.id, name: l.parent!.name }])), [locationList]);
  const { urgentBelowPercent, warningBelowPercent, reload: reloadBands } = useStatusBands();
  // Only for those who may approve: the queue the server picks for them, and every pending order.
  const { data: mine, loading: mineLoading, error: mineError, reload: reloadMine } = useApi<Waiting[]>(canApprove ? '/purchase-orders?awaitingMyApproval=true' : null);
  const { data: pending, error: pendingError, stale: pendingStale, reload: reloadPending } = useApi<Waiting[]>(canApprove ? '/purchase-orders?status=PENDING_APPROVAL' : null);
  // Slips nobody has confirmed, counted here when receipt confirmation is Required (ADR-034).
  const { mode: receiptMode, reload: reloadReceiptMode } = useReceiptModeSetting();
  const receiptRequired = receiptMode === 'require';
  // Those who correct a slip (reverse:inventory_transaction) see disputes on Ask too.
  const correctsSlips = hasPermission('inventory:reverse');
  const { data: unconfirmed, reload: reloadUnconfirmed } = useApi<PendingReceipts>(receiptMode !== 'off' && (receiptRequired || correctsSlips) ? '/slips/unconfirmed/summary' : null);
  // Not essential to the dashboard: if it can't load, the notice simply doesn't show.
  const managesUsers = hasPermission('users:manage');
  const { data: users, reload: reloadUsers } = useApi<Array<{ active: boolean; roles: Array<{ role: { name: string } }> }>>(managesUsers ? '/users' : null);
  const admins = managesUsers && Array.isArray(users) ? activeAdminCount(users) : null;
  // Only Admins hold manage:users, and only they keep the system running, backups included.
  const { data: backups, reload: reloadBackups } = useApi<BackupHealth>(managesUsers ? '/backups/status' : null);
  const backupWarning = backups?.backup && backups.restoreTest ? backupCard(backups) : null;
  // The daily check that every stock figure adds up (ADR-047), for the same Admins.
  const { data: reconciliation, reload: reloadReconciliation } = useApi<ReconciliationHealth>(managesUsers ? '/stock-reconciliation/status' : null);
  const reconciliationWarning = reconciliationCard(reconciliation);
  // While either two-person check is off (system audit C9).
  const { data: checks, reload: reloadChecks } = useApi<Record<string, unknown>>(managesUsers ? '/settings/values?keys=inventory.requireWriteOffApproval,purchaseOrders.requireApprovalBeforeProcessing' : null);
  const checksOff = checksOffCard(checks, PROCUREMENT_ENABLED);
  // Slips issued to oneself, for those who read Activity (system audit F5).
  const { data: selfIssued, reload: reloadSelfIssued } = useApi<SelfIssued>(hasPermission('activity:view') ? '/reports/self-issued' : null);
  const selfIssuedWarning = selfIssuedCard(selfIssued);
  // Write-offs waiting, for those who decide or ask for them (system audit C8).
  const { data: writeOffSummary, reload: reloadWriteOffs } = useApi<{ waiting: number; oldestDays: number | null; sentBackToMe?: number }>(hasPermission('writeoffs:view') ? '/adjustment-requests/summary' : null);
  const writeOffsWaiting = writeOffsWaitingCard(writeOffSummary);
  const writeOffsSentBack = writeOffsSentBackCard(writeOffSummary);
  // What the workbook import could not know, for whoever checks it (ADR-048).
  const { data: dataChecks, reload: reloadDataChecks } = useApi<{ open: number }>(hasPermission('dataChecks:view') ? '/data-exceptions/summary' : null);
  const dataChecksWarning = dataChecksCard(dataChecks, !hasPermission('dataChecks:manage'));
  // Project issues waiting, for the Workshop Manager and the storeman who asked (ADR-043).
  const { data: issueSummary, reload: reloadIssues } = useApi<{ waiting: number; oldestDays: number | null }>(hasPermission('issues:view') ? '/issue-requests/summary' : null);
  const issuesWaiting = issuesWaitingCard(issueSummary);

  const kpis = useMemo(() => {
    if (!value) return null;
    const status = value.status;
    const loanCard = toolsError
      ? { label: 'Tools out', value: 'Unavailable', tone: 'neutral' as const, note: 'Loan data could not be loaded', to: undefined }
      : tools
        ? toolsCard(tools)
        : { label: 'Tools out', value: toolsLoading ? '—' : 'Unavailable', tone: 'neutral' as const, note: toolsLoading ? 'Loading loan data' : 'Loan data unavailable', to: undefined };

    return [
      {
        label: 'Stock value', value: formatCurrency(value.total.value, value.currency), tone: 'success' as const,
        note: value.total.unpriced > 0 ? `${formatNumber(value.total.unpriced)} in stock without a price · excl. VAT` : 'Current on hand · excl. VAT',
        to: value.total.unpriced > 0 ? '/materials?view=no-price' : undefined,
      },
      // Stores, like the status cards beside it; Projects material is shown under the value chart.
      { label: 'Items in stock', value: `${formatNumber(stores(value).itemsInStock)} of ${formatNumber(stores(value).items)}`, tone: 'brand' as const, note: value.sections ? 'active Stores items' : 'active catalogue items', to: '/stock' },
      { label: 'Urgent', value: formatNumber(status.URGENT), tone: status.URGENT > 0 ? 'danger' as const : 'neutral' as const, note: `below ${urgentBelowPercent}% of required`, to: '/reports/stock-status?view=URGENT' },
      { label: 'Warning', value: formatNumber(status.WARNING), tone: status.WARNING > 0 ? 'warning' as const : 'neutral' as const, note: `below ${warningBelowPercent}% of required`, to: '/reports/stock-status?view=WARNING' },
      { label: 'Out of stock', value: formatNumber(status.outOfStock), tone: status.outOfStock > 0 ? 'danger' as const : 'neutral' as const, note: 'nothing on hand', to: '/reports/stock-status?view=out' },
      loanCard,
      ...(unconfirmed && typeof unconfirmed.issues === 'number' && receiptRequired ? [receiptCard(unconfirmed)] : []),
      ...(unconfirmed && correctsSlips && unconfirmed.disputed > 0 ? [disputedCard(unconfirmed)] : []),
      ...(admins !== null && admins < MIN_ADMINS ? [adminsCard(admins)] : []),
      ...(backupWarning ? [backupWarning] : []),
      ...(reconciliationWarning ? [reconciliationWarning] : []),
      ...(checksOff ? [checksOff] : []),
      ...(selfIssuedWarning ? [selfIssuedWarning] : []),
      ...(writeOffsSentBack ? [writeOffsSentBack] : []),
      ...(writeOffsWaiting ? [writeOffsWaiting] : []),
      ...(issuesWaiting ? [issuesWaiting] : []),
      ...(dataChecksWarning ? [dataChecksWarning] : []),
      ...(!canApprove ? [] : mineError
        ? [{ label: 'Pending Approvals', value: 'Unavailable', tone: 'neutral' as const, note: 'Orders could not be loaded', to: undefined }]
        : mine
          // Lists, as the server sends them; anything else counts as nothing.
          ? [signsProjects || signsStores
            ? approvalCard(Array.isArray(mine) ? mine : [], Array.isArray(pending) ? pending : null, { projects: signsProjects, stores: signsStores })
            : waitingForSignersCard(Array.isArray(pending) ? pending : null, { projects: approvesProjects, stores: approvesStores }, !!pendingError && !pendingStale)]
          : [{ label: 'Pending Approvals', value: mineLoading ? '—' : 'Unavailable', tone: 'neutral' as const, note: mineLoading ? 'Loading orders' : 'Orders unavailable', to: undefined }]),
    ];
  }, [value, urgentBelowPercent, warningBelowPercent, tools, toolsError, toolsLoading, canApprove, mine, mineError, mineLoading, pending, pendingError, pendingStale, approvesProjects, approvesStores, signsProjects, signsStores, unconfirmed, receiptRequired, correctsSlips, admins, backupWarning, reconciliationWarning, checksOff, selfIssuedWarning, writeOffsWaiting, writeOffsSentBack, issuesWaiting, dataChecksWarning]);

  const attentionItems = useMemo(() => lowStock?.slice(0, 5) ?? [], [lowStock]);
  const columns = useMemo<DataTableColumn<ReportInventoryLine>[]>(() => [
    { key: 'sku', header: 'SKU', render: (row) => <span className="font-mono text-xs text-surface-400">{row.sku}</span> },
    {
      key: 'name', header: 'Item', render: (row) => (
        <div>
          <Link to={`/materials/${row.materialId}`} className="text-sm font-medium text-surface-800 hover:text-brand-300">{row.name}</Link>
          {row.description && <div className="max-w-xs truncate text-xs text-surface-400">{row.description}</div>}
        </div>
      ),
    },
    { key: 'category', header: 'Category', render: (row) => <span className="text-sm text-surface-400">{categoryLabel(row.category)}</span> },
    { key: 'location', header: 'Location', render: (row) => <span className="text-sm text-surface-400">{row.locationName}</span> },
    { key: 'quantity', header: 'Qty', align: 'right', render: (row) => <span className="font-mono text-sm text-surface-700">{formatNumber(row.quantity)}</span> },
    { key: 'value', header: 'Value', align: 'right', render: (row) => <span className="font-mono text-sm text-surface-700">{formatCurrency(row.inventoryValue, report?.currency ?? 'ZAR')}</span> },
    {
      key: 'status', header: 'Status', align: 'center', render: (row) => (
        <Badge tone={STATUS_TONE[row.status] ?? 'neutral'} dot>{LOCATION_STATUS_LABEL[row.status] ?? row.status}</Badge>
      ),
    },
  ], [report?.currency]);

  const handleRefresh = useCallback(() => {
    reload();
    reloadLowStock();
    reloadValue();
    reloadTools();
    reloadLocations();
    if (canApprove) { reloadMine(); reloadPending(); }
    // The Admins' health cards: a check or backup that ran since the page opened.
    if (managesUsers) { reloadBackups(); reloadReconciliation(); }
    // Every card, not only the stock figures: what waits on someone changes as
    // often as the stock does. One whose call was never made (no path) does nothing.
    reloadBands(); reloadUnconfirmed(); reloadUsers(); reloadChecks(); reloadSelfIssued();
    reloadWriteOffs(); reloadDataChecks(); reloadIssues(); reloadReceiptMode();
  }, [reload, reloadLowStock, reloadValue, reloadTools, reloadLocations, canApprove, reloadMine, reloadPending, managesUsers, reloadBackups, reloadReconciliation,
    reloadBands, reloadUnconfirmed, reloadUsers, reloadChecks, reloadSelfIssued, reloadWriteOffs, reloadDataChecks, reloadIssues, reloadReceiptMode]);

  const inventoryRows = report?.inventory ?? [];
  const rowKey = useCallback((row: ReportInventoryLine, index: number) => `${row.materialId}-${row.locationId}-${index}`, []);
  const dataError = error ?? valueError ?? locationsError;
  // Approvers get a seventh card, Pending Approvals, so the row has seven columns.
  const kpiCount = canApprove ? 7 : 6;
  const kpiGridClass = canApprove ? 'dashboard-kpis dashboard-kpis-7' : 'dashboard-kpis';

  return (
    <div className="dashboard-theme">
      <div className="dashboard-content">
        <header className="dashboard-heading">
          <div>
            <div className="dashboard-eyebrow"><span aria-hidden="true" /> inventory overview</div>
            <p>Current stock position, valuation and operational exceptions.</p>
          </div>
          <div className="dashboard-heading-actions">
            <div className="dashboard-updated" aria-live="polite">
              <span className="dashboard-live-dot" aria-hidden="true" />
              <span>{report && !loading ? `Updated ${formatDateTime(report.generatedAt)}` : 'Live stock snapshot'}</span>
            </div>
            <Button variant="secondary" size="sm" onClick={handleRefresh} loading={loading || valueLoading} aria-label="Refresh dashboard data">
              <RefreshIcon /> Refresh
            </Button>
          </div>
        </header>

        {/* The "Your project steps" notice (ADR-032) is off for now; the Project Tracking Roadmap's
            Later section says how to bring it back. My steps is on the Project board. */}
        {dataError && (
          <div className="dashboard-alert" role="alert">
            <div><strong>Some dashboard data could not be loaded.</strong><span>{dataError.message || 'Check your connection and try again.'}</span></div>
            <Button variant="secondary" size="sm" onClick={handleRefresh}>Retry</Button>
          </div>
        )}

        {valueLoading && !kpis ? (
          <div className={kpiGridClass} aria-label="Loading dashboard metrics">
            {Array.from({ length: kpiCount }).map((_, index) => <div key={index} className="dashboard-skeleton-card" />)}
          </div>
        ) : kpis ? (
          <section className={kpiGridClass} aria-label="Inventory summary">
            {kpis.map((kpi, index) => {
              const content = (
                <>
                  <span className="dashboard-kpi-label">{kpi.label}</span>
                  <span className={`dashboard-kpi-value dashboard-kpi-${kpi.tone}`}>{kpi.value}</span>
                  <span className="dashboard-kpi-note">{kpi.note}</span>
                </>
              );
              const classes = `dashboard-kpi-card dashboard-kpi-enter dashboard-kpi-delay-${index + 1}`;
              return kpi.to
                ? <Link key={kpi.label} to={kpi.to} className={classes}>{content}<span className="dashboard-kpi-arrow" aria-hidden="true">↗</span></Link>
                : <div key={kpi.label} className={classes}>{content}</div>;
            })}
          </section>
        ) : (
          <section className="dashboard-panel dashboard-unavailable" aria-label="Inventory summary">
            <EmptyState title="Inventory summary unavailable" description="The stock value report did not return data. Refresh to try again." />
          </section>
        )}

        <section className="dashboard-panel dashboard-readiness" aria-label="Stock health">
          <div className="dashboard-readiness-heading">
            <div>
              <span className="dashboard-section-kicker">Threshold coverage</span>
              <h2>Stock health</h2>
              <p>Active items compared with their required stock levels</p>
            </div>
            {value && <div className="dashboard-readiness-count"><strong>{formatNumber(value.status.URGENT + value.status.WARNING)}</strong><span>need attention</span></div>}
          </div>
          {valueLoading && !value ? (
            <div className="dashboard-health-skeleton" aria-label="Loading stock health"><span /><span /><span /></div>
          ) : value && stores(value).items > 0 ? (
            <>
              <div className="dashboard-health-bar" role="img" aria-label={HEALTH_SEGMENTS.map((segment) => `${segment.label}: ${value.status[segment.key]}`).join(', ')}>
                {HEALTH_SEGMENTS.map((segment) => {
                  const count = value.status[segment.key];
                  // The status counts are Stores only, so is what they are a share of.
                  const share = count / stores(value).items * 100;
                  return count > 0 ? <span key={segment.key} className={segment.color} style={{ width: `${share}%` }} title={`${segment.label}: ${formatNumber(count)}`} /> : null;
                })}
              </div>
              <ul className="dashboard-health-legend">
                {HEALTH_SEGMENTS.map((segment) => (
                  <li key={segment.key}>
                    <span className={`dashboard-legend-dot ${segment.color}`} aria-hidden="true" />
                    <span className={segment.text}>{segment.label}</span>
                    <strong>{formatNumber(value.status[segment.key])}</strong>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="dashboard-health-empty">No active items are available to assess.</div>
          )}
        </section>

        <div className="dashboard-analysis-grid">
          <section className="dashboard-panel dashboard-value-panel" aria-label="Stock value by category">
            <div className="dashboard-panel-heading">
              <div>
                <span className="dashboard-section-kicker">Category mix · current on hand</span>
                <h2>Stock value by category</h2>
                <p>On hand × unit cost · excluding VAT</p>
              </div>
              {value && (
                <div className="dashboard-total">
                  <span>All categories</span>
                  <strong>{formatCurrency(value.total.value, value.currency)}</strong>
                </div>
              )}
            </div>
            {valueLoading && !value ? (
              <div className="dashboard-chart-skeleton" aria-label="Loading category values"><span /><span /><span /><span /></div>
            ) : value && value.categories.length > 0 ? (
              <DashboardValueBarChart categories={value.categories} currency={value.currency} />
            ) : (
              <div className="dashboard-chart-empty">No priced stock is available for category comparison.</div>
            )}
            {value?.total.unpriced ? <p className="dashboard-panel-footnote">Unpriced stock is excluded from the valuation total.</p> : null}
            {/* Project material in the store: received against each project's orders and held for it, or left from before. */}
            {value?.sections && value.sections.PROJECTS.itemsInStock > 0 && (
              <p className="dashboard-panel-footnote">
                Project material in the store, held for projects or left from before: {formatCurrency(value.sections.PROJECTS.value, value.currency)} across{' '}
                {heldFor} project{heldFor === 1 ? '' : 's'}; it is never re-ordered, so the counts above are Stores only.{' '}
                <Link to="/stock" className="btn-link">By project</Link>
              </p>
            )}
          </section>

          <section className="dashboard-panel dashboard-location-panel" aria-label="Stock value by location">
            <div className="dashboard-panel-heading">
              <div>
                <span className="dashboard-section-kicker">Distribution · current on hand</span>
                <h2>Stock value by location</h2>
                <p>Portfolio share of current priced value</p>
              </div>
            </div>
            {loading && !report ? (
              <div className="dashboard-chart-skeleton" aria-label="Loading location values"><span /><span /><span /></div>
            ) : report?.byLocation?.length ? (
              <DashboardLocationDonut locations={report.byLocation} currency={report.currency} roomOf={roomOf} />
            ) : (
              <div className="dashboard-chart-empty">No location value data is available.</div>
            )}
          </section>

          <section className="dashboard-panel dashboard-attention" aria-label="Attention required">
            <div className="dashboard-panel-heading dashboard-attention-heading">
              <div>
                <span className="dashboard-section-kicker">Priority queue</span>
                <h2>Current exceptions</h2>
                <p>Items below configured stock thresholds</p>
              </div>
              <div className="dashboard-attention-actions">
                {lowStock && <Badge tone={lowStock.length > 0 ? 'warning' : 'success'} dot>{formatNumber(lowStock.length)} active</Badge>}
                <Link to="/reports/stock-status" className="dashboard-panel-link">View all <span aria-hidden="true">→</span></Link>
              </div>
            </div>
            {lowStockError && !lowStock ? (
              <div className="dashboard-inline-error" role="alert">Shortage information could not be loaded. Use Refresh to retry.</div>
            ) : lowStockLoading && !lowStock ? (
              <div className="dashboard-table-loading" aria-label="Loading stock exceptions"><span /><span /><span /></div>
            ) : attentionItems.length === 0 ? (
              <div className="dashboard-clear-state"><span aria-hidden="true">✓</span><div><strong>No items need attention</strong><p>Every item with a Required Stock is above the warning threshold of {warningBelowPercent}%.</p></div></div>
            ) : (
              <ol className="dashboard-exception-list">
                {attentionItems.map((item, index) => (
                  <li key={item.materialId}>
                    <span className="dashboard-exception-index">{String(index + 1).padStart(2, '0')}</span>
                    <div className="dashboard-exception-body">
                      <div className="dashboard-exception-topline">
                        <Link to={`/materials/${item.materialId}`} className="dashboard-item-link"><span>{item.name}</span><small>{item.sku}</small></Link>
                        <StockStatusBadge status={item.status} percent={item.percentOfRequired} onLoan={loanText(item.onLoan, item.unitOfMeasure)} />
                      </div>
                      <div className="dashboard-exception-detail">
                        <span title={item.locations.map((location) => location.locationName).join(', ')}>{item.locations.map((location) => location.locationName).join(', ') || 'No location'}</span>
                        <span>{formatNumber(Number(item.onHand) || 0)} / {formatNumber(Number(item.requiredStock) || 0)} {item.unitOfMeasure}</span>
                      </div>
                      <div className="dashboard-exception-order">Re-order {formatNumber(Number(item.reorderQuantity) || 0)} {item.unitOfMeasure}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        <section className="dashboard-inventory-section" aria-label="Inventory items">
          <div className="dashboard-panel-heading">
            <div>
              <span className="dashboard-section-kicker">Live catalogue · first 200 lines</span>
              <h2>Inventory items</h2>
              <p>Current quantities and value by location</p>
            </div>
            <Link to="/stock" className="dashboard-panel-link">View stock <span aria-hidden="true">→</span></Link>
          </div>
          {report && report.inventoryTotal > inventoryRows.length && (
            <p className="dashboard-inventory-count">Showing {formatNumber(inventoryRows.length)} of {formatNumber(report.inventoryTotal)} lines. <Link to="/stock">See all on Stock</Link>.</p>
          )}
          <DataTable
            columns={columns}
            rows={inventoryRows}
            rowKey={rowKey}
            emptyState={<EmptyState title="No inventory items found" description="There are no active items matching this report." />}
            isLoading={loading}
            loadingRows={8}
            ariaLabel="Inventory items"
          />
        </section>
      </div>
    </div>
  );
}

function RefreshIcon() {
  return <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M16.2 8A6.5 6.5 0 0 0 4.5 5.5L3 7" /><path d="M3 3.8V7h3.2M3.8 12A6.5 6.5 0 0 0 15.5 14.5L17 13" /><path d="M17 16.2V13h-3.2" /></svg>;
}
