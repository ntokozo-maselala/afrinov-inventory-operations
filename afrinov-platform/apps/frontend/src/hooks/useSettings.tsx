// Global settings provider: loads settings from the backend, applies the
// server theme default and density, tracks unsaved changes, and exposes save /
// reset helpers. All routes that need preference data use the `useSettings`
// hook instead of calling the API directly — this guarantees a single source
// of truth and that theme/density always reflect the last server response.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { api, type ApiError } from '../api/client';
import { applyDensity, getStoredThemePreference, setAppearance as setGlobalAppearance, useAppearance } from './useAppearance';

export type SettingType = 'string' | 'number' | 'boolean' | 'enum';
export type SettingCategory =
  | 'general' | 'inventory' | 'purchase_orders' | 'notifications'
  | 'users' | 'appearance' | 'security' | 'system' | 'data' | 'projects';

export interface SettingValue {
  key: string;
  value: unknown;
  type: SettingType;
  category: SettingCategory;
  description: string;
  isEditable: boolean;
  enumOptions: string[] | null;
  updatedAt: string;
  updatedById: string | null;
}

export type SettingMap = Record<string, SettingValue>;
export type DraftMap = Record<string, unknown>;

interface SettingsContextValue {
  // Server state
  loading: boolean;
  error: ApiError | null;
  reload: () => void;
  settings: SettingMap;

  // Local draft (edits not yet persisted)
  draft: DraftMap;
  setDraft: (key: string, value: unknown) => void;
  resetDraft: () => void;
  dirty: boolean;

  // Persistence
  save: () => Promise<{ updated: number }>;
  /** One section back to its defaults, after its preview (system audit C10). */
  resetSection: (category: SettingCategory) => Promise<{ updated: number }>;
  saving: boolean;
  /**
   * The two-person checks the draft switches off, and why (system audit C9):
   * the server refuses switching either off without a reason.
   */
  switchingOff: string[];
  switchOffReason: string;
  setSwitchOffReason: (reason: string) => void;
  resetting: boolean;

  // Validation: a key→error string map for invalid draft values.
  errors: Record<string, string>;

