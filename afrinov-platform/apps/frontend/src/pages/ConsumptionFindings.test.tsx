// The Feature 14 findings on the Stock used page (F14-1, F14-3, F14-4, F14-5,
// F14-9, F14-10). The server's side is in consumption.real-http.test.ts.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { mockGet, mockDownload } = vi.hoisted(() => ({ mockGet: vi.fn(), mockDownload: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../api/exportConsumption', () => ({ downloadConsumption: mockDownload, downloadConsumptionPdf: vi.fn() }));
const perms = vi.hoisted(() => ({ reports: true }));
vi.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => (p === 'reports:view' ? perms.reports : false) }) }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['HR'] } }) }));

const { Consumption } = await import('./Consumption');
const { ToastProvider } = await import('../components/Toast');

const REPORT = {
  from: '2026-11-01', to: '2026-12-26', currency: 'ZAR',
  items: [
    { materialId: 'm-1', sku: 'CON-022', name: 'MIG wire', category: 'CONSUMABLES', unitOfMeasure: 'kg', issued: 8.5, returned: 2, used: 6.5, unitCost: null, unitCostMin: 78, unitCostMax: 85, value: 517.5 },
    { materialId: 'm-2', sku: 'CON-040', name: 'Paint marker', category: 'CONSUMABLES', unitOfMeasure: 'each', issued: 6, returned: 0, used: 6, unitCost: null, value: null },
    { materialId: 'm-3', sku: 'FS-001', name: 'Hex bolts', category: 'FASTENERS_SLUGS_INSULATION', unitOfMeasure: 'each', issued: 0, returned: 20, used: -20, unitCost: 6, value: -120 },
  ],
  byProject: [{ projectNumber: null, projectName: null, value: 397.5, items: 2, unpriced: 1 }],
  byRecipient: [{ recipientId: 'r-1', name: 'Bongani', type: 'WORKER', value: 0, items: 1, issues: 1, unpriced: 1 }],
  byCategory: [{ category: 'CONSUMABLES', value: 517.5, items: 2, unpriced: 1 }, { category: 'FASTENERS_SLUGS_INSULATION', value: -120, items: 0, unpriced: 0 }],
  total: { value: 397.5, items: 2, unpriced: 1, negative: 1 },
};

const seen = vi.fn();
function Where() { seen(useLocation().search); return null; }
const where = () => String(seen.mock.calls.at(-1)?.[0] ?? '');
function renderPage(url: string, report: () => Promise<unknown> = async () => REPORT, people: () => Promise<unknown> = async () => [{ id: 'r-1', name: 'Bongani', type: 'WORKER', active: true }]) {
  mockGet.mockImplementation(async (path: string) => {
    if (path.startsWith('/projects')) return [{ projectNumber: 'P-710', name: 'Pulley' }, { projectNumber: 'P-720', name: 'Liner' }];
    if (path.startsWith('/recipients')) return people();
    return report();
  });
  return render(<MemoryRouter initialEntries={[url]}><ToastProvider><Where /><Consumption /></ToastProvider></MemoryRouter>);
}
const lastReportCall = () => mockGet.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith('/reports/consumption')).pop()!;

