// Per-section Settings subcomponents. Each one is a routed outlet that
// receives the settings context via `useSettings()` and renders the relevant
// controls. Save / reset is handled by the layout (parent) — sections only
// update the local draft.
import { Fragment, useState, type ReactNode } from 'react';
import { useSettings, type SettingValue } from '../hooks/useSettings';
import { setAppearance, useAppearance, type AppTheme } from '../hooks/useAppearance';
import { useApi } from '../hooks/useApi';
import { useUnits } from '../hooks/useUnits';
import { useCategorySettings, useSetting, SectionPanel, BooleanField, NumberField, TextField, EnumField, SwitchOffReason } from './Settings';
import { useToast } from '../components/Toast';
import { Alert } from '../components/Alert';
import { Skeleton } from '../components/Skeleton';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { ErrorState } from '../components/EmptyState';
import { Input, Select, Field } from '../components/Field';
import { Drawer } from '../components/Modal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TemporaryPasswordForm } from '../components/PasswordForms';
import { SignInLog } from '../components/SignInLog';
import { useAuth } from '../auth';
import { activeAdminCount, MIN_ADMINS } from '../lib/admins';
import { backupNotice, formatSize, restoreTestNotice, type BackupHealth } from '../lib/backups';
import { reconciliationNotice, type ReconciliationHealth } from '../lib/stockReconciliation';
import { api, FRONTEND_ONLY, isSafeServerMessage, type ApiError } from '../api/client';
import type { ReportResult } from '../api/reportTypes';
import { useReportExporter } from '../api/exportReport';
import { formatDate, formatDateTime } from '../lib/format';
import { errorToast } from '../lib/errorPresentation';
import { PROCUREMENT_ENABLED } from '../config/features';

// Hide "Purchase orders" as a landing page while procurement is off, unless it
// is the value already saved (so the select still shows what is stored).
function landingPageDef(def: SettingValue, current: unknown): SettingValue {
  if (PROCUREMENT_ENABLED) return def;
  const enumOptions = (def.enumOptions ?? []).filter((o) => o !== 'purchase-orders' || o === current);
  return { ...def, enumOptions };
}

// ── General ────────────────────────────────────────────────────────────
export function SettingsGeneral() {
  const { draft, setDraft, errors, save, saving } = useSettings();
  const toast = useToast();
  const items = useCategorySettings('general');
  const companyName = useSetting('general.companyName');
  const defaultCurrency = useSetting('general.defaultCurrency');
  const defaultLandingPage = useSetting('general.defaultLandingPage');

  if (items.length === 0) return <PanelSkeleton />;

  return (
    <SectionPanel title="General" description="The company name, the currency and where people start after signing in.">
      <TextField
        def={companyName}
        value={(draft['general.companyName'] as string) ?? ''}
        onChange={(v) => setDraft('general.companyName', v)}
        error={errors['general.companyName'] ?? null}
      />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <EnumField def={defaultCurrency} value={(draft['general.defaultCurrency'] as string) ?? ''} onChange={(v) => setDraft('general.defaultCurrency', v)} error={errors['general.defaultCurrency'] ?? null} />
        <EnumField def={landingPageDef(defaultLandingPage, draft['general.defaultLandingPage'])} value={(draft['general.defaultLandingPage'] as string) ?? ''} onChange={(v) => setDraft('general.defaultLandingPage', v)} error={errors['general.defaultLandingPage'] ?? null} />
      </div>
      <SaveBar items={items} onSave={async () => {
        try {
          const r = await save();
          toast.success(r.updated > 0 ? 'Settings saved' : 'No changes to save', r.updated > 0 ? `${r.updated} setting(s) updated.` : undefined);
        } catch (e) { toast.error('Save failed', (e as ApiError).message); }
      }} saving={saving} />
    </SectionPanel>
  );
}

// ── Inventory ──────────────────────────────────────────────────────────

/**
 * A setting that names a location: the active locations to choose from, or
 * none. Where project deliveries are booked (Project Material Through the Store
 * Roadmap, Phase 4). A location no longer active still shows, so it can be changed.
 */
function LocationSettingField({ def, value, onChange, error }: { def: SettingValue; value: string; onChange: (v: string) => void; error?: string | null }) {
  const locations = useApi<Array<{ id: string; name: string; active: boolean }>>('/locations');
  const options = (locations.data ?? []).filter((l) => l.active || l.id === value).sort((a, b) => a.name.localeCompare(b.name));
  // A saved place that no longer exists (deleted before F19-2) shows as such, not as "Choose on each delivery".
  const missing = !!value && !!locations.data && !options.some((l) => l.id === value);
  return (
    <div className="p-3 rounded border border-surface-200 bg-surface-0">
      <label htmlFor={def.key} className="block text-sm font-medium text-surface-900">Project receiving location</label>
      <div className="text-xs text-surface-500 mt-0.5 mb-2">{def.description}</div>
      <Select id={def.key} value={value} onChange={(e) => onChange(e.target.value)} disabled={locations.loading} invalid={!!error}>
        <option value="">Choose on each delivery</option>
        {missing && <option value={value}>A location that no longer exists</option>}
        {options.map((l) => <option key={l.id} value={l.id}>{l.name}{l.active ? '' : ' (inactive)'}</option>)}
      </Select>
      {missing && <p role="alert" className="field-error mt-1">The location saved here no longer exists. Choose another, or choose on each delivery.</p>}
      {locations.error && <p className="field-error mt-1">The locations could not be loaded.</p>}
      {error && <p role="alert" className="field-error mt-1">{error}</p>}
    </div>
  );
}

/**
 * The unit a new material starts on: one of the units in use, as on the item
 * form; the server refuses any other. A saved unit taken out of use since
 * still shows, so it can be changed.
 */
function UnitSettingField({ def, value, onChange, error }: { def: SettingValue; value: string; onChange: (v: string) => void; error?: string | null }) {
  const { units, loading, error: unitsError } = useUnits();
  const inUse = (units ?? []).filter((u) => u.active && !u.needsReview);
  const saved = value && units && !inUse.some((u) => u.code === value) ? value : null;
  return (
    <div className="p-3 rounded border border-surface-200 bg-surface-0">
      <label htmlFor={def.key} className="block text-sm font-medium text-surface-900">Unit for new materials</label>
      <div className="text-xs text-surface-500 mt-0.5 mb-2">{def.description}</div>
      <Select id={def.key} value={value} onChange={(e) => onChange(e.target.value)} disabled={loading || !units} invalid={!!error}>
        {!units && <option value={value}>{value || (loading ? 'Loading…' : '—')}</option>}
        {saved && <option value={saved}>{saved} (not in use)</option>}
        {inUse.map((u) => <option key={u.code} value={u.code}>{u.label} ({u.code})</option>)}
      </Select>
      {unitsError && <p className="field-error mt-1">The units of measure could not be loaded.</p>}
      {error && <p role="alert" className="field-error mt-1">{error}</p>}
    </div>
  );
}

/**
 * Before a shorter keep period is saved, how many signatures and slip photos
 * it removes within the hour (edge case E8). Removing them can't be undone.
 */
function ImageRemovalWarning({ saved, next }: { saved: number; next: number }) {
  const shorter = Number.isInteger(next) && next > 0 && (saved === 0 || next < saved);
  const due = useApi<{ count: number }>(shorter ? `/slips/images/past-keep?months=${next}` : null);
  const count = due.data?.count ?? 0;
  if (!shorter || count === 0) return null;
  return (
    <Alert tone="warning" title={`Saving removes ${count} signature${count === 1 ? '' : 's'} and slip photo${count === 1 ? '' : 's'}`}>
      Images older than {next} months are removed within the hour, and this can’t be undone. The records that the slips were signed stay.
    </Alert>
  );
}

