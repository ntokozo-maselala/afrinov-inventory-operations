import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useHasRole, useIsAdmin, useCanManageMaterials, useCanManageProcurement, useCanApprove, useCanManageUsers, usePermissions, PERMISSION_ROLES, type RoleName } from './usePermissions';

vi.mock('../api/client', () => ({
  api: { get: vi.fn() },
  FRONTEND_ONLY: true,
  isApiError: vi.fn(),
  getToken: vi.fn(),
  setToken: vi.fn(),
}));

const mockUseAuth = vi.hoisted(() => vi.fn());

vi.mock('../auth', () => ({
  useAuth: mockUseAuth,
}));

function renderWithUser<T>(hook: () => T, user: { roles: string[]; permissions?: string[] } | null) {
  mockUseAuth.mockReturnValue({
    user: user,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
  });
  return renderHook(hook);
}

describe('hooks/usePermissions.ts — role-based permissions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('useHasRole', () => {
    it('returns false when no user', () => {
      const { result } = renderWithUser(() => useHasRole('ADMIN'), null);
      expect(result.current).toBe(false);
    });

    it('returns false when user has no roles', () => {
      const { result } = renderWithUser(() => useHasRole('ADMIN'), { roles: [] });
      expect(result.current).toBe(false);
    });

    it('returns true when user has the exact single role', () => {
      const { result } = renderWithUser(() => useHasRole('STORE_CONTROLLER'), { roles: ['STORE_CONTROLLER'] });
      expect(result.current).toBe(true);
    });

    it('returns true when user has one of multiple required roles (ADMIN not in list)', () => {
      const { result } = renderWithUser(() => useHasRole(['STORE_CONTROLLER', 'PROCUREMENT']), { roles: ['PROCUREMENT'] });
      expect(result.current).toBe(true);
    });

    it('returns false when user has none of the required roles', () => {
      const { result } = renderWithUser(() => useHasRole(['STORE_CONTROLLER', 'PROCUREMENT']), { roles: ['VIEWER'] });
      expect(result.current).toBe(false);
    });

    it('user roles are normalized to uppercase', () => {
      const { result } = renderWithUser(() => useHasRole('ADMIN'), { roles: ['admin'] });
      expect(result.current).toBe(true);
    });

    it('required roles are compared case-insensitively too', () => {
      const { result } = renderWithUser(() => useHasRole('store_controller' as RoleName), { roles: ['STORE_CONTROLLER'] });
      expect(result.current).toBe(true);
    });

    it('ADMIN user passes when ADMIN is in required list', () => {
      const { result } = renderWithUser(() => useHasRole(['ADMIN', 'STORE_CONTROLLER']), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });

    it('a listed non-admin role passes even when ADMIN is also listed', () => {
      const { result } = renderWithUser(() => useHasRole(['ADMIN', 'STORE_CONTROLLER']), { roles: ['STORE_CONTROLLER'] });
      expect(result.current).toBe(true);
    });

    it('ADMIN passes a check that does not list ADMIN', () => {
      const { result } = renderWithUser(() => useHasRole(['STORE_CONTROLLER']), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });
  });

  describe('useIsAdmin', () => {
    it('returns true for ADMIN role', () => {
      const { result } = renderWithUser(() => useIsAdmin(), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });

    it('returns false for non-ADMIN roles', () => {
      const { result } = renderWithUser(() => useIsAdmin(), { roles: ['STORE_CONTROLLER'] });
      expect(result.current).toBe(false);
    });

    it('returns false when no user', () => {
      const { result } = renderWithUser(() => useIsAdmin(), null);
      expect(result.current).toBe(false);
    });
  });

  describe('useCanManageMaterials', () => {
    it('returns true for ADMIN', () => {
      const { result } = renderWithUser(() => useCanManageMaterials(), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });
  });

  describe('useCanManageProcurement', () => {
    it('returns true for ADMIN', () => {
      const { result } = renderWithUser(() => useCanManageProcurement(), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });
  });

  describe('useCanApprove', () => {
    it('returns true for ADMIN', () => {
      const { result } = renderWithUser(() => useCanApprove(), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });
  });

  describe('useCanManageUsers', () => {
    it('returns true for ADMIN', () => {
      const { result } = renderWithUser(() => useCanManageUsers(), { roles: ['ADMIN'] });
      expect(result.current).toBe(true);
    });

    it('returns false for all other roles', () => {
      const roles = ['STORE_CONTROLLER', 'PROCUREMENT', 'APPROVER', 'TECHNICIAN', 'VIEWER'];
      for (const role of roles) {
        const { result } = renderWithUser(() => useCanManageUsers(), { roles: [role] });
        expect(result.current).toBe(false);
      }
    });
  });

  describe('usePermissions', () => {
    it('returns hasPermission function', () => {
      const { result } = renderWithUser(() => usePermissions(), { roles: ['ADMIN'] });
      expect(typeof result.current.hasPermission).toBe('function');
    });

    it('hasPermission returns true for admin on all permissions', () => {
      const { result } = renderWithUser(() => usePermissions(), { roles: ['ADMIN'] });
      expect(result.current.hasPermission('materials:manage')).toBe(true);
      expect(result.current.hasPermission('procurement:manage')).toBe(true);
      expect(result.current.hasPermission('orders:approve')).toBe(true);
      expect(result.current.hasPermission('users:manage')).toBe(true);
    });

    it('hasPermission returns false for unknown permissions by default (fail closed)', () => {
      const { result } = renderWithUser(() => usePermissions(), { roles: ['VIEWER'] });
      expect(result.current.hasPermission('unknown:permission')).toBe(false);
    });
  });
});

describe('inventory reversal permission', () => {
  it.each([
    ['ADMIN', true], ['STORE_CONTROLLER', true], ['PROCUREMENT', false],
    ['APPROVER', false], ['TECHNICIAN', false], ['VIEWER', false],
  ])('grants inventory:reverse to %s: %s', (role, allowed) => {
    const { result } = renderWithUser(usePermissions, { roles: [role as string] });
    expect(result.current.hasPermission('inventory:reverse')).toBe(allowed);
  });

  it('denies reversal when signed out', () => {
    const { result } = renderWithUser(usePermissions, null);
    expect(result.current.hasPermission('inventory:reverse')).toBe(false);
  });
});

// The role check sheet: what each role may do, as the server's RolePermissions
// allows it. Written out in full so that a change to PERMISSION_ROLES has to be
// made here too, on purpose.
describe('usePermissions — the role check sheet', () => {
  const EXPECTED: Record<Exclude<RoleName, 'ADMIN'>, string[]> = {
    STORE_CONTROLLER: [
      'materials:manage', 'materials:create', 'inventory:receive', 'inventory:issue', 'inventory:return', 'inventory:transfer',
      'inventory:adjust', 'inventory:count', 'inventory:reverse', 'tools:lend', 'locations:manage',
      'projects:manage', 'recipients:manage', 'suppliers:manage', 'activity:view', 'orders:receive', 'receipts:view',
      // Stores orders: those without a project (Stores ordering roadmap).
      'stores:order', 'stores:view',
      // A later due date for a tool loan is the store's decision.
      'tools:extend',
      // Another store controller's write-offs over the limit, never their own.
      'writeoffs:approve', 'writeoffs:view',
      // Sees the project issues they asked for, waiting for the Workshop Manager (ADR-043).
      'issues:view',
      // The Data to check page: what the workbook import took a default for (ADR-048).
      'dataChecks:manage',
      // A worker's trade (ADR-060): the store keeps the list.
      'trade:set',
      // The stock lists and reports (view:reports).
      'reports:view',
    ],
    // Buyers add client-specific material from an order line, but don't edit the catalogue.
    PROCUREMENT: ['materials:create', 'materials:cost', 'inventory:receive', 'projects:manage', 'suppliers:manage', 'procurement:manage', 'orders:view', 'receipts:view', 'reports:view'],
    // What a job is priced at is kept from buyers and the store. Sales no longer deals with suppliers.
    // ADR-060: Sales accepts the quotation the client took as the budget, and asks whether a job fits.
    SALES: ['sales:view', 'sales:manage', 'projects:manage', 'labourRates:view', 'budget:accept', 'capacity:view', 'reports:view'],
    // View only: orders are signed by the roles below.
    APPROVER: ['orders:view', 'reports:view'],
    // All of Procurement besides (ADR-091): the buyer's work and Stores orders, and deliveries seen but never booked in.
    PROCUREMENT_MANAGER: ['orders:approve', 'orders:view', 'stores:approve', 'stores:view', 'sales:view', 'labourRates:view', 'reports:view',
      'materials:create', 'materials:cost', 'projects:manage', 'suppliers:manage', 'procurement:manage', 'stores:order', 'receipts:view'],
    // The Director stands in for every role (ADR-092): everything but users, settings and the audit log; Quality's work too (ADR-094).
    DIRECTOR: ['materials:manage', 'materials:create', 'materials:cost', 'inventory:receive', 'inventory:issue', 'inventory:return', 'inventory:transfer', 'inventory:adjust', 'inventory:count',
      'reports:view', 'writeoffs:approve', 'writeoffs:view', 'issues:approve', 'issues:view', 'inventory:reverse', 'tools:lend', 'tools:extend', 'locations:manage', 'projects:manage', 'projects:close',
      'recipients:manage', 'suppliers:manage', 'procurement:manage', 'stores:order', 'stores:approve', 'stores:view', 'orders:approve', 'orders:view', 'orders:receive', 'receipts:view',
      'sales:view', 'sales:manage', 'sales:approve', 'labourRates:manage', 'labourRates:view', 'quality:view', 'quality:waiting', 'dataChecks:manage', 'budget:view', 'budget:accept',
      'time:record', 'time:approve', 'time:view', 'workload:view', 'clock:load', 'capacity:view', 'trade:set', 'quality:manage', 'quality:draft'],
    CEO: ['orders:approve', 'orders:view', 'sales:view', 'labourRates:view', 'quality:view', 'budget:view', 'time:view', 'workload:view', 'capacity:view', 'reports:view'],
    // The Workshop Manager keeps the labour rates.
    WORKSHOP_MANAGER: ['orders:approve', 'orders:view', 'stores:approve', 'stores:view', 'labourRates:manage', 'labourRates:view', 'issues:approve', 'issues:view', 'quality:view', 'quality:draft', 'quality:waiting',
      // ADR-060: records the crew's days, approves those a timekeeper recorded, sets a worker's trade.
      'time:record', 'time:approve', 'time:view', 'workload:view', 'capacity:view', 'trade:set', 'reports:view'],
    // Records each worker's day for the Workshop Manager to approve (ADR-060).
    TIMEKEEPER: ['time:record', 'time:view', 'workload:view', 'capacity:view', 'reports:view'],
    // Runs the projects they're named on (ADR-093): across all of them, who is busy, every order with prices, quality and reports.
    PROJECT_MANAGER: ['projects:manage', 'orders:view', 'quality:view', 'workload:view', 'capacity:view', 'reports:view'],
    // Sees everyone's days and changes nothing (ADR-074); no stock reports.
    SUPERVISOR: ['time:view', 'workload:view', 'capacity:view'],
    // Loads the clock times job cards are measured against (ADR-073); not who is busy (ADR-074), nor stock reports.
    HR: ['clock:load', 'time:view', 'capacity:view'],
    // Owns each project's Quality Control Plan (ADR-049), the records and the data pack; signs column B (ADR-061).
    QUALITY_ENGINEER: ['quality:view', 'quality:manage', 'quality:draft', 'quality:waiting', 'reports:view'],
    // A client's person sees the quality plans of their projects, and signs column C (ADR-061).
    CLIENT: ['quality:view'],
    // Technicians have no quality permissions.
    TECHNICIAN: ['inventory:issue', 'inventory:return', 'tools:lend', 'issues:view', 'reports:view'],
    VIEWER: ['reports:view'],
  };
  const ALL = Object.keys(PERMISSION_ROLES);

  it.each(Object.entries(EXPECTED))('%s holds exactly its permissions', (role, expected) => {
    const { result } = renderWithUser(usePermissions, { roles: [role] });
    expect(ALL.filter((p) => result.current.hasPermission(p)).sort()).toEqual([...expected].sort());
  });

  it('ADMIN holds every permission', () => {
    const { result } = renderWithUser(usePermissions, { roles: ['ADMIN'] });
    expect(ALL.every((p) => result.current.hasPermission(p))).toBe(true);
  });

  it('a user with two roles holds both sets', () => {
    const { result } = renderWithUser(usePermissions, { roles: ['TECHNICIAN', 'PROCUREMENT'] });
    expect(result.current.hasPermission('inventory:issue')).toBe(true);
    expect(result.current.hasPermission('suppliers:manage')).toBe(true);
    expect(result.current.hasPermission('inventory:transfer')).toBe(false);
  });

  // Qodo, PR #151: a role granted approve:write_off in the database sees the
  // approvals it may make, though the role table doesn't list it.
  it('admits a write-off approver the server grants, by permission rather than role', () => {
    const { result } = renderWithUser(usePermissions, { roles: ['APPROVER'], permissions: ['approve:write_off', 'view:reports'] });
    expect(result.current.hasPermission('writeoffs:approve')).toBe(true);
    expect(result.current.hasPermission('writeoffs:view')).toBe(true);
    expect(result.current.hasPermission('inventory:adjust')).toBe(false);
    const { result: without } = renderWithUser(usePermissions, { roles: ['APPROVER'], permissions: ['view:reports'] });
    expect(without.current.hasPermission('writeoffs:approve')).toBe(false);
  });

  it('admits to the Quality pages a role the server grants view:quality', () => {
    expect(renderWithUser(usePermissions, { roles: ['VIEWER'], permissions: ['view:quality'] }).result.current.hasPermission('quality:view')).toBe(true);
    expect(renderWithUser(usePermissions, { roles: ['VIEWER'], permissions: [] }).result.current.hasPermission('quality:view')).toBe(false);
  });

  it('refuses a permission it does not know, even to a store controller', () => {
    const { result } = renderWithUser(usePermissions, { roles: ['STORE_CONTROLLER'] });
    expect(result.current.hasPermission('inventory:anything')).toBe(false);
  });
});
