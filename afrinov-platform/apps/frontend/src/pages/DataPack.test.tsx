// ADR-052 and ADR-053: a project's data pack follows its index. The index is
// drafted from the default, edited, printed, signed by uploading the stamped
// scan and revised; versions are generated, the latest approved, any downloaded.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const { mockGet, mockPost, mockPatch, mockDel, mockDownload, mockDownloadFrom, mockUploadSigned, mockFetchFile, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), mockDel: vi.fn(), mockDownload: vi.fn(), mockDownloadFrom: vi.fn(), mockUploadSigned: vi.fn(), mockFetchFile: vi.fn(),
  auth: { id: 'u-qe', roles: ['QUALITY_ENGINEER'] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch, del: mockDel },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../api/qualityFile', () => ({ downloadDataPack: mockDownload, downloadFrom: mockDownloadFrom, uploadSignedIndex: mockUploadSigned, fetchQualityFile: mockFetchFile }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: auth.id, roles: auth.roles } }) }));

const { DataPackPanel } = await import('./DataPack');
const { EditDataPackIndex, IndexItemsEditor } = await import('./DataPackIndex');
const { ToastProvider } = await import('../components/Toast');
const { PDF_VIEW } = await import('../components/FilePreview');
const { MemoryRouter, Routes, Route } = await import('react-router-dom');

const item = (key: string, name: string, extra: Record<string, unknown> = {}) => ({ key, name, fixed: null, applicable: true, defaultSection: null, defaultKinds: [], ...extra });
const indexRev = (status: 'DRAFT' | 'SIGNED', extra: Record<string, unknown> = {}) => ({
  id: `ix-${status}`, number: 'AFRI-02A-1404-06-05-01', revision: status === 'SIGNED' ? 0 : 1, status, createdBy: { id: 'u-qe', name: 'M. Khoza' },
  items: [item('k-i', 'Index', { fixed: 'INDEX' }), item('k-q', 'QCP – Quality Control Plan', { fixed: 'QCP' }), item('k-d', 'Drawings', { defaultSection: 'DRAWING' }), item('k-p', 'Pickle and passivate')],
  signedCopy: status === 'SIGNED' ? { fileName: 'Index signed.pdf', contentType: 'application/pdf', size: 2048, uploadedBy: { name: 'M. Khoza' }, uploadedAt: '2026-09-22T10:00:00.000Z' } : null,
  signOffs: {}, signedIn: status === 'SIGNED' ? 'PAPER' : null,
  ...extra,
});
const pack = (version: number, extra: Record<string, unknown> = {}) => ({
  id: `p-${version}`, version, status: 'DRAFT', pageCount: 7, size: 20480, gaps: [], index: { revision: 0, signed: true },
  generatedBy: { id: 'u-qe', name: 'M. Khoza' }, generatedAt: '2026-11-26T10:00:00.000Z', approvedBy: null, approvedAt: null, ...extra,
});
// The shared section list (ADR-080): a retired section is offered only where it is already chosen.
const SECTIONS_LIST = [
  { code: 'DRAWING', label: 'Drawings', position: 1, active: true }, { code: 'PICKLING', label: 'Pickling and passivation', position: 2, active: false },
  { code: 'HARDNESS', label: 'Hardness reports', position: 3, active: true }, { code: 'OTHER', label: 'Other', position: 4, active: true },
];
// ADR-082: the project's records, placed under the items as the editor shows them.
const RECORDS = [
  { id: 'r-1', number: 'DOC-1404-001', title: 'GA drawing', kind: 'DOCUMENT', status: 'FILED', section: 'DRAWING', indexItemKey: null },
  { id: 'r-2', number: 'DOC-1404-002', title: 'Pickling certificate', kind: 'DOCUMENT', status: 'FILED', section: 'OTHER', indexItemKey: 'k-p' },
  { id: 'r-3', number: 'DOC-1404-003', title: 'Withdrawn', kind: 'DOCUMENT', status: 'WITHDRAWN', section: 'DRAWING', indexItemKey: null },
];
let overview: Record<string, unknown>;
const opened = vi.fn();
let indexes: Record<string, unknown>;

