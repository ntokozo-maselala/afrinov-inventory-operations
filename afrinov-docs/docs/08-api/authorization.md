<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-08-006</b></td>
<td align="center"><b><i>Authorization</i></b><br><i>API Reference</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-08-006 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=67983880fe1b -->

# Authorization

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; `manage:data_exceptions` against PR #230, 2026-12-01; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; job cards (ADR-073) against PR #239, 2026-12-08; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; the `view:reports` grant (every role but HR, Supervisor and Client) against PR #259, 2026-12-22

Role-based, checked server-side. Each mutating route (and some sensitive
reads) calls `requirePermission(req, <code>)`; the user's permissions are
loaded from the `role_permissions` table once per request. The seed writes
those rows from `RolePermissions` in `shared/permissions.ts`, replacing a
role's grants each time it runs.

## Roles as implemented
| Role | Permissions |
|---|---|
| ADMIN | Every permission code; signs purchase orders, and approves project issues, only by also holding the role that does (ADR-030, ADR-043) |
| STORE_CONTROLLER | create/edit material; create/edit/delete location, manage location status; receive, issue, transfer, adjust inventory; reverse inventory transaction; manage racks, projects, recipients; order Stores stock: see, raise, edit, submit, approve (within his approval limit), cancel, close and receive orders without a project (ADR-020, ADR-021), but not project orders or RFQs; receive project orders through a receiving view with no prices, into stock held for the project (ADR-027); view goods receipts; view reports; view users (lookup); check out/in tool; change a tool loan's due date; see and close the defaults the workbook import took, on Data to check (`manage:data_exceptions`, ADR-048); see other activity on Movements (`view:audit_log`) |
| PROCUREMENT | create/edit supplier; view, create, submit, cancel, close project orders (those with a project, ADR-020), whose delivery the store receives (ADR-027), and requests for quotation, recommending one supplier's quote on each for Sales to cost from (not an award); no Stores orders; receive inventory; view goods receipts; manage projects; the Procurement savings report, which needs `view:purchase_order` and so is open to every role that sees project orders, not Sales (F16-2); view reports |
| APPROVER | view project orders; view reports. Signs nothing since ADR-030 |
| PROCUREMENT_MANAGER | sign project and Stores orders (ADR-030), and see them, never one they raised; all of the buyer's work besides (ADR-091, migration 122): create/edit supplier, add an item from an order line, set unit costs, raise, submit, cancel and close project orders and requests for quotation, manage projects; raise, edit, submit, cancel and close Stores orders (`order:stores_stock`); view goods receipts, but not receive inventory, which stays with the store and the buyer; view Sales RFQs and labour rates; view reports |
| DIRECTOR | stands in for every role (ADR-092, migration 123): every permission but managing users and settings, which are Admin's own (`manage:users`, `manage:settings`), and the audit log (`view:audit_log`, held by Admin and the store controller), which the owner keeps from the Director; Quality's work (`manage:quality`, `contribute:quality`) since migration 126 (ADR-094). Signs project orders at or above the threshold (ADR-030), and stands in for the Procurement Manager's signature on project and Stores orders, never giving both signatures of one order; stands in for the Workshop Manager approving project issues (ADR-043), time (ADR-060) and quality plans (by role, ADR-055); approves a Sales RFQ's price or sends it back, never one they raised or submitted; sees quality plans (`view:quality`); in Quality acts as the Quality Engineer and the Workshop Manager, never the client (ADR-094): signs column A or B of a step, never both, and releases or approves what the Workshop Manager raised or prepared, marked as standing in. Bound as the role they stand in for: never approves their own work |
| CEO | stand in on project orders (ADR-030), and see them; view Sales RFQs and labour rates; see quality plans (`view:quality`); see project budgets, spend and margin, timesheets, job cards and who is busy (`view:project_budget`, `view:time`, ADR-060; `view:workload`, ADR-074); view reports |
| WORKSHOP_MANAGER | stand in on project and Stores orders (ADR-030), and see them; approve or reject the storeman's issues of project material, possibly for less (`approve:project_issue`, ADR-043); keep the labour rates Sales prices labour at (`manage:labour_rates`); see quality plans (`view:quality`, ADR-049), draft and edit them and raise and file quality records (`contribute:quality`), and approve them or send a draft back, approving being kept to this role and the Director (ADR-055); sign column A of the plan in force, by role (ADR-061); release a concession once Quality, Engineering and the requester have approved, or reject it (ADR-062); request an inspection (FORM-AFRI-QAS-008, ADR-063); approve an internal inspection report once reviewed, or send it back (ADR-064), never one they prepared or reviewed; raise a COC, concession, inspection report or pressure test, and enter and submit a report or test, "for Quality", standing in for the Quality Engineer (ADR-094), a concession they raised being released by the Director; until job cards start, record others' working days (after that only their own, ADR-073); approve those someone else recorded (never one they recorded, changed or submitted, nor their own day), and keep the workshop activities (`record:time`, `approve:time`, `view:time`, ADR-060), see everyone's job cards and who is busy (`view:workload`, ADR-074), and set a worker's trade (`manage:labour_rates`, as the store does with `manage:recipients`); view reports; stands in for the Project Manager (ADR-093, migration 125), with no absence recorded or needed: changes any project's schedules and gives out its work (`manage:project_schedule`), marked as standing in, but neither closes it nor sees its money |
| SALES | view and manage Sales RFQs, whose price and margin buyers and the store can't see (`view:sales_rfq`, `manage:sales_rfq`): raise, edit, submit to the Director and cancel, choosing one supplier's quote on each of the project's sent Procurement RFQs (supplier names and quote totals only, with Procurement's recommendation; no line prices, and no Procurement RFQ to open or change) and reading the labour rates; manage projects; accept an approved Sales RFQ as its project's budget once the client orders (`accept:project_budget`, ADR-060); view reports. No suppliers, purchase orders or Procurement RFQs |
| QUALITY_ENGINEER | see every project's Quality Control Plan (`view:quality`), draft, edit, revise and discard plans (`manage:quality`), approval being the Workshop Manager's (ADR-049, ADR-055); sign column B of the plan in force, by role (ADR-061); approve a concession's Quality or Engineering row, never both, or reject it (ADR-062), and answer and close technical queries; prepare inspection reports and hydraulic cylinder tests, only from a request for inspection (ADR-063, ADR-065), enter their readings and submit them, and review an internal report (ADR-064); view reports |
| TIMEKEEPER | until job cards start, record each worker's day and submit it (`record:time`, ADR-073); see timesheets (`view:time`), job cards and who is busy (`view:workload`, ADR-074); view reports (ADR-060) |
| HR | load the clock times job cards are measured against (`load:clock_times`); see timesheets (`view:time`, ADR-073), but not everyone's job cards for a day or who is busy (ADR-074) |
| PROJECT_MANAGER | runs the projects they are named on (ADR-093, migrations 124 and 125). Across every project: manage projects (`manage:projects`), see who is busy and the day's capacity (`view:workload`), follow every order with its prices (`view:purchase_order`), see quality plans and records (`view:quality`), view reports. On the projects they are named on, as any manager: the budget and spend, the schedule, crews and work given out, closing and handing over. Approves nothing: time, project issues and quality plans stay with the Workshop Manager |
| SUPERVISOR | see everyone's job cards, timesheets and who is busy (`view:time`, `view:workload`, ADR-074); change nothing |
| TECHNICIAN | issue inventory; view reports; view users (lookup); check out/in tool |
| CLIENT | a client's person: no permissions. Sees, prints and signs column C of the quality plans of the projects an Admin gave them (`client_project_access`), and nothing else: the client fence (`client-fence.ts`) refuses them every other route. Held alone, never with another role (ADR-061) |
| VIEWER | view reports |

