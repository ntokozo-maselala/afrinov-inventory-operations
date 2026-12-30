import { useParams, useSearchParams, Link } from 'react-router-dom';
import { StockStatusBadge } from '../components/StockStatusBadge';
import { loanText } from '../lib/stockStatus';
import { useState } from 'react';
import { describePack, inPacks } from '../lib/packs';
import { useApi } from '../hooks/useApi';
import { PageHeader, SectionHeader } from '../components/PageHeader';
import { DataTable, type DataTableColumn } from '../components/DataTable';
import { MovementBadge, Badge } from '../components/Badge';
import { EmptyState, ErrorState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { Drawer } from '../components/Modal';
import { Button } from '../components/Button';
import { ItemStatusDialog } from '../components/ItemStatusDialog';
import { Icon } from '../components/Icon';
import { MaterialForm } from '../components/MaterialForm';
import { useToast } from '../components/Toast';
import { useCanManageMaterials, usePermissions } from '../hooks/usePermissions';
import { canReceiveStock } from '../lib/orderKind';
import { formatNumber, formatQuantityText, formatSaDateTime } from '../lib/format';
import { daysAgo, today } from '../lib/dates';
import { TransactionDrawer } from '../components/TransactionDrawer';
import { MovementReason } from '../components/MovementReason';
import { categoryLabel, needsProject, sectionOf } from '../lib/categories';
import { balanceKey, isStoresStock, locationWithHolder } from '../lib/heldFor';
import { PROCUREMENT_ENABLED } from '../config/features';
import type { CurrentStockRow, Material, MovementRow } from '../api/types';
import { StaleDataNotice } from '../components/StaleDataNotice';
import { NO_PROJECT_LEFTOVERS, leftoversLink } from '../components/LeftoversNotice';
import { CostHistory } from '../components/CostHistory';
import { projectStatusLabel } from '../lib/projectStatus';
import { locationTypeLabel } from '../lib/locationTypes';
import { ReversalMark } from '../components/reports/LedgerReport';
import { PriceDialog } from '../components/PriceDialog';
import { NoCatalogueAccess } from '../components/NoCatalogueAccess';


/** Project material of a completed or cancelled project: nothing more is ordered for it; its leftovers go to Stores. */
function projectClosed(m: Material): boolean {
  return m.category === 'PROJECT_MATERIAL' && (m.project?.status === 'COMPLETED' || m.project?.status === 'CANCELLED');
}

/** "Stores · Consumables", or "Projects": a Projects item has no project of its own (Project on the Order Roadmap). */
function placeOf(m: Material): string {
  return sectionOf(m.category) === 'STORES' ? `Stores · ${categoryLabel(m.category)}` : 'Projects';
}

/** "project 1369 · Plant upgrade (Active)": the project an older item's leftovers belong to. */
function leftoversProject(m: Material): string {
  const status = m.project?.status ? ` (${projectStatusLabel(m.project.status)})` : '';
  return `project ${m.projectNumber}${m.project?.name ? ` · ${m.project.name}` : ''}${status}`;
}

/**
 * Show the route's material, its Stores category or project placement, stock, and recent movements.
 * Management permissions expose editing, project assignment for unassigned Projects items, and activation controls.
 */
export function MaterialDetail() {
  // An item's stock, movements and cost history are the store's: a role that
  // doesn't see stock is told so, never shown noughts for refused figures (F18-2).
  const { hasPermission } = usePermissions();
  if (!hasPermission('reports:view')) return <NoCatalogueAccess title="Material" />;
  return <Item />;
}

function Item() {
  const { id } = useParams<{ id: string }>();
  const material = useApi<Material>(id ? `/materials/${id}` : null);
  const stock = useApi<CurrentStockRow[]>(id ? `/reports/current-stock?materialId=${id}` : null);
  const moves = useApi<MovementRow[]>(id ? `/inventory-transactions?materialId=${id}&limit=50` : null);
  const [selected, setSelected] = useState<MovementRow | null>(null);
  const canManage = useCanManageMaterials();
  // The same permissions as the Receive, Issue and Check out buttons elsewhere.
  const { hasPermission } = usePermissions();
  // A link with ?price=1 (Data to check's Set price, F22-2) opens the price at once,
  // for whoever may set it: in Edit for an editor, else on its own. Read from the
  // address as it is now, and taken out of it once the form closes.
  const [params, setParams] = useSearchParams();
  const priceAsked = params.get('price') === '1' && hasPermission('materials:cost');
  const dropPriceLink = () => {
    if (params.has('price')) setParams((p) => { const next = new URLSearchParams(p); next.delete('price'); return next; }, { replace: true });
  };
  const [editOpen, setEditOpen] = useState(false);
  const editing = editOpen || (priceAsked && canManage);
  const setEditing = (open: boolean) => { setEditOpen(open); if (!open) dropPriceLink(); };
  /** The status being changed to, while its dialog is open. */
  const [changingTo, setChangingTo] = useState<boolean | null>(null);
  const [pricingOpen, setPricingOpen] = useState(false);
  const pricing = pricingOpen || (priceAsked && !canManage);
  const setPricing = (open: boolean) => { setPricingOpen(open); if (!open) dropPriceLink(); };
  const canIssue = hasPermission('inventory:issue');
  const canLend = hasPermission('tools:lend');
  // A Stores item is ordered by the store from Order stock, a Projects item by
  // Procurement (Stores ordering roadmap).
  const storesItem = !!material.data && sectionOf(material.data.category) === 'STORES';
  // With procurement on, only Stores orders are received into the store:
  // project material goes from the supplier straight to site (Qodo, PR #125).
  const canReceive = canReceiveStock(hasPermission) && (!PROCUREMENT_ENABLED || storesItem);
  const canOrder = PROCUREMENT_ENABLED && hasPermission(storesItem ? 'stores:order' : 'procurement:manage');
  const orderForm = storesItem ? '/stock/orders/new' : '/purchase-orders/new';
  const toast = useToast();

  const total = (stock.data ?? []).reduce((acc, r) => acc + Number(r.quantity), 0);
  // A Projects item's stock: leftovers (Stores stock, from before project
  // material came through the store) apart from stock held for a project.
  const leftoverRows = (stock.data ?? []).filter((r) => isStoresStock(r) && Number(r.quantity) > 0);
  const heldRows = (stock.data ?? []).filter((r) => !isStoresStock(r) && Number(r.quantity) > 0);
  // Check out lends Stores stock only (Qodo, PR #143). Issue takes Stores stock
  // or stock held for a project, which goes to that project (Project Material
  // Through the Store Roadmap, Phase 3). Both only from active locations, and
  // held stock only of a project that still takes issues, as Issue stock offers
  // them (Qodo, PR #145).
  const openProjects = useApi<Array<{ projectNumber: string; status?: string }>>(heldRows.length > 0 ? '/projects?active=true' : null);
  const takesIssues = new Set((openProjects.data ?? []).filter((p) => p.status !== 'COMPLETED' && p.status !== 'CANCELLED').map((p) => p.projectNumber));
  const usable = (r: { quantity: string; locationActive?: boolean }) => Number(r.quantity) > 0 && r.locationActive !== false;
  const storesTotal = (stock.data ?? []).filter((r) => isStoresStock(r) && usable(r)).reduce((acc, r) => acc + Number(r.quantity), 0);
  const issuable = !!material.data && ((storesTotal > 0 && !needsProject(material.data))
    || heldRows.some((r) => usable(r) && takesIssues.has(r.heldForProject!)));
  // Every row carries the item's status; take it from the first.
  const itemStatus = stock.data?.[0];
  const unitCost = material.data?.unitCost;
  // Only Procurement and Admin price an item (system audit C1).
  const canSetCost = hasPermission('materials:cost');
  // Whoever prices but doesn't edit (Procurement) prices here; an editor who prices too uses Edit (F18-1).
  const pricesOnly = canSetCost && !canManage;
  const hasPrice = unitCost !== null && unitCost !== undefined && unitCost !== '';
  // An inactive item cannot be moved; tools are lent on the Tools page, not issued.
  const active = !!material.data?.active;
  const isTool = material.data?.category === 'TOOLS';
  const receiveLink = id ? `/stock/receive?materialId=${encodeURIComponent(id)}` : '/stock/receive';
  const historyLink = id ? `/movements?report=all&materialId=${encodeURIComponent(id)}&from=${daysAgo(365)}&to=${today()}` : '/movements';

  // A saved price adds a row to the cost history, which then loads again.
  const [costSaves, setCostSaves] = useState(0);
  // The required stock drives the item's status, so the stock rows reload too.
  function reloadItem() {
    material.reload();
    stock.reload();
    setCostSaves((n) => n + 1);
  }

  return (
    <div>
      <PageHeader
        title={material.data?.name ?? (material.loading ? 'Loading…' : 'Material')}
        description={material.data ? `${material.data.sku} · ${placeOf(material.data)}` : ''}
        breadcrumb={[
          { label: 'Materials', to: '/materials' },
          { label: material.data?.sku ?? 'Material' },
        ]}
        actions={material.data && (
          <>
            {material.data.active ? <Badge tone="success" dot>Active</Badge> : <Badge tone="neutral" dot>Inactive</Badge>}
            {storesItem && <Link to={`/stock?q=${encodeURIComponent(material.data.sku)}`} className="btn-secondary btn-sm">View in stock</Link>}
            {active && canReceive && <Link to={receiveLink} className="btn-secondary btn-sm">Receive</Link>}
            {/* Any active item: a Projects item's project is chosen on the order (Project on the Order Roadmap, Phase 2). */}
            {active && canOrder && <Link to={`${orderForm}?materialIds=${encodeURIComponent(material.data.id)}`} className="btn-secondary btn-sm">Order</Link>}
            {active && storesTotal > 0 && isTool && canLend && <Link to={`/tools?q=${encodeURIComponent(material.data.sku)}`} className="btn-secondary btn-sm">Check out</Link>}
            {active && issuable && !isTool && canIssue && <Link to={`/stock/issue?materialId=${encodeURIComponent(material.data.id)}`} className="btn-secondary btn-sm">Issue</Link>}
            {canManage && (material.data.active
              ? <Button variant="ghost" size="sm" onClick={() => setChangingTo(false)}>Deactivate</Button>
              : <Button variant="secondary" size="sm" onClick={() => setChangingTo(true)}>Reactivate</Button>)}
            {canManage && <Button variant="primary" size="sm" leadingIcon={<Icon.Edit size={12} />} onClick={() => setEditing(true)}>Edit</Button>}
            {pricesOnly && <Button variant="primary" size="sm" onClick={() => setPricing(true)}>{hasPrice ? 'Change price' : 'Set price'}</Button>}
          </>
        )}
      />

      {material.error && !material.stale && <ErrorState error={material.error} onRetry={material.reload} />}
      {material.stale && <StaleDataNotice error={material.error} onRetry={material.reload} />}

      {material.data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <aside className="lg:col-span-1 space-y-4">
            <section className="surface-card p-4 space-y-3">
              <h2 className="text-h3 text-surface-900">Identity</h2>
              <dl className="text-sm grid grid-cols-1 sm:grid-cols-3 gap-y-2">
                <dt className="text-surface-500">SKU</dt><dd className="col-span-2 text-mono">{material.data.sku}</dd>
                {sectionOf(material.data.category) === 'PROJECTS' ? (
                  <><dt className="text-surface-500">Section</dt><dd className="col-span-2">Projects</dd></>
                ) : (
                  <><dt className="text-surface-500">Section</dt><dd className="col-span-2">Stores</dd>
                  <dt className="text-surface-500">Category</dt><dd className="col-span-2">{categoryLabel(material.data.category)}</dd></>
                )}
                <dt className="text-surface-500">Unit</dt><dd className="col-span-2">{material.data.unitOfMeasure}</dd>
                {describePack(material.data.unitOfMeasure, material.data.packSize, material.data.packLabel) && (<><dt className="text-surface-500">Pack</dt><dd className="col-span-2">{describePack(material.data.unitOfMeasure, material.data.packSize, material.data.packLabel)}</dd></>)}
                {material.data.serialNumber && (<><dt className="text-surface-500">Serial number</dt><dd className="col-span-2 text-mono">{material.data.serialNumber}</dd></>)}
                {material.data.trackUse && (<><dt className="text-surface-500">After issue</dt><dd className="col-span-2">Each issue is marked used up or broken</dd></>)}
                {sectionOf(material.data.category) === 'STORES' && (<><dt className="text-surface-500">Required stock</dt><dd className="col-span-2 text-num">{formatNumber(Number(material.data.requiredStock))}</dd></>)}
                <dt className="text-surface-500">Unit cost</dt>
                <dd className="col-span-2 text-num">
                  {hasPrice
                    ? `R ${formatNumber(Number(unitCost), { fixed: true })}`
                    : <span className="text-warning-700">No price{canSetCost && <> · <button type="button" className="btn-link" onClick={() => (canManage ? setEditing(true) : setPricing(true))}>Set one</button></>}</span>}
                </dd>
                {material.data.description && (<><dt className="text-surface-500">Description</dt><dd className="col-span-2">{material.data.description}</dd></>)}
              </dl>
            </section>
            <CostHistory key={costSaves} materialId={material.data.id} />
            {!storesItem ? (
              // Project material comes through the store, held for the project its
              // order is for, and has no stock status. The item is added for one
              // project and offered on its RFQs and orders (ADR-046; Project
              // Material Through the Store Roadmap, Phase 2).
              <section className="surface-card p-4 space-y-2">
                <h2 className="text-h3 text-surface-900">Ordering</h2>
                <p className="text-meta">
                  {material.data?.projectNumber
                    ? `Added for project ${material.data.projectNumber} and offered on its RFQs and orders.`
                    : 'Added before items had a project: offered on every project’s RFQs and orders until it is given one.'}
                  {' '}The store receives it against its purchase order and holds it for the order&rsquo;s project.
                  {leftoverRows.length > 0 && ' What is shown as left in the store was received before project material came through the store.'}
                </p>
              </section>
            ) : (
            <section className="surface-card p-4">
              <h2 className="text-h3 text-surface-900 mb-3">Stock summary</h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-eyebrow">Total on hand</div>
                  <div className="text-h2 text-num font-semibold">{formatNumber(total)}</div>
                  {inPacks(total, material.data?.packSize, material.data?.packLabel) && <div className="text-meta">{inPacks(total, material.data?.packSize, material.data?.packLabel)}</div>}
                </div>
                <div>
                  <div className="text-eyebrow">Status</div>
                  <div className="pt-1">
                    {itemStatus?.stockStatus
                      ? <StockStatusBadge status={itemStatus.stockStatus} percent={itemStatus.percentOfRequired} onLoan={loanText(itemStatus.onLoan, itemStatus.unitOfMeasure)} />
                      : <span className="text-surface-400">—</span>}
                    {itemStatus?.percentOfRequired !== null && itemStatus?.percentOfRequired !== undefined && (
                      <span className="ml-2 text-sm text-surface-600">{itemStatus.percentOfRequired}% of required</span>
                    )}
                  </div>
                </div>
              </div>
            </section>
            )}
          </aside>

          <div className="lg:col-span-2 space-y-6">
            {!storesItem ? (
              <>
              {/* Received into the store for a project, against its order: that project's own stock. */}
              {heldRows.length > 0 && (
                <section>
                  <SectionHeader title="In the store for projects" description="Received against project orders and held for each project." />
                  <DataTable
                    ariaLabel="In the store for projects"
                    rowKey={balanceKey}
                    rows={heldRows}
                    columns={[
                      { key: 'loc', header: 'Location', render: (r) => r.locationName },
                      { key: 'project', header: 'Held for', render: (r) => r.heldForProject },
                      { key: 'qty', header: 'On hand', align: 'right', className: 'text-num', render: (r) => <OnHand quantity={r.quantity} packSize={material.data?.packSize} packLabel={material.data?.packLabel} /> },
                    ]}
                  />
                </section>
              )}
              {/* Received before project material went straight to site: shown only while some is left. */}
              {leftoverRows.length > 0 && (
                <section>
                  <SectionHeader
                    title="Left in the store"
                    // Leftovers keep the project they were received for, named here.
                    description={!material.data.projectNumber
                      ? 'Received before project material went straight to site. It has no project, so it isn\u2019t issued: move it to Stores.'
                      : projectClosed(material.data)
                        ? `Received before project material went straight to site, for ${leftoversProject(material.data)}. The project is closed: move it to Stores.`
                        : `Received before project material went straight to site, for ${leftoversProject(material.data)}. It is issued to that project.`}
                    actions={!material.data.projectNumber
                      ? <Link to={NO_PROJECT_LEFTOVERS} className="btn-link text-sm">Move to Stores</Link>
                      : projectClosed(material.data)
                        ? <Link to={leftoversLink(material.data.projectNumber)} className="btn-link text-sm">Move to Stores</Link>
                        : undefined}
                  />
                  <DataTable
                    ariaLabel="Left in the store"
                    rowKey={balanceKey}
                    rows={leftoverRows}
                    columns={[
                      { key: 'loc', header: 'Location', render: (r) => r.locationName },
                      { key: 'qty', header: 'On hand', align: 'right', className: 'text-num', render: (r) => <OnHand quantity={r.quantity} packSize={material.data?.packSize} packLabel={material.data?.packLabel} /> },
                    ]}
                  />
                </section>
              )}
              </>
            ) : (
            <section>
              <SectionHeader title="Stock by location" description="Current balance for this material at each location." />
              <DataTable
                ariaLabel="Stock by location"
                isLoading={stock.loading}
                rowKey={balanceKey}
                rows={stock.data ?? []}
                columns={[
                  // A location can hold Stores stock and stock held for a project: each its own line.
                  { key: 'loc', header: 'Location', render: locationWithHolder },
                  { key: 'type', header: 'Type', render: (r) => <span className="text-meta">{locationTypeLabel(r.locationType)}</span> },
                  { key: 'qty', header: 'On hand', align: 'right', className: 'text-num', render: (r) => <OnHand quantity={r.quantity} packSize={material.data?.packSize} packLabel={material.data?.packLabel} /> },
                  { key: 'required', header: 'Required', align: 'right', className: 'text-num', render: (r) => <span className="font-mono text-surface-500">{formatNumber(Number(r.requiredStock))}</span> },
                  { key: 'status', header: 'Item status', render: (r) => <StockStatusBadge status={r.stockStatus} percent={r.percentOfRequired} onLoan={loanText(r.onLoan, r.unitOfMeasure)} /> },
                ]}
                emptyState={(
                  <EmptyState
                    title="No stock recorded"
                    description="Stock comes in when a delivery of this item is received."
                    action={active && canReceive ? <Link to={receiveLink} className="btn-primary btn-sm">Receive stock</Link> : undefined}
                  />
                )}
              />
            </section>
            )}

            <section>
              <SectionHeader
                title="Movement history"
                description="Last 50 transactions for this material."
                actions={<Link to={historyLink} className="btn-link text-sm">All movements, last 12 months</Link>}
              />
              <DataTable
                ariaLabel="Material movement history"
                isLoading={moves.loading}
                rowKey={(m) => m.id}
                rows={moves.data ?? []}
                columns={movementColumns({ unit: material.data.unitOfMeasure, onSelect: (m) => setSelected(m) })}
                emptyState={<EmptyState title="No movements yet" description="Once stock is received, issued, or adjusted, it will show up here." />}
              />
            </section>
          </div>
        </div>
      )}

      {!material.data && !material.loading && !material.error && (
        <EmptyState title="Material not found" description="It may have been deleted or the link is incorrect." />
      )}

      {material.loading && !material.data && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="surface-card p-4 h-48"><Skeleton h={120} /></div>
          <div className="lg:col-span-2 surface-card p-4 h-72"><Skeleton h={240} /></div>
        </div>
      )}

      {editing && material.data && (
        <Drawer open onClose={() => setEditing(false)} title={`Edit ${material.data.sku}`} description="Changes apply from now on. Movements already booked keep the values they were booked with." width="md">
          <MaterialForm
            initial={material.data}
            onCancel={() => setEditing(false)}
            onSaved={(m) => { setEditing(false); reloadItem(); toast.success(`${m.sku} saved`); }}
            onError={(err) => toast.error('Could not save item', err.message)}
          />
        </Drawer>
      )}

      {pricing && material.data && (
        <PriceDialog
          material={material.data}
          onClose={() => setPricing(false)}
          onSaved={() => { setPricing(false); reloadItem(); toast.success(`${material.data!.sku} priced`); }}
        />
      )}

      {changingTo !== null && material.data && (
        <ItemStatusDialog
          material={material.data}
          active={changingTo}
          onClose={() => setChangingTo(null)}
          onChanged={() => { setChangingTo(null); reloadItem(); moves.reload(); }}
        />
      )}

      {selected && (
        <Drawer
          open
          onClose={() => setSelected(null)}
          title="Transaction detail"
          description={`${selected.materialSku} — ${selected.materialName}`}
          width="md"
        >
          <TransactionDrawer
            transaction={selected}
            onClose={() => setSelected(null)}
            onReversed={() => {
              setSelected(null);
              moves.reload();
              toast.success('Movement reversed');
            }}
            onReturned={() => {
              setSelected(null);
              moves.reload();
              toast.success('Stock returned');
            }}
            onOutcomeChanged={(message) => {
              setSelected(null);
              moves.reload();
              toast.success(message);
            }}
            onError={(err) => toast.error('Reversal failed', err.message)}
          />
        </Drawer>
      )}
    </div>
  );
}