  // Live-applied preferences (always reflect the most recently persisted
  // server value; the draft is not applied until saved).
  preferences: {
    theme: 'system' | 'light' | 'dark';
    density: 'comfortable' | 'compact';
  };
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

function asString(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v);
}
function asBool(v: unknown): boolean { return v === true; }
function asNumber(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

// Project Control (ADR-060), as the server's RANGE and CLOCK_BETWEEN allow:
// the numbers may have decimals (an overtime rate of 1.5), the clocks are HH:MM.
const PROJECT_NUMBER_RANGES: Record<string, readonly [number, number]> = {
  'projects.hoursPerDay': [1, 24],
  'projects.weekdayOvertimeRate': [1, 5],
  'projects.saturdayRate': [1, 5],
  'projects.sundayRate': [1, 5],
  'projects.publicHolidayRate': [1, 5],
  'projects.dailyOvertimeLimit': [0, 24],
  'projects.weeklyOvertimeLimit': [0, 168],
};
const PROJECT_CLOCK_RANGES: Record<string, readonly [string, string]> = {
  'projects.ordinaryDayStart': ['04:00', '12:00'],
  'projects.lunchFrom': ['10:00', '15:00'],
  'projects.jobCardCutOff': ['06:00', '24:00'],
  'projects.overtimeFrom': ['12:00', '23:00'],
  'projects.overtimeUntil': ['17:00', '24:00'],
};
// Lists of days and step templates are long text; the server allows 10 000 characters.
const LONG_TEXT = ['projects.stepTemplates', 'projects.closedDays', 'projects.publicHolidays'];

/** What is wrong with a setting's draft value, or null: the server's checks, so a save isn't refused. */
export function validateSetting(def: SettingValue, raw: unknown): string | null {
  switch (def.type) {
    case 'string': {
      if (typeof raw !== 'string') return 'Must be text.';
      const v = raw.trim();
      const clock = PROJECT_CLOCK_RANGES[def.key];
      if (clock) {
        const m = /^(\d{2}):(\d{2})$/.exec(v);
        if (!m || Number(m[2]) > 59 || v > '24:00') return 'Must be a time as HH:MM, such as 17:00.';
        if (v < clock[0] || v > clock[1]) return `Must be from ${clock[0]} to ${clock[1]}.`;
        return null;
      }
      const max = def.key === 'general.companyName' ? 120 : def.key === 'inventory.defaultUnitOfMeasure' ? 20 : LONG_TEXT.includes(def.key) ? 10_000 : 500;
      if (def.key === 'general.companyName' && v.length < 1) return 'Company name is required.';
      if (v.length > max) return `Must be at most ${max} characters.`;
      return null;
    }
    case 'number': {
      if (raw === '' || raw === null || raw === undefined) return 'Required.';
      const n = typeof raw === 'number' ? raw : Number(raw);
      if (!Number.isFinite(n)) return 'Must be a number.';
      const range = PROJECT_NUMBER_RANGES[def.key];
      if (range) return n < range[0] || n > range[1] ? `Must be between ${range[0]} and ${range[1]}.` : null;
      // An exchange rate has decimals, and the Director's threshold may have cents; as the server's checks allow.
      const decimal = def.key.startsWith('purchaseOrders.exchangeRate') || def.key === 'purchaseOrders.directorApprovalFrom';
      if (!decimal && !Number.isInteger(n)) return 'Must be a whole number.';
      // Proof of receipt (ADR-034), as the server allows.
      if (def.key === 'projects.lunchMinutes' && n > 120) return 'Must be between 0 and 120.';
      if (def.key === 'inventory.receiptPinTries' && (n < 3 || n > 10)) return 'Must be between 3 and 10.';
      if (def.key === 'inventory.receiptImageKeepMonths' && n !== 0 && (n < 24 || n > 240)) return 'Must be 0 (always) or between 24 and 240 months.';
      const min = def.key === 'security.sessionTimeoutMinutes' ? 5 : 0;
      const max = def.key === 'inventory.urgentBelowPercent' ? 100
        : def.key === 'inventory.warningBelowPercent' ? 1000
        : def.key === 'security.sessionTimeoutMinutes' ? 720
        : def.key === 'purchaseOrders.directorApprovalFrom' ? 1_000_000_000_000 : 1_000_000;
      if (n < min) return `Must be at least ${min}.`;
      if (n > max) return `Must be at most ${max}.`;
      return null;
    }
    case 'boolean':
      if (typeof raw === 'boolean') return null;
      return 'Must be true or false.';
    case 'enum': {
      if (typeof raw !== 'string' || !raw) return 'Selection is required.';
      if (!def.enumOptions || !def.enumOptions.includes(raw)) return 'Selected value is not supported.';
      return null;
    }
  }
}

export function SettingsProvider({ children, canEdit }: { children: ReactNode; canEdit: boolean }) {
  const appearance = useAppearance();
  const [all, setAll] = useState<SettingValue[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [nonce, setNonce] = useState(0);
  const [draft, setDraftState] = useState<DraftMap>({});
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [switchOffReason, setSwitchOffReason] = useState('');
  const savedRef = useRef<SettingMap>({});

  // eslint-disable react-hooks/set-state-in-effect
  useEffect(() => {
    let cancelled = false;
    setLoading(true); // eslint-disable-line react-hooks/set-state-in-effect
    setError(null);  
    api
      .get<SettingValue[]>('/settings')
      .then((rows) => {
        if (cancelled) return;
        setAll(rows);  
        const map: SettingMap = {};
        for (const r of rows) map[r.key] = r;
        savedRef.current = map;
        setDraftState(buildInitialDraft(rows));  
      })
      .catch((e: ApiError) => {
        if (!cancelled) setError(e);  
      })
      .finally(() => {
        if (!cancelled) setLoading(false);  
      });
    return () => { cancelled = true; };
  }, [nonce]);
  // eslint-enable react-hooks/set-state-in-effect

  const settings = useMemo<SettingMap>(() => {
    const map: SettingMap = {};
    for (const r of all) map[r.key] = r;
    return map;
  }, [all]);

  // Apply the browser's saved theme choice, falling back to the server
  // default, and mirror the effective preference into the shared cache.
  useEffect(() => {
    if (loading) return;
    const d = (settings['appearance.density']?.value as 'comfortable' | 'compact' | undefined) ?? 'comfortable';
    const savedTheme = settings['appearance.theme']?.value;
    const serverTheme = savedTheme === 'system' || savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : 'light';
    // A browser choice belongs to this user/device and takes precedence over
    // the server's default. If none is stored, honor the server's saved value.
    const theme = getStoredThemePreference() ?? serverTheme;
    if (settings['appearance.theme']) setGlobalAppearance({ theme, density: d });
    else applyDensity(d);
  }, [loading, settings]);

  const setDraft = useCallback((key: string, value: unknown) => {
    setDraftState((prev) => ({ ...prev, [key]: value }));
  }, []);

  const resetDraft = useCallback(() => {
    setDraftState(buildInitialDraft(all));
  }, [all]);

   
  const dirty = useMemo(() => {
    // eslint-disable-next-line react-hooks/refs
    return Object.keys(draft).some((k) => {
       
      const def = savedRef.current[k];
      if (!def) return true;
      return !valuesEqual(def.value, draft[k]);
    });
  }, [draft]);

  // eslint-disable react-hooks/refs
  const errors = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const key of Object.keys(draft)) {
      const def = savedRef.current[key];  
      if (!def) continue; // eslint-disable-line react-hooks/refs
      const err = validateSetting(def, draft[key]); // eslint-disable-line react-hooks/refs
      if (err) out[key] = err;
    }
    return out;
  }, [draft]);
  // eslint-enable react-hooks/refs

  const save = useCallback(async (): Promise<{ updated: number }> => {
    if (!canEdit) throw { code: 'FORBIDDEN', message: 'You do not have permission to modify settings.' } as ApiError;
    const updates: Record<string, unknown> = {};
    for (const key of Object.keys(draft)) {
      const def = savedRef.current[key];
      if (!def) continue;
      if (valuesEqual(def.value, draft[key])) continue;
      updates[key] = coerceForApi(def, draft[key]);
    }
    if (Object.keys(updates).length === 0) return { updated: 0 };
    const offNow = switchingOffKeys(savedRef.current, updates);
    if (offNow.length > 0 && !switchOffReason.trim()) {
      throw { code: 'VALIDATION_ERROR', message: SWITCH_OFF_REASON } as ApiError;
    }
    setSaving(true);
    try {
      const updated = await api.patch<SettingValue[]>('/settings', { updates, ...(offNow.length > 0 ? { reason: switchOffReason.trim() } : {}) });
      setSwitchOffReason('');
      const map: SettingMap = {};
      for (const r of updated) map[r.key] = r;
      // Re-merge with the existing rows for keys we didn't update.
      const merged: SettingValue[] = all.map((r) => map[r.key] ?? r);
      setAll(merged);
      const newSaved: SettingMap = {};
      for (const r of merged) newSaved[r.key] = r;
      savedRef.current = newSaved;
      setDraftState(buildInitialDraft(merged));
      return { updated: updated.length };
    } finally {
      setSaving(false);
    }
  }, [all, canEdit, draft, switchOffReason]);

  const resetSection = useCallback(async (category: SettingCategory): Promise<{ updated: number }> => {
    if (!canEdit) throw { code: 'FORBIDDEN', message: 'You do not have permission to reset settings.' } as ApiError;
    setResetting(true);
    try {
      const updated = await api.post<SettingValue[]>('/settings/reset', { category });
      const map: SettingMap = {};
      for (const r of updated) map[r.key] = r;
      const merged: SettingValue[] = all.map((r) => map[r.key] ?? r);
      setAll(merged);
      const newSaved: SettingMap = {};
      for (const r of merged) newSaved[r.key] = r;
      savedRef.current = newSaved;
      setDraftState(buildInitialDraft(merged));
      return { updated: updated.length };
    } finally {
      setResetting(false);
    }
  }, [all, canEdit]);

  const switchingOff = useMemo(() => {
    const changed: Record<string, unknown> = {};
    // eslint-disable-next-line react-hooks/refs
    for (const k of Object.keys(draft)) if (savedRef.current[k] && !valuesEqual(savedRef.current[k]!.value, draft[k])) changed[k] = draft[k];
    // eslint-disable-next-line react-hooks/refs
    return switchingOffKeys(savedRef.current, changed);
  }, [draft]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  const preferences = useMemo(() => ({
    theme: appearance.theme,
    density: (settings['appearance.density']?.value as 'comfortable' | 'compact') ?? 'comfortable',
  }), [appearance.theme, settings]);

  const value: SettingsContextValue = {
    loading, error, reload, settings,
    draft, setDraft, resetDraft, dirty,
    save, resetSection, saving, resetting,
    switchingOff, switchOffReason, setSwitchOffReason,
    errors,
    preferences,
  };
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsContextValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within a SettingsProvider');
  return ctx;
}

