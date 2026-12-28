// Permission codes aligned with docs/08-api/authorization.md.
// Format: "action:resource".
export const PermissionCode = {
  CreateMaterial: 'create:material',
  EditMaterial: 'edit:material',
  // Setting an item's unit cost, which decides whether a write-off needs
  // someone else's approval: not the store's own (system audit C1).
  EditUnitCost: 'edit:unit_cost',
  CreateLocation: 'create:location',
  EditLocation: 'edit:location',
  DeleteLocation: 'delete:location',
  ManageLocationStatus: 'manage:location_status',
  CreateSupplier: 'create:supplier',
  EditSupplier: 'edit:supplier',
  ViewPurchaseOrder: 'view:purchase_order',
  CreatePurchaseOrder: 'create:purchase_order',
  SubmitPurchaseOrder: 'submit:purchase_order',
  ApprovePurchaseOrder: 'approve:purchase_order',
  CancelPurchaseOrder: 'cancel:purchase_order',
  ReceivePurchaseOrder: 'receive:purchase_order',
  ClosePurchaseOrder: 'close:purchase_order',
  // Raising, editing, submitting, cancelling and closing a Stores order (one
  // without a project); the purchase order codes above cover project orders.
  OrderStoresStock: 'order:stores_stock',
  // Signing a Stores order, and seeing them to sign; approve:purchase_order covers project orders.
  ApproveStoresOrder: 'approve:stores_order',
  ViewGoodsReceipt: 'view:goods_receipt',
  ReceiveInventory: 'receive:inventory',
  IssueInventory: 'issue:inventory',
  // Approving the storeman's issue of project material before it leaves the
  // store (ADR-043): the Workshop Manager, and the Director standing in. The
  // service also asks for one of those roles, so Admin sees the list but
  // approves only by holding one, as with orders.
  ApproveProjectIssue: 'approve:project_issue',
  TransferInventory: 'transfer:inventory',
  AdjustInventory: 'adjust:inventory',
  // Approving an adjustment worth more than inventory.writeOffApprovalAbove
  // that someone else asked for; nobody approves their own.
  ApproveWriteOff: 'approve:write_off',
  CheckOutTool: 'checkout:tool',
  CheckInTool: 'checkin:tool',
  // Giving a tool loan a later due date: the store's decision, not the borrower's.
  ExtendToolLoan: 'extend:tool_loan',
  ManageUsers: 'manage:users',
  ViewUsers: 'view:users',
  ViewReports: 'view:reports',
  ViewAuditLog: 'view:audit_log',
  ManageProjects: 'manage:projects',
  // Completing, cancelling or archiving a project: Admin, or the project's own
  // manager without it (system audit E3).
  CloseProject: 'close:project',
  // Changing any project's schedules and steps, and giving out its work (ADR-032):
  // Admin, and the Director and the Workshop Manager standing in for an absent
  // Project Manager (ADR-093). A project's own manager changes that project's without it.
  ManageProjectSchedule: 'manage:project_schedule',
  ManageRecipients: 'manage:recipients',
  ManageSettings: 'manage:settings',
  // How Sales prices a job for the client gives away its margin, so seeing it is
  // its own permission, not the purchase order one buyers hold.
  ViewSalesRfq: 'view:sales_rfq',
  ManageSalesRfq: 'manage:sales_rfq',
  // The Director approves a Sales RFQ's price before it goes to the client.
  ApproveSalesRfq: 'approve:sales_rfq',
  // The hourly selling rates Sales prices labour at; the Workshop Manager keeps them.
  ManageLabourRates: 'manage:labour_rates',
  ReverseInventoryTransaction: 'reverse:inventory_transaction',
  // Seeing and closing the defaults the workbook import applied (ADR-048): the
  // store controller, who knows the stock, and Admin.
  ManageDataExceptions: 'manage:data_exceptions',
  // A project's Quality Control Plan (ADR-049). Seeing them: the Quality
  // Engineer, the Workshop Manager, the Director and the CEO; a project's own
  // manager sees that project's without it.
  ViewQuality: 'view:quality',
  // The Quality Engineer's work: drafting, editing and revising a plan, the
  // data pack and its index, the plan's signed copy. Approving a plan is the
  // Workshop Manager's, by role (ADR-055).
  ManageQuality: 'manage:quality',
  // The workshop's part (ADR-055, ADR-056): drafting and editing a plan, and
  // raising and filing quality records. Plans are signed on paper.
  ContributeQuality: 'contribute:quality',
  // Project Control (ADR-060). A project's budget and spend in rand: the
  // Director, the CEO and Admin; a project's own manager sees that project's
  // without it. Margin stays with view:sales_rfq.
  ViewProjectBudget: 'view:project_budget',
  // Accepting an approved Sales RFQ as the project's budget, once the client orders.
  AcceptProjectBudget: 'accept:project_budget',
  // Recording each worker's day: the timekeeper and the Workshop Manager.
  RecordTime: 'record:time',
  // Approving a recorded day, or sending it back. The service also asks for the
  // Workshop Manager's or the Director's role, and never someone who recorded
  // or changed that day, so Admin approves only by holding one of those roles.
  ApproveTime: 'approve:time',
  // Seeing timesheets, clock times and overtime by person.
  ViewTime: 'view:time',
  // Seeing everyone's work: who is busy, the day's job cards, and the names on
  // crews (ADR-074). Without it, whoever manages an open project sees who is
  // busy, and anyone else their own (workload-scope.ts).
  ViewWorkload: 'view:workload',
  // Loading clock-in and clock-out times from the clocking system: HR (ADR-073).
  LoadClockTimes: 'load:clock_times',
} as const;