export function SettingsInventory() {
  const { draft, setDraft, errors, save, saving } = useSettings();
  const toast = useToast();
  const items = useCategorySettings('inventory');
  const urgentBelow = useSetting('inventory.urgentBelowPercent');
  const warningBelow = useSetting('inventory.warningBelowPercent');
  const defaultUnitOfMeasure = useSetting('inventory.defaultUnitOfMeasure');
  const enableStockAlerts = useSetting('inventory.enableStockAlerts');
  const toolOverdueDays = useSetting('inventory.toolOverdueDays');
  const toolMaxLoanDays = useSetting('inventory.toolMaxLoanDays');
  const toolEscalateDays = useSetting('inventory.toolEscalateDays');
  const toolOverdueCheckout = useSetting('inventory.toolOverdueCheckout');
  // Proof of receipt (ADR-034).
  const receiptConfirmation = useSetting('inventory.receiptConfirmation');
  const receiptPinTries = useSetting('inventory.receiptPinTries');
  const receiptImageKeepMonths = useSetting('inventory.receiptImageKeepMonths');
  const projectReceiving = useSetting('inventory.projectReceivingLocationId');
  const requireWriteOffApproval = useSetting('inventory.requireWriteOffApproval');
  const writeOffApprovalAbove = useSetting('inventory.writeOffApprovalAbove');
  if (items.length === 0) return <PanelSkeleton />;

  return (
    <SectionPanel title="Inventory" description="These settings control stock status: an item is URGENT or WARNING when its stock on hand falls below these percentages of its Required Stock, as in the stock workbook. Stock can never go below zero; that rule is fixed.">
      <NumberField
        def={urgentBelow}
        value={Number(draft['inventory.urgentBelowPercent'] ?? 0)}
        onChange={(v) => setDraft('inventory.urgentBelowPercent', v)}
        error={errors['inventory.urgentBelowPercent'] ?? null}
      />
      <NumberField
        def={warningBelow}
        value={Number(draft['inventory.warningBelowPercent'] ?? 0)}
        onChange={(v) => setDraft('inventory.warningBelowPercent', v)}
        error={errors['inventory.warningBelowPercent'] ?? null}
      />
      {requireWriteOffApproval && (
        <>
          <BooleanField def={requireWriteOffApproval} value={draft['inventory.requireWriteOffApproval'] !== false} onChange={(v) => setDraft('inventory.requireWriteOffApproval', v)} />
          <SwitchOffReason settingKey="inventory.requireWriteOffApproval" />
        </>
      )}
      {writeOffApprovalAbove && (
        <NumberField
          def={writeOffApprovalAbove}
          value={Number(draft['inventory.writeOffApprovalAbove'] ?? 1000)}
          onChange={(v) => setDraft('inventory.writeOffApprovalAbove', v)}
          error={errors['inventory.writeOffApprovalAbove'] ?? null}
        />
      )}
      {toolOverdueDays && (
        <NumberField
          def={toolOverdueDays}
          value={Number(draft['inventory.toolOverdueDays'] ?? 7)}
          onChange={(v) => setDraft('inventory.toolOverdueDays', v)}
          error={errors['inventory.toolOverdueDays'] ?? null}
        />
      )}
      {toolMaxLoanDays && (
        <NumberField
          def={toolMaxLoanDays}
          value={Number(draft['inventory.toolMaxLoanDays'] ?? 30)}
          onChange={(v) => setDraft('inventory.toolMaxLoanDays', v)}
          error={errors['inventory.toolMaxLoanDays'] ?? null}
        />
      )}
      {toolEscalateDays && (
        <NumberField
          def={toolEscalateDays}
          value={Number(draft['inventory.toolEscalateDays'] ?? 14)}
          onChange={(v) => setDraft('inventory.toolEscalateDays', v)}
          error={errors['inventory.toolEscalateDays'] ?? null}
        />
      )}
      {toolOverdueCheckout && (
        <EnumField
          def={toolOverdueCheckout}
          value={(draft['inventory.toolOverdueCheckout'] as string) ?? 'warn'}
          onChange={(v) => setDraft('inventory.toolOverdueCheckout', v)}
          error={errors['inventory.toolOverdueCheckout'] ?? null}
        />
      )}
      {receiptConfirmation && (
        <EnumField
          def={receiptConfirmation}
          value={(draft['inventory.receiptConfirmation'] as string) ?? 'ask'}
          onChange={(v) => setDraft('inventory.receiptConfirmation', v)}
          error={errors['inventory.receiptConfirmation'] ?? null}
        />
      )}
      {receiptPinTries && (
        <NumberField
          def={receiptPinTries}
          value={Number(draft['inventory.receiptPinTries'] ?? 5)}
          onChange={(v) => setDraft('inventory.receiptPinTries', v)}
          error={errors['inventory.receiptPinTries'] ?? null}
        />
      )}
      {receiptImageKeepMonths && (
        <NumberField
          def={receiptImageKeepMonths}
          value={Number(draft['inventory.receiptImageKeepMonths'] ?? 24)}
          onChange={(v) => setDraft('inventory.receiptImageKeepMonths', v)}
          error={errors['inventory.receiptImageKeepMonths'] ?? null}
        />
      )}
      {receiptImageKeepMonths && (
        <ImageRemovalWarning saved={Number(receiptImageKeepMonths.value ?? 24)} next={Number(draft['inventory.receiptImageKeepMonths'] ?? 24)} />
      )}
      <UnitSettingField
        def={defaultUnitOfMeasure}
        value={(draft['inventory.defaultUnitOfMeasure'] as string) ?? ''}
        onChange={(v) => setDraft('inventory.defaultUnitOfMeasure', v)}
        error={errors['inventory.defaultUnitOfMeasure'] ?? null}
      />
      <LocationSettingField
        def={projectReceiving}
        value={(draft['inventory.projectReceivingLocationId'] as string) ?? ''}
        onChange={(v) => setDraft('inventory.projectReceivingLocationId', v)}
        error={errors['inventory.projectReceivingLocationId'] ?? null}
      />
      <BooleanField def={enableStockAlerts} value={Boolean(draft['inventory.enableStockAlerts'])} onChange={(v) => setDraft('inventory.enableStockAlerts', v)} />
      <SaveBar items={items} onSave={async () => {
        try {
          const r = await save();
          toast.success('Settings saved', `${r.updated} setting(s) updated.`);
        } catch (e) { toast.error('Save failed', (e as ApiError).message); }
      }} saving={saving} />
    </SectionPanel>
  );
}

