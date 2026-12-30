// The links from the setup pages (projects, recipients, suppliers) to what
// happened with them: stock used and deliveries.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, granted, features } = vi.hoisted(() => ({ mockGet: vi.fn(), granted: new Set<string>(), features: { procurement: true } }));
vi.mock('../config/features', () => ({ get PROCUREMENT_ENABLED() { return features.procurement; } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
// Signed in, as the Projects page reads who closes a project (system audit E3).
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-1', roles: [] } }) }));
vi.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ hasPermission: (p: string) => granted.has(p) }) }));

const { Projects } = await import('./Projects');
const { Recipients } = await import('./Recipients');
const { SupplierDetail } = await import('./SupplierDetail');
const { ToastProvider } = await import('../components/Toast');

const page = (el: React.ReactNode, url = '/') => render(<MemoryRouter initialEntries={[url]}><ToastProvider>{el}</ToastProvider></MemoryRouter>);
const project = (projectNumber: string, startDate: string | null) => ({ projectNumber, name: `Project ${projectNumber}`, status: 'ACTIVE', active: true, startDate });

describe('links to stock used and deliveries', () => {
  beforeEach(() => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path.startsWith('/projects')) return [project('AFRI-1325', '2026-03-01T00:00:00.000Z'), project('AFRI-2000', '2099-01-01'), project('AFRI-3000', null)];
      if (path.startsWith('/recipients')) return [{ id: 'r-1', name: 'Sabelo', type: 'WORKER', active: true }];
      if (path === '/suppliers/s-1') return { id: 's-1', name: 'Hydroscand', active: true };
      return [];
    });
  });

  it('opens Stock used for a project from its start date, or this month when it has none yet', async () => {
    page(<Projects />);
    await screen.findByText('Project AFRI-1325');
    const links = screen.getAllByRole('link', { name: 'View' }).map((a) => a.getAttribute('href'));
    expect(links[0]).toMatch(/^\/reports\/consumption\?projectNumber=AFRI-1325&from=2026-03-01&to=\d{4}-\d\d-\d\d$/);
    expect(links[1]).toBe('/reports/consumption?projectNumber=AFRI-2000');
    expect(links[2]).toBe('/reports/consumption?projectNumber=AFRI-3000');
  });

  it('opens Stock used for a recipient, for those who can open it (F20-3)', async () => {
    page(<Recipients />);
    await screen.findByText('Sabelo');
    expect(screen.queryByRole('link', { name: 'Used this month' })).not.toBeInTheDocument();
    cleanup();
    granted.add('reports:view');
    page(<Recipients />);
    await screen.findByText('Sabelo');
    expect(screen.getByRole('link', { name: 'Used this month' })).toHaveAttribute('href', '/reports/consumption?recipientId=r-1');
    expect(screen.queryByRole('link', { name: 'Return stock' })).not.toBeInTheDocument();
    granted.delete('reports:view');
  });

  // Project on the Order Roadmap, Phase 3: a project's material is what its orders buy.
  it("opens a project's orders, for those who see project orders, and no Materials link", async () => {
    page(<Projects />);
    await screen.findByText('Project AFRI-1325');
    expect(screen.queryByRole('link', { name: 'Orders for AFRI-1325' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Materials for AFRI-1325' })).not.toBeInTheDocument();
    cleanup();
    granted.add('orders:view');
    page(<Projects />);
    expect(await screen.findByRole('link', { name: 'Orders for AFRI-1325' })).toHaveAttribute('href', '/purchase-orders?project=AFRI-1325');
    cleanup();
    // With procurement off there are no order pages, so no link to them (Qodo, PR #131).
    features.procurement = false;
    page(<Projects />);
    await screen.findByText('Project AFRI-1325');
    expect(screen.queryByRole('link', { name: 'Orders for AFRI-1325' })).not.toBeInTheDocument();
    features.procurement = true;
    granted.clear();
  });

  it('opens Return stock for a recipient, for those who can take returns', async () => {
    granted.add('inventory:return');
    page(<Recipients />);
    await screen.findByText('Sabelo');
    expect(screen.getByRole('link', { name: 'Return stock' })).toHaveAttribute('href', '/stock/return?recipientId=r-1');
    granted.clear();
  });

  it("lists a supplier's deliveries from the last 12 months, and opens them in Movements", async () => {
    // Deliveries are the Received stock report: for whoever sees stock reports (F21-3).
    granted.add('reports:view');
    page(<Routes><Route path="/suppliers/:id" element={<SupplierDetail />} /></Routes>, '/suppliers/s-1');
    await screen.findByText('Deliveries');
    await waitFor(() => expect(mockGet.mock.calls.some(([p]) => String(p).startsWith('/stock-receipts?') && String(p).includes('supplierId=s-1'))).toBe(true));
    expect(screen.getByRole('link', { name: 'Open in Movements' }).getAttribute('href'))
      .toMatch(/^\/movements\?report=received&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d&supplierId=s-1$/);
    granted.clear();
  });
});
