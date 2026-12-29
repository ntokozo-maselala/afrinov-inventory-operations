import { useAuth } from '../auth';
export { isClientOnly } from '../lib/clientRole';

export type RoleName = 'ADMIN' | 'STORE_CONTROLLER' | 'PROCUREMENT' | 'APPROVER' | 'TECHNICIAN' | 'VIEWER' | 'PROCUREMENT_MANAGER' | 'DIRECTOR' | 'CEO' | 'WORKSHOP_MANAGER' | 'SALES' | 'QUALITY_ENGINEER' | 'TIMEKEEPER' | 'HR' | 'SUPERVISOR' | 'PROJECT_MANAGER' | 'CLIENT';

export function useHasRole(requiredRoles: RoleName | RoleName[]): boolean {
  const { user } = useAuth();
  if (!user?.roles?.length) return false;
  const userRoles = user.roles.map((r) => r.toUpperCase() as RoleName);
  const required = (Array.isArray(requiredRoles) ? requiredRoles : [requiredRoles]).map((r) => r.toUpperCase() as RoleName);
  // ADMIN holds every permission on the server, so it passes any role check.
  // Everyone else needs one of the listed roles. (Previously a list containing
  // ADMIN admitted only ADMIN, hiding store-controller, procurement and
  // approver actions from the people allowed to do them.)
  if (userRoles.includes('ADMIN')) return true;
  return required.some((r) => userRoles.includes(r));
}

export function useIsAdmin(): boolean {
  const { user } = useAuth();
  return user?.roles?.some((r) => r.toUpperCase() === 'ADMIN') ?? false;
}

export function useCanManageMaterials(): boolean {
  return useHasRole(['ADMIN', 'STORE_CONTROLLER', 'DIRECTOR']);
}

