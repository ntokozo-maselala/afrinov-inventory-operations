// OpenAPI 3 description of the /api/v1 API, served by @fastify/swagger at
// /api/docs.
//
// Request bodies reuse the Zod schemas the route handlers validate with, so
// the documented payloads cannot drift from what the API accepts. Query
// strings that handlers read without a schema are described here directly.
// Response bodies are not described yet: each operation lists its status
// codes, and every error uses the shared Error envelope.
//
// openapi.test.ts fails when a route exists without an entry here (or the
// other way round), so a new endpoint must be added to OPERATIONS.
import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z, type ZodTypeAny } from 'zod';
import { PermissionCode, type PermissionCodeValue } from '../shared/permissions.js';
import { serviceVersion } from '../shared/version.js';
import { auditQuerySchema } from '../modules/audit/audit.routes.js';
import { ACTIVITY_TYPES } from '../modules/audit/activity.service.js';
import { changePasswordSchema, loginSchema } from '../modules/identity/auth.routes.js';
import { createUserSchema, lookupQuerySchema, signInQuerySchema, temporaryPasswordSchema, updateUserSchema } from '../modules/identity/user.routes.js';
import {
  issueSchema, transferSchema, adjustmentSchema, reversalSchema, stockReceiptSchema, returnSchema, returnManySchema, returnableQuerySchema, stockCountSchema, countSheetQuerySchema,
  consumableOutcomeSchema, outcomeWithdrawalSchema, adjustmentRequestQuerySchema, adjustmentRejectionSchema, adjustmentResubmitSchema,
  issueRequestSchema, issueRequestQuerySchema, issueApprovalSchema, issueDecisionSchema,
} from '../modules/inventory/inventory.routes.js';
import { toolCheckInSchema, toolCheckOutSchema, toolLoanDueDateSchema, toolRepairedSchema, toolRepairWriteOffSchema } from '../modules/inventory/tool.routes.js';
import {
  createMaterialSchema,
  moveLeftoversSchema,
  updateMaterialSchema,
  materialStatusSchema,
  createLocationSchema,
  updateLocationSchema,
  locationStatusSchema,
} from '../modules/inventory/material.routes.js';
import {
  createProjectSchema, updateProjectSchema,
  createScheduleSchema, updateScheduleSchema, nextMonthSchema, boardQuerySchema, procurementQuerySchema, replanSchema, addStepSchema, updateStepSchema,
} from '../modules/operations/project.routes.js';
import {
  createQualityPlanSchema, createQualityRecordSchema, listQualityPlansQuerySchema, listQualityRecordsQuerySchema, qualityRecordActionSchema,
  reviseQualityPlanSchema, updateQualityPlanSchema, updateQualityRecordSchema, indexItemsSchema, recordIndexItemSchema, createDocumentSectionSchema, updateDocumentSectionSchema, signOffSchema, signManySchema, indexSignOffSchema, planSigningSchema, planPrintQuerySchema, clientInviteSchema, clientInviteTokenSchema, acceptClientInviteSchema,
} from '../modules/quality/quality.routes.js';
import { listRecipientsQuerySchema, createRecipientSchema, updateRecipientSchema, setPinSchema, resetPinSchema, setTradeSchema } from '../modules/operations/recipient.routes.js';
import { absenceSchema, clockTimesSchema, clockingPeopleSchema, jobCardReasonSchema, jobCardSaveSchema, timesheetReportQuerySchema, workloadQuerySchema } from '../modules/project-control/job-card.routes.js';
import {
  acceptBudgetSchema, activityCreateSchema, activityListQuerySchema, activityUpdateSchema, atRiskSchema, budgetOrderRefSchema, capacityQuerySchema, createDaySchema, crewSchema, dayOffWorkSchema, reworkSchema,
  dayBodySchema, decisionReasonSchema, monthQuerySchema, rangeQuerySchema, timesheetListQuerySchema,
} from '../modules/project-control/project-control.routes.js';
import { confirmationSchema } from '../modules/inventory/receipt.routes.js';
import {
  createSupplierSchema,
  updateSupplierSchema,
  createPOSchema,
  updatePOSchema,
  listPOQuerySchema,
  confirmDeliverySchema,
  closeSchema,
  sendBackPOSchema,
  cancelSchema,
  createGRSchema,
  supplierReturnSchema,
} from '../modules/procurement/procurement.routes.js';
import {
  awardRfqSchema, cancelRfqSchema, createRfqSchema, declineQuoteSchema, listRfqQuerySchema, recommendQuoteSchema, recordQuoteSchema, sendRfqSchema, updateRfqSchema,
} from '../modules/procurement/rfq.routes.js';
import {
  createLabourRateSchema, createSalesRfqSchema, listLabourRatesQuerySchema, listSalesRfqQuerySchema, salesQuoteOptionsQuerySchema, sendBackSalesRfqSchema,
  updateLabourRateSchema, updateSalesRfqSchema,
} from '../modules/sales/sales-rfq.routes.js';
import { setOneSchema, setManySchema, resetSectionQuerySchema, resetSectionSchema, SETTING_SECTIONS } from '../modules/settings/settings.routes.js';
import {
  dateRangePresetSchema,
  materialCategorySchema,
  movementTypeSchema,
  stockStatusSchema,
} from '../modules/reporting/report-query.schema.js';
import { monthCloseSchema, monthReopenSchema } from '../modules/reporting/reporting.routes.js';
import { listDataExceptionsQuerySchema, resolveDataExceptionSchema } from '../modules/data-exceptions/data-exception.routes.js';

extendZodWithOpenApi(z);

export const API_PREFIX = '/api/v1';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface Operation {
  method: Method;
  /** Fastify-style path under /api/v1, e.g. `/materials/:id`. */
  path: string;
  tag: string;
  summary: string;
  description?: string;
  /** Public operations need no bearer token. */
  public?: boolean;
  /** Every permission the route checks; all are required. */
  permissions?: PermissionCodeValue[];
  /**
   * The permission for a project order, where a Stores order (no project)
   * needs order:stores_stock instead (Stores ordering roadmap).
   */
  byOrderKind?: PermissionCodeValue;
  /** ADMIN role required in addition to the permission. */
  adminOnly?: boolean;
  query?: z.ZodObject<z.ZodRawShape>;
  body?: ZodTypeAny;
  success?: number;
  successDescription?: string;
  /** Errors beyond the ones derived from auth, permissions and input. */
  errors?: number[];
  /** Non-JSON success content types (file downloads). */
  produces?: string[];
  /** A request body sent as a file of this type (an upload), not as JSON. */
  consumes?: string;
  /** Only registered when PROCUREMENT_ENABLED is on. */
  procurement?: boolean;
}

const yesNo = z.enum(['true', 'false']);
const locationType = z.enum(['RACK', 'STOREROOM', 'SHOP_FLOOR_AREA', 'CONTAINER', 'OFF_SITE']);
const commaList = (what: string) =>
  z.string().optional().openapi({ description: `${what}. Repeat the parameter or separate values with commas.` });

const reportQuery = z.object({
  range: dateRangePresetSchema.optional().openapi({ description: 'Date range preset. Default ALL. CUSTOM needs from and to.' }),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
  category: commaList(`Material categories (${materialCategorySchema.options.join(', ')})`),
  locationId: commaList('Location ids'),
  supplierId: commaList('Supplier ids'),
  materialId: commaList('Material ids'),
  stockStatus: stockStatusSchema.optional().openapi({ description: 'Default ALL.' }),
  itemStatus: z.enum(['ALL', 'ACTIVE', 'INACTIVE']).optional().openapi({ description: 'Default ACTIVE.' }),
  search: z.string().max(100).optional().openapi({ description: 'Matches SKU or name.' }),
  movementType: movementTypeSchema.optional(),
  page: z.coerce.number().int().positive().optional().openapi({ description: 'Default 1.' }),
  pageSize: z.coerce.number().int().positive().max(1000).optional().openapi({ description: 'Default 200.' }),
});

const movementFilters = z.object({
  materialId: z.string().optional(),
  type: movementTypeSchema.optional(),
  from: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, from its start, UTC) or an ISO time.' }),
  to: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, included in full, UTC) or an ISO time.' }),
  projectNumber: z.string().optional(),
  locationId: z.string().optional(),
  inside: z.enum(['true', 'false']).optional().openapi({ description: 'true: the location and the locations inside it (a room and its racks). Otherwise just the location.' }),
  actorId: z.string().optional().openapi({ description: 'Who posted the movement.' }),
  recipientId: z.string().optional().openapi({
    description: "Who it was issued to (with report=writeoffs: who was responsible); '__none__' for none recorded "
      + '(with report=writeoffs: damage, loss or scrap with nobody known).',
  }),
  q: z.string().optional().openapi({ description: 'Matches item code or name, location, project or who it was issued to.' }),
  report: z.enum(['issued', 'transfers', 'writeoffs', 'loans', 'returned']).optional().openapi({
    description: 'A Movements report: issued stock, transfers (the out leg, with otherLocationName), write-offs (adjustments other than count differences), '
      + 'tool loans (LOAN and LOAN_RETURN: tools checked out and back in, with their due date changes) or returned stock (RETURN, by the date it came back, each with returnOf: '
      + 'the issue it came from). Overrides type.',
  }),
});

const movementQuery = movementFilters.extend({
  before: z.string().optional().openapi({ description: "Paging: the `cursor` of the last row already shown; returns the next, older rows." }),
  limit: z.coerce.number().int().positive().max(1000).optional().openapi({ description: 'Default 200, at most 1000.' }),
});

const P = PermissionCode;