// ── Purchase orders ───────────────────────────────────────────────────
export function SettingsPurchaseOrders() {
  const { draft, setDraft, errors, save, saving } = useSettings();
  const toast = useToast();
  const items = useCategorySettings('purchase_orders');
  const requireApproval = useSetting('purchaseOrders.requireApprovalBeforeProcessing');
  const allowCancellation = useSetting('purchaseOrders.allowCancellation');
  const allowEditAfterApproval = useSetting('purchaseOrders.allowEditAfterApproval');
  const vatRate = useSetting('purchaseOrders.vatRate');
  const directorFrom = useSetting('purchaseOrders.directorApprovalFrom');
  const exchangeRates = [
    useSetting('purchaseOrders.exchangeRateUSD'),
    useSetting('purchaseOrders.exchangeRateEUR'),
    useSetting('purchaseOrders.exchangeRateGBP'),
  ];
  const firstNumber = useSetting('purchaseOrders.firstNumber');
  const deliveryDefaults = [
    useSetting('purchaseOrders.deliveryTo'),
    useSetting('purchaseOrders.deliveryAddress'),
    useSetting('purchaseOrders.deliveryCountry'),
    useSetting('purchaseOrders.deliveryContactName'),
    useSetting('purchaseOrders.deliveryContactPhone'),
  ];
  const documentDefaults = [
    useSetting('purchaseOrders.companyVatNumber'),
  ];
  // Under Remarks on every order, in this order; each order keeps the wording it was approved with.
  const smallPrint = [
    useSetting('purchaseOrders.terms'),
    useSetting('purchaseOrders.latePenalty'),
    useSetting('purchaseOrders.documentation'),
    useSetting('purchaseOrders.invoicing'),
    useSetting('purchaseOrders.invoiceEmail'),
    useSetting('purchaseOrders.codeOfConduct'),
  ];
  // On every request for quotation, under the lines.
  const rfqWording = [
    useSetting('purchaseOrders.rfqInstructions'),
    useSetting('purchaseOrders.rfqQuoteEmail'),
  ];
  // On every Sales quotation to a client.
  const quotationWording = [
    useSetting('purchaseOrders.quotationNotes'),
    useSetting('purchaseOrders.quotationLetterhead'),
  ];
  if (items.length === 0) return <PanelSkeleton />;
  return (
    <SectionPanel title="Purchase orders" description="Rules that govern the purchase order workflow. Changes take effect immediately for the next operation.">
      <BooleanField def={requireApproval} value={Boolean(draft['purchaseOrders.requireApprovalBeforeProcessing'])} onChange={(v) => setDraft('purchaseOrders.requireApprovalBeforeProcessing', v)} />
      <SwitchOffReason settingKey="purchaseOrders.requireApprovalBeforeProcessing" />
      <p className="text-xs text-surface-500 -mt-2 pl-11">When on, submitting a PO routes it through <code>PENDING_APPROVAL</code>. When off, submission auto-approves.</p>
      <BooleanField def={allowCancellation} value={Boolean(draft['purchaseOrders.allowCancellation'])} onChange={(v) => setDraft('purchaseOrders.allowCancellation', v)} />
      <BooleanField def={allowEditAfterApproval} value={Boolean(draft['purchaseOrders.allowEditAfterApproval'])} onChange={(v) => setDraft('purchaseOrders.allowEditAfterApproval', v)} />
      {vatRate && (
        <NumberField
          def={vatRate}
          value={Number(draft['purchaseOrders.vatRate'] ?? 15)}
          onChange={(v) => setDraft('purchaseOrders.vatRate', v)}
          error={errors['purchaseOrders.vatRate'] ?? null}
        />
      )}
      {directorFrom && (
        <NumberField
          def={directorFrom}
          value={Number(draft['purchaseOrders.directorApprovalFrom'] ?? 200000)}
          onChange={(v) => setDraft('purchaseOrders.directorApprovalFrom', v)}
          error={errors['purchaseOrders.directorApprovalFrom'] ?? null}
        />
      )}
      {exchangeRates.some(Boolean) && (
        <div className="pt-2">
          <h3 className="text-sm font-semibold text-surface-900">Exchange rates</h3>
          <p className="text-xs text-surface-500 mt-0.5">
            In rand, to work out who signs an order in another currency. 0 means not set, and an order in that currency can&rsquo;t be submitted until it is.
          </p>
        </div>
      )}
      {exchangeRates.map((def) => def && (
        <div key={def.key}>
          <NumberField
            def={def}
            value={Number(draft[def.key] ?? 0)}
            onChange={(v) => setDraft(def.key, v)}
            error={errors[def.key] ?? null}
          />
          <RateChanged value={def.value} updatedAt={def.updatedAt} />
        </div>
      ))}
      <NumberField
        def={firstNumber}
        value={Number(draft['purchaseOrders.firstNumber'] ?? 1)}
        onChange={(v) => setDraft('purchaseOrders.firstNumber', v)}
        error={errors['purchaseOrders.firstNumber'] ?? null}
      />
      {deliveryDefaults.some(Boolean) && (
        <h3 className="text-sm font-semibold text-surface-900 pt-2">Delivery on new orders</h3>
      )}
      {deliveryDefaults.map((def) => def && (
        <TextField
          key={def.key}
          def={def}
          value={(draft[def.key] as string) ?? ''}
          onChange={(v) => setDraft(def.key, v)}
          error={errors[def.key] ?? null}
          multiline={def.key === 'purchaseOrders.deliveryAddress'}
        />
      ))}
      <h3 className="text-sm font-semibold text-surface-900 pt-2">Printed on the purchase order</h3>
      {documentDefaults.map((def) => def && (
        <TextField
          key={def.key}
          def={def}
          value={(draft[def.key] as string) ?? ''}
          onChange={(v) => setDraft(def.key, v)}
          error={errors[def.key] ?? null}
        />
      ))}
      {smallPrint.some(Boolean) && (
        <div className="pt-2">
          <h3 className="text-sm font-semibold text-surface-900">Terms, documentation and invoicing</h3>
          <p className="text-xs text-surface-500 mt-0.5">
            Printed under Remarks on every purchase order. An order keeps the wording it was approved with, so changing it here
            changes orders approved from now on, not ones already sent.
          </p>
        </div>
      )}
      {smallPrint.map((def) => def && (
        <TextField
          key={def.key}
          def={def}
          value={(draft[def.key] as string) ?? ''}
          onChange={(v) => setDraft(def.key, v)}
          error={errors[def.key] ?? null}
          multiline={def.key !== 'purchaseOrders.invoiceEmail'}
        />
      ))}
      {rfqWording.some(Boolean) && (
        <div className="pt-2">
          <h3 className="text-sm font-semibold text-surface-900">Printed on the request for quotation</h3>
          <p className="text-xs text-surface-500 mt-0.5">
            Under the lines on each supplier&rsquo;s copy, as the RFQ sheet&rsquo;s Instructions. Where quotes are returned is left off until it is filled in.
          </p>
        </div>
      )}
      {rfqWording.map((def) => def && (
        <TextField
          key={def.key}
          def={def}
          value={(draft[def.key] as string) ?? ''}
          onChange={(v) => setDraft(def.key, v)}
          error={errors[def.key] ?? null}
          multiline={def.key === 'purchaseOrders.rfqInstructions'}
        />
      ))}
      {quotationWording.some(Boolean) && (
        <div className="pt-2">
          <h3 className="text-sm font-semibold text-surface-900">Printed on the quotation to a client</h3>
          <p className="text-xs text-surface-500 mt-0.5">
            On each approved Sales RFQ&rsquo;s quotation: the Notes under the prices, and the company details at the foot of the page.
          </p>
        </div>
      )}
      {quotationWording.map((def) => def && (
        <TextField
          key={def.key}
          def={def}
          value={(draft[def.key] as string) ?? ''}
          onChange={(v) => setDraft(def.key, v)}
          error={errors[def.key] ?? null}
          multiline={def.key === 'purchaseOrders.quotationLetterhead'}
        />
      ))}
      <SaveBar items={items} onSave={async () => {
        try {
          const r = await save();
          toast.success('Settings saved', `${r.updated} setting(s) updated.`);
        } catch (e) { toast.error('Save failed', (e as ApiError).message); }
      }} saving={saving} />
    </SectionPanel>
  );
}

// The Project Control settings (ADR-060), in the order the page shows them:
// the working day, then the overtime multipliers, then the limits.
const PROJECT_NUMBER_SETTINGS = [
  'projects.hoursPerDay',
  'projects.weekdayOvertimeRate', 'projects.saturdayRate', 'projects.sundayRate', 'projects.publicHolidayRate',
  'projects.dailyOvertimeLimit', 'projects.weeklyOvertimeLimit',
] as const;
const PROJECT_CLOCK_SETTINGS = ['projects.ordinaryDayStart', 'projects.lunchFrom', 'projects.overtimeFrom', 'projects.overtimeUntil'] as const;

