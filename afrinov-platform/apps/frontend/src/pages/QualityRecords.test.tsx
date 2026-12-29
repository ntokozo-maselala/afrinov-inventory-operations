// ADR-051: a project's quality records. NCRs, concessions, technical queries,
// the Certificate of Conformance and filed documents, each with its form, its
// files and what each role may do with it next.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { today } from '../lib/dates';

const { mockGet, mockPost, mockPatch, mockDel, mockUpload, mockSigned, mockDownload, mockFetchFile, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn(), mockUpload: vi.fn(), mockSigned: vi.fn(), mockDownload: vi.fn(), mockFetchFile: vi.fn(),
  auth: { id: 'u-qe', roles: ['QUALITY_ENGINEER'] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: mockDel },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../api/qualityFile', () => ({ uploadQualityFile: mockUpload, fetchQualityFile: mockFetchFile, uploadRecordSignedCopy: mockSigned, downloadFrom: mockDownload }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: auth.id, name: 'M. Khoza', roles: auth.roles } }) }));

const { RecordsPanel, RecordDialog, NewQualityRecord, earliestInspection } = await import('./QualityRecords');
const { ToastProvider } = await import('../components/Toast');
const { recordActions, kindsRaisedBy } = await import('../lib/qualityRecords');

const steps = [{ id: 's-1', number: '1.1', description: 'Approval of Drawings' }, { id: 's-3', number: '3.1', description: 'Release to Client' }];
const record = (extra: Record<string, unknown> = {}) => ({
  id: 'r-1', projectNumber: 'AFRI-1404', kind: 'CONCESSION', number: 'CR-1404-001', status: 'PENDING', title: 'Hole distance 8 mm to 7 mm',
  step: null, section: null, documentRevision: null,
  fields: { changes: ['DESIGN'], deviation: 'Hole distance from top changed from 8 mm to 7 mm', reason: 'To align the manifold and nozzles', effect: 'None', affects: [] },
  createdBy: { id: 'u-wm', name: 'D. Mokoena' }, createdAt: '2026-09-25T08:00:00.000Z', updatedAt: '2026-09-25T08:00:00.000Z',
  files: [], events: [{ id: 'e-1', action: 'RAISE', actor: { id: 'u-wm', name: 'D. Mokoena' }, at: '2026-09-25T08:00:00.000Z', note: null, data: null }],
  ...extra,
});
let current: ReturnType<typeof record>;
/** A handwritten sheet of a pressure test, as its record lists it (ADR-084). */
const handwritten = (id: string, fileName: string) => ({ id, fileName, contentType: 'application/pdf', size: 9, uploadedAt: '2026-10-28T10:00:00.000Z', signedCopy: true, uploadedBy: { id: 'u-qe', name: 'M. Khoza' } });
const planFigures = { stages: [{ steps }], client: 'Northam Platinum', clientOrderNumber: '4500606170', item: 'Hot Air Distribution Outlet Manifold', quantity: '90', drawingNumber: 'AFRI-05CB-032-D002' };
let plansNow: { approved: typeof planFigures | null; draft: typeof planFigures | null };

/** Where the page went after it: the plan page's address, with its query. */
function Landed() {
  const l = useLocation();
  return <p>Landed on {l.pathname}{l.search}</p>;
}

/** The records panel and the new record page, routed as in the app. */
function renderRoutes(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ToastProvider>
        <Routes>
          <Route path="/quality/:projectNumber/records/new" element={<NewQualityRecord />} />
          <Route path="/panel" element={<RecordsPanel projectNumber="AFRI-1404" closed={false} />} />
          <Route path="/quality/:projectNumber" element={<Landed />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

function renderDialog() {
  render(<MemoryRouter><ToastProvider><RecordDialog recordId="r-1" onClose={() => undefined} onChanged={() => undefined} /></ToastProvider></MemoryRouter>);
}

const SECTIONS_LIST = [
  { code: 'DRAWING', label: 'Drawings', position: 1, active: true }, { code: 'MATERIAL_CERTIFICATE', label: 'Material certificates', position: 2, active: true },
  { code: 'PICKLING', label: 'Pickling and passivation', position: 3, active: false }, { code: 'HARDNESS', label: 'Hardness reports', position: 4, active: false },
  { code: 'OTHER', label: 'Other', position: 11, active: true },
];

beforeEach(() => {
  auth.id = 'u-qe';
  auth.roles = ['QUALITY_ENGINEER'];
  current = record();
  plansNow = { approved: planFigures, draft: null };
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/quality-records/')) return current;
    if (path === '/projects/AFRI-1404/quality-plans') return plansNow;
    if (path === '/projects/AFRI-1404/quality-records?kind=COC') return [];
    if (path === '/projects/AFRI-1404/data-pack-index') return { signed: { revision: 0, items: [{ key: 'k-i', name: 'Index', fixed: 'INDEX' }, { key: 'k-q', name: 'QCP – Quality Control Plan', fixed: 'QCP' }, { key: 'k-p', name: 'Pickle and passivate', fixed: null, applicable: true, defaultSection: 'PICKLING' }, { key: 'k-w', name: 'Welder Qualifications', fixed: null, applicable: false, defaultSection: 'WELDING' }] }, draft: null };
    if (path === '/quality-document-sections') return SECTIONS_LIST;
    if (path.startsWith('/projects/AFRI-1404/quality-records')) return [{ id: 'r-1', kind: 'NCR', number: 'NCR-1404-001', status: 'OPEN', title: 'Hole distance', section: null, documentRevision: null, step: { number: '3.1', description: 'Release to Client' }, stepId: 's-3', files: 2, createdAt: '', updatedAt: '' }];
    return [];
  });
  mockPost.mockReset().mockResolvedValue({ id: 'r-2', number: 'DOC-1404-001', kind: 'DOCUMENT' });
  mockDel.mockReset().mockResolvedValue({});
  mockPatch.mockReset().mockResolvedValue({});
  mockUpload.mockReset().mockResolvedValue({ id: 'f-1' });
  mockSigned.mockReset().mockResolvedValue({ id: 'f-9', signedCopy: true });
  mockDownload.mockReset().mockResolvedValue(undefined);
});

describe('who may do what with a record', () => {
  it('approves a concession on screen row by row, and a COC is the Quality Engineer\'s (ADR-062)', () => {
    const r = record() as never;
    const at = '2026-12-02T08:00:00.000Z';
    // A Quality Engineer gives Quality or Engineering; the raiser (the Workshop Manager here) the requester row.
    expect(recordActions(r, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: false, approveRows: ['QUALITY', 'ENGINEERING'], rejectAs: 'QUALITY' });
    expect(recordActions(r, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ approveRows: ['REQUESTER'], rejectAs: 'RELEASE' });
    expect(recordActions(r, { id: 'u-x', roles: ['ADMIN'] })).toMatchObject({ approveRows: [], rejectAs: null });
    // Engineering is a second Quality Engineer; the release waits for the other three.
    const quality = record({ fields: { approvals: { QUALITY: { byId: 'u-qe', by: 'Q. Engineer', at } } } }) as never;
    expect(recordActions(quality, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] }).approveRows).toEqual([]);
    expect(recordActions(quality, { id: 'u-qe2', roles: ['QUALITY_ENGINEER'] }).approveRows).toEqual(['ENGINEERING']);
    const three = record({ fields: { approvals: { QUALITY: { byId: 'a', by: 'A', at }, ENGINEERING: { byId: 'b', by: 'B', at }, REQUESTER: { byId: 'u-wm', by: 'D. Mokoena', at } } } }) as never;
    expect(recordActions(three, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] }).approveRows).toEqual(['RELEASE']);
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).not.toContain('COC');
    expect(kindsRaisedBy({ roles: ['QUALITY_ENGINEER'] })).toContain('COC');
    // ADR-069: a concession request is raised by the Quality Engineer, not the Workshop Manager.
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).not.toContain('CONCESSION');
    expect(kindsRaisedBy({ roles: ['QUALITY_ENGINEER'] })).toContain('CONCESSION');
    // ADR-070: either requests an inspection.
    expect(kindsRaisedBy({ roles: ['QUALITY_ENGINEER'] })).toContain('INSPECTION_REQUEST');
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).toContain('INSPECTION_REQUEST');
    expect(kindsRaisedBy({ roles: ['DIRECTOR'] })).toEqual([]);
  });

  it('measures an inspection report on screen, and closes one signed on paper before only from its scan (ADR-064)', () => {
    const report = record({ kind: 'INSPECTION_REPORT', status: 'OPEN', fields: {} }) as never;
    const signed = record({ kind: 'INSPECTION_REPORT', status: 'OPEN', fields: {}, files: [{ id: 'f-9', signedCopy: true }] }) as never;
    // ADR-063: the Workshop Manager requests the inspection, the Quality Engineer prepares the report.
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).toContain('INSPECTION_REQUEST');
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).not.toContain('INSPECTION_REPORT');
    expect(kindsRaisedBy({ roles: ['QUALITY_ENGINEER'] })).toContain('INSPECTION_REPORT');
    expect(recordActions(report, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: false, measure: true, closeReport: false });
    expect(recordActions(report, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ measure: false });
    expect(recordActions(signed, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ closeReport: true, measure: false });
    // Submitted: a Quality Engineer reviews, then the Workshop Manager approves; whoever signs next may send it back.
    const at = '2026-11-28T08:00:00.000Z';
    const submitted = record({ kind: 'INSPECTION_REPORT', status: 'PENDING', fields: { variant: 'INTERNAL', signatures: { CREATED: { byId: 'u-qe', by: 'Q', at } } } }) as never;
    const reviewed = record({ kind: 'INSPECTION_REPORT', status: 'PENDING', fields: { variant: 'INTERNAL', signatures: { CREATED: { byId: 'u-qe', by: 'Q', at }, REVIEWED: { byId: 'u-qe', by: 'Q', at } } } }) as never;
    expect(recordActions(submitted, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ review: true, approveReport: false, sendBack: true, measure: false });
    expect(recordActions(submitted, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ review: false, approveReport: false });
    expect(recordActions(reviewed, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ approveReport: true, sendBack: true });
    expect(recordActions(reviewed, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ review: false, sendBack: false });
    expect(recordActions(record({ kind: 'COC', status: 'ISSUED', fields: {} }) as never, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: true });
    expect(recordActions(record({ kind: 'NCR', status: 'OPEN', fields: {} }) as never, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: false, uploadSigned: false });
  });

  it('prepares a report from an open request once, and keeps the request while its report stands (ADR-063)', () => {
    const request = record({ kind: 'INSPECTION_REQUEST', status: 'OPEN', fields: {}, inspectionReports: [] }) as never;
    const prepared = record({ kind: 'INSPECTION_REQUEST', status: 'OPEN', fields: {}, inspectionReports: [{ id: 'r-9', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN' }] }) as never;
    const withdrawn = record({ kind: 'INSPECTION_REQUEST', status: 'OPEN', fields: {}, inspectionReports: [{ id: 'r-9', number: 'AFRI-02A-1404-06-05-07-01', status: 'WITHDRAWN' }] }) as never;
    expect(recordActions(request, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ prepareReport: true, print: true, uploadSigned: false });
    expect(recordActions(request, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ prepareReport: false, withdraw: true });
    expect(recordActions(prepared, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ prepareReport: false, withdraw: false });
    expect(recordActions(withdrawn, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ prepareReport: true });
  });
});

describe("A project's records", () => {
  it('lists them with their step, files and status', async () => {
    render(<MemoryRouter><ToastProvider><RecordsPanel projectNumber="AFRI-1404" closed={false} /></ToastProvider></MemoryRouter>);
    const row = (await screen.findByText('NCR-1404-001')).closest('tr')!;
    expect(within(row).getByText('3.1')).toBeInTheDocument();
    expect(within(row).getByText('2')).toBeInTheDocument();
    expect(within(row).getByText('Open')).toBeInTheDocument();
  });

  it('files a document on the new record page, then opens it on the Records tab', async () => {
    renderRoutes('/panel');
    fireEvent.click(await screen.findByRole('button', { name: 'New record' }));
    expect(await screen.findByRole('heading', { name: 'New record' })).toBeInTheDocument();
    const dialog = await screen.findByRole('form', { name: 'New record' });
    fireEvent.change(within(dialog).getByLabelText(/^Kind/), { target: { value: 'DOCUMENT' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'File document' }));
    // ADR-080: the project has an index, so the document is filed under one of its items open to records.
    expect(await within(dialog).findByText('Choose the data pack index item the document is filed under.')).toBeInTheDocument();
    const item = within(dialog).getByLabelText(/^Data pack index item/);
    expect(within(item).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'Pickle and passivate', 'Add an item to the index…']);
    expect(within(dialog).queryByLabelText(/Data pack section/)).not.toBeInTheDocument();
    fireEvent.change(item, { target: { value: 'k-p' } });
    expect(await within(dialog).findByText('Goes in the data pack under this item, in Pickling and passivation.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/What it is/), { target: { value: 'Mill certificate, 65NB pipe' } });
    fireEvent.change(within(dialog).getByLabelText(/QCP step it concerns/), { target: { value: 's-1' } });
    const file = new File(['%PDF-1.4'], 'mill.pdf', { type: 'application/pdf' });
    fireEvent.change(within(dialog).getByLabelText(/^Files/), { target: { files: [file] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'File document' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'DOCUMENT', indexItemKey: 'k-p', title: 'Mill certificate, 65NB pipe', stepId: 's-1',
    }), { idempotencyKey: expect.any(String) }));
    expect(mockPost.mock.calls[0]![1]).not.toHaveProperty('section');
    await waitFor(() => expect(mockUpload).toHaveBeenCalledWith('r-2', file));
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records&record=r-2')).toBeInTheDocument();
  });

  it('files a document in a section before the project has an index, adding one not on the list (ADR-080)', async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1404/data-pack-index' ? { signed: null, draft: null } : base(path)));
    renderRoutes('/quality/AFRI-1404/records/new?kind=DOCUMENT');
    const dialog = await screen.findByRole('form', { name: 'New record' });
    const section = await within(dialog).findByLabelText(/^Data pack section/);
    await waitFor(() => expect(within(section).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'Drawings', 'Material certificates', 'Other', 'Add a section…']));
    expect(within(dialog).queryByLabelText(/^Data pack index item/)).not.toBeInTheDocument();
    fireEvent.change(section, { target: { value: '__add__' } });
    // A name like one on the list is shown before it is added: here a retired one, to be restored instead.
    fireEvent.change(within(dialog).getByLabelText(/^New section/), { target: { value: 'Hardness report' } });
    expect(within(dialog).getByText('Hardness reports (retired: the Quality Engineer can restore it)')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^New section/), { target: { value: 'Material certs' } });
    expect(within(dialog).getByRole('button', { name: 'Use Material certificates' })).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^New section/), { target: { value: 'Coating reports' } });
    mockPost.mockResolvedValueOnce({ code: 'COATING_REPORTS', label: 'Coating reports', position: 5, active: true });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-document-sections', { label: 'Coating reports' }, { idempotencyKey: expect.any(String) }));
    fireEvent.change(within(dialog).getByLabelText(/What it is/), { target: { value: 'DFT readings' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'File document' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({ kind: 'DOCUMENT', section: 'COATING_REPORTS', title: 'DFT readings' }), { idempotencyKey: expect.any(String) }));
  });

  it('prepares a dimensional inspection report from a request, its parts the request\'s items (ADR-063)', async () => {
    const requestRow = { id: 'q-1', kind: 'INSPECTION_REQUEST', number: 'RFI-1404-001', status: 'OPEN', title: 'Request for inspection, 3.1 Release to Client', section: null, documentRevision: null, step: { number: '3.1', description: 'Release to Client' }, stepId: 's-3', files: 0, createdAt: '', updatedAt: '', reportPrepared: false, reportsAsked: ['INSPECTION_REPORT'], reportsPrepared: [] };
    const taken = { ...requestRow, id: 'q-2', number: 'RFI-1404-002', reportPrepared: true, reportsPrepared: ['INSPECTION_REPORT'] };
    current = record({ id: 'q-1', kind: 'INSPECTION_REQUEST', number: 'RFI-1404-001', status: 'OPEN', fields: { items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }] } });
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1404/quality-records?kind=INSPECTION_REQUEST' ? [requestRow, taken] : base(path)));
    renderRoutes('/quality/AFRI-1404/records/new');
    const dialog = await screen.findByRole('form', { name: 'New record' });
    fireEvent.change(within(dialog).getByLabelText(/^Kind/), { target: { value: 'INSPECTION_REPORT' } });
    expect(within(dialog).queryByLabelText(/^Files/)).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/QCP step it concerns/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prepare report' }));
    expect(await within(dialog).findByText('Choose the request for inspection the report is prepared from.')).toBeInTheDocument();
    // Only a request still waiting for its report is offered.
    const select = await within(dialog).findByLabelText(/^Request for inspection/);
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'RFI-1404-001 · Request for inspection, 3.1 Release to Client']));
    fireEvent.change(select, { target: { value: 'q-1' } });
    fireEvent.change(within(dialog).getByLabelText(/^Drawing Type/), { target: { value: 'EXTERNAL' } });
    expect(within(dialog).getByText('EXTERNAL | GA DRAWING REFERENCE')).toBeInTheDocument();
    // The request's item is the part, not changed here; rows A to L to fill (ADR-059).
    expect(await within(dialog).findByTestId('part-1-number')).toHaveTextContent('AFRI-05CB-032-1C-000');
    expect(within(dialog).queryByLabelText('Part 1 number')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Add part' })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Part 1 feature L')).toBeInTheDocument();
    for (const L of ['L', 'K', 'J', 'I', 'H', 'G', 'F', 'E', 'D']) fireEvent.click(within(dialog).getByRole('button', { name: `Remove row ${L} of part 1` }));
    fireEvent.change(within(dialog).getByLabelText('Part 1 feature A'), { target: { value: 'Overall Length' } });
    fireEvent.change(within(dialog).getByLabelText('Part 1 feature A nominal'), { target: { value: '1045' } });
    fireEvent.change(within(dialog).getByLabelText('Part 1 feature B'), { target: { value: 'Hole Distance' } });
    const instrumentA = within(dialog).getByLabelText('Part 1 feature A instrument');
    expect(within(instrumentA).getAllByRole('option').map((o) => o.textContent)).toEqual(['Instrument', 'Vernier Caliper', 'Measuring Tape', 'Micrometer', 'Steel Ruler', 'Height Gauge', 'Thread Gauge Plug', 'Other…']);
    fireEvent.change(instrumentA, { target: { value: 'Measuring Tape' } });
    fireEvent.change(within(dialog).getByLabelText('Part 1 feature B instrument'), { target: { value: '__other' } });
    fireEvent.change(within(dialog).getByLabelText('Part 1 feature B instrument'), { target: { value: 'Feeler Gauge' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Prepare report' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'INSPECTION_REPORT', stepId: null, inspectionRequestId: 'q-1',
      fields: expect.objectContaining({ variant: 'EXTERNAL', parts: [{ partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [
        expect.objectContaining({ feature: 'Overall Length', nominal: '1045', instrument: 'Measuring Tape' }), expect.objectContaining({ feature: 'Hole Distance', instrument: 'Feeler Gauge' }),
        // Row C kept blank, for the floor to write in.
        expect.objectContaining({ feature: '' }),
      ] }] }),
    }), { idempotencyKey: expect.any(String) }));
  });

  it("counts 48 hours' notice as two calendar days from today, across a month and a year (ADR-063)", () => {
    expect(earliestInspection('2026-12-04')).toBe('2026-12-06');
    expect(earliestInspection('2026-02-27')).toBe('2026-03-01');
    expect(earliestInspection('2026-12-31')).toBe('2027-01-02');
  });

  it('requests an inspection of a step of the approved plan, with 48 hours\' notice (ADR-063)', async () => {
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    mockPost.mockResolvedValue({ id: 'q-1', number: 'RFI-1404-001', kind: 'INSPECTION_REQUEST' });
    renderRoutes('/quality/AFRI-1404/records/new?kind=INSPECTION_REQUEST');
    const form = await screen.findByRole('form', { name: 'New record' });
    expect(within(form).queryByLabelText(/Data pack index item/)).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    expect(await within(form).findByText('Choose the step of the plan to be inspected.')).toBeInTheDocument();
    fireEvent.change(within(form).getByLabelText(/^Operation/), { target: { value: 's-3' } });
    fireEvent.change(within(form).getByLabelText('Item 1 number'), { target: { value: 'AFRI-05CB-032-1C-000' } });
    fireEvent.change(within(form).getByLabelText('Item 1 description'), { target: { value: 'Secondary Manifold' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add item' }));
    fireEvent.change(within(form).getByLabelText('Item 2 number'), { target: { value: 'AFRI-05CB-032-1C-001' } });
    fireEvent.change(within(form).getByLabelText('Item 2 description'), { target: { value: 'Nozzle' } });
    fireEvent.click(within(form).getByRole('checkbox', { name: 'Dimensional inspection' }));
    fireEvent.change(within(form).getByLabelText(/^Proposed date/), { target: { value: '2020-01-01' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    expect((await within(form).findByRole('alert')).textContent).toContain("48 hours' notice");
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByLabelText(/^Proposed date/), { target: { value: earliestInspection() } });
    fireEvent.click(within(form).getByRole('button', { name: 'Send request' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'INSPECTION_REQUEST', stepId: 's-3',
      fields: expect.objectContaining({
        items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }, { itemNo: 'AFRI-05CB-032-1C-001', description: 'Nozzle' }],
        inspectionTypes: ['DIMENSIONAL'], proposedDate: earliestInspection(),
      }),
    }), { idempotencyKey: expect.any(String) }));
  });

  it('shows a request\'s report and offers the Quality Engineer to prepare it', async () => {
    current = record({
      kind: 'INSPECTION_REQUEST', number: 'RFI-1404-001', status: 'OPEN', title: 'Request for inspection, 3.1 Release to Client', step: { id: 's-3', number: '3.1', description: 'Release to Client' },
      fields: { operation: '3.1 Release to Client', point: 'HOLD', items: [{ itemNo: 'AFRI-05CB-032-1C-000', description: 'Secondary Manifold' }], inspectionTypes: ['DIMENSIONAL'], proposedDate: '2026-12-04' },
      inspectionReports: [],
    });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /RFI-1404-001/ });
    expect(within(dialog).getByText('3.1 Release to Client (Hold)')).toBeInTheDocument();
    expect(within(dialog).getByText('Dimensional inspection')).toBeInTheDocument();
    const report = within(dialog).getByRole('region', { name: 'Inspection report' });
    expect(within(report).getByText(/Not prepared yet/)).toBeInTheDocument();
    expect(within(report).getByText(/clearances wait until its report is closed/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Prepare inspection report' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'RFI-1404-001.pdf');
    expect(within(dialog).queryByText(/Not signed yet/)).not.toBeInTheDocument();
  });

  it('prepares a pressure test only from a request asking for one, a sheet per item with the test picked for it (ADR-065, ADR-067)', async () => {
    const asksTest = { id: 'q-3', kind: 'INSPECTION_REQUEST', number: 'RFI-1404-003', status: 'OPEN', title: 'Request for inspection, 3.1 Release to Client', section: null, documentRevision: null, step: null, stepId: 's-3', files: 0, createdAt: '', updatedAt: '', reportPrepared: false, reportsAsked: ['CYLINDER_TEST'], reportsPrepared: [] };
    const dimensionalOnly = { ...asksTest, id: 'q-4', number: 'RFI-1404-004', reportsAsked: ['INSPECTION_REPORT'] };
    current = record({ id: 'q-3', kind: 'INSPECTION_REQUEST', number: 'RFI-1404-003', status: 'OPEN', fields: { items: [{ itemNo: 'AFRI-1420 i', description: 'Cylinder' }, { itemNo: 'AFRI-1420 ii', description: 'Mechanical seal' }] } });
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1404/quality-records?kind=INSPECTION_REQUEST' ? [asksTest, dimensionalOnly] : base(path)));
    mockPost.mockResolvedValue({ id: 'h-1', number: 'HCT-1404-001', kind: 'CYLINDER_TEST' });
    renderRoutes('/quality/AFRI-1404/records/new?kind=CYLINDER_TEST');
    const form = await screen.findByRole('form', { name: 'New record' });
    const select = await within(form).findByLabelText(/^Request for inspection/);
    await waitFor(() => expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'RFI-1404-003 · Request for inspection, 3.1 Release to Client']));
    fireEvent.change(select, { target: { value: 'q-3' } });
    expect(await within(form).findByTestId('cylinder-2-serial')).toHaveTextContent('AFRI-1420 ii');
    const first = within(form).getByRole('group', { name: 'Item AFRI-1420 i' });
    expect(within(first).getByLabelText('Test')).toHaveValue('SINGLE_ACTING');
    fireEvent.change(within(first).getByLabelText('Test'), { target: { value: 'DOUBLE_ACTING' } });
    fireEvent.change(within(first).getByLabelText('Stroke length (mm)'), { target: { value: '230' } });
    fireEvent.change(within(first).getByLabelText('Test pressure (bar)'), { target: { value: '10' } });
    fireEvent.change(within(first).getByLabelText('Hydraulic fluid'), { target: { value: 'ISO VG 46' } });
    // Changed to a seal test and back, the cylinder's figures are still there.
    fireEvent.change(within(first).getByLabelText('Test'), { target: { value: 'MECHANICAL_SEAL' } });
    expect(within(first).queryByLabelText('Stroke length (mm)')).not.toBeInTheDocument();
    fireEvent.change(within(first).getByLabelText('Test'), { target: { value: 'DOUBLE_ACTING' } });
    expect(within(first).getByLabelText('Stroke length (mm)')).toHaveValue('230');
    expect(within(first).getByLabelText('Hydraulic fluid')).toHaveValue('ISO VG 46');
    // The seal takes the mechanical seal test: its own details, no cylinder's.
    const second = within(form).getByRole('group', { name: 'Item AFRI-1420 ii' });
    fireEvent.change(within(second).getByLabelText('Test'), { target: { value: 'MECHANICAL_SEAL' } });
    expect(within(second).queryByLabelText('Stroke length (mm)')).not.toBeInTheDocument();
    fireEvent.change(within(second).getByLabelText('Seal type'), { target: { value: 'Mechanical seal 3AG-01' } });
    fireEvent.change(within(second).getByLabelText('Test medium'), { target: { value: 'Water' } });
    expect(within(form).queryByLabelText(/^Files/)).not.toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Prepare test' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'CYLINDER_TEST', inspectionRequestId: 'q-3', stepId: null,
      fields: expect.objectContaining({ sheets: [expect.objectContaining({ serialNo: 'AFRI-1420 i', testType: 'DOUBLE_ACTING', stroke: '230', testPressure: '10', hydraulicFluid: 'ISO VG 46' }), expect.objectContaining({ serialNo: 'AFRI-1420 ii', testType: 'MECHANICAL_SEAL', sealType: 'Mechanical seal 3AG-01', testMedium: 'Water' })] }),
    }), { idempotencyKey: expect.any(String) }));
  });

  it('enters a cylinder test, shows it pass or fail as entered, and submits it after confirming (ADR-065)', async () => {
    // As kept before ADR-067: the cylinder's type instead of the test; it opens as a single acting cylinder test.
    const sheet = {
      serialNo: 'AFRI-1420 i', description: 'Cylinder', cylinderType: 'SINGLE_ACTING', bore: '82', rod: '80', stroke: '230', operatingPressure: '4', testPressure: '10', hydraulicFluid: 'ISO VG 46',
      cycles: Array.from({ length: 5 }, () => ({ extendPressure: '', strokeAchieved: '', leakage: null, retracted: null, remarks: '' })), // retracted: as kept before ADR-084, ignored
      staticTest: { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null },
      checks: {},
    };
    current = record({ kind: 'CYLINDER_TEST', number: 'HCT-1404-001', status: 'OPEN', title: 'Hydraulic cylinder test, AFRI-1420 i', fields: { sheets: [sheet], technician: null, testDate: null } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1404-001/ });
    let test = within(dialog).getByRole('region', { name: 'Pressure test' });
    // ADR-084: the blank sheet is printed for the floor, and nothing is submitted before its handwritten copy is uploaded.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print blank test sheet' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'HCT-1404-001.pdf');
    expect(within(test).getByRole('button', { name: 'Submit' })).toBeDisabled();
    expect(within(test).getByText(/Upload the handwritten sheet of attempt 1 first/)).toBeInTheDocument();
    expect(within(test).queryByText('Retracted')).not.toBeInTheDocument();
    const scan = new File(['%PDF-1.4'], 'sheet-1.pdf', { type: 'application/pdf' });
    current = { ...current, files: [handwritten('f-h1', 'sheet-1.pdf')] as never };
    fireEvent.change(within(test).getByLabelText('Upload handwritten sheet'), { target: { files: [scan] } });
    await waitFor(() => expect(mockSigned).toHaveBeenCalledWith('r-1', scan));
    await waitFor(() => expect(within(within(dialog).getByRole('region', { name: 'Handwritten sheet' })).getByRole('button', { name: 'sheet-1.pdf' })).toBeInTheDocument());
    test = within(dialog).getByRole('region', { name: 'Pressure test' });
    expect(within(test).getByLabelText('Test')).toHaveValue('SINGLE_ACTING');
    fireEvent.change(within(test).getByLabelText(/Tested by/), { target: { value: 'S. Phiri' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1420 i cycle 1 extend pressure'), { target: { value: '10' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1420 i cycle 1 stroke achieved'), { target: { value: '230' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1420 i cycle 1 leakage'), { target: { value: 'no' } });
    fireEvent.change(within(test).getByLabelText('Test pressure (bar)', { selector: '#cyl-AFRI-1420\\ i-st-tp' }), { target: { value: '10' } });
    fireEvent.change(within(test).getByLabelText('Hold time'), { target: { value: '20 min' } });
    fireEvent.change(within(test).getByLabelText(/^Pressure drop/), { target: { value: '0.5' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1420 i static test leakage'), { target: { value: 'no' } });
    fireEvent.change(within(test).getByLabelText('Rod movement'), { target: { value: 'SMOOTH' } });
    for (const label of ['Full stroke achieved', 'Rod Condition acceptable', 'No rod scoring/pitting/corrosion', 'Seals inspected and acceptable', 'Smooth operation', 'No hydraulic leakage', 'No structural failure', 'Test completed successfully', 'Cylinder approved for service']) {
      fireEvent.change(within(test).getByLabelText(`AFRI-1420 i ${label}`), { target: { value: 'yes' } });
    }
    // Any pressure drop fails it.
    expect(within(test).getByText('Fail: an NCR is raised on submitting')).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText(/^Pressure drop/), { target: { value: '0' } });
    expect(within(test).getByText('Pass')).toBeInTheDocument();
    // N/A, as written on the sheet, fails nothing.
    fireEvent.click(within(test).getByLabelText('AFRI-1420 i pressure drop N/A'));
    expect(within(test).getByLabelText(/^Pressure drop/)).toBeDisabled();
    fireEvent.change(within(test).getByLabelText('AFRI-1420 i static test leakage'), { target: { value: 'na' } });
    expect(within(test).getByText('Pass')).toBeInTheDocument();
    fireEvent.click(within(test).getByRole('button', { name: 'Submit' }));
    const confirm = await screen.findByRole('dialog', { name: 'Submit the test?' });
    expect(within(confirm).getByText(/AFRI-1420 i: pass/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'SUBMIT', data: expect.objectContaining({ technician: 'S. Phiri', sheets: [expect.objectContaining({ staticTest: expect.objectContaining({ pressureDrop: 'N/A', leakage: 'NA' }) })] }) }));
  });

  it('enters a mechanical seal test on its own sheet, and fails it on a leak (ADR-067)', async () => {
    const sheet = { serialNo: 'AFRI-1437', description: 'Mechanical seal', testType: 'MECHANICAL_SEAL', testPressure: '5', sealType: 'Mechanical seal 3AG-01', testMedium: 'Water', waterTest: { testPressure: '', holdTime: '', leakage: null, remarks: '' }, checks: {} };
    current = record({ kind: 'CYLINDER_TEST', number: 'HCT-1437-001', status: 'OPEN', title: 'Pressure test, AFRI-1437', fields: { sheets: [sheet], technician: null, testDate: null }, files: [handwritten('f-h1', 'sheet-1.pdf')] });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1437-001/ });
    const test = within(dialog).getByRole('region', { name: 'Pressure test' });
    expect(within(test).getByRole('region', { name: 'Water pressure test of AFRI-1437' })).toBeInTheDocument();
    expect(within(test).queryByRole('region', { name: 'Stroke test of AFRI-1437' })).not.toBeInTheDocument();
    expect(within(test).queryByLabelText('AFRI-1437 Full stroke achieved')).not.toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText('Test pressure (bar)', { selector: '#cyl-AFRI-1437-wt-tp' }), { target: { value: '5' } });
    fireEvent.change(within(test).getByLabelText('Hold time (min)'), { target: { value: '10' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1437 water test leakage'), { target: { value: 'no' } });
    for (const label of ['Seal faces clean, no scoring/cracks/chips', 'Seal face condition acceptable', 'Test pressure held for full duration', 'No leakage at seal faces', 'No leakage at static joints', 'Test completed successfully']) {
      fireEvent.change(within(test).getByLabelText(`AFRI-1437 ${label}`), { target: { value: 'yes' } });
    }
    expect(within(test).getByText('Pass')).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText('AFRI-1437 water test leakage'), { target: { value: 'yes' } });
    expect(within(test).getByText('Fail: an NCR is raised on submitting')).toBeInTheDocument();
    expect(within(test).getByText(/the seal leaked in the water pressure test/)).toBeInTheDocument();
    // A failed seal is submitted like any test, its water test with it, for the NCR and its retest.
    fireEvent.change(within(test).getByLabelText(/Tested by/), { target: { value: 'S. Phiri' } });
    fireEvent.click(within(test).getByRole('button', { name: 'Submit' }));
    const confirm = await screen.findByRole('dialog', { name: 'Submit the test?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'SUBMIT', data: expect.objectContaining({
      technician: 'S. Phiri', sheets: [expect.objectContaining({ testType: 'MECHANICAL_SEAL', waterTest: expect.objectContaining({ testPressure: '5', holdTime: '10', leakage: true }) })],
    }) }));
  });

  it('retests only the failed cylinder, the one that passed kept as it passed, with every attempt listed (ADR-072)', async () => {
    const checks = Object.fromEntries(['FULL_STROKE', 'ROD_CONDITION', 'NO_ROD_DAMAGE', 'SEALS', 'SMOOTH_OPERATION', 'NO_LEAKAGE', 'NO_STRUCTURAL_FAILURE', 'TEST_COMPLETED', 'APPROVED_FOR_SERVICE'].map((k) => [k, { ok: true, remarks: '' }]));
    const base = { description: 'Cylinder', testType: 'SINGLE_ACTING', bore: '82', rod: '80', stroke: '230', operatingPressure: '4', testPressure: '10', hydraulicFluid: 'ISO VG 46' };
    const passed = { ...base, serialNo: 'AFRI-1420 i', cycles: [{ extendPressure: '10', strokeAchieved: '230', leakage: false, remarks: '' }], staticTest: { testPressure: '10', holdTime: '20 min', pressureDrop: '0', leakage: false, rodMovement: 'SMOOTH' }, checks, result: 'PASS', failures: [], attempt: 1 };
    const waiting = { ...base, serialNo: 'AFRI-1420 ii', cycles: [], staticTest: { testPressure: '', holdTime: '', pressureDrop: '', leakage: null, rodMovement: null }, checks: {}, ncrRef: 'NCR-1404-001' };
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified: { by: 'M. Khoza', at: '2026-10-28T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [
      { serialNo: 'AFRI-1420 i', description: 'Cylinder', result: 'PASS', failures: [] },
      { serialNo: 'AFRI-1420 ii', description: 'Cylinder', result: 'FAIL', failures: ['the pressure dropped 0.5 bar in the static test'], ncrRef: 'NCR-1404-001' },
    ] }];
    current = record({ kind: 'CYLINDER_TEST', number: 'HCT-1404-001', status: 'OPEN', title: 'Pressure test, AFRI-1420 i, AFRI-1420 ii', fields: { sheets: [passed, waiting], attempts, technician: 'S. Phiri', testDate: null }, files: [handwritten('f-h1', 'sheet-1.pdf')] });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1404-001/ });
    const test = within(dialog).getByRole('region', { name: 'Pressure test' });
    expect(within(test).getByText('Pressure test, attempt 2')).toBeInTheDocument();
    expect(within(test).getByRole('alert')).toHaveTextContent('Retest of AFRI-1420 ii');
    // The cylinder that passed is kept as it passed, not entered again.
    expect(within(test).getByText('Pass · attempt 1')).toBeInTheDocument();
    expect(within(test).getByLabelText('AFRI-1420 i cycle 1 extend pressure')).toBeDisabled();
    expect(within(test).getByLabelText('AFRI-1420 ii cycle 1 extend pressure')).toBeEnabled();
    const listed = within(test).getByRole('region', { name: 'Attempts' });
    expect(within(listed).getByText(/AFRI-1420 ii: fail, NCR-1404-001/)).toBeInTheDocument();
    expect(within(listed).getByText('AFRI-1420 i: pass')).toBeInTheDocument();
    // ADR-084: attempt 1 keeps its own handwritten sheet; the retest waits for a new one.
    expect(within(listed).getByRole('button', { name: 'sheet-1.pdf' })).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Submit' })).toBeDisabled();
    expect(within(test).getByText(/Upload the handwritten sheet of attempt 2 first/)).toBeInTheDocument();
    // Only the retested cylinder counts towards what is still to fill in.
    expect(within(test).getByText(/Still to fill in: AFRI-1420 ii: /)).toBeInTheDocument();
    expect(within(test).queryByText(/Still to fill in: AFRI-1420 i: /)).not.toBeInTheDocument();
  });

  it('enters a flow test from its handwritten sheet, working out the pressure drop and failing it over the limit (ADR-089)', async () => {
    const sheet = { serialNo: 'AFRI-1483 i', description: 'Motor cooling jacket', ratedFlow: '120', flowTolerance: '5', maxPressureDrop: '0.5', maxWorkingPressure: '10' };
    current = record({ kind: 'FLOW_TEST', number: 'WFT-1483-001', status: 'OPEN', title: 'Flow test, AFRI-1483 i', fields: { sheets: [sheet], technician: null, testDate: null }, files: [handwritten('f-h1', 'sheet-1.pdf')] });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /WFT-1483-001/ });
    const test = within(dialog).getByRole('region', { name: 'Flow test' });
    expect(within(dialog).getByRole('button', { name: 'Print blank test sheet' })).toBeInTheDocument();
    expect(within(test).getByRole('region', { name: 'Test instruments of AFRI-1483 i' })).toBeInTheDocument();
    // The target flows come from the rated flow; the drop is worked out from the inlet and outlet.
    const results = within(test).getByRole('region', { name: 'Flow test results of AFRI-1483 i' });
    expect(within(results).getByText('60')).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText('AFRI-1483 i point 3 inlet pressure'), { target: { value: '3.2' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1483 i point 3 outlet pressure'), { target: { value: '2.5' } });
    fireEvent.change(within(test).getByLabelText('AFRI-1483 i point 3 measured flow'), { target: { value: '121' } });
    // A row is told once it is read in full, its water temperature too.
    fireEvent.change(within(test).getByLabelText('AFRI-1483 i point 3 water temperature'), { target: { value: '22' } });
    expect(within(results).getByText('0.7')).toBeInTheDocument();
    expect(within(results).getByText('FAIL')).toBeInTheDocument();
    expect(within(test).getByText(/the pressure drop of 0.7 bar is over the 0.5 bar allowed/)).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText('AFRI-1483 i point 3 outlet pressure'), { target: { value: '2.8' } });
    expect(within(results).getByText('PASS')).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText(/Prepared by \(tester\)/), { target: { value: 'S. Phiri' } });
    fireEvent.click(within(test).getByRole('button', { name: 'Save results' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'MEASURE', data: expect.objectContaining({ technician: 'S. Phiri', sheets: [expect.objectContaining({ readings: expect.arrayContaining([expect.objectContaining({ outletPressure: '2.8' })]) })] }) }));
  });

  it('submits a complete flow test only once the tester is named, and retests what failed as attempt 2 (ADR-089)', async () => {
    const checks = Object.fromEntries(['PER_PROCEDURE', 'INSTRUMENTS_CALIBRATED', 'AIR_VENTED', 'FLOW_IN_TOLERANCE', 'PRESSURE_DROP_IN_LIMIT', 'NO_LEAKAGE', 'NO_NOISE_VIBRATION', 'STRAINER_CLEAN', 'DRAINED_SECURED', 'TEST_COMPLETED', 'APPROVED_FOR_DELIVERY'].map((k) => [k, { ok: true, remarks: '' }]));
    const gauge = (idNo: string) => ({ idNo, range: '0-16 bar', certNo: `CAL-${idNo}`, dueDate: '2027-06-30' });
    const complete = (outlet: string) => ({
      serialNo: 'AFRI-1483 i', description: 'Motor cooling jacket', connectionSize: 'DN25', ratedFlow: '120', flowTolerance: '5', minimumFlow: '', testingPressure: '4', operatingPressure: '3',
      maxWorkingPressure: '10', maxPressureDrop: '0.5', ratedHeatDuty: '', testWater: 'Potable', testLocation: 'Bay 2',
      instruments: { FLOW_METER: gauge('FM-01'), INLET_GAUGE: gauge('PG-01'), OUTLET_GAUGE: gauge('PG-02'), PUMP: { idNo: 'P-07', range: '', certNo: '', dueDate: '' } },
      readings: [['2.0', '1.9', '61'], ['2.6', '2.4', '89'], ['3.2', outlet, '121'], ['3.2', outlet, '120']].map(([a, b, c]) => ({ inletPressure: a, outletPressure: b, measuredFlow: c, waterTemp: '21' })),
      hold: { minutes: '15', start: '09:00', end: '09:15' }, checks,
    });
    current = record({ kind: 'FLOW_TEST', number: 'WFT-1483-001', status: 'OPEN', title: 'Flow test, AFRI-1483 i', fields: { sheets: [complete('2.5')], technician: null, testDate: '2026-12-14' }, files: [handwritten('f-h1', 'sheet-1.pdf')] });
    renderDialog();
    let dialog = await screen.findByRole('dialog', { name: /WFT-1483-001/ });
    let test = within(dialog).getByRole('region', { name: 'Flow test' });
    // Complete, it fails on its drop; Submit waits only for the tester's name.
    expect(within(test).getByText('Fail: an NCR is raised on submitting')).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Submit' })).toBeDisabled();
    expect(within(test).getByText('Give the name of the tester, as on the sheet.')).toBeInTheDocument();
    fireEvent.change(within(test).getByLabelText(/Prepared by \(tester\)/), { target: { value: 'S. Phiri' } });
    fireEvent.click(within(test).getByRole('button', { name: 'Submit' }));
    const confirm = await screen.findByRole('dialog', { name: 'Submit the test?' });
    expect(within(confirm).getByText(/AFRI-1483 i: fail, an NCR is raised/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'SUBMIT', data: expect.objectContaining({ technician: 'S. Phiri', testDate: '2026-12-14', sheets: [expect.objectContaining({ readings: expect.arrayContaining([expect.objectContaining({ outletPressure: '2.5' })]) })] }) }));
    cleanup();
    // Back open for the retest of what failed, from its own handwritten sheet: attempt 2.
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-12-14', verified: { by: 'M. Khoza', at: '2026-12-14T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [{ serialNo: 'AFRI-1483 i', description: 'Motor cooling jacket', result: 'FAIL', failures: ['test point 3: the pressure drop of 0.7 bar is over the 0.5 bar allowed', 'test point 4: the pressure drop of 0.7 bar is over the 0.5 bar allowed'], ncrRef: 'NCR-1483-001' }] }];
    current = record({ kind: 'FLOW_TEST', number: 'WFT-1483-001', status: 'OPEN', title: 'Flow test, AFRI-1483 i', fields: { sheets: [{ ...complete('2.8'), ncrRef: 'NCR-1483-001' }], attempts, technician: 'S. Phiri', testDate: null }, files: [handwritten('f-h1', 'sheet-1.pdf')] });
    renderDialog();
    dialog = await screen.findByRole('dialog', { name: /WFT-1483-001/ });
    test = within(dialog).getByRole('region', { name: 'Flow test' });
    expect(within(test).getByText('Flow test, attempt 2')).toBeInTheDocument();
    expect(within(test).getByText('Retest of AFRI-1483 i')).toBeInTheDocument();
    expect(within(test).getByText(/Upload the handwritten sheet of attempt 2 first/)).toBeInTheDocument();
    expect(within(test).getByRole('button', { name: 'Submit' })).toBeDisabled();
  });

  it('issues a flow test\'s certificate for the tester, a witness and Quality to sign (ADR-089)', async () => {
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-12-14', verified: { by: 'M. Khoza', at: '2026-12-14T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [{ serialNo: 'AFRI-1483 i', description: 'Jacket', result: 'PASS', failures: [] }] }];
    const submitted = { kind: 'FLOW_TEST', number: 'WFT-1483-001', status: 'PENDING', title: 'Flow test, AFRI-1483 i', files: [handwritten('f-h1', 'sheet-1.pdf')],
      fields: { sheets: [], attempts, technician: 'S. Phiri', testDate: '2026-12-14', signatures: { technician: { name: 'S. Phiri', on: '2026-12-14' }, verified: { byId: 'u-qe', by: 'M. Khoza', at: '2026-12-14T08:00:00.000Z' } } } };
    expect(recordActions(record(submitted) as never, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ issueCertificate: true, uploadSigned: false });
    current = record(submitted);
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /WFT-1483-001/ });
    expect(within(dialog).getByText('Witnessed by (client or third party)')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Issue certificate' }));
    const confirm = await screen.findByRole('dialog', { name: 'Issue the flow test certificate?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Issue certificate' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'ISSUE' }));
  });

  it('offers a flow test to the Quality Engineer, prepared from a request ticking Flow test (ADR-089)', () => {
    expect(kindsRaisedBy({ id: 'u-qe', roles: ['QUALITY_ENGINEER'] } as never)).toContain('FLOW_TEST');
    expect(kindsRaisedBy({ id: 'u-wm', roles: ['WORKSHOP_MANAGER'] } as never)).not.toContain('FLOW_TEST');
    const asks = record({ kind: 'INSPECTION_REQUEST', status: 'OPEN', fields: {}, reportsAsked: ['CYLINDER_TEST', 'FLOW_TEST'], inspectionReports: [{ id: 'r-9', number: 'HCT-1404-001', status: 'OPEN', kind: 'CYLINDER_TEST' }] }) as never;
    expect(recordActions(asks, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] }).prepareKinds).toEqual(['FLOW_TEST']);
  });

  it('issues the certificate of a submitted test, the Quality Engineer or the Workshop Manager standing in, and takes no signed copy before it (ADR-084)', async () => {
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified: { by: 'M. Khoza', at: '2026-10-28T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [{ serialNo: 'AFRI-1420 i', description: 'Cylinder', result: 'PASS', failures: [] }] }];
    const submitted = { kind: 'CYLINDER_TEST', number: 'HCT-1404-001', status: 'PENDING', title: 'Hydraulic cylinder test, AFRI-1420 i', files: [handwritten('f-h1', 'sheet-1.pdf')],
      fields: { sheets: [], attempts, technician: 'S. Phiri', testDate: '2026-10-28', signatures: { technician: { name: 'S. Phiri', on: '2026-10-28' }, verified: { byId: 'u-qe', by: 'M. Khoza', at: '2026-10-28T08:00:00.000Z' } } } };
    expect(recordActions(record(submitted) as never, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ issueCertificate: true, sendBackCylinder: false, uploadSigned: false });
    expect(recordActions(record(submitted) as never, { id: 'u-x', roles: ['ADMIN'] })).toMatchObject({ issueCertificate: false });
    expect(recordActions(record({ ...submitted, status: 'OPEN' }) as never, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ issueCertificate: false, uploadSheet: true });
    current = record(submitted);
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1404-001/ });
    expect(within(dialog).getByText('M. Khoza')).toBeInTheDocument();
    expect(within(dialog).getByText('Signed in ink on the handwritten sheet')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print results' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'HCT-1404-001.pdf');
    expect(within(dialog).getByRole('button', { name: 'Send back' })).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Upload signed copy')).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Upload handwritten sheet')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Issue certificate' }));
    const confirm = await screen.findByRole('dialog', { name: 'Issue the pressure test certificate?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Issue certificate' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'ISSUE' }));
  });

  it('shows an issued certificate, prints it to sign by hand and takes its signed scan (ADR-084)', async () => {
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified: { by: 'M. Khoza', at: '2026-10-28T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [{ serialNo: 'AFRI-1420 i', description: 'Cylinder', result: 'PASS', failures: [] }] }];
    const issued = { kind: 'CYLINDER_TEST', number: 'HCT-1404-001', status: 'CLOSED', title: 'Hydraulic cylinder test, AFRI-1420 i', files: [handwritten('f-h1', 'sheet-1.pdf')],
      fields: { sheets: [], attempts, technician: 'S. Phiri', testDate: '2026-10-28', certificate: { number: 'AFRI-PTC-1404-001', issuedAt: '2026-10-29T08:00:00.000Z', byId: 'u-wm', by: 'D. Mokoena', as: 'WORKSHOP_MANAGER' } } };
    expect(recordActions(record(issued) as never, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ uploadSigned: true, uploadSheet: false });
    expect(recordActions(record(issued) as never, { id: 'u-x', roles: ['STOREMAN'] })).toMatchObject({ uploadSigned: false });
    // Closed before ADR-084 by its signed release: no certificate, nothing more to upload.
    expect(recordActions(record({ ...issued, fields: { sheets: [] } }) as never, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ uploadSigned: false });
    current = record(issued);
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1404-001/ });
    expect(within(dialog).getByText('AFRI-PTC-1404-001')).toBeInTheDocument();
    expect(within(dialog).getByText(/issued by D\. Mokoena, Workshop Manager for Quality/)).toBeInTheDocument();
    // The attempt's handwritten sheet is not the certificate's scan.
    expect(within(dialog).getByText('to be signed by hand, then its scan uploaded')).toBeInTheDocument();
    expect(within(dialog).getByText(/Certificate not signed yet/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Issue certificate' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print certificate to sign' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'HCT-1404-001.pdf');
    const scan = new File(['%PDF-1.4'], 'AFRI-PTC-1404-001 signed.pdf', { type: 'application/pdf' });
    fireEvent.change(within(dialog).getByLabelText('Upload signed copy'), { target: { files: [scan] } });
    await waitFor(() => expect(mockSigned).toHaveBeenCalledWith('r-1', scan));
  });

  it('shows the signed scan of the certificate once uploaded, badged apart from the sheets (ADR-087)', async () => {
    const attempts = [{ number: 1, technician: 'S. Phiri', testDate: '2026-10-28', verified: { by: 'M. Khoza', at: '2026-10-28T08:00:00.000Z' }, sheetFiles: ['f-h1'], sheets: [{ serialNo: 'AFRI-1420 i', description: 'Cylinder', result: 'PASS', failures: [] }] }];
    current = record({ kind: 'CYLINDER_TEST', number: 'HCT-1404-001', status: 'CLOSED', title: 'Hydraulic cylinder test, AFRI-1420 i', files: [handwritten('f-h1', 'sheet-1.pdf'), handwritten('f-c1', 'certificate signed.pdf')],
      fields: { sheets: [], attempts, certificate: { number: 'AFRI-PTC-1404-001', issuedAt: '2026-10-29T08:00:00.000Z', byId: 'u-qe', by: 'M. Khoza', as: 'QUALITY_ENGINEER' } } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /HCT-1404-001/ });
    const row = within(dialog).getByText('AFRI-PTC-1404-001').parentElement!;
    expect(within(row).getByRole('button', { name: 'certificate signed.pdf' })).toBeInTheDocument();
    expect(within(dialog).queryByText('to be signed by hand, then its scan uploaded')).not.toBeInTheDocument();
    expect(within(dialog).queryByText(/Certificate not signed yet/)).not.toBeInTheDocument();
    const files = within(dialog).getByRole('region', { name: 'Files' });
    expect(within(within(files).getByRole('button', { name: 'sheet-1.pdf' }).parentElement!).getByText('Handwritten sheet')).toBeInTheDocument();
    expect(within(within(files).getByRole('button', { name: 'certificate signed.pdf' }).parentElement!).getByText('Signed certificate')).toBeInTheDocument();
  });

  it('offers each report a request asks for that is not prepared yet (ADR-065)', () => {
    const both = record({ kind: 'INSPECTION_REQUEST', status: 'OPEN', fields: {}, reportsAsked: ['INSPECTION_REPORT', 'CYLINDER_TEST'], inspectionReports: [{ id: 'r-9', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN', kind: 'INSPECTION_REPORT' }] }) as never;
    expect(recordActions(both, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] }).prepareKinds).toEqual(['CYLINDER_TEST']);
    expect(recordActions(both, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] }).prepareKinds).toEqual([]);
  });

  it('starts an NCR on the step the address names, and opens it on the Records tab', async () => {
    mockPost.mockResolvedValue({ id: 'r-3', number: 'NCR-1404-002', kind: 'NCR' });
    renderRoutes('/quality/AFRI-1404/records/new?kind=NCR&step=s-3');
    const form = await screen.findByRole('form', { name: 'New record' });
    // Plans are signed on paper (ADR-056): nothing is fixed by a rejection.
    expect(within(form).getByLabelText(/^Kind/)).not.toBeDisabled();
    expect(within(form).getByLabelText(/QCP step it concerns/)).toHaveValue('s-3');
    fireEvent.change(within(form).getByLabelText(/Description of the non-conformity/), { target: { value: 'Weld undercut on the flange' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Raise' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'NCR', stepId: 's-3',
    }), { idempotencyKey: expect.any(String) }));
    expect(mockPost.mock.calls[0]![1]).not.toHaveProperty('raisedFromSignOffId');
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records&record=r-3')).toBeInTheDocument();
  });

  it('goes straight back on Cancel when nothing was typed', async () => {
    renderRoutes('/quality/AFRI-1404/records/new');
    const form = await screen.findByRole('form', { name: 'New record' });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records')).toBeInTheDocument();
  });

  it('asks before Cancel throws away a half-filled form', async () => {
    renderRoutes('/quality/AFRI-1404/records/new');
    const form = await screen.findByRole('form', { name: 'New record' });
    fireEvent.change(within(form).getByLabelText(/Description of the non-conformity/), { target: { value: 'Hole distance' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    const confirm = await screen.findByRole('dialog', { name: 'Discard this record?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('form', { name: 'New record' })).toBeInTheDocument();
    fireEvent.click(within(form).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard this record?' })).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('shows a certificate as it prints, filled from the plan in force, and issues it with the changes made', async () => {
    mockPost.mockResolvedValue({ id: 'r-4', number: 'AFRI-COC-1404', kind: 'COC' });
    renderRoutes('/quality/AFRI-1404/records/new?kind=COC');
    const form = await screen.findByRole('form', { name: 'New record' });
    expect(within(form).getByLabelText(/^Order number/)).toHaveValue('4500606170');
    expect(await within(form).findByDisplayValue('AFRI-COC-1404')).toBeDisabled();
    expect(within(form).getByLabelText(/^Item description/)).toHaveValue('Hot Air Distribution Outlet Manifold');
    expect(within(form).getByLabelText(/^Delivery address/)).toHaveValue('Northam Platinum');
    expect(within(form).getByLabelText(/^Afrinov Quality Representative/)).toHaveValue('M. Khoza');
    fireEvent.change(within(form).getByLabelText(/^Drawing number/), { target: { value: 'As Per Sample' } });
    fireEvent.change(within(form).getByLabelText(/^Quantity/), { target: { value: '30' } });
    // ADR-068: dated today unless changed; the part and what it certifies, as Afrinov issues one per scope.
    expect(within(form).getByLabelText(/^Date/)).toHaveValue(today());
    fireEvent.change(within(form).getByLabelText(/^Part number/), { target: { value: 'CH9753 Rev E' } });
    fireEvent.change(within(form).getByLabelText(/^Remarks/), { target: { value: 'Seals inspected as per the BOM' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Issue certificate' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'COC',
      fields: expect.objectContaining({ orderNumber: '4500606170', itemDescription: 'Hot Air Distribution Outlet Manifold', deliveryAddress: 'Northam Platinum', drawingNumber: 'As Per Sample', quantity: '30', statement: expect.stringContaining('certifies'), issueDate: today(), partNumber: 'CH9753 Rev E', remarks: 'Seals inspected as per the BOM' }),
    }), { idempotencyKey: expect.any(String) }));
  });

  it('asks nothing on Cancel of an untouched certificate, its plan figures not being typed', async () => {
    renderRoutes('/quality/AFRI-1404/records/new?kind=COC');
    fireEvent.click(within(await screen.findByRole('form', { name: 'New record' })).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records')).toBeInTheDocument();
  });

  it('offers no certificate before the plan is approved, and says when it will be', async () => {
    plansNow = { approved: null, draft: planFigures };
    renderRoutes('/quality/AFRI-1404/records/new');
    const form = await screen.findByRole('form', { name: 'New record' });
    const kinds = within(within(form).getByLabelText(/^Kind/)).getAllByRole('option').map((o) => o.textContent);
    expect(kinds).not.toContain('Certificate of Conformance');
    expect(within(form).getByText('Certificate of Conformance: available once the plan is approved.')).toBeInTheDocument();
  });

  it('says in a line by the button why a certificate asked for by its address waits', async () => {
    plansNow = { approved: null, draft: planFigures };
    renderRoutes('/quality/AFRI-1404/records/new?kind=COC');
    const form = await screen.findByRole('form', { name: 'New record' });
    expect(within(form).getByRole('status')).toHaveTextContent('Approve the plan first');
    expect(within(form).getByRole('button', { name: 'Issue certificate' })).toBeDisabled();
  });

  it('turns away someone who raises no records', async () => {
    auth.roles = ['DIRECTOR'];
    renderRoutes('/quality/AFRI-1404/records/new');
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('offers no new record to a role that raises none', async () => {
    auth.roles = ['DIRECTOR'];
    render(<MemoryRouter><ToastProvider><RecordsPanel projectNumber="AFRI-1404" closed={false} /></ToastProvider></MemoryRouter>);
    expect(await screen.findByText('NCR-1404-001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New record' })).not.toBeInTheDocument();
  });
});

describe('A record', () => {
  it('shows a concession\'s approvals, prints it, and asks for no signed copy (ADR-062)', async () => {
    current = record({ fields: { deviation: 'Hole distance from top changed from 8 mm to 7 mm', reason: 'To align the manifold and nozzles', approvals: { QUALITY: { byId: 'u-qe2', by: 'S. Dlamini', at: '2026-12-02T08:00:00.000Z' } } } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    expect(within(dialog).getByText('Hole distance from top changed from 8 mm to 7 mm')).toBeInTheDocument();
    const approvals = within(dialog).getByRole('region', { name: 'Approvals' });
    expect(within(approvals).getByText('S. Dlamini')).toBeInTheDocument();
    expect(within(approvals).getByText('Requester (D. Mokoena)')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'CR-1404-001.pdf');
    expect(within(dialog).queryByLabelText('Upload signed copy')).not.toBeInTheDocument();
    // Quality is given: this Quality Engineer approves Engineering, after confirming.
    expect(within(dialog).queryByRole('button', { name: 'Approve as Quality' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve as Engineering' }));
    const confirm = await screen.findByRole('dialog', { name: 'Approve as Engineering?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Approve as Engineering' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'APPROVE', data: { as: 'ENGINEERING' } }));
  });

  it('rejects a concession only with reasons, as the row the person holds', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reject' }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Reject' }).at(-1)!);
    expect(await within(dialog).findByText('Give the reasons for rejecting it.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Reasons for rejecting it/), { target: { value: '316 is specified' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Reject' }).at(-1)!);
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'REJECT', note: '316 is specified', data: { as: 'QUALITY' } }));
  });

  it('closes an NCR only once the action is judged effective or not', async () => {
    current = record({ kind: 'NCR', number: 'NCR-1404-001', status: 'CORRECTED', title: 'Hole distance', fields: { description: 'Hole distance 7 mm', sources: ['MANUFACTURING'], correction: { action: 'Re-drilled' } } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /NCR-1404-001/ });
    expect(within(dialog).getByText('Re-drilled')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close NCR' }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close NCR' }).at(-1)!);
    expect(await within(dialog).findByText(/Say whether the action is effective/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/effective\?/), { target: { value: 'yes' } });
    fireEvent.change(within(dialog).getByLabelText(/originator satisfied/), { target: { value: 'yes' } });
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close NCR' }).at(-1)!);
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'CLOSE', note: null, data: { effective: true, satisfied: true } }));
  });

  it('lets the workshop record the corrective action on an open NCR but not close it', async () => {
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    current = record({ kind: 'NCR', number: 'NCR-1404-001', status: 'OPEN', title: 'Hole distance', fields: { description: 'Hole distance 7 mm' } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /NCR-1404-001/ });
    expect(within(dialog).queryByRole('button', { name: 'Close NCR' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record corrective action' }));
    fireEvent.change(within(dialog).getByLabelText(/Preventive or corrective action/), { target: { value: 'Holes re-drilled at 8 mm' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save action' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'CORRECT', data: { action: 'Holes re-drilled at 8 mm', byWho: null, byWhen: null, completedOn: null } }));
  });

  it('lists its files, and lets whoever added one remove it while the record is open', async () => {
    current = record({ files: [
      { id: 'f-1', fileName: 'concession signed.pdf', contentType: 'application/pdf', size: 2048, uploadedAt: '2026-09-25T09:00:00.000Z', uploadedBy: { id: 'u-wm', name: 'D. Mokoena' } },
    ] });
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    expect(within(dialog).getByRole('button', { name: 'concession signed.pdf' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove concession signed.pdf' }));
    await waitFor(() => expect(mockDel).toHaveBeenCalledWith('/quality-files/f-1'));
  });

  it('files it under another item of the data pack index, never the Index or QCP', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    const select = await within(dialog).findByLabelText('Data pack index item');
    expect(within(select).queryByText('Index')).not.toBeInTheDocument();
    expect(within(select).queryByText('QCP – Quality Control Plan')).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'k-p' } });
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/quality-records/r-1/index-item', { indexItemKey: 'k-p' }));
  });

  it('takes the readings on screen, shows each row in or out, and submits them (ADR-064)', async () => {
    current = record({ kind: 'INSPECTION_REPORT', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN', title: 'External dimensional inspection',
      fields: { variant: 'EXTERNAL', drawingNumber: 'AFRI-05CB-032-D002', parts: [{ partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [
        { feature: 'Overall length', nominal: '1038', tolerance: '±2', instrument: 'Measuring Tape', instrumentId: 'AFRI-MT-001' },
        { feature: 'Hole distance from top', nominal: '7', tolerance: '±0.5', instrument: 'Vernier Caliper', instrumentId: 'AFRI-VC-001' },
      ] }] } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /AFRI-02A-1404-06-05-07-01/ });
    expect(within(dialog).queryByLabelText('Upload signed copy')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'AFRI-02A-1404-06-05-07-01.pdf');
    const readings = within(dialog).getByRole('region', { name: 'Readings' });
    fireEvent.change(within(readings).getByLabelText('Reading A of AFRI-05CB-032-1C-000'), { target: { value: '1038.5' } });
    expect(within(readings).getByText('In')).toBeInTheDocument();
    // Row B not measured yet: no disposition.
    expect(within(readings).queryByText('Accept')).not.toBeInTheDocument();
    fireEvent.change(within(readings).getByLabelText('Reading B of AFRI-05CB-032-1C-000'), { target: { value: '7.8' } });
    expect(within(readings).getByText('Out')).toBeInTheDocument();
    expect(within(readings).getByText('Reject: an NCR is raised on submitting')).toBeInTheDocument();
    // A row added while measuring, whose tolerance can't be read: the Quality Engineer judges it.
    fireEvent.click(within(readings).getByRole('button', { name: 'Add row to AFRI-05CB-032-1C-000' }));
    fireEvent.change(within(readings).getByLabelText('Feature C of AFRI-05CB-032-1C-000'), { target: { value: 'Thread M12' } });
    fireEvent.change(within(readings).getByLabelText('Tolerance C of AFRI-05CB-032-1C-000'), { target: { value: 'Go / No-go' } });
    fireEvent.change(within(readings).getByLabelText('Reading C of AFRI-05CB-032-1C-000'), { target: { value: 'OK' } });
    fireEvent.change(within(readings).getByLabelText('Pass or fail C of AFRI-05CB-032-1C-000'), { target: { value: 'PASS' } });
    fireEvent.click(within(readings).getByRole('button', { name: 'Save readings' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'MEASURE', data: { parts: [expect.objectContaining({ partNo: 'AFRI-05CB-032-1C-000', features: [
      expect.objectContaining({ measured: '1038.5' }), expect.objectContaining({ measured: '7.8' }),
      expect.objectContaining({ feature: 'Thread M12', measured: 'OK', judged: 'PASS', addedOnFloor: true }),
    ] })] } }));
  });

  it('submits the readings after confirming, then is reviewed and approved on screen (ADR-064)', async () => {
    const parts = [{ partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [{ feature: 'Overall length', nominal: '1038', tolerance: '±2', instrument: '', instrumentId: '', measured: '1039' }] }];
    current = record({ kind: 'INSPECTION_REPORT', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN', title: 'Internal dimensional inspection', fields: { variant: 'INTERNAL', parts } });
    renderDialog();
    let dialog = await screen.findByRole('dialog', { name: /AFRI-02A-1404-06-05-07-01/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Submit' }));
    const confirm = await screen.findByRole('dialog', { name: 'Submit the readings?' });
    expect(within(confirm).getByText(/AFRI-05CB-032-1C-000: accept/)).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Submit' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'SUBMIT', data: { parts: [expect.objectContaining({ partNo: 'AFRI-05CB-032-1C-000' })] } }));
    cleanup();
    // Submitted: the Workshop Manager approves once a Quality Engineer has reviewed it.
    const at = '2026-11-28T08:00:00.000Z';
    current = record({ kind: 'INSPECTION_REPORT', number: 'AFRI-02A-1404-06-05-07-01', status: 'PENDING', title: 'Internal dimensional inspection',
      fields: { variant: 'INTERNAL', parts: [{ ...parts[0], disposition: 'ACCEPTED', features: [{ ...parts[0]!.features[0], result: 'IN' }] }], signatures: { CREATED: { byId: 'u-qe', by: 'M. Khoza', at }, REVIEWED: { byId: 'u-qe2', by: 'S. Dlamini', at } } } });
    auth.id = 'u-wm';
    auth.roles = ['WORKSHOP_MANAGER'];
    mockPost.mockClear();
    renderDialog();
    dialog = await screen.findByRole('dialog', { name: /AFRI-02A-1404-06-05-07-01/ });
    const signatures = within(dialog).getByRole('region', { name: 'Signatures' });
    expect(within(signatures).getByText('S. Dlamini')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Reading A of AFRI-05CB-032-1C-000')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    const approve = await screen.findByRole('dialog', { name: 'Approve this report?' });
    fireEvent.click(within(approve).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'APPROVE' }));
  });

  it('shows a file from its name before anyone saves it, with Download there', async () => {
    current = record({ kind: 'DOCUMENT', number: 'DOC-1404-001', status: 'FILED', title: 'Mill certificate',
      files: [{ id: 'f-7', fileName: 'test-gauge.jpg', contentType: 'image/jpeg', size: 9, uploadedAt: '2026-09-29T10:00:00.000Z', uploadedBy: { id: 'u-qe', name: 'Q. Engineer' } }] });
    mockFetchFile.mockReset().mockResolvedValue(new Blob(['jpeg'], { type: 'image/jpeg' }));
    const made = vi.fn(() => 'blob:shown');
    Object.assign(URL, { createObjectURL: made, revokeObjectURL: vi.fn() });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /DOC-1404-001/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'test-gauge.jpg' }));
    const shown = await screen.findByRole('dialog', { name: 'test-gauge.jpg' });
    expect(await within(shown).findByRole('img', { name: 'test-gauge.jpg' })).toHaveAttribute('src', 'blob:shown');
    expect(mockFetchFile).toHaveBeenCalledWith('f-7');
    // Shown, not saved: nothing is downloaded until Download is pressed.
    expect(mockDownload).not.toHaveBeenCalled();
    expect(within(shown).getByRole('button', { name: 'Download' })).toBeEnabled();
    expect(within(shown).queryByRole('button', { name: 'Print' })).not.toBeInTheDocument();
  });

  it('closes a report signed on paper before from its scan, with a disposition for each part (ADR-059)', async () => {
    current = record({ kind: 'INSPECTION_REPORT', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN', title: 'External dimensional inspection',
      fields: { variant: 'EXTERNAL', drawingNumber: 'AFRI-05CB-032-D002', parts: [
        { partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [{}, {}] }, { partNo: 'AFRI-05CB-032-1C-001', name: 'Nozzle', features: [{}] },
      ] },
      files: [{ id: 'f-9', fileName: 'signed.pdf', contentType: 'application/pdf', size: 9, uploadedAt: '2026-09-29T10:00:00.000Z', signedCopy: true, uploadedBy: { id: 'u-qe', name: 'Q. Engineer' } }] });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /AFRI-02A-1404-06-05-07-01/ });
    expect(within(dialog).queryByRole('region', { name: 'Readings' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close with disposition' }));
    fireEvent.change(within(dialog).getByLabelText('Disposition of AFRI-05CB-032-1C-000'), { target: { value: 'ACCEPTED' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close report' }));
    expect(await within(dialog).findByText('Say whether AFRI-05CB-032-1C-001 is accepted or rejected.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Disposition of AFRI-05CB-032-1C-001'), { target: { value: 'REJECTED' } });
    fireEvent.change(within(dialog).getByLabelText('NCR No. for AFRI-05CB-032-1C-001'), { target: { value: 'NCR-1404-001' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close report' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', {
      action: 'CLOSE', note: null, data: { parts: [{ disposition: 'ACCEPTED', ncrRef: null }, { disposition: 'REJECTED', ncrRef: 'NCR-1404-001' }] },
    }));
  });
});

// ADR-082: an item the document should go under, added to the index from the record form, and the record kept.
const { holdRecordDraft, takeRecordDraft } = await import('../lib/recordDraft');
describe('Adding an index item from a new record', () => {
  function renderWithEditor(path: string) {
    render(
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <Routes>
            <Route path="/quality/:projectNumber/records/new" element={<NewQualityRecord />} />
            <Route path="/quality/:projectNumber/data-pack/index/edit" element={<Landed />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
  }
  async function documentForm() {
    renderWithEditor('/quality/AFRI-1404/records/new?kind=DOCUMENT');
    const form = await screen.findByRole('form', { name: 'New record' });
    return form;
  }

  it('offers it to the Quality Engineer, says a signed index takes a revision, and puts the record aside', async () => {
    const form = await documentForm();
    fireEvent.change(within(form).getByLabelText(/What it is/), { target: { value: 'Paint inspection photo' } });
    const pick = await within(form).findByLabelText(/Data pack index item/);
    await waitFor(() => expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['Choose…', 'Pickle and passivate', 'Add an item to the index…']));
    fireEvent.change(pick, { target: { value: '__add_item__' } });
    // The index here is signed, with no draft: adding an item starts Rev 1, and that is asked first.
    const ask = await screen.findByRole('dialog');
    expect(ask).toHaveTextContent('Start Rev 1 of the index?');
    fireEvent.click(within(ask).getByRole('button', { name: 'Add an item' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404/data-pack/index/edit?add=1&from=record')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    // Put aside as it was, for the trip back.
    expect(takeRecordDraft('AFRI-1404')).toMatchObject({ kind: 'DOCUMENT', title: 'Paint inspection photo', files: [] });
  });

  it('offers it on the index item of a form too', async () => {
    renderWithEditor('/quality/AFRI-1404/records/new?kind=NCR');
    const form = await screen.findByRole('form', { name: 'New record' });
    fireEvent.click(within(form).getByLabelText('Quality'));
    const pick = await within(form).findByLabelText(/Data pack index item/);
    await waitFor(() => expect(within(pick).getAllByRole('option').map((o) => o.textContent)).toEqual(['By its section or kind', 'Pickle and passivate', 'Add an item to the index…']));
    fireEvent.change(pick, { target: { value: '__add_item__' } });
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Add an item' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404/data-pack/index/edit?add=1&from=record')).toBeInTheDocument();
    expect(takeRecordDraft('AFRI-1404')).toMatchObject({ kind: 'NCR', lists: { sources: ['QUALITY'] } });
  });

  it('comes back on browser Back too, without the address saying so', async () => {
    holdRecordDraft('AFRI-1404', { kind: 'DOCUMENT', stepId: '', title: 'Weld map', revision: '', fields: {}, files: [] });
    renderWithEditor('/quality/AFRI-1404/records/new?kind=DOCUMENT');
    expect(await screen.findByLabelText(/What it is/)).toHaveValue('Weld map');
  });

  it("says when the project's index couldn't be loaded, rather than offering sections", async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => {
      if (path === '/projects/AFRI-1404/data-pack-index') throw Object.assign(new Error('down'), { code: 'SERVICE_UNAVAILABLE', status: 503 });
      return base(path);
    });
    const form = await documentForm();
    expect(await within(form).findByRole('button', { name: /try again/i })).toBeInTheDocument();
    expect(within(form).queryByLabelText(/Data pack section/)).not.toBeInTheDocument();
  });

  it('is not offered to someone who does not edit the index', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    const form = await documentForm();
    const pick = await within(form).findByLabelText(/Data pack index item/);
    await waitFor(() => expect(within(pick).getAllByRole('option').length).toBe(2));
    expect(within(pick).queryByRole('option', { name: 'Add an item to the index…' })).not.toBeInTheDocument();
  });

  it('comes back to the record as it was, files listed, with the new item chosen', async () => {
    const base = mockGet.getMockImplementation()!;
    mockGet.mockImplementation(async (path: string) => (path === '/projects/AFRI-1404/data-pack-index'
      ? { signed: null, draft: { revision: 1, items: [{ key: 'k-p', name: 'Pickle and passivate', fixed: null, applicable: true, defaultSection: 'PICKLING' }, { key: 'k-new', name: 'Corrosion Application', fixed: null, applicable: true, defaultSection: null }] } }
      : base(path)));
    const photo = new File(['jpeg'], 'painted.jpg', { type: 'image/jpeg' });
    holdRecordDraft('AFRI-1404', { kind: 'DOCUMENT', stepId: 's-1', title: 'Paint inspection photo', revision: 'A', fields: { description: 'After the top coat' }, files: [photo] });
    renderWithEditor('/quality/AFRI-1404/records/new?resume=1&item=k-new');
    const form = await screen.findByRole('form', { name: 'New record' });
    expect(within(form).getByLabelText(/What it is/)).toHaveValue('Paint inspection photo');
    expect(within(form).getByLabelText(/Description/)).toHaveValue('After the top coat');
    expect(within(form).getByLabelText(/QCP step it concerns/)).toHaveValue('s-1');
    await waitFor(() => expect(within(form).getByLabelText(/Data pack index item/)).toHaveValue('k-new'));
    expect(within(form).getByLabelText('Files kept')).toHaveTextContent('Kept from before: painted.jpg');
    // Taken once: the record put aside is not offered again.
    cleanup();
    renderWithEditor('/quality/AFRI-1404/records/new?kind=DOCUMENT&resume=1');
    expect(await screen.findByRole('form', { name: 'New record' })).toBeInTheDocument();
    expect(screen.getByLabelText(/What it is/)).toHaveValue('');
  });
});
