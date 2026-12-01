// ADR-051: a project's quality records. NCRs, concessions, technical queries,
// the Certificate of Conformance and filed documents, each with its form, its
// files and what each role may do with it next.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, mockDel, mockUpload, mockSigned, mockDownload, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn(), mockUpload: vi.fn(), mockSigned: vi.fn(), mockDownload: vi.fn(),
  auth: { id: 'u-qe', roles: ['QUALITY_ENGINEER'] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: mockDel },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../api/qualityFile', () => ({ uploadQualityFile: mockUpload, downloadQualityFile: vi.fn(), uploadRecordSignedCopy: mockSigned, downloadFrom: mockDownload }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: auth.id, name: 'M. Khoza', roles: auth.roles } }) }));

const { RecordsPanel, RecordDialog, NewQualityRecord } = await import('./QualityRecords');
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

beforeEach(() => {
  auth.id = 'u-qe';
  auth.roles = ['QUALITY_ENGINEER'];
  current = record();
  plansNow = { approved: planFigures, draft: null };
  mockGet.mockReset().mockImplementation(async (path: string) => {
    if (path.startsWith('/quality-records/')) return current;
    if (path === '/projects/AFRI-1404/quality-plans') return plansNow;
    if (path === '/projects/AFRI-1404/quality-records?kind=COC') return [];
    if (path === '/projects/AFRI-1404/data-pack-index') return { signed: { items: [{ key: 'k-i', name: 'Index', fixed: 'INDEX' }, { key: 'k-q', name: 'QCP – Quality Control Plan', fixed: 'QCP' }, { key: 'k-p', name: 'Pickle and passivate', fixed: null }] }, draft: null };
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
  it('records a concession\'s outcome only from its signed copy, by the Quality Engineer, and a COC is the Quality Engineer\'s (ADR-058)', () => {
    const r = record() as never;
    const signed = record({ files: [{ id: 'f-9', fileName: 'CR signed.pdf', contentType: 'application/pdf', size: 9, uploadedAt: '2026-09-29T10:00:00.000Z', signedCopy: true, uploadedBy: { id: 'u-qe', name: 'Q. Engineer' } }] }) as never;
    expect(recordActions(r, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: true, approve: false, reject: false });
    expect(recordActions(signed, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ approve: true, reject: true });
    expect(recordActions(signed, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ uploadSigned: true, approve: false, reject: false });
    expect(recordActions(signed, { id: 'u-x', roles: ['ADMIN'] })).toMatchObject({ approve: false, reject: false });
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).not.toContain('COC');
    expect(kindsRaisedBy({ roles: ['QUALITY_ENGINEER'] })).toContain('COC');
    expect(kindsRaisedBy({ roles: ['DIRECTOR'] })).toEqual([]);
  });

  it('prints the forms signed on paper, and closes an inspection report only once its signed copy is in (ADR-054)', () => {
    const report = record({ kind: 'INSPECTION_REPORT', status: 'OPEN', fields: {} }) as never;
    const signed = record({ kind: 'INSPECTION_REPORT', status: 'OPEN', fields: {}, files: [{ id: 'f-9', signedCopy: true }] }) as never;
    expect(kindsRaisedBy({ roles: ['WORKSHOP_MANAGER'] })).toContain('INSPECTION_REPORT');
    expect(recordActions(report, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: true, closeReport: false });
    expect(recordActions(signed, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ closeReport: true });
    expect(recordActions(signed, { id: 'u-wm', roles: ['WORKSHOP_MANAGER'] })).toMatchObject({ uploadSigned: true, closeReport: false });
    expect(recordActions(record({ kind: 'COC', status: 'ISSUED', fields: {} }) as never, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: true, uploadSigned: true });
    expect(recordActions(record({ kind: 'NCR', status: 'OPEN', fields: {} }) as never, { id: 'u-qe', roles: ['QUALITY_ENGINEER'] })).toMatchObject({ print: false, uploadSigned: false });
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
    expect(await within(dialog).findByText('Choose the data pack section the document goes in.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Data pack section/), { target: { value: 'MATERIAL_CERTIFICATE' } });
    fireEvent.change(within(dialog).getByLabelText(/What it is/), { target: { value: 'Mill certificate, 65NB pipe' } });
    fireEvent.change(within(dialog).getByLabelText(/QCP step it concerns/), { target: { value: 's-1' } });
    const file = new File(['%PDF-1.4'], 'mill.pdf', { type: 'application/pdf' });
    fireEvent.change(within(dialog).getByLabelText(/^Files/), { target: { files: [file] } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'File document' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'DOCUMENT', section: 'MATERIAL_CERTIFICATE', title: 'Mill certificate, 65NB pipe', stepId: 's-1',
    }), { idempotencyKey: expect.any(String) }));
    await waitFor(() => expect(mockUpload).toHaveBeenCalledWith('r-2', file));
    expect(await screen.findByText('Landed on /quality/AFRI-1404?tab=records&record=r-2')).toBeInTheDocument();
  });

  it('prepares a dimensional inspection report with its parts and what to measure on each', async () => {
    renderRoutes('/quality/AFRI-1404/records/new');
    const dialog = await screen.findByRole('form', { name: 'New record' });
    fireEvent.change(within(dialog).getByLabelText(/^Kind/), { target: { value: 'INSPECTION_REPORT' } });
    expect(within(dialog).queryByLabelText(/^Files/)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/^Drawing Type/), { target: { value: 'EXTERNAL' } });
    // Laid out as the sheet, each part starting with rows A to L (ADR-059).
    expect(within(dialog).getByText('EXTERNAL | GA DRAWING REFERENCE')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Part 1 feature L')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Part 1 feature M')).not.toBeInTheDocument();
    for (const L of ['L', 'K', 'J', 'I', 'H', 'G', 'F', 'E', 'D']) fireEvent.click(within(dialog).getByRole('button', { name: `Remove row ${L} of part 1` }));
    fireEvent.change(within(dialog).getByLabelText('Part 1 number'), { target: { value: 'AFRI-05CB-032-1C-000' } });
    fireEvent.change(within(dialog).getByLabelText('Part 1 name'), { target: { value: 'Secondary Manifold' } });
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
      kind: 'INSPECTION_REPORT',
      fields: expect.objectContaining({ variant: 'EXTERNAL', parts: [{ partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [
        expect.objectContaining({ feature: 'Overall Length', nominal: '1045', instrument: 'Measuring Tape' }), expect.objectContaining({ feature: 'Hole Distance', instrument: 'Feeler Gauge' }),
        // Row C kept blank, for the floor to write in.
        expect.objectContaining({ feature: '' }),
      ] }] }),
    }), { idempotencyKey: expect.any(String) }));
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
    fireEvent.click(within(form).getByRole('button', { name: 'Issue certificate' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/quality-records', expect.objectContaining({
      kind: 'COC',
      fields: expect.objectContaining({ orderNumber: '4500606170', itemDescription: 'Hot Air Distribution Outlet Manifold', deliveryAddress: 'Northam Platinum', drawingNumber: 'As Per Sample', quantity: '30', statement: expect.stringContaining('certifies') }),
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
  it('prints a concession to sign on paper, and offers no outcome until its signed copy is in (ADR-058)', async () => {
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    expect(within(dialog).getByText('Hole distance from top changed from 8 mm to 7 mm')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Record as approved' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print to sign' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'CR-1404-001.pdf');
    expect(within(dialog).getByLabelText('Upload signed copy')).toBeInTheDocument();
  });

  it('records the outcome signed on the form, asking for the reasons of a rejection', async () => {
    current = record({ files: [{ id: 'f-9', fileName: 'CR signed.pdf', contentType: 'application/pdf', size: 9, uploadedAt: '2026-09-29T10:00:00.000Z', signedCopy: true, uploadedBy: { id: 'u-qe', name: 'Q. Engineer' } }] });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /CR-1404-001/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as rejected' }));
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Record as rejected' }).at(-1)!);
    expect(await within(dialog).findByText('Give the reasons for rejecting it, as written on the form.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Record as approved' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', { action: 'APPROVE' }));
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

  it('prints an inspection report, takes its signed copy, and closes it with a disposition for each part (ADR-059)', async () => {
    current = record({ kind: 'INSPECTION_REPORT', number: 'AFRI-02A-1404-06-05-07-01', status: 'OPEN', title: 'External dimensional inspection',
      fields: { variant: 'EXTERNAL', drawingNumber: 'AFRI-05CB-032-D002', parts: [
        { partNo: 'AFRI-05CB-032-1C-000', name: 'Secondary Manifold', features: [{}, {}] }, { partNo: 'AFRI-05CB-032-1C-001', name: 'Nozzle', features: [{}] },
      ] } });
    renderDialog();
    const dialog = await screen.findByRole('dialog', { name: /AFRI-02A-1404-06-05-07-01/ });
    expect(within(dialog).getByText(/AFRI-05CB-032-1C-000 Secondary Manifold \(2 rows\)/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Close with disposition' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Print to sign' }));
    expect(mockDownload).toHaveBeenCalledWith('/quality-records/r-1/print', 'AFRI-02A-1404-06-05-07-01.pdf');
    const scan = new File(['%PDF-1.4'], 'signed.pdf', { type: 'application/pdf' });
    current = { ...current, files: [{ id: 'f-9', fileName: 'signed.pdf', contentType: 'application/pdf', size: 9, uploadedAt: '2026-09-29T10:00:00.000Z', signedCopy: true, uploadedBy: { id: 'u-qe', name: 'Q. Engineer' } }] } as never;
    fireEvent.change(within(dialog).getByLabelText('Upload signed copy'), { target: { files: [scan] } });
    await waitFor(() => expect(mockSigned).toHaveBeenCalledWith('r-1', scan));
    expect(await within(dialog).findByText('Signed copy')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close with disposition' }));
    fireEvent.change(within(dialog).getByLabelText('Disposition of AFRI-05CB-032-1C-000'), { target: { value: 'ACCEPTED' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close report' }));
    expect(await within(dialog).findByText('Say whether AFRI-05CB-032-1C-001 is accepted or rejected.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Disposition of AFRI-05CB-032-1C-001'), { target: { value: 'REJECTED' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close report' }));
    expect(await within(dialog).findByText(/Give the NCR raised for each rejected part/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('NCR No. for AFRI-05CB-032-1C-001'), { target: { value: 'NCR-1404-001' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close report' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-records/r-1/actions', {
      action: 'CLOSE', note: null, data: { parts: [{ disposition: 'ACCEPTED', ncrRef: null }, { disposition: 'REJECTED', ncrRef: 'NCR-1404-001' }] },
    }));
  });
});