// The tab, and the page its Edit opens (the index is edited on a page of its own).
function renderPanel() {
  render(
    <MemoryRouter initialEntries={['/quality/AFRI-1404?tab=pack']}>
      <ToastProvider>
        <Routes>
          <Route path="/quality/:projectNumber/data-pack/index/edit" element={<EditDataPackIndex />} />
          <Route path="*" element={<DataPackPanel projectNumber="AFRI-1404" closed={false} onOpenRecord={opened} />} />
        </Routes>
      </ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.id = 'u-qe'; auth.roles = ['QUALITY_ENGINEER'];
  indexes = { number: 'AFRI-02A-1404-06-05-01', signed: indexRev('SIGNED'), draft: null, revisions: [] };
  overview = {
    projectNumber: 'AFRI-1404', number: 'AFRI-02A-1404-06-05-14', hasPlan: true,
    index: { id: 'ix-SIGNED', number: 'AFRI-02A-1404-06-05-01', revision: 0, status: 'SIGNED' },
    items: [
      { key: 'k-i', name: 'Index', fixed: 'INDEX', applicable: true, records: [] },
      { key: 'k-q', name: 'QCP – Quality Control Plan', fixed: 'QCP', applicable: true, records: [] },
      { key: 'k-d', name: 'Drawings', fixed: null, applicable: true, records: [{ id: 'r-1', number: 'DOC-1404-001', title: 'GA drawing', kind: 'DOCUMENT', files: 1 }] },
      { key: 'k-p', name: 'Pickle and passivate', fixed: null, applicable: true, records: [] },
    ],
    outside: [{ id: 'r-9', number: 'DOC-1404-009', title: 'Final product photo', kind: 'DOCUMENT' }],
    gaps: ['Pickle and passivate: nothing filed'],
    packs: [pack(2), pack(1, { gaps: ['Pickle and passivate: nothing filed'] })],
  };
  mockGet.mockReset().mockImplementation(async (path: string) => (path === '/quality-document-sections' ? SECTIONS_LIST : path.endsWith('/quality-records') ? RECORDS : path.endsWith('/data-pack-index') ? indexes : overview));
  mockPost.mockReset().mockResolvedValue({});
  mockPatch.mockReset().mockResolvedValue({});
  mockDel.mockReset().mockResolvedValue({});
  mockDownload.mockReset().mockResolvedValue(undefined);
  mockDownloadFrom.mockReset().mockResolvedValue(undefined);
  mockUploadSigned.mockReset().mockResolvedValue({});
});

// ADR-077 (amending ADR-071): signed off in the system by the Quality Engineer alone, as Afrinov Quality.
const signOff = (id: string, name: string, remark: string | null = null) => ({
  by: { id, name }, role: 'QUALITY_ENGINEER', roleLabel: 'Quality Engineer', initialAndSurname: name, at: '2026-11-28T09:00:00.000Z', remark,
});

