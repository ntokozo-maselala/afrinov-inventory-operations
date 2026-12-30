import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const { mockGet, mockPatch, mockDel } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn() }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, patch: mockPatch, del: mockDel },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));

// Signed in as a store controller, who may do everything on these pages; tests that need another role set signedIn.roles.
const { signedIn } = vi.hoisted(() => ({ signedIn: { roles: ['STORE_CONTROLLER'] as string[] } }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: signedIn.roles } }) }));

const { Locations } = await import('./Locations');
const { ToastProvider } = await import('../components/Toast');

const LOCATIONS = [
  { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM', active: true, inventoryCount: 3 },
  { id: 'l-2', name: 'D-1', type: 'RACK', active: true, inventoryCount: 0 },
];

function renderPage(report: () => Promise<unknown>, at = '/locations') {
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/locations') return LOCATIONS;
    if (path.startsWith('/reports/inventory')) return report();
    return [];
  });
  render(<MemoryRouter initialEntries={[at]}><ToastProvider><Locations /></ToastProvider></MemoryRouter>);
}

/** The Value cell in the row for the named location. */
const valueCell = async (name: string) => {
  const row = (await screen.findByText(name)).closest('tr')!;
  const column = screen.getAllByRole('columnheader').findIndex((h) => h.textContent === 'Value');
  return within(row).getAllByRole('cell')[column]!;
};

