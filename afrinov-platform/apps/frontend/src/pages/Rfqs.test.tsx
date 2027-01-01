// Requests for quotation on screen (RFQ roadmap, Phase 2): the list a buyer
// lands on, the form laid out like the RFQ sheet, and an RFQ's page with Send
// (closing four days later unless changed), the closing date and suppliers
// once sent, Cancel, and its Activity in plain words.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, mockPut, mockDownload, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockPut: vi.fn(), mockDownload: vi.fn(), auth: { roles: ['PROCUREMENT'] as string[] },
}));
// The PDF itself is tested in rfqDocument.test.ts; here, which copy is asked for.
vi.mock('../lib/rfqDocument', async (original) => ({ ...(await original<typeof import('../lib/rfqDocument')>()), downloadRfqDocument: mockDownload }));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, put: mockPut, del: vi.fn() },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { name: 'Buyer', roles: auth.roles } }) }));

const { Rfqs } = await import('./Rfqs');
const { RfqDetail } = await import('./RfqDetail');
const { NewRfq, EditRfq } = await import('./RfqForm');
const { ToastProvider } = await import('../components/Toast');
const { addDays, todayInSouthAfrica } = await import('../lib/rfq');
const today = todayInSouthAfrica;

const supplier = (id: string, name: string) => ({ id, name, active: true, currency: 'ZAR', contactEmail: `${id}@example.co.za` });
const SUPPLIERS = [supplier('s-1', 'EMV Africa'), supplier('s-2', 'Macsteel'), supplier('s-3', 'Hydac')];
const asked = (id: string, extra: Record<string, unknown> = {}) => ({ supplierId: id, quotedAt: null, declined: false, supplier: SUPPLIERS.find((s) => s.id === id), ...extra });
const line = { id: 'l-1', lineNo: 1, materialId: 'm-1', quantity: '4.37', material: { sku: 'WHEEL-SS', name: 'Overhead rail wheel', unitOfMeasure: 'LOTS' } };
const rfq = (id: string, number: string, status: string, extra: Record<string, unknown> = {}) => ({
  id, number, status, closed: false, projectNumber: 'AFRI-1325', project: { projectNumber: 'AFRI-1325', name: 'Door rails' },
  description: 'Door rails', notes: null, penaltiesApply: false, issuedAt: null, closingDate: null, createdAt: '2026-10-28T08:00:00Z',
  createdBy: { id: 'u-1', name: 'Buyer' }, lines: [line], suppliers: [asked('s-1'), asked('s-2')], ...extra,
});
const DRAFT = rfq('r-d', 'AFRI-02A-1325-02-01', 'DRAFT');
const SENT = rfq('r-s', 'AFRI-02A-1325-02-02', 'SENT', {
  issuedAt: '2026-10-28T00:00:00.000Z', closingDate: '2026-11-01T00:00:00.000Z', suppliers: [asked('s-1', { quotedAt: '2026-10-29T00:00:00.000Z' }), asked('s-2')],
});
const CLOSED = rfq('r-c', 'RFQ-0003', 'SENT', { projectNumber: null, project: null, description: 'Round bars', closed: true, issuedAt: '2026-10-01T00:00:00.000Z', closingDate: '2026-10-05T00:00:00.000Z' });
const AWARDED = rfq('r-a', 'RFQ-0004', 'AWARDED', { projectNumber: null, project: null });
const RFQS = [DRAFT, SENT, CLOSED, AWARDED];
let history: unknown[] = [];