describe('Data pack index signed off in the system by the Quality Engineer (ADR-077)', () => {
  it('has Afrinov Quality alone in the approval block, and its sign-off signs the index', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    renderPanel();
    const approval = await screen.findByRole('table', { name: 'Approval' });
    expect(within(approval).queryByText('Afrinov Workshop')).not.toBeInTheDocument();
    expect(within(approval).getAllByRole('row')).toHaveLength(2);
    fireEvent.click(within(approval).getByRole('button', { name: 'Sign-off as Afrinov Quality' }));
    const dialog = await screen.findByRole('dialog', { name: 'Sign-off index Rev 1 as Afrinov Quality?' });
    expect(within(dialog).getByText(/Rev 1 lists what the data pack for AFRI-1404 will hold\. The index is signed and replaces Rev 0/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Remark (optional)'), { target: { value: 'Agreed with the client' } });
    // The server signs it; the index shown is then the signed one.
    mockPost.mockImplementationOnce(async () => {
      indexes = { ...indexes, draft: null, signed: indexRev('SIGNED', { revision: 1, signedCopy: null, signedIn: 'SYSTEM', signOffs: { QUALITY: signOff('u-qe', 'M. Khoza', 'Agreed with the client') } }) };
      return indexes.signed;
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign-off' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/data-pack-indexes/ix-DRAFT/sign-offs', { party: 'QUALITY', remark: 'Agreed with the client' }));
    const index = screen.getByRole('region', { name: 'Index' });
    expect(await within(index).findByText('Agreed with the client')).toBeInTheDocument();
    expect(within(index).getByText('Signed')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: /Sign-off index Rev 1/ })).not.toBeInTheDocument();
  });

  it('offers no sign-off, send-back or take-back to the Workshop Manager or the Director', async () => {
    for (const roles of [['WORKSHOP_MANAGER'], ['DIRECTOR']]) {
      auth.id = 'u-wm'; auth.roles = roles;
      indexes = { ...indexes, draft: indexRev('DRAFT') };
      renderPanel();
      const approval = await screen.findByRole('table', { name: 'Approval' });
      for (const name of [/Sign-off/, 'Send back', 'Take back']) expect(within(approval).queryByRole('button', { name })).not.toBeInTheDocument();
      cleanup();
    }
  });

  it('prints one signed off in the system, showing only Afrinov Quality', async () => {
    indexes = { ...indexes, draft: null, signed: indexRev('SIGNED', { signedCopy: null, signedIn: 'SYSTEM', signOffs: { QUALITY: signOff('u-qe', 'M. Khoza') } }) };
    renderPanel();
    const index = await screen.findByRole('region', { name: 'Index' });
    expect(within(index).getAllByText('Signed off in system')).toHaveLength(1);
    expect(within(index).getByText('M. Khoza')).toBeInTheDocument();
    expect(within(index).queryByRole('button', { name: 'Signed copy' })).not.toBeInTheDocument();
    fireEvent.click(within(index).getByRole('button', { name: 'Print' }));
    expect(mockDownloadFrom).toHaveBeenCalledWith('/data-pack-indexes/ix-SIGNED/print', 'AFRI-02A-1404-06-05-01 Index Rev 0.pdf');
  });
});

describe('Data pack tab after a record changes', () => {
  // A change to a record (counted in refresh) reloads the tab while it is open; a tab opened later loads once.
  it('loads once when opened after a change, and again only when another change comes', async () => {
    const panel = (refresh: number) => (
      <MemoryRouter initialEntries={['/quality/AFRI-1404?tab=pack']}>
        <ToastProvider><DataPackPanel projectNumber="AFRI-1404" closed={false} refresh={refresh} onOpenRecord={opened} /></ToastProvider>
      </MemoryRouter>
    );
    const overviewCalls = () => mockGet.mock.calls.filter(([p]) => p === '/projects/AFRI-1404/data-pack').length;
    const { rerender } = render(panel(2));
    expect(await screen.findByRole('region', { name: 'Index' })).toBeInTheDocument();
    await waitFor(() => expect(overviewCalls()).toBe(1));
    rerender(panel(3));
    await waitFor(() => expect(overviewCalls()).toBe(2));
  });
});