describe('Stock used findings', () => {
  beforeEach(() => { mockGet.mockReset(); mockDownload.mockReset().mockResolvedValue(undefined); perms.reports = true; });

  it('F14-1: shows the costs a value used, not today\u2019s alone', async () => {
    renderPage('/reports/consumption?from=2026-11-01&to=2026-12-26');
    const row = within((await screen.findByText('MIG wire')).closest('tr')!);
    expect(row.getByTitle(/closed month keeps the cost/).textContent).toMatch(/R\s?78,00\s–\sR\s?85,00/);
  });

  it('F14-3: says how many items without a price a row leaves out', async () => {
    renderPage('/reports/consumption?from=2026-11-01&to=2026-12-26');
    await screen.findByText('MIG wire');
    expect(within(screen.getByLabelText('Stock used by recipient')).getByText('+ 1 without a price')).toBeInTheDocument();
    expect(within(screen.getByLabelText('Stock used by project')).getByText('+ 1 without a price')).toBeInTheDocument();
    const consumables = within(screen.getByLabelText('Totals')).getAllByRole('listitem').find((li) => li.textContent?.startsWith('Consumables'));
    expect(consumables?.textContent).toMatch(/\+ 1 without a price$/);
  });

  it('F14-4: counts items with use, and says why use is below zero', async () => {
    renderPage('/reports/consumption?from=2026-11-01&to=2026-12-26');
    await screen.findByText('MIG wire');
    // The bolts only came back, so two of the three items count as used.
    expect(screen.getByLabelText('Totals').textContent).toMatch(/Items used\s*2\s*1 item with more back than went out/i);
    expect(within(screen.getByText('Hex bolts').closest('tr')!).getByText('Returned from an earlier issue')).toBeInTheDocument();
  });

  it('F14-5: keeps the project, person and category in the address', async () => {
    renderPage('/reports/consumption?projectNumber=P-710');
    await screen.findByText('MIG wire');
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '' } });
    await waitFor(() => expect(where()).not.toContain('projectNumber'));
    fireEvent.change(screen.getByLabelText('Issued to'), { target: { value: 'r-1' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'CONSUMABLES' } });
    await waitFor(() => expect(where()).toMatch(/recipientId=r-1/));
    expect(where()).toMatch(/category=CONSUMABLES/);
    expect(lastReportCall()).toMatch(/recipientId=r-1/);
    fireEvent.click(screen.getByRole('button', { name: /Clear/ }));
    await waitFor(() => expect(where()).not.toMatch(/recipientId|category/));
    expect(where()).toMatch(/from=\d{4}-\d{2}-\d{2}&to=/);
  });

  it('F14-5: writes the period shown into a link that arrived without one', async () => {
    renderPage('/reports/consumption?projectNumber=P-710');
    await screen.findByText('MIG wire');
    await waitFor(() => expect(where()).toMatch(/projectNumber=P-710/));
    expect(where()).toMatch(/from=\d{4}-\d{2}-\d{2}/);
    expect(where()).toMatch(/to=\d{4}-\d{2}-\d{2}/);
  });

  it('F14-6: names the download by the person in the report while the list of people is still coming', async () => {
    renderPage('/reports/consumption?from=2026-11-01&to=2026-12-26&recipientId=r-1', async () => REPORT, () => new Promise(() => {}));
    await screen.findByText('MIG wire');
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Excel (.xlsx)' }));
    await waitFor(() => expect(mockDownload).toHaveBeenCalledWith(expect.stringContaining('recipientId=r-1'), 'Bongani'));
  });

  it('F14-9: tells someone without the reports permission, and reads nothing', () => {
    perms.reports = false;
    renderPage('/reports/consumption');
    expect(screen.getByText(/see stock used/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('F14-10: names a project that doesn\u2019t exist instead of showing no use', async () => {
    renderPage('/reports/consumption?projectNumber=P-701', async () => { throw Object.assign(new Error('Project not found'), { code: 'NOT_FOUND', status: 404 }); });
    expect(await screen.findByText('No project P-701')).toBeInTheDocument();
    expect(screen.getByText(/names a project or person that doesn.t exist/)).toBeInTheDocument();
    expect(screen.queryByText('Value used')).not.toBeInTheDocument();
  });

  it('F14-10: says so for a person who doesn\u2019t exist', async () => {
    renderPage('/reports/consumption?recipientId=r-missing', async () => { throw Object.assign(new Error('Recipient not found'), { code: 'NOT_FOUND', status: 404 }); });
    expect(await screen.findByText('No such person or project')).toBeInTheDocument();
    // The filter shows which value failed, as the project's does.
    await waitFor(() => expect((screen.getByLabelText('Issued to') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Unknown person'));
    expect(screen.getByText(/names a project or person that doesn.t exist/)).toBeInTheDocument();
    expect(screen.queryByText('Value used')).not.toBeInTheDocument();
  });
});
