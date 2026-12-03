// A signed-in user on the sign-in page goes where their sign-in lands them,
// never to the Dashboard by default (found by the Project Control smoke run: a
// timekeeper sometimes landed on the Dashboard, not Timesheets). This covers
// the sign-in page's guard (PublicOnly), which used to send everyone to "/"
// and could run after the sign-in form's own navigation; the form's navigation
// to the landing path is covered by Login.test.tsx.
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('./auth', () => ({ useAuth: () => ({ user: { roles: ['TIMEKEEPER'] }, loading: false, landingPath: '/timesheets' }) }));
vi.mock('./components/AppShell', () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./components/Toast', () => ({
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./components/GlobalPreferencesApplier', async () => {
  const React = await import('react');
  return {
    GlobalPreferencesApplier: ({ onReady }: { onReady?: () => void }) => {
      React.useEffect(() => { onReady?.(); }, [onReady]);
      return null;
    },
  };
});
vi.mock('./pages/Timesheets', () => ({ Timesheets: () => <h1>Timesheets page</h1> }));
vi.mock('./pages/Dashboard', () => ({ Dashboard: () => <h1>Dashboard page</h1> }));

const { App } = await import('./App');

describe('signing in', () => {
  it('sends a signed-in user from the sign-in page to their landing path, not the Dashboard', async () => {
    render(<MemoryRouter initialEntries={['/login']}><App /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Timesheets page' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Dashboard page' })).not.toBeInTheDocument();
  });
});