describe('Locations page', () => {
  it('opens a location\'s form from ?edit=, as Data to check links a rack (F22-8)', async () => {
    renderPage(async () => ({ currency: 'ZAR', byLocation: [] }), '/locations?q=D-1&edit=l-2');
    expect(await screen.findByRole('dialog', { name: 'Edit D-1' })).toBeInTheDocument();
    expect(screen.queryByText('Main Storeroom', { selector: 'td *, td' })).not.toBeInTheDocument();
    // Closing takes the request out of the address, so it doesn't open again.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('opens no form from ?edit= for someone who cannot edit locations', async () => {
    signedIn.roles = ['VIEWER'];
    try {
      renderPage(async () => ({ currency: 'ZAR', byLocation: [] }), '/locations?edit=l-2');
      expect(await screen.findByText('D-1')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    } finally {
      signedIn.roles = ['STORE_CONTROLLER'];
    }
  });

  it('shows the stock value held at each location, and zero where nothing is held', async () => {
    renderPage(async () => ({ currency: 'ZAR', byLocation: [{ locationId: 'l-1', inventoryValue: 1250.5 }] }));
    expect(screen.getByRole('columnheader', { name: 'Value' })).toBeInTheDocument();
    expect((await valueCell('Main Storeroom')).textContent).toMatch(/1\s?250,50/);
    expect((await valueCell('D-1')).textContent).toMatch(/0,00/);
    expect(mockGet).toHaveBeenCalledWith(expect.stringContaining('pageSize=1'));
  });

  it('shows a dash when the report cannot be read, for example without access to reports', async () => {
    renderPage(async () => { throw { code: 'FORBIDDEN', message: 'No access' }; });
    expect((await valueCell('Main Storeroom')).textContent).toBe('—');
  });

  it('labels its search and filters', async () => {
    renderPage(async () => ({ currency: 'ZAR', byLocation: [] }));
    await screen.findByText('Main Storeroom');
    for (const label of ['Search', 'Type', 'Status']) {
      expect(screen.getByText(label, { selector: 'label' })).toBeInTheDocument();
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
  });
});

describe('Locations page: the room a location stands in', () => {
  const ROOMS = [
    { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM', active: true, parentId: null, parent: null, inventoryCount: 0 },
    { id: 'l-2', name: 'D-1', type: 'RACK', active: true, parentId: 'l-1', parent: { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM' }, inventoryCount: 2 },
    { id: 'l-3', name: 'Boiler Shop', type: 'SHOP_FLOOR_AREA', active: true, parentId: null, parent: null, inventoryCount: 0 },
    { id: 'l-4', name: 'E-3', type: 'RACK', active: true, parentId: null, parent: null, inventoryCount: 0 },
  ];
  const show = () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/locations') return ROOMS;
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [] };
      return [];
    });
    mockPatch.mockReset().mockResolvedValue({});
    render(<MemoryRouter><ToastProvider><Locations /></ToastProvider></MemoryRouter>);
  };
  const row = async (name: string) => (await screen.findByText(name, { selector: 'span.font-medium' })).closest('tr')!;
  const edit = async (name: string) => fireEvent.click(within(await row(name)).getByRole('button', { name: 'Edit' }));

  it('shows each location’s room, and filters to a room and what stands in it', async () => {
    show();
    expect(screen.getByRole('columnheader', { name: 'Located in' })).toBeInTheDocument();
    expect(within(await row('D-1')).getByText('Main Storeroom')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'l-1' } });
    expect(screen.queryByText('Boiler Shop', { selector: 'span.font-medium' })).not.toBeInTheDocument();
    expect(screen.getByText('D-1', { selector: 'span.font-medium' })).toBeInTheDocument();
    expect(screen.getByText('Main Storeroom', { selector: 'span.font-medium' })).toBeInTheDocument();
  });

  it('offers only rooms a location can go inside, and moves a rack to another one', async () => {
    show();
    await edit('D-1');
    const select = await screen.findByLabelText('Located in');
    const offered = within(select).getAllByRole('option').map((o) => o.textContent);
    expect(offered).toEqual(['Not inside another location', 'Main Storeroom', 'Boiler Shop']);
    fireEvent.change(select, { target: { value: 'l-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/locations/l-2', expect.objectContaining({ parentId: 'l-3' })));
  });

  it('takes a location out of its room with "Not inside another location"', async () => {
    show();
    await edit('D-1');
    fireEvent.change(await screen.findByLabelText('Located in'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/locations/l-2', expect.objectContaining({ parentId: null })));
  });

  it('will not put a room that holds others inside another, and says why', async () => {
    show();
    await edit('Main Storeroom');
    expect(await screen.findByLabelText('Located in')).toBeDisabled();
    expect(screen.getByText('Other locations stand inside this one, so it cannot go inside another.')).toBeInTheDocument();
  });

  it('shows the server’s reason when a room is refused', async () => {
    show();
    mockPatch.mockRejectedValue({ code: 'VALIDATION_ERROR', message: 'Boiler Shop is inactive. Reactivate it to put locations inside it.' });
    await edit('E-3');
    fireEvent.change(await screen.findByLabelText('Located in'), { target: { value: 'l-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    // In the form, under 'Cannot save', and in the toast.
    expect((await screen.findAllByText('Boiler Shop is inactive. Reactivate it to put locations inside it.')).length).toBeGreaterThan(0);
    expect(screen.getByText('Cannot save')).toBeInTheDocument();
  });
});

describe('Locations page: details of a room with locations inside it', () => {
  it('counts them, and says to move them out rather than to deactivate it', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/locations') return LOCATIONS;
      if (path === '/locations/l-1') return {
        ...LOCATIONS[0], inventoryCount: 0,
        dependencyCounts: { locations: 1, goodsReceiptLines: 0, inventoryTransactions: 0, inventoryBalances: 0 },
      };
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [] };
      return [];
    });
    render(<MemoryRouter><ToastProvider><Locations /></ToastProvider></MemoryRouter>);
    const row = (await screen.findByText('Main Storeroom')).closest('tr')!;
    within(row).getByRole('button', { name: 'View' }).click();
    expect(await screen.findByText('Referenced by other records')).toBeInTheDocument();
    expect(screen.getByText(/Other records use this location \(1 location inside it\)/)).toBeInTheDocument();
    expect(screen.getByText(/Move the locations inside it out before deleting or deactivating it\./)).toBeInTheDocument();
  });
});

describe('Locations page: review findings on PR #86', () => {
  let rows: Array<Record<string, unknown>> = [];
  const show = () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/locations') return rows;
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [] };
      return [];
    });
    mockPatch.mockReset().mockResolvedValue({});
    render(<MemoryRouter><ToastProvider><Locations /></ToastProvider></MemoryRouter>);
  };
  const row = async (name: string) => (await screen.findByText(name, { selector: 'span.font-medium' })).closest('tr')!;

  it('highlights the name field for a duplicate name, even one with "inside" in it', async () => {
    rows = [{ id: 'l-1', name: 'Boiler Shop', type: 'SHOP_FLOOR_AREA', active: true, parentId: null, parent: null, inventoryCount: 0 }];
    show();
    mockPatch.mockRejectedValue({ code: 'CONFLICT', message: 'Location name "Inside Bay" already exists.' });
    fireEvent.click(within(await row('Boiler Shop')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText(/Location name/), { target: { value: 'Inside Bay' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    expect((await screen.findAllByText('A location with this name already exists.')).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/Location name/)).toHaveClass('input-error');
  });

  it('stops filtering by a room once it no longer holds anything', async () => {
    rows = [
      { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM', active: true, parentId: null, parent: null, inventoryCount: 0 },
      { id: 'l-2', name: 'D-1', type: 'RACK', active: true, parentId: 'l-1', parent: { id: 'l-1', name: 'Main Storeroom', type: 'STOREROOM' }, inventoryCount: 0 },
      { id: 'l-3', name: 'Boiler Shop', type: 'SHOP_FLOOR_AREA', active: true, parentId: null, parent: null, inventoryCount: 0 },
    ];
    show();
    await row('D-1');
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'l-1' } });
    expect(screen.queryByText('Boiler Shop', { selector: 'span.font-medium' })).not.toBeInTheDocument();
    // D-1 is taken out of Main Storeroom; the list reloads with no room holding anything.
    rows = rows.map((l) => (l.id === 'l-2' ? { ...l, parentId: null, parent: null } : l));
    fireEvent.click(within(await row('D-1')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Located in'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    expect(await screen.findByText('Boiler Shop', { selector: 'span.font-medium' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Room')).not.toBeInTheDocument();
  });
});

