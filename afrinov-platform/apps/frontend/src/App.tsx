import { Suspense, lazy, useEffect, useState } from 'react';
import { Routes, Route, Navigate, useLocation, Outlet } from 'react-router-dom';
import { useAuth } from './auth';
import { AppShell } from './components/AppShell';
import { ToastProvider } from './components/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GlobalPreferencesApplier } from './components/GlobalPreferencesApplier';
import { ChangePasswordScreen } from './components/PasswordForms';
import { PROCUREMENT_ENABLED } from './config/features';
import { applyTheme, getAppearance } from './hooks/useAppearance';
import { isClientOnly } from './hooks/usePermissions';
import { returnPath } from './lib/returnPath';

function importPage(
  importFn: () => Promise<{ default: React.ComponentType<unknown> }>,
): React.LazyExoticComponent<React.ComponentType<unknown>> {
  return lazy(importFn);
}

const Login = importPage(() => import('./pages/Login').then(m => ({ default: m.Login })));
// ADR-085: the page an invite link opens, signed in or not.
const ClientInvite = importPage(() => import('./pages/ClientInvite').then(m => ({ default: m.ClientInvite })));
const Dashboard = importPage(() => import('./pages/Dashboard').then(m => ({ default: m.Dashboard })));

/** The Dashboard, except for a client's person, whose home is the quality plans of their projects (ADR-061). */
function Home() {
  const { user } = useAuth();
  return isClientOnly(user?.roles) ? <Navigate to="/quality" replace /> : <Dashboard />;
}
const Materials = importPage(() => import('./pages/Materials').then(m => ({ default: m.Materials })));
const MaterialDetail = importPage(() => import('./pages/MaterialDetail').then(m => ({ default: m.MaterialDetail })));
const Stock = importPage(() => import('./pages/Stock').then(m => ({ default: m.Stock })));
const Movements = importPage(() => import('./pages/Movements').then(m => ({ default: m.Movements })));
const Suppliers = importPage(() => import('./pages/Suppliers').then(m => ({ default: m.Suppliers })));
const SupplierDetail = importPage(() => import('./pages/SupplierDetail').then(m => ({ default: m.SupplierDetail })));
const PurchaseOrders = importPage(() => import('./pages/PurchaseOrders').then(m => ({ default: m.PurchaseOrders })));
const NewStockOrder = importPage(() => import('./pages/PurchaseOrderForm').then(m => ({ default: m.NewStockOrder })));
const StoresOrders = importPage(() => import('./pages/StoresOrders').then(m => ({ default: m.StoresOrders })));
const PurchaseOrderDetail = importPage(() => import('./pages/PurchaseOrderDetail').then(m => ({ default: m.PurchaseOrderDetail })));
const NewPurchaseOrder = importPage(() => import('./pages/PurchaseOrderForm').then(m => ({ default: m.NewPurchaseOrder })));
const EditPurchaseOrder = importPage(() => import('./pages/PurchaseOrderForm').then(m => ({ default: m.EditPurchaseOrder })));
const Rfqs = importPage(() => import('./pages/Rfqs').then(m => ({ default: m.Rfqs })));
const RfqDetail = importPage(() => import('./pages/RfqDetail').then(m => ({ default: m.RfqDetail })));
const NewRfq = importPage(() => import('./pages/RfqForm').then(m => ({ default: m.NewRfq })));
const EditRfq = importPage(() => import('./pages/RfqForm').then(m => ({ default: m.EditRfq })));
const ProcurementSavings = importPage(() => import('./pages/ProcurementSavings').then(m => ({ default: m.ProcurementSavings })));
const SalesRfqs = importPage(() => import('./pages/SalesRfqs').then(m => ({ default: m.SalesRfqs })));
const SalesRfqDetail = importPage(() => import('./pages/SalesRfqs').then(m => ({ default: m.SalesRfqDetail })));
const NewSalesRfq = importPage(() => import('./pages/SalesRfqForm').then(m => ({ default: m.NewSalesRfq })));
const EditSalesRfq = importPage(() => import('./pages/SalesRfqForm').then(m => ({ default: m.EditSalesRfq })));
const LabourRates = importPage(() => import('./pages/LabourRates').then(m => ({ default: m.LabourRates })));
const QualityPlans = importPage(() => import('./pages/Quality').then(m => ({ default: m.QualityPlans })));
const ProjectQuality = importPage(() => import('./pages/Quality').then(m => ({ default: m.ProjectQuality })));
const QualityWaiting = importPage(() => import('./pages/Quality').then(m => ({ default: m.QualityWaiting })));
const DocumentSections = importPage(() => import('./pages/DocumentSections').then(m => ({ default: m.DocumentSections })));
const NewQualityRecord = importPage(() => import('./pages/QualityRecords').then(m => ({ default: m.NewQualityRecord })));
const EditDataPackIndex = importPage(() => import('./pages/DataPackIndex').then(m => ({ default: m.EditDataPackIndex })));
const StockStatus = importPage(() => import('./pages/StockStatus').then(m => ({ default: m.StockStatus })));
const Consumption = importPage(() => import('./pages/Consumption').then(m => ({ default: m.Consumption })));
const MonthEnd = importPage(() => import('./pages/MonthEnd').then(m => ({ default: m.MonthEnd })));
const Projects = importPage(() => import('./pages/Projects').then(m => ({ default: m.Projects })));
const ProjectLeftovers = importPage(() => import('./pages/ProjectLeftovers').then(m => ({ default: m.ProjectLeftovers })));
const ProjectDetail = importPage(() => import('./pages/ProjectDetail').then(m => ({ default: m.ProjectDetail })));
const ProjectBoard = importPage(() => import('./pages/ProjectBoard').then(m => ({ default: m.ProjectBoard })));
// Project Control (ADR-060).
const ProjectControl = importPage(() => import('./pages/ProjectControl').then(m => ({ default: m.ProjectControl })));
const ProjectReport = importPage(() => import('./pages/ProjectReport').then(m => ({ default: m.ProjectReport })));
const JobCards = importPage(() => import('./pages/JobCards').then(m => ({ default: m.JobCards })));
const Capacity = importPage(() => import('./pages/Capacity').then(m => ({ default: m.Capacity })));
const ReceiveStock = importPage(() => import('./pages/ReceiveStock').then(m => ({ default: m.ReceiveStock })));
const IssueStock = importPage(() => import('./pages/IssueStock').then(m => ({ default: m.IssueStock })));
const ReturnStock = importPage(() => import('./pages/ReturnStock').then(m => ({ default: m.ReturnStock })));
const StockCount = importPage(() => import('./pages/StockCount').then(m => ({ default: m.StockCount })));
const Recipients = importPage(() => import('./pages/Recipients').then(m => ({ default: m.Recipients })));
const Tools = importPage(() => import('./pages/Tools').then(m => ({ default: m.Tools })));
const WriteOffApprovals = importPage(() => import('./pages/WriteOffApprovals').then(m => ({ default: m.WriteOffApprovals })));
const DataToCheck = importPage(() => import('./pages/DataToCheck').then(m => ({ default: m.DataToCheck })));
const IssueApprovals = importPage(() => import('./pages/IssueApprovals').then(m => ({ default: m.IssueApprovals })));
const Locations = importPage(() => import('./pages/Locations').then(m => ({ default: m.Locations })));
const Settings = importPage(() => import('./pages/Settings').then(m => ({ default: m.Settings })));
const SettingsGeneral = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsGeneral })));
const SettingsInventory = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsInventory })));
const SettingsSecurity = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsSecurity })));
const SettingsPurchaseOrders = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsPurchaseOrders })));
const SettingsProjects = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsProjects })));
const SettingsAppearance = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsAppearance })));
const SettingsUsers = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsUsers })));
const SettingsSystem = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsSystem })));
const SettingsData = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsData })));
const SettingsHistory = importPage(() => import('./pages/SettingsSections').then(m => ({ default: m.SettingsHistory })));
const NotFound = importPage(() => import('./pages/NotFound').then(m => ({ default: m.NotFound })));