beforeEach(() => {
  auth.roles = ['PROCUREMENT'];
  history = [];
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path === '/rfqs') return RFQS;
    if (path.endsWith('/history')) return history;
    const found = RFQS.find((r) => path === `/rfqs/${r.id}`);
    if (found) return found;
    if (path === '/suppliers') return SUPPLIERS;
    if (path.startsWith('/settings/values')) return { 'general.companyName': 'Afrinov', 'purchaseOrders.rfqInstructions': 'Fill in the prices.', 'purchaseOrders.rfqQuoteEmail': 'quotes@afrinov.co.za' };
    if (path === '/materials') return [
      { id: 'm-1', sku: 'WHEEL-SS', name: 'Overhead rail wheel', category: 'PROJECT_MATERIAL', unitOfMeasure: 'LOTS', requiredStock: '0', active: true, projectNumber: 'AFRI-1325', project: { projectNumber: 'AFRI-1325', status: 'ACTIVE' } },
      { id: 'm-old', sku: 'OLD-PIN', name: 'Clevis pin (old)', category: 'PROJECT_MATERIAL', unitOfMeasure: 'PC', requiredStock: '0', active: false, projectNumber: 'AFRI-1325', project: { projectNumber: 'AFRI-1325', status: 'ACTIVE' } },
    ];
    if (path.startsWith('/projects')) return [{ projectNumber: 'AFRI-1325', name: 'Door rails', status: 'ACTIVE' }];
    return [];
  });
  mockPost.mockReset().mockImplementation(async (path: string) => (path === '/rfqs' ? DRAFT : SENT));
  mockPatch.mockReset().mockResolvedValue(SENT);
  mockPut.mockReset().mockResolvedValue(SENT);
  mockDownload.mockReset().mockResolvedValue(undefined);
});

const appAt = (url: string) => render(
  <MemoryRouter initialEntries={[url]}>
    <ToastProvider>
      <Routes>
        <Route path="/rfqs" element={<Rfqs />} />
        <Route path="/rfqs/new" element={<NewRfq />} />
        <Route path="/rfqs/:id" element={<RfqDetail />} />
        <Route path="/rfqs/:id/edit" element={<EditRfq />} />
      </Routes>
    </ToastProvider>
  </MemoryRouter>,
);

/** Chooses the RFQ's project once its option has loaded: a line offers items only after it (ADR-046). */
async function chooseProject(project = 'AFRI-1325') {
  const field = await screen.findByLabelText('Project');
  await within(field).findByRole('option', { name: new RegExp(`^${project}`) });
  fireEvent.change(field, { target: { value: project } });
}