describe('Locations page: opened from the old Racks link', () => {
  it('opens on the racks, from ?type=RACK', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/locations') return LOCATIONS;
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [] };
      return [];
    });
    render(<MemoryRouter initialEntries={['/locations?type=RACK']}><ToastProvider><Locations /></ToastProvider></MemoryRouter>);
    expect(await screen.findByText('D-1')).toBeInTheDocument();
    expect(screen.getByLabelText('Type')).toHaveValue('RACK');
    expect(screen.queryByText('Main Storeroom')).not.toBeInTheDocument();
  });
});

describe('Locations page: the type filter follows the link', () => {
  it('applies a link followed while on the page, and puts a chosen type in the link', async () => {
    const { Link, useLocation } = await import('react-router-dom');
    const Where = () => <output aria-label="where">{useLocation().search}</output>;
    mockGet.mockReset().mockImplementation(async (path: string) => {
      if (path === '/locations') return LOCATIONS;
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [] };
      return [];
    });
    render(
      <MemoryRouter initialEntries={['/locations']}>
        <ToastProvider><Link to="/locations?type=RACK">Rack locations</Link><Where /><Locations /></ToastProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Main Storeroom')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Rack locations' }));
    expect(screen.getByLabelText('Type')).toHaveValue('RACK');
    expect(screen.queryByText('Main Storeroom')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'STOREROOM' } });
    expect(screen.getByLabelText('where')).toHaveTextContent('?type=STOREROOM');
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: '' } });
    expect(screen.getByLabelText('where')).toHaveTextContent(/^$/);
  });
});