/** The two settings that remove the second person (system audit C9), as the server lists them. */
export const SWITCH_OFF_REASON = 'Say why: switching this off removes the second person who checks.';
export const TWO_PERSON_SETTINGS = ['inventory.requireWriteOffApproval', 'purchaseOrders.requireApprovalBeforeProcessing'];

/** Which of them these changes switch off: on (or unset) now, off after. */
export function switchingOffKeys(saved: SettingMap, changes: Record<string, unknown>): string[] {
  return TWO_PERSON_SETTINGS.filter((k) => k in changes && changes[k] === false && saved[k]?.value !== false);
}

function buildInitialDraft(rows: SettingValue[]): DraftMap {
  const out: DraftMap = {};
  for (const r of rows) out[r.key] = r.value;
  return out;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'string') return String(a) === b;
  if (typeof a === 'string' && typeof b === 'number') return a === String(b);
  if (typeof a === 'boolean' && typeof b === 'string') return String(a) === b;
  if (typeof a === 'string' && typeof b === 'boolean') return a === String(b);
  return false;
}

function coerceForApi(def: SettingValue, raw: unknown): unknown {
  switch (def.type) {
    case 'string': return typeof raw === 'string' ? raw.trim() : raw;
    case 'number': return typeof raw === 'number' ? raw : Number(raw);
    case 'boolean': return typeof raw === 'boolean' ? raw : Boolean(raw);
    case 'enum': return raw;
  }
}

// Convenience hooks used by other pages.
export function useAppPreferences(): { theme: 'system' | 'light' | 'dark'; density: 'comfortable' | 'compact' } {
  const { preferences } = useSettings();
  return { theme: preferences.theme, density: preferences.density };
}

export { asString, asBool, asNumber };
