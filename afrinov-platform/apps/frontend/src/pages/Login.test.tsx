// The sign-in form sends the person where their sign-in lands them (a
// timekeeper on Timesheets), unless they were on their way somewhere else.
// App.landing.test.tsx covers the sign-in page's guard for someone already
// signed in; this covers the form itself.
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const login = vi.fn(async () => ({ user: { id: 'u-tk', roles: ['TIMEKEEPER'] }, landingPath: '/timesheets' }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: null, loading: false, sessionExpired: false, login }) }));

const { Login } = await import('./Login');

function renderAt(entry: string | { pathname: string; state: unknown }) {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/timesheets" element={<h1>Timesheets page</h1>} />
        <Route path="/materials" element={<h1>Materials page</h1>} />
        <Route path="/" element={<h1>Dashboard page</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function signIn() {
  await userEvent.type(screen.getByLabelText(/Email address/), 'timekeeper@example.com');
  await userEvent.type(screen.getByLabelText(/^Password/), 'a-long-password');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('the sign-in form', () => {
  it('lands a timekeeper on Timesheets, not the Dashboard', async () => {
    renderAt('/login');
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Timesheets page' })).toBeInTheDocument();
    expect(login).toHaveBeenCalledWith('timekeeper@example.com', 'a-long-password');
  });

  it('goes back to the page the person was sent away from, when there was one', async () => {
    renderAt({ pathname: '/login', state: { from: { pathname: '/materials' } } });
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Materials page' })).toBeInTheDocument();
  });
});