/** One of the number settings of the Projects section, when the server has it. */
function ProjectNumber({ k, items, draft, setDraft, errors }: {
  k: string; items: SettingValue[]; draft: Record<string, unknown>; setDraft: (key: string, v: unknown) => void; errors: Record<string, string | undefined>;
}) {
  const def = items.find((s) => s.key === k);
  if (!def) return null;
  return <NumberField def={def} value={Number(draft[k] ?? 0)} onChange={(v) => setDraft(k, v)} error={errors[k] ?? null} />;
}

// ── Projects (job tracking, ADR-032) ──────────────────────────────────
// Templates and closed days are text, one entry per line; the server checks
// each line and says which one it can't read.
export function SettingsProjects() {
  const { draft, setDraft, errors, save, saving } = useSettings();
  const toast = useToast();
  const items = useCategorySettings('projects');
  if (items.length === 0) return <PanelSkeleton />;
  const templates = items.find((s) => s.key === 'projects.stepTemplates');
  const closedDays = items.find((s) => s.key === 'projects.closedDays');
  // Job cards (ADR-073): the day they start, blank keeping them off, and when an unsent one closes.
  const jobCards = ['projects.jobCardsFrom', 'projects.jobCardCutOff'].flatMap((key) => items.find((s) => s.key === key) ?? []);
  // The days a week shows on Job cards (ADR-074).
  const weekDays = items.find((s) => s.key === 'projects.weekDays');
  return (
    <SectionPanel title="Projects" description="What a project's schedules start from, and which days don't count as working days. Changes apply to schedules from now on.">
      {templates && (
        <TextField def={templates} value={(draft[templates.key] as string) ?? ''} onChange={(v) => setDraft(templates.key, v)} error={errors[templates.key] ?? null} multiline />
      )}
      <p className="text-xs text-surface-500 -mt-2">For example: <code>Workshop job: Kick-off, Engineering, Procurement, Manufacturing</code></p>
      {closedDays && (
        <TextField def={closedDays} value={(draft[closedDays.key] as string) ?? ''} onChange={(v) => setDraft(closedDays.key, v)} error={errors[closedDays.key] ?? null} multiline />
      )}
      <p className="text-xs text-surface-500 -mt-2">For example: <code>2026-12-25 Christmas Day</code>. Weekends are always left out.</p>
      {/* Project Control (ADR-060): capacity, and the overtime rules the owner set. They price time against a project; payroll is kept outside the platform. */}
      {PROJECT_NUMBER_SETTINGS.slice(0, 1).map((key) => <ProjectNumber key={key} k={key} items={items} draft={draft} setDraft={setDraft} errors={errors} />)}
      {jobCards.map((def) => (
        <TextField key={def.key} def={def} value={(draft[def.key] as string) ?? ''} onChange={(v) => setDraft(def.key, v)} error={errors[def.key] ?? null} />
      ))}
      {weekDays && <EnumField def={weekDays} value={(draft[weekDays.key] as string) ?? 'all'} onChange={(v) => setDraft(weekDays.key, v)} error={errors[weekDays.key] ?? null} />}
      {items.some((s) => s.key === 'projects.ordinaryDayStart') && (
        <h3 className="text-sm font-semibold text-surface-800 pt-2">Working time and overtime</h3>
      )}
      {PROJECT_CLOCK_SETTINGS.map((key) => {
        const def = items.find((s) => s.key === key);
        return def ? (
          <Fragment key={key}>
            <TextField def={def} value={(draft[key] as string) ?? ''} onChange={(v) => setDraft(key, v)} error={errors[key] ?? null} />
            {/* How long lunch is, beside when it starts. */}
            {key === 'projects.lunchFrom' && <ProjectNumber k="projects.lunchMinutes" items={items} draft={draft} setDraft={setDraft} errors={errors} />}
          </Fragment>
        ) : null;
      })}
      {PROJECT_NUMBER_SETTINGS.slice(1, 5).map((key) => <ProjectNumber key={key} k={key} items={items} draft={draft} setDraft={setDraft} errors={errors} />)}
      {(() => {
        const holidays = items.find((s) => s.key === 'projects.publicHolidays');
        return holidays ? (
          <>
            <TextField def={holidays} value={(draft[holidays.key] as string) ?? ''} onChange={(v) => setDraft(holidays.key, v)} error={errors[holidays.key] ?? null} multiline />
            <p className="text-xs text-surface-500 -mt-2">For example: <code>2026-12-16 Day of Reconciliation</code></p>
          </>
        ) : null;
      })()}
      {PROJECT_NUMBER_SETTINGS.slice(5).map((key) => <ProjectNumber key={key} k={key} items={items} draft={draft} setDraft={setDraft} errors={errors} />)}
      <SaveBar items={items} onSave={async () => {
        try {
          const r = await save();
          toast.success('Settings saved', `${r.updated} setting(s) updated.`);
        } catch (e) { const t = errorToast(e); toast.error(t.title, t.description); }
      }} saving={saving} />
    </SectionPanel>
  );
}

// ── Appearance ────────────────────────────────────────────────────────
export function SettingsAppearance() {
  const { draft, setDraft, save, saving } = useSettings();
  const appearance = useAppearance();
  const toast = useToast();
  const items = useCategorySettings('appearance');
  const densityItems = items.filter((item) => item.key === 'appearance.density');
  const themeSetting = useSetting('appearance.theme');
  const density = useSetting('appearance.density');
  if (items.length === 0) return <PanelSkeleton />;
  return (
    <SectionPanel title="Appearance" description="Theme changes apply immediately and are stored in this browser. Save table density changes below.">
      <EnumField
        def={{ ...themeSetting, description: 'Light is the default. System follows this device’s appearance setting.' }}
        value={appearance.theme}
        onChange={(v) => setAppearance({ theme: v as AppTheme })}
      />
      <EnumField
        def={density}
        value={(draft['appearance.density'] as string) ?? 'comfortable'}
        onChange={(v) => setDraft('appearance.density', v)}
      />
      <SaveBar items={densityItems} onSave={async () => {
        try {
          const r = await save();
          toast.success('Appearance updated', r.updated > 0 ? 'Changes applied immediately.' : 'No changes to save.');
        } catch (e) { toast.error('Save failed', (e as ApiError).message); }
      }} saving={saving} />
    </SectionPanel>
  );
}

// ── Users & permissions ───────────────────────────────────────────────
type RoleName = 'ADMIN' | 'STORE_CONTROLLER' | 'PROCUREMENT' | 'APPROVER' | 'TECHNICIAN' | 'VIEWER' | 'PROCUREMENT_MANAGER' | 'DIRECTOR' | 'CEO' | 'WORKSHOP_MANAGER' | 'SALES' | 'QUALITY_ENGINEER' | 'TIMEKEEPER' | 'HR' | 'SUPERVISOR' | 'PROJECT_MANAGER' | 'CLIENT';
const ALL_ROLES: RoleName[] = ['ADMIN', 'STORE_CONTROLLER', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'PROJECT_MANAGER', 'SUPERVISOR', 'SALES', 'QUALITY_ENGINEER', 'TIMEKEEPER', 'HR', 'APPROVER', 'TECHNICIAN', 'VIEWER', 'CLIENT'];
const ROLE_LABEL: Record<RoleName, string> = {
  ADMIN: 'Administrator',
  STORE_CONTROLLER: 'Store controller',
  PROCUREMENT: 'Procurement',
  APPROVER: 'Approver (view only)',
  TECHNICIAN: 'Technician',
  VIEWER: 'Viewer',
  PROCUREMENT_MANAGER: 'Procurement Manager',
  DIRECTOR: 'Director',
  CEO: 'CEO',
  WORKSHOP_MANAGER: 'Workshop Manager',
  PROJECT_MANAGER: "Project Manager (runs the projects they're named on; sees every order with prices; approves nothing)",
  SUPERVISOR: "Supervisor (sees everyone's job cards, timesheets and who is busy; changes nothing)",
  SALES: 'Sales',
  QUALITY_ENGINEER: 'Quality Engineer',
  TIMEKEEPER: 'Timekeeper',
  HR: 'HR (loads clock times)',
  CLIENT: "Client (signs its projects' quality plans)",
};