describe('Data pack index', () => {
  it('shows the signed index, the records under each item, and what is outside the pack', async () => {
    renderPanel();
    const index = await screen.findByRole('region', { name: 'Index' });
    expect(within(index).getByText('Signed')).toBeInTheDocument();
    // Each record under its item by number and title, opened over this tab when clicked.
    fireEvent.click(within(index).getByRole('button', { name: 'DOC-1404-001 GA drawing' }));
    expect(opened).toHaveBeenCalledWith('r-1');
    expect(within(index).getByText('No records filed under this item yet')).toBeInTheDocument();
    expect(within(index).getByText(/Not in the pack .*DOC-1404-009 Final product photo/)).toBeInTheDocument();
    expect(screen.getByText('Pickle and passivate: nothing filed')).toBeInTheDocument();
    expect(within(index).queryByText(/no item on this index/)).not.toBeInTheDocument();
  });

  it('warns when a kind of form has no item on the index to go under (ADR-082)', async () => {
    overview = { ...overview, unplaced: ['COC', 'CYLINDER_TEST'] };
    renderPanel();
    const index = await screen.findByRole('region', { name: 'Index' });
    expect(within(index).getByRole('status')).toHaveTextContent('COCs and Pressure tests have no item on this index: a record of these kinds would be left out of the pack unless filed under an item by hand, from the record.');
  });

  it('prints only a draft for signing, and starts a revision of a signed one', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Print for signing' }));
    expect(mockDownloadFrom).toHaveBeenCalledWith('/data-pack-indexes/ix-DRAFT/print', 'AFRI-02A-1404-06-05-01 Index Rev 1.pdf');
    cleanup();
    indexes = { ...indexes, draft: null };
    renderPanel();
    // A signed index is downloaded as signed, never printed again as if new.
    fireEvent.click(await screen.findByRole('button', { name: 'Signed copy' }));
    expect(mockDownloadFrom).toHaveBeenCalledWith('/data-pack-indexes/ix-SIGNED/signed-copy', 'Index signed.pdf');
    expect(screen.queryByRole('button', { name: 'Print for signing' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New revision' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/data-pack-indexes/ix-SIGNED/revisions', {}, { idempotencyKey: expect.any(String) }));
  });

  it('edits a draft revision and signs it by uploading the stamped scan', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    renderPanel();
    expect(await screen.findByText('Rev 1 is being drafted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    // A page of its own, not a dialog.
    expect(await screen.findByRole('heading', { name: 'Edit AFRI-02A-1404-06-05-01 Rev 1' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Item 1 applicable')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Item 4 applicable'));
    fireEvent.change(screen.getByLabelText('Item 3 description'), { target: { value: 'GA drawings' } });
    // ADR-082: what each item takes is a line, not edited here, with what is filed under it.
    expect(screen.getByLabelText('Item 3 filed')).toHaveTextContent('Filed: DOC-1404-001 GA drawing');
    // A filed record opens in a new tab, so the edits on the page are kept.
    const link = within(screen.getByLabelText('Item 3 filed')).getByRole('link', { name: 'DOC-1404-001 GA drawing' });
    expect(link).toHaveAttribute('href', '/quality/AFRI-1404?tab=records&record=r-1');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByLabelText('Item 4 filed')).toHaveTextContent('Not applicable: nothing under it goes in the pack.');
    expect(screen.getByRole('listitem', { name: 'Item 4' })).toHaveTextContent('Goes here automatically: nothing while it is not applicable');
    expect(screen.getByRole('listitem', { name: 'Item 3' })).toHaveTextContent('Goes here automatically: documents in Drawings');
    // No item takes any form on this index: every kind would be left out.
    expect(screen.getByText('NCRs, Concessions, Technical queries, COCs, Inspection reports, Pressure tests and Flow tests have no item on this index')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Change what item/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Item 4 documents')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Item 4 applicable'));
    expect(screen.getByLabelText('Item 4 filed')).toHaveTextContent('Filed: DOC-1404-002');
    fireEvent.click(screen.getByLabelText('Item 4 applicable'));
    fireEvent.click(screen.getByRole('button', { name: 'Save index' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalled());
    // Saved: back on the Data pack tab.
    expect(await screen.findByRole('region', { name: 'Index' })).toBeInTheDocument();
    const [path, body] = mockPatch.mock.calls[0]!;
    expect(path).toBe('/data-pack-indexes/ix-DRAFT');
    expect(body.items.map((i: { name: string; applicable: boolean }) => [i.name, i.applicable])).toEqual([
      ['Index', true], ['QCP – Quality Control Plan', true], ['GA drawings', true], ['Pickle and passivate', false],
    ]);
    expect(body.items[2].key).toBe('k-d');

    const file = new File(['%PDF-1.4'], 'Index signed.pdf', { type: 'application/pdf' });
    fireEvent.change(screen.getByLabelText('Upload signed copy'), { target: { files: [file] } });
    await waitFor(() => expect(mockUploadSigned).toHaveBeenCalledWith('ix-DRAFT', file));
  });

  it('asks before discarding changes on the edit page, and leaves at once when nothing changed', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    renderPanel();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('region', { name: 'Index' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(await screen.findByLabelText('Item 3 description'), { target: { value: 'GA drawings' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const confirm = await screen.findByRole('dialog', { name: 'Discard changes to the index?' });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Item 3 description')).toHaveValue('GA drawings');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard changes to the index?' })).getByRole('button', { name: 'Discard' }));
    expect(await screen.findByRole('region', { name: 'Index' })).toBeInTheDocument();
    expect(mockPatch).not.toHaveBeenCalled();
  });

  it('shows the edit page only to the Quality Engineer, and only for a draft', async () => {
    renderPanel();
    await screen.findByRole('region', { name: 'Index' });
    cleanup();
    render(<MemoryRouter initialEntries={['/quality/AFRI-1404/data-pack/index/edit']}><ToastProvider><Routes><Route path="/quality/:projectNumber/data-pack/index/edit" element={<EditDataPackIndex />} /></Routes></ToastProvider></MemoryRouter>);
    expect(await screen.findByText('No draft index to edit')).toBeInTheDocument();
    cleanup();
    auth.roles = ['WORKSHOP_MANAGER'];
    render(<MemoryRouter initialEntries={['/quality/AFRI-1404/data-pack/index/edit']}><ToastProvider><Routes><Route path="/quality/:projectNumber/data-pack/index/edit" element={<EditDataPackIndex />} /></Routes></ToastProvider></MemoryRouter>);
    expect(screen.getByText('Your role cannot edit the data pack index')).toBeInTheDocument();
  });

  it('offers to draft the index from the default when there is none', async () => {
    indexes = { number: 'AFRI-02A-1404-06-05-01', signed: null, draft: null, revisions: [] };
    overview = { ...overview, index: null, items: [], outside: [], packs: [], gaps: ['There is no data pack index yet: draft it from the template.'] };
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Generate the data pack' })).toBeDisabled();
    // Once drafted, the page reloads and shows the draft.
    mockPost.mockImplementation(async () => {
      indexes = { ...indexes, draft: indexRev('DRAFT', { revision: 0 }) };
      return indexes.draft;
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Draft from the default' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/data-pack-index', {}, { idempotencyKey: expect.any(String) }));
    const index = await screen.findByRole('region', { name: 'Index' });
    expect(await within(index).findByText('Not signed')).toBeInTheDocument();
    expect(within(index).getByRole('button', { name: 'Edit' })).toBeInTheDocument();
    expect(screen.queryByText('No index yet')).not.toBeInTheDocument();
  });

  it("shows the index request's own failure, not an offer to draft another", async () => {
    mockGet.mockImplementation(async (path: string) => {
      if (path.endsWith('/data-pack-index')) throw { code: 'INTERNAL_ERROR', message: 'Something failed.' };
      return { ...overview, index: null };
    });
    renderPanel();
    expect(await screen.findByRole('region', { name: 'Index' })).toBeInTheDocument();
    expect(await within(screen.getByRole('region', { name: 'Index' })).findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('No index yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Draft from the default' })).not.toBeInTheDocument();
  });
});

describe('Data pack versions', () => {
  it('generates only once nothing is missing (ADR-083)', async () => {
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Generate a new version' })).toBeDisabled();
    expect(screen.getByText('Generated once everything above is closed.')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });

  it('signs the index off only once every applicable item has something filed (ADR-083)', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    overview = { ...overview, index: { id: 'ix-DRAFT', number: 'AFRI-02A-1404-06-05-01', revision: 1, status: 'DRAFT' } };
    renderPanel();
    const index = await screen.findByRole('region', { name: 'Index' });
    expect(await within(index).findByRole('button', { name: 'Sign-off as Afrinov Quality' })).toBeDisabled();
    expect(within(index).getByLabelText('Upload signed copy')).toBeDisabled();
    expect(within(index).getByLabelText('Sign-off waits')).toHaveTextContent('Still nothing under: Pickle and passivate. File a record under each, or mark it not applicable.');
    cleanup();
    // Filed under it, or marked not applicable: it is signed off.
    overview = { ...overview, items: (overview.items as Array<Record<string, unknown>>).map((i) => (i.key === 'k-p' ? { ...i, applicable: false } : i)) };
    renderPanel();
    const ready = await screen.findByRole('region', { name: 'Index' });
    expect(await within(ready).findByRole('button', { name: 'Sign-off as Afrinov Quality' })).toBeEnabled();
    expect(within(ready).queryByLabelText('Sign-off waits')).not.toBeInTheDocument();
  });

  it('generates a version to review, approves only the latest draft, and downloads any', async () => {
    overview = { ...overview, gaps: [] };
    renderPanel();
    expect(await screen.findByText('Nothing is missing: generate the data pack, review it, then approve it.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Generate a new version' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/projects/AFRI-1404/data-packs', {}, { idempotencyKey: expect.any(String) }));
    const table = screen.getByRole('table', { name: 'Data pack versions' });
    const v1 = within(table).getByText('v1').closest('tr')!;
    expect(within(v1).queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    fireEvent.click(within(v1).getByRole('button', { name: 'Download' }));
    expect(mockDownload).toHaveBeenCalledWith('p-1', 'AFRI-02A-1404-06-05-14 Data Pack v1.pdf');
    fireEvent.click(within(within(table).getByText('v2').closest('tr')!).getByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog', { name: 'Approve version 2?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/data-packs/p-2/approve', {}));
  });

  it('lets others read and download, but not change the index or the pack', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    renderPanel();
    expect(await screen.findByRole('button', { name: 'Signed copy' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New revision' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Generate/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Download' })).toHaveLength(2);
  });
});

// ADR-082: opened from a new record to add the item it goes under, then back to the record with the item chosen.
const { useLocation } = await import('react-router-dom');
describe('Index editor opened from a new record', () => {
  function Landed() { const l = useLocation(); return <p>Landed on {l.pathname}{l.search}</p>; }
  function renderForRecord() {
    render(
      <MemoryRouter initialEntries={['/quality/AFRI-1404/data-pack/index/edit?add=1&from=record']}>
        <ToastProvider>
          <Routes>
            <Route path="/quality/:projectNumber/data-pack/index/edit" element={<EditDataPackIndex />} />
            <Route path="/quality/:projectNumber/records/new" element={<Landed />} />
          </Routes>
        </ToastProvider>
      </MemoryRouter>,
    );
  }

  it('edits a signed index as its next revision, started on saving, and returns with the new item', async () => {
    const started = indexRev('DRAFT', { id: 'ix-R1' });
    mockPost.mockResolvedValue(started);
    mockPatch.mockImplementation(async (_path: string, body: { items: Array<Record<string, unknown>> }) => ({ ...started, items: body.items.map((i, n) => ({ ...i, key: i.key ?? `k-new-${n}` })) }));
    renderForRecord();
    expect(await screen.findByRole('heading', { name: 'Edit AFRI-02A-1404-06-05-01: Rev 1' })).toBeInTheDocument();
    expect(screen.getByText('Add the item your record goes under')).toBeInTheDocument();
    // The new item is below the others, ready to name.
    const named = screen.getByLabelText('Item 5 description');
    expect(named).toHaveValue('');
    expect(named).toHaveFocus();
    fireEvent.change(named, { target: { value: 'Corrosion Application' } });
    // Nothing is started until it is saved.
    expect(mockPost).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save index' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/data-pack-indexes/ix-SIGNED/revisions', {}, { idempotencyKey: expect.any(String) }));
    expect(mockPatch.mock.calls[0]![0]).toBe('/data-pack-indexes/ix-R1');
    expect((mockPatch.mock.calls[0]![1] as { items: Array<{ name: string }> }).items.map((i) => i.name).at(-1)).toBe('Corrosion Application');
    expect(await screen.findByText('Landed on /quality/AFRI-1404/records/new?resume=1&item=k-new-4')).toBeInTheDocument();
  });

  it('returns with the item added in place of the one it opened with', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    mockPatch.mockImplementation(async (_path: string, body: { items: Array<Record<string, unknown>> }) => ({ ...indexRev('DRAFT'), items: body.items.map((i, n) => ({ ...i, key: i.key ?? `k-new-${n}` })) }));
    renderForRecord();
    expect(await screen.findByLabelText('Item 5 description')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Remove item 5' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }));
    fireEvent.change(screen.getByLabelText('Item 5 description'), { target: { value: 'Corrosion Application' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save index' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404/records/new?resume=1&item=k-new-4')).toBeInTheDocument();
  });

  it('edits the draft when there is one, and Cancel goes back to the record', async () => {
    indexes = { ...indexes, draft: indexRev('DRAFT') };
    renderForRecord();
    expect(await screen.findByRole('heading', { name: 'Edit AFRI-02A-1404-06-05-01 Rev 1' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    // The blank item is a change: leaving asks first.
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('Landed on /quality/AFRI-1404/records/new?resume=1')).toBeInTheDocument();
    expect(mockPost).not.toHaveBeenCalled();
  });
});

describe('What an index item takes automatically', () => {
  it('names the reports an Inspection or Test item takes when no item takes them by kind', () => {
    render(<MemoryRouter><IndexItemsEditor withApplicable initial={[item('k-r', 'Reports', { defaultSection: 'INSPECTION' }), item('k-t', 'Tests', { defaultSection: 'TEST' }), item('k-c', 'Certificates', { defaultKinds: ['COC'] })]} saving={false} onCancel={() => undefined} onSave={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('listitem', { name: 'Item 1' })).toHaveTextContent(/Goes here automatically: documents in .+, Inspection reports$/);
    expect(screen.getByRole('listitem', { name: 'Item 2' })).toHaveTextContent(/Goes here automatically: documents in .+, Pressure tests, Flow tests$/);
    expect(screen.getByRole('listitem', { name: 'Item 3' })).toHaveTextContent('Goes here automatically: COCs');
  });
});

describe('A filed record in the index editor', () => {
  it('shows a record with a single file as that file, and opens one with more as the record', async () => {
    mockGet.mockReset().mockImplementation(async (path: string) => (path === '/quality-records/r-1'
      ? { id: 'r-1', files: [{ id: 'f-1', fileName: 'GA drawing.pdf' }] } : SECTIONS_LIST));
    mockFetchFile.mockReset().mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:shown'), revokeObjectURL: vi.fn() });
    const records = [
      { id: 'r-1', number: 'DOC-1404-001', title: 'GA drawing', kind: 'DOCUMENT', status: 'FILED', section: 'DRAWING', indexItemKey: null, files: 1 },
      { id: 'r-2', number: 'DOC-1404-002', title: 'Weld map', kind: 'DOCUMENT', status: 'FILED', section: 'DRAWING', indexItemKey: null, files: 2 },
    ];
    render(<MemoryRouter><IndexItemsEditor withApplicable initial={[item('k-d', 'Drawings', { defaultSection: 'DRAWING' })]} records={records} recordHref={(id) => `/r/${id}`} saving={false} onCancel={() => undefined} onSave={() => undefined} /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'DOC-1404-002 Weld map' })).toHaveAttribute('href', '/r/r-2');
    fireEvent.click(screen.getByRole('button', { name: 'DOC-1404-001 GA drawing' }));
    // Named by the file once found, and shown, not saved.
    const shown = await screen.findByRole('dialog', { name: 'GA drawing.pdf' });
    expect(within(shown).getByTitle('GA drawing.pdf, shown')).toHaveAttribute('src', `blob:shown${PDF_VIEW}`);
    expect(within(shown).getByRole('button', { name: 'Print' })).toBeInTheDocument();
    expect(mockFetchFile).toHaveBeenCalledWith('f-1');
    expect(mockDownloadFrom).not.toHaveBeenCalled();
  });
});
