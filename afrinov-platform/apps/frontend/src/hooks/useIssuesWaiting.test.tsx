// The menu count of project issues waiting is asked again at once when this
// window decides, cancels or sends one, not only on the minute's poll (F10-4).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const { mockGet, auth } = vi.hoisted(() => ({ mockGet: vi.fn(), auth: { roles: ['WORKSHOP_MANAGER'] as string[] } }));
vi.mock('../api/client', () => ({
  api: { get: mockGet },
  isApiError: (e: unknown) => typeof e === 'object' && e !== null && 'code' in e,
}));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { id: 'u-1', roles: auth.roles } }) }));

const { useIssuesWaiting, announceIssuesChanged } = await import('./useIssuesWaiting');

beforeEach(() => {
  auth.roles = ['WORKSHOP_MANAGER'];
  mockGet.mockReset().mockResolvedValueOnce({ waiting: 3 }).mockResolvedValue({ waiting: 2 });
});

describe('useIssuesWaiting', () => {
  it('asks again when a request changes in this window', async () => {
    const { result } = renderHook(() => useIssuesWaiting());
    await waitFor(() => expect(result.current).toBe(3));
    act(() => announceIssuesChanged());
    await waitFor(() => expect(result.current).toBe(2));
    expect(mockGet).toHaveBeenCalledTimes(2);
  });

  it('asks nothing for someone who does not decide', async () => {
    auth.roles = ['STORE_CONTROLLER'];
    const { result } = renderHook(() => useIssuesWaiting());
    act(() => announceIssuesChanged());
    expect(result.current).toBeNull();
    expect(mockGet).not.toHaveBeenCalled();
  });
});
