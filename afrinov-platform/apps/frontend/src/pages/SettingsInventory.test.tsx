// Where project deliveries are booked (Project Material Through the Store
// Roadmap, Phase 4): project material isn't shelved, so an administrator names
// one location, such as the workshop floor, for Receive stock to use.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
  FRONTEND_ONLY: false,
  isSafeServerMessage: () => true,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['ADMIN'] } }) }));
vi.mock('../config/features', () => ({ PROCUREMENT_ENABLED: true }));

const { SettingsProvider, useSettings } = await import('../hooks/useSettings');
const { SettingsInventory } = await import('./SettingsSections');
const { ToastProvider } = await import('../components/Toast');

/** As the Settings shell: a section shows once the settings have loaded. */
function Loaded() { return useSettings().loading ? null : <SettingsInventory />; }

const setting = (key: string, value: unknown, type = 'number', enumOptions: string[] | null = null) => ({
  key, value, type, category: 'inventory', description: `About ${key}`, isEditable: true, enumOptions, updatedAt: '', updatedById: null,
});
const SETTINGS = [
  setting('inventory.urgentBelowPercent', 20), setting('inventory.warningBelowPercent', 40),
  setting('inventory.defaultUnitOfMeasure', 'each', 'string'), setting('inventory.enableStockAlerts', true, 'boolean'),
  setting('inventory.toolOverdueDays', 7), setting('inventory.toolMaxLoanDays', 30), setting('inventory.toolEscalateDays', 14),
  setting('inventory.toolOverdueCheckout', 'warn', 'enum', ['warn', 'block-contractors', 'block']),
  setting('inventory.projectReceivingLocationId', 'loc-old', 'string'),
  setting('inventory.requireWriteOffApproval', true, 'boolean'), setting('inventory.writeOffApprovalAbove', 1000),
  setting('inventory.receiptConfirmation', 'ask', 'enum', ['off', 'ask', 'require']), setting('inventory.receiptPinTries', 5), setting('inventory.receiptImageKeepMonths', 24),
];

describe('Settings: project receiving location', () => {
  it('offers the active locations, keeps an inactive one already chosen, with no location as a choice', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/settings') return SETTINGS;
      if (path === '/locations') return [
        { id: 'loc-floor', name: 'Workshop floor', active: true },
        { id: 'loc-main', name: 'Main store', active: true },
        { id: 'loc-old', name: 'Old shed', active: false },
        { id: 'loc-gone', name: 'Closed bay', active: false },
      ];
      return [];
    });
    render(<MemoryRouter><ToastProvider><SettingsProvider canEdit><Loaded /></SettingsProvider></ToastProvider></MemoryRouter>);
    const field = await screen.findByLabelText('Project receiving location');
    await within(field).findByRole('option', { name: 'Workshop floor' });
    expect(within(field).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Choose on each delivery', 'Main store', 'Old shed (inactive)', 'Workshop floor',
    ]);
    expect(field).toHaveValue('loc-old');
  });

  it('says so when the location saved here no longer exists, rather than showing no location (F19-2)', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/settings') return SETTINGS;
      if (path === '/locations') return [{ id: 'loc-floor', name: 'Workshop floor', active: true }];
      return [];
    });
    render(<MemoryRouter><ToastProvider><SettingsProvider canEdit><Loaded /></SettingsProvider></ToastProvider></MemoryRouter>);
    const field = await screen.findByLabelText('Project receiving location');
    await within(field).findByRole('option', { name: 'A location that no longer exists' });
    expect(field).toHaveValue('loc-old');
    expect(screen.getByText(/The location saved here no longer exists/)).toBeInTheDocument();
  });
});

// The unit a new material starts on is a unit on the list, never free text.
describe('Settings: unit for new materials', () => {
  const UNITS = [
    { code: 'each', label: 'Each', kind: 'COUNTED', needsReview: false, active: true },
    { code: 'm', label: 'Metre', kind: 'MEASURED', needsReview: false, active: true },
    { code: 'furlong', label: 'Furlong', kind: 'MEASURED', needsReview: false, active: false },
    { code: 'Bx', label: 'Bx', kind: 'MEASURED', needsReview: true, active: true },
  ];
  function serve(defaultUnit: string) {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/settings') return SETTINGS.map((s) => (s.key === 'inventory.defaultUnitOfMeasure' ? { ...s, value: defaultUnit } : s));
      if (path === '/units-of-measure') return UNITS;
      return [];
    });
  }

  it('offers the units in use, showing the one saved', async () => {
    serve('m');
    render(<MemoryRouter><ToastProvider><SettingsProvider canEdit><Loaded /></SettingsProvider></ToastProvider></MemoryRouter>);
    const field = await screen.findByLabelText('Unit for new materials');
    await within(field).findByRole('option', { name: 'Metre (m)' });
    expect(within(field).getAllByRole('option').map((o) => o.textContent)).toEqual(['Each (each)', 'Metre (m)']);
    expect(field).toHaveValue('m');
  });

  it('keeps a saved unit no longer in use on show, so it can be changed', async () => {
    serve('furlong');
    render(<MemoryRouter><ToastProvider><SettingsProvider canEdit><Loaded /></SettingsProvider></ToastProvider></MemoryRouter>);
    const field = await screen.findByLabelText('Unit for new materials');
    await within(field).findByRole('option', { name: 'furlong (not in use)' });
    expect(field).toHaveValue('furlong');
  });
});

describe('Settings: keep signature images for', () => {
  it('says how many images a shorter keep period removes before it is saved (edge case E8)', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/settings') return SETTINGS;
      if (path === '/slips/images/past-keep?months=30') return { months: 30, count: 0 };
      if (path === '/slips/images/past-keep?months=12') return { months: 12, count: 37 };
      return [];
    });
    render(<MemoryRouter><ToastProvider><SettingsProvider canEdit><Loaded /></SettingsProvider></ToastProvider></MemoryRouter>);
    const field = await screen.findByLabelText('inventory.receiptImageKeepMonths');
    // A longer period removes nothing, so says nothing.
    fireEvent.change(field, { target: { value: '30' } });
    expect(screen.queryByText(/Saving removes/)).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: '12' } });
    expect(await screen.findByText('Saving removes 37 signatures and slip photos')).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalledWith('/slips/images/past-keep?months=30');
  });
});
