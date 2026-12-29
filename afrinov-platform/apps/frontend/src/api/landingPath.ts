// Landing-path resolver. Lives outside `authService` so the service can be
// imported by tests in isolation; consumers can also import this directly
// when they only need the mapping.
//
// `general.defaultLandingPage` is a server-side setting; the supported
// values are mirrored here. Unknown values fall back to the dashboard.
import { PROCUREMENT_ENABLED } from '../config/features';
import { isClientOnly } from '../lib/clientRole';

const LANDING_PATHS: Record<string, string> = {
  dashboard: '/',
  inventory: '/stock',
  'issue-stock': '/stock/issue',
  'receive-stock': '/stock/receive',
  'low-stock': '/reports/stock-status',
  movements: '/movements',
  'purchase-orders': '/purchase-orders',
};

/** Roles that do more than issue at the counter, so start on the Dashboard under "by-role". */
const OVERVIEW_ROLES = ['ADMIN', 'STORE_CONTROLLER', 'PROCUREMENT', 'APPROVER', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'QUALITY_ENGINEER', 'SUPERVISOR', 'PROJECT_MANAGER'];
/**
 * Roles that sign project orders and nothing else, so start on the orders
 * waiting for them. The Procurement Manager and Workshop Manager sign Stores
 * orders too, listed elsewhere, so start on the Dashboard, which counts both.
 */
const PROJECT_SIGNERS = ['DIRECTOR', 'CEO'];

/**
 * Where a user lands after sign-in. "by-role" puts each role where it works:
 * a technician (who issues at the counter and nothing more) on Issue stock,
 * someone who signs only project orders on the orders waiting for their
 * signature, an approver (view only now) on the same list, a timekeeper, HR
 * or a supervisor (ADR-073, ADR-074) on Job cards, everyone else on the Dashboard.
 */
export function landingPathFor(key: string, roles: readonly string[] = []): string {
  // A client's person starts on, and sees only, the quality plans of their projects (ADR-061), whatever the setting.
  if (isClientOnly(roles)) return '/quality';
  if (key === 'by-role') {
    const upper = roles.map((r) => r.toUpperCase());
    if (PROCUREMENT_ENABLED && upper.length > 0 && upper.every((r) => r === 'APPROVER' || PROJECT_SIGNERS.includes(r))) return '/purchase-orders?status=mine';
    // A timekeeper captures the workshop's cards, HR loads the clock times and a supervisor reads both (ADR-073, ADR-074).
    if (upper.length > 0 && upper.every((r) => r === 'TIMEKEEPER' || r === 'HR' || r === 'SUPERVISOR')) return '/job-cards';
    const technicianOnly = upper.includes('TECHNICIAN') && !upper.some((r) => OVERVIEW_ROLES.includes(r));
    return technicianOnly ? LANDING_PATHS['issue-stock']! : LANDING_PATHS['dashboard']!;
  }
  if (key === 'purchase-orders' && !PROCUREMENT_ENABLED) return LANDING_PATHS['dashboard']!;
  return LANDING_PATHS[key] ?? LANDING_PATHS['dashboard']!;
}