export const OPERATIONS: Operation[] = [
  // Health
  { method: 'get', path: '/health', tag: 'Health', summary: 'Liveness: the process is up', public: true },
  {
    method: 'get', path: '/health/ready', tag: 'Health', summary: 'Readiness: the database is reachable', public: true,
    errors: [503],
  },

  // Auth
  {
    method: 'post', path: '/auth/login', tag: 'Auth', summary: 'Log in and receive a bearer token', public: true,
    description: 'The token lasts the idle time in security.sessionTimeoutMinutes (default 60 minutes) and is renewed with '
      + '`POST /auth/refresh` while the person is active; a sign-in ends 12 hours after it began (ADR-035). '
      + 'Rate limited per IP (RATE_LIMIT_AUTH, default 5 per minute) and per account (10 wrong passwords in 15 minutes). '
      + 'The user carries their roles and the permission codes those roles grant, and mustChangePassword when an Admin set a temporary password (ADR-036). '
      + 'Each attempt is written on the sign-in log: SIGN_IN, FAILED or THROTTLED, with the address and browser (system audit F3).',
    body: loginSchema, errors: [401, 429],
  },
  {
    method: 'post', path: '/auth/refresh', tag: 'Auth', summary: 'Renew the bearer token while the person is active',
    description: 'Returns `{ token, user }`: a token for the idle time from now, for the same sign-in, with the account\'s roles '
      + 'as they are now. Refused with 401 once the sign-in is 12 hours old, or when the account has been deactivated. '
      + 'Any request with a token unrenewed for longer than the current idle time is refused with 401 (ADR-035).',
    errors: [401],
  },
  {
    method: 'get', path: '/auth/me', tag: 'Auth', summary: 'The logged-in user',
    description: 'Their id, email, name, roles (from the token), permissions and mustChangePassword, read from the database on each call.',
  },
  {
    method: 'post', path: '/auth/password', tag: 'Auth', summary: 'Change your own password',
    description: 'Checks the current password, refuses one you are using now, and returns `{ token, user }` for a fresh sign-in. '
      + 'Every other sign-in of the account ends (ADR-036). Rate limited as sign-in is. '
      + 'While a temporary password is in use, this, `GET /auth/me`, `POST /auth/refresh` and `POST /auth/logout` are the only calls accepted; others answer 403.',
    body: changePasswordSchema, errors: [401, 429],
  },
  {
    method: 'post', path: '/auth/logout', tag: 'Auth', summary: 'Sign out',
    description: 'Writes SIGN_OUT on the sign-in log (system audit F3) and answers 204. The sign-in ends on the server too (system audit F7): every sign-in that began no later than this one is refused from now on, copies of its token included; one begun after it carries on.',
    success: 204, errors: [401],
  },

  // Users
  { method: 'get', path: '/users', tag: 'Users', summary: 'List users', permissions: [P.ManageUsers] },
  {
    method: 'get', path: '/sign-ins', tag: 'Users', summary: 'The sign-in log, newest first',
    description: 'Sign-ins, wrong emails or passwords, attempts held back after too many, and sign-outs, each with the account (when known), '
      + 'address and browser, kept 12 months (system audit F3). `from` and `to` are days in South Africa; `to` takes in the whole day. '
      + 'Returns { total, items }; at most 500 a page.',
    permissions: [P.ManageUsers], query: signInQuerySchema, errors: [400],
  },
  {
    method: 'get', path: '/users/lookup', tag: 'Users', summary: 'Id and name of active users, for pickers',
    description: 'With forRecipient (a recipient id, or new), only the accounts a recipient may be linked to: none linked to another recipient, '
      + 'none holding Admin or Client, and each holding another role (F20-7). With a recipient id, the account already linked to it is listed too, '
      + 'whatever its roles and even if inactive, so a form shows what is saved.',
    query: lookupQuerySchema, permissions: [P.ViewUsers], errors: [400],
  },
  { method: 'get', path: '/users/:id', tag: 'Users', summary: 'Get a user', permissions: [P.ManageUsers], errors: [404] },
  {
    method: 'post', path: '/users', tag: 'Users', summary: 'Create a user with roles', permissions: [P.ManageUsers],
    description: 'The password is a starting one: the person must choose their own at first sign-in, unless mustChangePassword is false (ADR-036).',
    body: createUserSchema, success: 201, errors: [409],
  },
  {
    method: 'patch', path: '/users/:id', tag: 'Users', summary: 'Rename, (de)activate or change roles',
    permissions: [P.ManageUsers], body: updateUserSchema, errors: [404, 409],
    description: 'Refused (409) when it would leave no active Admin, would bring two or more active Admins down to one, '
      + 'or would deactivate you or take away your own Admin role (ADR-036).',
  },
  {
    method: 'post', path: '/users/:id/password', tag: 'Users', summary: 'Set a temporary password',
    description: 'The person must choose their own at the next sign-in, and any sign-in they have now ends (ADR-036). Not for your own account (409).',
    permissions: [P.ManageUsers], body: temporaryPasswordSchema, errors: [404, 409],
  },

  // Materials
  {
    method: 'get', path: '/materials', tag: 'Materials', summary: 'List materials',
    description: 'Each material carries its section (STORES or PROJECTS), its unit cost and, for Projects material, its project. For whoever sees stock (F18-2).',
    permissions: [P.ViewReports],
    query: z.object({
      category: materialCategorySchema.optional(), active: yesNo.optional(), q: z.string().optional(),
      section: z.enum(['STORES', 'PROJECTS']).optional(), projectNumber: z.string().optional(),
    }),
    errors: [400],
  },
  {
    method: 'get', path: '/materials/summary', tag: 'Materials', summary: 'How the catalogue adds up against Stock and Tools',
    description: 'Items per Materials tab (Stores, Tools, Projects), which add up to the catalogue; the lines and items on Stock; '
      + 'Stores and Tools items with no line on Stock and by stock state; and the tools the Tools page lists.',
    permissions: [P.ViewReports],
  },
  { method: 'get', path: '/materials/:id', tag: 'Materials', summary: 'Get a material', permissions: [P.ViewReports], errors: [404] },
  {
    method: 'get', path: '/units-of-measure', tag: 'Materials', summary: 'List units of measure',
    description: 'Every unit an item can have, in display order. A COUNTED unit takes whole quantities only; a MEASURED one up to 4 decimal places. needsReview marks a unit carried over from before the list that matched none of its codes.',
  },
  {
    method: 'post', path: '/materials', tag: 'Materials', summary: 'Create a material',
    description: 'Answers 201 Created. The SKU (up to 64 characters) is refused if another item has it in any capitals, and the name is up to 200 characters; both are trimmed and never blank (F18-3). A Projects material needs no project of its own (the order it is bought on says which); any project given must be open. A Stores material has no project. '
      + 'A unitCost needs edit:unit_cost (403 otherwise) and starts the item\'s cost history (system audit C1, C3).', permissions: [P.CreateMaterial], body: createMaterialSchema, success: 201, errors: [400, 403, 409],
  },
  {
    method: 'patch', path: '/materials/:id', tag: 'Materials', summary: 'Update a material',
    description: 'Not its status: sending active is refused, as an item is deactivated or reactivated with a reason on /materials/:id/status. '
      + 'Changing unitCost needs edit:unit_cost and a unitCostReason, kept in the cost history; a body that changes only the cost needs edit:unit_cost alone (system audit C1, C3).',
    permissions: [P.EditMaterial], body: updateMaterialSchema, errors: [400, 403, 404],
  },
  {
    method: 'get', path: '/materials/:id/cost-history', tag: 'Materials', summary: 'Each change of an item\'s unit cost',
    description: 'Newest first, at most 100: before and after (null: no price), the reason, who and when (system audit C3).',
    permissions: [P.ViewReports], errors: [404],
  },
  {
    method: 'patch', path: '/materials/:id/status', tag: 'Materials', summary: 'Deactivate or reactivate a material',
    description: 'Takes a reason from the list for that change, and a note when the reason is OTHER. Adds a row to Movements (type ITEM_DEACTIVATED or ITEM_REACTIVATED, quantity null); no stock moves. '
      + 'Changing an item to the status it already has does nothing, so a retry is safe. An item is deactivated only when clear: a 409 lists what stands in the way (details.blockers). There is no override.',
    permissions: [P.EditMaterial], body: materialStatusSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/materials/:id/deactivation-check', tag: 'Materials', summary: 'What must be dealt with before deactivating a material',
    description: 'Stock on hand, tools on loan, adjustments waiting for approval, and open orders still owing some. Empty when the item is clear. Deactivating checks again.',
    permissions: [P.EditMaterial], errors: [404],
  },
  {
    method: 'post', path: '/stock-items', tag: 'Materials', summary: 'Retired: add the item, then receive its stock',
    description: 'Creating an item with stock in one call put stock on the shelf with no order and no count (system audit D3). '
      + 'This refuses every request (400): add the item with POST /materials and receive its stock with POST /stock-receipts or POST /goods-receipts.',
    permissions: [P.CreateMaterial, P.ReceiveInventory], errors: [400],
  },

  // Locations
  {
    method: 'get', path: '/locations', tag: 'Locations', summary: 'List locations',
    description: 'Anyone signed in reads the places. inventoryCount, heldForProjectCount and, for a room with locations inside it, '
      + 'withinCount (the items on it and on them) are sent only to those holding view:reports.',
    query: z.object({
      q: z.string().optional(), type: locationType.optional(), active: yesNo.optional(),
      parentId: z.uuid().optional().openapi({ description: 'Only the locations inside this room or area.' }),
    }),
    errors: [400],
  },
  {
    method: 'get', path: '/locations/:id', tag: 'Locations', summary: 'Get a location',
    description: 'With view:reports, also the stock on it and on the locations inside it (stock) and the counts; '
      + 'dependencyCounts says which records keep it from being deleted (its stock lines, inventoryBalances, only with view:reports).',
    errors: [404],
  },
  {
    method: 'post', path: '/locations', tag: 'Locations', summary: 'Create a location',
    permissions: [P.CreateLocation], body: createLocationSchema, success: 201, errors: [409],
  },
  {
    method: 'patch', path: '/locations/:id', tag: 'Locations', summary: 'Update a location',
    permissions: [P.EditLocation], body: updateLocationSchema, errors: [404, 409],
  },
  {
    method: 'patch', path: '/locations/:id/status', tag: 'Locations', summary: 'Activate or deactivate a location',
    description: 'Deactivating is refused (409) until the location is clear: no stock on it, no tool out on loan from it, '
      + 'no adjustment waiting there, not where project deliveries are booked, and no active location inside it. '
      + 'The same rule applies to active=false on PATCH /locations/:id.',
    permissions: [P.ManageLocationStatus], body: locationStatusSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/locations/:id/deactivation-check', tag: 'Locations', summary: 'What must be dealt with before deactivating',
    description: 'The same list the deactivation would refuse with, for the screen to show first: `{ blockers: [{ kind, text, sku?, materialId?, storesStock? }], advice }`: `storesStock` says whether a STOCK line is the store\'s own (on the Stock list) or held for a project or of a Projects item (on the item\'s page), and `advice` what to do about the list.',
    permissions: [P.ManageLocationStatus], errors: [404],
  },
  {
    method: 'delete', path: '/locations/:id', tag: 'Locations', summary: 'Delete a location',
    description: 'Refused (409) while a location stands inside it, any record uses it (stock, movements, receipt lines, '
      + 'write-off or count requests, project issue request lines, tool repairs) or project deliveries are booked to it.',
    permissions: [P.DeleteLocation], success: 204, successDescription: 'Deleted', errors: [404, 409],
  },

  // Stock movements
  {
    method: 'get', path: '/inventory-transactions', tag: 'Stock movements', summary: 'Movement history, newest first',
    description: 'Ledger lines, and (for all movements and report=loans, unless type or issue slips narrow it) tool loan due date '
      + 'changes listed among them by when they were made: type DUE_DATE_CHANGE, quantity null (no stock moved), dueOn the new date, '
      + 'previousDueOn the one it replaced, reasonNote why, referenceId the loan. A check-out (LOAN) carries dueOn (agreed), '
      + 'currentDueOn and overdueOverrideReason; a check-in (LOAN_RETURN) carries dueOn (as it stood then) and daysLate '
      + '(zero or less: on time). For all movements and report=returned, used up and broken marks booked with nothing going '
      + 'back on the shelf are listed too, type USED_UP or BROKEN, and every withdrawal of a mark, type OUTCOME_WITHDRAWN: '
      + 'quantity null, usedUpQuantity or brokenQuantity how many, reasonNote the note or why it was withdrawn, returnOf and '
      + 'referenceId the issue (ADR-026). One cursor pages them all. An ISSUE carries returnedQuantity, usedUpQuantity and '
      + 'brokenQuantity so far; a RETURN carries the usedUpQuantity and brokenQuantity marked in the same counter visit, as booked, '
      + 'and bookedMarksLive, whether any of those still counts (the return is reversed only once they are withdrawn); '
      + 'trackUse says whether the item asks for used up or broken.',
    permissions: [P.ViewReports], query: movementQuery,
  },
  {
    method: 'get', path: '/inventory-transactions/summary', tag: 'Stock movements', summary: 'How many movements of each type the filters select',
    permissions: [P.ViewReports], query: movementFilters,
  },
  {
    method: 'get', path: '/inventory-transactions/actors', tag: 'Stock movements', summary: 'Everyone who has posted a movement (id and name)',
    permissions: [P.ViewReports],
  },
  {
    method: 'get', path: '/inventory-transactions/writeoffs-by-responsible', tag: 'Stock movements',
    summary: 'Write-off totals by who was responsible',
    description: 'Damage, loss and scrap that took stock away, for the same filters as the write-offs report: per responsible '
      + 'recipient (recipientId null: nobody known), how many write-offs and their value at unit cost (an item with no unit '
      + 'cost counts as 0), largest value first (ties by name, nobody known last), as { currency, totals }. Reversed write-offs and their reversals are left out. '
      + 'The report filter is implied. Who was responsible is for those who adjust stock or approve write-offs: adjust:inventory or approve:write_off as well (system audit F6).',
    permissions: [P.ViewReports], query: movementFilters, errors: [403],
  },
  {
    method: 'get', path: '/inventory-transactions/export', tag: 'Stock movements', summary: 'Download the filtered movement history as Excel',
    description: 'Refused with 400 when the filters select more than 10,000 movements.',
    permissions: [P.ViewReports], query: movementFilters, errors: [400],
    produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  },
  {
    method: 'post', path: '/inventory-issues', tag: 'Stock movements', summary: 'Issue stock to a recipient',
    description: 'One recipient (required) and up to 50 lines of Stores stock, booked all-or-nothing. '
      + 'Project material is not issued here (ADR-043): an issue with a projectNumber is refused (400), and goes to POST /issue-requests '
      + 'for the Workshop Manager\'s approval. A line with heldForProject, or a Projects item\'s leftover Stores stock, is refused (400). '
      + 'Lines for the same stock are checked against it as one total. '
      + 'Refused with 422 INSUFFICIENT_BALANCE when stock would go below zero, 404 for an unknown recipient, project, '
      + 'material or location, and 400 for an inactive one. Tools are refused (400): they are checked out, not issued. '
      + 'Returns the slip’s issueId, which POST /slips/:slipId/confirmation takes, and the transaction ids.',
    permissions: [P.IssueInventory], body: issueSchema, success: 201, errors: [404, 422],
  },
  {
    method: 'get', path: '/tools', tag: 'Tools', summary: 'Every active tool: in store where, out on loan and with whom',
    description: 'Per tool: inStore (on the shelf, by location), onLoan, owned (in store + on loan) and its open loans '
      + '(recipient, project, where it came from, how many were lent and how many are still out), each with its due date '
      + '(dueOn), daysLate (negative while days are left), state (ON_LOAN, DUE_SOON, OVERDUE, or NEEDS_DECISION once '
      + 'inventory.toolEscalateDays past due), overdue (past its due date) and its extensions, oldest first. '
      + 'A loan\'s lostWaiting is what waits to be written off as lost, lostSentBack the part of it sent back for changes; a repair\'s '
      + 'writeOffStatus is PENDING or CHANGES_REQUESTED while its write-off is open, else null (ADR-045).',
    permissions: [P.ViewReports],
  },
  {
    method: 'post', path: '/tools/check-out', tag: 'Tools', summary: 'Lend tools to a recipient',
    description: 'One recipient (required), an optional project and note, and up to 50 lines, booked all-or-nothing as one slip. '
      + 'Each line is a LOAN movement that takes the tool off its location. Tools only. '
      + 'Refused with 422 INSUFFICIENT_BALANCE when fewer are in store there. dueOn defaults to inventory.toolOverdueDays '
      + 'from today, but not after the project’s end date; a chosen dueOn is refused with 400 when before today, after '
      + 'the project ends, or more than inventory.toolMaxLoanDays away (administrators may exceed that). When the recipient '
      + 'already has an overdue tool: 400 unless overrideReason is given (details.overdueLoans lists them), or 409 '
      + 'INVALID_STATE when inventory.toolOverdueCheckout blocks it. Returns the slip, its loans and the due date. '
      + 'A tool held for repair is not lent (system audit B2). Retry-safe with an Idempotency-Key header (B3).',
    permissions: [P.CheckOutTool], body: toolCheckOutSchema, success: 201, errors: [404, 409, 422],
  },
  {
    method: 'post', path: '/tools/check-in', tag: 'Tools', summary: 'Take lent tools back',
    description: 'Each line is against a loan, at most what is still out on it, and comes back to the location it left. '
      + 'GOOD or DAMAGED puts it back in store (LOAN_RETURN); LOST needs a note and writes it off at once '
      + '(LOAN_RETURN and an ADJUSTMENT with reason LOSS), so it is no longer owned. Writing a tool off as LOST also '
      + 'needs adjust:inventory (403 otherwise): a borrower does not write off what they borrowed. A lost tool worth more '
      + 'than inventory.writeOffApprovalAbove, or with no unit cost, stays on loan while its write-off waits for '
      + 'approval by someone else (writeOffRequestIds, its loan in heldLoanIds; lostWaiting on the loan in GET /tools). '
      + 'Whether lost tools wait is decided on everything lost of one tool from one location on the check-in. Approving posts its '
      + 'return and its write-off against the loan. writeOffIds lists the write-offs posted at once. '
      + 'A DAMAGED tool is held for repair, not lent, until marked repaired or written off (system audit B2). Retry-safe with an Idempotency-Key header (B3).',
    permissions: [P.CheckInTool], body: toolCheckInSchema, success: 201, errors: [404],
  },
  {
    method: 'post', path: '/tools/repairs/:id/repaired', tag: 'Tools', summary: 'Mark a tool held for repair as repaired',
    description: 'It can be lent again (system audit B2). Refused with 409 when dealt with already, or while a write-off of it waits for approval. Retry-safe with an Idempotency-Key header.',
    permissions: [P.AdjustInventory], body: toolRepairedSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/tools/repairs/:id/write-off', tag: 'Tools', summary: 'Write off a tool held for repair',
    description: 'As damaged, with a reason (system audit B2): posted at once (201), or, over the write-off limit or with no unit cost, waiting for '
      + 'someone else\'s approval (202), the tool staying held until then. Retry-safe with an Idempotency-Key header.',
    permissions: [P.AdjustInventory], body: toolRepairWriteOffSchema, success: 201, errors: [404, 409],
  },
  {
    method: 'post', path: '/tools/loans/:id/due-date', tag: 'Tools', summary: 'Change a tool loan’s due date, later or earlier',
    description: 'Recorded as a change with its reason; the loan and its earlier dates are kept, and the most recent change wins. '
      + 'The new date must differ from the current one and not be before today, and is held to the same limits as at '
      + 'check-out (the project’s end date, and inventory.toolMaxLoanDays from check-out unless an administrator). '
      + '409 when the loan is all back. Returns the new and previous dates. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ExtendToolLoan], body: toolLoanDueDateSchema, success: 201, errors: [404, 409],
  },
  {
    method: 'get', path: '/tools/loans/:id/history', tag: 'Tools', summary: 'One tool loan from check-out to now',
    description: 'The loan (tool, recipient, project, location, how many were lent and are still out, its due date and state, '
      + 'null once all back) and its events oldest first: CHECKED_OUT (agreed due date, override reason), DUE_DATE_CHANGED '
      + '(new and previous date, reason), CHECKED_IN (condition, the due date then and daysLate) and BECAME_OVERDUE, which '
      + 'is worked out from the dates and never stored. 404 unless :id is a check-out.',
    permissions: [P.ViewReports],
    errors: [404],
  },
  {
    method: 'get', path: '/inventory-issues', tag: 'Reports', summary: 'Issued stock: issue slips with their lines, newest first',
    description: 'A slip is every line one issue posted; issues from before slips were recorded show as one-line slips. '
      + 'A slip is listed when any of its lines matches the filters. Reversals are not slips; a reversed line carries reversedById. '
      + 'Each slip carries its receipt (ADR-034): how the person collecting confirmed it, or why not, or null when nothing is recorded; '
      + 'changed is true when a line was reversed after it was confirmed.',
    permissions: [P.ViewReports],
    query: movementFilters.omit({ type: true, report: true }).extend({
      receipt: z.enum(['confirmed', 'unconfirmed', 'disputed']).optional().openapi({ description: 'Only slips confirmed (by PIN, signature or paper), only those not, or only those the person collecting said were wrong and not confirmed since.' }),
      before: z.string().optional().openapi({ description: 'Paging: the `cursor` of the last slip already shown.' }),
      limit: z.coerce.number().int().positive().max(200).optional().openapi({ description: 'Default 50, at most 200.' }),
    }),
  },
  {
    method: 'get', path: '/stock-receipts', tag: 'Reports', summary: 'Received stock: posted deliveries with their lines, newest first',
    permissions: [P.ViewReports],
    query: z.object({
      from: z.string().optional().openapi({ description: 'Delivery date, a day (YYYY-MM-DD, UTC), from its start.' }),
      to: z.string().optional().openapi({ description: 'Delivery date, a day (YYYY-MM-DD, UTC), included in full.' }),
      supplierId: z.string().optional(),
      locationId: z.string().optional().openapi({ description: 'Deliveries with a line into this location.' }),
      inside: z.enum(['true', 'false']).optional().openapi({ description: 'true: the location and the locations inside it (a room and its racks). Otherwise just the location.' }),
      q: z.string().optional().openapi({ description: 'Matches the receipt number, delivery note, supplier or an item code or name.' }),
      before: z.string().optional().openapi({ description: 'Paging: the `cursor` of the last delivery already shown.' }),
      limit: z.coerce.number().int().positive().max(200).optional().openapi({ description: 'Default 50, at most 200.' }),
    }),
  },
  {
    method: 'get', path: '/stock-counts', tag: 'Reports', summary: 'Stock counts with their count sheets and differences, newest first',
    description: 'lines is the full sheet (every item counted, with what the system had); counts posted before sheets were kept have no lines, only differences.',
    permissions: [P.ViewReports],
    query: z.object({
      from: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, UTC), from its start.' }),
      to: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, UTC), included in full.' }),
      locationId: z.string().optional(),
      inside: z.enum(['true', 'false']).optional().openapi({ description: 'true: the location and the locations inside it (a room and its racks). Otherwise just the location.' }),
      actorId: z.string().optional().openapi({ description: 'Who counted.' }),
      before: z.string().optional().openapi({ description: 'Paging: the `cursor` of the last count already shown.' }),
      limit: z.coerce.number().int().positive().max(200).optional().openapi({ description: 'Default 50, at most 200.' }),
    }),
  },
  {
    method: 'post', path: '/stock-receipts', tag: 'Stock movements', summary: 'Receive stock from a supplier',
    description: 'The supplier, delivery/invoice number, delivery date (defaults to now) and up to 50 lines, booked '
      + 'all-or-nothing as a goods receipt with no purchase order. Only while procurement is switched off: with it on, '
      + 'every delivery is booked against an approved order, the store\'s own or a project\'s (POST /goods-receipts), and this is refused with 400. '
      + 'Refused with 404 for an unknown supplier, material or location, and 400 for an inactive one.',
    permissions: [P.ReceiveInventory], body: stockReceiptSchema, success: 201, errors: [404],
  },
  {
    method: 'post', path: '/inventory-transfers', tag: 'Stock movements', summary: 'Move stock between two locations',
    description: 'Records two linked transactions. With heldForProject, moves that project\'s stock, which stays its at the destination; '
      + 'otherwise Stores stock. Refused with 422 INSUFFICIENT_BALANCE when the source is short, 404 for an unknown project.',
    permissions: [P.TransferInventory], body: transferSchema, success: 201, errors: [404, 422],
  },
  {
    method: 'get', path: '/stock-counts/sheet', tag: 'Stock movements', summary: 'The count sheet for one stock at one location',
    description: 'Every item with book stock there, Stores stock or one project\'s (heldForProject), the projects with stock here, and openedAt, '
      + 'when the sheet was opened by the database\'s clock. With inventory.blindCounts on, expected is null on every line (system audit C4-C6).',
    permissions: [P.AdjustInventory], query: countSheetQuerySchema, errors: [400, 404],
  },
  {
    method: 'post', path: '/stock-counts', tag: 'Stock movements', summary: 'Post a stock count for one location',
    description: 'The counted quantity of each item, with the system quantity the counter was shown. Every difference '
      + 'is posted as a COUNT_VARIANCE adjustment linked to one count id; items that match are recorded as counted only. '
      + 'A difference over inventory.writeOffApprovalAbove, or of an item with no unit cost, is recorded for someone '
      + 'else to approve instead (its requestId; waitingForApproval counts them), and posts as part of the count once approved. '
      + 'A count is of Stores stock or one project\'s (heldForProject), and FULL or SPOT (kind): a full count is refused (400) unless every item with '
      + 'stock there is on it. A line whose stock moved since it was shown, or, on a blind sheet (openedAt), was posted to since the sheet was opened, '
      + 'is held back for a recount (heldBack) and the rest post (system audit C4-C7). Refused with 409 CONFLICT when every line moved, '
      + '409 INVALID_STATE for an item with an adjustment already waiting at the location, 400 for a difference too '
      + 'large for one movement, and 404 for an unknown location or material.',
    permissions: [P.AdjustInventory], body: stockCountSchema, success: 201, errors: [404, 409],
  },
  {
    method: 'post', path: '/inventory-adjustments', tag: 'Stock movements', summary: 'Correct stock up or down with a reason',
    description: 'A signed quantity with a reason. DAMAGE, LOSS and SCRAP may name who was responsible (recipientId, an '
      + 'active recipient); naming someone needs a reasonNote saying what happened. Other reasons take no recipientId. '
      + 'With heldForProject, adjusts that project\'s stock; otherwise Stores stock. '
      + '400 VALIDATION_ERROR for either rule, 404 for an unknown material, location, recipient or project. '
      + 'Worth more than inventory.writeOffApprovalAbove (rand, at the unit cost of the item), or for an item with no cost, '
      + 'nothing is posted: 202 with status PENDING_APPROVAL, the requestId, value and limit, until someone else approves it. '
      + 'Otherwise 201 with status POSTED and the transactionId.',
    permissions: [P.AdjustInventory], body: adjustmentSchema, success: 201, errors: [202, 404, 422],
  },
  {
    method: 'post', path: '/issue-requests', tag: 'Stock movements', summary: 'Ask the Workshop Manager to approve issuing project material',
    description: 'The storeman\'s issue of project material (ADR-043): one recipient, the project, and up to 50 lines, each taking stock held for the '
      + 'project. Nothing is posted: 202 with status PENDING_APPROVAL and the requestId. Checked as the issue will be, so one that could never post is '
      + 'refused at once: 422 INSUFFICIENT_BALANCE when less is held for the project than this and the other waiting requests ask for, 400 for a '
      + 'closed or inactive project, an inactive item, recipient or location, a tool, or a part-unit of a counted item, and 404 for an unknown one. '
      + 'Retry-safe with an Idempotency-Key header.',
    permissions: [P.IssueInventory], body: issueRequestSchema, success: 202, errors: [404, 422],
  },
  {
    method: 'get', path: '/issue-requests', tag: 'Stock movements', summary: 'Project issues waiting for approval, or decided',
    description: 'Newest first, a page at a time (?limit up to 200, default 50; ?before the last row\'s cursor): PENDING unless another status is asked for; '
      + '?mine=true for your own; ?projectNumber for one project. Each has its project, recipient, lines (asked, approvedQuantity once approved, and for a '
      + 'waiting one onHand: what is held for the project there now), who asked and who decided, standIn when the Director approved or rejected in the '
      + 'Workshop Manager\'s place, the issueId of an approved one, and daysWaiting. Needs approve:project_issue or issue:inventory.',
    query: issueRequestQuerySchema, errors: [403],
  },
  {
    method: 'get', path: '/issue-requests/summary', tag: 'Stock movements', summary: 'How many project issues wait, and the oldest',
    description: '{ waiting, oldestRequestedAt, oldestDays, stock }, for the Dashboard, the menu and Issue stock. stock lists what the waiting requests ask for, '
      + 'per project, item and location ({ projectNumber, materialId, locationId, quantity }): a new request may not take it. Needs approve:project_issue or issue:inventory.',
    errors: [403],
  },
  {
    method: 'post', path: '/issue-requests/:id/approve', tag: 'Stock movements', summary: 'Approve a project issue, possibly for less',
    description: 'Posts the issue for what is approved, booked to the storeman who asked, and records the approval as the slip\'s confirmation '
      + '(method APPROVAL): no PIN or signature is asked for. Each line is approved in full unless given; a line may be given less, or 0 to leave it out, '
      + 'but at least one must be issued. Only the Workshop Manager, or the Director standing in (standIn), and never whoever asked: 403 otherwise. '
      + '409 INVALID_STATE once decided, 422 when the stock has moved since. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveProjectIssue], body: issueApprovalSchema, success: 201, errors: [403, 404, 409, 422],
  },
  {
    method: 'post', path: '/issue-requests/:id/reject', tag: 'Stock movements', summary: 'Reject a project issue waiting for approval',
    description: 'Posts nothing; a reason is required. Only the Workshop Manager, or the Director standing in. 409 INVALID_STATE once decided. '
      + 'Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveProjectIssue], body: issueDecisionSchema, success: 200, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/issue-requests/:id/cancel', tag: 'Stock movements', summary: 'Cancel your own project issue waiting for approval',
    description: 'Posts nothing; a reason is required. Only whoever asked for it (403 otherwise). 409 INVALID_STATE once decided. '
      + 'Retry-safe with an Idempotency-Key header.',
    permissions: [P.IssueInventory], body: issueDecisionSchema, success: 200, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/adjustment-requests', tag: 'Stock movements', summary: 'Adjustments waiting for approval, or decided',
    description: 'Newest first, a page at a time (?limit up to 200, ?before the last row\'s cursor): PENDING unless another status is asked for, each with its item, location, '
      + 'who asked and who decided, and daysWaiting: South African days waited, or waited before it was decided (system audit C8). ?mine=true keeps the caller\'s own. '
      + 'Each carries events, its history in order (SUBMITTED, CHANGES_REQUESTED, RESUBMITTED, APPROVED, COMPLETED, REJECTED, WITHDRAWN) with the request as it stood then (ADR-044); '
      + 'COMPLETED follows APPROVED and names the movement posted in transactionId (ADR-045). amendable says what whoever asked may change once it is sent back: ALL, QUANTITY or NOTE. '
      + 'Needs approve:write_off or adjust:inventory.',
    query: adjustmentRequestQuerySchema, errors: [403],
  },
  {
    method: 'get', path: '/adjustment-requests/summary', tag: 'Stock movements', summary: 'How many adjustments wait, and the oldest',
    description: '{ waiting, oldestRequestedAt, oldestDays, sentBackToMe, rejectedForMe, approvedForMe }, for the Dashboard (system audit C8): the last three are the caller\'s own, '
      + 'sent back for changes, or rejected or approved by someone else in the last 7 days (ADR-044, ADR-045). Needs approve:write_off or adjust:inventory.',
    errors: [403],
  },
  {
    method: 'post', path: '/adjustment-requests/:id/approve', tag: 'Stock movements', summary: 'Approve an adjustment someone else asked for',
    description: 'Posts the ADJUSTMENT, booked to whoever asked for it, checked again against the stock now. 403 for your own '
      + 'request, 409 INVALID_STATE once decided, 422 when there is no longer enough stock. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveWriteOff], success: 201, errors: [404, 409, 422],
  },
  {
    method: 'post', path: '/adjustment-requests/:id/reject', tag: 'Stock movements', summary: 'Reject or withdraw an adjustment waiting for approval',
    description: 'Posts nothing. Whoever asked for it may withdraw it with adjust:inventory, which makes it WITHDRAWN; anyone else needs approve:write_off and makes it REJECTED. '
      + '409 INVALID_STATE once decided. Retry-safe with an Idempotency-Key header.',
    body: adjustmentRejectionSchema, success: 200, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/adjustment-requests/:id/request-changes', tag: 'Stock movements', summary: 'Send an adjustment back to whoever asked, for changes',
    description: 'Posts nothing: the request becomes CHANGES_REQUESTED and stays open, holding its stock, until whoever asked sends it again or withdraws it (ADR-044). '
      + 'reason says what to change. 403 for your own request, 409 INVALID_STATE unless it is waiting. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveWriteOff], body: adjustmentRejectionSchema, success: 200, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/adjustment-requests/:id/resubmit', tag: 'Stock movements', summary: 'Amend an adjustment sent back to you and send it again',
    description: 'Only whoever asked for it (403 otherwise), and only while it is CHANGES_REQUESTED (409 INVALID_STATE otherwise). A field left out stays as it is. '
      + 'An adjustment made by hand is checked as a new one is (422 with too little stock). A tool lost on loan takes a new (negative) quantity and reasonNote, '
      + 'at most what is still out on its loan (422 otherwise), keeping its reason and borrower (ADR-045); a stock count\'s difference or a tool held for repair takes a new reasonNote only. '
      + 'It always waits for approval again: 202 { id, status: PENDING_APPROVAL, value }. Retry-safe with an Idempotency-Key header.',
    permissions: [P.AdjustInventory], body: adjustmentResubmitSchema, success: 202, errors: [403, 404, 409, 422],
  },
  {
    method: 'post', path: '/inventory-transactions/:id/returns', tag: 'Stock movements',
    summary: 'Return unused stock from an issue',
    description: 'Posts a RETURN that points at the issue and keeps its recipient and project, into the given location '
      + '(default: where it was issued from). At most the issued quantity less earlier returns and what was marked used up or broken. '
      + 'Refused with 400 when that is exceeded and 409 INVALID_STATE for anything but an unreversed issue.',
    permissions: [P.IssueInventory], body: returnSchema, success: 201, errors: [400, 404, 409],
  },
  {
    method: 'get', path: '/inventory-returns/returnable', tag: 'Stock movements',
    summary: 'What a recipient can still bring back',
    description: 'Their unreversed issues in the period (YYYY-MM-DD, the `to` day included), newest first, with the '
      + 'quantity issued, already returned, marked used up or broken (closedOff) and still out, and whether the item '
      + 'tracks use (trackUse); issues with nothing still out are left out. At most the latest '
      + '500 issues are looked at. Refused with 400 without a recipient.',
    permissions: [P.ViewReports], query: returnableQuerySchema, errors: [400],
  },
  {
    method: 'post', path: '/inventory-returns', tag: 'Stock movements',
    summary: 'Book what comes back at the counter',
    description: 'Up to 100 lines, each against its own issue, booked all-or-nothing. On each line, quantity goes '
      + 'back on the shelf as a RETURN (optionally into another location), and for an item that tracks use, usedUp '
      + 'and broken are marked against the issue without moving stock (ADR-026); at least one of the three. The '
      + 'three together, and lines for the same issue, are checked as one total against what is still out. Returns '
      + 'transactionIds (the RETURN rows) and outcomeIds. Refused with 400 when a line asks for more than is still '
      + 'out, 404 for an unknown issue, and 409 INVALID_STATE for anything but an unreversed issue or for used up or '
      + 'broken on an item that does not track use.',
    permissions: [P.IssueInventory], body: returnManySchema, success: 201, errors: [400, 404, 409],
  },
  {
    method: 'post', path: '/inventory-transactions/:id/reversal', tag: 'Stock movements',
    summary: 'Reverse a movement',
    description: 'Posts an opposite entry linked to the original; the ledger is never edited. Both legs of a transfer are reversed together. '
      + 'A receipt line against a purchase order is reversed with its order: the line\'s received quantity goes down and the order reopens (system audit A7). '
      + 'Refused with 409 CONFLICT when already reversed, 409 INVALID_STATE for a reversal, a whole order received at once, a receipt line partly returned to the supplier, '
      + 'or an adjustment over the write-off limit (put right by an adjustment the other way, for approval), '
      + 'and 422 INSUFFICIENT_BALANCE when the stock has already been used.',
    permissions: [P.ReverseInventoryTransaction], body: reversalSchema, success: 201, errors: [404, 409, 422],
  },
  {
    method: 'get', path: '/inventory-transactions/:id/outcomes', tag: 'Stock movements',
    summary: 'What became of an issue line: used up or broken',
    description: 'For an issue: quantity issued, returned, used up, broken and still out (issued less the other three), whether the '
      + 'item tracks use now, and every outcome oldest first, with its withdrawal when it was withdrawn. 404 for anything but an issue.',
    permissions: [P.ViewReports], errors: [404],
  },
  {
    method: 'post', path: '/inventory-transactions/:id/outcomes', tag: 'Stock movements',
    summary: 'Mark part of an issue used up or broken',
    description: 'Only for an item that tracks use after issue (Material.trackUse). No stock moves: it left the shelf at the issue. At most '
      + 'what is still out, which returns share. Refused with 400 when that is exceeded and 409 INVALID_STATE for anything but an '
      + 'unreversed issue of a tracked item. Returns the outcome id and where the issue now stands. Retry-safe with an Idempotency-Key header.',
    permissions: [P.IssueInventory], body: consumableOutcomeSchema, success: 201, errors: [400, 404, 409],
  },
  {
    method: 'post', path: '/consumable-outcomes/:id/withdrawal', tag: 'Stock movements',
    summary: 'Withdraw a used up or broken outcome recorded by mistake',
    description: 'Adds a row naming the outcome, with the reason; both are kept and count for nothing together. Refused with 409 CONFLICT '
      + 'when already withdrawn and 409 INVALID_STATE for a withdrawal. An issue with outcomes is reversed only once they are withdrawn. '
      + 'Retry-safe with an Idempotency-Key header.',
    permissions: [P.ReverseInventoryTransaction], body: outcomeWithdrawalSchema, success: 201, errors: [404, 409],
  },

  // Projects
  {
    method: 'get', path: '/projects', tag: 'Projects', summary: 'List projects',
    query: z.object({
      q: z.string().optional(),
      status: z.enum(['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED']).optional(),
      active: yesNo.optional(),
    }),
  },
  { method: 'get', path: '/projects/:projectNumber', tag: 'Projects', summary: 'Get a project', errors: [404] },
  {
    method: 'post', path: '/projects', tag: 'Projects', summary: 'Create a project', permissions: [P.ManageProjects],
    body: createProjectSchema, success: 201, errors: [409],
  },
  {
    method: 'patch', path: '/projects/:projectNumber', tag: 'Projects', summary: 'Update a project',
    description: 'Status decides whether the project is active: Completed and Cancelled are inactive. Completing or cancelling it is '
      + 'refused (409) while orders are still open, requests for quotation not awarded or cancelled, tools out on loan to it or '
      + 'write-offs of its stock waiting, and, to complete it, while schedules are open (system audit E1, E2). '
      + 'Completing or cancelling it, or changing its manager, also needs close:project or being its manager (403 otherwise: system audit E3).',
    permissions: [P.ManageProjects], body: updateProjectSchema, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/closing-check', tag: 'Projects', summary: 'What must be dealt with before closing a project',
    description: 'For ?to=COMPLETED or ?to=CANCELLED (the default): the list completing or cancelling would be refused with, '
      + '`{ blockers: [{ kind, text, id? }] }`.',
    permissions: [P.ManageProjects], errors: [404],
  },
  {
    method: 'delete', path: '/projects/:projectNumber', tag: 'Projects', summary: 'Archive a project',
    description: 'Archives rather than deletes: the project is cancelled, so the same check applies (409), and the same rule on who: '
      + 'close:project or its manager (403: system audit E3). Returns the archived project.',
    permissions: [P.ManageProjects], errors: [403, 404, 409],
  },
  // Job tracking (ADR-032). Anyone signed in may read; only the project's manager,
  // or a holder of manage:project_schedule (Admin), may change. Each change
  // answers with the whole schedule, its steps and totals.
  {
    method: 'get', path: '/project-step-templates', tag: 'Projects', summary: 'List the step templates a schedule can start from',
    description: 'Read from the projects.stepTemplates setting: each template’s name and its steps in order.',
  },
  {
    method: 'get', path: '/project-board', tag: 'Projects', summary: 'List the open schedules, most at risk first',
    description: 'Every schedule being planned or under way, with its project, manager, due date, steps done and totals: past the due date first, '
      + 'then late against plan, then the soonest expected finish. managerId filters by the project’s manager, assigneeId by a user assigned to any of its steps.',
    query: boardQuerySchema,
  },
  {
    method: 'get', path: '/projects/:projectNumber/procurement', tag: 'Projects', summary: "List the orders behind a project's Procurement step",
    description: 'The project’s purchase orders (and, with scheduleId, those of the other projects the schedule covers), not cancelled: each one’s status, supplier, '
      + 'lines still owed, expected delivery, last delivery and whether it is overdue, with no prices; and a summary, including allReceived. '
      + 'For the project’s manager, Admin, and holders of view:purchase_order or receive:purchase_order.',
    procurement: true, query: procurementQuerySchema,
    permissions: [P.ViewPurchaseOrder, P.ReceivePurchaseOrder, P.ManageProjectSchedule], errors: [403, 404],
  },
  {
    method: 'get', path: '/my-project-steps', tag: 'Projects', summary: 'List my unfinished steps',
    description: 'The steps assigned to the signed-in user that aren’t finished, on schedules being planned or under way, the soonest expected end first. `late`: under way and past its expected end.',
  },
  {
    method: 'get', path: '/projects/:projectNumber/schedules', tag: 'Projects', summary: "List a project's schedules",
    description: 'Open schedules first. Each has its steps and its totals, worked out from the steps: start, planned and forecast end, '
      + 'progress weighted by planned working days, daysLate (working days the forecast end is after the planned end; negative when early), '
      + 'daysPastDue, the current step and the first late step. `totals` covers the open schedules. '
      + 'Names and hours on a crew go only to those who see who is busy (view:workload, or managing an open project), whoever plans the project, and the person themselves; `crewCount` and `plannedHours` to everyone.',
    errors: [404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/schedules', tag: 'Projects', summary: 'Add a schedule to a project',
    description: 'Starts Planning, with the steps of the named template (if any) and no dates. Refused (409 INVALID_STATE) on a closed project. '
      + "alsoCovers names the other projects a joint job covers. Only the project's manager or Admin. Retry-safe with an Idempotency-Key header.",
    permissions: [P.ManageProjectSchedule], body: createScheduleSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/assignees', tag: 'Projects', summary: 'List who a step can be assigned to',
    description: "Every active user's id and name, for those who may change the project's schedules (its manager or Admin), who don't all hold view:users.",
    permissions: [P.ManageProjectSchedule], errors: [403, 404],
  },
  { method: 'get', path: '/project-schedules/:id', tag: 'Projects', summary: 'Get a schedule',
    description: 'Names and hours on a crew go only to those who see who is busy (view:workload, or managing an open project), whoever plans the project, and the person themselves; `crewCount` and `plannedHours` to everyone.', errors: [404] },
  {
    method: 'patch', path: '/project-schedules/:id', tag: 'Projects', summary: 'Change a schedule, or move it on',
    description: 'Status: Planning to Active once every step has its planned start and end (the plan is then locked, and each step’s '
      + 'expected dates start as its plan); Active to Done once every step is at 100%; Done back to Active; Planning or Active to Cancelled. '
      + 'A done or cancelled schedule is otherwise read-only (409 INVALID_STATE). Admin (manage:project_schedule) or the project’s own manager.',
    permissions: [P.ManageProjectSchedule], body: updateScheduleSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/project-schedules/:id/next-month', tag: 'Projects', summary: "Start a recurring job's next month",
    description: 'A new Planning schedule on the same project with this one’s steps at 0%, their plan and due date moved on a month, '
      + 'named after its month unless a name is given. This one is unchanged. Retry-safe with an Idempotency-Key header. Admin (manage:project_schedule) or the project’s own manager.',
    permissions: [P.ManageProjectSchedule], body: nextMonthSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/project-schedules/:id/replan', tag: 'Projects', summary: 'Re-plan a started schedule',
    description: 'New planned dates for the steps given, with the reason. The old plan is kept in the audit log. Active schedules only. Admin (manage:project_schedule) or the project’s own manager.',
    permissions: [P.ManageProjectSchedule], body: replanSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/project-schedules/:id/steps', tag: 'Projects', summary: 'Add a step to a schedule',
    description: 'At the position given (the end by default). Once the schedule has started, the step needs its planned dates and a reason. '
      + 'Assigned only to an active user. Retry-safe with an Idempotency-Key header. Admin (manage:project_schedule) or the project’s own manager.',
    permissions: [P.ManageProjectSchedule], body: addStepSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'patch', path: '/project-steps/:id', tag: 'Projects', summary: 'Update a step',
    description: 'While planning: name, position, planned dates, assignee and notes. Once started: expected dates, progress, actual dates, '
      + 'name, position, assignee and notes; the plan changes only by a re-plan. An actual end goes with progress 100 and an actual start. '
      + 'shiftLaterBy moves the expected dates of the unfinished steps after this one by that many working days. '
      + 'Retry-safe with an Idempotency-Key header, so a replay never moves them twice. Admin (manage:project_schedule) or the project’s own manager.',
    permissions: [P.ManageProjectSchedule], body: updateStepSchema, errors: [403, 404, 409],
  },
  {
    method: 'delete', path: '/project-steps/:id', tag: 'Projects', summary: 'Remove a step',
    description: 'Once the schedule has started, needs ?reason= and keeps at least one step. Admin (manage:project_schedule) or the project’s own manager.',
    query: z.object({ reason: z.string().optional() }),
    permissions: [P.ManageProjectSchedule], errors: [403, 404, 409],
  },
  // ── Project Control (ADR-060) ──────────────────────────────────────────
  {
    method: 'post', path: '/sales-rfqs/:id/accept-budget', tag: 'Project Control', summary: "Accept an approved Sales RFQ as its project's budget",
    description: 'Once the client orders. Its figures freeze: labour, material, other costs and delivery at cost (excl. VAT and markup), the hours each trade is allowed '
      + '(Σ hours × equipment line quantity), and the quotation total excl. VAT as revenue. clientOrderRef is the client\'s order number, kept here once; a new quality plan draft takes it. '
      + 'A project has one current budget: accepting another supersedes it, and needs a reason. Refused (409) unless approved and the project open, or when it is already a budget. '
      + 'revenueExVat is returned only to those who see Sales RFQs. Retry-safe with an Idempotency-Key header.',
    procurement: true, permissions: [P.AcceptProjectBudget], body: acceptBudgetSchema, success: 201, errors: [404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/budget', tag: 'Project Control', summary: "Get a project's budget and its history",
    description: '{ current, history }: the current budget and every one it superseded, with the reason. For view:project_budget or the project\'s own manager; revenue only with view:sales_rfq too.',
    errors: [403, 404],
  },
  {
    method: 'patch', path: '/projects/:projectNumber/budget', tag: 'Project Control', summary: "Correct the client's order number on the current budget",
    description: 'The old one stays in the audit log.', permissions: [P.AcceptProjectBudget], body: budgetOrderRefSchema, errors: [404],
  },
  {
    method: 'put', path: '/project-steps/:id/crew', tag: 'Project Control', summary: "Set a step's crew",
    description: 'The whole crew: people the store issues to (workers and contractors) with a trade, each with planned hours (more than 0, to 2 places). '
      + 'Someone taken off keeps the hours they recorded. A done or cancelled schedule, or a closed project, is read-only (409). '
      + "Only the project's manager or Admin (manage:project_schedule). Returns the schedule. Retry-safe with an Idempotency-Key header.",
    body: crewSchema, errors: [403, 404, 409],
  },
  {
    method: 'put', path: '/project-steps/:id/day-off-work', tag: 'Project Control', summary: "Give out a step's weekend or closed-day work",
    description: "Everyone on the step that day, and their hours: the list replaces the day's, and empty clears it. Their job cards go out when the day begins, or at once if it has. "
      + 'Refused for a working day, a day past its deadline, someone not on the crew or a finished step (400), and for someone marked away, or whose card has been sent or already holds it (409). '
      + "Only the project's manager or Admin (manage:project_schedule). Returns the schedule. Retry-safe with an Idempotency-Key header.",
    body: dayOffWorkSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/project-steps/:id/rework', tag: 'Project Control', summary: 'Open a finished step again for rework',
    description: "Who redoes it, the hours it needs, and why. Only the project's manager or Admin (manage:project_schedule). Returns the schedule. Retry-safe with an Idempotency-Key header.",
    body: reworkSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/crew-candidates', tag: 'Project Control', summary: 'List who can be put on a crew',
    description: "Active workers and contractors, with their trade. For the project's manager or Admin (manage:project_schedule).", errors: [403, 404],
  },
  {
    method: 'put', path: '/project-schedules/:id/at-risk', tag: 'Project Control', summary: 'Mark a schedule at risk, or clear it',
    description: "The project manager's own judgement, with why; null clears it. On the board and in the report; each change is in the audit log. The project's manager or Admin (manage:project_schedule).",
    body: atRiskSchema, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/control', tag: 'Project Control', summary: "Get a project's control figures",
    description: 'Schedule totals; hours allowed, planned, booked (approved), pending and forecast, by trade and by step and person; material quantities received, issued, returned and held; '
      + 'signals; and what the figures can\'t show. spend (budget against forecast cost) only for view:project_budget or the project\'s own manager; margin with view:sales_rfq too; '
      + "quality for view:quality or the project's own manager. Each step's hours count everyone on it; the people behind them are cut as on a schedule, with `crewCount`. Each figure's definition is in control.service.ts.",
    errors: [404],
  },
  {
    method: 'get', path: '/project-control/overview', tag: 'Project Control', summary: 'Get every open job at a glance',
    description: 'Each project with an open schedule: progress, lateness, hours against allowance, at-risk, warnings, and for those who may see it, budget against forecast.',
  },
  {
    method: 'get', path: '/capacity', tag: 'Project Control', summary: "Get a month's capacity and load",
    description: 'Capacity per person is the month\'s working days × projects.hoursPerDay; load is time recorded in the month, plus time on job cards sent and waiting, plus the hours left on each step (what each person last said is still needed, or what is left of their plan), spread over the step\'s remaining working days. '
      + 'By trade too. With salesRfqId, start and end, a job not yet won adds its hours by role over those dates, and `fits` says whether every trade it needs has room. '
      + 'For view:time, manage:project_schedule, view:project_budget, accept:project_budget, or anyone managing an open project.',
    query: capacityQuerySchema, errors: [403, 404],
  },
  {
    method: 'get', path: '/overtime', tag: 'Project Control', summary: "Get a month's overtime",
    description: 'Approved time in the month (by the day each shift began), by person and by project: ordinary, weekday overtime, Saturday, Sunday and public holiday hours, and the cost for view:project_budget.',
    query: monthQuerySchema, permissions: [P.ViewTime], errors: [403],
  },
  {
    method: 'get', path: '/timesheets', tag: 'Timesheets', summary: 'List working days',
    description: 'In a range of at most 62 days, newest first, at most 500. Each with its stretches, totals (attendance, worked, project, other work, unbooked, overtime) and flags. Rand only for view:project_budget.',
    query: timesheetListQuerySchema, permissions: [P.ViewTime], errors: [403],
  },
  {
    method: 'get', path: '/timesheets/day/:date', tag: 'Timesheets', summary: 'Get the day sheet',
    description: 'Everyone whose days are recorded (active workers and contractors with a trade), each with their day if it is recorded, and what the plan suggests: '
      + 'the steps under way that day they are on, with what is left of their hours over the step\'s remaining working days. A suggestion is never counted. '
      + ':date is a day that exists, as YYYY-MM-DD; anything else is refused (400 VALIDATION_ERROR).',
    // 400 by hand: the builder adds it only for a query, a body or an upload, and this route checks its path.
    permissions: [P.ViewTime], errors: [400, 403],
  },
  {
    method: 'get', path: '/timesheets/missing', tag: 'Timesheets', summary: 'List working days not recorded',
    description: 'For each working day in the range up to today, the people whose day isn\'t recorded. A prompt, not a rule: leave isn\'t recorded in the platform.',
    query: rangeQuerySchema, permissions: [P.ViewTime], errors: [403],
  },
  {
    method: 'get', path: '/timesheets/bookable-steps', tag: 'Timesheets', summary: 'List the steps time can be booked to',
    description: 'Steps of started schedules of open projects, by project, schedule and position. A step of a schedule since marked done still takes a late entry, but isn\'t offered.',
    permissions: [P.RecordTime], errors: [403],
  },
  {
    method: 'get', path: '/timesheets/waiting', tag: 'Timesheets', summary: 'List days waiting for approval',
    description: 'Oldest first, each with canDecide: whether the signed-in user may approve or send it back.',
    permissions: [P.ViewTime], errors: [403],
  },
  { method: 'get', path: '/timesheets/:id', tag: 'Timesheets', summary: 'Get a working day', permissions: [P.ViewTime], errors: [403, 404] },
  {
    method: 'get', path: '/timesheets/:id/history', tag: 'Timesheets', summary: "Get a working day's history",
    description: 'Every step, oldest first, with the day as it stood after it.', permissions: [P.ViewTime], errors: [403, 404],
  },
  {
    method: 'post', path: '/timesheets', tag: 'Timesheets', summary: "Record a person's working day",
    description: 'A draft: clock-in on the work date, clock-out (may be after midnight, within 24 hours; null while missing), and stretches inside them, each on a step of a started '
      + 'schedule of an open project or on a workshop activity, not overlapping. Times are South African, to the minute. Each stretch is split by the overtime rules and priced at the person\'s trade. '
      + 'One day per person and date (409). Not for a day from the job card start date on: cards cover it (409). Retry-safe with an Idempotency-Key header.',
    permissions: [P.RecordTime], body: createDaySchema, success: 201, errors: [404, 409],
  },
  {
    method: 'put', path: '/timesheets/:id', tag: 'Timesheets', summary: 'Change a draft or a day sent back',
    description: 'As a whole, with the same checks as recording it.', permissions: [P.RecordTime], body: dayBodySchema, errors: [403, 404, 409],
  },
  {
    method: 'delete', path: '/timesheets/:id', tag: 'Timesheets', summary: 'Delete a draft never submitted',
    description: 'For a day recorded for the wrong person or date. The audit log keeps it.', permissions: [P.RecordTime], success: 204, errors: [404, 409],
  },
  {
    method: 'post', path: '/timesheets/:id/submit', tag: 'Timesheets', summary: 'Submit a day for approval',
    description: 'Needs the clock-out and a stretch, and a note when the day runs past midnight or the overtime window. Re-split with the rules in force. Once job cards have started, only your own (403). Retry-safe with an Idempotency-Key header.',
    permissions: [P.RecordTime], errors: [404, 409],
  },
  {
    method: 'post', path: '/timesheets/:id/approve', tag: 'Timesheets', summary: 'Approve a day',
    description: 'By the Workshop Manager, or the Director standing in, who neither recorded, changed nor submitted it, and whose own day it isn\'t (403). Refused (409) until HR\'s clock times are in with a clock-out, and while the day\'s hours are more than they hold less lunch or fall outside them; HR\'s times are then kept as the day\'s. Fixes the split, the trade rate and the rules. '
      + 'Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveTime], errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/timesheets/:id/return', tag: 'Timesheets', summary: 'Send a submitted day back',
    description: 'With what to put right. By the same people who may approve it. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveTime], body: decisionReasonSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/timesheets/:id/reopen', tag: 'Timesheets', summary: 'Reopen an approved day for correction',
    description: 'With what needs correcting. It no longer counts until approved again; its history keeps what was approved. Refused once a project it books time to is closed. Retry-safe with an Idempotency-Key header.',
    permissions: [P.ApproveTime], body: decisionReasonSchema, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/job-cards/mine', tag: 'Timesheets', summary: "My job cards",
    description: "The signed-in person's own cards, the ten newest. `person` is null when no recipient is linked to their account; `startsOn` is when job cards start (null while off). `seesWorkload` says whether Who is busy shows them everyone or only themselves.",
  },
  {
    method: 'get', path: '/job-cards/day/:date', tag: 'Timesheets', summary: "List a day's job cards",
    description: "Everyone's cards for a day, with their timesheets. Before they are issued, `preview` is what the plan would put on them, as the workload's days to come.",
    permissions: [P.ViewTime, P.ViewWorkload], errors: [400, 403],
  },
  {
    method: 'get', path: '/job-cards/day/:date/print', tag: 'Timesheets', summary: "Print a day's job cards",
    description: "One person to a page, with blanks to fill in by hand.",
    permissions: [P.ViewTime, P.ViewWorkload], produces: ['application/pdf'], errors: [400, 403, 404],
  },
  {
    method: 'get', path: '/job-cards/waiting', tag: 'Timesheets', summary: "List timesheets waiting for approval",
    description: "Oldest first. `holdUp` says why one cannot be approved yet, such as clock times HR has not loaded.",
    permissions: [P.ViewTime, P.ViewWorkload], errors: [403],
  },
  {
    method: 'get', path: '/job-cards/workload', tag: 'Timesheets', summary: 'Who is busy over a range',
    description: "Minutes planned, worked and unallocated by person, at most 184 days and 50 people a page (`nextPage`). `by` is the server's choice: days up to 14, weeks up to 100, months beyond; the periods are those with a card, or to come. `hidesWeekends` says a week shows Monday to Friday only (`projects.weekDays`), and `hidden` what was on the days left out; every total counts them all the same. Days to come, up to 184 from today, are what the plan gives if everything goes to plan, worked out afresh each time (`projected`, always `provisional`); asking writes nothing. "
      + "`scope` says whose rows came back: `all` for holders of `view:workload` and whoever manages an open project, otherwise `own`, whatever `recipientId` asks for. "
      + "`provisional` until each timesheet is sent and HR's clock times are in: the plan and the standard day stand in. `unallocatedDays` is the days in a row with nothing worked on a job (flagged at 7). "
      + '`overtimeMinutes` (the overtime paid, as on Timesheets), `noClockOut` and, by day, the `cardId` of each period only for holders of `view:time`.',
    query: workloadQuerySchema, errors: [400],
  },
  {
    method: 'get', path: '/job-cards/timesheets', tag: 'Timesheets', summary: "Every timesheet of a period",
    description: "Newest first, by `kind`: job cards (CARD) and days recorded without one (DAY), with their status: approved, waiting (SUBMITTED), sent back (RETURNED), not sent yet (OPEN) or closed at zero; clock times with neither (CLOCK) and days away (ABSENCE), whose status is null. `unallocatedMinutes` is the time at work not given to a job, null for a day away. It is `provisional` on a CARD until it is sent or closed and HR's clock times are in; on a DAY until it is approved, or sent with HR's times in; never on a CLOCK, which has no timesheet to come. At most 184 days, and 100 rows a page (`nextPage`); `counts` by status, `pay` and `people` cover the whole range, whatever page or status is listed.",
    permissions: [P.ViewTime], query: timesheetReportQuerySchema, errors: [400, 403],
  },
  {
    method: 'get', path: '/job-cards/timesheets/export', tag: 'Timesheets', summary: "Every timesheet of a period, as Excel",
    description: "The same list with every row, whatever `page` says, and each person's hours for pay on a second sheet.",
    permissions: [P.ViewTime], query: timesheetReportQuerySchema, produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], errors: [400, 403],
  },
  {
    method: 'get', path: '/job-cards/:id', tag: 'Timesheets', summary: "Get a job card",
    description: "Your own, or any with view:time.",
    errors: [404],
  },
  {
    method: 'put', path: '/job-cards/:id', tag: 'Timesheets', summary: "Fill in the timesheet beside a job card",
    description: "Your own only, until the cut-off: the time in `projects.jobCardCutOff` on the next working day, midnight at its end unless an Admin changed it. Work can't be added to it or taken off it: `added` and `removed` are refused (400), as only the project's manager gives out work. A card with nothing on it can be sent. With `send`, every line needs its hours, whether it is finished, and a `reason` when more was worked than planned; on any other line `reason` is an optional note. A day that runs past midnight or the overtime window needs `lateReason`, once HR's clock times are in. Retry-safe with an Idempotency-Key header.",
    body: jobCardSaveSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/job-cards/:id/take-back', tag: 'Timesheets', summary: 'Take a sent timesheet back',
    description: 'By its own person, before it is decided. Retry-safe with an Idempotency-Key header.', errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/job-cards/:id/approve', tag: 'Timesheets', summary: "Approve a timesheet",
    description: "By the Workshop Manager or the Director, never their own or one they filled in, once HR has loaded the clock times. Posts the hours and moves the plan. Retry-safe with an Idempotency-Key header.",
    permissions: [P.ApproveTime], errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/job-cards/:id/return', tag: 'Timesheets', summary: "Send a timesheet back",
    description: "With what to put right. It can be sent again until the next cut-off from today. Retry-safe with an Idempotency-Key header.",
    permissions: [P.ApproveTime], body: jobCardReasonSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/job-cards/:id/reopen', tag: 'Timesheets', summary: "Reopen a timesheet approved or closed at zero",
    description: "Its hours count nowhere until it is approved again. Retry-safe with an Idempotency-Key header.",
    permissions: [P.ApproveTime], body: jobCardReasonSchema, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/clock-times/:date', tag: 'Timesheets', summary: "Get a day's clock times",
    description: "With view:time or load:clock_times. `night`: the clock-out is the next morning's.",
    errors: [400, 403],
  },
  {
    method: 'put', path: '/clock-times/:date', tag: 'Timesheets', summary: "Load a day's clock times",
    description: "For the people listed; a null clock-in removes one. Times are HH:MM, from 00:00 to 23:59. A clock-out before the clock-in is refused unless `night` is true, which makes it the next morning's. Equal times are always refused. Times still to come are refused, and a shift over 14 hours unless `long` confirms it. Refused while the day's job card is approved, or its day recorded without one is, unless that day was approved before any clock-out was loaded.",
    permissions: [P.LoadClockTimes], body: clockTimesSchema, errors: [400, 403, 409],
  },
  {
    method: 'get', path: '/clocking-people', tag: 'Timesheets', summary: "Who the people in the clocking file are",
    description: 'By person number and name together. A null `recipientId` is someone left out of job cards.',
    permissions: [P.LoadClockTimes], errors: [403],
  },
  {
    method: 'put', path: '/clocking-people', tag: 'Timesheets', summary: 'Say who people in the clocking file are',
    description: 'For the people listed; the others stay as they are. Number and name are kept less case and spacing.',
    permissions: [P.LoadClockTimes], body: clockingPeopleSchema, errors: [400, 403],
  },
  {
    method: 'put', path: '/absences', tag: 'Timesheets', summary: 'Mark someone on leave, sick or absent',
    description: 'On the working days of a period, or clears it with a null `kind`. They get no job card for those days.',
    permissions: [P.LoadClockTimes], body: absenceSchema, errors: [400, 403, 409],
  },
  {
    method: 'get', path: '/project-schedules/:id/delays', tag: 'Timesheets', summary: "Why a schedule is late",
    description: "Each step late of its own accord, the reasons given on timesheets (with view:time, or for the project's manager), and the steps it pushes.",
    errors: [404],
  },
  {
    method: 'get', path: '/trades', tag: 'Timesheets', summary: 'List the trades a worker can have',
    description: 'The roles on the Labour rates list that are in use, by name, without their rates (which are selling prices).',
  },
  {
    method: 'get', path: '/work-activities', tag: 'Timesheets', summary: 'List workshop activities',
    description: 'What time not on a project goes on. ?all=true includes inactive ones.', query: activityListQuerySchema,
  },
  {
    method: 'post', path: '/work-activities', tag: 'Timesheets', summary: 'Add a workshop activity',
    permissions: [P.ApproveTime], body: activityCreateSchema, success: 201, errors: [409],
  },
  {
    method: 'patch', path: '/work-activities/:id', tag: 'Timesheets', summary: 'Rename a workshop activity, or stop using it',
    permissions: [P.ApproveTime], body: activityUpdateSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/leftovers', tag: 'Projects', summary: 'List the project material still in stock',
    description: 'Its leftovers (Stores stock of its own items) and any item with stock held for it, each with `held`, how much is held for the project, and `itemProject`, the item\'s own. '
      + 'Once the project is completed or cancelled (closed: true), these move to Stores. Needs view:reports, as the catalogue does (F18-2).',
    permissions: [P.ViewReports],
    errors: [404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/leftovers/move', tag: 'Projects', summary: 'Move the leftovers of a closed project to Stores',
    description: 'All or none. Stock held for the project first becomes Stores stock where it is (a linked TRANSFER_OUT and TRANSFER_IN, reference MoveToStores, not reversed on its own). '
      + 'The project\'s own item, or one with no project, then becomes a Stores item in its chosen `category`, keeping its SKU, stock and history, with no project and no Required Stock. '
      + 'A Stores item, or another project\'s item, is sent with no category: it keeps what it is, and only the stock held for this project moves. '
      + 'Refused (400) for an item still on an open project order or request for quotation, or held for another project: it stays project material until that is finished. '
      + 'Retry-safe with an Idempotency-Key header (system audit B3).',
    permissions: [P.EditMaterial], body: moveLeftoversSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/materials/no-project/leftovers', tag: 'Projects', summary: 'List Projects items with no project still in stock',
    description: 'They are not issued, so they move to Stores. Returns { project: null, items }.',
    permissions: [P.ViewReports],
  },
  {
    method: 'post', path: '/materials/no-project/leftovers/move', tag: 'Projects', summary: 'Move Projects items with no project to Stores',
    description: 'All or none, as for a closed project\'s leftovers: each item becomes a Stores item in its chosen category, keeping its SKU, stock and history, with no Required Stock. Refused (400) for an item still on an open project order or request for quotation: it stays project material until that is finished. Retry-safe with an Idempotency-Key header (system audit B3).',
    permissions: [P.EditMaterial], body: moveLeftoversSchema, errors: [404, 409],
  },

  // Quality Control (ADR-049)
  {
    method: 'get', path: '/quality-plans', tag: 'Quality', summary: "Each project's current Quality Control Plan",
    description: "A project with a draft revision shows the draft. Superseded revisions only with ?status=SUPERSEDED. With view:quality; a client's person sees only the projects they were given (ADR-061). Each row carries its progress: clearances given and asked for; and how it is signed (`signing`, SYSTEM or HAND) with `signedByHand` once its hand-signed scan is uploaded (ADR-085).",
    query: listQualityPlansQuerySchema, errors: [400, 403],
  },
  {
    method: 'get', path: '/quality-plans/waiting', tag: 'Quality', summary: 'Drafts waiting on me',
    description: 'For the Workshop Manager and the Director, drafts ready to approve (every step says how Workshop or Quality takes part) and not sent back unchanged; for the Quality Engineer and the Workshop Manager, drafts someone else sent back and not changed since (ADR-055). Empty for anyone else.',
  },
  {
    method: 'get', path: '/quality-plans/template', tag: 'Quality', summary: 'The stages and steps a new plan starts from',
    description: 'Needs manage:quality or contribute:quality.',
    errors: [403],
  },
  {
    method: 'get', path: '/quality-plans/:id', tag: 'Quality', summary: 'A plan with its stages and steps',
    description: "With each step's clearances (who signed columns A, B and C, and when) and the plan's progress (ADR-061). With view:quality, for the project's own manager, or for a client's person given the project.",
    errors: [403, 404],
  },
  {
    method: 'get', path: '/projects/:projectNumber/quality-plans', tag: 'Quality', summary: "A project's approved plan, its draft and every revision",
    description: "With view:quality, for the project's own manager, or for a client's person given the project.",
    errors: [403, 404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/quality-plans', tag: 'Quality', summary: "Draft a project's first plan (Rev 0) from the template",
    description: 'Takes an Idempotency-Key. A project that has a plan starts a new revision instead (409); a completed or cancelled one is refused (409). Needs manage:quality or contribute:quality.',
    body: createQualityPlanSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'patch', path: '/quality-plans/:id', tag: 'Quality', summary: "Change a draft's header, stages and steps",
    description: 'Stages, when given, replace every stage and step in order; steps are numbered from it. An approved plan is refused (409). Needs manage:quality or contribute:quality.',
    body: updateQualityPlanSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plans/:id/approve', tag: 'Quality', summary: 'Approve a draft; a revision supersedes the plan before it',
    description: "The Workshop Manager's or the Director's role is required, so an Admin approves only by holding one (ADR-055); a draft they wrote may be approved. Every step must say how Workshop or Quality takes part.",
    errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plans/:id/send-back', tag: 'Quality', summary: 'Send a draft back, saying what to change',
    description: "The Workshop Manager's or the Director's role is required (ADR-055). It stays a draft; the note is shown on it, and the draft waits on those who draft until it is changed.",
    body: reviseQualityPlanSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plans/:id/revisions', tag: 'Quality', summary: 'Start a new revision of the approved plan, saying why',
    description: 'Takes an Idempotency-Key. The approved plan stays in force until the revision is approved; one revision is drafted at a time. Needs manage:quality or contribute:quality.',
    body: reviseQualityPlanSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'delete', path: '/quality-plans/:id', tag: 'Quality', summary: 'Discard a draft',
    description: 'Needs manage:quality or contribute:quality.',
    errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/quality-plans/:id/print', tag: 'Quality', summary: "The plan in force on Afrinov's paper form, as signed in the system, or blank to sign by hand",
    description: "The check activity of each step in columns A, B and C; the initials of whoever cleared each column; at the foot each party's name, \"Signed off in system\", the date of their last clearance and telephone (ADR-061), and a line that it was signed off in the system. With blank=true, the clearance columns and the foot are left blank, to sign by hand on the floor (ADR-085). A draft or superseded plan is refused (409). With view:quality, for the project's own manager, or for a client's person given the project.",
    query: planPrintQuerySchema, produces: ['application/pdf'], errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plan-steps/:id/sign-offs', tag: 'Quality', summary: "Clear a step's column on the plan in force",
    description: "Column A by the Workshop Manager, B by the Quality Engineer, C by a client's person given the project, by role, so an Admin signs only by holding one (ADR-061). Only a column with a check, once (409 when already cleared); only the plan in force of an open project; B and C only once any request for inspection of the step is inspected, its report closed (409 while it waits, ADR-063). A step that names its verification document is signed only once a record of it is on the step (a document with a file, a COC, an inspection report or a pressure test, not withdrawn or rejected); B and C only after A where the step asks A for anything; B not while an NCR on the step is open (409, ADR-075; the plan gives each step's reason in `waiting`). An optional remark of the signer's own, up to 500 characters, goes with the clearance and is printed in the plan's Remarks column (ADR-066). Answers with the plan. Audited.",
    body: signOffSchema, success: 201, errors: [400, 403, 404, 409],
  },
  {
    method: 'delete', path: '/quality-plan-steps/:id/sign-offs/:party', tag: 'Quality', summary: 'Take back a clearance given by mistake',
    description: 'Only by whoever gave it, while the plan is in force and the project open (ADR-061); its remark goes with it (ADR-066). Column A not while B or C stands on it (409, ADR-075). Answers with the plan. Audited.',
    errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plans/:id/sign-offs', tag: 'Quality', summary: 'Sign several steps of the plan in force in one column at once',
    description: "As POST /quality-plan-steps/:id/sign-offs for each step, in the plan's order, all of them or none (ADR-076): a refusal names the first step it stops at. Any kind of check may be signed so; one optional remark goes with each clearance. A client's person signs column C of a project they were given. Answers with the plan. Each clearance is audited.",
    body: signManySchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plan-steps/:id/send-back', tag: 'Quality', summary: 'Send a step back to the workshop, saying what to put right',
    description: "By the Quality Engineer or the Workshop Manager (ADR-075, ADR-085): column A's clearance is taken back and kept, with the note, in quality_step_send_backs; the step shows the note until A is signed again. Only while A is signed and B and C are not, on the plan in force of an open project (409). Answers with the plan. Audited as SEND_BACK_STEP.",
    body: reviseQualityPlanSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'put', path: '/quality-plans/:id/signing', tag: 'Quality', summary: 'Choose how a plan is signed: in the system, or by hand',
    description: "SYSTEM: column by column in the system (ADR-061). HAND: printed blank, signed on the floor and its scan uploaded, which clears the plan; the system's plan stays, still open to sign in the system (a client's column, their remarks), and both go in the data pack (ADR-085). By the Quality Engineer or the Workshop Manager, on a draft or the plan in force of an open project; a plan whose scan is uploaded stays signed by hand (409). A revision takes over the way. Answers with the plan. Audited as SET_SIGNING.",
    body: planSigningSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/quality-plans/:id/signed-copy', tag: 'Quality', summary: 'Upload the scan of the plan in force signed by hand',
    description: "For a plan signed by hand (ADR-085): the scan as application/octet-stream, its name URL-encoded in X-File-Name; PDF, JPEG or PNG up to 10 MB. By the Quality Engineer or the Workshop Manager. Clears the plan the moment it is uploaded: the project may be completed and the pack generated without the clearances in the system. Scans are only added; the latest goes in the pack after the system's plan. Answers with the plan. Audited as ADD_SIGNED_COPY.",
    consumes: 'application/octet-stream', success: 201, errors: [400, 403, 404, 409, 413, 415],
  },
  {
    method: 'get', path: '/quality-plan-signed-copies/:id', tag: 'Quality', summary: "Download a plan's hand-signed scan",
    description: "With view:quality, for the project's own manager, or for a client's person given the project (ADR-085).",
    produces: ['application/pdf', 'image/jpeg', 'image/png'], errors: [403, 404],
  },
  {
    method: 'get', path: '/quality-plans/:id/client-invites', tag: 'Quality', summary: "A plan's invites to the client's people",
    description: 'Newest first, each with its address, state (WAITING, EXPIRED, ACCEPTED or REVOKED), the steps it asks to be signed, who sent it, when it expires and who accepted or revoked it (ADR-086). Never a token. To whoever sees the plan; a client is fenced out.',
    errors: [403, 404],
  },
  {
    method: 'post', path: '/quality-plans/:id/client-invites', tag: 'Quality', summary: "Invite a client's person to sign chosen steps of the plan in force",
    description: "By the Quality Engineer or the Workshop Manager (ADR-086), on the plan in force of an open project: an address and the steps, each on the plan with a check in column C. Answers with the invite and its token, shown this once: the link is the app's /client-invite#<token>, copied into the sender's own email (the platform sends no mail). One waiting invite per address per plan (409, with its inviteId); an Afrinov account's address, or a switched-off client account's, is refused (409). Lasts 7 days. Audited as INVITE_CLIENT.",
    body: clientInviteSchema, success: 201, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/client-invites/:id/resend', tag: 'Quality', summary: 'Send an invite again, with a new link',
    description: 'A waiting or expired invite (ADR-086): a new token, the old link stops working, 7 days from now. By the Quality Engineer or the Workshop Manager, while the plan is in force. Answers as creating does. Audited as RESEND_CLIENT_INVITE.',
    errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/client-invites/:id/revoke', tag: 'Quality', summary: 'Revoke an invite',
    description: "A waiting link stops working; an accepted invite's steps are no longer signed by that person, though what they signed stays, as do their account and project (ADR-086). By the Quality Engineer or the Workshop Manager. Audited as REVOKE_CLIENT_INVITE.",
    errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/client-invites/preview', tag: 'Quality', summary: 'What an invite link invites to', public: true,
    description: "No sign-in: the token from the link (in the body, never the address). The project, the plan and its revision, the steps, who sent it, its state, whether the plan has been revised since (superseded) and whether the address has an account (account NEW or EXISTING), so the page asks for a name and new password or the password (ADR-086). An unknown token is 404.",
    body: clientInviteTokenSchema, errors: [400, 404],
  },
  {
    method: 'post', path: '/client-invites/accept', tag: 'Quality', summary: 'Accept an invite, and sign in', public: true,
    description: "No sign-in (ADR-086). With no account for the address: a name and a new password (at least 8 characters) make a client account, the client role alone. With a client account already: its password, checked as a sign-in is (logged, counted per account). Either way the account is given the project and the invite marked accepted; answers as POST /auth/login does. Refused once expired, accepted or revoked, the plan revised since, or the project closed (409). Rate limited as a sign-in (RATE_LIMIT_AUTH). Audited as ACCEPT_CLIENT_INVITE.",
    body: acceptClientInviteSchema, errors: [400, 401, 404, 409, 429],
  },
  {
    method: 'get', path: '/quality-document-sections', tag: 'Quality', summary: "The data pack's document sections",
    description: 'One list for every project (ADR-080), in order, retired sections too (active false: kept for the records and index items naming them, not offered). Names only: anyone signed in, as the manager of a project files records without a quality permission; a client is fenced out.',
    errors: [403],
  },
  {
    method: 'post', path: '/quality-document-sections', tag: 'Quality', summary: 'Add a data pack section',
    description: 'Takes an Idempotency-Key. By the Quality Engineer or the Workshop Manager, while filing; added at the end of the list, its code made from its name. A name another section has, however spelt, is refused (409, details.code names it; restore a retired one instead).',
    body: createDocumentSectionSchema, success: 201, errors: [403, 409],
  },
  {
    method: 'patch', path: '/quality-document-sections/:code', tag: 'Quality', summary: 'Rename, move, retire or restore a data pack section',
    description: 'By the Quality Engineer (ADR-080). A section is never deleted: retired, it is no longer offered and stays on what names it. Other is never retired (409), nor a section the default index names, since every new index takes it (409); a name another section has is refused (409).',
    permissions: [P.ManageQuality], body: updateDocumentSectionSchema, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/quality-records', tag: 'Quality', summary: "A project's quality records",
    description: "NCRs, concessions, technical queries, Certificates of Conformance, inspection reports, requests for inspection (with reportPrepared) and filed documents, oldest first; ?kind= for one kind. With view:quality, or for the project's own manager.",
    query: listQualityRecordsQuerySchema, errors: [403, 404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/quality-records', tag: 'Quality', summary: 'Raise a quality record',
    description: "Takes an Idempotency-Key. NCRs, queries and documents by the Quality Engineer or the Workshop Manager; a concession request by the Quality Engineer only (ADR-069); a COC by the Quality Engineer, only against the approved plan, with fields.issueDate (YYYY-MM-DD, today if not given), and optional fields.partNumber and fields.remarks (what it certifies, which names it; a job may have one per scope, ADR-068). A Request for Inspection (ADR-063) by the Workshop Manager or a Quality Engineer (ADR-070; fields.requestedAs records which, printed with the name), on a step (stepId) of the approved plan, with items, inspectionTypes and a proposedDate at least two days ahead (48 hours' notice); an inspection report by the Quality Engineer from an open request (inspectionRequestId), one at a time, its parts the request's items; a pressure test (ADR-065, ADR-067) likewise, only from a request ticking PRESSURE_TEST, one sheet per item, each with the test picked for it (fields.sheets[].testType: SINGLE_ACTING or DOUBLE_ACTING, with bore, rod, stroke, operating and test pressure and hydraulicFluid; or MECHANICAL_SEAL, with sealType, testPressure and testMedium); only the sections of the test picked are kept. A request asks for a pressure test by ticking PRESSURE_TEST and for the dimensional report by ticking anything else, and is closed once each is closed. Numbered NCR-<job>-001, CR-, TQ-, DOC-, RFI-, HCT-, and AFRI-COC-<job>. A document (ADR-080) is filed under an item of the project's data pack index (indexItemKey) and takes the item's section, or OTHER; before the project has an index, in an active section of the shared list (section). Needs manage:quality or contribute:quality.",
    body: createQualityRecordSchema, success: 201, errors: [403, 404, 409],
  },
  {
    method: 'get', path: '/quality-records/waiting', tag: 'Quality', summary: 'Records waiting on me',
    description: 'Concessions waiting for a row of the form this person may approve (Quality or Engineering for a Quality Engineer, the requester for whoever raised it, the release for the Workshop Manager, ADR-062); for the Quality Engineer, technical queries to answer or close, NCRs to close and requests for inspection whose report is not prepared yet. Needs manage:quality or contribute:quality.',
    errors: [403],
  },
  {
    method: 'get', path: '/quality-records/:id', tag: 'Quality', summary: 'A record with its files and history',
    errors: [403, 404],
  },
  {
    method: 'patch', path: '/quality-records/:id', tag: 'Quality', summary: "Change an open record's title and fields",
    description: "By whoever raised it or the Quality Engineer, while it is open (a concession until anyone approves it, ADR-062; a request for inspection until its report is prepared, a report's parts staying its request's items, ADR-063). Needs manage:quality or contribute:quality.",
    body: updateQualityRecordSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/quality-records/:id/actions', tag: 'Quality', summary: 'Move a record on: correct, close, approve, reject, answer, withdraw, or measure, submit, review and send back a report',
    description: "NCR: CORRECT (Quality or the workshop), CLOSE (the Quality Engineer; not effective sends it back). Inspection report (ADR-064), measured and signed on screen: MEASURE saves data.parts, each part's rows with their reading (measured) and, where the tolerance can't be read, judged PASS or FAIL; SUBMIT (with or without data.parts) by the Quality Engineer drops blank rows, needs every row read and judged, rejects a part with a row out of tolerance and raises its NCR, and signs Created by; an internal report is then PENDING until REVIEW by a Quality Engineer and APPROVE by the Workshop Manager, an external one is CLOSED at once; SEND_BACK with a reason returns a submitted report to be measured again (a Quality Engineer or the Workshop Manager before review, the Workshop Manager after). A report signed on paper before keeps CLOSE with data.parts from its scan (ADR-059). Pressure test (ADR-065, ADR-067), by the Quality Engineer: MEASURE saves data.sheets (a cylinder's stroke cycles and static test, a seal's waterTest: testPressure, holdTime in minutes, leakage, remarks; and each test's final checks), data.technician and data.testDate; a cylinder's leakage is true, false or 'NA', and its static pressureDrop may be 'N/A', as the handwritten sheet writes them (ADR-084); SUBMIT needs the handwritten sheet of the attempt uploaded first (409 otherwise; it is kept in the attempt's sheetFiles), every figure and the technician's name, fails a cylinder on a short stroke, a leak, any pressure drop, rough rod movement or a NO (an N/A fails nothing; there is no Retracted column), and a mechanical seal on a leak or a NO, raises its NCR, and signs Verified by Quality. Each SUBMIT is an attempt (ADR-072, fields.attempts): one with a failed item stays OPEN for that item's retest, the items that passed kept as they passed and a failure again added to the item's NCR; one where every item has passed waits for its certificate (PENDING). SEND_BACK with a reason before the certificate undoes the last attempt, its sheet freed for it. ISSUE (the Quality Engineer, or the Workshop Manager standing in) issues the Pressure Test Certificate, fields.certificate numbered AFRI-PTC-<job>-001 on per project, and CLOSES the test (ADR-084). Concession (ADR-062): APPROVE with data.as, the row of the form: QUALITY or ENGINEERING by two different Quality Engineers, REQUESTER by whoever raised it, RELEASE by the Workshop Manager once the other three are given, which approves it; REJECT with reasons and data.as QUALITY, ENGINEERING or RELEASE. Closing an inspection report closes the request it was prepared from (ADR-063). Query: ANSWER and CLOSE (the Quality Engineer). Any: WITHDRAW with a reason (a request only once its report is withdrawn).",
    body: qualityRecordActionSchema, errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/quality-records/:id/files', tag: 'Quality', summary: 'Add a file to a record',
    description: 'The file as application/octet-stream, its name URL-encoded in X-File-Name. PDF, JPEG or PNG, read from its first bytes, at most 10 MB. Needs manage:quality or contribute:quality.',
    consumes: 'application/octet-stream', success: 201, errors: [403, 404, 409, 413, 415],
  },
  {
    method: 'get', path: '/projects/:projectNumber/data-pack', tag: 'Quality', summary: "A project's data pack: its index items and their records, gaps and versions",
    description: "The index in use (its draft, else the signed one), the records under each item, records outside the pack, the kinds of form no applicable item takes (unplaced, ADR-082), what is missing, and every version generated. With view:quality, or for the project's own manager.",
    errors: [403, 404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/data-packs', tag: 'Quality', summary: 'Generate the next version of the data pack',
    description: 'Takes an Idempotency-Key. The Quality Engineer only, from the plan in force and the signed index, once nothing is missing (ADR-083): while anything is, it is refused with INVALID_STATE and the list in `details.gaps`, as it is when a filed file cannot be read. The version is a draft the Quality Engineer reviews, then approves. The plan\'s page is its signed copy once uploaded, else the plan as printed for signing.',
    permissions: [P.ManageQuality], success: 201, errors: [404, 409],
  },
  {
    method: 'get', path: '/projects/:projectNumber/data-pack-index', tag: 'Quality', summary: "A project's data pack index: the signed one, its draft and every revision",
    errors: [403, 404],
  },
  {
    method: 'post', path: '/projects/:projectNumber/data-pack-index', tag: 'Quality', summary: "Draft a project's index (Rev 0) from the built-in default",
    description: "Takes an Idempotency-Key. The Quality Engineer's role is also required. A project with an index starts a new revision instead (409).",
    permissions: [P.ManageQuality], success: 201, errors: [404, 409],
  },
  {
    method: 'patch', path: '/data-pack-indexes/:id', tag: 'Quality', summary: "Change a draft index's items",
    description: "Items replace the draft's, in order; an item keeping its key keeps the records filed under it. A signed index, or a draft Afrinov Quality has signed off (ADR-071), is refused (409).",
    permissions: [P.ManageQuality], body: indexItemsSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/data-pack-indexes/:id/revisions', tag: 'Quality', summary: 'Start a new revision of the signed index',
    description: 'Takes an Idempotency-Key. The signed index stays in force until the revision is signed.',
    permissions: [P.ManageQuality], success: 201, errors: [404, 409],
  },
  {
    method: 'get', path: '/data-pack-indexes/:id/print', tag: 'Quality', summary: 'The index on Afrinov\'s form: a draft to sign on paper, or as signed off in the system',
    description: 'A draft prints with the approval block empty. An index signed off in the system prints with the initial and surname, "Signed off in system" and the date in each row (ADR-071). One signed on paper is downloaded as its signed copy, and a superseded one is refused (409).',
    produces: ['application/pdf'], errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/data-pack-indexes/:id/sign-offs', tag: 'Quality', summary: 'Sign off a draft index as Afrinov Quality, which signs it',
    description: "ADR-077 (amending ADR-071): the Quality Engineer alone approves the index, once something is filed under every applicable item (ADR-083; else INVALID_STATE, the items in `details.items`). By role, so an Admin signs only by holding it. The sign-off keeps the signer's name and role, an optional remark up to 500 characters, and the SHA-256 of the items signed off; the index is signed and supersedes the one signed before, and changes only by a new revision. party, if given, is QUALITY. Answers with the index. Audited.",
    body: indexSignOffSchema, success: 201, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/data-pack-indexes/:id/signed-copy', tag: 'Quality', summary: 'Upload the signed, stamped index, which signs it',
    description: "For a client who asks for the index signed on paper; otherwise it is signed off in the system (ADR-071). Like a sign-off, refused while an applicable item has nothing filed (ADR-083). The scan as application/octet-stream, its name URL-encoded in X-File-Name; PDF, JPEG or PNG up to 10 MB. The Quality Engineer's role is also required. Supersedes the index signed before; a sign-off begun in the system gives way to it.",
    permissions: [P.ManageQuality], consumes: 'application/octet-stream', errors: [404, 409, 413, 415],
  },
  {
    method: 'get', path: '/data-pack-indexes/:id/signed-copy', tag: 'Quality', summary: 'Download the signed index',
    produces: ['application/pdf', 'image/jpeg', 'image/png'], errors: [403, 404],
  },
  {
    method: 'get', path: '/quality-records/:id/print', tag: 'Quality', summary: 'A Certificate of Conformance to print, sign and stamp; an inspection report, a concession request or a request for inspection as signed on screen; a pressure test\'s blank sheet for the floor while open, its certificate once issued (ADR-084)',
    description: "Afrinov's own layout, pre-filled; the measured sizes, disposition and signatures are left to fill in. A concession prints on FORM-AFRI-QAS-003 with its approvals given on screen: names, \"Signed off in system\" and dates, and \"Approved in Afrinov OMS\" where the stamp was (ADR-062). A request for inspection prints on FORM-AFRI-QAS-008, with \"Requested in Afrinov OMS\" where it was signed (ADR-063). An inspection report prints its readings (out of tolerance in red), each part's disposition and NCR, its signatures (\"Signed off in system\") and, done, \"Inspected in Afrinov OMS\" (ADR-064). With view:quality, or for the project's own manager.",
    produces: ['application/pdf'], errors: [400, 403, 404],
  },
  {
    method: 'post', path: '/quality-records/:id/signed-copy', tag: 'Quality', summary: 'Upload the signed, stamped copy of a COC, or a pressure test\'s handwritten sheet or signed certificate (ADR-084, ADR-087)',
    description: 'As application/octet-stream, its name URL-encoded in X-File-Name; PDF, JPEG or PNG up to 10 MB. Takes the printed page\'s place in the data pack. A pressure test takes it only while open: the scan of the handwritten sheet, tied to the next attempt on submission (kept in its sheetFiles and then not removable); once every item has passed it is closed by ISSUE, which writes its certificate, and, once its other report is closed too, its request (ADR-065, ADR-084). Closed with a certificate, it takes the certificate\'s scan, signed by hand by the Workshop Manager and the Quality Engineer; the latest goes in the data pack before the sheets, which waits for it (ADR-087). A concession (ADR-062) and an inspection report (ADR-064) take none: they are signed on screen. Needs manage:quality or contribute:quality.',
    consumes: 'application/octet-stream', success: 201, errors: [403, 404, 409, 413, 415],
  },
  {
    method: 'patch', path: '/quality-records/:id/index-item', tag: 'Quality', summary: 'File a record under another index item',
    description: 'Null files it back under the item its section or kind defaults to. Needs manage:quality or contribute:quality.',
    body: recordIndexItemSchema, errors: [403, 404],
  },
  {
    method: 'post', path: '/data-packs/:id/approve', tag: 'Quality', summary: 'Approve the latest version of the data pack',
    description: "The Quality Engineer's role is also required. Refused while it has gaps or anything changed since it was generated; a pack approved before is superseded.",
    permissions: [P.ManageQuality], errors: [404, 409],
  },
  {
    method: 'get', path: '/data-packs/:id/pdf', tag: 'Quality', summary: 'Download a version of the data pack',
    produces: ['application/pdf'], errors: [403, 404],
  },
  {
    method: 'get', path: '/quality-files/:id', tag: 'Quality', summary: "Download a record's file",
    produces: ['application/pdf', 'image/jpeg', 'image/png'], errors: [403, 404],
  },
  {
    method: 'delete', path: '/quality-files/:id', tag: 'Quality', summary: 'Remove a file added by mistake',
    description: 'By whoever added it or the Quality Engineer, while the record is open or filed. Needs manage:quality or contribute:quality.',
    errors: [403, 404, 409],
  },

  // Recipients ("Issued To")
  {
    method: 'get', path: '/recipients', tag: 'Recipients', summary: 'List the people and places stock is issued to',
    description: 'Workers, machines, client sites and contractors. Any signed-in user can read the list. q finds a name or notes. '
      + 'Each carries toolsOut: [{ unit, out, overdue }], one per unit, never added across units. pinSet and pinLocked go to whoever issues or lends (or keeps Recipients); '
      + 'pinFailedTries, pinSetAt, pinLockedAt and pinUnlocks30d only to manage:recipients.',
    query: listRecipientsQuerySchema, errors: [400],
  },
  { method: 'get', path: '/recipients/:id', tag: 'Recipients', summary: 'Get a recipient', errors: [404] },
  {
    method: 'post', path: '/recipients', tag: 'Recipients', summary: 'Add a recipient',
    description: 'Names are unique ignoring case. Refused with 409 when the name is taken. A worker or contractor may name their user account '
      + '(userId), one recipient per account (409), so a slip they issue to themselves shows (system audit F5).',
    permissions: [P.ManageRecipients], body: createRecipientSchema, success: 201, errors: [400, 404, 409],
  },
  {
    method: 'patch', path: '/recipients/:id', tag: 'Recipients', summary: 'Update or deactivate a recipient',
    description: 'Recipients are deactivated, never deleted, so issue history keeps its names. userId null unlinks the account; '
      + 'a machine or site loses its link. Refused with 409 CONFLICT, details { confirm: \'TOOLS_OUT\', tools }, to deactivate someone with tools out '
      + 'unless confirmToolsOut, and with details { confirm: \'DROP_PERSON\', drops } to make a person with a PIN, trade or account a machine or site '
      + 'unless confirmDropPerson. An account holding Admin or Client is refused (400).',
    permissions: [P.ManageRecipients], body: updateRecipientSchema, errors: [400, 404, 409],
  },
  {
    method: 'get', path: '/reports/self-issued', tag: 'Recipients', summary: 'Slips someone issued or lent to themselves',
    description: 'The last 30 days, newest first, at most 200: issues and tool loans whose recipient is linked to the account that posted them '
      + '(system audit F5). Returns { days, slips: [{ issueId, kind, postedAt, by, recipient, lines }] }.',
    permissions: [P.ViewAuditLog],
  },
  {
    method: 'put', path: '/recipients/:id/trade', tag: 'Recipients', summary: 'Set a worker or contractor’s trade',
    description: 'A role on the Labour rates list (ADR-060): what an hour of theirs is priced at, and which allowance it counts against. null clears it. For the store (manage:recipients) or the Workshop Manager (manage:labour_rates).',
    body: setTradeSchema, errors: [403, 404],
  },
  {
    method: 'put', path: '/recipients/:id/pin', tag: 'Recipients', summary: 'Set a worker or contractor’s counter PIN',
    description: 'Typed by the person themselves: 4 to 6 digits, kept only as a bcrypt hash, never returned (a recipient shows pinSet and pinLocked). '
      + 'Refused with 422 WEAK_PIN for a run (1234), one digit repeated or a pair repeated, 400 for a machine, a site or an inactive recipient, '
      + 'and 409 when a PIN is already set: reset it first.',
    permissions: [P.ManageRecipients], body: setPinSchema, errors: [404, 409, 422],
  },
  {
    method: 'post', path: '/recipients/:id/pin/reset', tag: 'Recipients', summary: 'Clear a counter PIN, with a reason',
    description: 'The reason is kept in the audit log. 409 when no PIN is set.',
    permissions: [P.ManageRecipients], body: resetPinSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/recipients/:id/pin/unlock', tag: 'Recipients', summary: 'Unlock a counter PIN after too many wrong tries',
    description: 'The same PIN works again. 409 when it is not locked.',
    permissions: [P.ManageRecipients], errors: [404, 409],
  },

  // Proof of receipt (ADR-034)
  {
    method: 'post', path: '/slips/:slipId/confirmation', tag: 'Stock movements', summary: 'Confirm who collected an issue or tool loan slip',
    description: 'The slip is an issueId (an issue’s, or a tool check-out’s slipId). The person collecting confirms with their PIN, a signature '
      + '(a PNG, up to 200 KB) or a photo of the signed paper slip (JPEG, PNG or WebP, up to 5 MB), sent as base64; or NONE records why not, '
      + 'with a note for DISPUTED and OTHER. Never moves stock. A worker or contractor confirms only their own slip (422 SIGNER_NOT_RECIPIENT); '
      + 'for a machine or site, signerId is the worker or contractor who collected. A wrong PIN is 422 PIN_MISMATCH with details.triesLeft, '
      + 'and is counted even though nothing is recorded; after inventory.receiptPinTries it is 423 PIN_LOCKED. 422 PIN_NOT_SET when the signer has '
      + 'no PIN. A slip is confirmed once: 409 ALREADY_CONFIRMED after. Needs issue:inventory for an issue slip and checkout:tool for a loan. '
      + 'Retry-safe with an Idempotency-Key header; the PIN is left out of the stored request hash.',
    permissions: [P.IssueInventory, P.CheckOutTool], body: confirmationSchema, success: 201, errors: [404, 409, 413, 422, 423],
  },
  {
    method: 'get', path: '/slips/unconfirmed/summary', tag: 'Reports', summary: 'Slips of the last 30 days nobody has confirmed, and disputed slips',
    description: 'Issue slips and tool check-outs posted in the last 30 days with something still to confirm and no confirmation (ADR-034), and when the oldest was posted. A slip with every line reversed, or a tool loan with every tool back, is not counted. disputed counts slips of any age the person collecting said were wrong and not confirmed since, with oldestDisputedAt.',
    permissions: [P.ViewReports],
  },
  {
    method: 'get', path: '/slips/images/past-keep', tag: 'Settings', summary: 'How many signatures a keep period would remove now',
    description: 'For Settings to say, before inventory.receiptImageKeepMonths is saved, how many signatures and slip photos the new period removes within the hour. months 0 (keep always) counts none.',
    permissions: [P.ManageSettings], query: z.object({ months: z.coerce.number().int().min(0).max(240).openapi({ param: { required: true } }) }), errors: [400],
  },
  {
    method: 'get', path: '/slips/:slipId/confirmation/image', tag: 'Reports', summary: 'The signature or signed-slip photo a slip was confirmed with',
    description: 'Personal information: only for those who can see issue slips. 404 when there is none, or once it was removed after inventory.receiptImageKeepMonths.',
    permissions: [P.ViewReports], produces: ['image/png', 'image/jpeg', 'image/webp'], errors: [404],
  },

  // Suppliers (always on)
  {
    method: 'get', path: '/suppliers', tag: 'Suppliers', summary: 'List suppliers',
    query: z.object({ q: z.string().optional() }),
  },
  {
    method: 'post', path: '/suppliers', tag: 'Suppliers', summary: 'Create a supplier', permissions: [P.CreateSupplier],
    description: 'Names are unique ignoring case, and so are vendor codes. Refused with 409 when either is taken. Retry-safe with an Idempotency-Key header (system audit D5).',
    body: createSupplierSchema, success: 201, errors: [409],
  },
  {
    method: 'get', path: '/suppliers/:id', tag: 'Suppliers', summary: 'Get a supplier',
    description: 'For whoever holds `edit:supplier`, also `openOrders`: how many orders of each kind (stores, projects) are still open with them, counts only, so a deactivation is decided knowing of both sides\' orders.',
    errors: [404],
  },
  {
    method: 'patch', path: '/suppliers/:id', tag: 'Suppliers', summary: 'Update, deactivate or reactivate a supplier',
    description: 'Suppliers are deactivated, never deleted, so receipts and purchase orders keep their names. Null or an empty string clears an optional field. Address and notes keep their line breaks. A request that changes nothing changes nothing, and logs no change.',
    permissions: [P.EditSupplier], body: updateSupplierSchema, errors: [404, 409],
  },

  // Purchase orders and goods receipts (PROCUREMENT_ENABLED)
  {
    method: 'get', path: '/purchase-orders', tag: 'Purchase orders', summary: 'List purchase orders', procurement: true,
    description: 'Each side lists only its own: Stores orders (no project) to those with `order:stores_stock`, project orders to those with `view:purchase_order`; one of the two is required (403 otherwise). Those who sign Stores orders (`approve:stores_order`) see them too. With awaitingMyApproval, the orders waiting on this user\'s signature now. With supplierId, one supplier\'s orders, waiting on this user or not.',
    query: listPOQuerySchema, errors: [400, 403],
  },
  {
    method: 'get', path: '/purchase-orders/receivable', tag: 'Purchase orders', summary: 'Orders waiting for delivery that you receive',
    description: 'APPROVED and PARTIALLY_RECEIVED orders, for Receive stock: Stores orders to those with `order:stores_stock`, project orders to those with `receive:purchase_order`. '
      + 'A receiving view: the supplier, the project, and each line\'s item with what is ordered and received so far; no prices, approvals or RFQ. Empty for anyone who receives neither kind.',
    procurement: true, permissions: [P.ReceiveInventory], errors: [403],
  },
  {
    method: 'get', path: '/purchase-orders/projects-by-material', tag: 'Purchase orders', summary: 'Which projects each item was ordered for',
    description: 'For "Ordered for" on Materials: each item on a project order that was raised and not cancelled (Pending approval to Closed), '
      + 'with its projects, each once. Project numbers and names only, no prices. For those with `view:purchase_order` or `receive:purchase_order`.',
    procurement: true, permissions: [P.ViewPurchaseOrder], errors: [403],
  },
  {
    method: 'get', path: '/purchase-orders/:id', tag: 'Purchase orders', summary: 'Get a purchase order with its lines',
    description: 'A Stores order (no project) needs `order:stores_stock`, a project order `view:purchase_order`; to anyone without it the order is not found (404), and so are its history and approval.',
    procurement: true, errors: [403, 404],
  },
  {
    method: 'post', path: '/purchase-orders', tag: 'Purchase orders', summary: 'Create a draft purchase order',
    description: 'With a project, a project order of Projects items, any of them: the order says which project they are for, whatever project an item was tagged with. Without one, a Stores order of Stores items only. Retry-safe with an Idempotency-Key header (system audit D5).',
    procurement: true, byOrderKind: P.CreatePurchaseOrder, body: createPOSchema, success: 201, errors: [404],
  },
  {
    method: 'patch', path: '/purchase-orders/:id', tag: 'Purchase orders', summary: 'Update order details, VAT rate, line prices, discounts or delivery dates',
    description: "A project order stays on a project and a Stores order off one (400). A line's discount (`lineDiscounts`, in percent) comes off its unit price; the order's `totals.discount` is what the discounts save, before VAT. Changing a price, a discount or the VAT rate clears the signatures on an order still being signed, and sends an approved order back for approval, with its signatures cleared, when its value excluding VAT rises at all, its VAT rate changes, or it now needs a signature it doesn't have.",
    procurement: true, byOrderKind: P.CreatePurchaseOrder, body: updatePOSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/purchase-orders/:id/history', tag: 'Purchase orders', summary: 'Status change history',
    description: 'Newest first, every entry unless a page is asked for (?limit, ?before the last entry\'s cursor): the first entries are kept in view (system audit D7). '
      + 'As the order: a Stores order needs `order:stores_stock`, a project order `view:purchase_order`, and to anyone else it is not found (404).',
    procurement: true, errors: [400, 403, 404],
  },
  {
    method: 'post', path: '/purchase-orders/:id/submit', tag: 'Purchase orders', summary: 'Submit a draft',
    description: 'Goes to PENDING_APPROVAL, or straight to APPROVED when approval is turned off in settings. An order in another currency locks the exchange rate from Settings here, and is refused (400) when there is none. Refused (400) while the supplier is inactive: a draft waits until they are reactivated.',
    procurement: true, byOrderKind: P.SubmitPurchaseOrder, errors: [400, 404, 409],
  },
  {
    method: 'post', path: '/purchase-orders/:id/approve', tag: 'Purchase orders', summary: 'Sign a submitted order',
    description: 'Signs the next step the order needs; the last signature approves it. By value in rand excluding VAT: a project order under the threshold needs the Procurement Manager, one at or above it the Procurement Manager and then the Director; a Stores order needs the Procurement Manager at any value. The CEO or Workshop Manager may stand in on a project order, the Workshop Manager on a Stores order. Every line needs a price and a foreign order an exchange rate (400); anyone else, or someone who has already signed, is refused (403, naming who can sign). Requires `approve:purchase_order` for a project order, `approve:stores_order` for a Stores order.',
    procurement: true, errors: [400, 403, 404, 409],
  },
  {
    method: 'post', path: '/purchase-orders/:id/send-back', tag: 'Purchase orders', summary: 'Send an order waiting for approval back to be changed',
    description: 'The order goes back to DRAFT with the reason, its signatures and locked exchange rate cleared (ADR-095). For whoever may sign it next, or, while a price or an exchange rate is missing, anyone who signs its kind; never whoever raised it (403). Requires `approve:purchase_order` for a project order, `approve:stores_order` for a Stores order.',
    procurement: true, body: sendBackPOSchema, errors: [400, 403, 404, 409],
  },
  {
    method: 'get', path: '/purchase-orders/:id/approval', tag: 'Purchase orders', summary: 'The signatures this order needs, and whether you can give the next',
    description: 'As the order: a Stores order needs `order:stores_stock` or `approve:stores_order`, a project order `view:purchase_order`, and to anyone else it is not found (404).',
    procurement: true, errors: [403, 404],
  },
  {
    method: 'post', path: '/purchase-orders/:id/receive', tag: 'Purchase orders',
    summary: 'Retired: deliveries are received on Receive stock',
    description: 'Booking every outstanding line in one call skipped the count of what arrived, the whole-unit check and the project check (system audit D3). '
      + 'This refuses every request (400), pointing to POST /goods-receipts; orders received this way before stay as they are.',
    procurement: true, permissions: [P.ReceivePurchaseOrder], errors: [400, 403, 404],
  },
  {
    method: 'post', path: '/purchase-orders/:id/confirm-delivery', tag: 'Purchase orders',
    summary: 'Retired: project orders are received on Receive stock',
    description: 'Project material comes through the store, so a project order\'s delivery is received into stock held for the project (POST /goods-receipts). '
      + 'This refuses every request (400), pointing there; confirmations made before stay on the order\'s Activity.',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: confirmDeliverySchema, errors: [400, 404],
  },
  {
    method: 'post', path: '/purchase-orders/:id/close', tag: 'Purchase orders', summary: 'Close an order that will receive nothing more',
    description: 'Allowed when PARTIALLY_RECEIVED or RECEIVED. Closing an order that is not fully received needs a reason.',
    procurement: true, byOrderKind: P.ClosePurchaseOrder, body: closeSchema, errors: [400, 404, 409],
  },
  {
    method: 'post', path: '/purchase-orders/:id/cancel', tag: 'Purchase orders', summary: 'Cancel an order with a reason',
    description: 'Refused with 403 when cancellation is turned off in settings.',
    procurement: true, byOrderKind: P.CancelPurchaseOrder, body: cancelSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/goods-receipts', tag: 'Goods receipts', summary: 'List goods receipts', procurement: true,
    permissions: [P.ViewGoodsReceipt],
  },
  {
    method: 'get', path: '/goods-receipts/:id', tag: 'Goods receipts', summary: 'Get a goods receipt with its lines',
    procurement: true, permissions: [P.ViewGoodsReceipt], errors: [404],
  },
  {
    method: 'post', path: '/goods-receipts', tag: 'Goods receipts', summary: 'Record a delivery (status SUBMITTED), or with post: true record and post it in one step',
    description: 'Against an approved order (purchaseOrderId is required: a receipt with no order is refused with 400): a Stores order needs `order:stores_stock`, '
      + 'a project order `receive:purchase_order`, and its stock is held for the order\'s project. Stock does not change until the receipt is posted. receivedAt is the delivery date (defaults to now; '
      + 'refused with 400 if still to come). Retry-safe with an Idempotency-Key header, as Receive stock sends: a '
      + 'repeat replays the first receipt, and the same key with other details is refused with 409. A line may go over what its order line still owes '
      + 'by up to purchaseOrders.overDeliveryPercent of the ordered quantity, with overDeliveryReason (system audit A8).',
    procurement: true, permissions: [P.ReceiveInventory], body: createGRSchema, success: 201, errors: [404, 409],
  },
  {
    method: 'post', path: '/goods-receipts/:id/post', tag: 'Goods receipts', summary: 'Post a receipt into stock',
    description:
      'All-or-nothing. 400 when a line would exceed its order line\'s ordered quantity by more than purchaseOrders.overDeliveryPercent allows, or without its reason; 409 when already posted.',
    procurement: true, permissions: [P.ReceiveInventory], errors: [404, 409],
  },
  {
    method: 'post', path: '/goods-receipts/:id/lines/:lineId/return', tag: 'Goods receipts', summary: 'Send goods back to the supplier',
    description: 'Against one line of a posted receipt, with a reason and the supplier\'s reference (system audit A6): a RETURN_TO_SUPPLIER movement takes the '
      + 'stock off, and against an order the line\'s received quantity goes down, so the order owes the goods again. No more than the line less what went back already; '
      + 'refused for a reversed line, and with 422 when the stock is no longer there. By whoever receives the order\'s kind. Retry-safe with an Idempotency-Key header.',
    procurement: true, permissions: [P.ReceiveInventory], body: supplierReturnSchema, success: 201, errors: [400, 404, 409, 422],
  },
  {
    method: 'get', path: '/sales-rfqs', tag: 'Sales requests for quotation', summary: 'List Sales requests for quotation',
    description: 'Each with its equipment lines and totals, as GET /sales-rfqs/:id. ?status=PENDING_APPROVAL lists those waiting for the Director.',
    procurement: true, permissions: [P.ViewSalesRfq], query: listSalesRfqQuerySchema, errors: [400],
  },
  {
    method: 'get', path: '/sales-rfqs/quote-options', tag: 'Sales requests for quotation', summary: "The project's Procurement quotes a Sales RFQ can take its material from",
    description: 'Procurement RFQs of ?projectNumber= that are sent or awarded, each with every supplier who quoted: their total excl. VAT in their currency and in rand at the Settings exchange rate (null without one), lines they did not price, which one Procurement recommends for costing, and any other Sales RFQ already counting the RFQ. Totals only, never line prices.',
    procurement: true, permissions: [P.ManageSalesRfq], query: salesQuoteOptionsQuerySchema, errors: [400],
  },
  {
    method: 'get', path: '/sales-rfqs/:id', tag: 'Sales requests for quotation', summary: 'Get a Sales request for quotation with its costing',
    description: 'Its equipment lines in order, each with its name, the details printed under it, its quantity, labour lines (role, hours, rate, total), the Procurement quotes counted on it, one per RFQ, each saying whether it is the one Procurement recommends (a draft values them today and flags any that can no longer be counted; once submitted each keeps the amount it had then), '
      + 'other costs (description, quantity, unit cost, total), material allowances (description, amount; estimates counted as material), and its totals for one unit (labour, material, other, unit cost, unit markup, unit price) with its total (unit price × quantity). '
      + 'The overall totals: labour, material, other, cost, markup, equipment (all lines), delivery, total excl. VAT, VAT and total incl. VAT. Each line has its own markupPercent (null: it takes the job\'s) and says in totals.markupPercent which it is priced at; markup-dependent totals are null until every line has one. equipment is the first line\'s name.',
    procurement: true, permissions: [P.ViewSalesRfq], errors: [404],
  },
  {
    method: 'post', path: '/sales-rfqs', tag: 'Sales requests for quotation', summary: 'Raise a draft Sales request for quotation',
    description: "One job for one project, priced in one or more equipment lines (one empty line when none are given). On each line, for one unit: labour at each role's rate on GET /labour-rates, one supplier's whole quote on each chosen Procurement RFQ of the project (GET /sales-rfqs/quote-options; each RFQ on one line only), and other costs as quantity × unit cost. "
      + "Each line takes the job's markupPercent unless it has its own (equipmentLines[].markupPercent), as the costing sheet marks each line up on its own. "
      + 'Material not yet quoted can be allowed for on a line (allowances: description and amount in rand), counted as material and shown as an estimate. '
      + 'A line of quantity 0 is priced for the client to see but not charged (printed "R -"); it adds nothing to the totals. '
      + "quoteNotes are printed on the quotation under the company's Notes, one per line. "
      + "The client defaults to the project's, the conditions to the quotation's usual ones, and the signer's email to the creator's.",
    procurement: true, permissions: [P.ManageSalesRfq], body: createSalesRfqSchema, success: 201,
  },
  {
    method: 'patch', path: '/sales-rfqs/:id', tag: 'Sales requests for quotation', summary: 'Change a draft',
    description: 'Only a draft (409 otherwise). equipmentLines replaces every line; saving them prices labour at today\'s rates and the quotes at today\'s values. Moving it to another project takes its quotes off.',
    procurement: true, permissions: [P.ManageSalesRfq], body: updateSalesRfqSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/sales-rfqs/:id/submit', tag: 'Sales requests for quotation', summary: 'Send a draft to the Director for approval',
    description: "Needs each equipment line's name and labour, a quote, an allowance or another cost on it, at least one line with a quantity of 1 or more, the client's name and a markup on every line, its own or the job's (400). Each quote's amount and the VAT rate are fixed as they are now.",
    procurement: true, permissions: [P.ManageSalesRfq], errors: [400, 404, 409],
  },
  {
    method: 'post', path: '/sales-rfqs/:id/approve', tag: 'Sales requests for quotation', summary: 'Approve the price',
    description: 'Gives it the project\'s next quotation reference (AFRI-02A-<project>-04-<n>) and issues it today. Refused (403) to whoever raised or submitted it.',
    procurement: true, permissions: [P.ApproveSalesRfq], errors: [403, 404, 409],
  },
  {
    method: 'post', path: '/sales-rfqs/:id/send-back', tag: 'Sales requests for quotation', summary: 'Send it back to Sales as a draft, saying why',
    procurement: true, permissions: [P.ApproveSalesRfq], body: sendBackSalesRfqSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/sales-rfqs/:id/cancel', tag: 'Sales requests for quotation', summary: 'Cancel a Sales request for quotation',
    procurement: true, permissions: [P.ManageSalesRfq], body: cancelRfqSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/sales-rfqs/:id/history', tag: 'Sales requests for quotation', summary: "A Sales request for quotation's Activity",
    procurement: true, permissions: [P.ViewSalesRfq], errors: [404],
  },
  {
    method: 'get', path: '/labour-rates', tag: 'Sales requests for quotation', summary: 'The hourly selling rates labour is priced at',
    description: 'By role; ?active=true for those in use. For Sales and whoever keeps the rates.',
    procurement: true, permissions: [P.ViewSalesRfq], query: listLabourRatesQuerySchema, errors: [400],
  },
  {
    method: 'post', path: '/labour-rates', tag: 'Sales requests for quotation', summary: 'Add a role and its hourly rate',
    description: 'Rand per hour excl. VAT, more than 0. A role already listed, whatever its case, is refused (409).',
    procurement: true, permissions: [P.ManageLabourRates], body: createLabourRateSchema, success: 201, errors: [409],
  },
  {
    method: 'patch', path: '/labour-rates/:id', tag: 'Sales requests for quotation', summary: "Change a role's name or rate, or make it inactive",
    description: 'Lines already saved keep the rate they were priced at.',
    procurement: true, permissions: [P.ManageLabourRates], body: updateLabourRateSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/rfqs', tag: 'Requests for quotation', summary: 'List requests for quotation',
    procurement: true, permissions: [P.ViewPurchaseOrder], query: listRfqQuerySchema, errors: [400],
  },
  {
    method: 'get', path: '/rfqs/:id', tag: 'Requests for quotation', summary: 'Get a request for quotation with its lines, suppliers and quotes',
    description: "Each supplier carries its VAT rate and, once its quote is recorded, the quote's totals.",
    procurement: true, permissions: [P.ViewPurchaseOrder], errors: [404],
  },
  {
    method: 'post', path: '/rfqs', tag: 'Requests for quotation', summary: 'Raise a draft request for quotation',
    description: "For one project and Projects items only, any of them (the RFQ says which project they are for): Stores stock is ordered without an RFQ. Numbered AFRI-02A-<project>-02-<nn> (other project numbers RFQ-<project>-<nn>). The description defaults to the project's name. Retry-safe with an Idempotency-Key header (system audit D5).",
    procurement: true, permissions: [P.CreatePurchaseOrder], body: createRfqSchema, success: 201,
  },
  {
    method: 'patch', path: '/rfqs/:id', tag: 'Requests for quotation', summary: 'Change a draft request for quotation',
    description: "On a draft, lines and suppliers, when sent, replace the draft's, and a new project gives it that project's next number. Once sent, only the closing date changes and suppliers are added, none taken off (409 otherwise).",
    procurement: true, permissions: [P.CreatePurchaseOrder], body: updateRfqSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/rfqs/:id/send', tag: 'Requests for quotation', summary: 'Send a draft to its suppliers',
    description: 'Issued today (South African time); closes on the date given, or four days later. Needs a supplier to ask; its lines and suppliers are checked again.',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: sendRfqSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/rfqs/:id/cancel', tag: 'Requests for quotation', summary: 'Cancel a draft or sent request for quotation',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: cancelRfqSchema, errors: [404, 409],
  },
  {
    method: 'put', path: '/rfqs/:id/recommended-quote', tag: 'Requests for quotation', summary: 'Recommend a quote for Sales to cost from, or take the recommendation off',
    description: 'Only while the RFQ is sent (409), and only a supplier who has quoted (400). Not an award: no order is raised. Declining the recommended supplier takes it off.',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: recommendQuoteSchema, errors: [400, 404, 409],
  },
  {
    method: 'put', path: '/rfqs/:id/suppliers/:supplierId/quote', tag: 'Requests for quotation', summary: "Record or correct a supplier's quote",
    description: 'A unit price per line the supplier priced (excluding VAT, in their currency), with any discount in percent off it (`discountPercent`, 0 when left out); lines they don\'t offer are left out. The whole quote is replaced. An award carries each discount to the order. Only while the RFQ is sent, or once its order was cancelled (409 otherwise). A supplier who had declined has now quoted.',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: recordQuoteSchema, errors: [404, 409],
  },
  {
    method: 'post', path: '/rfqs/:id/suppliers/:supplierId/decline', tag: 'Requests for quotation', summary: "Record that a supplier won't quote",
    description: 'Sets aside a quote recorded for them before. Only while the RFQ is sent.',
    procurement: true, permissions: [P.CreatePurchaseOrder], body: declineQuoteSchema, errors: [404, 409],
  },
  {
    method: 'put', path: '/rfqs/:id/suppliers/:supplierId/quote-file', tag: 'Requests for quotation', summary: "Attach the supplier's quotation PDF",
    description: 'The PDF itself as the body, up to 10 MB, with its name URI-encoded in the X-File-Name header. Replaces one attached before. Only while the RFQ is sent.',
    procurement: true, permissions: [P.CreatePurchaseOrder], consumes: 'application/pdf', errors: [404, 409, 413, 415],
  },
  {
    method: 'get', path: '/rfqs/:id/suppliers/:supplierId/quote-file', tag: 'Requests for quotation', summary: "Download the supplier's quotation PDF",
    procurement: true, permissions: [P.ViewPurchaseOrder], produces: ['application/pdf'], errors: [404],
  },
  {
    method: 'delete', path: '/rfqs/:id/suppliers/:supplierId/quote-file', tag: 'Requests for quotation', summary: "Take off the supplier's quotation PDF",
    procurement: true, permissions: [P.CreatePurchaseOrder], errors: [404, 409],
  },
  {
    method: 'post', path: '/rfqs/:id/award', tag: 'Requests for quotation', summary: 'Award to one supplier, raising a draft purchase order',
    description: "A draft order for the supplier, with the RFQ's project, penalties and lines at their quoted prices, saved with the award or not at all. A reason is required (400, listing why) when they didn't price every line, their quote has run out, or a complete quote in the same currency is cheaper. Only while sent (409 otherwise).",
    procurement: true, permissions: [P.CreatePurchaseOrder], body: awardRfqSchema, errors: [404, 409],
  },
  {
    method: 'get', path: '/rfqs/:id/history', tag: 'Requests for quotation', summary: 'Activity on a request for quotation',
    procurement: true, permissions: [P.ViewPurchaseOrder], errors: [404],
  },

  // Reports
  {
    method: 'get', path: '/reports/current-stock', tag: 'Reports', summary: 'Stock on hand per material, location and project it is held for',
    permissions: [P.ViewReports],
    query: z.object({ category: materialCategorySchema.optional(), locationId: z.string().optional(), materialId: z.string().optional() }),
  },
  {
    method: 'get', path: '/reports/movement-history', tag: 'Reports', summary: 'Movement history for reporting',
    permissions: [P.ViewReports], query: movementQuery,
  },
  {
    method: 'get', path: '/reports/stock-status', tag: 'Reports', summary: 'Stock status of every active item',
    description: 'On hand across all locations as a percentage of Required Stock: URGENT below '
      + 'inventory.urgentBelowPercent (default 20), WARNING below inventory.warningBelowPercent (default 40), '
      + 'otherwise OK; NOT_SET when the item has no Required Stock. With what is on order (still to come on approved '
      + 'or partly received Stores orders, per order with its due date), the re-order quantity (Required Stock '
      + 'less on hand and on order), stock per location, what is held for projects and the stock state (IN_STOCK, '
      + 'HELD_FOR_PROJECT, OUT_OF_STOCK or NEVER_RECEIVED). Optional ?status=URGENT,WARNING and ?category= filters. '
      + 'Stores items only unless ?section=PROJECTS or ALL; ?includeInactive=true adds inactive items. Most urgent first.',
    query: z.object({
      status: z.string().optional(), category: materialCategorySchema.optional(),
      section: z.enum(['STORES', 'PROJECTS', 'ALL']).optional(), includeInactive: yesNo.optional(),
    }),
    permissions: [P.ViewReports], errors: [400],
  },
  {
    method: 'get', path: '/reports/month-end', tag: 'Reports', summary: 'Stock report for a month or a range of days',
    description: 'Stock as at the end of ?from..?to (YYYY-MM-DD, both included) or of ?month=YYYY-MM (default this month), '
      + "rebuilt from the ledger, per category in the stock workbook's Summary columns (required, current, value, "
      + '% of required, re-order quantity, URGENCY), with the stock used in the period (Stock Report sheets). '
      + 'The response month is set only when the period is exactly one calendar month. Days and months are South African (system audit G2). '
      + 'A closed month returns the report kept when it was closed (valuedAt CLOSED, closed); any other period is valued at today\'s unit costs (valuedAt TODAY; G1), and keptMonths names the closed months in it whose stock used is at their kept costs. '
      + 'Each item gives its unit and tools on loan (onLoan: counted towards Required Stock, not in stock or value); each category and the total give onLoan as the sum of their items\' quantities on loan, in each item\'s own unit, so it has no single unit when those differ (read the items for each), '
      + 'items in stock without a unit price (unpriced) and items used without one (usedUnpriced). '
      + 'A project\'s status is the one at the end of the period, with statusNow when it differs. '
      + 'A month closed before these fields were added keeps its report as it was: unit, onLoan, unpriced, usedUnpriced and statusNow may be absent, '
      + 'and its project status is the one on the day it was closed, until the month is reopened and closed again. '
      + 'Refused with 400 for a period that has not started, a reversed range, or only one of from/to.',
    permissions: [P.ViewReports], errors: [400],
  },
  {
    method: 'get', path: '/month-closes', tag: 'Reports', summary: 'Closed months',
    description: 'Newest first: each month whose figures are kept, when and by whom it was closed (system audit G1).',
    permissions: [P.ViewReports],
  },
  {
    method: 'post', path: '/month-closes', tag: 'Reports', summary: 'Close a month, keeping its figures',
    description: 'A month that is over: keeps its stock report as it stands and every item\'s unit cost, which then value its stock used. 409 when closed already (system audit G1).',
    permissions: [P.ManageSettings], body: monthCloseSchema, success: 201, errors: [400, 409],
  },
  {
    method: 'post', path: '/month-closes/:month/reopen', tag: 'Reports', summary: 'Open a closed month again',
    description: 'With a reason, kept in Activity: its reports go back to today\'s prices (system audit G1).',
    permissions: [P.ManageSettings], body: monthReopenSchema, errors: [400, 404],
  },
  {
    method: 'get', path: '/reports/month-end/export', tag: 'Reports', summary: 'Download the stock report',
    description: 'The stock report (same ?from/?to/?month) as Excel in the workbook layout: Overview, then a Summary and a Used sheet per category, each with a Unit column; the close date is the South African day.',
    permissions: [P.ViewReports], errors: [400],
    produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  },
  {
    method: 'get', path: '/reports/stock-value', tag: 'Reports', summary: 'Value of the stock on hand, per category',
    description: 'For every active item: on hand across all locations × unit price, added up per category as the stock '
      + "workbook's Summary sheets do, with item counts, items in stock but without a price, each category's share, and "
      + 'the number of items URGENT, WARNING, OK, NOT_SET and out of stock. Projects material is also totalled per project, '
      + 'stock held for a project under that project, with `leftovers`: the items Move to Stores takes once it is closed (its leftovers, and items held for it).',
    permissions: [P.ViewReports],
  },
  {
    method: 'get', path: '/reports/procurement-savings', tag: 'Reports', summary: 'Procurement quotes and order prices compared',
    description: 'Each line of a Procurement RFQ sent between ?from and ?to (YYYY-MM-DD, both included; default this month), optionally for one ?projectNumber=. '
      + 'Line totals excl. VAT: every quote by supplier, compared at its lowest, quotes and orders before line discounts. Only rand is compared, and an order not approved yet (draft or waiting for approval) is not; a figure that cannot be compared is null, with a note. '
      + 'Every total is over the compared lines only (total.compared of total.lines), so procurement less order is procurementVsOrder. '
      + 'A selection of more than 2000 lines, or a period starting after today, is refused (400); an unknown ?projectNumber is 404.',
    procurement: true, permissions: [P.ViewPurchaseOrder], errors: [400, 404],
  },
  {
    method: 'get', path: '/reports/procurement-savings/export', tag: 'Reports', summary: 'Download Procurement savings as Excel or PDF',
    description: 'The Procurement savings report, same query, one row per RFQ line with a total row. ?format=xlsx (default) or pdf (A4 landscape, with the totals above the table); any other format is refused (400). Dates are written out and the PDF\'s time is South African.',
    procurement: true, permissions: [P.ViewPurchaseOrder], errors: [400, 404],
  },
  {
    method: 'get', path: '/reports/consumption', tag: 'Reports', summary: 'Stock used in a date range',
    description: 'Issued less returned per item between ?from and ?to (YYYY-MM-DD, both included; default this month), '
      + 'valued at the unit price, with totals by project and by category. Reversed issues and returns are left out with '
      + 'their reversals. Totals by project, by recipient and by category. Optional ?projectNumber= (__none__ for issues '
      + 'with no project), ?category= and ?recipientId= (__none__ for issues with no recipient recorded); with a recipient, '
      + 'their issues and returns are listed one by one, newest first (up to 1000). For items that track use, each recipient and each '
      + 'issue line also carries usedUp, broken and stillOut, as of now.',
    permissions: [P.ViewReports], errors: [400],
  },
  {
    method: 'get', path: '/reports/consumption/export', tag: 'Reports', summary: 'Download stock used as Excel',
    description: 'The consumption report, same query, as By item (grouped by category), By project and By recipient '
      + 'sheets, plus an Issues sheet when one recipient is asked for.',
    permissions: [P.ViewReports], errors: [400],
    produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  },
  {
    method: 'get', path: '/reports/reorder-list/export', tag: 'Reports', summary: 'Download the re-order list',
    description: 'Every URGENT and WARNING item as an Excel file, grouped by category: re-order quantity (Required Stock '
      + 'less on hand), unit price, re-order value with subtotals and a total, and the supplier of the latest goods receipt. '
      + 'Optional ?category= for one category only, named in the title and the file name.',
    permissions: [P.ViewReports],
    produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  },
  {
    method: 'get', path: '/reports/low-stock', tag: 'Reports', summary: 'Items that need re-ordering (URGENT or WARNING)',
    description: 'The stock status report limited to URGENT and WARNING; empty when inventory.enableStockAlerts is off.',
    permissions: [P.ViewReports],
  },
  {
    method: 'get', path: '/reports/project-consumption/:projectNumber', tag: 'Reports',
    summary: 'Stock issued to a project', permissions: [P.ViewReports],
  },
  {
    method: 'get', path: '/reports/inventory', tag: 'Reports', summary: 'Inventory report: KPIs, breakdowns and lines',
    permissions: [P.ViewReports], query: reportQuery,
  },
  {
    method: 'get', path: '/reports/inventory/export', tag: 'Reports', summary: 'Download the inventory report',
    description: 'Same filters as /reports/inventory.', permissions: [P.ViewReports],
    query: reportQuery.extend({ format: z.enum(['xlsx', 'pdf']).optional().openapi({ description: 'Default xlsx.' }) }),
    produces: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/pdf'],
  },

  // Settings
  {
    method: 'get', path: '/settings', tag: 'Settings', summary: 'List settings with their metadata',
    query: z.object({ category: z.enum(SETTING_SECTIONS).optional() }),
    errors: [400],
  },
  {
    method: 'get', path: '/settings/values', tag: 'Settings', summary: 'Current values of selected settings',
    query: z.object({ keys: z.string().optional().openapi({ description: 'Comma-separated setting keys.' }) }),
  },
  { method: 'get', path: '/settings/:key', tag: 'Settings', summary: 'Get one setting', errors: [404] },
  {
    method: 'put', path: '/settings/:key', tag: 'Settings', summary: 'Set one setting', adminOnly: true,
    description: 'Switching off inventory.requireWriteOffApproval or purchaseOrders.requireApprovalBeforeProcessing needs a reason (400 without), kept in Activity (system audit C9).',
    permissions: [P.ManageSettings], body: setOneSchema, errors: [400, 404],
  },
  {
    method: 'patch', path: '/settings', tag: 'Settings', summary: 'Set several settings at once', adminOnly: true,
    description: 'All or nothing. As PUT: switching off either two-person check needs a reason (system audit C9).',
    permissions: [P.ManageSettings], body: setManySchema, errors: [400, 404],
  },
  {
    method: 'get', path: '/settings/reset-preview', tag: 'Settings', summary: 'What resetting one section would change',
    description: 'Each editable setting in the section not at its default: [{ key, description, from, to }] (system audit C10).',
    adminOnly: true, permissions: [P.ManageSettings], query: resetSectionQuerySchema, errors: [400, 404],
  },
  {
    method: 'post', path: '/settings/reset', tag: 'Settings', summary: 'Reset one section to its defaults',
    description: 'One section at a time, never every setting (system audit C10). Writes only the settings not at their default, each logged, '
      + 'and returns them. A reason is needed when a reset would switch a two-person check off.',
    adminOnly: true, permissions: [P.ManageSettings], body: resetSectionSchema, errors: [400, 404],
  },

  // Backups
  {
    method: 'get', path: '/backups/status', tag: 'Settings', summary: 'Whether backups ran, left the server and were restored lately',
    description: 'From the runs the backup service records (ADR-037): the last backup and restore test, each with a state '
      + '(backup: NONE, OK, LATE after 26 hours, FAILED, LOCAL_ONLY when it never left the server; restore test: NONE, OK, DUE after 92 days, FAILED), '
      + 'and the latest runs.',
    permissions: [P.ManageSettings],
  },
  {
    method: 'get', path: '/stock-reconciliation/status', tag: 'Settings', summary: 'Whether the daily stock check found the figures adding up',
    description: 'From the check the backend runs once a day (ADR-047): every stored balance equals its ledger, none is below zero, every issue adds up '
      + 'and the stock floor constraint is in place. State NONE (never run), OK, DRIFT (something does not add up; the run lists up to 50 problems '
      + 'and the true count), FAILED (the check could not run) or LATE (the newest run is a clean one that finished more than 26 hours ago: the job may have stopped; DRIFT and FAILED keep their state however old). A FAILED check is tried again at the next hourly tick. Returns the newest run.',
    permissions: [P.ManageSettings],
  },

  // Data to check (ADR-048)
  {
    method: 'get', path: '/data-exceptions', tag: 'Data to check', summary: 'Defaults the workbook import applied, to confirm or put right',
    description: 'One status (OPEN unless asked: OPEN, CONFIRMED or FIXED) and optionally one kind (a dry-run problem code such as NEGATIVE_STOCK), '
      + 'grouped by kind in workbook order, at most limit (default 500, up to 1000). Each has the dry run\x27s title and advice for its kind, where it was in the workbook, '
      + 'and the item or location it is about where known. An unknown status or kind is a 400.',
    permissions: [P.ManageDataExceptions], query: listDataExceptionsQuerySchema,
  },
  {
    method: 'get', path: '/data-exceptions/summary', tag: 'Data to check', summary: 'How many there are in each status, and the open ones by kind',
    permissions: [P.ManageDataExceptions],
  },
  {
    method: 'patch', path: '/data-exceptions/:id', tag: 'Data to check', summary: 'Confirm a default, or mark it put right',
    description: 'Closes an OPEN one, once: CONFIRMED (the default was right) or FIXED (it has been put right), with an optional note; who and when are kept. '
      + 'One already closed is refused (409 INVALID_STATE, naming who closed it), so a second click or a race leaves the first answer standing. Audited.',
    permissions: [P.ManageDataExceptions], body: resolveDataExceptionSchema, errors: [404, 409],
  },

  // Audit
  {
    method: 'get', path: '/audit', tag: 'Audit', summary: 'Audit log entries, newest first',
    permissions: [P.ViewAuditLog], query: auditQuerySchema,
  },
  {
    method: 'get', path: '/activity', tag: 'Audit', summary: 'Other activity for the Movements page, described, newest first',
    description: 'Catalogue and master-data changes, users and imports. Leaves out stock counts (GET /stock-counts), settings changes, purchase orders and the entries '
      + 'the movement history already shows (stock receipts, returns, reversals).',
    permissions: [P.ViewAuditLog],
    query: z.object({
      from: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, from its start, UTC) or an ISO time.' }),
      to: z.string().optional().openapi({ description: 'A day (YYYY-MM-DD, included in full, UTC) or an ISO time.' }),
      entityType: z.enum(ACTIVITY_TYPES).optional(),
      actorId: z.string().optional(),
      before: z.string().optional().openapi({ description: 'Paging: the `cursor` of the last row already shown.' }),
      limit: z.coerce.number().int().positive().max(500).optional().openapi({ description: 'Default 100, at most 500.' }),
    }),
  },
  {
    method: 'get', path: '/activity/actors', tag: 'Audit', summary: 'Everyone with an entry in the activity list (id and name)',
    permissions: [P.ViewAuditLog],
  },
];

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: 'Invalid input (VALIDATION_ERROR)',
  401: 'Missing, invalid or expired token, or the account is inactive',
  403: 'Not allowed',
  404: 'Not found',
  409: 'Conflict with the current state (CONFLICT or INVALID_STATE)',
  422: 'Not enough stock (INSUFFICIENT_BALANCE)',
  423: 'Locked (PIN_LOCKED)',
  429: 'Rate limited; see the Retry-After header',
  503: 'Database unreachable',
};

/** `/materials/:id` → `/materials/{id}` */
function toOpenApiPath(path: string): string {
  return path.replace(/:(\w+)/g, '{$1}');
}

function describe(op: Operation): string | undefined {
  const parts: string[] = [];
  if (op.description) parts.push(op.description);
  if (op.permissions?.length) {
    const codes = op.permissions.map((p) => `\`${p}\``).join(' and ');
    parts.push(`Requires ${op.adminOnly ? 'the ADMIN role and ' : ''}permission ${codes}.`);
  }
  if (op.byOrderKind) {
    parts.push(`Requires permission \`${op.byOrderKind}\` for a project order, or \`${PermissionCode.OrderStoresStock}\` for a Stores order (one without a project).`);
  }
  return parts.length ? parts.join('\n\n') : undefined;
}

export function operationsFor(opts: { procurementEnabled: boolean }): Operation[] {
  return OPERATIONS.filter((op) => opts.procurementEnabled || !op.procurement);
}

export function buildOpenApiDocument(opts: { procurementEnabled: boolean }) {
  const registry = new OpenAPIRegistry();
  const errorSchema = registry.register(
    'Error',
    z.object({
      error: z.object({
        code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
        message: z.string(),
        details: z.unknown().optional(),
        requestId: z.string().optional().openapi({
          description: 'Correlation id for this request; quote it to support. Matches the x-request-id response header and the server log line.',
        }),
      }),
    }),
  );
  const bearer = registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  for (const op of operationsFor(opts)) {
    const errors = new Set(op.errors ?? []);
    if (!op.public) errors.add(401);
    if (op.permissions?.length || op.byOrderKind) errors.add(403);
    if (op.body || op.query || op.consumes) errors.add(400);

    const params = [...op.path.matchAll(/:(\w+)/g)].map((m) => m[1]!);
    const success = op.success ?? 200;
    const successContent = op.produces
      ? Object.fromEntries(op.produces.map((type) => [type, { schema: z.string().openapi({ format: 'binary' }) }]))
      : undefined;

    registry.registerPath({
      method: op.method,
      path: toOpenApiPath(op.path),
      tags: [op.tag],
      summary: op.summary,
      description: describe(op),
      security: op.public ? [] : [{ [bearer.name]: [] }],
      request: {
        params: params.length ? z.object(Object.fromEntries(params.map((p) => [p, z.string()]))) : undefined,
        query: op.query,
        body: op.consumes
          ? { content: { [op.consumes]: { schema: z.string().openapi({ format: 'binary' }) } }, required: true }
          : op.body ? { content: { 'application/json': { schema: op.body } }, required: true } : undefined,
      },
      responses: {
        [success]: { description: op.successDescription ?? 'Success', content: successContent },
        ...Object.fromEntries(
          [...errors].sort().map((code) => [
            code,
            { description: ERROR_DESCRIPTIONS[code] ?? 'Error', content: { 'application/json': { schema: errorSchema } } },
          ]),
        ),
      },
    });
  }

  return new OpenApiGeneratorV3(registry.definitions).generateDocument({
    openapi: '3.0.3',
    info: {
      title: 'Afrinov Inventory & Operations API',
      version: serviceVersion,
      description:
        'Log in with `POST /auth/login`, then send the token as `Authorization: Bearer <token>`. ' +
        'Errors always have the shape `{ "error": { "code", "message", "details"?, "requestId"? } }`; ' +
        'the `x-request-id` response header carries the same correlation id.' +
        (opts.procurementEnabled ? '' : '\n\nPurchase orders and goods receipts are switched off on this server.'),
    },
    servers: [{ url: API_PREFIX }],
  });
}
