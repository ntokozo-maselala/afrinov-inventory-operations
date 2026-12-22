// ADR-086: the page an invite link opens. It shows what the client's person is
// invited to sign, makes their account (or takes their password) and opens the plan.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

const { mockPost, mockAccept, mockLogout, auth } = vi.hoisted(() => ({
  mockPost: vi.fn(), mockAccept: vi.fn(), mockLogout: vi.fn(),
  auth: { user: null as null | { id: string; name: string; roles: string[] } },
}));
vi.mock('../api/client', () => ({
  api: { post: mockPost },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: auth.user, logout: mockLogout, acceptClientInvite: mockAccept }) }));

const { ClientInvite, tokenFromHash } = await import('./ClientInvite');

const preview = (extra: Record<string, unknown> = {}) => ({
  email: 'inspector@northam.test', state: 'WAITING', superseded: false, projectNumber: 'AFRI-1421', projectName: 'SQ Cylinder', client: 'Northam Platinum',
  planNumber: 'AFRI-02A-1421-06-05-02', revision: 0, invitedBy: 'M. Khoza', expiresAt: '2026-12-19T08:00:00.000Z', account: 'NEW',
  steps: [{ id: 's-3', number: '3.9', description: 'Pressure Test', clientCheck: 'W' }],
  ...extra,
});

function renderAt(hash = '#tok-abc') {
  render(
    <MemoryRouter initialEntries={[`/client-invite${hash}`]}>
      <Routes>
        <Route path="/client-invite" element={<ClientInvite />} />
        <Route path="/quality/:projectNumber" element={<p>Plan page</p>} />
        <Route path="/login" element={<p>Sign-in page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.user = null;
  mockPost.mockReset().mockResolvedValue(preview());
  mockAccept.mockReset().mockResolvedValue({ user: { id: 'u-c' }, landingPath: '/quality/AFRI-1421' });
  mockLogout.mockReset();
});

describe('The invite link (ADR-086)', () => {
  it('reads the token from the fragment', () => {
    expect(tokenFromHash('#abc_DEF-1')).toBe('abc_DEF-1');
    expect(tokenFromHash('')).toBe('');
    // A stray % is kept as typed, not thrown on.
    expect(tokenFromHash('#ab%zz')).toBe('ab%zz');
  });

  it('shows the steps, makes the account with a name and password, and opens the plan', async () => {
    renderAt();
    expect(await screen.findByText('Pressure Test')).toBeInTheDocument();
    expect(mockPost).toHaveBeenCalledWith('/client-invites/preview', { token: 'tok-abc' });
    expect(screen.getByText(/M\. Khoza of Afrinov invites/)).toHaveTextContent('AFRI-1421 · SQ Cylinder');
    fireEvent.click(screen.getByRole('button', { name: 'Accept and open the plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Give your name');
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: ' Thandi Nkosi ' } });
    fireEvent.change(screen.getByLabelText(/Choose a password/), { target: { value: 'Secret-123' } });
    fireEvent.change(screen.getByLabelText(/Confirm password/), { target: { value: 'Secret-124' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept and open the plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not the same');
    fireEvent.change(screen.getByLabelText(/Confirm password/), { target: { value: 'Secret-123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept and open the plan' }));
    await waitFor(() => expect(mockAccept).toHaveBeenCalledWith('tok-abc', 'Thandi Nkosi', 'Secret-123', '/quality/AFRI-1421'));
    expect(await screen.findByText('Plan page')).toBeInTheDocument();
  });

  it('starts the form empty when another link is opened in the same tab', async () => {
    render(
      <MemoryRouter initialEntries={['/client-invite#tok-abc']}>
        <Routes>
          <Route path="/client-invite" element={<><ClientInvite /><Link to="/client-invite#tok-2">Second link</Link></>} />
          <Route path="/quality/:projectNumber" element={<p>Plan page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Pressure Test')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Your name/), { target: { value: 'Thandi Nkosi' } });
    fireEvent.change(screen.getByLabelText(/Choose a password/), { target: { value: 'Secret-123' } });
    fireEvent.change(screen.getByLabelText(/Confirm password/), { target: { value: 'Secret-123' } });
    // The first link's acceptance is still under way when the second opens.
    let finish: (v: unknown) => void = () => undefined;
    mockAccept.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept and open the plan' }));
    await waitFor(() => expect(mockAccept).toHaveBeenCalledWith('tok-abc', 'Thandi Nkosi', 'Secret-123', '/quality/AFRI-1421'));
    fireEvent.click(screen.getByRole('link', { name: 'Second link' }));
    await waitFor(() => expect(mockPost).toHaveBeenLastCalledWith('/client-invites/preview', { token: 'tok-2' }));
    expect(await screen.findByLabelText(/Your name/)).toHaveValue('');
    expect(screen.getByLabelText(/Choose a password/)).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Accept and open the plan' })).toBeEnabled();
    // When the first finishes, it doesn't take the person to its plan.
    await act(async () => { finish({ user: { id: 'u-c' }, landingPath: '/quality/AFRI-1421' }); });
    expect(screen.queryByText('Plan page')).not.toBeInTheDocument();
  });

  it('asks only the password of an account already made', async () => {
    mockPost.mockResolvedValue(preview({ account: 'EXISTING' }));
    mockAccept.mockRejectedValueOnce({ code: 'UNAUTHENTICATED', message: 'That password is not right for this account.' });
    renderAt();
    await screen.findByText('Pressure Test');
    expect(screen.queryByLabelText(/Your name/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'wrong-one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Accept and open the plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That password is not right');
    expect(mockAccept).toHaveBeenCalledWith('tok-abc', null, 'wrong-one', '/quality/AFRI-1421');
  });

  it('says plainly when the link is not valid', async () => {
    mockPost.mockRejectedValueOnce({ code: 'NOT_FOUND', message: 'Not found' });
    renderAt();
    expect(await screen.findByRole('alert')).toHaveTextContent("This invite link isn't valid any more");
  });

  it.each([
    [{ state: 'EXPIRED' }, 'This invite has expired'],
    [{ state: 'REVOKED' }, 'withdrawn by Afrinov'],
    [{ superseded: true }, 'The plan has been revised'],
  ])('refuses a closed invite (%o)', async (extra, text) => {
    mockPost.mockResolvedValue(preview(extra));
    renderAt();
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept and open the plan' })).not.toBeInTheDocument();
  });

  it('sends someone whose invite is accepted to sign in, offering nothing to accept', async () => {
    mockPost.mockResolvedValue(preview({ state: 'ACCEPTED' }));
    renderAt();
    expect(await screen.findByText('This invite is already accepted. Sign in to see the plan.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Accept and open the plan' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Sign-in page')).toBeInTheDocument();
  });

  it('asks someone signed in to sign out first', async () => {
    auth.user = { id: 'u-qe', name: 'M. Khoza', roles: ['QUALITY_ENGINEER'] };
    renderAt();
    expect(await screen.findByText("You're signed in as M. Khoza")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(mockLogout).toHaveBeenCalled();
  });

  it('says so when the link has no token', async () => {
    renderAt('');
    expect(await screen.findByRole('alert')).toHaveTextContent('This link is incomplete');
    expect(mockPost).not.toHaveBeenCalled();
  });
});