function PageSkeleton() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface-50 text-surface-500">
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-r-transparent animate-spin" aria-hidden="true" />
        Loading page…
      </div>
    </div>
  );
}

function AuthLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-surface-50 text-surface-500">
      <div className="flex items-center gap-2 text-sm">
        <span className="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-r-transparent animate-spin" aria-hidden="true" />
        Loading…
      </div>
    </div>
  );
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, loading, landingPath } = useAuth();
  const location = useLocation();
  if (loading) return <AuthLoading />;
  if (user) {
    // Where the sign-in page sends them too, so the two never race to different pages.
    return <Navigate to={returnPath(location.state) ?? (landingPath || '/')} replace />;
  }
  return <>{children}</>;
}

function Protected() {
  const { user, loading, sessionExpired } = useAuth();
  const location = useLocation();
  const [themeReady, setThemeReady] = useState(false);
  if (loading) return <AuthLoading />;
  if (!user) {
    // Send the user to sign-in. When the loss of session was a rejected token
    // rather than an ordinary visit, say so on the sign-in page: the provider
    // holds the flag, so no effect has to win a race to carry it across.
    return <Navigate to="/login" state={{ from: location, sessionExpired }} replace />;
  }
  // A temporary password from an Admin is changed before anything else; the
  // server refuses every other call until it is (ADR-036).
  if (user.mustChangePassword) return <ChangePasswordScreen />;
  return (
    <ToastProvider>
      <GlobalPreferencesApplier onReady={() => setThemeReady(true)} />
      {themeReady ? <AppShell><Outlet /></AppShell> : <AuthLoading />}
    </ToastProvider>
  );
}

