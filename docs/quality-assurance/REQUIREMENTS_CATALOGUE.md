<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-008</b></td>
<td align="center"><b><i>Requirements catalogue</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/01/2027</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-008 updated=2027-01-01 by="Sbonakaliso Ngcobo" body=df32ec342df6 -->

# Requirements catalogue

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `fce66061`, 20 December 2026 · **Edition:** 2

Every requirement the system implements, read from the code: what it does, the
rules it enforces and where it lives. 205 functional and 56 non-functional.
The [traceability matrix](REQUIREMENTS_MATRIX.md) traces each one to its tests.

**This page is generated.** Change [`requirements/catalogue.mjs`](requirements/catalogue.mjs),
then run `npm run docs:requirements` and `npm run docs:stamp` (from
`afrinov-platform/`). `docs-ci.yml` fails if this page and the catalogue differ.

Requirements read from code describe what the system does, not what the
business asked for: where one agrees with an ADR or a process document, the
business asked for it; the parallel run against the workbook is where the
business confirms the rest ([traceability](REQUIREMENTS_TRACEABILITY.md#1-where-the-requirements-come-from)).

## Context

| | |
|---|---|
| What it is | An inventory and procurement platform for Afrinov, an engineering workshop. It replaces the stock workbook (AFRI-03A-08-IAM-02), the purchase order template (AFRI-0000_x) and the RFQ sheet of the Manhours and Material workbook, and now also prices jobs (Sales RFQs), plans job steps and who works on them, gives each worker a daily job card, measures a job's hours and cost against what it was sold for, and keeps each project's quality file (Quality Control Plan, records and data pack). |
| Where it stands | Not live. The Excel workbook is still the working record, and there is no production or pilot environment. Every gap below is pre-go-live work, not an incident. |
| Who runs the store | One store controller, for now. Several requirements assume a second person; go-live gives a second person the store controller role (ADR-042), until then the gap stands. |
| How this was extracted | From the code on main at b673e3f, then brought up to c888bbf (PR #185, ADR-035), then to 9fddc8a on 2 December 2026 (ADR-036 to ADR-059: passwords and two Admins, controls, stock accuracy, South African days and closed months, project issue approvals, write-offs sent back, the stock floor, what the workbook import keeps with Data to check, and Quality Control), then to 748873d8 on 11 December 2026 (ADR-060 to ADR-073: Project Control, Quality signed on screen, clients signing in, and job cards), then to fce66061 on 20 December 2026 (PRs #241 to #253: the job card forecast, the five job card changes of ADR-074, dates, browser-test ports, and the fixes and tests of the December verification, QA-01 to QA-09): services, routes, the permission table, the database schema, the settings catalogue and the screens. Where the code and older documents disagree, the code wins. Owner decisions recorded in the knowledge package are cited where they shape a rule. |

## Roles

| Role | Name | What it does |
|---|---|---|
| `ADMIN` | Administrator | Everything, including users and settings. Signs an order only when also holding a signing role. |
| `STORE_CONTROLLER` | Store controller | Runs the store: catalogue, locations, receiving, issuing, returns, transfers, adjustments, counts, reversals, tools, recipients and counter PINs, and Stores orders. Approves other people's write-offs. Works through Data to check. |
| `PROCUREMENT` | Buyer | Requests for quotation, project purchase orders and suppliers. Sets items' unit costs (with Admin). Can add an item for a project from an order line, and receive inventory. |
| `PROCUREMENT_MANAGER` | Procurement Manager | Signs project orders and Stores orders. Sees what Sales was quoted. |
| `DIRECTOR` | Director | Signs project orders worth R200 000 or more, after the Procurement Manager. Approves Sales RFQs (the price a client is quoted). Stands in for the Workshop Manager on project issues, quality plans and the data pack index. Sees each job's budget, spend and margin, may accept a budget, and approves timesheets. Sees quality. |
| `CEO` | CEO | Can sign either step of a project order in place of the usual signer. Sees Sales RFQs, quality, timesheets, and each job's budget, spend and margin. |
| `WORKSHOP_MANAGER` | Workshop Manager | Approves project material leaving the store, and each project's quality plan; signs column A of the plan, releases concessions and approves inspection reports; approves timesheets (never their own, or one they filled in); keeps the labour rates. Can sign either step of a project order, and a Stores order, in place of the usual signer. |
| `QUALITY_ENGINEER` | Quality Engineer | Owns each project's quality file: drafts plans and signs column B, raises and closes records, measures and signs inspection reports and pressure tests, issues the Certificate of Conformance, and builds and approves the data pack. |
| `SALES` | Sales | Prices jobs for clients (Sales RFQs) from Procurement's quotes and the labour rates, opens projects, and accepts the quotation the client ordered as the job's budget. |
| `TIMEKEEPER` | Timekeeper | Records each person's working day until job cards start; sees timesheets and reports. |
| `HR` | HR | Loads the clock times job cards are measured against, marks who is on leave, sick or absent, and sees timesheets and the hours for pay. |
| `CLIENT` | Client's person | Signs in to see only the quality plans of the projects an Admin gives them, and signs column C. Holds no permissions, and no other role. |
| `APPROVER` | Approver (view only) | Sees project orders and reports. Signs nothing. The owner kept this role and its name on 9 November 2026. |
| `SUPERVISOR` | Supervisor | Reads who is busy, everyone's days and timesheets. Approves, records and gives out nothing (ADR-074). |
| `TECHNICIAN` | Technician | Issues stock, takes returns, checks tools out and in (but not as lost). |
| `VIEWER` | Viewer | Reports only. |

## AUTH: Sign-in, users and access

Who can get in, and how what they may do is decided. The server is the control; the screens only hide what a role can't use.

### AUTH-01: Sign in with email and password

A user signs in with their email and password and receives a signed token that lasts the idle time set in Settings → Security (60 minutes unless changed).

- A wrong password, an unknown email and an inactive account all get the same answer, "Invalid credentials", so the response doesn't reveal which accounts exist.
- Tokens are HS256 JSON Web Tokens carrying the user's id, email, name, roles and when the sign-in began (auth_time).

**Where:** `modules/identity/auth.routes.ts`, `modules/identity/session.ts`, `modules/identity/identity.service.ts`

### AUTH-02: Every request is checked against the live account

Every request other than sign-in and the health probes needs a valid token, and the account must still be active in the database at that moment.

- A user deactivated while signed in is refused on their next request ("Account unavailable"), without waiting for the token to expire.
- Permissions are loaded from the database for each request, so a role change takes effect at once.

**Where:** `server.ts:154-194`, `shared/authorization.ts`

### AUTH-12: Signed out after a time without activity

A screen left alone signs itself out after the idle time in security.sessionTimeoutMinutes (5 to 720 minutes). While the person works, the screen renews their token at most once a minute; in the last minute without activity it asks "Are you still there?" and offers to stay signed in.

- The server refuses any token older than the idle time in force now, so a shorter setting signs out everyone idle for longer at once, even with the browser closed.
- Renewal (POST /auth/refresh) keeps when the sign-in began and stops 12 hours after it; the account is read again, so a deactivation or role change applies.
- Only the person's own input counts as activity, in any open tab; a request made in the background does not.

**Where:** `modules/identity/session-policy.ts`, `modules/identity/auth.routes.ts`, `server.ts:154-194`, `frontend components/SessionKeeper.tsx`, `ADR-035`

### AUTH-03: Permissions come from roles

Each of the 16 roles grants a fixed set of permissions named action:resource. A request without the permission it needs is refused with 403 FORBIDDEN.

- Admin holds every permission, but approves a project issue, a quality plan, a timesheet or a purchase order only by also holding the role that does.
- A user can hold several roles; their permissions add up.
- The full matrix is in the Roles section.

**Where:** `shared/permissions.ts`

### AUTH-04: Admin manages user accounts

An administrator creates users (email, name, a temporary password, at least one role), changes their name, roles and whether they are active, and resets a password to a new temporary one.

- Email must be unique.
- Passwords are at least 8 characters.
- Users are deactivated, never deleted, so history keeps their name.
- No answer carries a raw user row, so the password hash never leaves the server (AUD-006).
- A role or status change and its audit entry are saved in one transaction.

**Where:** `modules/identity/user.routes.ts`, `modules/identity/identity.service.ts`

### AUTH-05: Pick people without managing them

Store controllers and technicians can look up active users by name (to assign or record who did something) without seeing or changing accounts.

- GET /users/lookup needs view:users; the full user list needs manage:users.

**Where:** `modules/identity/user.routes.ts:32`

### AUTH-06: Passwords are stored as bcrypt hashes

Passwords are hashed with bcrypt at cost 12 and never stored or logged in clear.

**Where:** `modules/identity/identity.service.ts:7-13`

### AUTH-07: Sign-in is rate limited

Sign-in allows 5 attempts per minute per IP address, counted separately from other requests, which allow 1 000 per minute per IP. Excess requests get 429 TOO_MANY_REQUESTS with a Retry-After header.

- The login budget is matched on the path only, so a query string can't slip past it.
- Both limits can be changed with RATE_LIMIT_AUTH and RATE_LIMIT_GLOBAL.

**Where:** `server.ts:125-149`

### AUTH-08: Landing page by role

After sign-in, technicians go to Issue stock and everyone else to the Dashboard, unless Admin chooses a fixed landing page.

**Where:** `settings: general.defaultLandingPage`

**Tested by** (traced by hand): `frontend src/api/landingPath.test.ts`, `frontend src/App.landing.test.tsx`

### AUTH-09: Menus show only what a role can do

Menu entries and action buttons are hidden from roles that lack the permission. Any signed-in user can still open any address; each page handles its own no-access state and the server refuses the action.

**Where:** `frontend hooks/useNavGroups.tsx`, `frontend hooks/usePermissions.ts`

### AUTH-10: Users change their own password

A user changes their own password; a temporary one set by Admin must be changed at the first sign-in, before anything else answers.

- Changing a password ends every other sign-in of the account: a sign-in from before passwordChangedAt is refused.
- While must_change_password is set only /auth/me, /auth/refresh, /auth/password and /auth/logout answer.

**Where:** `modules/identity/auth.routes.ts`, `modules/identity/identity.service.ts`, `ADR-036`

### AUTH-11: Someone always holds Admin

A change that leaves no active Admin, or takes two or more Admins down to one, is refused, in the API and on the screen. Settings and the Dashboard warn until a second Admin exists.

- Checked under the afrinov:admins lock, so two changes at once can't both pass.

**Where:** `modules/identity/identity.service.ts`, `frontend lib/admins.ts`, `ADR-036`

### AUTH-13: Signing out ends the sign-in on the server

Signing out records when, and the server refuses any token from before it, so a copied token stops working too.

**Where:** `modules/identity/auth.routes.ts`, `users.signed_out_before`, `ADR-042`

### AUTH-15: A client's person sees only their plans

Someone whose only role is Client is refused every route except signing in, their own account, and the quality plans of the projects an Admin gave them.

- The list of routes a client may call is checked by the authentication hook (the client fence), so a new route is closed to clients until it is added.
- The Client role is never combined with another.

**Where:** `shared/client-fence.ts`, `client_project_access`, `ADR-061`

### AUTH-14: A log of sign-ins

Every sign-in, failed and throttled attempt and sign-out is logged with the address, kept 12 months, and shown to Admins on Settings → Security.

**Where:** `modules/identity/sign-in-log.ts`, `GET /sign-ins`, `ADR-039`

## SOD: Separation of duties

Rules that stop one person spending money or hiding a loss unchecked. They hold whatever role the person has.

### SOD-01: Nobody signs an order they raised

Whoever raised a purchase order can never sign it, even when they hold the signing role. Another holder of the role must.

**Where:** `modules/procurement/po-approval.ts:136`

### SOD-02: Nobody signs an order twice

A person who signed one step of an order can't sign its next step.

**Where:** `modules/procurement/po-approval.ts:140`

### SOD-03: Nobody approves their own write-off

An adjustment waiting for approval is approved, rejected or sent back by someone other than whoever asked for it. Whoever asked may withdraw it; Rejected is only someone else's decision.

**Where:** `modules/inventory/write-off-approval.service.ts`, `ADR-028`, `ADR-044`

### SOD-04: Technicians can't write off a tool

Checking a tool in as lost asks for its write-off, so it needs adjust:inventory. A technician can check a tool in as good or damaged only. A tool's write-off goes through the same approval steps as any other.

**Where:** `modules/inventory/tool.routes.ts`, `ADR-045`

### SOD-05: The store doesn't see project buying

The store controller sees and raises Stores orders only. Project orders and Procurement RFQs belong to Procurement.

**Where:** `shared/permissions.ts:84-87`

### SOD-06: A job's price stays with Sales and management

What a client is quoted gives away a job's margin, so only Sales, the Procurement Manager, the Director, the CEO and Admin see Sales RFQs and the savings report. Buyers and the store never do. Only the Director approves a Sales RFQ, never one they raised or submitted.

**Where:** `modules/sales/sales-rfq.routes.ts`, `modules/sales/sales-rfq.service.ts`

### SOD-07: Status changes leave a reason

Reversals, rejections, cancellations, short closes, due date changes, item status changes and re-plans all require a written reason, kept with the record.

**Where:** `Errors in inventory, procurement and operations services`

**Tested by** (traced by hand): `procurement.real-http.test.ts`, `write-off-approval.real-http.test.ts`, `project-issue-approval.real-http.test.ts`

### SOD-08: Project material leaves the store on the Workshop Manager's approval

An issue to a project waits for the Workshop Manager, or the Director standing in, who approves it (possibly for less) or rejects it. Only then does it post.

**Where:** `modules/inventory/issue-request.service.ts`, `ADR-043`

### SOD-09: Buyers set unit costs, not the store

Only edit:unit_cost (Procurement and Admin) sets an item's unit cost, with a reason, each change kept. The store, which writes stock off, doesn't set what it is worth.

**Where:** `shared/permissions.ts`, `material_cost_changes`, `ADR-039`

### SOD-10: Write-offs add up over a week

A write-off is judged with the same person's write-offs of the item over the last 7 days, so splitting a loss into small pieces doesn't slip under the limit.

**Where:** `modules/inventory/write-off-limit.ts (recentWriteOffQuantity)`, `ADR-039`

### SOD-11: Switching off a second person needs a reason

Turning off write-off approval or order signing asks for a reason, kept with the change. "Reset to defaults" resets one section at a time.

**Where:** `modules/settings/settings.service.ts (TWO_PERSON_SETTINGS)`, `ADR-039`

### SOD-13: Nobody decides their own time

A working day or job card is approved, sent back or reopened only by the Workshop Manager or the Director, never by anyone who recorded, changed or submitted it, nor by the person whose day it is. Once job cards start, nobody records another person's day.

**Where:** `modules/project-control/timesheet.service.ts (checkDecider)`, `modules/project-control/job-card.service.ts`, `ADR-060`, `ADR-073`

### SOD-14: Two people sign a concession and an index

A concession's Quality and Engineering rows are approved by two different Quality Engineers, then the requester, before the Workshop Manager releases it. A data pack index is signed off by Quality, then by a different person for the Workshop.

**Where:** `modules/quality/concession-approvals.ts`, `modules/quality/data-pack-index.service.ts`, `ADR-062`, `ADR-071`

### SOD-12: Slips issued to oneself are flagged

A slip someone issued to themselves is counted on the Dashboard for the store controller to look at.

**Where:** `modules/operations/self-issue.ts`, `GET /reports/self-issued`, `ADR-039`

## CAT: Materials catalogue and units

What the store holds. Every item is in one of two sections: Stores (kept on the shelf and topped up) or Projects (bought for one job).

### CAT-01: Item master record

An item has a SKU, name, description, category, unit of measure, Required Stock, unit cost, optional serial number, optional project, a Track use flag, an active flag, and for an item kept in l or kg and counted in packs, a pack size and name.

- SKU is unique. A new item's SKU is refused if another item has it in any capitals (FS-0001 and fs-0001 are the same item), whether added on screen or by the import, and of two adds at once only one goes in; items from before the rule aren't checked again.
- The SKU (up to 64 characters) and the name (up to 200) are trimmed and never blank.
- Adding an item answers 201 Created.
- The unit must be on the units list.

**Where:** `prisma/schema.prisma: Material`, `modules/inventory/material.service.ts`, `modules/migration/opening-balance.service.ts`

**Tested by** (traced by hand): `materials-rules.real-http.test.ts`, `opening-balances.real-http.test.ts`

### CAT-02: Five categories in two sections

Stores holds Fasteners, slugs and insulation; Tooling, PPE and electrical; Consumables; and Tools. Projects holds Project Material.

- A Stores item has no project.
- A Projects item has no Required Stock, since it is bought for its job and never re-ordered.

**Where:** `modules/inventory/material-section.ts`

### CAT-03: A Projects item is added for one project

Adding a Projects item asks for its project. Its project can change until it has stock movements; an older item with no project can be given its first one at any time. An RFQ or order line offers its project's items and those with no project yet.

- No new material can be added to a closed project.

**Where:** `modules/inventory/material-section.ts`, `ADR-046`

### CAT-04: Serial numbers for tools only

Only a tool kept as one unit can carry a serial number, and no two items share one.

**Where:** `modules/inventory/material.service.ts:105-107`

### CAT-05: Track use after issue

A consumable such as a disc, blade or bit can be set to track use after issue, so what became of it (used up, broken, still out) is recorded. Tools can't, as they are lent and checked back in.

**Where:** `modules/inventory/material.service.ts:133`

### CAT-06: Quantities follow the item's unit

Counted units (each, pair, box) take whole numbers; measured units (m, kg, l) take up to 4 decimal places. Every quantity a person types is checked against the item's unit inside the transaction that writes it.

- Common spellings ("ea", "pcs") are mapped onto the list; anything else is refused with a suggestion.
- An item can't change to a counted unit while it holds part of a unit.
- Where something is left to close off (owed on an order line, out on an issue or loan), one line may carry exactly the remaining part-unit, so stock booked in part-units before the rule can be finished.
- Screens use a quantity field that follows the unit, never a plain number field.

**Where:** `shared/units.ts`, `frontend lib/quantity.ts`

### CAT-07: Who adds and edits items

The store controller creates and edits items. A buyer can create an item from an order or RFQ line, for its project, but not edit it afterwards. The unit cost is set only by Procurement and Admin (SOD-09).

- Procurement, who can't edit the item, changes its price from the item's page with the cost and a reason alone.

**Where:** `shared/permissions.ts`, `frontend components/PriceDialog.tsx`

**Tested by** (traced by hand): `frontend src/pages/MaterialDetail.test.tsx`, `materials-rules.real-http.test.ts`

### CAT-08: Deactivate only when clear, with a reason

An item is deactivated or reactivated only through its status action, with a reason from a list. It can be deactivated only when it has no stock, no tool out on loan, no adjustment waiting and no order still owing.

- Deactivation reasons: Obsolete, Superseded, Supplier discontinued, Created in error, Other.
- Reactivation reasons: Back in use, Stock came back, Deactivated in error, Other.
- "Other" needs a note.
- A check lists what still blocks deactivation, with links to the orders involved.
- The status change shows on Movements as its own row with no quantity, never as a ledger line.

**Where:** `modules/inventory/material-status.ts`, `modules/inventory/material.service.ts:55-70`

### CAT-09: Inactive means nothing moves

Every path that moves stock checks the item is active after taking its balance lock, so a deactivation either waits for a movement in progress or the movement is refused.

**Where:** `AGENTS.md (ADR-033)`, `modules/inventory/inventory.service.ts`

### CAT-10: Materials page tabs and counts

Materials shows Stores, Projects and Tools tabs with filters for in stock, out of stock, never received, held for a project, no Required Stock, no unit price, active and inactive. The Projects tab shows which projects each item was ordered for, worked out from the orders.

- Materials counts items, Stock counts lines (an item at a location), Tools counts active tools. The totals are never added together; one service defines all three.
- A tool with every one out on loan is in stock (still owned) on Materials and on Stock status alike; Materials marks it "All on loan".
- The search, category and filters are kept in the address, so a link opens the same view.
- Materials, an item and the leftovers lists (a project's and those with no project) need view:reports; someone without it is told the page is not for their role, and nothing is read.

**Where:** `modules/inventory/catalogue.service.ts`, `modules/procurement/ordered-for.ts`, `modules/inventory/material.routes.ts`, `frontend pages/Materials.tsx`, `frontend pages/ProjectLeftovers.tsx`

**Tested by** (traced by hand): `frontend src/pages/Materials.test.tsx`, `frontend src/pages/ProjectLeftovers.test.tsx`, `materials-rules.real-http.test.ts`

### CAT-11: Add the item, then receive it

An item is added on its own; stock arrives only by receiving it. The old one-step "item with opening stock" call is retired and refuses.

**Where:** `modules/inventory/stock-item.routes.ts`, `ADR-039`

### CAT-12: Items counted in packs

An item kept in a measured unit may say how much one pack holds and what it is called (a 5 l tin). Stock, issues and the whole-unit rule stay in the unit; screens show the packs beside it ("7.5 l, 1.5 tins").

- A pack needs both size and name, a size above 0 (also checked by the database) and a measured unit.

**Where:** `modules/inventory/material.service.ts (checkPack)`, `frontend lib/packs.ts`, `ADR-048`

### CAT-13: Earlier codes are kept

Each item's workbook Product IDs and the name its row had are kept, one row each, so the item can be found by the code people know.

**Where:** `material_codes`, `modules/migration/opening-balance.service.ts`, `ADR-048`

## LOC: Locations

Where stock is held: racks, storerooms, shop floor areas, containers and off-site places.

### LOC-01: Location master record

A location has a name, an optional code, a type (Rack, Storeroom, Shop floor area, Container, Off-site), and optional address, description, contact person, phone, email and notes.

- Name and code are each unique in any capitals: "rack d-1" is refused beside "Rack D-1", and code "d-1" beside "D-1". Every writer holds the afrinov:location-tree lock, so of two saves at once only one goes in; locations from before the rule aren't checked again.
- The form marks the code optional.

**Where:** `modules/inventory/location.service.ts: assertNameUnique, assertCodeUnique`, `frontend pages/Locations.tsx`

**Tested by** (traced by hand): `locations-findings.real-http.test.ts`

### LOC-02: One level of nesting

A location may stand inside a room or area, such as rack D-1 in the Main Storeroom. Stock stays on the location itself.

- Never inside itself or inside a rack.
- The room must be active and not itself inside another location.
- A location with locations inside it can't go inside another, or become a rack.

**Where:** `modules/inventory/location.service.ts:99-106,261`

### LOC-03: Deactivate only when clear

A location is deactivated rather than deleted once used, and only when it is clear: no stock, no tool out from it, no adjustment waiting, and not where project deliveries go. A check lists what stands in the way, each with a link to where it is dealt with, and advice only for what is there. An inactive location takes no movements.

- A room with active locations inside can't be deactivated until they are moved or deactivated.
- A location inside an inactive room can't be reactivated until the room is.
- A movement onto a location holds its row FOR SHARE, so a deactivation can't slip past it.
- Stock and tools out are named by item and SKU: 30 pair of Leather gloves (PPE-010).
- Store stock links to the Stock list; stock held for a project, or of a Projects item, to the item's page. Following a link closes the check.
- The advice is the server's, sent with the list.

**Where:** `modules/inventory/location.service.ts: blockersOf, adviceFor`, `GET /locations/:id/deactivation-check`, `frontend lib/locationBlockers.ts`, `ADR-038`

**Tested by** (traced by hand): `closing-safely.real-http.test.ts`, `locations-findings.real-http.test.ts`, `frontend src/pages/Locations.test.tsx`

### LOC-04: Delete only what was never used

A location can be deleted only when nothing is inside it, no record refers to it (stock, movements, receipt lines, write-off or count requests, project issue request lines, tool repairs) and project deliveries are not booked to it. Otherwise the user is told what uses it and to deactivate it instead.

- Deleting holds the location FOR UPDATE before reading the deliveries setting, and Settings holds it FOR SHARE while naming it, so the two never cross.
- Settings shows a saved deliveries location that no longer exists as such, not as "Choose on each delivery".
- A refused delete closes its dialog and says why.

**Where:** `modules/inventory/location.service.ts: remove, dependencyCounts`, `modules/settings/settings.service.ts: resolveReference`, `frontend pages/SettingsSections.tsx`

**Tested by** (traced by hand): `locations-findings.real-http.test.ts`, `frontend src/pages/SettingsInventory.test.tsx`

### LOC-05: Who manages locations

The store controller and Admin create, edit, deactivate and delete locations. Everyone signed in can see the places; how much each holds, and its value, only those who see the stock reports (view:reports): the server sends no stock figures to anyone else, and the screen says why they are missing.

- Every change is written to the audit log.

**Where:** `modules/inventory/material.routes.ts`, `frontend pages/Locations.tsx`

**Tested by** (traced by hand): `locations-findings.real-http.test.ts`, `frontend src/pages/Locations.test.tsx`

### LOC-06: Workbook spellings of a place are kept

Each spelling of a place the workbook used is kept as an alias of the one location it means, so the next import suggests it by itself.

- A spelling means one place; the import stops if it already means another.

**Where:** `location_aliases`, `ADR-048`

### LOC-07: A room shows what its racks hold

A room with locations inside it counts the items on it and on them together, and its value adds theirs. Its details list each stock line on it and inside it, with a link to the room on Stock.

**Where:** `modules/inventory/location.service.ts: stockedWithin, getById`, `frontend pages/Locations.tsx`

**Tested by** (traced by hand): `locations-findings.real-http.test.ts`, `frontend src/pages/Locations.test.tsx`

### LOC-08: The list keeps its filters and checks its query

Search, Type, Status and Room are kept in the address, so a reload or a shared link shows the same list. Created and Updated are South African days. GET /locations refuses an active filter other than true or false, and a room (parentId) not written as a location id (400); a well-formed id that no location has lists nothing.

**Where:** `frontend pages/Locations.tsx`, `modules/inventory/material.routes.ts`

**Tested by** (traced by hand): `locations-findings.real-http.test.ts`, `frontend src/pages/Locations.test.tsx`

## RCV: Receiving stock

Deliveries coming into the store, with or without a purchase order.

### RCV-01: Book a delivery at the counter

The store books a delivery with its supplier, the delivery note or invoice number, and one or more lines of item, location and quantity. It is recorded as a goods receipt and posted at once, all or nothing.

- Delivery note or invoice number is required.
- Supplier and locations must be active; quantities positive.
- A Projects item with no project isn't received into the store, since stock with no project can't be issued.

**Where:** `modules/inventory/stock-receipt.service.ts`

### RCV-02: Receive against a purchase order

With procurement switched on, a delivery is received against one of the orders: each line names the order line it fills.

- The order must be Approved or Partly received, the store's own or a project's; a receipt with no order is refused, and the message says either kind of order is received.
- The receipt's supplier must be the order's.
- The delivery note or invoice number is required, 1 to 120 characters, by the server as by the screen.
- A line can't receive more than is still outstanding, beyond the over-delivery allowance (purchaseOrders.overDeliveryPercent, 0 by default); within it, a reason is asked for.
- A counted item's allowance is whole units only (10% of 4 is none, of 15 is one); the screen offers the same figure.
- The delivery date can't be in the future.
- Receipts are numbered GR-YYYY-NNNN, generated one at a time so two can't share a number.
- On Movements, a receipt's Reference is its receipt and delivery note numbers.

**Where:** `modules/procurement/goods-receipt.service.ts`, `modules/procurement/over-delivery.ts`, `ADR-040`

**Tested by** (traced by hand): `stock-accuracy.real-http.test.ts`, `procurement.real-http.test.ts`, `frontend src/components/OrderReceiptLines.test.ts`, `frontend src/pages/PoReceiveDelivery.test.tsx`, `frontend src/pages/Movements.test.tsx`

### RCV-03: Receiving moves the order on

After a receipt, the order becomes Partly received, or Received when every line is in full. The receipt and the new status appear on the order's Activity.

**Where:** `modules/inventory/inventory.service.ts:1713`

### RCV-04: Project deliveries are held for the project

Stock received on a project order is held for that project at its location, apart from the store's own stock. A Stores order's delivery is Stores stock.

**Where:** `modules/inventory/inventory.service.ts:1633`

### RCV-05: Project receiving location

Admin can set where project deliveries are booked, such as the workshop floor, since project material isn't shelved. Left blank, the location is chosen on each delivery.

- The setting must name an active location.

**Where:** `settings: inventory.projectReceivingLocationId`, `modules/settings/settings.service.ts:169`

### RCV-06: Who receives

receive:inventory (store controller, buyer, Admin) posts receipts. With procurement on, the Receive stock screen also needs receive:purchase_order, which only the store controller and Admin hold.

**Where:** `frontend hooks/useNavGroups.tsx:53`

### RCV-07: Put a receipt right with its order

Goods going back to the supplier are a return against the receipt line, never a loss; a receipt line booked in error is reversed together with its order. Both lower the order line's received quantity, so the order owes it again.

- The order and its line are held before the stock, as receiving does.
- A posted receipt line keeps its movement, so the correction finds it.

**Where:** `modules/procurement/supplier-return.service.ts`, `shared/inventory/receipt-corrections.ts`, `ADR-040`

### RCV-08: Retired delivery confirmation

The old "confirm delivery" step on an order is retired (ADR-027). The endpoint answers with a pointer to Receive stock.

**Where:** `modules/procurement/procurement.routes.ts`

## ISS: Issuing, returns and use after issue

Stock leaving the shelf to a person, machine, site or contractor, and what comes back.

### ISS-01: Issue a slip of stock

The store issues one or more lines (item, location, quantity) to one recipient, optionally for a project. All lines share one slip id and time, so the slip reads as one.

- A recipient is required and must be active.
- At least one line; quantities positive and in the item's unit.
- Tools aren't issued: they are checked out on Tools.
- At most 50 lines on one slip; the form stops at 50 and says to start another slip.

**Where:** `modules/inventory/inventory.service.ts:1263-1340`, `frontend pages/IssueStock.tsx`

### ISS-02: Stock never goes below zero

An issue, transfer, adjustment or reversal that would take a balance below zero is refused with 422 INSUFFICIENT_BALANCE, saying how much is available. This is fixed, not a setting, and the database refuses it too.

- Every path takes the balance lock before reading the balance (ADR-047).
- A CHECK (quantity >= 0) on balances stands behind the code; a refusal by it is logged as a defect.

**Where:** `modules/inventory/inventory.service.ts`, `shared/inventory/balances.ts`, `migration 20260101000073_stock_floor`, `ADR-047`

### ISS-03: Project material goes to its own project, and only it

An issue to a project takes only stock held for that project. Stores stock never goes to a project; a Projects item's Stores stock is a leftover, moved to Stores before it is issued. One issue can't carry two projects' material.

- The project must exist, be active, and not be completed or cancelled.

**Where:** `modules/inventory/inventory.service.ts (checkIssueStock)`, `modules/inventory/material-section.ts`, `ADR-043`

### ISS-04: Project issues wait for approval

At the counter, an issue with a project is sent for approval instead of posting. The Workshop Manager, or the Director standing in, approves it (each line's quantity can be lowered, 0 leaving it out) or rejects it with a reason; whoever asked may cancel their own. Approving posts the slip and is its confirmation, so a project slip asks no PIN.

- Stock already asked for and waiting can't be asked for again: the server refuses it, and Issue stock shows a project line with some of its stock waiting as held, free and waiting, flags more than is free before sending, and sends nothing for a project until it knows what waits.
- The counter may add a note of up to 500 characters, shown with the request on Issues to approve.
- The Workshop Manager and the Director see how many requests wait beside Issues to approve in the menu, asked again every minute, when the window comes back into view, and at once after a request is approved, rejected, cancelled or sent in that window; the asking never keeps a sign-in alive.
- The approve dialog starts each line at what was asked, or at what is held for the project when that is less, written as the page writes numbers (12,5); it warns beside a line given more than is held. The server still checks every line again.
- When the request was decided or cancelled elsewhere first, the refusal shows, the dialog closes and the list is asked again.
- A request its asker cancelled shows under Cancelled, "by" whoever cancelled it and "Cancelled the same day", never as decided.
- A quantity on Issues to approve and in the Movements reports (issued, received, stock counts with their older differences, and the ledger) keeps its unit in the ordinary font beside the figure, so 2 l is never read as 2 1.

**Where:** `modules/inventory/issue-request.service.ts`, `frontend pages/IssueStock.tsx`, `frontend pages/IssueApprovals.tsx`, `frontend hooks/useIssuesWaiting.ts`, `frontend components/reports/IssuedStockReport.tsx`, `frontend components/reports/ReceivedStockReport.tsx`, `frontend components/reports/StockCountsReport.tsx`, `frontend components/reports/LedgerReport.tsx`, `frontend lib/errorPresentation.ts (decidedElsewhere)`, `ADR-043`

**Tested by** (traced by hand): `project-issue-approval.real-http.test.ts`, `frontend src/pages/IssueStock.test.tsx`, `frontend src/components/IssuesWaitingBadge.test.tsx`, `frontend src/pages/IssueApprovals.test.tsx`, `frontend src/hooks/useIssuesWaiting.test.tsx`, `frontend src/lib/errorPresentation.test.ts`

### ISS-05: Take back unused stock

Stock coming back is returned against its issue, keeping the issue's recipient and project, so project use nets out the return. The return screen takes several lines at once, each saying how much is back on the shelf, used up or broken.

- At most what is still out: issued less returned, used up and broken.
- A reversed issue has nothing to return.
- Each line must have something coming back.
- The return screen reads each figure in the item's unit before it is sent: whole numbers for a counted item, except exactly the part-unit still out on a line issued that way; up to 4 decimals for a measured one.
- The return screen's confirmation counts the items back on the shelf and used up or broken; it never adds quantities of different units together.

**Where:** `modules/inventory/inventory.service.ts:255-300,1379-1410`, `frontend pages/ReturnStock.tsx`

**Tested by** (traced by hand): `frontend src/pages/ReturnStock.test.tsx`

### ISS-06: Record use of tracked consumables

For items that track use, part of an issue can be marked used up or broken. No stock moves: it left at the issue. A mistake is withdrawn with a reason, and the two then count for nothing.

- Only an unreversed issue of a tracked item can be marked.
- Returns and marks share one limit, what is still out, under the same lock.
- A withdrawal can't itself be withdrawn.
- Withdrawing needs reverse:inventory_transaction.

**Where:** `modules/inventory/consumable-outcome.service.ts`

### ISS-07: Who issues and takes returns

issue:inventory: store controller, technician and Admin.

**Where:** `modules/inventory/inventory.routes.ts`

## POR: Proof of receipt

The person collecting an issue or tool loan confirms the slip. Added in ADR-034, PRs 180 to 183. The slip always posts first; a confirmation is a record beside it and never moves stock.

### POR-01: Three modes

Admin chooses Off, Ask or Required. Off: no hand-over step. Ask (the default): the hand-over opens after each issue and check-out and can be skipped. Required: skipping needs a reason, and unconfirmed slips are counted on the Dashboard.

**Where:** `settings: inventory.receiptConfirmation`, `frontend lib/receipts.ts`

**Tested by** (traced by hand): `frontend src/components/HandoverPanel.test.tsx`, `frontend src/pages/IssueStock.test.tsx`

### POR-02: Ways to confirm

A slip is confirmed by counter PIN, a signature drawn on screen, or a photo of the paper slip signed at the counter. Otherwise the reason it wasn't is recorded: left before confirming, can't sign or use a PIN, no screen available, says the slip is wrong, or other.

- A signature is a PNG of at most 200 KB; a photo is JPEG, PNG or WebP of at most 5 MB, and must be the type it says.
- "Says the slip is wrong" and "Other" need a note.
- A disputed slip asks the store controller to check and correct it.

**Where:** `modules/inventory/receipt-confirmation.service.ts:20-125`

### POR-03: Who may confirm

A worker or contractor confirms only their own slip; nobody confirms on their behalf. A machine or site's slip is confirmed by the worker or contractor who collected it. Someone who has since left can't use a PIN or sign, but the paper slip they signed at the time is accepted.

**Where:** `modules/inventory/receipt-confirmation.service.ts:90-106`, `owner answer, 10 November 2026`

### POR-04: One confirmation per slip, tied to its lines

A slip is confirmed once. The confirmation keeps a fingerprint of the slip's unreversed lines, so a line reversed afterwards shows the slip as "Changed after it was confirmed".

- A slip with every line reversed can't be confirmed, and this is checked before any PIN.
- Two confirmations at the same moment can't both succeed.

**Where:** `modules/inventory/receipt-confirmation.service.ts`

### POR-05: Counter PINs

A worker or contractor can have a counter PIN of 4 to 6 digits. The store controller sets, resets and unlocks PINs on Recipients.

- Runs like 1234, repeated digits and repeated pairs like 1212 are refused, and the refusal names all three.
- Only a bcrypt hash is stored, and recipients are always returned through a filter that drops it.
- After a set number of wrong tries (default 5, range 3 to 10) the PIN locks. Wrong tries are counted in their own transaction, so they stand even though the confirmation is refused.
- A PIN unlocked three or more times in 30 days is flagged on Recipients.

**Where:** `modules/operations/recipient-pin.ts`, `modules/operations/recipient.service.ts:178-200`

### POR-06: Images are kept for a set period

Signatures and slip photos are kept for at least 24 months (or always, with 0). Each hour the server removes older images and marks the record, which stays.

- Before a shorter period is saved, Settings says how many images it would remove.
- Viewing an image needs view:reports.

**Where:** `server.ts:446-460`, `modules/inventory/receipt-check.ts`

### POR-07: Unconfirmed and disputed slips are visible

With Required, the Dashboard counts issue slips and tool check-outs of the last 30 days that nobody confirmed, linking to Issued stock filtered to them. Disputed slips of any age are counted for whoever corrects slips, on Ask as well.

- A tool loan counts as waiting only while a tool on it is still out.
- A fully reversed slip isn't counted.

**Where:** `frontend pages/Dashboard.tsx:166-191`, `modules/inventory/receipt-check.ts`

### POR-08: Printed slips carry the proof

A printed slip says how it was confirmed. One nobody confirmed on screen carries lines to sign on paper (Received by, Signature, Date).

**Where:** `frontend components/reports/IssuedStockReport.tsx`

**Tested by** (traced by hand): `frontend src/pages/Movements.test.tsx`

### POR-09: The hand-over can't be skipped by accident

While the hand-over panel is open, only its Skip or Cancel button closes it. Its retry key leaves out the PIN and the image, so neither is kept in the browser.

**Where:** `frontend components/HandoverPanel.tsx`

## ADJ: Transfers, adjustments, write-offs and counts

Correcting what the system says against what is on the shelf, with a check on large losses.

### ADJ-01: Move stock between locations

The store transfers a quantity of an item from one location to another, as a pair of movements out and in.

- The two locations must differ.
- Stock held for a project stays held for it.
- At most what is available at the source; the form says so before sending.
- Store controller and Admin only.

**Where:** `modules/inventory/inventory.service.ts:1500-1550`

**Tested by** (traced by hand): `frontend src/components/StockActionForm.test.tsx`

### ADJ-02: Adjust stock with a reason

The store posts an adjustment of an item at a location with a reason. The reason sets the direction.

- Damage, Loss and Scrap only remove stock. Found only adds. Other goes either way.
- Found and Other need a note.
- Only damage, loss or scrap can name who was responsible, and naming someone needs a note.
- The quantity can't be zero, or take the balance below zero.

**Where:** `modules/inventory/inventory.service.ts:85-131`

### ADJ-03: Large adjustments wait for someone else

When write-off approval is on (default), an adjustment waits for approval when its value (quantity times unit cost, added to the same person's write-offs of the item over 7 days) is over the limit (default R1 000), when the item has no unit cost, or when the limit is 0. Nothing moves while it waits.

- The comparison uses the exact value; rounding to cents is only for display.
- Applies to manual adjustments, stock count differences, tools lost or written off from repair, and reversals of adjustments.
- Approving posts the adjustment booked to whoever asked, with the approver recorded. Rejecting posts nothing and needs a reason.
- A tool lost on loan stays on loan while its write-off waits.
- A unit cost of R 0 counts as none.
- The form says which of these made it wait: its value, its value with the 7 days' write-offs, no unit cost or a unit cost of R 0, or a limit of 0.

**Where:** `modules/inventory/write-off-limit.ts`, `modules/inventory/write-off-approval.service.ts`

### ADJ-04: One open adjustment per stock

While an adjustment of an item at a location (and project stock) is open (waiting, or sent back for changes), no other adjustment or count of that stock is accepted, so the same difference can't be corrected twice.

**Where:** `modules/inventory/write-off-requests.ts (OPEN_ADJUSTMENT_STATUSES)`, `modules/inventory/stock-count.service.ts`

### ADJ-05: Count one stock at a location

The storeman counts one stock, Stores or a project's, at a location: FULL (every item with stock there) or SPOT (the items chosen), from a sheet that records when it was opened. Differences post as count variance adjustments, all linked to one count.

- With blind counts on, the sheet hides the system quantities.
- A line whose stock moved since the sheet was opened is held back; the rest posts.
- Counted quantities can't be negative; each item appears once.
- Differences over the limit go through write-off approval.
- A count figure the screen can't take names each item and what is wrong with it, beside its box too, and changing a count clears that refusal; when every line moved, the items are named and the refusal stays until the system figures are reloaded.
- Changing the kind of count, or adding an item found, asks "Post this count?" again.
- Figures show as the rest of the app shows them (12,5), and the printed sheet names the location, whose stock, the kind of count and whether it is blind.

**Where:** `modules/inventory/stock-count.service.ts`, `GET /stock-counts/sheet`, `ADR-040`, `frontend pages/StockCount.tsx`

### ADJ-06: Write-offs to approve

A page lists adjustments waiting for approval, and Movements reports write-offs by who was responsible.

- A role that can neither adjust stock nor approve write-offs, reaching the page by a typed or old link, is told the page is not for their role, and nothing is read.
- An adjustment from a stock count or a tool carries a badge saying so, and its note shows only what was added to it, so neither is said twice.
- An approval, rejection or withdrawal refused because someone else already decided, sent back or withdrew the adjustment closes its dialog and refreshes the list; any other refusal leaves the dialog open.
- One sent back for changes says when it was sent back, not how long it has waited.
- When one sent back is sent again, each message shows under the box it is about.

**Where:** `frontend pages/WriteOffApprovals.tsx`, `GET /inventory-transactions/writeoffs-by-responsible`

### ADJ-07: Send back, amend, send again

An approver can send a waiting adjustment back with what to change. Whoever asked amends it and sends it again, and it waits for approval again. Every step is kept as the request stood.

- A tool's write-off can change only what amendableOf allows; a lost tool's quantity is checked against the loan.
- Approving writes Approved then Completed with the posted movement, as steps of one transaction.

**Where:** `modules/inventory/write-off-approval.service.ts (resubmit)`, `adjustment_request_events`, `ADR-044`, `ADR-045`

## LED: Stock ledger, reversals and Movements

How stock is recorded. The ledger is the source of truth; balances are worked out from it.

### LED-01: An append-only ledger

Every stock change is a ledger row (receipt, issue, transfer out and in, adjustment, return, loan, loan return). Rows are never edited or deleted; a mistake is corrected by another row.

**Where:** `modules/inventory/inventory.service.ts:1-6 (ADR-002)`

### LED-02: Balances are derived

A balance (item, location, and project it is held for, or Stores) is recomputed from the ledger after every change and never written directly.

**Where:** `modules/inventory/balances.ts`

### LED-03: Exact quantities and money

Quantities and money use exact decimal arithmetic throughout, never floating point.

**Where:** `shared/decimal.ts`

### LED-04: Reverse a mistake

The store reverses a movement with a reason, which posts its opposite. A movement is reversed once, and a reversal can't be reversed.

- Not reversed: tool check-outs and check-ins (check the tool in or out again), and a closed project's stock moved to Stores.
- A receipt line against an order is reversed together with its order (RCV-07).
- An adjustment over the limit, or of an item with no cost, isn't reversed directly: post one the other way, which waits for approval.
- An issue with returns or use marks needs those reversed or withdrawn first.
- The stock must still be there to reverse.
- Store controller and Admin only.

**Where:** `modules/inventory/inventory.service.ts`

### LED-05: Lock, then read

Every path that moves stock locks every balance it touches before reading any of them, then checks, writes the ledger and recomputes the balance. Locks are taken in a fixed order, so two transfers queue instead of deadlocking.

- A file that writes the ledger directly must be on the writers list, which a test checks.

**Where:** `shared/inventory/balances.ts (lockInventoryBalances)`, `ledger-writers.test.ts`, `ADR-047`

### LED-06: Movements history

Movements lists every movement with views for received, issued, returned, counts, transfers, write-offs and adjustments, tool check-in and out, and other changes, filtered by date, person, project and receipt status, and downloads to Excel.

- Rows that move no stock (a due date change, a use mark, an item status change) have a blank quantity, so quantities can be summed.
- "Other changes" shows catalogue, user and import activity in plain sentences, for the store controller and Admin, and downloads to Excel and PDF like every other report.
- All movements, Transfers, Write-offs and adjustments, Tools check in/out and Returned stock mark a reversal and the line it reversed on screen, in Excel and in the PDF, and All movements shows the reversal's reason in all three; the ledger PDFs give South African times; the movement drawer shows its type in words, its times in South African time, and whether it is a reversal or was reversed.
- The Reference column names the kind of record in words (Stock count, Tool loan, Return; a kind with no words of its own is spelt out, SupplierReturn as Supplier return), never its type name, and says the same on screen and in Excel.
- Excel downloads show South African times, and each report downloads under its own name (movements, received-stock, issued-stock, stock-counts, transfers, write-offs, tool-loans, returned-stock, other-changes). Both downloads hold what the report shows under the filters chosen, Issued stock's receipt filter among them, and a PDF names its period and those filters, Other changes' kind of change too.
- The Issued stock Excel has a Receipt column saying how each slip was confirmed.
- A slip with every line reversed has nothing to confirm: it shows as Reversed, asks for no signature when printed, and isn't listed among the slips not confirmed.
- A day the calendar hasn't got (30 February, as a day or at the start of a time) and a period that hasn't started are refused, not read as empty.
- A link naming a report there is none of, or one the role can't see, says so above the report shown instead; one naming a location, item, supplier, recipient or person the system hasn't got says so in place of an empty report, and offers no download.
- Someone without reports:view is told so instead of seeing the page, and nothing is read.

**Where:** `frontend pages/Movements.tsx`, `frontend lib/movementReference.ts`, `frontend lib/slips.ts`, `modules/inventory/movements-export.ts`, `modules/audit/activity.service.ts`, `shared/dates.ts (dayRange)`

**Tested by** (traced by hand): `frontend src/pages/Movements.test.tsx`, `frontend src/lib/movementReference.test.ts`, `frontend src/components/TransactionDrawer.test.tsx`, `frontend src/api/exportMovements.test.ts`

### LED-07: Integrity can be checked

A read-only check confirms every balance is the sum of its ledger rows and none is negative, and that every issue adds up: issued = returned + used up + broken + still out.

**Where:** `modules/inventory/issued-stock-check.ts`, `npm run check:issued-stock`

### LED-08: The server checks the ledger every day

Once a day the backend checks that every balance equals its ledger and none is below zero, records the run (kept a year), logs drift as an error, and shows Admins a Stock check card and a list under Settings → Data & backup.

**Where:** `modules/inventory/stock-reconciliation.ts`, `stock_reconciliation_runs`, `ADR-047`

## TOOL: Tool loans

Tools are lent, not used up. A tool on loan is still owned: owned = on the shelf + out on loan.

### TOOL-01: Check tools out

The store or a technician lends one or more tools to a recipient, optionally for a project. The tools leave their location, and the loan has a slip like an issue.

- Only tools; at most what is in store at that location.
- Due date defaults to today plus the loan period (7 days), within the longest loan (30 days) and the project's end date.
- Not before today. Only an administrator can set a date beyond the longest loan.

**Where:** `modules/inventory/tool-loan.service.ts:320-360`, `modules/inventory/tool-loan-terms.ts:65-90`

### TOOL-02: Lending to someone with an overdue tool

Admin chooses Warn (lend with a reason), Block for contractors, or Block (the overdue tools must be checked in or extended first).

**Where:** `settings: inventory.toolOverdueCheckout`, `modules/inventory/tool-loan.service.ts:381-384`

### TOOL-03: Check tools in

A tool comes back to the location it left, as good or damaged. A tool lost on loan goes through the write-off steps (ADR-045).

- At most what is still out on that loan.
- Lost needs a note and adjust:inventory.
- A late tool is always accepted back.

**Where:** `modules/inventory/tool-loan.service.ts`

### TOOL-04: Change a due date

The store sets a later or earlier due date with a reason. The loan row never changes; the change is its own record and the latest one wins.

- Not for a loan that is all back; not to the same date; within the same limits as check-out.
- Store controller and Admin only.

**Where:** `modules/inventory/tool-loan.service.ts:590-620`

### TOOL-05: Loan states are worked out each time

On loan; Due soon (due today or tomorrow); Overdue; Needs a decision (14 days or more past due by default), until checked in, extended or written off.

- The Tools page has views for each; the Dashboard counts overdue loans and those needing a decision.

**Where:** `modules/inventory/tool-loan-terms.ts:135-142`

### TOOL-06: Loan history

Each loan's check-out, due date changes and check-ins are listed together.

**Where:** `GET /tools/loans/:id/history`

### TOOL-07: Retry-safe check-out and check-in

Tool check-out, check-in, and marking a held tool repaired or for write-off carry an idempotency key, so a double press or a retry after a dropped connection replays the first answer.

**Where:** `modules/inventory/tool.routes.ts`, `ADR-040`

### TOOL-08: Damaged tools are held for repair

A tool checked in as damaged is held for repair and isn't lent until marked repaired, or written off through the write-off steps. A transfer moves the hold with it.

**Where:** `modules/inventory/tool-repair.service.ts`, `tool_repairs`, `ADR-040`

### TOOL-09: What the Tools screens say

Each drawer's message answers the last press, and goes once anything changes (F12-1). Every figure shows its unit, in the table, the drawers, the count above the table and the messages, and figures in different units are never added together; every date reads as a day, the server's messages too.

- A check-out names its tools, each once however many lines it took: "Checked out 2 each of Bearing puller set and 1 each of Spirit level"; past three tools, "4 kinds of tool (6 each · 3 m)" (F12-2).
- A tool checked in damaged is said to be held for repair (F12-3).
- Check in is offered only for what can come back: not for a lost tool whose write-off is waiting (F12-4).
- The latest due date offered counts from the South African day the tool went out, as the server does (F12-5).
- A due date in a refusal reads "24 Jan 2027", never 2027-01-24 (F12-6); quantities read "2 each", every digit the API sends kept (F12-7).

**Where:** `frontend components/ToolLoanForms.tsx`, `frontend pages/Tools.tsx`, `frontend lib/toolLoans.ts`, `modules/inventory/tool-loan-terms.ts`, `shared/dates.ts`

**Tested by** (traced by hand): `frontend src/pages/ToolsFindings.test.tsx`, `tool-loans.real-http.test.ts`

## REC: Recipients

Who stock is issued to. Most are not users who sign in.

### REC-01: Recipient record

A recipient has a name, a type (Worker, Machine, Site, Contractor), notes and an active flag.

- Names are unique.
- Recipients are deactivated, not deleted, so issue history keeps the name.
- Recipients holding a PIN are never returned with its hash.
- Someone with tools out is deactivated only once that is confirmed: without confirmToolsOut the answer is 409 CONFLICT with details.confirm TOOLS_OUT and the tools, each with its unit, never added across units. The deactivation holds their row, as a check-out holds it, so no tool goes out while the count is read. Inactive, they stay listed while a tool is out.
- A worker or contractor with a PIN, trade or account is made a machine or site only once that is confirmed: without confirmDropPerson the answer is 409 CONFLICT with details.confirm DROP_PERSON and what goes (details.drops). The form says so first, and that changing back brings none of it back; when the server names more than the form knew, the form shows it and the next save confirms.

**Where:** `modules/operations/recipient.service.ts`, `modules/inventory/inventory.service.ts: checkRecipientActive`, `frontend pages/Recipients.tsx`

**Tested by** (traced by hand): `recipients-findings.real-http.test.ts`, `frontend src/pages/Recipients.test.tsx`

### REC-02: Who manages recipients

The store controller and Admin add and edit recipients and manage PINs. The Workshop Manager, who keeps the labour rates, sets a worker’s or contractor’s trade from the list and changes nothing else. Everyone signed in can see the list, except a client’s person, whom the client fence keeps from it.

**Where:** `modules/operations/recipient.routes.ts`, `frontend pages/Recipients.tsx: TradeDialog`

**Tested by** (traced by hand): `recipients-findings.real-http.test.ts`, `frontend src/pages/Recipients.test.tsx`

### REC-03: What each reader sees of a recipient

Each recipient carries the tools they still have out and how much is overdue, unit by unit, counted on the server as Tools counts them, for every reader. Whether a PIN is set or locked goes only to whoever issues, lends or keeps Recipients; its wrong tries, unlocks and when it was set or locked only to the store (manage:recipients). Links to Tools and Stock used are offered only to those who can open them.

**Where:** `modules/operations/recipient.service.ts: forViewer`, `modules/inventory/tool-loan.service.ts: toolsOutByRecipient`, `frontend pages/Recipients.tsx`

**Tested by** (traced by hand): `recipients-findings.real-http.test.ts`, `frontend src/pages/Recipients.test.tsx`

### REC-04: The list finds, keeps and marks

Search finds a name or the notes, such as an employee number. Search, Type and Show inactive are kept in the address. The notes sit under the name. A trade out of use on Labour rates is marked “No longer in use” in the list as in the form. The User account list offers only accounts not linked to another recipient, holding neither Admin nor Client and holding another role (GET /users/lookup?forRecipient); when editing, the account already linked to that recipient is listed too, whatever its roles and even if inactive, so the form shows what is saved. Linking an account checks the same rule (400).

**Where:** `modules/operations/recipient.service.ts: list`, `modules/identity/identity.service.ts: listForLookup`, `frontend pages/Recipients.tsx`

**Tested by** (traced by hand): `recipients-findings.real-http.test.ts`, `frontend src/pages/Recipients.test.tsx`

## PRJ: Projects and leftovers

The jobs Afrinov wins. Stock, orders and quotes all hang off the project number.

### PRJ-01: Project master record

A project has a project number (its key), name, code, status, manager (a user), client, start and end dates, description and notes.

- Number and name are required, and a name of spaces is refused on editing as on adding; end can't be before start.
- A second project with the same number is refused as that number, never as a code.
- The code is unique in any capitals (CGR and cgr clash), checked under one lock; a blank code is no code.
- Emptying an optional field (code, description, client, dates, notes, manager) on editing clears it.
- The manager is an active person, never a client's: the Admin's picker offers only those, keeping the manager a project already has.
- Statuses: Planning, Active, On hold, Completed, Cancelled, each shown in words on the Projects list and on the project's report page.
- No answer carries a manager's email: id and name only.
- The list's search, status and Active only are kept in the address; a closed status clears Active only, and a status the page doesn't know is ignored and said so, while the server refuses it.
- A refusal naming a field is shown once, beside that field, with no summary or toast repeating it; one naming none is shown once in the form.

**Where:** `modules/operations/project.service.ts`, `modules/operations/project.routes.ts`, `frontend pages/Projects.tsx`

**Tested by** (traced by hand): `projects-findings.real-http.test.ts`, `frontend src/pages/ProjectsFindings.test.tsx`

### PRJ-02: Who manages projects

Store controller, buyer, Sales and Admin add and edit projects. A project's own manager, or someone holding close:project, without manage:projects completes, cancels, reopens or archives that project, and through the API hands it on, and changes nothing else about it.

- On the screen only an Admin chooses the manager, as only an Admin reads the list of people; a manager without manage:projects is shown the details as fixed.
- Whether a change closes, reopens or hands it on, and who manages it, are read with the project's row held, so a close or handover committed meanwhile is seen.

**Where:** `shared/permissions.ts`, `modules/operations/project.service.ts (assertManagerOrEditor)`, `frontend pages/Projects.tsx`

**Tested by** (traced by hand): `projects-findings.real-http.test.ts`, `frontend src/pages/ProjectsFindings.test.tsx`

### PRJ-03: Closing a project only when clear

A project is completed or cancelled only with no open order, open RFQ, tool on loan, write-off of its stock waiting, or issue of its material waiting for approval. Completing it also needs every schedule done or cancelled and, for Quality, no plan still a draft, no NCR open and every clearance on the plan in force signed. Neither is allowed while a working day or job card with its work on it is undecided. Deleting archives it as Cancelled, except a completed project, which isn't archived.

- A check lists what stands in the way.
- The status decides active: Completed and Cancelled are inactive, held by a database check.
- Closing a project, or changing its manager, needs close:project or being its manager.
- Reopening a completed or cancelled project takes the same right and a reason, kept in its history.
- A completed project isn't archived, since archiving would record it as cancelled; its status is read with the row held.

**Where:** `modules/operations/project.service.ts (closingBlockers)`, `GET /projects/:projectNumber/closing-check`, `ADR-038`, `ADR-039`

**Tested by** (traced by hand): `projects-findings.real-http.test.ts`

### PRJ-04: Closed projects take nothing new

A completed or cancelled project gets no more issues, orders or new project material.

**Where:** `modules/inventory/inventory.service.ts:215`, `modules/procurement/procurement.service.ts:268`

### PRJ-05: Move a closed project's leftovers to Stores

Project material still in stock after a project closes is flagged until someone moves it. Each item becomes a Stores item in the category chosen, keeping its SKU, stock, locations, cost and history. Stock held for the project moves with its item as a pair of movements.

- Closing a project moves nothing by itself.
- Refused while the item is on an open order or RFQ, or holds stock for another project.
- Projects items with no project move the same way.

**Where:** `modules/inventory/project-leftovers.service.ts`

### PRJ-06: A project's orders on its page

A project's page shows its orders and what is still owed, without prices, to its manager, Admin and those who see project orders.

**Where:** `modules/operations/project-schedule.service.ts:810-890`

## SCH: Job tracking

Schedules of steps for a project, with a baseline, forecast and progress (ADR-032), phases, links between steps and a crew with planned hours (ADR-060, ADR-073). Replaces the workbook's job tracker and fixes its faults.

### SCH-01: Schedules and steps

A project has schedules, each with a name, a client due date, up to 60 steps and up to 10 other projects it also covers. A schedule can start from a step template set by Admin.

- Dates are YYYY-MM-DD between 2000 and 2100.

**Where:** `modules/operations/project-schedule.service.ts`, `modules/operations/project-schedule.rules.ts:12`

### SCH-02: Plan, start, finish

A schedule is Planning, then Active, then Done, or Cancelled.

- Starting needs steps, each with a planned start and end. It locks the baseline.
- Done needs every step done; a done schedule must be reopened before it changes.
- A cancelled schedule doesn't change and isn't repeated.

**Where:** `modules/operations/project-schedule.service.ts:500-545`

### SCH-03: Change a started plan only by re-plan

Once started, the baseline changes only through a re-plan with a reason. Steps added later need planned dates, and a started schedule keeps at least one step.

**Where:** `modules/operations/project-schedule.service.ts:586-733`

### SCH-04: Track each step

Each step has an assignee (an active user), expected dates, progress from 0 to 100, and actual start and end. Later steps can be moved together by a whole number of working days, from -260 to 260.

- An actual end means the step finished, so it goes with progress 100.
- Expected dates, progress and actuals only once the schedule has started.
- A step with a crew takes its progress only from approved job cards, once they start.

**Where:** `modules/operations/project-schedule.rules.ts`, `modules/operations/project-schedule.service.ts:672-690`

### SCH-05: Working days

Durations, lateness and shifts count working days: Monday to Friday, less closed days Admin lists (public holidays, shutdowns).

**Where:** `shared/working-days.ts`, `settings: projects.closedDays`

### SCH-06: Honest totals

Variance is measured by end date, not duration. Progress is weighted by each step's planned working days, a zero-day milestone counting as one. An actual date is never a forecast.

**Where:** `modules/operations/project-schedule.rules.ts`

### SCH-07: Repeat for next month

A schedule that went ahead can be copied forward as next month's.

**Where:** `POST /project-schedules/:id/next-month`

### SCH-08: Project board and My steps

The board shows every schedule being planned or under way, most at risk first: past the client's due date before late against plan, then most working days late, then soonest expected finish. It filters by manager or assignee. My steps lists the signed-in user's own steps.

**Where:** `modules/operations/project-schedule.service.ts:740-805`

### SCH-10: Phases, and steps that wait for others

A step has a phase, the steps that must finish first, and can wait for a purchase order. The system works its dates out from them, and moves the steps that follow when one is late.

- A circle of steps waiting for each other is refused.
- This works whether or not job cards have started.

**Where:** `modules/operations/schedule-plan.service.ts (settlePlan)`, `ADR-073`

### SCH-11: A crew with planned hours

Each step lists the workers and contractors who will do it, each with planned hours. Planned hours are effort, so a one-day step can hold two hours or, for four people, thirty-two.

- A crew member is an active worker or contractor with a trade.
- A finished step done again is given more hours with Rework.
- A step with time booked to it isn't removed.

**Where:** `modules/operations/project-schedule.service.ts (setCrew, rework)`, `ADR-060`

### SCH-09: Who changes schedules

Only the project's manager, or a holder of manage:project_schedule (Admin), changes a project's schedules. Everyone signed in can see them. Each change is audited with the schedule locked.

**Where:** `modules/operations/project-schedule.service.ts:311-313`

## SUP: Suppliers

Who Afrinov buys from.

### SUP-01: Supplier record

A supplier has a name, vendor code, contact name, email and phone, address, currency (ZAR, USD, EUR or GBP), payment terms, website, services, notes and an active flag.

- Name and vendor code are each unique.
- Payment terms are tidied to one spelling ("C.O.D" and "COD" become one).
- An address and notes keep their line breaks; other text is squashed to single spaces.
- A save that changes nothing writes nothing and logs no change.

**Where:** `modules/procurement/procurement.service.ts:60-220`, `modules/procurement/supplier-fields.ts`

### SUP-02: Who manages suppliers

Store controller (who may add the supplier of a delivery, ADR-018), buyer (Procurement) and Admin. Everyone else signed in reads them, except a client-only account, which the client fence refuses every supplier route.

**Where:** `shared/permissions.ts`, `shared/client-fence.ts`, `ADR-061`

### SUP-03: Inactive suppliers get nothing new

An inactive supplier can't be ordered from or asked on a new RFQ until reactivated, and a draft order with them can't be submitted: it waits. Orders already sent to them carry on, and a quote on an RFQ already sent can still be recorded.

**Where:** `modules/procurement/procurement.service.ts`, `modules/procurement/rfq.service.ts`, `ADR-038`

**Tested by** (traced by hand): `suppliers-findings.real-http.test.ts`

### SUP-04: A supplier's page shows what the reader may see

A supplier's page lists that supplier's orders of the kinds the reader sees (the store Stores orders, buyers and approvers project orders) and says which; whoever sees no orders gets no order figures, and Deliveries is shown only with view:reports. Ordered and received are totalled per unit, never across units. Whoever may edit suppliers is told how many orders of each kind are still open with them before deactivating, counts only.

**Where:** `modules/procurement/procurement.routes.ts`, `modules/procurement/procurement.service.ts`, `frontend pages/SupplierDetail.tsx`, `frontend pages/Suppliers.tsx`, `frontend components/SupplierForm.tsx`, `frontend lib/supplierOrders.ts`

**Tested by** (traced by hand): `suppliers-findings.real-http.test.ts`, `frontend src/pages/SupplierMaster.test.tsx`, `frontend src/lib/supplierOrders.test.ts`

## RFQ: Procurement requests for quotation

Buyers ask suppliers for prices before ordering, as on the RFQ sheet of the Manhours and Material workbook.

### RFQ-01: Raise a request for quotation

A buyer raises an RFQ for one project, with lines of catalogue items and quantities and the suppliers to ask.

- Stores stock isn't quoted here; the store orders it.
- Items and suppliers must be active.
- Numbered from the project: AFRI-02A-1325-02-01 for project AFRI-1325, RFQ-<project>- for others.
- The form is saved only by its button, and asks before a link or a closed tab loses what was typed; an error names the line by its number on screen.
- Someone who can't raise one is told to ask a buyer in Procurement.

**Where:** `modules/procurement/rfq.service.ts (generateRfqNumber, checkLines, checkSuppliers, create)`, `frontend pages/RfqForm.tsx`

### RFQ-02: Send, then only extend

An RFQ is Draft, Sent, Awarded or Cancelled. Once sent, only its closing date moves and suppliers who were missed can be added; nobody is taken off.

- The closing date is set when sent and can't be before the day it was sent.
- Sending needs at least one supplier.
- Cancelling needs a reason.

**Where:** `modules/procurement/rfq.service.ts:190-210,660-710`

### RFQ-03: Record each supplier's quote

For each supplier the buyer records the quote date, reference, valid-until date, lead time, currency, notes, line prices and any discount on a line, with the supplier's PDF, or that they declined.

- Quote date not in the future; valid-until not before it.
- At least one line priced, or marked declined.
- A line's discount is 0 to 100%, up to 4 decimal places, off the price quoted; a discount on a line with no price is refused on the form.
- The file must start as a PDF and be at most 10 MB.
- Marking a supplier as declined clears a quote recorded before; the screen says so before it is saved.

**Where:** `modules/procurement/rfq.service.ts`, `frontend components/RfqQuoteDialog.tsx`, `ADR-098`

### RFQ-04: Compare and award

The buyer compares quotes and awards the RFQ to one supplier, which creates a draft purchase order at their prices in the same transaction.

- The supplier must have quoted, in the currency they trade in now.
- Quotes are compared after their line discounts, and the order gets each price and its discount as quoted.
- The order's remarks name the quotation and the lead time quoted.
- A reason is required when the chosen quote has unpriced lines, has expired, or costs more than another complete quote: by net value within a currency, in rand before VAT across currencies.
- Rand values use today's exchange rates; a reason is also required when a missing rate means quotes can't be compared.
- A reason is required while another supplier asked has until the closing date to answer.
- Once its order is cancelled, an RFQ's quotes can be corrected and it can be awarded again, raising a new order.
- An RFQ with no project can't be awarded.

**Where:** `modules/procurement/rfq.service.ts (awardConcerns, award)`, `modules/procurement/po-pricing.ts (quotedLines)`, `ADR-097`, `ADR-098`

### RFQ-05: Recommend a quote for Sales

Procurement marks the quote it recommends on each RFQ. Sales prices the job from it unless it picks another.

**Where:** `PUT /rfqs/:id/recommended-quote`, `modules/sales/sales-rfq.service.ts`

### RFQ-06: Print the request

Each supplier's RFQ prints as a PDF with the instructions and return address Admin sets.

**Where:** `frontend lib/rfqDocument.ts`, `settings: purchaseOrders.rfqInstructions, rfqQuoteEmail`

### RFQ-07: Activity

Every change to an RFQ is written to the audit log and shown as its Activity.

**Where:** `GET /rfqs/:id/history`

## SRFQ: Sales requests for quotation

How Sales prices a job for the client, and the quotation that goes out once the Director approves the price. The "Costing: Sales Rep." step of the RFQ Process Flow (AFRI-03A-06-SOP-001).

### SRFQ-01: Price a job line by line

Sales raises a Sales RFQ for one project with one or more equipment lines. Each line is priced for one unit: labour hours by role at the labour rates, the material from one supplier's quote on each of the project's Procurement RFQs (Procurement's recommendation unless Sales picks another), allowances for material nobody has quoted yet, and other costs. Each line is marked up at its own markup or the job's, times its quantity; delivery is priced on its own.

- Each Procurement RFQ is counted on one line only.
- A line at quantity 0 is priced for the client to see, not charged; at least one line is charged to submit.

**Where:** `modules/sales/sales-rfq.service.ts`, `modules/sales/sales-costing.ts`

### SRFQ-02: Submit, approve, send back

Draft, Pending approval, Approved, or Cancelled. Only a draft is edited. Submitting fixes the figures (each quote's amount and the VAT rate), so the Director approves what Sales saw. The Director approves it, giving the quotation its reference and date, or sends it back to draft with a reason.

- Nobody approves one they raised or submitted.
- Every change is written to the audit log.

**Where:** `modules/sales/sales-rfq.service.ts`

### SRFQ-03: Who sees and manages them

Sales manages them; the Director approves them; Sales, the Procurement Manager, the Director, the CEO and Admin can see them. The Workshop Manager keeps the labour rates.

**Where:** `shared/permissions.ts`

### SRFQ-04: The quotation

Once approved, the quotation downloads as a PDF in the Northam Platinum layout: a row per equipment line with its details, Delivery only when charged, and the company's Notes followed by the quotation's own. Before approval it is marked as a draft.

**Where:** `frontend lib/salesQuotation.ts`

## PO: Purchase orders and approval

Orders to suppliers, in the layout of the AFRI-0000_x template, signed according to their value.

### PO-01: Two kinds of order

A project order is raised by Procurement for an open project and holds Projects material only. A Stores order is raised by the store with no project and holds Stores items only. Neither becomes the other.

- Each side sees only its own kind: Stores orders with order:stores_stock (or approve:stores_order to sign them), project orders with view:purchase_order.
- An order of the other side answers "not found", so nobody can learn which orders exist.

**Where:** `modules/inventory/material-section.ts:120-155`, `modules/procurement/procurement.service.ts:620-630`, `modules/procurement/procurement.routes.ts:170-225`

### PO-02: What an order holds

Supplier, currency, VAT rate, supplier contact and address, payment terms and milestone, settlement discount, shipping terms, whether penalties apply, delivery method, recipient, address, country and contact, Afrinov contact, expected delivery date and notes. Each line has an item, quantity, unit price, discount and delivery date.

- Lines keep the order they were entered in, whatever is changed on them later; an order from an award keeps the RFQ's.
- An order raised before lines were numbered (migration 130) with no RFQ keeps the order its lines were stored in then, as the order they were entered in was never kept.
- An order has one delivery date, in Expected delivery and on every line: changing it in any of them changes them all, later or earlier. Where dates differ, as on an order from before this rule, the latest is taken when the order is next edited.
- VAT defaults to 15% for rand suppliers and 0% for others; either can be changed.
- Delivery details default from settings.
- On the new-order form a line that was started but has no material or no quantity is named, and nothing is saved until it is completed or removed; an empty line is left out.
- A price starts at the item's unit cost on a rand order only: unit costs are in rand, so on an order in another currency it starts blank.
- On the new-order form only Save draft and Create & submit save the order; Enter in a field does neither.

**Where:** `prisma/schema.prisma: PurchaseOrder, PurchaseOrderLine`, `frontend pages/PurchaseOrderForm.tsx (unfinishedLine, startingPrice, orderDateOf)`, `modules/procurement/order-date.ts`, `ADR-099`

**Tested by** (traced by hand): `procurement.real-http.test.ts`, `purchase-order-line-order.real-http.test.ts`, `purchase-order-delivery-date.real-http.test.ts`, `frontend src/pages/PoFormSafety.test.tsx`

### PO-03: Order numbers

Orders are numbered AFRI-0001, AFRI-0002 and on, always after the highest AFRI number issued, starting from a first number Admin sets to follow on from the workbook.

**Where:** `modules/procurement/procurement.service.ts:1102-1119`

### PO-04: Money worked out one way

Per line: subtotal = unit price × (1 − discount) × quantity; VAT = subtotal × rate; net = subtotal + VAT. Each line is rounded to cents (half up) before the totals are summed. The discount in rand is the saving Procurement reports.

**Where:** `modules/procurement/po-pricing.ts`

### PO-05: Order lifecycle

Draft, Pending approval, Approved, Partly received, Received, Closed; or Cancelled.

- Submitting needs at least one line. With approval switched off, it approves at once.
- Cancelling is allowed from Draft, Pending approval or Approved, before anything is received, needs a reason, and can be switched off.
- Closing is from Partly received or Received; closing short needs a reason.
- Every change of status checks the status it expects, so two people acting at once get "updated by another user".

**Where:** `modules/procurement/procurement.service.ts:1-20,725-1055`

### PO-06: Who signs which order

By value in rand excluding VAT: a project order under R200 000 needs the Procurement Manager; at or above it, the Procurement Manager then the Director. A Stores order of any value needs the Procurement Manager.

- The CEO or Workshop Manager may sign either step of a project order in place of the usual signer; the Workshop Manager may sign a Stores order. The signature records a stand-in.
- Every line must be priced first.
- An order in another currency is converted at the rate locked when it was submitted; rates are dated, and one older than 30 days is called out. With no rate set, it can't be signed.
- Admin signs only by holding a signing role.
- The threshold and rates are settings.

**Where:** `modules/procurement/po-approval.ts`, `ADR-042`

### PO-07: Editing an order

Drafts and pending orders can be edited, and approved ones too unless Admin switches that off. Each change to an approved order makes a new revision (Rev 01).

- A change to a price, discount or VAT rate while signatures are being collected clears them.
- An approved order goes back for approval if its value rises, its VAT rate changes, it now needs a signature it lacks, or it loses a price. Lowering the value keeps the signatures.
- An unchanged save makes no revision and no log entry.

**Where:** `modules/procurement/procurement.service.ts:598-700`

### PO-08: Signatures cover where and when money goes

Changing an approved order's signed terms (project, payment terms, settlement discount, penalties, delivery address, shipping terms) sends it back for signing, as a price rise does.

**Where:** `modules/procurement/procurement.service.ts (SIGNED_TERMS)`, `ADR-039`

### PO-09: The small print is fixed at approval

Terms, the late delivery penalty (only where penalties apply), documentation, invoicing with the invoice address, code of conduct and VAT number come from settings and are copied onto the order when approved, so a later settings change doesn't alter what the supplier accepted.

**Where:** `modules/procurement/po-terms.ts`

### PO-10: Print the order

An order downloads as a PDF in the template's layout, stamped with its status and revision.

- Each line keeps its No. from one copy to the next.

**Where:** `frontend lib/poDocument.ts`, `prisma/schema.prisma: PurchaseOrderLine.lineNo`

### PO-11: Orders waiting for me

Signers see the orders waiting for their signature, and the Dashboard shows how many, and how many more wait on prices or someone else.

- The list of people who can sign the next step leaves out whoever raised the order and anyone who signed it.
- An Admin without a signing role sees how many orders wait for their signers instead, never that they wait for the Admin.

**Where:** `frontend pages/Dashboard.tsx`, `modules/procurement/po-approval.ts:165`

**Tested by** (traced by hand): `frontend src/pages/Dashboard.test.tsx`

### PO-12: Activity

Each order's changes, signatures, receipts and status changes are kept in its history.

**Where:** `GET /purchase-orders/:id/history`

### PO-13: An order filled in from what needs ordering

Order these on Stock status, or Order on an item, opens a new order with a line per item: what is short of Required Stock, less what signed orders still owe and what drafts and orders waiting to be signed already hold, at the item's unit cost (blank when the supplier is not paid in rand).

- A line already on a draft or an order waiting to be signed says which, and how much, so the same stock isn't ordered twice (F11-6).
- A line with nothing left to order is left blank.
- The supplier is filled in only when every item was last bought from the same one.

**Where:** `frontend pages/PurchaseOrderForm.tsx (openOrdersOf)`, `modules/reporting/reporting.service.ts (reorderQuantity)`

**Tested by** (traced by hand): `frontend src/pages/PoFromNeed.test.tsx`, `frontend src/pages/OrderStockFindings.test.tsx`, `frontend src/pages/PoFormSafety.test.tsx`

### PO-14: An order's page

The bar shows each step with who did it or who it waits on; the Summary, the list and the approve box show the quantities unit by unit; a refused action says what could not be done.

- The order's own steps (Draft, Pending approval, Closed) are the Buyer's on a project order and the Store Controller's on a Stores order (F11-2).
- Quantities in different units are never added together: "35 l · 28 pair", the unit in the ordinary font (F11-3, F11-4).
- A failure reads "Could not approve AFRI-0006" (F11-1); once the order was already decided or changed elsewhere closes the box and reads the order again (F11-5).
- The PDF's failure never shows a raw exception.

**Where:** `frontend pages/PurchaseOrderDetail.tsx`, `frontend lib/orderUnits.ts`, `frontend components/UnitTotals.tsx`

**Tested by** (traced by hand): `frontend src/pages/OrderStockFindings.test.tsx`, `frontend src/lib/orderUnits.test.ts`

### PO-15: Send an order back

Whoever an order is waiting on may send it back to a draft with what should change. Its signatures and locked exchange rate are cleared, and the order says who sent it back, when and why until it is submitted again; its Activity keeps it.

- Whoever raised it can't. While a price or exchange rate is missing, so nobody can sign, anyone who signs that kind of order can.
- A reason is required, and only an order waiting for approval goes back.
- With cancelling switched off, a draft that was approved before still can't be cancelled, and its page doesn't offer it.
- A signature and a send-back at the same moment take turns: one of them is refused.

**Where:** `modules/procurement/po-approval.ts (sendBackRefusal)`, `modules/procurement/procurement.service.ts (sendBack)`, `ADR-095`

**Tested by** (traced by hand): `purchase-order-send-back.real-http.test.ts`, `frontend src/pages/PoApproval.test.tsx`

### PO-16: Whoever changed an order does not sign it

Someone who changed an order's prices, discounts, VAT rate or signed terms since it was last approved can't sign it, whatever roles they hold. Another signer or a stand-in does.

- It counts in any status, a draft someone else submits too, and lasts through being sent back.
- Changing only remarks, contacts or dates doesn't count.
- Once others sign and approve the order it starts again. Submitting with approval switched off doesn't count: nobody signed.
- It isn't in their "Waiting for my approval", and they aren't named among who can sign.

**Where:** `modules/procurement/po-approval.ts (signRefusal)`, `modules/procurement/procurement.service.ts (update)`, `ADR-096`

**Tested by** (traced by hand): `purchase-order-changed-signer.real-http.test.ts`

## RPT: Reports, Dashboard and exports

Everyone with view:reports (every role except HR, Supervisor and a client's person) can read the stock reports, and only they are offered the Dashboard, Stock, Tools, the stock reports and Movements. Exports come from the same data as the screens.

### RPT-01: Stock status and re-order list

Each item's stock across all locations as a share of its Required Stock: Urgent below 20%, Warning below 40%, OK otherwise, Not set when it has no Required Stock. Views show items needing re-ordering, out of stock, short but on order, pending and overdue orders.

- The bands are settings.
- The re-order list downloads to Excel: still to order = Required Stock less on hand and on order, with unit price, value and last supplier.
- Admin can switch stock alerts off.

**Where:** `shared/inventory/stock-status.ts`, `modules/reporting/reorder-export.ts`

### RPT-02: Stock used

What the store used in a date range, by item, project, recipient and category, at the item's unit price (a closed month at the cost kept when it closed), downloadable in the workbook's "Used Stock Inventory" layout plus a sheet by project.

- Used = issued less returned. A reversed issue or return is left out with its reversal, so a correction in a later month doesn't show as negative use, unless the issue's month was closed before the reversal: then the closed month keeps it and the reversal counts as a correction in its own period, valued at the closed month's kept cost.
- A value is used × unit cost excluding VAT, a closed month at the cost kept when it closed; an item valued at more than one cost shows the range.
- An item with any movement in the range that has no cost (no price now and none kept for a closed month) adds nothing to a value, and each total says how many it leaves out.
- Items used counts only items with use above zero; a negative Used means more came back than went out in the period, returned from issues before it.
- Project, person and category are kept in the address with the dates.
- An unknown project or person is refused as not found, not shown as no use.
- A download is named by its period, project, person and category, and the workbook shows South African times and the category's name.
- Someone without reports:view is told so instead of seeing the page.
- Tracked consumables also show used up, broken and still out.

**Where:** `modules/reporting/consumption.service.ts`, `modules/reporting/consumption-export.ts`, `modules/reporting/reporting.routes.ts`, `frontend pages/Consumption.tsx`

**Tested by** (traced by hand): `frontend src/pages/ConsumptionFindings.test.tsx`, `consumption.real-http.test.ts`

### RPT-03: Stock report for management

For a month, week or any range of days: per category, stock on hand, value, share of Required Stock, re-order quantity and urgency, and stock used. Downloads in the stock workbook's own layout.

- Days and months are South African (UTC+2 all year).
- Stock is rebuilt from the ledger as it stood at the end of the range.
- An Admin closes a month that is over, after confirming: its report is kept with every unit cost then, and a closed month is valued at those costs. Reopening needs a reason. A month closed meanwhile by someone else reloads as closed instead of offering Close again.
- A live range over closed months says its stock used in them is at their kept costs; the page lists every closed month, newest first, each opening its kept report, and says when that list fails to load.
- An item without a price adds nothing to a value, and each category's and the total's values say how many they leave out, on the page and in both downloads; tools on loan count towards Required Stock but not in stock or value, and the report says so.
- A past period shows each project's status at its end, and today's beside it when that has changed.
- The PDF gives % In Stock as a percentage and says when its figures were kept; both downloads give each item's quantities in its unit (the on-loan count in the tools' unit when they share one), and both date a close by its South African day.
- A month closed before units and these counts were reported keeps its report as it was, without them, until it is reopened and closed again.
- Someone without reports:view is told so instead of seeing the page.
- A range that hasn't started yet is refused.

**Where:** `modules/reporting/month-end.service.ts`, `modules/reporting/month-close.service.ts`, `modules/reporting/month-end-export.ts`, `shared/dates.ts`, `frontend pages/MonthEnd.tsx`, `ADR-041`

**Tested by** (traced by hand): `frontend src/pages/MonthEnd.test.tsx`, `frontend src/api/exportMonthEnd.test.ts`, `frontend src/lib/saFormat.test.ts`, `month-end.real-http.test.ts`

### RPT-04: Procurement savings

For each Procurement RFQ line sent in a period: every supplier's price and the order's, both before line discounts, the order's discount, and the difference from the lowest quote. Downloads as Excel and PDF.

- Excluding VAT. Only rand is compared and totalled: a quote or order in another currency is still shown, with its code, but left out of the comparison and the totals. A line whose quotes are all in another currency, or whose order is, says so in a note; one with rand quotes too is compared at its lowest rand quote.
- An order not approved yet (a draft, or waiting for approval) is shown and marked, but not compared.
- Every total adds up the compared lines only, and the total row says how many, so the lowest quotes less the orders is the difference.
- At most 2 000 lines at once. A period that hasn't started, or a project that doesn't exist, is refused.
- Only for those who see purchase orders, as the RFQs it links to; anyone else is told their role can't see it. Sales has no column and no access: a Sales RFQ takes its material from the same quotes.
- Downloads write dates out and the PDF's time is South African; an order in another currency keeps its code in Excel, as on the page.

**Where:** `modules/reporting/procurement-savings.service.ts`

**Tested by** (traced by hand): `frontend src/pages/ProcurementSavings.test.tsx`, `frontend src/mock/mockRfq.test.ts`, `sales-rfqs.real-http.test.ts`

### RPT-05: Dashboard

Stock health, stock value by category and by location, current exceptions and inventory items, plus cards shown to whom they concern: orders waiting for my signature, tools overdue or needing a decision, write-offs waiting and sent back, issues to approve, unconfirmed and disputed slips, slips issued to oneself, Data to check, Admins, Backups and Stock check.

- Refresh reads every card again, the waiting ones included, and the receipt confirmation setting that decides whether slips are counted.
- Someone without view:reports is told the page is not for their role, and nothing is read.

**Where:** `frontend pages/Dashboard.tsx`

**Tested by** (traced by hand): `frontend src/pages/Dashboard.test.tsx`

### RPT-06: Other report endpoints

**Status:** partial

Current stock, stock value, low stock, movement history, project consumption, and an inventory report with Excel and PDF export built from the same query.

*Note:* The inventory report page now redirects to the Dashboard, and movement history and project consumption have no screen; the endpoints are live.

**Where:** `modules/reporting/reporting.routes.ts`, `modules/reporting/report-export.ts`

### RPT-07: The Stock page

Stock lists the Stores stock line by line (an item at a location), with search, category, status and room filters, sorted by SKU or by name, location, on hand or status as picked, 100 lines at a time with a button for the rest.

- The filters and the order are kept in the address, so a link opens the same view.
- Required shows a dash where none is set.
- With stock alerts off, the Status filter offers only what can match and says why.
- Someone without view:reports is told the page is not for their role, and nothing is read.

**Where:** `frontend pages/Stock.tsx`

**Tested by** (traced by hand): `frontend src/pages/Stock.test.tsx`

### RPT-08: Stock status reads as what it is

Stock status writes every quantity with its unit and every percentage with a decimal comma, shows orders waiting for approval beside what is on order, and dates deliveries by the South African day.

- Each quantity (on hand, on loan, where, on order, required, re-order) shows its unit, in the text font, apart from the figure, so a litre never reads as a 1 (F13-1, F13-2).
- Percentages use the decimal comma, on the page and in the PDF (F13-3).
- A Stores order waiting for approval is shown as waiting, with how much it holds; it is not taken off the re-order quantity (F13-4).
- Order numbers, and links to them, go to whoever orders or signs Stores orders; others read An order (F13-5).
- The status cards count what the category and search leave; Show picks among those (F13-6).
- Search matches words: each word typed starts a word of the item, code or location, and a single letter or digit is a whole word (F13-7).
- Someone without the reports permission is told so and nothing is read (F13-8).
- The last delivery, the re-order list file name and its Generated time follow South African time (F13-9).
- The badge names tools on loan, which its percentage counts (F13-10).

**Where:** `frontend pages/StockStatus.tsx`, `frontend lib/wordSearch.ts`, `modules/reporting/reporting.service.ts (awaitingOrders)`, `modules/reporting/reporting.routes.ts (forViewer)`, `modules/reporting/reorder-export.ts`

**Tested by** (traced by hand): `frontend src/pages/StockStatusFindings.test.tsx`, `stock-on-order.real-http.test.ts`

## PC: Project Control

A job measured against what Sales sold it for: its budget, its hours, its spend, overtime and the workshop's capacity (ADR-060).

### PC-01: The client’s order becomes the budget

Once the client orders, the approved Sales RFQ is accepted as the project's budget with the client's order number: its cost by kind (excl. VAT and markup) and the hours each trade is allowed, frozen. The quotation total is the revenue.

- One current budget per project, held by a partial unique index; replaced only with a reason, and the old one is kept.
- A current budget's quotation can't be cancelled.
- Sales, the Director or Admin accepts.

**Where:** `modules/project-control/budget.service.ts`, `ADR-060`

### PC-02: A working day per person

A person's day is their clock-in, clock-out and what each stretch went on: a step of a job under way, or a workshop activity. It is Draft, Submitted, then Approved, or Returned with a reason. An approved day found wrong is reopened with a reason.

- One day per person and date; stretches lie inside the clock times and never overlap; a shift lasts at most 24 hours.
- Only approved time counts as booked; returned time counts nowhere.
- Every step of a day is kept.

**Where:** `modules/project-control/timesheet.service.ts`, `ADR-060`

### PC-03: Overtime by the minute

Each minute of a day is ordinary time or overtime by the rules in Settings → Projects: before the ordinary start or from the overtime start on a weekday, and all of Saturday, Sunday and public holidays, each at its own multiplier.

- Times are never rounded; a minute is judged by the South African day it falls in.
- More than the daily or weekly limit is flagged to the approver, not refused.
- An approved day keeps the rules it was approved with.

**Where:** `modules/project-control/time-rules.ts`

### PC-04: Hours, spend and material against the budget

The project page, the project report (on screen, Excel, PDF), the board and Project control show a job's hours by trade and step against the allowance, spend against budget, forecast cost, material and warning signals.

- Labour is priced at the trade's rate and overtime multiplier; material is the project's order lines received and still owed.
- Forecast hours and cost are booked plus not approved plus left, where left is what each person last said is still needed on their job card; a sent card counts as not approved, costed as approving it would (PR #241).
- Hours of someone with no trade are listed under No trade, at no cost and against no allowance (PR #242).
- Other costs and delivery are shown at budget and marked not tracked: supplier invoices aren't recorded.

**Where:** `modules/project-control/control.service.ts`, `frontend pages/ProjectReport.tsx`, `frontend pages/ProjectControl.tsx`

### PC-05: Rand only for those who may see it

Budget, spend and forecast in rand go only to holders of view:project_budget (Director, CEO, Admin) or the project's own manager; revenue and margin also need view:sales_rfq. Everyone else sees hours and quantities.

- The server leaves the figures out; the screen doesn't hide them.

**Where:** `modules/project-control/control.service.ts (controlViewer)`

### PC-06: Capacity

Capacity shows each person's and trade's load in a month against working days times the hours in a working day, and whether a quotation not yet won would fit. Sent job cards count in the load (PR #241).

**Where:** `modules/project-control/control.service.ts (CapacityService)`, `GET /capacity`

### PC-07: Workshop activities and at-risk jobs

Time not on a job goes on a workshop activity, a list the Workshop Manager and Director keep. A project's manager may mark a schedule at risk, with a reason.

**Where:** `modules/project-control/work-activity.service.ts`, `PUT /project-schedules/:id/at-risk`

## JC: Job cards and timesheets

Each morning the plan gives every worker a card of what to do. They fill in the hours, the Workshop Manager or Director approves, and the plan moves (ADR-073). Off until Admin sets the day job cards start (projects.jobCardsFrom).

### JC-01: A card each working morning

When the ordinary day starts, every active worker and contractor with a trade gets a card with the steps the plan gives them and the hours planned. It shows the time unallocated (JC-09), or that they are overbooked.

- Nobody marked on leave, sick or absent gets one.
- Work given to someone after their card went out joins today's card while it is still open: at once when a crew is saved or rework added, otherwise on the five-minute job. What is on a card is never changed or removed (PR #243).
- The check runs every five minutes, and makes good up to seven days missed while the server was off.

**Where:** `modules/project-control/job-card.job.ts`, `modules/project-control/job-card.rules.ts`, `ADR-073`

### JC-02: Only its own person fills it in

The worker signs in, on a phone or otherwise, and enters hours on each job and whether it is finished. They send it, and can take it back until it is decided.

- Only a project's manager or an Admin gives out work; a worker can't add or remove work on their own card (PR #244, ADR-074).
- A card with nothing on it can be sent; its hours are unallocated.
- A job needs a reason only if it took longer than planned, from the first minute over; a day that runs past midnight or the overtime hours needs one reason of its own, why the day ran late (PR #246).
- From the day job cards start, no hours are recorded without a card (409).
- A worker's account is linked to their name on Recipients.
- Hours left give the percentage done; it is never typed.
- Saving is retry-safe.

**Where:** `modules/project-control/job-card.service.ts`, `frontend pages/JobCards.tsx`

### JC-03: Weekends and closed days

There is no card in the morning on a weekend or closed day. The project's manager gives out weekend or holiday work on the project page: a day and the hours of people on a step's crew. Their cards go out when that day begins, and are approved like any other.

**Where:** `modules/project-control/job-card.service.ts (setDayOffWork, giveOutDayOffWork)`, `PUT /project-steps/:id/day-off-work`, `day_off_work`, `ADR-074`

### JC-04: Approve, send back, reopen

The Workshop Manager or the Director approves a sent card, or sends it back with a reason. Approving posts the person's working day and moves the plan.

- Never their own card, or one they filled in or sent.
- An approved or closed card changes only by being reopened.
- There is no outright rejection: a wrong card is sent back, put right and sent again.

**Where:** `modules/project-control/job-card.service.ts (postJobCardDay)`, `ADR-073`

### JC-05: A cut-off

A card not sent by its cut-off closes at zero hours: a time on the next working day set in Settings → Projects, 06:00 to 24:00 (24:00 unless changed). Cards already out keep their deadline. The Workshop Manager or Director may reopen it.

**Where:** `modules/project-control/job-card.job.ts`, `settings: projects.jobCardCutOff`

### JC-06: Clock times and absences

HR loads the clocking system's Excel file or types the clock times, and marks who is on leave, sick or absent.

- A sent timesheet that books more hours than the clock times hold less lunch goes back to its person.
- A time is typed as 0700, 700, 7:00 or 07:00; anything else is refused in words (PR #247).
- A clock-out before the clock-in is never taken as the next morning's: it needs night set, on screen or in the file.
- No hours are approved without HR's clock times, and HR's times can't change while a card or day using them is approved.

**Where:** `PUT /clock-times/:date`, `PUT /absences`, `ADR-073`

### JC-07: Hours for pay

Each person's hours for pay come from the clock times less lunch, split into ordinary time and overtime, whatever was booked to jobs. Clocking in early on a weekday isn't paid unless approved work began then.

- When lunch starts and how long it is are settings (12:00, 60 minutes). Lunch comes off only as far as someone was at work through it.
- A change applies to days not yet approved.

**Where:** `modules/project-control/time-rules.ts (paidSplit)`, `settings: projects.lunchFrom, projects.lunchMinutes`

### JC-08: Every timesheet, and who is busy

Timesheets lists a period's timesheets by where each stands (approved, waiting, sent back, not sent, closed at zero), 100 at a time on screen, and all of them in Excel with pay hours on their own sheet. Who is busy shows booked and unallocated hours. A day's cards print as PDF, and a schedule lists why jobs ran late.

**Where:** `modules/project-control/timesheet-report.ts`, `modules/project-control/job-card.reports.ts`, `GET /job-cards/timesheets/export`

### JC-09: Unallocated: one name, one sum

A card's unallocated time is the hours clocked, less lunch, less the hours worked on it. It is marked provisional until the card is sent (the hours planned stand in for those worked) and HR's clock times are in (the standard day stands in for those clocked). Over or under plan is shown beside it and never added to it.

- Worked out only in cardTotals on the server, never on the screen; a day without a card in the timesheet report.
- A card closed at zero shows the hours really clocked as unallocated.

**Where:** `modules/project-control/job-card.rules.ts (cardTotals)`, `modules/project-control/timesheet-report.ts`, `ADR-074`

### JC-10: Days without a card wait for HR too

A day recorded without a job card is approved only once HR's clock times are in with a clock-out, and only while its hours fit inside them less lunch. HR's times are kept as the day's when it is approved.

- To approve says why a day waits; send back still works.
- Someone who has left is listed on Clock times for a day recorded for them.

**Where:** `modules/project-control/timesheet.service.ts (dayHoldUp)`, `POST /timesheets/:id/approve`

### JC-11: The server decides whose work a person sees

Who is busy, everyone's days and timesheets go to those who see the workload (Supervisor, Workshop Manager, Director, CEO, Timekeeper, Admin). A project's manager, while one of theirs is open, sees who is busy without clock times or overtime. Anyone else with a job card sees only their own week, whoever they ask for; a client's person is refused.

- One answer, workloadScope, used by every route that returns people's work.
- A crew's names and hours go only to those who see who is busy, whoever plans the project, and the person themselves; others see how many people and the total.
- The Supervisor only reads: approving, giving out work, recording time and loading clock times are refused.

**Where:** `modules/project-control/workload-scope.ts`, `GET /job-cards/workload`, `ADR-074`

### JC-12: The week ahead

Who is busy and My week show the days to come: what the plan gives each person each day, marked provisional. The Director's Job cards page opens on the week ahead.

- One rule, dayWork, gives a day's work for the morning's cards and for days to come; each day's hours come off what is left, so the same hours are never shown twice.
- Days to come are worked out afresh each time, up to 184 days ahead, and nothing is written.

**Where:** `modules/project-control/job-card.rules.ts (dayWork)`, `modules/project-control/plan-ahead.ts`, `ADR-074`

### JC-13: Job cards for any dates

Everyone, Timesheets and Who is busy share one choice of dates: a day, a week (Monday to Sunday), a month or a custom range of up to 184 days. A person's name opens their week, and a day of it their card.

- A range adds up its days: each person's day is read once as a small row, then cardTotals and paidSplit work out the hours, so the lunch, overtime and kept rules have one home.
- Settings → Projects, days a week shows: all seven or Monday to Friday; hours on a hidden day still count in every total.

**Where:** `modules/project-control/day-figures.ts`, `settings: projects.weekDays`, `ADR-074`

## QC: Quality Control

Each project's quality file: the plan that says what is checked at each step, the records that prove it, and the data pack the client receives (ADR-049 to ADR-059, ADR-061 to ADR-072). The plan, the index, concessions, requests for inspection and inspection reports are signed on screen; the Certificate of Conformance and a pressure test's release are still signed on paper and scanned. Nothing here moves stock. Built; the pilot on live projects has not started.

### QC-01: A Quality Control Plan per project

A project's plan lists stages and steps, each with its verification document, whether it goes in the data book, and how the Workshop (A), Quality (B) and the client (C) take part: H, W, R, V, S or C. It is drafted from the current template by the Quality Engineer or the Workshop Manager.

- The template is code (qcp-template.ts), so a change to it is reviewed.
- One draft and one approved plan per project, held by partial unique indexes.
- Every change takes the project's row FOR UPDATE first.

**Where:** `modules/quality/quality-plan.service.ts`, `modules/quality/qcp-template.ts`, `ADR-049`

### QC-02: Approved by the Workshop Manager

The Workshop Manager, or the Director standing in, approves a draft or sends it back with a note on what to change. A plan can't be approved while a step says nothing about how Workshop or Quality takes part.

- Admin approves only by holding one of those roles.

**Where:** `modules/quality/quality-plan.service.ts (QUALITY_APPROVER_ROLES)`, `ADR-055`

### QC-03: Signed in the system, column by column

Each step of the plan in force is cleared as the work goes: A by the Workshop Manager, B by the Quality Engineer, C by the client's person, each only where the column has a check. A signer may add a remark; a clearance given by mistake is taken back by whoever gave it.

- Columns B and C of a step wait while a request for inspection of it is open; otherwise hold points aren't enforced.
- The plan prints in Afrinov's layout with initials, names, dates and "Signed off in system".

**Where:** `modules/quality/quality-sign-offs.ts`, `modules/quality/qcp-pdf.ts`, `quality_plan_sign_offs`, `ADR-061`, `ADR-066`

### QC-04: Changed only by revision

An approved plan is never edited. A revision, with a reason, is a draft beside the plan in force and supersedes it once approved; the records follow their steps (same stage and description, in order).

**Where:** `modules/quality/quality-plan.service.ts (revise)`, `ADR-049`, `ADR-056`

### QC-05: Quality records

NCRs, concessions, technical queries, Certificates of Conformance, documents, requests for inspection, Dimensional Inspection Reports and pressure tests, each with its form's fields, the step it concerns, the index item it is filed under, its files and every step it went through.

- NCR: Open, Corrected, Closed by the Quality Engineer only when effective and the originator satisfied, else back to Open.
- Concession: raised by a Quality Engineer and approved on screen row by row, then released by the Workshop Manager; or rejected with reasons (ADR-062, ADR-069).
- Technical query: answered and closed by the Quality Engineer.
- COC: issued by the Quality Engineer against the approved plan, one for each scope if needed (ADR-068).
- Any record may be withdrawn with a reason: by whoever raised it while open, by the Quality Engineer at any time.
- Each kind's statuses are held by a CHECK.

**Where:** `modules/quality/quality-record.service.ts`, `ADR-051`, `ADR-054`

### QC-06: Files

Record files and signed copies are PDF, JPEG or PNG of at most 10 MB, recognised by their first bytes, stored in the database and served as downloads. A concession isn't edited once anyone approves it, nor an inspection report once submitted unless it is sent back.

**Where:** `modules/quality/quality-record.service.ts (sniffType)`, `modules/quality/quality.routes.ts`

### QC-07: The data pack index

Each project's index is drafted from the built-in default, edited for the job, and signed off on screen: by Quality, which locks it, then by the Workshop Manager or Director, a different person. Each sign-off keeps a fingerprint of the items.

- The Workshop may send it back with what to change.
- A stamped scan may still be uploaded for a client who asks.
- A change after signing is a revision.

**Where:** `modules/quality/data-pack-index.service.ts`, `data_pack_index_sign_offs`, `ADR-053`, `ADR-071`

### QC-08: The data pack, generated and approved

The Quality Engineer generates each version as one PDF from the signed index, the plan in force and the records, and approves the latest one only with no gaps, from the signed index, with nothing changed since. Gaps are listed before generating.

- The pack is generated, never uploaded.
- A record's step, and a pack's plan and index, belong to its own project (constraint triggers, migration 87).

**Where:** `modules/quality/data-pack.service.ts`, `modules/quality/data-pack-pdf.ts`, `ADR-052`

### QC-09: Who sees and does what

view:quality: Quality Engineer, Workshop Manager, Director, CEO and Admin; a project's own manager sees its plan without it, and a client's person sees the plans they were given. manage:quality (Quality Engineer) drafts, revises, records, indexes, generates and approves packs; contribute:quality (Workshop Manager) drafts plans and raises records.

- The service also checks the role for each sign-off and record action.

**Where:** `shared/permissions.ts`, `modules/quality/quality.routes.ts`

### QC-10: A project isn't closed with its quality file open

A project is completed only with no plan still a draft, no NCR open and every clearance on the plan in force signed.

**Where:** `modules/operations/project.service.ts (closingBlockers)`, `ADR-051`, `ADR-061`

### QC-11: Requests for inspection

The Workshop Manager or a Quality Engineer asks for an inspection of a step: the items, the kinds of inspection and a date at least 48 hours ahead. It closes by itself once every report it asks for is closed.

- Printed with the name and role of whoever asked. Not in the data pack.

**Where:** `modules/quality/quality-record.service.ts`, `ADR-063`, `ADR-070`

### QC-12: Inspection reports measured on screen

The Quality Engineer prepares a Dimensional Inspection Report from a request and enters readings, each In or Out against its tolerance, else Pass or Fail. Submitting rejects a part with any row out and raises its NCR.

- An internal report is reviewed by a Quality Engineer and approved by the Workshop Manager; an external one is done on submission.

**Where:** `modules/quality/inspection-readings.ts`, `ADR-064`

### QC-13: Pressure tests

A request that ticks Pressure test takes a test sheet per item: a single or double acting cylinder, or a mechanical seal. Any pressure drop fails a cylinder and any leak a seal, and raises an NCR.

- Each submission is an attempt; a failed item is tested again alone, and every attempt is printed.
- It closes when the Workshop supervisor's signed release is uploaded, once every item has passed.

**Where:** `modules/quality/cylinder-test.ts`, `ADR-065`, `ADR-067`, `ADR-072`

## SET: Settings

Typed configuration that Admin changes on the Settings page. The full list, with what each one does, is in the Settings table below.

### SET-01: Only Admin changes settings

Settings need manage:settings. Every signed-in user can read them.

**Where:** `modules/settings/settings.routes.ts`

### SET-02: Typed and checked

Each setting has a type (text, number, yes/no, choice) and its own limits. Unknown keys are refused. "Reset to defaults" resets one section, after showing what would change.

**Where:** `modules/settings/settings.service.ts`, `GET /settings/reset-preview`, `ADR-039`

### SET-03: Every change is recorded

Each change writes an audit entry, shown under Settings → Change history.

**Where:** `modules/settings/settings.service.ts`

### SET-04: Every setting has an effect

A setting on the page does what it says; one that nothing reads is retired, not shown. The session timeout signs out an idle screen (AUTH-12), and the default unit of measure is the unit a new material starts on.

- The default unit is a unit on the list: Settings offers the units in use, and the server saves only an active listed unit, under its code ("KG" is kg).
- Retired on 11 Nov 2026, as nothing read them: the system description, date and time formats, rows per page and the three notification switches. Settings has no Notifications section; its old address opens General.

**Where:** `modules/settings/settings.service.ts`, `frontend components/MaterialForm.tsx`, `prisma/migrations/20260101000054_retire_unread_settings`, `ADR-035`

## AUD: Audit trail

A record of who changed what, outside the stock ledger.

### AUD-01: Changes are logged with before and after

Changes to users, items, locations, suppliers, projects, recipients, schedules, budgets, working days, job cards, orders, RFQs, Sales RFQs, settings, imports, data exceptions, and quality plans, records, indexes and packs write an audit entry with the actor, action, record, and the values before and after.

- The entry is written in the same transaction as the change, so a change can't commit without it.
- Only what changed is logged.
- Adjustment requests and quality records also keep each step in their own history table, only ever added to.

**Where:** `prisma/schema.prisma: AuditLogEntry`, `modules/identity/identity.service.ts`, `modules/quality/*.service.ts`

### AUD-02: Who reads the log

view:audit_log: store controller and Admin, through Movements → Other changes and the raw log.

**Where:** `modules/audit/audit.routes.ts`

## MIG: Go-live import from the workbook

Operator scripts that load the stock workbook once, after the go-live count.

### MIG-01: Read and check the workbook

A dry run reads the four Main sheets, four Summary sheets and the Tools register, and reports every doubt as an error (can't load) or a review item (loads with a default). Nothing is fixed silently.

**Where:** `modules/migration/workbook-reader.ts`, `modules/migration/workbook-analysis.ts`, `modules/migration/workbook-report.ts`

### MIG-02: Review files

The first dry run writes mapping.xlsx (each row's new SKU and unit, each location spelling's platform location) and master-data.xlsx (projects, recipients, suppliers) with suggestions. Later runs read them back.

- Rows match by category, old Product ID, name and location, not row number, so tidying the workbook doesn't unhook the mapping.
- New SKUs are a category prefix and a four-digit number.

**Where:** `modules/migration/mapping.ts`, `modules/migration/master-data.ts`

### MIG-03: Import once, all or nothing

The import loads projects, recipients, suppliers, locations, items and one dated "Opening balance" receipt per item and location in one transaction.

- Refused if opening balances were imported before, if the date is in the future, if blocking problems remain, or if any SKU or serial number already exists.
- Existing projects, recipients and suppliers are left as they are.

**Where:** `modules/migration/opening-balance.service.ts`

### MIG-04: Reconcile after import

Per category, the item count, units and rand value of the opening balances are compared with the plan, listing every item that differs.

**Where:** `modules/migration/reconciliation.ts`

### MIG-05: Import the vendor list

Suppliers from the purchase order template's vendor sheet are loaded; an existing supplier only has empty fields filled.

**Where:** `modules/migration/vendor-list.ts`, `npm run import:suppliers`

### MIG-06: The mapping follows a changed workbook

When the workbook has changed since the mapping file was made, the dry run brings the mapping up to date: a row whose Product ID or spelling changed keeps its SKU, new rows get the next SKU, a length or tin held in part gets m, l or kg from a size in its name, items with no location go to "To be placed". It keeps the earlier file and marks every change for review.

- A repeated material row with the same figures is counted once, with both Product IDs kept; repeats that differ still block.

**Where:** `modules/migration/mapping-refresh.ts`

### MIG-07: What the workbook taught is kept

The import keeps, in its one transaction, each item's Product IDs (CAT-13), each spelling of a place (LOC-06), packs (CAT-12: workbook counts multiplied by the pack size and prices divided by it), and every default it applied as a data exception.

**Where:** `modules/migration/opening-balance.service.ts`, `modules/migration/data-exceptions.ts`, `ADR-048`

### MIG-08: Data to check

The store controller works through the defaults the import took on the Data to check page: grouped by kind with what to do, where each was in the workbook when known, and a link to the screen that puts it right when it names an item or place. Each is closed once, as Confirmed or Fixed, with an optional note; who and when are kept, and a Dashboard card counts the open ones.

- Kept: negative stock, stock that doesn't add up, missing and conflicting prices, a name in two categories, a tool uncounted or checked out, a merged repeat, "To be placed", a mapping row changed, an SKU joining different names, a rack with no room, a name not on the lists. Not kept: Required Stock left blank.
- A second close, even at the same moment, is refused (409).
- Rows are never deleted.

**Where:** `modules/data-exceptions/data-exception.service.ts`, `frontend pages/DataToCheck.tsx`, `ADR-048`

## Non-functional requirements

### Security

| ID | Requirement | Where |
|---|---|---|
| NFR-SEC-01 | The server refuses to start without DATABASE_URL and JWT_SECRET. In production a known insecure secret, or one under 32 bytes, is rejected. | shared/config.ts |
| NFR-SEC-02 | Cross-origin requests are allowed only from configured origins (or a fixed local list in development). The request origin is never reflected back. | shared/config.ts:109-130 |
| NFR-SEC-03 | Security headers (Helmet) are set on every response. | server.ts:100 |
| NFR-SEC-04 | Request bodies are limited to 1 MB, except quote PDFs and quality files (10 MB, checked for who is sending before the body is read) and receipt images (signature 200 KB, photo 5 MB). | server.ts, rfq.routes.ts, quality.routes.ts, receipt-confirmation.service.ts |
| NFR-SEC-05 | Passwords and counter PINs are stored only as bcrypt hashes. A PIN hash never leaves the server. | identity.service.ts, recipient-pin.ts |
| NFR-SEC-06 | No error shows a raw exception, database or driver message. The frontend replaces any non-domain server message at the boundary. | shared/errors.ts, frontend api/client.ts |
| NFR-SEC-07 | The demo sign-in and the browser-only mock API are refused in production builds. | frontend config/buildGuard.ts |
| NFR-SEC-08 | CI scans for secrets (gitleaks), audits production dependencies, runs CodeQL, and refuses spreadsheets in the repository, which is public. | .github/workflows/security-ci.yml, codeql.yml |
| NFR-SEC-09 | A sign-in ends after the idle time in security.sessionTimeoutMinutes, checked by the server on every request, in any case 12 hours after it began, and at once on sign-out or a password change. | identity/session-policy.ts, identity/session.ts, server.ts |
| NFR-SEC-10 | In production the server refuses to start with CORS_ALLOW_ANY=true (SEC-04). | shared/config.ts |
| NFR-SEC-12 | A client's person is refused every route that isn't on a short list, and on those sees only the projects they were given. | shared/client-fence.ts |
| NFR-SEC-13 | Every route but sign-in and the two health checks checks sign-in in its own hooks; every route allowed a body over 1 MB checks it before the body is read, so a request not signed in is held to 1 MB (QA-03). | server.ts, integration/body-before-sign-in.real-http.test.ts |
| NFR-SEC-14 | A path parameter is decoded once, by the framework. The client fence reads the raw path and decodes it once; a malformed escape is refused (QA-02). | shared/client-fence.ts, AGENTS.md |
| NFR-SEC-11 | Quality files are read only by those who see quality or manage that project, decided before the file is read. | modules/quality/quality.routes.ts |

### Reliability and data integrity

| ID | Requirement | Where |
|---|---|---|
| NFR-REL-11 | An interactive transaction has 15 seconds unless its call sets its own (TRANSACTION_TIMEOUT_MS), so a stock write that waits for its balance lock or a slow database still posts; a call that sets its own never sets less (QA-09). | shared/db.ts, integration/transaction-waits.real-http.test.ts |
| NFR-REL-01 | Every stock movement and order change is all or nothing in one database transaction. | shared/tx.ts |
| NFR-REL-02 | Stock forms are safe to retry. The screen mints one Idempotency-Key per submission and reuses it on retry; the server stores it in the same transaction as the movement and replays the first answer. The same key with a different body, or on a different record, is a conflict. | shared/idempotency.ts, frontend lib/idempotency.ts |
| NFR-REL-03 | A write is never retried automatically. A write that timed out or dropped is shown as "outcome unknown": check the record, then retry. | AGENTS.md, frontend api/client.ts |
| NFR-REL-04 | Concurrent changes to the same stock, order, schedule, loan or slip take turns through row locks, unique indexes or status guards. | shared/inventory/balances.ts, procurement.service.ts |
| NFR-REL-05 | A refresh that fails because the server or network is unavailable keeps showing the last data, marked stale. A permission or sign-in failure clears it. | frontend hooks/useApi.ts |
| NFR-REL-06 | The process exits on an uncaught error rather than serve a broken state, and shuts down gracefully on a signal, draining requests and closing the database pool. | index.ts, server.ts:462 |
| NFR-REL-07 | Read-only checks confirm the data adds up: issued stock, units, catalogue, item status and receipts. | npm run check:* |
| NFR-REL-08 | The database refuses a balance below zero (CHECK constraint), and the backend reconciles every balance against its ledger once a day. | migration 73, stock-reconciliation.ts (ADR-047) |
| NFR-REL-09 | A backup service backs the database up every night, encrypted, to a backup disk and off site, and its runs are shown to Admins; CI runs a backup and restore test. Production backups wait on a production environment (OPS-01). | apps/backend/backup, backup_runs (ADR-037) |
| NFR-REL-12 | Recovery objectives (owner, 22 December 2026): at most 24 hours of entries lost (RPO), back within one working day (RTO). Restoring a backup puts it in place of the live database through ops/restore.sh, checked against the backup's figures, keeping the database it replaces; going back after a release that changed the database is ops/rollback.sh, which also starts the earlier version from the images kept when it was replaced, so without the network; only when none were kept does it build them, which needs the network (ADR-088). A new server reaches the off-site copies once BACKUP_REMOTE and the off-site access are set again. Rehearsed on an isolated stack; not yet on the production server (OPS-01). (**partial**) | apps/backend/ops (restore.sh, rollback.sh, lib.sh), afrinov-docs 12-operations/disaster-recovery.md |
| NFR-REL-10 | Creating a supplier, purchase order, RFQ, quality plan, record, index or pack is retry-safe like a stock form. | shared/idempotency.ts (ADR-042) |

### Error handling

| ID | Requirement | Where |
|---|---|---|
| NFR-ERR-06 | A text value PostgreSQL can't store (a NUL character, an invalid escape) in a path, a query or a body is answered 400 VALIDATION_ERROR, not 500 (QA-01). | shared/errors.ts (classifyPrismaError) |
| NFR-ERR-01 | Every error uses one envelope: { error: { code, message, details?, requestId } }, built in one place. | shared/errors.ts |
| NFR-ERR-02 | Codes are stable: UNAUTHENTICATED 401, FORBIDDEN 403, NOT_FOUND 404, CONFLICT 409, INVALID_STATE 409, ALREADY_CONFIRMED 409, VALIDATION_ERROR 400, INSUFFICIENT_BALANCE 422, PIN_MISMATCH 422, PIN_NOT_SET 422, WEAK_PIN 422, SIGNER_NOT_RECIPIENT 422, PIN_LOCKED 423, TOO_MANY_REQUESTS 429, SERVICE_UNAVAILABLE 503. | shared/errors.ts:32-70 |
| NFR-ERR-03 | A database that is unreachable is reported as 503, not as a server fault, so monitoring can alert on it and clients can retry reads. | shared/errors.ts:75 |
| NFR-ERR-04 | Messages say what went wrong and what to do next, in plain words ("Check it in or extend the loan before lending more"). | service error messages |
| NFR-ERR-05 | At most three error toasts show at once, so an outage can't fill the screen. | frontend components/Toast.tsx |

### Operability

| ID | Requirement | Where |
|---|---|---|
| NFR-OPS-01 | Liveness and readiness probes answer at /health and /health/ready, and under /api/v1, without sign-in. Readiness checks the database. | modules/health/health.routes.ts |
| NFR-OPS-02 | Each request is logged with a request id that also appears in any error body, tying a user's error to the log line. | server.ts:72, 194 |
| NFR-OPS-03 | At start-up and each hour the server prunes expired idempotency keys, removes receipt images past their keep period and sign-in rows past 12 months. A failure is logged and never stops the server. | server.ts |
| NFR-OPS-04 | The API is described in OpenAPI 3 at /api/docs. A test fails if any route lacks an entry. | openapi/document.ts |
| NFR-OPS-06 | Every five minutes the API checks the database, server errors (five in five minutes), page reads against the QA-08 target, the stock floor, backups, restore tests and the daily stock check, and emails the addresses in ALERT_TO (both Admins, by the deployment guide) through Microsoft Graph when a condition opens, every 24 hours while it stays open, and once when it clears; a send that fails is tried again, one check runs at a time, and a condition it could not judge (the database down) is kept open rather than told cleared. Without the five email settings it logs the alert; some but not all of them, or an ALERT_TO with no address, stops the start. An Azure availability test watches /api/v1/health/ready through nginx from outside (ADR-088). Delivery on the production server, and the Azure test, wait on it (OPS-01). (**partial**) | modules/alerts, scripts/alerts.ts, integration/alerts.real-http.test.ts |
| NFR-OPS-07 | A release is a tag or commit on main installed on the server by ops/deploy.sh. It refuses a checkout with files changed or added by hand, a version without the release scripts, a version missing database changes the installed one has, and a balance below zero; where a commit came from is the release process's rule, not checked. It takes a backup, lists the version's migrations, installs and builds, and only then starts the new version: a failure before that puts the checkout and images back by itself, with nothing to roll back. It then waits for readiness, smoke-tests the stack's own API (ops/smoke-test.sh) and publishes the screens, keeping the version it replaced; on a failure it says the way back. CI checks the scripts with ShellCheck and runs the smoke test against the built API (ADR-088). | apps/backend/ops, .github/workflows/backend-ci.yml |
| NFR-OPS-05 | Procurement can be switched off (PROCUREMENT_ENABLED and VITE_PROCUREMENT_ENABLED). Its routes and menus then disappear. The two switches must be kept in step by hand. (**partial**) | shared/config.ts:89, frontend config/features.ts |

### Usability

| ID | Requirement | Where |
|---|---|---|
| NFR-USE-01 | Pages work on a phone, with a mobile menu and drawer as well as the desktop sidebar. | frontend components/MobileNav.tsx, MobileDrawer.tsx |
| NFR-USE-02 | Light, dark or system theme, and comfortable or compact density. | frontend components/GlobalPreferencesApplier.tsx |
| NFR-USE-03 | Screens use the workbook's own words and layouts where people know them (URGENCY, Used Stock Inventory, AFRI numbers). | reporting exports |
| NFR-USE-04 | Quantity fields follow the item's unit and refuse part-units of a counted item as you type. | frontend components/QuantityInput.tsx |
| NFR-USE-06 | Workers fill in job cards on a phone. | frontend pages/JobCards.tsx |
| NFR-USE-05 | Menus follow the order the work happens: the store counter first, then reports, then the lists the work draws on. | frontend hooks/useNavGroups.tsx |

### Platform and quality gates

| ID | Requirement | Where |
|---|---|---|
| NFR-PLT-01 | Node 24, TypeScript 6, Fastify 5, Prisma 7 on PostgreSQL 16; React 19 with Vite 8 and Tailwind CSS 4. The backend ships as a Docker image. | AGENTS.md, apps/backend/Dockerfile |
| NFR-PLT-02 | CI runs typecheck, lint, unit tests and build for both workspaces, and integration tests against a real Postgres. | .github/workflows/backend-ci.yml, frontend-ci.yml |
| NFR-PLT-03 | A schema change without a matching migration fails the migration-drift job. | .github/workflows/backend-ci.yml:57 |
| NFR-PLT-04 | Request input is validated with Zod at the API boundary; the same schemas document the API. | route files, openapi/document.ts |
| NFR-PLT-05 | There is no message broker: domain events run in the request (ADR-001), sized for one site. | shared/events.ts |

### Performance

| ID | Requirement | Where |
|---|---|---|
| NFR-PERF-01 | At 25 people at once, each opening a page about every 2 seconds for 60 seconds: every page read, and all together, 95 in 100 within 500 ms; every export within 10 s; stock writes 95 in 100 within 1 s; no request failed, a 429 included (QA-08). | shared/performance-targets.ts, docs/engineering/QUALITY_GATES.md |
| NFR-PERF-02 | npm run check:performance measures them, reading only unless --writes on a stack that may be thrown away, and passes only with writes measured. It blocks go-live; it is not in CI. | scripts/check-performance.ts, deployment guide Part 9 |

### Data retention

| ID | Requirement | Where |
|---|---|---|
| NFR-RET-01 | Ledger rows, audit entries, status changes and confirmations are kept indefinitely; nothing in the app deletes them. | schema, services |
| NFR-RET-02 | Receipt images are kept at least 24 months, or always; after that the image goes and the record stays. | settings: inventory.receiptImageKeepMonths |
| NFR-RET-03 | Users, recipients, items, locations, suppliers and projects are deactivated rather than deleted once used, so history keeps their names. | services |
| NFR-RET-04 | The sign-in log is kept 12 months and stock check runs a year. Data exceptions, adjustment request steps and quality record steps are only added, never deleted. | sign_in_events, stock_reconciliation_runs, data_exceptions, *_events |

## Lifecycles

| Record | States | Besides |
|---|---|---|
| Purchase order | Draft → Pending approval → Approved → Partly received → Received → Closed | Cancelled: a draft, Pending approval or Approved, before any receipt. With cancelling switched off, only a draft that was never approved. Pending approval is skipped when approval is off. An approved order whose value rises, or whose signed terms change, goes back to Pending approval. A signer may send one waiting back to Draft with a reason. |
| Procurement RFQ | Draft → Sent → Awarded | Cancelled: from Draft or Sent, with a reason. Awarding creates a draft order; if that order is cancelled, it can be awarded again. |
| Sales RFQ | Draft → Pending approval → Approved | Sent back to Draft by the Director with a reason; Cancelled from any. |
| Goods receipt | Draft → Submitted → Posted | A counter receipt is posted at once. A posted line is put right by a return to the supplier or a reversal with its order. |
| Adjustment request | Pending → Approved → Completed | Changes requested (amended and resubmitted), Rejected by someone else with a reason, or Withdrawn by whoever asked. Nothing moves until approved. |
| Project issue request | Pending → Approved | Rejected with a reason, or Cancelled by whoever asked. Approving posts the slip. |
| Project | Planning → Active → On hold → Completed | Cancelled, which is also what deleting does, except for a completed project. Closing needs it clear; reopening needs the close right and a reason (PRJ-03). |
| Schedule | Planning → Active → Done | Cancelled. Done can be reopened. Starting locks the baseline. |
| Tool loan (worked out) | On loan → Due soon → Overdue → Needs a decision | Ends when checked in (good, or damaged and held for repair), or written off as lost. |
| Slip receipt | Not confirmed → Confirmed | Or Disputed. A confirmed slip whose line is reversed shows Changed after it was confirmed. A project slip is confirmed by its approval. |
| Job card | Open → Sent → Approved | Sent back with a reason, then sent again; taken back by its person until decided; Closed at zero at the cut-off. Approved or closed, it changes only by being reopened. |
| Working day | Draft → Submitted → Approved | Returned with a reason, or reopened once approved. An approved job card posts its day. |
| Project budget | Current → Superseded | An approved quotation the client ordered; replaced with a reason. |
| Quality plan | Draft → Approved → Superseded | Sent back with a note (still a draft), or a draft discarded. Superseded when a revision is approved. |
| NCR | Open → Corrected → Closed | Back to Open if not effective; Withdrawn with a reason. |
| Concession | Pending → Approved | Rejected with reasons, or Withdrawn. Approved once every row is signed and it is released. |
| Request for inspection | Open → Closed | Closes once every report it asks for is closed; Withdrawn with a reason. |
| Data pack index | Draft → Signed → Superseded | Signed off by Quality (which locks it), then by the Workshop, who may send it back; changed after that only by a revision. |
| Data pack | Draft → Approved → Superseded | Each version generated; only the latest, complete one is approved. |
| Data exception | Open → Confirmed or Fixed | Closed once; never deleted. |

## Recorded gaps

| Severity | Gap | What it means | Requirements |
|---|---|---|---|
| High | One store controller | Write-offs over R1 000, count differences over the limit, reversals, transfers and receiving fall to Admin when the store controller is away or asks for approval. Go-live gives a second person the role (ADR-042); no management role holds approve:write_off. | SOD-03 |
| High | No production environment | Nothing runs in production yet, so production backups, restore tests and alert delivery wait on it (OPS-01 in the risk register). The release, rollback, restore and alerting they need are built and rehearsed (ADR-088). | NFR-REL-09, NFR-REL-12, NFR-OPS-06 |
| Medium | Quality not yet in use | Quality Control is built but its pilot on two live projects has not started, and open questions (who stands in for the Quality Engineer, when a Witness point is waived) are with the business. | QC-01 |
| Medium | Job cards not yet in use | Built but switched off until Admin sets the start day. Still to settle with the business (RQ-1 to RQ-5 in the December verification): Friday's hours, whether overtime starts at 16:00 or 17:00, whether lunch is 30 minutes or an hour, who approves office staff's time, and whether unallocated time is paid. | JC-01, JC-07, JC-09 |
| Low | Spend isn't the whole cost | Supplier invoices aren't recorded, so a job's other costs and delivery show at budget, and labour is at quotation rates rather than wages. | PC-04 |
| Low | Endpoints with no screen | Movement history, project consumption and the inventory report export are live but unused by the screens; retired calls (item with opening stock, receive-all) refuse. Each is still surface to secure. | CAT-11, RPT-06 |
| Low | Two procurement switches | The backend and frontend switches are separate and must match. | NFR-OPS-05 |
