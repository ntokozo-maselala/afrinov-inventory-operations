<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-10-001</b></td>
<td align="center"><b><i>Access Control</i></b><br><i>Security</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-10-001 updated=2026-12-11 by="Ntokozo Maselala" body=5c5fbfa3f148 -->

# Access Control

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** a7a7360, 2026-10-20; quality and Data to check against 6bcf296, 2026-12-02; Project Control against 03de161, 2026-12-03, and the labour rate audit guard against bddf4d8 (PR #235), 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

See `08-api/authorization.md` for the role table. Implementation notes:
- *Intended:* deny-by-default, so an endpoint with no explicit permission
  mapping is inaccessible. *As implemented:* every business route requires
  authentication (`preHandler: [app.authenticate]`), but a permission is
  required only where the route calls `requirePermission`. All mutating
  routes do; several read routes do not, so any signed-in user can read
  materials, locations, racks, projects, recipients, suppliers, settings
  and the full inventory ledger (TD-014).
- *Intended:* permission checks live in shared middleware so no route can
  forget one. *As implemented:* the check is a shared function
  (`shared/authorization.ts`) that each route handler calls itself; a new
  route without the call would be open to any signed-in user. Unit tests
  cover the check itself (`src/shared/authorization.test.ts`) and the
  role grants (`src/shared/permissions.test.ts`); no test asserts that
  every route calls it.
- Fine-grained permissions compose into roles. Codes have the form
  `action:resource`, e.g. `issue:inventory`, `approve:purchase_order`.
- The frontend shows each role only what the server lets it do: menu
  entries carry the permissions they need, action buttons are hidden
  without the matching permission, and an action page reached by a typed or
  old link shows a "no access" message instead of a form the server would
  refuse. A user who signs only project orders lands on the orders waiting
  for them. This is a convenience only; the server's checks enforce access.
- Signing a purchase order also depends on the order: its value, the signatures
  it has, and whether this person has already signed (ADR-030,
  `04-processes/purchase-order-lifecycle.md`).
- Quality reads are narrower than the other read routes: a project's plan,
  records, index, pack and their files need `view:quality` or being that
  project's manager, decided before any file is read; a request for another
  project's quality file is refused (403). Uploads (up to 10 MB) are checked
  for who is sending them when the request arrives, before the body is read
  (`quality/quality.routes.ts`).
- Data to check (`/data-exceptions`) needs `manage:data_exceptions` for reads
  as well as changes (ADR-048).
- A job's rand figures are cut on the server, not hidden in the page. A
  project's figures (`controlViewer`) carry budget, spend and costs only for
  `view:project_budget` or the project's own manager, and margin and revenue
  only with `view:sales_rfq` too. A day's rates and costs (on the day and in
  its history), and the overtime report's costs, need `view:project_budget`
  itself: managing a project doesn't show them. `GET /audit` leaves out budget
  entries without `view:project_budget`, and labour rate entries without
  `manage:labour_rates` or `view:sales_rfq` (ADR-060).
- A working day is decided only by the Workshop Manager or the Director, never
  by whoever recorded, changed or submitted it, nor the person whose day it is
  (`checkDecider`); Admin decides only by holding one of those roles. A job card
  is decided the same way. It is filled in, sent and taken back only by its own
  person, signed in with the account linked to their name on Recipients (ADR-073).

## Evidence
- `afrinov-platform/apps/backend/src/shared/authorization.ts`
- `afrinov-platform/apps/backend/src/modules/project-control/job-card.service.ts` (`needOwn`, `checkDecider`)
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts` — reads with authentication only
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts`
- `afrinov-platform/apps/backend/src/shared/permissions.ts`
- `afrinov-platform/apps/backend/src/modules/procurement/po-approval.ts`
- `afrinov-platform/apps/frontend/src/hooks/usePermissions.ts`, `hooks/useNavGroups.tsx`, `components/NoAccess.tsx`, `api/landingPath.ts`
- `afrinov-platform/apps/backend/src/shared/authorization.test.ts:41-116`, `afrinov-platform/apps/backend/src/shared/permissions.test.ts:8-43`