describe('Requests for quotation list', () => {
  it('opens on the drafts and the RFQs out with suppliers, showing a closed one as Closed', async () => {
    appAt('/rfqs');
    const table = await screen.findByRole('table', { name: 'Requests for quotation' });
    await within(table).findByText('AFRI-02A-1325-02-01');
    expect(within(table).getByText('AFRI-02A-1325-02-02')).toBeInTheDocument();
    expect(within(table).getByText('RFQ-0003')).toBeInTheDocument();
    expect(within(table).queryByText('RFQ-0004')).not.toBeInTheDocument();
    // One of two suppliers has quoted on the sent RFQ.
    expect(within(table).getByText('1 of 2')).toBeInTheDocument();
    expect(within(table).getByText('Closed')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: '' } });
    expect(await within(table).findByText('RFQ-0004')).toBeInTheDocument();
  });

  it('offers New RFQ to buyers only', async () => {
    appAt('/rfqs');
    expect(await screen.findByRole('link', { name: /New RFQ/ })).toHaveAttribute('href', '/rfqs/new');
  });

  it.each(['APPROVER', 'STORE_CONTROLLER'])('lets a %s look, with nothing to raise, send, edit or cancel', async (role) => {
    auth.roles = [role];
    const { unmount } = appAt('/rfqs');
    await screen.findByRole('table', { name: 'Requests for quotation' });
    expect(screen.queryByRole('link', { name: /New RFQ/ })).not.toBeInTheDocument();
    unmount();
    appAt('/rfqs/r-d');
    await screen.findByRole('heading', { name: 'AFRI-02A-1325-02-01' });
    for (const name of ['Send to suppliers', 'Edit', 'Cancel RFQ']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });

  it('keeps New RFQ from someone who may not raise one', async () => {
    auth.roles = ['APPROVER'];
    appAt('/rfqs/new');
    expect(await screen.findByText(/raise requests for quotation/)).toBeInTheDocument();
    // A store controller can't raise one either.
    expect(screen.getByText(/Ask a buyer in Procurement or an administrator/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save draft' })).not.toBeInTheDocument();
  });
});

describe('New request for quotation', () => {
  it("saves a draft with its lines and suppliers, leaving the description to the project's name", async () => {
    appAt('/rfqs/new');
    await screen.findByRole('heading', { name: 'New request for quotation' });
    fireEvent.change(await screen.findByLabelText('Project'), { target: { value: 'AFRI-1325' } });
    fireEvent.change(await screen.findByLabelText('Line 1 item'), { target: { value: 'm-1' } });
    expect(screen.getByLabelText('Line 1 units')).toHaveTextContent('LOTS');
    fireEvent.change(screen.getByLabelText('Line 1 quantity'), { target: { value: '4.37' } });
    fireEvent.change(await screen.findByLabelText('Add a supplier to ask'), { target: { value: 's-1' } });
    fireEvent.change(screen.getByLabelText('Add a supplier to ask'), { target: { value: 's-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/rfqs', expect.objectContaining({
      projectNumber: 'AFRI-1325', description: undefined, lines: [{ materialId: 'm-1', quantity: 4.37 }], supplierIds: ['s-1', 's-3'],
    }), expect.objectContaining({ idempotencyKey: expect.any(String) })));
    await screen.findByRole('heading', { name: 'AFRI-02A-1325-02-01' });
  });

  // Stores ordering roadmap: an RFQ is for one project's material.
  it('needs its project before it saves', async () => {
    appAt('/rfqs/new');
    await screen.findByRole('heading', { name: 'New request for quotation' });
    expect(within(await screen.findByLabelText('Project')).queryByRole('option', { name: /No project/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Choose the project this RFQ is for.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  // Project on the Order Roadmap, Phase 2: the RFQ says which project its material is for.
  // ADR-046: a line offers the RFQ's project's items, then those with no project, never another project's.
  it('waits for the project, then offers its items and those with no project yet', async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/materials' ? [
      ...(await base(path)) as unknown[],
      { id: 'm-plain', sku: 'PLATE-10MM', name: 'Plate', category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', requiredStock: '0', active: true, projectNumber: null, project: null },
      { id: 'm-other', sku: '1402-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', requiredStock: '0', active: true, projectNumber: '1402', project: { projectNumber: '1402', status: 'ACTIVE' } },
    ] : base(path)));
    appAt('/rfqs/new');
    const select = await screen.findByLabelText('Line 1 item');
    expect(select).toBeDisabled();
    expect(within(select).getByRole('option', { name: 'Choose the project first' })).toBeInTheDocument();
    await chooseProject();
    expect(select).toBeEnabled();
    await within(select).findByRole('option', { name: /WHEEL-SS/ });
    expect(within(select).getByRole('group', { name: 'For AFRI-1325' })).toContainElement(within(select).getByRole('option', { name: /WHEEL-SS/ }));
    expect(within(select).getByRole('group', { name: 'No project yet' })).toContainElement(within(select).getByRole('option', { name: /PLATE-10MM/ }));
    expect(within(select).queryByRole('option', { name: /1402-PIPE/ })).not.toBeInTheDocument();
  });

  // Cubic, PR #207: another project's item stays listed on the line that holds it, and only there.
  it("keeps another project's item on the line that holds it after the project changes, and on no other line", async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/materials') return [
        ...(await base(path)) as unknown[],
        { id: 'm-other', sku: '1402-PIPE', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', requiredStock: '0', active: true, projectNumber: '1402', project: { projectNumber: '1402', status: 'ACTIVE' } },
      ];
      if (path.startsWith('/projects')) return [{ projectNumber: 'AFRI-1325', name: 'Door rails', status: 'ACTIVE' }, { projectNumber: '1402', name: 'Boiler', status: 'ACTIVE' }];
      return base(path);
    });
    appAt('/rfqs/new');
    await chooseProject('1402');
    const line1 = await screen.findByLabelText('Line 1 item');
    await within(line1).findByRole('option', { name: /1402-PIPE/ });
    fireEvent.change(line1, { target: { value: 'm-other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'AFRI-1325' } });

    expect(within(line1).getByRole('group', { name: 'Another project’s, on a line already' })).toContainElement(within(line1).getByRole('option', { name: /1402-PIPE/ }));
    expect(within(screen.getByLabelText('Line 2 item')).queryByRole('option', { name: /1402-PIPE/ })).not.toBeInTheDocument();
    // Once the line takes another item, the old project's is no longer offered.
    fireEvent.change(line1, { target: { value: 'm-1' } });
    expect(within(line1).queryByRole('option', { name: /1402-PIPE/ })).not.toBeInTheDocument();
  });

  it("doesn't offer inactive items, which the server would refuse", async () => {
    appAt('/rfqs/new');
    await chooseProject();
    const select = await screen.findByLabelText('Line 1 item');
    await within(select).findByRole('option', { name: /WHEEL-SS/ });
    expect(within(select).queryByRole('option', { name: /OLD-PIN/ })).not.toBeInTheDocument();
  });

  it('names the line as it is numbered on screen when one above it was left empty', async () => {
    appAt('/rfqs/new');
    await chooseProject();
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    fireEvent.change(screen.getByLabelText('Line 2 quantity'), { target: { value: '3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/^Line 2 needs an item/)).toBeInTheDocument();
  });

  it('is not saved by Enter in a field', async () => {
    appAt('/rfqs/new');
    await chooseProject();
    await within(screen.getByLabelText('Line 1 item')).findByRole('option', { name: /WHEEL-SS/ });
    fireEvent.change(screen.getByLabelText('Line 1 item'), { target: { value: 'm-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 quantity'), { target: { value: '2' } });
    const user = userEvent.setup();
    for (const field of ['Description', 'Line 1 quantity']) await user.type(screen.getByLabelText(field), '{Enter}');
    expect(mockPost).not.toHaveBeenCalled();
  });

  // The test setup's address has no origin, so a link would read as another site's: one that matches the links.
  const at = (pathname: string) => Object.assign(window.location, { href: `${new URL(document.baseURI).origin}${pathname}`, origin: new URL(document.baseURI).origin, pathname, search: '' });

  /** Whether closing or reloading the tab would bring up the browser's own warning. */
  const closingWarns = () => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };

  it('asks before leaving loses what was typed, and not when nothing was', async () => {
    at('/rfqs/new');
    appAt('/rfqs/new');
    await screen.findByRole('heading', { name: 'New request for quotation' });
    // An empty line added is nothing to lose.
    fireEvent.click(screen.getByRole('button', { name: 'Add line' }));
    expect(closingWarns()).toBe(false);
    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: 'Cut to size' } });
    expect(closingWarns()).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    const ask = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Remarks')).toHaveValue('Cut to size');

    fireEvent.change(screen.getByLabelText('Remarks'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    await screen.findByRole('table', { name: 'Requests for quotation' });
  });

  it('leaves an edited draft once told to, without saving it', async () => {
    at('/rfqs/r-d/edit');
    appAt('/rfqs/r-d/edit');
    fireEvent.change(await screen.findByLabelText('Line 1 quantity'), { target: { value: '9' } });
    fireEvent.click(screen.getByRole('link', { name: 'Cancel' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Leave' }));
    await screen.findByRole('button', { name: 'Send to suppliers' });
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('can still be left when the suppliers fail to load after something was typed', async () => {
    at('/rfqs/new');
    const base = mockGet.getMockImplementation()!;
    let fail!: (e: unknown) => void;
    mockGet.mockImplementation((path: string) => (path === '/suppliers' ? new Promise((_, reject) => { fail = reject; }) : base(path)));
    render(
      <MemoryRouter initialEntries={['/rfqs/new']}>
        <ToastProvider>
          <Link to="/rfqs">The menu</Link>
          <Routes><Route path="/rfqs" element={<Rfqs />} /><Route path="/rfqs/new" element={<NewRfq />} /></Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByLabelText('Remarks'), { target: { value: 'Cut to size' } });
    fail({ code: 'FORBIDDEN', message: 'No', status: 403 });
    await waitFor(() => expect(screen.queryByLabelText('Remarks')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('link', { name: 'The menu' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Leave without saving?' })).getByRole('button', { name: 'Leave' }));
    await screen.findByRole('table', { name: 'Requests for quotation' });
  });

  it('warns while a new item is half typed on an unchanged draft, and not once its drawer is closed', async () => {
    at('/rfqs/r-d/edit');
    appAt('/rfqs/r-d/edit');
    const item = await screen.findByLabelText('Line 1 item');
    fireEvent.change(item, { target: { value: '__new_item__' } });
    const drawer = await screen.findByRole('dialog', { name: 'New item' });
    expect(closingWarns()).toBe(false);
    fireEvent.change(within(drawer).getByPlaceholderText('e.g. PIPE-150NB'), { target: { value: 'PL-20' } });
    expect(closingWarns()).toBe(true);
    fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New item' })).not.toBeInTheDocument());
    expect(closingWarns()).toBe(false);
  });

  it('refuses a quantity finer than the 4 decimal places kept, before saving', async () => {
    appAt('/rfqs/new');
    await chooseProject();
    await within(screen.getByLabelText('Line 1 item')).findByRole('option', { name: /WHEEL-SS/ });
    fireEvent.change(screen.getByLabelText('Line 1 item'), { target: { value: 'm-1' } });
    fireEvent.change(screen.getByLabelText('Line 1 quantity'), { target: { value: '0.00001' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/at most 4 decimal places/)).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('sends Edit on a sent RFQ back to its page, where its closing date and suppliers change', async () => {
    appAt('/rfqs/r-s/edit');
    expect(await screen.findByText('Only a draft is edited here')).toBeInTheDocument();
  });
});

describe('An RFQ’s page', () => {
  it('lets a buyer recommend a quote for Sales to cost from, without awarding it', async () => {
    appAt('/rfqs/r-s');
    const suppliers = await screen.findByRole('table', { name: 'Suppliers asked' });
    // Only a supplier who has quoted can be recommended.
    expect(within(suppliers).getAllByRole('button', { name: /^Recommend for costing/ })).toHaveLength(1);
    fireEvent.click(within(suppliers).getByRole('button', { name: /^Recommend for costing/ }));
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/rfqs/r-s/recommended-quote', { supplierId: 's-1' }));
  });

  it('shows the recommended quote, and lets the buyer take the recommendation off', async () => {
    const recommended = { ...SENT, recommendedSupplierId: 's-1' };
    mockGet.mockImplementation(async (path: string) => (path === '/rfqs/r-s' ? recommended : path.endsWith('/history') ? [] : path === '/suppliers' ? SUPPLIERS : []));
    appAt('/rfqs/r-s');
    const suppliers = await screen.findByRole('table', { name: 'Suppliers asked' });
    expect(within(suppliers).getByText('Recommended for costing')).toBeInTheDocument();
    fireEvent.click(within(suppliers).getByRole('button', { name: /^Take off the recommendation/ }));
    await waitFor(() => expect(mockPut).toHaveBeenCalledWith('/rfqs/r-s/recommended-quote', { supplierId: null }));
  });

  it('sends a draft, closing four days from today unless changed', async () => {
    appAt('/rfqs/r-d');
    fireEvent.click(await screen.findByRole('button', { name: 'Send to suppliers' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('EMV Africa')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Closing date')).toHaveValue(addDays(today(), 4));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/rfqs/r-d/send', { closingDate: addDays(today(), 4) }));
  });

  it("won't send without a supplier to ask", async () => {
    const lonely = rfq('r-d', 'AFRI-02A-1325-02-01', 'DRAFT', { suppliers: [] });
    mockGet.mockImplementation(async (path: string) => (path === '/rfqs/r-d' ? lonely : []));
    appAt('/rfqs/r-d');
    fireEvent.click(await screen.findByRole('button', { name: 'Send to suppliers' }));
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Send' })).toBeDisabled();
  });

  it('once sent, offers the closing date and more suppliers instead of Edit, and shows who has quoted', async () => {
    appAt('/rfqs/r-s');
    await screen.findByRole('heading', { name: 'AFRI-02A-1325-02-02' });
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    const suppliers = screen.getByRole('table', { name: 'Suppliers asked' });
    expect(within(suppliers).getByText('Quoted')).toBeInTheDocument();
    expect(within(suppliers).getByText('Awaiting quote')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Closing date & suppliers/ }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Closing date'), { target: { value: '2026-11-06' } });
    fireEvent.change(await within(dialog).findByLabelText('Also ask'), { target: { value: 's-3' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/rfqs/r-s', { closingDate: '2026-11-06', supplierIds: ['s-1', 's-2', 's-3'] }));
  });

  it('cancels with a reason only', async () => {
    appAt('/rfqs/r-s');
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel RFQ' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Cancel RFQ' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Client postponed the job' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/rfqs/r-s/cancel', { reason: 'Client postponed the job' }));
  });

  it("downloads each supplier's own copy, with the RFQ wording from Settings", async () => {
    appAt('/rfqs/r-s');
    fireEvent.click(await screen.findByRole('button', { name: 'Download PDF for Macsteel' }));
    await waitFor(() => expect(mockDownload).toHaveBeenCalledWith(
      expect.objectContaining({ number: 'AFRI-02A-1325-02-02' }),
      expect.objectContaining({ supplierId: 's-2' }),
      { name: 'Afrinov', instructions: 'Fill in the prices.', quoteEmail: 'quotes@afrinov.co.za' },
    ));
    expect(mockGet).toHaveBeenCalledWith('/settings/values?keys=general.companyName,purchaseOrders.rfqInstructions,purchaseOrders.rfqQuoteEmail');
  });

  it('warns when a sent RFQ is past its closing date', async () => {
    appAt('/rfqs/r-c');
    expect(await screen.findByText(/^Closed on/)).toBeInTheDocument();
  });

  it('tells its Activity in plain words, with who did each thing', async () => {
    history = [
      { id: 'h-3', action: 'UPDATE', actorId: 'u-1', actorName: 'Buyer', before: { closingDate: '2026-11-01', supplierIds: ['s-1', 's-2'] }, after: { closingDate: '2026-11-06', supplierIds: ['s-1', 's-2', 's-3'] }, createdAt: '2026-10-29T09:00:00Z' },
      { id: 'h-2', action: 'RFQ_SEND', actorId: 'u-1', actorName: 'Buyer', before: { status: 'DRAFT' }, after: { status: 'SENT', closingDate: '2026-11-01', supplierIds: ['s-1', 's-2'] }, createdAt: '2026-10-28T09:00:00Z' },
      { id: 'h-1', action: 'CREATE', actorId: null, actorName: null, before: null, after: { number: 'AFRI-02A-1325-02-02' }, createdAt: '2026-10-28T08:00:00Z' },
    ];
    appAt('/rfqs/r-s');
    expect(await screen.findByText('Sent to 2 suppliers, closing 01 Nov 2026')).toBeInTheDocument();
    expect(screen.getByText('Closing date moved to 06 Nov 2026; asked s-3')).toBeInTheDocument();
    expect(screen.getByText('Request for quotation raised as AFRI-02A-1325-02-02')).toBeInTheDocument();
  });
});