export type PermissionCodeValue = (typeof PermissionCode)[keyof typeof PermissionCode];

export const ALL_PERMISSION_CODES: PermissionCodeValue[] = Object.values(PermissionCode);

/**
 * What the Director doesn't hold (ADR-092). Admin's own, kept apart by the
 * owner: users, settings and the audit log. And Quality's work, which waits
 * for the quality branch, where the services' role checks are rewritten.
 */
export const DIRECTOR_LEAVES: readonly PermissionCodeValue[] = [
  PermissionCode.ManageUsers, PermissionCode.ManageSettings, PermissionCode.ViewAuditLog,
  PermissionCode.ManageQuality, PermissionCode.ContributeQuality,
];

export const RolePermissions: Record<string, PermissionCodeValue[]> = {
  ADMIN: [
    ...ALL_PERMISSION_CODES,
  ],
  STORE_CONTROLLER: [
    PermissionCode.CreateMaterial,
    PermissionCode.EditMaterial,
    // ADR-018: the store controller receives deliveries, so may add the supplier of one.
    PermissionCode.CreateSupplier,
    PermissionCode.EditSupplier,
    PermissionCode.CreateLocation,
    PermissionCode.EditLocation,
    PermissionCode.DeleteLocation,
    PermissionCode.ManageLocationStatus,
    PermissionCode.ReceiveInventory,
    PermissionCode.IssueInventory,
    PermissionCode.TransferInventory,
    PermissionCode.AdjustInventory,
    // Another store controller's write-offs over the limit, never their own.
    PermissionCode.ApproveWriteOff,
    PermissionCode.CheckOutTool,
    PermissionCode.CheckInTool,
    PermissionCode.ExtendToolLoan,
    PermissionCode.ManageProjects,
    PermissionCode.ManageRecipients,
    // No view:purchase_order: project orders and RFQs are Procurement's, and the
    // store sees only its own Stores orders, through order:stores_stock
    // (Stores and Procurement Separation Roadmap, Phase 4).
    PermissionCode.ReceivePurchaseOrder,
    // The storeman orders stock for the stores; Procurement buys for projects.
    PermissionCode.OrderStoresStock,
    PermissionCode.ViewGoodsReceipt,
    PermissionCode.ViewReports,
    PermissionCode.ViewUsers,
    PermissionCode.ReverseInventoryTransaction,
    // Other activity on the Movements page (counts, catalogue and user changes).
    PermissionCode.ViewAuditLog,
    // The Data to check page: what the workbook import could not know (ADR-048).
    PermissionCode.ManageDataExceptions,
  ],
  PROCUREMENT: [
    // Buyers add client-specific material to the catalogue from an order line; editing it stays with the store.
    PermissionCode.CreateMaterial,
    // Buyers know what things cost; the store, which writes stock off, doesn't set it (system audit C1).
    PermissionCode.EditUnitCost,
    PermissionCode.CreateSupplier,
    PermissionCode.EditSupplier,
    PermissionCode.ViewPurchaseOrder,
    PermissionCode.CreatePurchaseOrder,
    PermissionCode.SubmitPurchaseOrder,
    PermissionCode.CancelPurchaseOrder,
    PermissionCode.ClosePurchaseOrder,
    PermissionCode.ReceiveInventory,
    PermissionCode.ViewGoodsReceipt,
    PermissionCode.ManageProjects,
    PermissionCode.ViewReports,
  ],
  // View only: orders are signed by the roles below (po-approval.ts).
  APPROVER: [PermissionCode.ViewPurchaseOrder, PermissionCode.ViewReports],
  // These open the orders they sign. Who signs which order is decided in po-approval.ts.
  PROCUREMENT_MANAGER: [PermissionCode.ApprovePurchaseOrder, PermissionCode.ApproveStoresOrder, PermissionCode.ViewPurchaseOrder, PermissionCode.ViewSalesRfq, PermissionCode.ViewReports,
    // All of Procurement, the buyer's work included (migration 122): never signing an order they raised.
    PermissionCode.CreateMaterial, PermissionCode.EditUnitCost, PermissionCode.CreateSupplier, PermissionCode.EditSupplier,
    PermissionCode.CreatePurchaseOrder, PermissionCode.SubmitPurchaseOrder, PermissionCode.CancelPurchaseOrder, PermissionCode.ClosePurchaseOrder,
    PermissionCode.ManageProjects,
    // Raises Stores orders too, signed then by the Workshop Manager standing in.
    PermissionCode.OrderStoresStock,
    // Sees deliveries; booking stock in (receive:inventory) stays with the store.
    PermissionCode.ViewGoodsReceipt],
  // The Director stands in for every role (ADR-092, migration 123): every permission but Admin's own and,
  // until the quality branch is in, Quality's work. Duties kept to a role read stand-ins.ts as well.
  DIRECTOR: ALL_PERMISSION_CODES.filter((c) => !DIRECTOR_LEAVES.includes(c)),
  CEO: [PermissionCode.ApprovePurchaseOrder, PermissionCode.ViewPurchaseOrder, PermissionCode.ViewSalesRfq, PermissionCode.ViewQuality, PermissionCode.ViewReports,
    PermissionCode.ViewProjectBudget, PermissionCode.ViewTime, PermissionCode.ViewWorkload],
  WORKSHOP_MANAGER: [PermissionCode.ApprovePurchaseOrder, PermissionCode.ApproveProjectIssue, PermissionCode.ApproveStoresOrder, PermissionCode.ViewPurchaseOrder, PermissionCode.ManageLabourRates, PermissionCode.ViewQuality, PermissionCode.ContributeQuality, PermissionCode.ViewReports,
    // Records the crew's days, and approves those a timekeeper recorded (ADR-060).
    PermissionCode.RecordTime, PermissionCode.ApproveTime, PermissionCode.ViewTime, PermissionCode.ViewWorkload,
    // Stands in for an absent Project Manager (ADR-093): any project's schedule and work, not its money or closing.
    PermissionCode.ManageProjectSchedule],
  // Runs the projects they are named on (ADR-093). Across all projects: setting them up, who is busy, every
  // order with its prices, quality and reports. Budget, schedule, work and closing stay with being named on one.
  // Approves nothing: the Workshop Manager keeps time, project issues and quality plans.
  PROJECT_MANAGER: [PermissionCode.ManageProjects, PermissionCode.ViewWorkload, PermissionCode.ViewPurchaseOrder, PermissionCode.ViewQuality, PermissionCode.ViewReports],
  // Owns each project's Quality Control Plan (ADR-049): drafts it, and signs its column B (ADR-061).
  QUALITY_ENGINEER: [PermissionCode.ViewQuality, PermissionCode.ManageQuality, PermissionCode.ViewReports],
  // A client's person (ADR-061): no permissions. They see the plans of the projects an Admin gives them and sign
  // column C; the client fence (client-fence.ts) refuses them every other route.
  CLIENT: [],
  // Sales prices jobs for clients, so the project has to exist first. No
  // suppliers, purchase orders or Procurement RFQs.
  SALES: [
    PermissionCode.ViewSalesRfq,
    PermissionCode.ManageSalesRfq,
    PermissionCode.ManageProjects,
    PermissionCode.ViewReports,
    // The client has ordered: the approved quotation becomes the project's budget (ADR-060).
    PermissionCode.AcceptProjectBudget,
  ],
  // Records each worker's day for the Workshop Manager to approve (ADR-060).
  TIMEKEEPER: [PermissionCode.RecordTime, PermissionCode.ViewTime, PermissionCode.ViewWorkload, PermissionCode.ViewReports],
  // Sees everyone's job cards, timesheets and who is busy (ADR-074); records, approves and gives out nothing.
  SUPERVISOR: [PermissionCode.ViewTime, PermissionCode.ViewWorkload],
  // Loads clock times for the job cards (ADR-073); never the hours worked, and not who is busy (ADR-074).
  HR: [PermissionCode.LoadClockTimes, PermissionCode.ViewTime],
  TECHNICIAN: [
    PermissionCode.IssueInventory,
    PermissionCode.CheckOutTool,
    PermissionCode.CheckInTool,
    PermissionCode.ViewReports,
    PermissionCode.ViewUsers,
  ],
  VIEWER: [PermissionCode.ViewReports],
};