// Feature 19 review (F19-3 to F19-9).
describe('Locations page: the Feature 19 findings', () => {
  const PLACES = [
    { id: 'ms', name: 'Main Storeroom', type: 'STOREROOM', active: true, parentId: null, parent: null, inventoryCount: 0, withinCount: 2, updatedAt: '2026-12-27T23:30:00Z' },
    { id: 'd1', name: 'Rack D-1', code: 'D-1', type: 'RACK', active: true, parentId: 'ms', parent: { id: 'ms', name: 'Main Storeroom', type: 'STOREROOM' }, inventoryCount: 1 },
    { id: 'd2', name: 'Rack D-2', code: 'D-2', type: 'RACK', active: true, parentId: 'ms', parent: { id: 'ms', name: 'Main Storeroom', type: 'STOREROOM' }, inventoryCount: 2 },
    { id: 'c1', name: 'Container C1', code: 'C1', type: 'CONTAINER', active: false, parentId: null, parent: null, inventoryCount: 0 },
  ];
  const show = (entry = '/locations', extra: (path: string) => unknown = () => undefined) => {
    mockGet.mockReset().mockImplementation(async (path: string) => {
      const answer = extra(path);
      if (answer !== undefined) return answer;
      if (path === '/locations') return PLACES;
      if (path.startsWith('/reports/inventory')) return { currency: 'ZAR', byLocation: [{ locationId: 'd1', inventoryValue: 720 }, { locationId: 'd2', inventoryValue: 1020 }] };
      return [];
    });
    mockPatch.mockReset().mockResolvedValue({});
    render(<MemoryRouter initialEntries={[entry]}><ToastProvider><Locations /><Where /></ToastProvider></MemoryRouter>);
  };
  /** The page's address, so a test can see a filter written into it. */
  function Where() {
    const at = useLocation();
    return <output aria-label="address">{at.pathname + at.search}</output>;
  }
  const address = () => decodeURIComponent(screen.getByLabelText('address').textContent ?? '').replace(/\+/g, ' ');
  const rowOf = async (name: string) => (await screen.findByText(name, { selector: 'span.font-medium' })).closest('tr')!;

  it('shows a room with what its racks hold, and its value with theirs (F19-4)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    const room = await rowOf('Main Storeroom');
    await waitFor(() => expect(within(room).getByText(/1\s?740,00/)).toBeInTheDocument());
    expect(within(room).getByText('with what is inside')).toBeInTheDocument();
  });

  it('lists what is on a room and its racks in its details, with a link to Stock (F19-4)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show('/locations', (path) => path === '/locations/ms' ? {
      ...PLACES[0], dependencyCounts: { locations: 2, goodsReceiptLines: 0, inventoryTransactions: 0, inventoryBalances: 0 },
      stock: [
        { materialId: 'm1', sku: 'FS-001', name: 'Hex bolts', unitOfMeasure: 'each', quantity: '120', heldForProject: null, locationId: 'd1', locationName: 'Rack D-1' },
        { materialId: 'm2', sku: 'PPE-010', name: 'Gloves', unitOfMeasure: 'pair', quantity: '12', heldForProject: null, locationId: 'd2', locationName: 'Rack D-2' },
      ],
    } : undefined);
    fireEvent.click(within(await rowOf('Main Storeroom')).getByRole('button', { name: 'View' }));
    expect(await screen.findByText('Nothing on it; 2 items with the locations inside it')).toBeInTheDocument();
    expect(screen.getByText('Hex bolts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See on Stock' })).toHaveAttribute('href', '/stock?room=ms');
  });

  it('marks the code optional (F19-5)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    await rowOf('Rack D-1');
    fireEvent.click(screen.getByRole('button', { name: 'Add location' }));
    expect(await screen.findByLabelText(/Location code/)).not.toBeRequired();
    expect(screen.getByText(/Optional\. A short, unique identifier/)).toBeInTheDocument();
  });

  it('takes the code off when it is emptied on an edit (F19-5)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    fireEvent.click(within(await rowOf('Rack D-1')).getByRole('button', { name: 'Edit' }));
    const code = await screen.findByLabelText(/Location code/);
    expect(code).toHaveValue('D-1');
    fireEvent.change(code, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save location' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/locations/d1', expect.objectContaining({ code: null })));
  });

  it('writes Search, Status and Room into the link as they change (F19-6)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    await rowOf('Rack D-1');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'D-2' } });
    await waitFor(() => expect(address()).toContain('q=D-2'));
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'ACTIVE' } });
    await waitFor(() => expect(address()).toContain('status=ACTIVE'));
    fireEvent.change(screen.getByLabelText('Room'), { target: { value: 'ms' } });
    await waitFor(() => expect(address()).toContain('room=ms'));
    expect(address()).toMatch(/q=D-2.*status=ACTIVE|status=ACTIVE.*q=D-2/);
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: '' } });
    await waitFor(() => expect(address()).not.toContain('status='));
  });

  it('counts a room stocked only through its racks as holding stock (F19-4)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    await rowOf('Main Storeroom');
    // Main Storeroom (through its racks), Rack D-1 and Rack D-2.
    const tile = screen.getByText('With inventory').closest('div.surface-card')!;
    expect(within(tile as HTMLElement).getByText('3')).toBeInTheDocument();
  });

  it('keeps Search, Status and Room in the link, so a reload keeps them (F19-6)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show('/locations?q=D-2&status=ACTIVE&room=ms');
    expect(await rowOf('Rack D-2')).toBeInTheDocument();
    expect(screen.queryByText('Rack D-1', { selector: 'span.font-medium' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveValue('ACTIVE');
    expect(screen.getByLabelText('Room')).toHaveValue('ms');
  });

  it('dates a change by the South African day, whatever the computer\'s time zone (F19-7)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show();
    expect(within(await rowOf('Main Storeroom')).getByText('28 Dec 2026')).toBeInTheDocument();
  });

  it('shows no stock figures, and reads no report, without the stock reports (F19-8)', async () => {
    signedIn.roles = ['HR'];
    show();
    await rowOf('Main Storeroom');
    expect(screen.queryByRole('columnheader', { name: 'Inventory' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Value' })).not.toBeInTheDocument();
    expect(screen.queryByText('With inventory')).not.toBeInTheDocument();
    expect(screen.getByText(/shown to those who see the stock reports/)).toBeInTheDocument();
    expect(mockGet).not.toHaveBeenCalledWith(expect.stringContaining('/reports/inventory'));
    signedIn.roles = ['STORE_CONTROLLER'];
  });

  it('links each thing in the way of a deactivation, and advises only on what is there (F19-9)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show('/locations', (path) => path === '/locations/d2/deactivation-check' ? { blockers: [
      { kind: 'STOCK', text: '12 pair of Gloves (PPE-010)', sku: 'PPE-010', materialId: 'm2', storesStock: true },
      { kind: 'STOCK', text: '4 m of Pipe (PRJ-1), held for project P-100', sku: 'PRJ-1', materialId: 'm9', storesStock: false },
      { kind: 'APPROVAL', text: '1 adjustment here waiting for approval' },
    ], advice: 'Issue, move or write off the stock and have the adjustments approved or rejected' } : undefined);
    fireEvent.click(within(await rowOf('Rack D-2')).getByRole('button', { name: 'Deactivate' }));
    expect(await screen.findByText('12 pair of Gloves (PPE-010)')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See stock' })).toHaveAttribute('href', '/stock?room=d2&q=PPE-010');
    expect(screen.getByRole('link', { name: 'Decide' })).toHaveAttribute('href', '/stock/write-offs');
    // Stock held for a project isn't on the Stock list: its link is the item's page.
    expect(screen.getByRole('link', { name: 'See item' })).toHaveAttribute('href', '/materials/m9');
    // The server's advice, as it says it.
    expect(screen.getByText('Issue, move or write off the stock and have the adjustments approved or rejected, then deactivate it.')).toBeInTheDocument();
  });

  it('closes the dialog when one of its links is followed, so the page it leads to can be used (F19-9)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    show('/locations', (path) => path === '/locations/ms/deactivation-check'
      ? { blockers: [{ kind: 'LOCATIONS', text: '2 active locations inside it' }], advice: 'Move the locations inside it out or deactivate them' }
      : undefined);
    fireEvent.click(within(await rowOf('Main Storeroom')).getByRole('button', { name: 'Deactivate' }));
    fireEvent.click(await screen.findByRole('link', { name: 'See them' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(address()).toBe('/locations?room=ms');
  });

  it('closes the delete dialog when the delete is refused, leaving the reason (F19-3)', async () => {
    signedIn.roles = ['STORE_CONTROLLER'];
    mockDel.mockReset().mockRejectedValue({ code: 'CONFLICT', message: 'This location cannot be deleted because other records use it (2 movements). Deactivate the location instead.' });
    show();
    fireEvent.click(within(await rowOf('Rack D-1')).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText(/other records use it \(2 movements\)/)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Delete Rack D-1?')).not.toBeInTheDocument());
  });
});