Notes on the table, against the original proposal:
- The proposal's "Technician: issue to self, view own history" is not
  implemented: a technician issues to any recipient and reads the whole
  ledger like every signed-in user.
- Only ADMIN holds `manage:users`, `manage:settings` and `view:audit_log`.
  Settings changes additionally check for the ADMIN role in the route.
- `edit:supplier` is granted but no endpoint checks it (TD-013).
  `manage:roles` is retired (ADR-042): roles are fixed in code. `checkout:tool` and `checkin:tool` are checked by the
  Tools endpoints; `extend:tool_loan` by `POST /tools/loans/:id/due-date` (the code keeps its first name; it allows a later or earlier date).
- Marking an issue used up or broken is checked as `issue:inventory`;
  withdrawing that mark as `reverse:inventory_transaction` (ADR-026).
- A tool loan due date more than `inventory.toolMaxLoanDays` after check-out
  needs `manage:settings` (ADMIN), on check-out and on extension.
- Reads of materials, locations, racks, projects, recipients, suppliers and
  settings need authentication only, not a permission (TD-014). Reports need
  `view:reports`, which every role has but HR, Supervisor and Client; so do the ledger (Movements, its
  summary and export), the tool list and a loan's history (system audit F6).
  Write-offs by the person responsible also need `adjust:inventory` or
  `approve:write_off`.