interface AdminUser {
  id: string;
  email: string;
  name: string;
  active: boolean;
  /** Still on an Admin's temporary password (ADR-036). */
  mustChangePassword?: boolean;
  createdAt: string;
  roles: { role: { name: RoleName } }[];
  /** Printed beside their name on the quality plans they sign (ADR-061). */
  phone?: string | null;
  /** A client's person: the projects whose quality plans they see and sign (ADR-061). */
  clientProjects?: Array<{ projectNumber: string }>;
}

/**
 * What a user signs, as the server decides it (po-approval.ts), or null when
 * they sign nothing. A role comes first when it signs in its own right.
 */
export function approvalLine(roles: string[]): string | null {
  const signs: string[] = [];
  if (roles.includes('PROCUREMENT_MANAGER')) signs.push('Signs every order first');
  if (roles.includes('DIRECTOR')) signs.push('Signs large project orders');
  if (roles.includes('CEO')) signs.push('Stands in on project orders');
  if (roles.includes('WORKSHOP_MANAGER')) signs.push('Stands in on project and stock orders');
  return signs.length > 0 ? signs.join(' · ') : null;
}

interface UserFormProps {
  initial?: Partial<AdminUser>;
  onCancel: () => void;
  onSaved: (msg: string) => void;
  onError: (e: ApiError) => void;
}

function UserForm({ initial, onCancel, onSaved, onError }: UserFormProps) {
  const isEdit = !!initial?.id;
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [roles, setRoles] = useState<RoleName[]>(initial?.roles?.map((r) => r.role.name) ?? ['VIEWER']);
  const [active, setActive] = useState(initial?.active ?? true);
  const [phone, setPhone] = useState(initial?.phone ?? '');
  const [projects, setProjects] = useState<string[]>(initial?.clientProjects?.map((p) => p.projectNumber) ?? []);
  const isClient = roles.includes('CLIENT');
  const projectList = useApi<Array<{ projectNumber: string; name?: string | null; client?: string | null; status?: string }>>(isClient ? '/projects' : null);
  const [busy, setBusy] = useState(false);
  const [validation, setValidation] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  function toggleRole(r: RoleName): void {
    // A client account holds the Client role alone (ADR-061): choosing it clears the others, and another clears it.
    setRoles((prev) => (prev.includes(r) ? prev.filter((x) => x !== r) : r === 'CLIENT' ? ['CLIENT'] : [...prev.filter((x) => x !== 'CLIENT'), r]));
  }
  function toggleProject(p: string): void {
    setProjects((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setValidation(null);
    setFieldErrors({});
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = 'Name is required.';
    if (!email.trim()) errs.email = 'Email is required.';
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errs.email = 'Enter a valid email address.';
    if (!isEdit) {
      if (password.length < 8) errs.password = 'Password must be at least 8 characters.';
      if (password !== confirm) errs.confirm = 'Passwords do not match.';
    }
    if (roles.length === 0) errs.roles = 'Select at least one role.';
    if (isClient && projects.length === 0) errs.clientProjects = 'Give the client at least one project.';
    if (phone.trim().length > 30) errs.phone = 'At most 30 characters.';
    if (Object.keys(errs).length > 0) {
      setFieldErrors(errs);
      setValidation('Please correct the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      if (isEdit && initial?.id) {
        await api.patch(`/users/${initial.id}`, { name: name.trim(), active, roleNames: roles, phone: phone.trim() || null, clientProjects: isClient ? projects : [] });
        onSaved(`User ${name.trim()} updated.`);
      } else {
        await api.post('/users', { name: name.trim(), email: email.trim().toLowerCase(), password, roleNames: roles, phone: phone.trim() || null, ...(isClient ? { clientProjects: projects } : {}) });
        onSaved(`User ${name.trim()} created.`);
      }
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'CONFLICT') {
        setFieldErrors({ email: e.message });
        setValidation(e.message);
      } else if (e.code === 'VALIDATION_ERROR') {
        const details = e.details as { fieldErrors?: Record<string, string[]> } | undefined;
        if (details?.fieldErrors) {
          const flat: Record<string, string> = {};
          for (const [k, v] of Object.entries(details.fieldErrors)) {
            if (v && v.length > 0) flat[k] = v[0]!;
          }
          setFieldErrors(flat);
        }
        setValidation('Please correct the highlighted fields.');
      } else if (e.code === 'INVALID_STATE') {
        // Keeping an Admin (system audit F2): the server says what is in the way.
        setValidation(e.message);
      } else if (e.code === 'FORBIDDEN') {
        setValidation("You don't have permission to manage users.");
      } else {
        setValidation('Unable to save the user. Please try again.');
      }
      onError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Name" htmlFor="usr-name" required error={fieldErrors.name}>
          <Input id="usr-name" value={name} onChange={(e) => setName(e.target.value)} invalid={!!fieldErrors.name} autoComplete="off" />
        </Field>
        <Field label="Email" htmlFor="usr-email" required error={fieldErrors.email}>
          <Input id="usr-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} invalid={!!fieldErrors.email} disabled={isEdit} autoComplete="off" />
        </Field>
        <Field label="Telephone" htmlFor="usr-phone" help="Printed beside their name on the quality plans they sign." error={fieldErrors.phone}>
          <Input id="usr-phone" type="tel" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} invalid={!!fieldErrors.phone} autoComplete="off" />
        </Field>
      </div>
      {!isEdit && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Field label="Starting password" htmlFor="usr-pw" required help="At least 8 characters. They sign in with it once, then choose their own." error={fieldErrors.password}>
            <Input id="usr-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} invalid={!!fieldErrors.password} autoComplete="new-password" />
          </Field>
          <Field label="Confirm password" htmlFor="usr-pw2" required error={fieldErrors.confirm}>
            <Input id="usr-pw2" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} invalid={!!fieldErrors.confirm} autoComplete="new-password" />
          </Field>
        </div>
      )}
      <Field label="Roles" htmlFor="usr-roles" required help="Users need at least one role. ADMIN is the only role with full settings access." error={fieldErrors.roles}>
        <div id="usr-roles" className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {ALL_ROLES.map((r) => (
            <label key={r} className={`flex items-center gap-2 p-2 rounded border ${roles.includes(r) ? 'border-brand-300 bg-brand-50/50 dark:border-brand-300/50 dark:bg-brand-900/30' : 'border-surface-200 bg-surface-0'} cursor-pointer hover:bg-surface-50`}>
              <input type="checkbox" className="h-4 w-4 rounded border-surface-300 text-brand-500 focus:ring-brand-100" checked={roles.includes(r)} onChange={() => toggleRole(r)} />
              <span className="text-sm text-surface-900">{ROLE_LABEL[r]}</span>
              <span className="text-xs text-surface-500 font-mono">{r}</span>
            </label>
          ))}
        </div>
      </Field>
      {isClient && (
        <Field label="Projects" htmlFor="usr-projects" required help="The client sees the quality plans of these projects, signs their column C, and nothing else." error={fieldErrors.clientProjects}>
          <div id="usr-projects" role="group" aria-label="Projects" className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto">
            {projectList.error && (
              // A failed list isn't an empty one: say so, keep any rows already shown, and offer to try again.
              <div className="sm:col-span-2">
                <ErrorState title="Couldn't load the projects" error={projectList.error} onRetry={projectList.reload} />
              </div>
            )}
            {(projectList.data ?? []).map((p) => (
              <label key={p.projectNumber} className="flex items-center gap-2 p-2 rounded border border-surface-200 cursor-pointer hover:bg-surface-50">
                <input type="checkbox" className="h-4 w-4" checked={projects.includes(p.projectNumber)} onChange={() => toggleProject(p.projectNumber)} aria-label={`Project ${p.projectNumber}`} />
                <span className="text-sm text-surface-900">{p.projectNumber}{p.name ? ` · ${p.name}` : ''}</span>
                {p.client && <span className="text-xs text-surface-500">{p.client}</span>}
              </label>
            ))}
            {projectList.loading && <span className="text-sm text-surface-500">Loading projects…</span>}
          </div>
        </Field>
      )}
      {isEdit && (
        <Field label="Status" htmlFor="usr-active" help="Inactive users cannot sign in but their historical records are preserved.">
          <Select id="usr-active" value={active ? 'ACTIVE' : 'INACTIVE'} onChange={(e) => setActive(e.target.value === 'ACTIVE')}>
            <option value="ACTIVE">Active</option>
            <option value="INACTIVE">Inactive</option>
          </Select>
        </Field>
      )}
      {validation && <Alert tone="danger" title="Cannot save">{validation}</Alert>}
      <div className="flex justify-end gap-2 pt-2 border-t border-surface-200 -mx-5 px-5">
        <Button variant="ghost" type="button" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button variant="primary" type="submit" loading={busy}>{isEdit ? 'Save user' : 'Add user'}</Button>
      </div>
    </form>
  );
}