/**
 * The item's last movements, as Movements shows them (F18-6): South African
 * time, the quantity in the item's own figures and unit, and a reversal or a
 * movement since reversed marked beside its type.
 */
function movementColumns({ unit, onSelect }: { unit: string; onSelect: (m: MovementRow) => void }): DataTableColumn<MovementRow>[] {
  return [
    { key: 'when', header: 'When', render: (m) => <button className="text-left btn-link text-meta whitespace-nowrap" onClick={() => onSelect(m)}>{formatSaDateTime(new Date(m.postedAt))}</button> },
    { key: 'type', header: 'Type', render: (m) => <span className="inline-flex flex-wrap items-center gap-1"><MovementBadge type={m.type} /><ReversalMark movement={m} /></span> },
    { key: 'loc', header: 'Location', render: (m) => m.locationName },
    { key: 'qty', header: 'Quantity', align: 'right', className: 'text-num', render: (m) => (m.quantity === null ? <span className="text-meta">No stock moved</span> : <span className={`font-mono whitespace-nowrap ${Number(m.quantity) < 0 ? 'text-danger-700' : 'text-success-700'}`}>{formatQuantityText(m.quantity)}<span className="text-meta font-sans"> {m.unitOfMeasure ?? unit}</span></span>) },
    // No Issued to column here, so the reason says who it went to and what became of it.
    { key: 'reason', header: 'Reason', render: (m) => <MovementReason movement={m} withWho /> },
    { key: 'proj', header: 'Project', render: (m) => m.projectNumber ? <span className="text-mono text-xs">{m.projectNumber}</span> : <span className="text-surface-300">—</span> },
    { key: 'actor', header: 'By', render: (m) => <span className="text-meta">{m.actorName}</span> },
  ];
}

/** A quantity on hand, with what it makes in packs for an item counted in them (ADR-048). */
function OnHand({ quantity, packSize, packLabel }: { quantity: string; packSize?: string | null; packLabel?: string | null }) {
  const packs = inPacks(Number(quantity), packSize, packLabel);
  return (
    <span className="font-mono font-medium">
      {formatNumber(Number(quantity))}
      {packs && <span className="block text-meta font-sans font-normal">{packs}</span>}
    </span>
  );
}
