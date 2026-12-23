import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';

const { mockGet, signedIn } = vi.hoisted(() => ({ mockGet: vi.fn(), signedIn: { roles: ['WORKSHOP_MANAGER'] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: signedIn.roles } }) }));

const { IssuesWaitingProvider, useMenuWithIssuesWaiting, ISSUE_APPROVALS_PATH } = await import('./IssuesWaitingBadge');
const { decidesIssues, ISSUES_WAITING_POLL_MS } = await import('../hooks/useIssuesWaiting');
const { withBadge } = await import('../hooks/useNavGroups');
import type { NavGroup } from '../hooks/useNavGroups';

const GROUPS: NavGroup[] = [{
  title: 'Stock',
  items: [
    { label: 'Issue stock', to: '/stock/issue', icon: null },
    { label: 'Issues to approve', to: ISSUE_APPROVALS_PATH, icon: null },
  ],
}];

function MenuList() {
  const groups = useMenuWithIssuesWaiting(GROUPS);
  return <ul>{groups[0]!.items.map((i) => <li key={i.to}>{i.label}{i.badge}</li>)}</ul>;
}

// The shell draws the sidebar and the mobile drawer under one provider.
function Menu({ menus = 1 }: { menus?: number }) {
  return <IssuesWaitingProvider>{Array.from({ length: menus }, (_, i) => <MenuList key={i} />)}</IssuesWaitingProvider>;
}

describe('the count of project issues waiting, in the menu (F05-4)', () => {
  beforeEach(() => {
    mockGet.mockReset().mockResolvedValue({ waiting: 3 });
    signedIn.roles = ['WORKSHOP_MANAGER'];
  });
  afterEach(() => vi.useRealTimers());

  it('decides issues only as the Workshop Manager or the Director', () => {
    expect(decidesIssues(['WORKSHOP_MANAGER'])).toBe(true);
    expect(decidesIssues(['director'])).toBe(true);
    expect(decidesIssues(['ADMIN'])).toBe(false);
    expect(decidesIssues(['STORE_CONTROLLER'])).toBe(false);
    expect(decidesIssues(undefined)).toBe(false);
  });

  it('puts a badge on Issues to approve only, and leaves the menu as it was with none', () => {
    const badged = withBadge(GROUPS, ISSUE_APPROVALS_PATH, 'x');
    expect(badged[0]!.items.map((i) => i.badge)).toEqual([undefined, 'x']);
    expect(withBadge(GROUPS, ISSUE_APPROVALS_PATH, undefined)).toBe(GROUPS);
  });

  it('shows the Workshop Manager how many wait', async () => {
    render(<Menu />);
    expect(await screen.findByLabelText('3 waiting for your decision')).toHaveTextContent('3');
    expect(mockGet.mock.calls[0]![0]).toBe('/issue-requests/summary');
  });

  it('shows nothing when none wait', async () => {
    mockGet.mockResolvedValue({ waiting: 0 });
    render(<Menu />);
    await waitFor(() => expect(mockGet).toHaveBeenCalled());
    expect(screen.queryByLabelText(/waiting for your decision/)).not.toBeInTheDocument();
  });

  it('never asks for someone who does not decide them', async () => {
    signedIn.roles = ['STORE_CONTROLLER', 'ADMIN'];
    render(<Menu />);
    await act(async () => {});
    expect(mockGet).not.toHaveBeenCalled();
    expect(screen.getByText('Issues to approve')).toBeInTheDocument();
  });

  it('asks again every minute', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Menu />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    mockGet.mockResolvedValue({ waiting: 4 });
    await act(async () => { vi.advanceTimersByTime(ISSUES_WAITING_POLL_MS); });
    expect(await screen.findByLabelText('4 waiting for your decision')).toBeInTheDocument();
  });
  it('asks once for both menus the shell draws', async () => {
    render(<Menu menus={2} />);
    expect(await screen.findAllByLabelText('3 waiting for your decision')).toHaveLength(2);
    expect(mockGet).toHaveBeenCalledTimes(1);
  });

  it('asks again when the window comes back into view', async () => {
    render(<Menu />);
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1));
    mockGet.mockResolvedValue({ waiting: 5 });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByLabelText('5 waiting for your decision')).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('shows no count once a refresh fails, rather than the old one as if it were current', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<Menu />);
    expect(await screen.findByLabelText('3 waiting for your decision')).toBeInTheDocument();
    mockGet.mockRejectedValue({ code: 'NETWORK_ERROR', message: 'offline' });
    await act(async () => { vi.advanceTimersByTime(ISSUES_WAITING_POLL_MS); });
    await waitFor(() => expect(screen.queryByLabelText(/waiting for your decision/)).not.toBeInTheDocument());
  });
});