- Who is busy (`GET /job-cards/workload`) and the crews on a schedule answer any
  signed-in person but a client's, cut to what they may see: everyone with
  `view:workload` or managing an open project, otherwise themselves, or nobody
  if no person is linked to their account. A crew is shown whole to the project's own
  manager too, open or not, and to anyone with `manage:project_schedule`
  (`workload-scope.ts`, ADR-074).
- Setting an item's unit cost needs `edit:unit_cost` (Admin, Procurement), and
  a change needs a reason (system audit C1, C3).
- Completing, cancelling or archiving a project, or changing its manager,
  needs `close:project` (Admin, the Director) or being its manager (system audit E3).
- A project's manager is named only from the Project Manager, Director and
  Admin roles (400 otherwise), checked with the project's row held; someone
  managing an open project keeps one of those roles (409 otherwise). Managers
  named before keep their projects until settled: `npm run
  check:project-managers` lists them (ADR-093, `shared/project-managers.ts`).
- A schedule change by anyone but the project's manager is marked
  `standingIn` in its audit record (ADR-093).
- In Quality the Director acts as the Quality Engineer and the Workshop
  Manager, never the client (`quality/quality-roles.ts`, ADR-094). Nobody
  releases a concession they raised (its raiser still gives the requester's
  approval) or approves a report they prepared or reviewed, nor signs two
  columns of one step of a plan. A plan approved by the Director without the
  Workshop Manager's role is `approved_standing_in`; a Director who holds the
  Workshop Manager's role approves in it, and the flag stays false. The
  Director's decisions on a concession's Quality, Engineering or release row
  (never the requester's, given as themselves), report reviews and approvals,
  index sign-offs and section changes without the role are marked
  `standingIn` in the audit log.
- `POST /stock-items` and `POST /purchase-orders/:id/receive` are retired and
  refuse every request (system audit D3).
- A tool held for repair is marked repaired or written off with
  `adjust:inventory`; goods go back to the supplier with `receive:inventory`
  and the right to receive that order's kind; a count sheet needs
  `adjust:inventory` (ADR-040).
- Closing a month, and opening one again, needs `manage:settings` (Admin);
  the list of closed months, `view:reports`. The waiting write-offs summary
  needs what the list does: `approve:write_off` or `adjust:inventory`
  (ADR-041).
- Asking to issue project material needs `issue:inventory`, as does
  cancelling one's own request; approving or rejecting one needs
  `approve:project_issue` and the Workshop Manager or Director role, and never
  one's own. The list and its summary need either permission (ADR-043).
- Approvers cannot reject an order (no reject transition; they lack
  `cancel:purchase_order`) — see ADR-007.

A single person may hold several roles; permissions are the union of the
roles' grants. *Unverified:* whether these role assignments match how
Afrinov staff should work (confirm with the business owner).

The frontend separately hides actions by role (`usePermissions.ts`); that
is a convenience only, not enforcement.

## Evidence
- `afrinov-platform/apps/backend/src/shared/permissions.ts:3-91`
- `afrinov-platform/apps/backend/src/shared/authorization.ts:32-71`
- `afrinov-platform/apps/backend/src/db/seed.ts:120-145`
- `afrinov-platform/apps/backend/src/modules/settings/settings.routes.ts:49-74`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-item.routes.ts:42-43`
- `afrinov-platform/apps/frontend/src/hooks/usePermissions.ts`