export function useCanManageProcurement(): boolean {
  return useHasRole(['ADMIN', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR']);
}

export function useCanApprove(): boolean {
  return useHasRole(['ADMIN', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER']);
}

/** Other activity on Movements (server permission view:audit_log). */
export function useCanViewActivity(): boolean {
  return useHasRole(['ADMIN', 'STORE_CONTROLLER']);
}

export function useCanManageUsers(): boolean {
  return useHasRole(['ADMIN']);
}

/**
 * Who may do what in the UI: each permission, the roles besides ADMIN that
 * hold it, and (in the comment) the server permission it stands for. Keep this
 * in step with RolePermissions in apps/backend/src/shared/permissions.ts: a
 * button shown here that the server refuses is a dead end, and one hidden
 * here that the server allows is a missing feature.
 */
// The Director stands in for every role (ADR-092): in every entry but users, the audit log and Quality's work.
export const PERMISSION_ROLES = {
  'materials:manage': ['STORE_CONTROLLER', 'DIRECTOR'], // create:material, edit:material
  'materials:create': ['STORE_CONTROLLER', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // create:material (buyers add an item from an order line)
  'materials:cost': ['PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // edit:unit_cost (system audit C1: the store doesn't price what it writes off)
  'inventory:receive': ['STORE_CONTROLLER', 'PROCUREMENT', 'DIRECTOR'], // receive:inventory
  'inventory:issue': ['STORE_CONTROLLER', 'TECHNICIAN', 'DIRECTOR'], // issue:inventory
  'inventory:return': ['STORE_CONTROLLER', 'TECHNICIAN', 'DIRECTOR'], // issue:inventory (returns are booked by the people who issue)
  'inventory:transfer': ['STORE_CONTROLLER', 'DIRECTOR'], // transfer:inventory
  'inventory:adjust': ['STORE_CONTROLLER', 'DIRECTOR'], // adjust:inventory
  'inventory:count': ['STORE_CONTROLLER', 'DIRECTOR'], // adjust:inventory (a count posts its differences as adjustments)
  // The stock lists and reports: the Dashboard, Stock, Tools and the Reports pages read only routes behind it.
  // HR and Supervisor work on job cards and timesheets, and a client's person sees only their plans.
  'reports:view': ['STORE_CONTROLLER', 'PROCUREMENT', 'APPROVER', 'TECHNICIAN', 'VIEWER', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'SALES', 'QUALITY_ENGINEER', 'TIMEKEEPER', 'PROJECT_MANAGER'], // view:reports
  'writeoffs:approve': ['STORE_CONTROLLER', 'DIRECTOR'], // approve:write_off (someone else's, over the limit; never their own)
  'writeoffs:view': ['STORE_CONTROLLER', 'DIRECTOR'], // approve:write_off or adjust:inventory (the Write-offs to approve page)
  // ADR-043: project material is issued on the Workshop Manager's approval; the Director stands in.
  // The server also asks for one of those roles, so an Admin sees the page but approves only by holding one.
  'issues:approve': ['WORKSHOP_MANAGER', 'DIRECTOR'], // approve:project_issue
  'issues:view': ['STORE_CONTROLLER', 'TECHNICIAN', 'WORKSHOP_MANAGER', 'DIRECTOR'], // approve:project_issue or issue:inventory (the Issues to approve page)
  'inventory:reverse': ['STORE_CONTROLLER', 'DIRECTOR'], // reverse:inventory_transaction
  'tools:lend': ['STORE_CONTROLLER', 'TECHNICIAN', 'DIRECTOR'], // checkout:tool, checkin:tool
  'tools:extend': ['STORE_CONTROLLER', 'DIRECTOR'], // extend:tool_loan
  'locations:manage': ['STORE_CONTROLLER', 'DIRECTOR'], // create/edit/delete:location, manage:location_status
  'projects:manage': ['STORE_CONTROLLER', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'SALES', 'DIRECTOR', 'PROJECT_MANAGER'], // manage:projects
  'projects:close': ['DIRECTOR'], // close:project (Admin; a project's own manager closes it too: canCloseProject)
  'recipients:manage': ['STORE_CONTROLLER', 'DIRECTOR'], // manage:recipients
  'suppliers:manage': ['STORE_CONTROLLER', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // create:supplier, edit:supplier (ADR-018)
  'activity:view': ['STORE_CONTROLLER'], // view:audit_log
  'procurement:manage': ['PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // create/submit/cancel/close:purchase_order (project orders; the Procurement Manager does the buyer's work too)
  'stores:order': ['STORE_CONTROLLER', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // order:stores_stock (Stores orders: those without a project)
  'stores:approve': ['PROCUREMENT_MANAGER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // approve:stores_order (signing Stores orders)
  'stores:view': ['STORE_CONTROLLER', 'PROCUREMENT_MANAGER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // order:stores_stock or approve:stores_order (the store's orders)
  'orders:approve': ['PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER'], // approve:purchase_order (the server decides which step of which order)
  'orders:view': ['PROCUREMENT', 'APPROVER', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO', 'WORKSHOP_MANAGER', 'PROJECT_MANAGER'], // view:purchase_order (project orders; the store sees its own through stores:order; the Project Manager every project's, ADR-093)
  'orders:receive': ['STORE_CONTROLLER', 'DIRECTOR'], // receive:purchase_order
  'receipts:view': ['STORE_CONTROLLER', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'DIRECTOR'], // view:goods_receipt (the Procurement Manager sees deliveries; booking them stays with inventory:receive)
  'sales:view': ['SALES', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO'], // view:sales_rfq (what a job is priced at; buyers and the store don't see it)
  'sales:manage': ['SALES', 'DIRECTOR'], // manage:sales_rfq
  'sales:approve': ['DIRECTOR'], // approve:sales_rfq (never one they raised or submitted)
  'labourRates:manage': ['WORKSHOP_MANAGER', 'DIRECTOR'], // manage:labour_rates
  'labourRates:view': ['WORKSHOP_MANAGER', 'SALES', 'PROCUREMENT_MANAGER', 'DIRECTOR', 'CEO'], // manage:labour_rates or view:sales_rfq
  // ADR-049: a project's Quality Control Plan. A project's own manager sees its plan too (canSeeQualityPlan).
  'quality:view': ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'PROJECT_MANAGER', 'CLIENT'], // view:quality; a client's person sees only their projects' plans (ADR-061)
  'quality:manage': ['QUALITY_ENGINEER', 'DIRECTOR'], // manage:quality (the data pack and its index; a plan is drafted with quality:draft and approved by role: canApproveQualityPlan)
  // ADR-055: the Quality Engineer drafts a plan, and the Workshop Manager may too.
  'quality:draft': ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // manage:quality or contribute:quality
  'quality:waiting': ['QUALITY_ENGINEER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // the Approvals page: plans to approve (the Director standing in, ADR-055), plans sent back, and records; plans are signed on the plan's page (ADR-061)
  'users:manage': [], // manage:users (ADMIN only)
  'dataChecks:manage': ['STORE_CONTROLLER', 'DIRECTOR'], // manage:data_exceptions (the Data to check page, ADR-048)
  // Project Control (ADR-060). A project's own manager sees its budget and spend too (canSeeProjectMoney).
  'budget:view': ['DIRECTOR', 'CEO'], // view:project_budget
  'budget:accept': ['SALES', 'DIRECTOR'], // accept:project_budget
  'time:record': ['TIMEKEEPER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // record:time
  // The server also asks for the Workshop Manager's or the Director's role, and never someone who recorded or changed the day.
  'time:approve': ['WORKSHOP_MANAGER', 'DIRECTOR'], // approve:time
  'time:view': ['TIMEKEEPER', 'SUPERVISOR', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'HR'], // view:time
  // ADR-074: everyone's job cards and who is busy. Whoever manages an open project sees who is busy too (the server says: MyJobCards.seesWorkload).
  'workload:view': ['TIMEKEEPER', 'SUPERVISOR', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'PROJECT_MANAGER'], // view:workload
  'clock:load': ['HR', 'DIRECTOR'], // load:clock_times (job cards, ADR-073)
  // Capacity: the workshop, management, Sales and project managers (the server also lets anyone managing an open project in).
  'capacity:view': ['TIMEKEEPER', 'SUPERVISOR', 'WORKSHOP_MANAGER', 'DIRECTOR', 'CEO', 'SALES', 'HR', 'PROJECT_MANAGER'], // view:time, view:workload, view:project_budget or accept:project_budget
  'trade:set': ['STORE_CONTROLLER', 'WORKSHOP_MANAGER', 'DIRECTOR'], // manage:recipients or manage:labour_rates
} as const satisfies Record<string, readonly RoleName[]>;

export type Permission = keyof typeof PERMISSION_ROLES;

/**
 * Server permissions that also admit to a UI permission, for grants the role
 * table above doesn't know: a role given approve:write_off in the database
 * then sees the approvals it may make (Qodo, PR #151). Any one admits.
 */
const SERVER_GRANTS: Partial<Record<Permission, readonly string[]>> = {
  'reports:view': ['view:reports'],
  'writeoffs:approve': ['approve:write_off'],
  'writeoffs:view': ['approve:write_off', 'adjust:inventory'],
  'issues:view': ['approve:project_issue', 'issue:inventory'],
  'materials:cost': ['edit:unit_cost'],
  'projects:close': ['close:project'],
  // A role given view:quality in the database sees the Quality Control pages the server lets it read.
  'quality:view': ['view:quality'],
  'budget:view': ['view:project_budget'],
  'time:view': ['view:time'],
  'workload:view': ['view:workload'],
  'time:record': ['record:time'],
  'time:approve': ['approve:time'],
  'clock:load': ['load:clock_times'],
};

export function usePermissions(): { hasPermission: (permission: Permission | string) => boolean } {
  const { user } = useAuth();
  const roles = (user?.roles ?? []).map((r) => r.toUpperCase() as RoleName);

  const hasPermission = (permission: Permission | string): boolean => {
    // ADMIN holds every permission on the server.
    if (roles.includes('ADMIN')) return true;
    // Fail closed (K11): an unrecognised permission must never grant access.
    // The server enforces permissions authoritatively; this is
    // defence-in-depth for UI gating.
    const allowed: readonly RoleName[] | undefined = (PERMISSION_ROLES as Record<string, readonly RoleName[]>)[permission];
    if (allowed?.some((r) => roles.includes(r))) return true;
    const granted = SERVER_GRANTS[permission as Permission];
    return !!granted && granted.some((code) => user?.permissions?.includes(code));
  };

  return { hasPermission };
}
