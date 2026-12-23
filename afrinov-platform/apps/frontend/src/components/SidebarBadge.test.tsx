// A badge on a menu entry (the count of issues waiting, F05-4) stays in
// sight when the sidebar is narrowed to icons.
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { shell } = vi.hoisted(() => ({ shell: { sidebarMode: 'collapsed' as 'collapsed' | 'expanded' } }));
vi.mock('../auth', () => ({ useAuth: () => ({ user: { roles: ['WORKSHOP_MANAGER'] } }) }));
vi.mock('../hooks/useAppShell', () => ({ useAppShell: () => ({ sidebarMode: shell.sidebarMode, prefersReducedMotion: true }) }));
const { Sidebar } = await import('./Sidebar');
const { TooltipProvider } = await import('./ui/tooltip');

const GROUPS = [{
  title: 'Store',
  items: [{ to: '/stock/issue-approvals', label: 'Issues to approve', icon: null, badge: <span aria-label="2 waiting for your decision">2</span> }],
}];

function menu() {
  render(<MemoryRouter><TooltipProvider><Sidebar groups={GROUPS} /></TooltipProvider></MemoryRouter>);
}

describe('a badge on a menu entry', () => {
  it('shows when the sidebar is collapsed to icons', () => {
    shell.sidebarMode = 'collapsed';
    menu();
    expect(screen.getByText('2')).toBeInTheDocument();
  });

  it('shows beside the label when the sidebar is open', () => {
    shell.sidebarMode = 'expanded';
    menu();
    expect(screen.getByLabelText('2 waiting for your decision')).toBeInTheDocument();
    expect(screen.getByText('Issues to approve')).toBeInTheDocument();
  });
});