export function App() {
  return (
    <>
      <SystemThemeSync />
      <Routes>
        <Route
          path="/login"
          element={
            <PublicOnly>
              <ErrorBoundary name="Sign in">
                <Suspense fallback={<PageSkeleton />}>
                  <Login />
                </Suspense>
              </ErrorBoundary>
            </PublicOnly>
          }
        />

        <Route
          path="/client-invite"
          element={
            <ErrorBoundary name="Invitation">
              <Suspense fallback={<PageSkeleton />}>
                <ClientInvite />
              </Suspense>
            </ErrorBoundary>
          }
        />

      <Route element={<Protected />}>
        <Route path="/" element={<RouteBoundary name="Dashboard"><Home /></RouteBoundary>} />
        <Route path="/stock" element={<RouteBoundary name="Stock"><Stock /></RouteBoundary>} />
        <Route path="/stock/issue" element={<RouteBoundary name="Issue stock"><IssueStock /></RouteBoundary>} />
        <Route path="/stock/return" element={<RouteBoundary name="Return stock"><ReturnStock /></RouteBoundary>} />
        <Route path="/stock/receive" element={<RouteBoundary name="Receive stock"><ReceiveStock /></RouteBoundary>} />
        <Route path="/stock/count" element={<RouteBoundary name="Count stock"><StockCount /></RouteBoundary>} />
        <Route path="/stock/write-offs" element={<RouteBoundary name="Write-offs to approve"><WriteOffApprovals /></RouteBoundary>} />
        <Route path="/data-to-check" element={<RouteBoundary name="Data to check"><DataToCheck /></RouteBoundary>} />
        <Route path="/stock/issue-approvals" element={<RouteBoundary name="Issues to approve"><IssueApprovals /></RouteBoundary>} />
        <Route path="/materials" element={<RouteBoundary name="Materials"><Materials /></RouteBoundary>} />
        <Route path="/materials/:id" element={<RouteBoundary name="Material"><MaterialDetail /></RouteBoundary>} />
        <Route path="/movements" element={<RouteBoundary name="Movements"><Movements /></RouteBoundary>} />
        <Route path="/suppliers" element={<RouteBoundary name="Suppliers"><Suppliers /></RouteBoundary>} />
        <Route path="/suppliers/:id" element={<RouteBoundary name="Supplier"><SupplierDetail /></RouteBoundary>} />
        {PROCUREMENT_ENABLED ? (
          <>
            <Route path="/stock/orders" element={<RouteBoundary name="Order stock"><StoresOrders /></RouteBoundary>} />
            <Route path="/stock/orders/new" element={<RouteBoundary name="New stock order"><NewStockOrder /></RouteBoundary>} />
            {/* A Stores order lives in Order stock: the same order page, at the store's address. */}
            <Route path="/stock/orders/:id" element={<RouteBoundary name="Stock order"><PurchaseOrderDetail /></RouteBoundary>} />
            <Route path="/stock/orders/:id/edit" element={<RouteBoundary name="Edit stock order"><EditPurchaseOrder /></RouteBoundary>} />
            <Route path="/purchase-orders" element={<RouteBoundary name="Purchase orders"><PurchaseOrders /></RouteBoundary>} />
            <Route path="/purchase-orders/new" element={<RouteBoundary name="New purchase order"><NewPurchaseOrder /></RouteBoundary>} />
            <Route path="/purchase-orders/:id" element={<RouteBoundary name="Purchase order"><PurchaseOrderDetail /></RouteBoundary>} />
            <Route path="/purchase-orders/:id/edit" element={<RouteBoundary name="Edit purchase order"><EditPurchaseOrder /></RouteBoundary>} />
            <Route path="/rfqs" element={<RouteBoundary name="Requests for quotation"><Rfqs /></RouteBoundary>} />
            <Route path="/rfqs/new" element={<RouteBoundary name="New request for quotation"><NewRfq /></RouteBoundary>} />
            <Route path="/rfqs/:id" element={<RouteBoundary name="Request for quotation"><RfqDetail /></RouteBoundary>} />
            <Route path="/rfqs/:id/edit" element={<RouteBoundary name="Edit request for quotation"><EditRfq /></RouteBoundary>} />
            <Route path="/reports/procurement-savings" element={<RouteBoundary name="Procurement savings report"><ProcurementSavings /></RouteBoundary>} />
            <Route path="/sales-rfqs" element={<RouteBoundary name="Sales RFQs"><SalesRfqs /></RouteBoundary>} />
            <Route path="/sales-rfqs/new" element={<RouteBoundary name="New Sales RFQ"><NewSalesRfq /></RouteBoundary>} />
            <Route path="/sales-rfqs/:id" element={<RouteBoundary name="Sales RFQ"><SalesRfqDetail /></RouteBoundary>} />
            <Route path="/sales-rfqs/:id/edit" element={<RouteBoundary name="Edit Sales RFQ"><EditSalesRfq /></RouteBoundary>} />
            <Route path="/labour-rates" element={<RouteBoundary name="Labour rates"><LabourRates /></RouteBoundary>} />
            {/* Goods receipts had its own page; deliveries, against an order or not, are booked on Receive stock. */}
            <Route path="/goods-receipts/*" element={<Navigate to="/purchase-orders" replace />} />
          </>
        ) : (
          <>
            <Route path="/stock/orders/*" element={<Navigate to="/stock" replace />} />
            <Route path="/purchase-orders/*" element={<Navigate to="/" replace />} />
            <Route path="/rfqs/*" element={<Navigate to="/" replace />} />
            <Route path="/sales-rfqs/*" element={<Navigate to="/" replace />} />
            <Route path="/labour-rates" element={<Navigate to="/" replace />} />
            <Route path="/goods-receipts/*" element={<Navigate to="/" replace />} />
          </>
        )}
        <Route path="/reports/stock-status" element={<RouteBoundary name="Stock status report"><StockStatus /></RouteBoundary>} />
        <Route path="/reports/consumption" element={<RouteBoundary name="Consumption report"><Consumption /></RouteBoundary>} />
        <Route path="/reports/stock-report" element={<RouteBoundary name="Stock report"><MonthEnd /></RouteBoundary>} />
        <Route path="/reports/month-end" element={<Navigate to="/reports/stock-report" replace />} />
        {/* The old Low stock page: kept so bookmarks still land. */}
        <Route path="/reports/low-stock" element={<Navigate to="/reports/stock-status" replace />} />
        {/* The retired Inventory report: its figures are on the Dashboard, Stock status and Locations. */}
        <Route path="/reports/inventory" element={<Navigate to="/" replace />} />
        {/* Racks are locations of type Rack, inside their room (racks and locations roadmap, Phase 3.2). */}
        <Route path="/racks" element={<Navigate to="/locations?type=RACK" replace />} />
        <Route path="/locations" element={<RouteBoundary name="Locations"><Locations /></RouteBoundary>} />
        <Route path="/projects" element={<RouteBoundary name="Projects"><Projects /></RouteBoundary>} />
        <Route path="/projects/board" element={<RouteBoundary name="Project board"><ProjectBoard /></RouteBoundary>} />
        <Route path="/projects/control" element={<RouteBoundary name="Project control"><ProjectControl /></RouteBoundary>} />
        <Route path="/projects/:projectNumber/report" element={<RouteBoundary name="Project report"><ProjectReport /></RouteBoundary>} />
        <Route path="/timesheets" element={<Navigate to="/job-cards" replace />} />
        <Route path="/job-cards" element={<RouteBoundary name="Job cards"><JobCards /></RouteBoundary>} />
        <Route path="/capacity" element={<RouteBoundary name="Capacity"><Capacity /></RouteBoundary>} />
        <Route path="/projects/:projectNumber" element={<RouteBoundary name="Project"><ProjectDetail /></RouteBoundary>} />
        {/* Before /quality/:projectNumber, which would read "waiting" as a project. */}
        <Route path="/quality/waiting" element={<RouteBoundary name="Approvals"><QualityWaiting /></RouteBoundary>} />
        <Route path="/quality/sections" element={<RouteBoundary name="Data pack sections"><DocumentSections /></RouteBoundary>} />
        <Route path="/quality/:projectNumber/records/new" element={<RouteBoundary name="New quality record"><NewQualityRecord /></RouteBoundary>} />
        <Route path="/quality/:projectNumber/data-pack/index/edit" element={<RouteBoundary name="Edit data pack index"><EditDataPackIndex /></RouteBoundary>} />
        <Route path="/quality/:projectNumber" element={<RouteBoundary name="Quality plan"><ProjectQuality /></RouteBoundary>} />
        <Route path="/quality" element={<RouteBoundary name="Quality"><QualityPlans /></RouteBoundary>} />
        <Route path="/projects/:projectNumber/leftovers" element={<RouteBoundary name="Project leftovers"><ProjectLeftovers /></RouteBoundary>} />
        <Route path="/materials/no-project/leftovers" element={<RouteBoundary name="Project leftovers"><ProjectLeftovers /></RouteBoundary>} />
        <Route path="/recipients" element={<RouteBoundary name="Recipients"><Recipients /></RouteBoundary>} />
        <Route path="/tools" element={<RouteBoundary name="Tools"><Tools /></RouteBoundary>} />
        <Route path="/settings" element={<RouteBoundary name="Settings" resetKey="/settings"><Settings /></RouteBoundary>}>
          <Route index element={<RouteBoundary name="Settings: general"><SettingsGeneral /></RouteBoundary>} />
          {/* Nothing sends notifications, so their switches were retired; an old link opens General. */}
          <Route path="notifications" element={<Navigate to="/settings" replace />} />
          <Route path="inventory" element={<RouteBoundary name="Settings: inventory"><SettingsInventory /></RouteBoundary>} />
          {PROCUREMENT_ENABLED
            ? <Route path="purchase-orders" element={<RouteBoundary name="Settings: purchase orders"><SettingsPurchaseOrders /></RouteBoundary>} />
            : <Route path="purchase-orders" element={<Navigate to="/settings" replace />} />}
          <Route path="projects" element={<RouteBoundary name="Settings: projects"><SettingsProjects /></RouteBoundary>} />
          <Route path="appearance" element={<RouteBoundary name="Settings: appearance"><SettingsAppearance /></RouteBoundary>} />
          <Route path="users" element={<RouteBoundary name="Settings: users"><SettingsUsers /></RouteBoundary>} />
          <Route path="security" element={<RouteBoundary name="Settings: security"><SettingsSecurity /></RouteBoundary>} />
          <Route path="system" element={<RouteBoundary name="Settings: system"><SettingsSystem /></RouteBoundary>} />
          <Route path="data" element={<RouteBoundary name="Settings: data"><SettingsData /></RouteBoundary>} />
          <Route path="history" element={<RouteBoundary name="Settings: history"><SettingsHistory /></RouteBoundary>} />
        </Route>
        <Route path="*" element={<RouteBoundary name="Page"><NotFound /></RouteBoundary>} />
      </Route>
      </Routes>
    </>
  );
}

/**
 * A route's Suspense fallback wrapped in an Error Boundary, reset when the
 * route changes so a failure on one page does not strand the next. The
 * boundary keeps the shell (sidebar, header) usable: only the page content is
 * replaced by the fallback.
 *
 * `resetKey` overrides the default `location.pathname` key. A layout route that
 * renders shared state across child routes (the Settings tabs) passes a stable
 * key, so moving between its tabs does not remount the layout and discard its
 * shared draft; leaf routes keep the pathname key so a failure on one page does
 * not strand the next.
 */
function RouteBoundary({ name, children, resetKey }: { name: string; children: React.ReactNode; resetKey?: string }) {
  const location = useLocation();
  return (
    <ErrorBoundary name={name} key={resetKey ?? location.pathname}>
      <Suspense fallback={<PageSkeleton />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

function SystemThemeSync() {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => applyTheme(getAppearance().theme);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return null;
}
