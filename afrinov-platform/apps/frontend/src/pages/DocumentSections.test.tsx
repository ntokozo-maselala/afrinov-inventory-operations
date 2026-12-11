// ADR-079: the data pack's sections, one list for every project, kept by the
// Quality Engineer: renamed, moved, retired and restored, never deleted.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { mockGet, mockPost, mockPatch, auth } = vi.hoisted(() => ({
  mockGet: vi.fn(), mockPost: vi.fn(), mockPatch: vi.fn(), auth: { roles: ['QUALITY_ENGINEER'] as string[] },
}));
vi.mock('../api/client', () => ({
  api: { get: mockGet, post: mockPost, patch: mockPatch },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-1', name: 'M. Khoza', roles: auth.roles } }) }));

const { DocumentSections } = await import('./DocumentSections');
const { ToastProvider } = await import('../components/Toast');
const { similarSections } = await import('../lib/qualityRecords');

const LIST = [
  { code: 'DRAWING', label: 'Drawings', position: 1, active: true },
  { code: 'NDE', label: 'NDE reports and procedures', position: 2, active: true },
  { code: 'HARDNESS', label: 'Hardness reports', position: 3, active: false },
  { code: 'OTHER', label: 'Other', position: 4, active: true },
];

const renderPage = () => render(<ToastProvider><MemoryRouter><DocumentSections /></MemoryRouter></ToastProvider>);

beforeEach(() => {
  auth.roles = ['QUALITY_ENGINEER'];
  mockGet.mockReset().mockResolvedValue(LIST);
  mockPost.mockReset();
  mockPatch.mockReset().mockResolvedValue({});
});

describe('similarSections', () => {
  it('finds the same name differently spelt, a slip of the keys, and a shared telling word, not a shared common one', () => {
    const like = (label: string) => similarSections(label, LIST).map((s) => s.code);
    expect(like('drawings')).toEqual(['DRAWING']);
    expect(like('Drawngs')).toEqual(['DRAWING']);
    expect(like('Hardness tests')).toEqual(['HARDNESS']);
    expect(like('NDE')).toEqual(['NDE']);
    expect(like('Coating reports')).toEqual([]);
    expect(like('ab')).toEqual([]);
    // A name inside another counts only word for word: "Another" isn't Other.
    expect(like('Another')).toEqual([]);
    expect(like('Other documents')).toEqual(['OTHER']);
    // A plural is the same word: "certificates" is "certificate".
    expect(similarSections('Certificates of conformity', [{ code: 'MILL', label: 'Mill certificate', position: 1, active: true }]).map((x) => x.code)).toEqual(['MILL']);
  });
});

describe('Data pack sections page', () => {
  it('lets the Quality Engineer rename, move, retire and restore a section, never Other', async () => {
    renderPage();
    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1]!.textContent)).toEqual(['Drawings', 'NDE reports and procedures', 'Hardness reports', 'Other']);
    const other = within(table).getAllByRole('row')[4]!;
    expect(within(other).queryByRole('button', { name: 'Retire' })).not.toBeInTheDocument();
    fireEvent.click(within(within(table).getAllByRole('row')[3]!).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/quality-document-sections/HARDNESS', { active: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Move NDE reports and procedures up' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/quality-document-sections/NDE', { position: 1 }));
    fireEvent.click(within(within(table).getAllByRole('row')[1]!).getByRole('button', { name: 'Rename' }));
    fireEvent.change(screen.getByLabelText('New name for Drawings'), { target: { value: 'GA drawings' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mockPatch).toHaveBeenCalledWith('/quality-document-sections/DRAWING', { label: 'GA drawings' }));
  });

  it('shows the Workshop Manager the list to add to, without keeping it', async () => {
    auth.roles = ['WORKSHOP_MANAGER'];
    renderPage();
    await screen.findByRole('table');
    expect(screen.queryByRole('button', { name: 'Rename' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add a section' }));
    fireEvent.change(screen.getByLabelText(/^New section/), { target: { value: 'Coating reports' } });
    mockPost.mockResolvedValueOnce({ code: 'COATING_REPORTS', label: 'Coating reports', position: 5, active: true });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/quality-document-sections', { label: 'Coating reports' }, { idempotencyKey: expect.any(String) }));
  });

  it('is not shown to someone who neither sees nor files quality records', () => {
    auth.roles = ['STORE_CONTROLLER'];
    renderPage();
    expect(mockGet).not.toHaveBeenCalled();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