export function SettingsUsers() {
  const usersApi = useApi<AdminUser[]>('/users');
  const users = usersApi.data ?? [];
  const reload = usersApi.reload;
  const [drawer, setDrawer] = useState<{ mode: 'add' } | { mode: 'edit'; user: AdminUser } | { mode: 'password'; user: AdminUser } | null>(null);
  const me = useAuth().user;
  const [pendingToggle, setPendingToggle] = useState<AdminUser | null>(null);
  const [toggling, setToggling] = useState(false);
  const toast = useToast();

  async function performToggle() {
    if (!pendingToggle) return;
    setToggling(true);
    try {
      await api.patch(`/users/${pendingToggle.id}`, { active: !pendingToggle.active });
      toast.success(`User ${pendingToggle.name} ${!pendingToggle.active ? 'activated' : 'deactivated'}.`);
      setPendingToggle(null);
      reload();
    } catch (err) {
      toast.error('Could not update user', (err as ApiError).message);
    } finally {
      setToggling(false);
    }
  }

  return (
    <SectionPanel
      title="Users & permissions"
      description="Add users, assign roles, and deactivate accounts. Roles drive the permissions shown across the application."
    >
      <div className="flex justify-end">
        <Button variant="primary" leadingIcon={<Icon.Plus size={14} />} onClick={() => setDrawer({ mode: 'add' })}>
          Add user
        </Button>
      </div>

      {usersApi.error && <Alert tone="danger" title="Couldn't load users">{usersApi.error.message}</Alert>}
      {usersApi.data && activeAdminCount(users) < MIN_ADMINS && (
        <Alert tone="warning" title={`Give a second person the Admin role`}>
          Only {activeAdminCount(users)} active account holds the Admin role. If its password is forgotten, nobody can set a temporary one. Once {MIN_ADMINS} Admins exist, the system keeps {MIN_ADMINS}.
        </Alert>
      )}

      {usersApi.loading ? (
        <div className="space-y-2"><Skeleton h={32} /><Skeleton h={32} /><Skeleton h={32} /></div>
      ) : users.length === 0 ? (
        <div className="text-sm text-surface-500 py-6 text-center">No users yet.</div>
      ) : (
        <ul className="divide-y divide-surface-200 surface-card p-0 overflow-hidden">
          {users.map((u) => (
            <li key={u.id} className="px-4 py-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-surface-900">{u.name}</span>
                  {!u.active && <Badge tone="neutral" dot>Inactive</Badge>}
                  {u.mustChangePassword && <Badge tone="warning">Temporary password</Badge>}
                  {u.id === me?.id && <Badge tone="neutral">You</Badge>}
                </div>
                <div className="text-xs text-surface-500 mt-0.5">{u.email}</div>
                <div className="flex flex-wrap gap-1 mt-1">
                  {u.roles.length === 0 && <span className="text-xs text-surface-400">No roles</span>}
                  {u.roles.map((r) => <Badge key={r.role.name} tone={r.role.name === 'ADMIN' ? 'brand' : 'neutral'}>{ROLE_LABEL[r.role.name]}</Badge>)}
                </div>
                {PROCUREMENT_ENABLED && approvalLine(u.roles.map((r) => r.role.name)) && (
                  <div className="text-xs text-surface-500 mt-1">{approvalLine(u.roles.map((r) => r.role.name))}</div>
                )}
              </div>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="secondary" leadingIcon={<Icon.Edit size={12} />} onClick={() => setDrawer({ mode: 'edit', user: u })}>Edit</Button>
                {/* Your own password is changed from the header, and nobody deactivates themselves (ADR-036, system audit F2). */}
                {u.id !== me?.id && (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setDrawer({ mode: 'password', user: u })}>Temporary password</Button>
                    <Button size="sm" variant="ghost" onClick={() => setPendingToggle(u)}>
                      {u.active ? 'Deactivate' : 'Activate'}
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {drawer && (
        <Drawer
          open
          onClose={() => setDrawer(null)}
          title={drawer.mode === 'edit' ? `Edit ${drawer.user.name}` : drawer.mode === 'password' ? `Temporary password for ${drawer.user.name}` : 'Add user'}
          description={drawer.mode === 'edit' ? 'Update user details, roles, and access.' : drawer.mode === 'password' ? 'For someone who has forgotten theirs or is locked out.' : 'Create an account. The person signs in with the starting password once, then chooses their own.'}
          width="md"
        >
          {drawer.mode === 'password' ? (
            <TemporaryPasswordForm
              user={drawer.user}
              onCancel={() => setDrawer(null)}
              onSaved={() => { const name = drawer.user.name; setDrawer(null); reload(); toast.success(`Temporary password set for ${name}.`, 'They choose their own when they next sign in.'); }}
              onError={(err) => toast.error('Could not set the password', err.message)}
            />
          ) : (
            <UserForm
              initial={drawer.mode === 'edit' ? drawer.user : undefined}
              onCancel={() => setDrawer(null)}
              onSaved={(msg) => { setDrawer(null); reload(); toast.success(msg); }}
              onError={(err) => toast.error('Could not save user', err.message)}
            />
          )}
        </Drawer>
      )}

      {pendingToggle && (
        <ConfirmDialog
          open
          onClose={() => setPendingToggle(null)}
          onConfirm={() => void performToggle()}
          title={pendingToggle.active ? `Deactivate ${pendingToggle.name}?` : `Activate ${pendingToggle.name}?`}
          description={pendingToggle.active
            ? 'Deactivating prevents this user from signing in. Their historical records are preserved.'
            : 'Activating restores this user’s ability to sign in.'}
          confirmLabel={pendingToggle.active ? 'Deactivate' : 'Activate'}
          loading={toggling}
        />
      )}
    </SectionPanel>
  );
}

// ── Security ─────────────────────────────────────────────────────────
export function SettingsSecurity() {
  const { draft, setDraft, errors, save, saving } = useSettings();
  const toast = useToast();
  const items = useCategorySettings('security');
  const session = useSetting('security.sessionTimeoutMinutes');
  if (items.length === 0) return <PanelSkeleton />;
  return (
    <SectionPanel title="Security" description="When a sign-in ends. Every administrative action is recorded in the audit log.">
      <NumberField
        def={session}
        value={Number(draft['security.sessionTimeoutMinutes'] ?? 0)}
        onChange={(v) => setDraft('security.sessionTimeoutMinutes', v)}
        error={errors['security.sessionTimeoutMinutes'] ?? null}
      />
      <Alert tone="info" title="How sign-in works">
        People sign in with their email and password. The time without activity is checked by the server on every request,
        so a screen left open on a shared computer is signed out even if the browser is closed, and a shorter time applies
        at once to everyone signed in. A password has at least 8 characters. After 10 wrong passwords in 15 minutes an
        account is held back for 15 minutes, or until an Admin sets a temporary password under Settings → Users.
      </Alert>
      <SaveBar items={items} onSave={async () => {
        try {
          const r = await save();
          toast.success('Settings saved', `${r.updated} setting(s) updated.`);
        } catch (e) { toast.error('Save failed', (e as ApiError).message); }
      }} saving={saving} />
      <div className="pt-4 border-t border-surface-200 space-y-2">
        <h3 className="text-sm font-semibold text-surface-900">Sign-in log</h3>
        <p className="text-sm text-surface-500">Every sign-in, wrong password and sign-out, with the address and browser it came from, kept for 12 months. A sign-in left alone ends without a line: after its idle time.</p>
        <SignInLog />
      </div>
    </SectionPanel>
  );
}

// ── System ────────────────────────────────────────────────────────────
export function SettingsSystem() {
  const [version] = useState<string>('0.1.0');
  const health = useApi<{ status: string; time: string }>('/health');
  const environment = health.error ? 'offline' : health.data ? 'online' : 'unknown';
  const isFrontendOnly = (window as { __FRONTEND_ONLY__?: boolean }).__FRONTEND_ONLY__ === true;
  return (
    <SectionPanel title="System" description="Application version, runtime environment, and current status.">
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-surface-500">Application</dt>
          <dd className="font-mono">Afrinov OMS v{version}</dd>
        </div>
        <div>
          <dt className="text-surface-500">API status</dt>
          <dd>
            <Badge tone={environment === 'online' ? 'success' : environment === 'offline' ? 'danger' : 'neutral'} dot>{environment}</Badge>
          </dd>
        </div>
        <div>
          <dt className="text-surface-500">Mode</dt>
          <dd className="font-mono">{isFrontendOnly ? 'frontend-only' : 'live'}</dd>
        </div>
        <div>
          <dt className="text-surface-500">Browser</dt>
          <dd className="font-mono text-xs break-all">{navigator.userAgent.split(' ').slice(-2).join(' ')}</dd>
        </div>
      </dl>
    </SectionPanel>
  );
}

// ── Data & backup ─────────────────────────────────────────────────────
function openBlobInNewTab(blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const win = window.open(url, '_blank');
  if (!win) {
    URL.revokeObjectURL(url);
    throw new Error('Popup blocked — please allow popups for this site to view PDFs.');
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function downloadReport(format: 'xlsx' | 'pdf', filename: string, exporter: ReturnType<typeof useReportExporter> | null): Promise<void> {
  // The export endpoint streams a binary. We can't go through the typed
  // JSON `api.get` helper, so we use `fetch` directly but still honour the
  // JWT and the `/api/v1` prefix used by the api client. In frontend-only
  // mode the report is built client-side and offered as a blob.
  if (FRONTEND_ONLY) {
    try {
      if (!exporter) throw { code: 'NO_EXPORTER', message: 'Report exporter not available.' } as ApiError;
      if (format === 'xlsx') await exporter.exportXlsx();
      else await exporter.exportPdf();
      return;
    } catch (e) {
      throw e as ApiError;
    }
  }
  const token = (window as { localStorage?: Storage }).localStorage?.getItem('afrinov.token');
  const url = `/api/v1/reports/inventory/export?format=${format}`;
  const res = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body?.error?.message && isSafeServerMessage(body.error.message)) detail = body.error.message;
    } catch { /* ignore */ }
    throw { code: 'EXPORT_FAILED', message: detail } as ApiError;
  }
  const blob = await res.blob();
  if (format === 'pdf') {
    openBlobInNewTab(blob);
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  }
}

/** Whether backups ran, left the server and were restored lately (ADR-037). */
function BackupStatus() {
  const status = useApi<BackupHealth>('/backups/status');
  const h = status.data;
  if (status.loading && !h) return <Skeleton h={64} />;
  if (status.error || !h?.backup) return <Alert tone="warning" title="Couldn't load backup status">{status.error?.message ?? 'Try again shortly.'}</Alert>;
  const b = backupNotice(h.backup);
  const r = restoreTestNotice(h.restoreTest);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Alert tone={b.tone} title={b.title}>{b.text}</Alert>
        <Alert tone={r.tone} title={r.title}>{r.text}</Alert>
      </div>
      <p className="text-xs text-surface-500">
        The backup service takes one each evening, encrypts it, keeps a week on the server&apos;s backup disk and copies it off site. A restore test is run every three months on the server: <code className="font-mono">docker compose run --rm --entrypoint /opt/afrinov-backup/restore.sh backup latest --drill</code>. See the backup and recovery guide.
      </p>
      {h.recent.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">Latest backups and restore tests</caption>
            <thead><tr className="text-left text-xs text-surface-500"><th className="py-1 pr-3 font-medium">When</th><th className="py-1 pr-3 font-medium">What</th><th className="py-1 pr-3 font-medium">Result</th><th className="py-1 pr-3 font-medium text-right">Size</th><th className="py-1 font-medium">Note</th></tr></thead>
            <tbody>
              {h.recent.map((run) => (
                <tr key={run.kind + run.finishedAt} className="border-t border-surface-200 align-top">
                  <td className="py-1.5 pr-3 whitespace-nowrap">{formatDateTime(run.finishedAt)}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{run.kind === 'BACKUP' ? 'Backup' : 'Restore test'}</td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    {run.status === 'FAILED' ? <Badge tone="danger">Failed</Badge> : run.kind === 'BACKUP' && !run.offsite ? <Badge tone="warning">Server only</Badge> : <Badge tone="success">{run.kind === 'BACKUP' ? 'Off site' : 'Passed'}</Badge>}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums whitespace-nowrap">{formatSize(run.sizeBytes)}</td>
                  <td className="py-1.5 text-xs text-surface-600">{run.status === 'FAILED' ? run.detail : run.fileName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Whether the daily check found every stock figure adding up, and what didn't (ADR-047). */
export function StockCheckStatus() {
  const status = useApi<ReconciliationHealth>('/stock-reconciliation/status');
  const h = status.data;
  if (status.loading && !h) return <Skeleton h={48} />;
  if (status.error || !h?.state) return <Alert tone="warning" title="Couldn't load the stock check">{status.error?.message ?? 'Try again shortly.'}</Alert>;
  const notice = reconciliationNotice(h);
  const run = h.lastRun;
  return (
    <div className="space-y-2">
      <Alert tone={notice.tone} title={notice.title}>{notice.text}</Alert>
      {run && run.problems.length > 0 && (
        <div>
          <ul className="list-disc pl-5 text-sm text-surface-700 space-y-0.5" aria-label="Figures that don't add up">
            {run.problems.map((p) => <li key={p}>{p}</li>)}
          </ul>
          {run.problemCount > run.problems.length && (
            <p className="text-xs text-surface-500 mt-1">and {run.problemCount - run.problems.length} more. On the server, <code className="font-mono">npm run check:issued-stock</code> lists every one.</p>
          )}
        </div>
      )}
      <p className="text-xs text-surface-500">
        Once a day the server checks that every stock balance equals the movements behind it, none is below zero and every issue adds up.
      </p>
    </div>
  );
}

export function SettingsData() {
  const toast = useToast();
  const [busy, setBusy] = useState<null | 'xlsx' | 'pdf' | 'reset'>(null);
  const inventoryReport = useApi<ReportResult | null>('/reports/inventory');
  const exporter = useReportExporter(inventoryReport.data);
  async function runExport(kind: 'xlsx' | 'pdf') {
    setBusy(kind);
    try {
      await downloadReport(kind, `afrinov-inventory-report.${kind}`, exporter);
      if (kind === 'pdf') {
        toast.success('PDF ready', 'Opened in a new tab.');
      } else {
        toast.success(`${kind.toUpperCase()} download started`);
      }
    } catch (err) {
      toast.error(`Could not export ${kind.toUpperCase()}`, (err as ApiError).message);
    } finally {
      setBusy(null);
    }
  }
  return (
    <SectionPanel title="Data & backup" description="Whether backups are working, whether the stock figures add up, data exports, and your local session.">
      <BackupStatus />
      <StockCheckStatus />
      <div className="p-3 rounded border border-surface-200 bg-surface-0 flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-surface-900">Export inventory report (XLSX)</div>
          <div className="text-xs text-surface-500 mt-0.5">Downloads the full inventory report as an Excel file. Uses your current permissions.</div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => { void runExport('xlsx'); }} loading={busy === 'xlsx'} disabled={busy !== null}>
          Download XLSX
        </Button>
      </div>
      <div className="p-3 rounded border border-surface-200 bg-surface-0 flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-surface-900">Export inventory report (PDF)</div>
          <div className="text-xs text-surface-500 mt-0.5">Opens the report in a new tab for viewing or printing. Uses your current permissions.</div>
        </div>
        <Button variant="secondary" size="sm" onClick={() => { void runExport('pdf'); }} loading={busy === 'pdf'} disabled={busy !== null}>
          View PDF
        </Button>
      </div>
      <div className="p-3 rounded border border-danger-100 bg-danger-50/30 flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-surface-900">Clear local session</div>
          <div className="text-xs text-surface-500 mt-0.5">Removes the cached token and reloads the page. No server data is deleted.</div>
        </div>
        <Button
          variant="danger"
          size="sm"
          onClick={() => {
            try { localStorage.removeItem('afrinov.token'); } catch { /* ignore */ }
            setBusy('reset');
            toast.info('Session cleared', 'Reloading…');
            setTimeout(() => window.location.assign('/login'), 600);
          }}
          loading={busy === 'reset'}
        >
          Clear session
        </Button>
      </div>
    </SectionPanel>
  );
}

// ── History ───────────────────────────────────────────────────────────
interface HistoryRow { id: string; action: string; entityId: string; entityType: string; before: unknown; after: unknown; createdAt: string; actorId: string | null }

export function SettingsHistory() {
  const history = useApi<HistoryRow[]>('/audit?entityType=Setting&limit=100');
  const rows = history.data ?? [];
  const loading = history.loading;
  const error = history.error?.message ?? null;
  return (
    <SectionPanel title="Change history" description="Most recent administrative changes. Each row reflects one persisted setting update.">
      {loading && <div className="space-y-2"><Skeleton h={24} /><Skeleton h={24} /><Skeleton h={24} /></div>}
      {error && <Alert tone="danger" title="Couldn't load history">{error}</Alert>}
      {!loading && !error && rows.length === 0 && (
        <div className="text-sm text-surface-500 py-6 text-center">No settings have been changed yet.</div>
      )}
      {!loading && !error && rows.length > 0 && (
        <ol className="divide-y divide-surface-200 surface-card p-0 overflow-hidden">
          {rows.map((r) => (
            <li key={r.id} className="px-4 py-3 flex items-start gap-3 text-sm">
              <span className="mt-0.5 text-brand-500" aria-hidden="true"><Icon.Activity /></span>
              <div className="flex-1 min-w-0">
                <div className="font-medium text-surface-900">{labelForAction(r.action)} <span className="text-surface-500 font-normal">· {r.entityId}</span></div>
                <div className="text-xs text-surface-500 mt-0.5">
                  {formatDateTime(r.createdAt)} · {r.actorId ?? 'system'}
                </div>
                {describeChange(r)}
              </div>
            </li>
          ))}
        </ol>
      )}
    </SectionPanel>
  );
}

function labelForAction(action: string): string {
  return ({
    SETTING_UPDATE: 'Setting updated',
    SETTING_BULK_UPDATE: 'Setting updated',
    SETTING_RESET: 'Setting reset to default',
  } as Record<string, string>)[action] ?? action;
}

function describeChange(r: HistoryRow): ReactNode {
  const before = (r.before ?? {}) as { value?: unknown };
  const after = (r.after ?? {}) as { value?: unknown; reset?: boolean };
  if (after.reset) return <div className="text-xs text-surface-500 mt-1">Reset to default value.</div>;
  if ('value' in before && 'value' in after) {
    return (
      <div className="text-xs mt-1 text-surface-600">
        <span className="font-mono text-surface-400 line-through mr-2">{formatValue(before.value)}</span>
        <span aria-hidden="true">→</span>
        <span className="font-mono ml-2">{formatValue(after.value)}</span>
      </div>
    );
  }
  return null;
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

// ── Shared bits ───────────────────────────────────────────────────────
/** Days a typed-in exchange rate is trusted before it is called out (system audit D8; the server's RATE_STALE_DAYS). */
export const RATE_STALE_DAYS = 30;

/** When a saved exchange rate was last changed; in warning colour after RATE_STALE_DAYS. */
export function RateChanged({ value, updatedAt, now = new Date() }: { value: unknown; updatedAt: string; now?: Date }) {
  if (!(Number(value) > 0)) return null;
  const days = Math.max(0, Math.floor((now.getTime() - Date.parse(updatedAt)) / 86_400_000));
  const stale = days > RATE_STALE_DAYS;
  return (
    <p className={`text-xs mt-1 ${stale ? 'font-medium text-warning-700' : 'text-surface-500'}`}>
      Last changed {formatDate(updatedAt)}{stale ? `, ${days} days ago: check it is still right, as it decides who signs an order in this currency.` : '.'}
    </p>
  );
}

function SaveBar({ items, onSave, saving }: { items: { updatedAt: string; updatedById: string | null }[]; onSave: () => Promise<void> | void; saving: boolean }) {
  const last = items
    .slice()
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0];
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-surface-200 mt-2">
      <div className="text-xs text-surface-500">
        {last ? <>Last updated {formatDateTime(last.updatedAt)} by <span className="font-mono">{last.updatedById ?? '—'}</span></> : '—'}
      </div>
      <Button variant="primary" onClick={onSave} loading={saving} leadingIcon={<Icon.Check size={14} />}>Save changes</Button>
    </div>
  );
}

function PanelSkeleton() {
  return (
    <section className="surface-card p-5 space-y-3">
      <Skeleton h={18} w={120} />
      <Skeleton h={48} />
      <Skeleton h={48} />
      <Skeleton h={48} />
    </section>
  );
}
