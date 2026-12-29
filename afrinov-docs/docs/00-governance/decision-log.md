<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-00-003</b></td>
<td align="center"><b><i>Architecture &amp; Product Decision Log</i></b><br><i>Decision Records</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-00-003 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=acb077d36250 -->

# Architecture & Product Decision Log

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; ADR-048 against migration 20260101000075, 2026-12-01; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09, and ADR-078 to ADR-083 (migration 115) against PR #237, 2026-12-10; ADR-060 against migration 20260101000090, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; work joining today's job cards against PR #243, 2026-12-14; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; unallocated time against PR #245, 2026-12-14; a reason only over plan (migration 106) against PR #246, 2026-12-14; typed clock times and night shifts against PR #247, 2026-12-14; recorded days waiting for HR against PR #248, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; the week ahead (ADR-074) against PR #250, 2026-12-14; date ranges (ADR-074, migration 109) against PR #251, 2026-12-14; alerts and the release scripts (ADR-088) against `74e1e685` (PR #256), rehearsed 2026-12-22; roles and stand-ins (ADR-090 to ADR-094, migrations 121 to 126) against PR #275, 2026-12-29

Each entry is an immutable record. Once accepted, don't edit — supersede with
a new ADR and link back.

---

### ADR-001 — Treat inventory as one bounded domain within a larger operations platform
**Date:** 2026-09-01 · **Status:** Accepted

**Context:** The first build was a standalone inventory application (items,
suppliers, POs, reports, documents, settings, dashboard) mirroring the
existing Excel system. Direction from the business owner is to model the
system the way SAP models enterprise resource planning — inventory as one
module among several, not the whole product.

**Decision:** Adopt a modular-monolith architecture with explicit bounded
contexts (`Procurement`, `Inventory`, `Operations`, `Reporting`,
`Identity & Access`, `Document Management`), see `03-domain/bounded-contexts.md`.

**Alternatives considered:** (1) Keep it a standalone inventory app.
(2) Build a full multi-module ERP immediately. (3) Modular platform, inventory
module first — **chosen**, because it satisfies the stated direction without
committing to features (finance, payroll, CRM) the business hasn't asked for.

**Consequences:** Slower initial delivery; every new page must be justified
against a business capability, not added ad hoc.

---

### ADR-002 — Model stock as an append-only transaction ledger, not a mutable quantity field
**Date:** 2026-09-01 · **Status:** Accepted

**Context:** Every existing `*Main` sheet (e.g. `Fasteners, Slugs & Insluation M`,
`Consumables Main`, `Project Material Main`) stores `Current Stock` as
`Brought Forward + IN - OUT`, edited directly, with a separate `*Issued` sheet
logging individual movements. The two can and do drift apart because nothing
enforces that the master row reflects the sum of its movements.

**Decision:** `InventoryBalance` becomes a derived/materialized view over an
immutable `InventoryTransaction` ledger. No code path may write to a balance
directly.

**Consequences:** Every stock change becomes traceable to a transaction, user,
timestamp, and reference document (delivery note, project number) — closing
the biggest gap identified in `02-business-analysis/gap-analysis.md`.

---

### ADR-003 — Normalise locations instead of keeping free-text rack labels
**Date:** 2026-09-01 · **Status:** Accepted

**Context:** The workbook's `Location` column mixes rack codes (`D-1`, `F-7`,
`N-1`), free text (`Boiler Shop`, `machine shop`, `up stairs`), and typos
(`Store`, `Stores`, `STOREROOM`, `Storeroom`, `Store room `) for what is
almost certainly the same physical place.

**Decision:** Introduce a `Location` master table (see
`03-domain/entity-catalog.md`) with a canonical name and type
(`rack`, `shop-floor area`, `storeroom`, `container`, `off-site`), and migrate
free text into it during import, flagging ambiguous matches for manual review
rather than auto-merging.

**Consequences:** One-time cleansing effort during migration; all future
location references become a foreign key, not a string.

---

### ADR-004 — Keep the five existing material categories as `Material.category`, not five separate schemas
**Date:** 2026-09-01 · **Status:** Accepted

**Context:** The workbook maintains parallel, near-identical sheet families
for five categories: Fasteners/Slugs/Insulation, Tooling/PPE/Electrical,
Project Material, Consumables, and Tools — each with its own `Main`,
`Issued`, `Stock Report`, and `Stock Summary` sheet, duplicating the same
columns five times.

**Decision:** One `Material` table with a `category` attribute and one
`InventoryTransaction` table for all movements. Category-specific reporting
is a filtered view, not a separate schema.

**Consequences:** Removes structural duplication; category-specific business
rules (e.g. PPE may need expiry/certification tracking, Tools may need
check-out/check-in-by-person tracking) become attributes or extensions, not
forked tables.

---

*(Add new ADRs below this line as decisions are made. Do not renumber or
delete prior entries.)*

---

### ADR-005 — Correct ledger mistakes by reversal, never by editing
**Date:** 2026-10-08 · **Status:** Accepted

**Context:** ADR-002 makes the transaction ledger append-only, but an
endpoint (`PATCH /inventory-transactions/:id`) still let a store controller
change who posted a movement. People make entry mistakes; the ledger needs a
way to correct them that keeps the record trustworthy.

**Decision:** Posted transactions are never updated. A mistake is corrected
by a reversing entry: the original's type with the opposite sign, linked to
it through a unique `reverses_id`, with a mandatory reason. Both legs of a
transfer are reversed together; a reversal cannot be reversed, and cannot
take stock below zero.

**Consequences:** Every correction stays visible in the history with who
made it and why. Signed totals net reversals out on their own; summaries
that add absolute quantities by type must leave reversed pairs out.

---

### ADR-006 — Accounts are created by an administrator; no self-registration
**Date:** 2026-10-08 · **Status:** Accepted

**Context:** The platform had a sign-up page and an opt-in
`POST /auth/register` route that created read-only accounts. The system is
internal to Afrinov: everyone who uses it is known to the business.

**Decision:** Remove self-registration (route, page and the
`security.allowSelfRegistration` setting). An administrator creates accounts
and assigns roles under Settings → Users.

**Consequences:** One fewer unauthenticated endpoint. Onboarding a storeman
needs an administrator, which matches how access is controlled today.

---

### ADR-007 — Purchase orders: no shipping stage, receive then close
**Date:** 2026-10-08 · **Status:** Accepted

**Context:** The purchase-order lifecycle modelled courier shipments
(APPROVED → SHIPPED with carrier and tracking → DELIVERED) and carried six
leftover statuses (SUBMITTED, SENT, PARTIALLY_RECEIVED, FULLY_RECEIVED,
CLOSED, REJECTED) with overlapping meanings. Afrinov's suppliers are local
and deliver with an invoice. Partly delivered orders also had no way to be
finished, and goods could be received against any order.

**Decision:** Seven statuses: DRAFT → PENDING_APPROVAL → APPROVED →
PARTIALLY_RECEIVED → RECEIVED → CLOSED, or CANCELLED before anything is
received. Receiving happens through goods receipts, or "receive all
outstanding" in one step; only APPROVED and PARTIALLY_RECEIVED orders can be
received against. Closing short needs a reason. Removed statuses are mapped
by migration 20260101000004; the shipping columns stay, unused, so history is
kept.

**Consequences:** Fewer states to explain and test. A rejected order is
recorded as cancelled with a reason. Approvers cannot yet reject an order
themselves (they lack the cancel permission); revisit if procurement is used.

---

### ADR-008 — "Issued To" is a typed recipients list, required on every issue
**Date:** 2026-10-08 · **Status:** Accepted

**Context:** The workbook's "Issued To" column was free text backed by an
Employees sheet that mixed workers with machines (Forklift, Generator),
client sites (Northam, Samancor) and contractors (KTS, Kenflex). In the
platform, `recipientId` had to be a user who logs in, and the issue form did
not ask for it, so nobody was recorded as receiving stock.

**Decision:** A `Recipient` list with a type on each entry: WORKER, MACHINE,
SITE or CONTRACTOR. Names are unique ignoring case. Recipients are
deactivated, never deleted. Every issue must name an active recipient
(enforced on the issue form in Phase 1, step 2). Admins and store
controllers manage the list; anyone signed in can read it.

**Consequences:** Every issue says who received the stock, which gives the
per-worker accountability the Consumable Box sheet was attempting, and
reports can filter by recipient type.

---

*ADR-005 to ADR-008 were recorded in the repository-root `decision-log.md`
on 2026-10-08 and merged here on 2026-10-09; the text is unchanged. The
entries below are marked **Inferred from code**: the decision is evidenced
by the code and commit history but was not written up when it was made.
Confirm or correct each, then change its status to Accepted.*

---

### ADR-009 — Technology stack: Fastify, Prisma, PostgreSQL, React
**Date:** recorded 2026-10-09 (schema first committed 2026-10-06) ·
**Status:** Inferred from code

**Decision:** One npm-workspaces repository with a TypeScript backend
(Fastify 5, Prisma 5 on PostgreSQL 16, Zod validation, Vitest) and a React
18 single-page frontend (Vite, Tailwind CSS, React Router), deployed as one
backend container plus static frontend files.

**Evidence:** `afrinov-platform/package.json`,
`afrinov-platform/apps/backend/package.json`,
`afrinov-platform/apps/frontend/package.json`,
`afrinov-platform/apps/backend/docker-compose.yml`.

---

### ADR-010 — Balances are a table recomputed from the ledger in the same transaction
**Date:** recorded 2026-10-09 · **Status:** Inferred from code

**Context:** ADR-002 calls `InventoryBalance` a derived/materialised view.

**Decision (as built):** `inventory_balances` is an ordinary table. After
every movement, the service recomputes the affected rows as the sum of the
ledger and upserts them inside the same database transaction. Point-in-time
figures (month-end) are rebuilt from the ledger instead.

**Consequences:** Balances cannot drift from the ledger through the API;
direct SQL could still change them (TD-006). The recompute exists in three
copies (TD-009).

**Evidence:** `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-21`,
`afrinov-platform/apps/backend/src/modules/reporting/month-end.service.ts:79`.

---

### ADR-011 — JWT bearer tokens with a database check on every request
**Date:** recorded 2026-10-09 · **Status:** Inferred from code

**Decision:** Email/password login returns an HS256 JWT valid 12 hours;
every request re-checks that the user is active. Role-to-permission grants
are defined in code and written to the database by the seed; each route
checks the permission it needs.

**Evidence:** `afrinov-platform/apps/backend/src/server.ts:105-178`,
`afrinov-platform/apps/backend/src/shared/permissions.ts`,
`afrinov-platform/apps/backend/src/db/seed.ts:130-145`.

---

### ADR-012 — Procurement is off by default, behind a feature switch
**Date:** 2026-10-06 (commit 1e70c23) · **Status:** Superseded by ADR-019

**Decision:** Purchase-order and goods-receipt routes and pages exist only
when `PROCUREMENT_ENABLED=true` (backend) and `VITE_PROCUREMENT_ENABLED=true`
(frontend). Suppliers and counter receipts work either way.

**Evidence:** `afrinov-platform/apps/backend/src/server.ts:269-271`,
`afrinov-platform/apps/backend/src/shared/config.ts:84-86`,
`afrinov-platform/apps/frontend/src/App.tsx:125-136`.

---

### ADR-013 — No negative stock, as a fixed rule
**Date:** 2026-10-08 (commit ff0e451) · **Status:** Inferred from code

**Decision:** No issue, transfer, negative adjustment or reversal may take
any balance below zero. It is not a setting and has no override.

**Evidence:**
`afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:223-233,314-322,446-452,505-514`.

---

### ADR-014 — Stock status by percentage of Required Stock
**Date:** 2026-10-09 (commit b4f2839) · **Status:** Accepted (confirmed with the business 2026-11-02)

**Decision:** Each item is URGENT, WARNING or OK by its total on hand (all
locations) as a share of its Required Stock, with bands from settings
(defaults 20% and 40%); NOT_SET when no Required Stock is set. This
replaces a single "low stock" flag and follows the workbook's URGENCY
column.

**Confirmed:** 2026-11-02. Required Stock is the quantity to keep on hand,
not a reorder threshold: an item is flagged when it runs short of it by the
bands above, and an order tops it back up to it. This corrects assumption
A-05. The application calls the field Required (Required stock) everywhere;
it was labelled Reorder on the Materials page and in the reports.

**Evidence:** `afrinov-platform/apps/backend/src/shared/inventory/stock-status.ts:1-54`.

---

### ADR-015 — Opening balances are imported once, by a command-line tool with a dry run
**Date:** 2026-10-08 (commit 601b401) · **Status:** Inferred from code

**Decision:** The workbook enters the platform through
`npm run import:workbook`: a dry run and person-reviewed mapping files
first, then a single all-or-nothing import of items, locations, master data
and one dated opening-balance receipt per item and location; a second
import is refused. A reconciliation report compares the result with the
workbook.

**Evidence:** `afrinov-platform/apps/backend/scripts/import-workbook.ts`,
`afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts:1-9`.

---

### ADR-016 — Month-end figures are rebuilt from the ledger
**Date:** 2026-10-09 (commit 4e6d76f) · **Status:** Inferred from code

**Decision:** The month-end report computes stock as at the end of the
month from ledger rows posted before the first of the next month (UTC), so
a past month's report does not change; values use current unit prices.

**Evidence:**
`afrinov-platform/apps/backend/src/modules/reporting/month-end.service.ts:1-84`.

---

### ADR-017 — API documentation generated from the route schemas
**Date:** 2026-10-07 (commit b5f93a7) · **Status:** Inferred from code

**Decision:** The OpenAPI document served at `/api/docs` is generated from
the Zod schemas the routes validate with; a unit test fails when documented
and registered routes differ. Off in production unless enabled.

**Evidence:** `afrinov-platform/apps/backend/src/openapi/document.ts`,
`afrinov-platform/apps/backend/src/openapi/openapi.test.ts:37-39`.

---

### ADR-018 — Store controllers may add and edit suppliers
**Date:** 2026-10-16 · **Status:** Accepted

**Context:** Only Procurement (and Admin) held `create:supplier` and
`edit:supplier`. With procurement switched off (ADR-012), suppliers exist
only to record who a delivery came from, and the person booking deliveries
on Receive stock is the store controller. A delivery from a new supplier
could not be booked until someone else added the supplier, and Receive stock
sent store controllers to a Suppliers page where they could not do it.

**Decision:** `STORE_CONTROLLER` also holds `create:supplier` and
`edit:supplier`. Receive stock lets them add a supplier from the form, as it
already lets them add a new item. Purchase orders stay with Procurement.

**Consequences:** A counter delivery from a new supplier is booked in one
go. More people can create suppliers, so duplicates are more likely; names
are already unique ignoring case and spacing. There is no route to edit a
supplier yet, so `edit:supplier` has nothing to apply to until one is built.

**Evidence:** `afrinov-platform/apps/backend/src/shared/permissions.ts`,
`afrinov-platform/apps/frontend/src/hooks/usePermissions.ts` (`suppliers:manage`).

---

### ADR-019 — Procurement is on by default
**Date:** 2026-10-20 · **Status:** Accepted

**Context:** ADR-012 kept purchase orders and goods receipts off unless both
switches were set to `true`. The purchase order work aligned to the Item
Description template (suppliers, pricing and VAT, approval by order value,
order numbers, receiving against an order) is now in main, and procurement
is in scope again. With the old default, every fresh setup and deployment
had to remember two settings before purchase orders appeared.

**Decision:** `PROCUREMENT_ENABLED` (backend) and `VITE_PROCUREMENT_ENABLED`
(frontend) are on unless set to `false`. The switch stays, so a deployment
can still turn procurement off. Supersedes ADR-012.

**Consequences:** Purchase orders show in the menu, dashboard and settings
without configuration. A deployment that wants procurement off must now set
both variables to `false`, and keep the two in step.

**Evidence:** `afrinov-platform/apps/backend/src/shared/config.ts`
(`isProcurementEnabled`), `afrinov-platform/apps/frontend/src/config/features.ts`,
`afrinov-platform/apps/backend/docker-compose.yml`.

---

### ADR-020 — The store orders Stores stock; Procurement buys for projects
**Date:** 2026-10-29 · **Status:** Accepted

**Context:** One New purchase order form, held by Procurement, raised every
order: project material for a job and Stores stock for the shelf alike, and
the store controller, who sees what the shelf needs, could not order at all.
Afrinov's workflow splits the two: the Procurement team buys project items
for one project, and the storeman or inventory controller orders stock for
the stores.

**Decision:** An order's kind follows its project. An order with a project
is a project order: raised, edited, submitted, cancelled and closed with the
purchase order permissions, from Procurement, holding that project's
material only. An order without a project is a Stores order: the same
actions need the new `order:stores_stock`, held by `STORE_CONTROLLER` (and
Admin), from Store → Order stock, holding Stores items only. An order can't
change kind. Requests for quotation are for a project only. Approval by
value, receiving and viewing are unchanged and shared.

**Consequences:** Each team sees and does only its own ordering, and the
server refuses the rest, whatever the screens show. Both kinds stay ordinary
purchase orders: one numbering, one approval, one order document. Existing
orders keep what they hold; orders without a project became Stores orders,
changed by the store controller from then on, and an RFQ sent before the rule
is still awarded with its Stores items. Migration `20260101000030` adds the
permission to existing databases.

**Evidence:** `afrinov-platform/apps/backend/src/shared/permissions.ts`,
`afrinov-platform/apps/backend/src/modules/procurement/procurement.routes.ts`
(`requireForKind`, `requireForOrder`), `procurement.service.ts`,
`rfq.service.ts`, `afrinov-platform/apps/frontend/src/lib/orderKind.ts`,
`afrinov-docs/docs/13-project-management/roadmaps/stores-ordering-roadmap.md`.

---

### ADR-021 — Stores and Projects are kept apart, with no connections
**Date:** 2026-10-29 · **Status:** Accepted · **Amends:** ADR-020

**Context:** ADR-020 split who *raises* each kind of order, but the two sides
still met: each could open the other's orders, Procurement's approvers
approved Stores orders, and the store received deliveries against project
orders. At Afrinov the two are different sides of the business: the store
keeps stock for the workshop, and project material goes from the supplier
straight to site.

**Decision:** No connections between the two sides.
- **Where:** a Stores order lives in Store → Order stock (`/stock/orders/:id`),
  a project order in Procurement (`/purchase-orders/:id`); each opens only in
  its own section.
- **Who sees:** Stores orders only those with `order:stores_stock` (the store
  controller and Admin); project orders and RFQs only those with
  `view:purchase_order` (Procurement, approvers and Admin). The store
  controller no longer holds `view:purchase_order`. Each side's orders are not
  found (404) to the other, so neither can tell the other's exist.
- **Who approves:** the storeman approves Stores orders, by value against his
  own limit, including orders he raised. His limit is set in Settings → Users,
  and until it is, he approves none (a blank limit would otherwise mean any
  value, unchecked); above it, Admin approves. Approvers approve project
  orders, as before.
- **Delivery:** a Stores order is received into stock by the store; a project
  order is never received into stock: Procurement confirms its delivery on
  the order, line by line, and no stock is added.

**Consequences:** Each role sees and does only its own side. Admin sees both.
A store controller approves nothing until an admin sets his limit, so a
limit is set on each at release. Projects items bought from now hold no stock;
existing Projects stock stays issuable to its project. Migration
`20260101000031` removes the store controller's `view:purchase_order`.

**Evidence:** `afrinov-platform/apps/backend/src/modules/procurement/procurement.routes.ts`
(`kindsSeen`, `requireForOrder`, `requireViewOrder`, `confirm-delivery`),
`po-approval.ts` (`approvePermissionFor`), `procurement.service.ts`
(`confirmDelivery`, `awaitingApproval`), `afrinov-platform/apps/frontend/src/lib/orderKind.ts`,
`afrinov-docs/docs/13-project-management/roadmaps/stores-procurement-separation-roadmap.md`.

### ADR-022 — The store receives only against approved Stores orders
**Date:** 2026-10-30 · **Status:** Accepted · **Amends:** ADR-021

**Context:** Receive stock booked a delivery against one of the store's
orders, or, if not against one, as a counter receipt of any items. With
ordering in place, a counter receipt let stock into the store that no one had
ordered or approved.

**Decision:** While procurement is switched on, stock is received into the
store only against an approved Stores order (APPROVED or PARTIALLY_RECEIVED).
Receive stock lists those orders and nothing else: no supplier to pick, no free
lines, no new item. The server refuses a receipt with no order
(`POST /stock-receipts`, and `POST /goods-receipts` without `purchaseOrderId`).
Receiving a Stores order already needs `order:stores_stock`, so Procurement
no longer receives; the page and its links show to those who receive orders
(`receive:purchase_order`). With procurement off there are no orders, and
counter receipts stay the way stock arrives.

**Consequences:** An unplanned delivery (a cash purchase, extra stock) needs a
Stores order raised and approved before it is received. Adjustments, returns,
stock counts and opening balances are not receiving and are unchanged.

**Evidence:** `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts`
(`COUNTER_RECEIPTS_OFF`), `procurement.routes.ts` (`POST /goods-receipts`),
`afrinov-platform/apps/frontend/src/pages/ReceiveStock.tsx`,
`afrinov-platform/apps/frontend/src/lib/orderKind.ts` (`canReceiveStock`).

### ADR-023 — A project lives on the order, not the catalogue item
**Date:** 2026-11-01 · **Status:** Accepted · **Amends:** the Materials Sections decisions behind its Phases 5 and 6; ADR-022 (leftovers)

**Context:** Each Projects item belonged to one project (`materials.project_number`),
and ordering refused an item with no project or another project's item. That
made sense while project material came into the store, where the store had to
know whose stock was on the shelf. Since ADR-021, project material goes from
the supplier straight to site and is never stock, so its project is already
known where it matters: on the purchase order, its RFQ and its delivery
confirmation. Tagging the item too meant one catalogue entry per project
(`PROJ-AFRI-1325-PLATE`), items waiting for a project, and a step to give them one.

**Decision:** The order says which project its material is for.
- A Projects item is a plain catalogue entry with no project of its own; the
  item form has no Project field, and the "Needs a project" step is gone.
- A project order (and RFQ) takes any Projects item, whatever project it was
  tagged with; a Stores order takes Stores items only, both checked by the
  server. An order awarded from an RFQ sent before project orders took
  Projects items only keeps the Stores items it was quoted for.
- An item tagged with an open project only suggests the order's project while
  none is chosen; it never fixes it.
- Leftovers received before the separation keep the project they have: issued
  only to that project, moved to Stores once it closes. Leftovers on an item
  with no project aren't issued but moved to Stores
  (`/materials/no-project/leftovers`). Moving to Stores is refused while the
  item is on an open project order or RFQ.
- No stock is created that can't be issued: a counter receipt and `POST
  /stock-items` refuse a Projects item with no project.

**Consequences:** No migration: `materials.project_number` stays, for leftovers
only. A project's material is read from its orders (the Projects page links to
them). With procurement off there are no orders to carry a project, so new
project material can't be received or issued; only items tagged before can.
Per-project duplicates in the catalogue can be merged later.

**Evidence:** `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts`,
`rfq.service.ts`, `afrinov-platform/apps/backend/src/modules/inventory/material-section.ts`
(`refuseProjectMaterialOnStoresOrder`, `projectForNewMaterial`),
`project-leftovers.service.ts`, `stock-receipt.service.ts`,
`afrinov-platform/apps/frontend/src/pages/PurchaseOrderForm.tsx`, `RfqForm.tsx`,
`Materials.tsx`, `MaterialDetail.tsx`, `components/MaterialForm.tsx`,
`afrinov-docs/docs/13-project-management/roadmaps/project-on-the-order-roadmap.md`.

### ADR-024 — A tool loan has a due date; its state is worked out, not stored
**Date:** 2026-11-02 · **Status:** Accepted · **Amends:** the overdue flag (`inventory.toolOverdueDays`, migration 20260101000012)

**Context:** A tool loan was flagged overdue once it had been out longer than
one number of days, the same for a drill lent for a shift and a generator sent
to a site for a project. Nobody agreed a return date, a loan could not be
extended without a false check-in, and a tool could stay overdue indefinitely.
Owned stock counts tools out on loan, so a tool that will never come back
still counted against Required Stock.

**Decision:**
- Each check-out agrees a due date, kept on the `LOAN` row (`due_on`). The
  row is still never updated.
- A later date is an extension in `tool_loan_extensions`, with who, when and
  why. Rows there are only ever added.
- A loan’s state (ON_LOAN, DUE_SOON, OVERDUE, NEEDS_DECISION) is worked out
  from its due date and today each time, as a tool’s state already was from
  the ledger. Nothing stores it, so it cannot disagree with the movements.
- Nothing happens to a tool automatically: no write-off, no refused return.
  A loan that needs a decision waits for a person to check it in, extend it or
  declare it lost.
- Lending to someone with an overdue tool asks for a reason by default; the
  store can block it for contractors or for everyone.

**Consequences:** One migration adds the column, the table, three settings and
`extend:tool_loan`. Loans from before it have no due date and fall due the
default period after they went out, so nothing flagged before changes. There
are no notifications: recipients mostly do not sign in, so the store sees what
is due on the Tools page and the Dashboard.

**Evidence:** `afrinov-platform/apps/backend/src/modules/inventory/tool-loan-terms.ts`,
`tool-loan.service.ts`, `tool.routes.ts`,
`afrinov-platform/apps/backend/prisma/migrations/20260101000033_tool_loan_due_dates/migration.sql`,
`afrinov-docs/docs/04-processes/tool-loans.md`.

### ADR-025 — Movements lists every tool loan event, not only the ones that move stock
**Date:** 2026-11-02 · **Status:** Accepted · **Amends:** ADR-024 (extensions only later)

**Context:** Movements is where the store looks to see what happened, but it
listed only ledger lines. A tool loan's agreed due date, each later date and
its reason, and the reason for lending to someone with an overdue tool were
recorded but could not be seen there: the due date and extensions only on the
Tools page while the tool was out, the override reason only in the audit log.
Once a tool came back, nobody could tell from the app that it came back two
weeks late. An extension could also only move a date later, so a mistyped date
could not be put right.

**Decision:**
- A due date change is not posted as a movement. Every movement moves stock,
  and a reversal is the same movement with the opposite sign; a zero-quantity
  row would have to be skipped by every total, count and reconciliation, and a
  reversal of it would mean nothing.
- Movements reads both records and lists them together by time: ledger lines
  from `inventory_transactions`, due date changes from `tool_loan_extensions`
  (type `DUE_DATE_CHANGE`, no quantity). One cursor pages both. All movements
  and the Tools check in/out report include them, as do their downloads; the
  other reports do not. The rule is: if it happened to stock in the store, it
  is on Movements.
- The reason for lending to someone with an overdue tool is kept on the
  check-out (`overdue_override_reason`), set once and never changed, and
  copied there from the audit log for earlier check-outs.
- A due date may be moved earlier as well as later, never before today, with a
  reason. The most recent change wins. A wrong date is put right by another
  change; nothing is deleted. The route is `POST /tools/loans/:id/due-date`;
  the permission keeps its code, `extend:tool_loan`.
- `GET /tools/loans/:id/history` tells one loan in order. The day a loan went
  overdue is worked out from the dates and shown as such, never stored.

**Consequences:** One migration adds the column and an index and fills in past
override reasons. Stock totals, balances and reversals are unchanged. A
consumer of `GET /inventory-transactions` must allow a row with a null
quantity, or ask for a `type` or a report other than loans.

**Evidence:** `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts`
(`queryHistory`, `listsDueDateChanges`, `mergeNewestFirst`), `tool-loan.service.ts`
(`changeDueDate`, `history`), `tool-loan-terms.ts`,
`afrinov-platform/apps/backend/prisma/migrations/20260101000034_loan_events_on_movements/migration.sql`,
`afrinov-platform/apps/frontend/src/components/reports/LedgerReport.tsx`, `components/LoanHistory.tsx`.

### ADR-026 — A tracked consumable's issue is closed off as used up or broken, without moving stock
**Date:** 2026-11-03 · **Status:** Accepted

**Context:** An issue takes stock off the shelf, and Stock used counts it as
used straight away. For most consumables that is right. For costly ones
(grinding and cutting discs, blades) the store wants to know whether what was
issued was worn out, broke early, or is still with the person, and the stub
or broken piece brought back to the counter was recorded nowhere. A return is
the wrong record for it: a return puts stock back on the shelf.

**Decision:**
- An item may **track use after issue** (`materials.track_use`): off by
  default, switched per item, refused on a tool (tools are lent and checked
  back in, `tool-loans.md`).
- Part of an issue line of such an item is closed off as **Used up** or
  **Broken** (`consumable_outcomes`), with a quantity and an optional note.
  Nothing is posted to the ledger and no balance changes: the stock left at
  the issue.
- **Still out** = issued − returned − used up − broken. Returns and outcomes
  share that limit and take the issue's balance lock, so neither can spend
  what the other has.
- Outcomes are only added to. A mistake is withdrawn by a row naming the
  outcome (`withdraws_id`, unique), with a reason; both are kept and count
  for nothing, as a reversal does in the ledger. A withdrawal cannot be
  withdrawn.
- An issue with live outcomes cannot be reversed until they are withdrawn,
  as with returns.
- Recording needs `issue:inventory`; withdrawing needs
  `reverse:inventory_transaction`. No new permission code. Routes:
  `GET`/`POST /inventory-transactions/:id/outcomes`,
  `POST /consumable-outcomes/:id/withdrawal`; both posts take an
  `Idempotency-Key`.
- Used up and broken are booked at the counter on **Return stock**, with
  anything going back on the shelf, as one booking (`POST /inventory-returns`
  lines take `quantity`, `usedUp`, `broken`). Movements is where people
  look things up: it shows the result and keeps corrections (withdraw), and
  books nothing new. The per-issue route stays for API clients.
- Every counter visit and every withdrawal is on Movements, each at its own
  time; nothing that was booked is missing from the history. A return's row
  says what that visit brought back: back on the shelf, and the used up and
  broken booked with it (`consumable_outcomes.return_transaction_id`). A
  visit with nothing back on the shelf has no RETURN, so each of its marks is
  a row of its own (type USED_UP or BROKEN), and each withdrawal is a row
  (OUTCOME_WITHDRAWN); these move no stock, so their quantity is null. An
  issue's row says only who it went to and how much is still out, not what
  came back later.
- Movements issue rows, Stock used (by recipient and line by line) and their
  downloads carry used up, broken and still out for tracked items. Still out
  is as of now, not as of the end of the period.
- Switching an item off stops new outcomes; earlier ones stay listed and
  still count.

**Consequences:** One migration adds the column, the enum and the table.
Stock totals, balances and the value on Stock used are unchanged; still out
is a new figure, null for items that do not track use.

**Evidence:** `afrinov-platform/apps/backend/src/modules/inventory/consumable-outcome.service.ts`,
`consumable-outcomes.ts`, `inventory.service.ts` (`bookReturn`, `returnToStock`,
`reverse`, `queryHistory`), `modules/reporting/consumption.service.ts`,
`afrinov-platform/apps/backend/prisma/migrations/20260101000036_consumable_outcomes/migration.sql`,
`afrinov-platform/apps/backend/prisma/migrations/20260101000037_outcome_return_link/migration.sql`,
`afrinov-platform/apps/frontend/src/pages/ReturnStock.tsx`, `components/ConsumableOutcomes.tsx`, `components/MaterialForm.tsx`.

### ADR-027 — Project material comes through the store, held for its project
**Date:** 2026-11-03 · **Status:** Accepted · **Amends:** ADR-021 (delivery), ADR-023 (whose stock it is)

**Context:** ADR-021 had project material go from the supplier straight to
site: a project order was never received into stock, and Procurement
confirmed its delivery on the order. That is not how Afrinov works. On
2 and 3 Nov 2026 the business confirmed that all project material comes
through the store, that the storeman books its delivery, that the same
catalogue item can be bought for two projects at once, and that once
received it goes straight to the workshop and is issued: it is never shelved.
Since ADR-023 the project lives on the order, not the item, so the item can't
say whose stock is on the shelf.

**Decision:** Stock carries its project.
- Every movement records whose stock it is, `held_for_project` (null for
  Stores stock), apart from `project_number` (who it was used for). Balances
  are kept per item, location and project held for (`''` for Stores stock).
  A project holding stock can't be deleted or renumbered.
- The store controller (and Admin) receives project orders on Receive stock,
  through a receiving-only view (`GET /purchase-orders/receivable`: supplier,
  project, lines and what each owes; no prices, approval or RFQ) with
  `receive:purchase_order`. The order itself stays Procurement's (not found
  to the store), and Procurement closes it. The delivery's stock is held for
  the order's project. Confirm delivery is retired: the endpoint refuses (400)
  and points to Receive stock; past confirmations stay as history.
- A setting, `inventory.projectReceivingLocationId`, names one location
  (such as Workshop floor) that project deliveries are booked to; with none
  set, the storeman chooses per line. After booking, **Issue it now** opens
  Issue stock with the project and what arrived filled in. Project stock not
  yet issued is listed on Stock and Projects.
- A project's own stock is issued to that project only; an issue line names
  the stock it takes. Returns and reversals go back to the stock they came
  from. Transfers and adjustments keep the stock's project (API only); counts
  stay Stores-only. Project material isn't shelved, so no screen moves it.
- Stores measures count Stores stock only: stock status, re-order, stock
  alerts and the tool list. Value reports (month-end, the inventory report,
  the Dashboard) count held stock under the project it is held for.
- Leftovers received before keep their project on the item, as Stores stock:
  no migration gives them a project, so `materials.project_number` is still
  read for them.
- When a project is completed or cancelled, Move to Stores takes its held
  stock off the project onto Stores stock at the same location (a linked
  TRANSFER_OUT and TRANSFER_IN, reference `MoveToStores`), then makes the
  item a Stores item if it is the project's own or has no project. A Stores
  item, or another project's item, keeps what it is: only the stock held for
  this project moves, and another project's item then holds it as that
  project's leftover. It is refused while another project holds the item, or
  it is on an open project order or RFQ. The pair isn't reversed on its own,
  as the item changed with it.

**Consequences:** Migration `20260101000035` changes the
`inventory_balances` primary key (every existing balance kept as Stores
stock); migrations `20260101000038` and `20260101000039` add settings rows.
Procurement no longer confirms deliveries. Consumption by project is
unchanged (it reads `project_number`).

**Evidence:** `afrinov-platform/apps/backend/prisma/schema.prisma`,
`src/shared/inventory/balances.ts`, `src/modules/inventory/inventory.service.ts`
(`issue`, `transfer`, `adjust`, `postGoodsReceipt`), `project-leftovers.service.ts`,
`src/modules/procurement/procurement.routes.ts` (`receivable`, `requireReceiveOrder`),
`procurement.service.ts`, `src/modules/reporting/`, `src/modules/settings/settings.service.ts`,
`afrinov-platform/apps/frontend/src/pages/ReceiveStock.tsx`, `IssueStock.tsx`,
`ProjectLeftovers.tsx`, `components/LeftoversNotice.tsx`,
`afrinov-docs/docs/13-project-management/roadmaps/project-material-through-the-store-roadmap.md`.

### ADR-028 — Nobody approves their own order or their own large write-off
**Date:** 2026-11-03 · **Status:** Accepted

**Context:** A store controller could raise, approve, receive and close the
same Stores order, and an admin the same project order. Any adjustment,
however large, posted on one person's say-so, so stock could be written off
or added from nowhere unchecked, and a technician could write off a tool
they had borrowed by checking it in as lost. These are the classic ways
stock and money go missing.

**Decision:**
- **Purchase orders:** whoever raised an order never signs it, whatever
  their role (`signRefusal`; `approve()` refuses with who else can, and
  `approval`, the signers named and "Waiting for my approval" leave them
  out). Since ADR-030 orders are signed by role rather than approved within a
  limit; the rule holds for every signature an order needs. Orders submitted
  with approval switched off still auto-approve, as before.
- **Write-offs:** an adjustment worth more than
  `inventory.writeOffApprovalAbove` (R 1 000 by default, at the item's unit
  cost), or of an item with no unit cost, posts nothing: it becomes an
  `adjustment_requests` row (202, `PENDING_APPROVAL`). Someone else with
  `approve:write_off` (store controller, admin) approves it, which checks the
  stock again and posts the ADJUSTMENT booked to whoever asked, or rejects
  it with a reason. Whoever asked may withdraw their own. Within the limit an
  adjustment posts at once. `inventory.requireWriteOffApproval` (on by
  default) switches the rule off.
- **Stock counts:** a count difference over the limit becomes a request
  (COUNT_VARIANCE, the count's id) and the rest of the count posts; once
  approved it posts as part of its count. An item with any adjustment
  already waiting at that location can't be counted until that one is
  decided, or both could correct the same difference. A difference too large
  for the quantity column is refused.
- **The rule** (`write-off-limit.ts`, one place for every path): the exact
  value, quantity × unit cost, is compared with the limit, and only rounded
  to the cent for storing and showing; a limit of 0 holds every adjustment,
  of a free item too; an item with no unit cost is always held.
- **Lost tools:** checking a tool in as lost needs `adjust:inventory`; a
  borrower checks it in as good or damaged and the store writes it off. A
  lost tool over the limit, or with no unit cost, stays on loan while its
  write-off waits (the request keeps the loan and its project), so it can't
  be lent or checked in again; approving posts its return and its LOSS
  against the loan, as a lost tool within the limit is; rejecting leaves it
  on loan to the borrower.
- **Reversals:** an adjustment over the limit is not reversed directly, as
  that would undo, or mirror, an approved one on one person's say-so. It is
  put right by an adjustment the other way, which waits for approval.
  Movements says so on the adjustment (`reversalNeedsApproval`).
- **What the screens follow:** sign-in and `/auth/me` return the permission
  codes the user's roles grant, so a role given `approve:write_off` in the
  database sees Write-offs to approve and its controls.

**Consequences:** Migration 045 adds the table, the permission and the two
settings. A store with one store controller needs the admin to approve its
Stores orders and its large write-offs. Screens: Store → Write-offs to
approve, and Settings → Inventory.

**Evidence:** `afrinov-platform/apps/backend/src/modules/procurement/po-approval.ts`,
`procurement.service.ts` (`approve`, `approval`, `awaitingApproval`),
`modules/inventory/write-off-approval.service.ts`, `inventory.routes.ts`, `tool.routes.ts`,
`afrinov-platform/apps/backend/prisma/migrations/20260101000045_write_off_approval/migration.sql`,
`afrinov-platform/apps/backend/integration/write-off-approval.real-http.test.ts`,
`afrinov-platform/apps/frontend/src/pages/WriteOffApprovals.tsx`.

### ADR-029 — A delivery counts on the day it is booked, not its delivery note's date
**Date:** 2026-11-03 · **Status:** Accepted

**Context:** A delivery note can be dated earlier than it is booked. The
ledger booked the stock when it was entered, so month-end closing stock
counted it then, while the received-stock report counted it on the note's
date. A delivery noted 31 Oct and booked 2 Nov was in October's received
stock but not October's closing stock, so the two reports did not add up.

**Decision:** The ledger stays at the booking time: a back-dated note never
changes a month already reported, and the ledger is never rewritten. Goods
receipts record when they were posted (`goods_receipts.posted_at`), and the
received-stock report, its downloads and its paging use that, showing the
delivery note's date beside it ("Booked", "Note dated").

**Consequences:** Migration 046 adds the column, filled for earlier
deliveries from their first RECEIPT, or when they were recorded. A report run
by delivery-note date is no longer offered; the note's date is still on
every row.

**Evidence:** `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts` (`list`),
`inventory.service.ts` (`postGoodsReceipt`),
`afrinov-platform/apps/backend/prisma/migrations/20260101000046_goods_receipt_posted_at/migration.sql`,
`afrinov-platform/apps/frontend/src/components/reports/ReceivedStockReport.tsx`, `src/api/exportReports.ts`.

### ADR-030 — Purchase orders are signed by role and value
**Date:** 2026-11-05 · **Status:** Accepted · **Amends:** ADR-021 (who approves Stores orders)

**Context:** Each approver had a limit in rand including VAT, one signature
approved an order, and the store controller approved the store's own orders.
Afrinov's rule is different: the Procurement Manager approves under R200 000,
and from R200 000 both the Procurement Manager and the Director must, in that
order.

**Decision:** An order is signed by role, by its value in rand excluding VAT.
A project order under the threshold needs the Procurement Manager; at or above
it, the Procurement Manager and then the Director. A Stores order needs the
Procurement Manager at any value, as Stores orders are small. The CEO or
Workshop Manager may stand in on a project order, and the Workshop Manager on a
Stores order; they may sign at any time, with no "away" switch, and the record
shows they stood in. Nobody signs an order twice. Admin signs only by holding a
signing role. An order in another currency is converted at a rate an admin keeps
in Settings, locked on the order at submission, so that nobody raising an order
sets who has to approve it. The threshold is a setting.

**Consequences:** Approval limits are retired: `users.approval_limit` is no
longer read, and is kept so older records keep their history. The APPROVER role
is view only. The store controller no longer approves Stores orders. An admin
must assign the new roles before anyone can sign. Orders approved earlier keep
their approver as a Manager signature, so one from R200 000 goes back for both
signatures if its money changes. An approved order goes back for signing when an
edit raises its value excluding VAT by any amount or changes its VAT rate, as
nobody signed for the new amount; it stays approved when its value falls. Migrations
`20260101000043` and `20260101000044`.

**Evidence:** `afrinov-platform/apps/backend/src/modules/procurement/po-approval.ts`,
`procurement.service.ts` (`submit`, `approval`, `approve`, `update`),
`procurement.routes.ts` (`requireApproveOrder`, `kindsSeen`),
`src/shared/permissions.ts`, `src/modules/settings/settings.service.ts`,
`afrinov-platform/apps/frontend/src/pages/PurchaseOrderDetail.tsx`,
`src/lib/poDocument.ts`, `src/pages/SettingsSections.tsx`.

### ADR-031 — Materials counts items; Stock counts lines; one definition relates them
**Date:** 2026-11-06 · **Status:** Accepted

**Context:** Stock plus Tools never matched Materials, so items looked missing
from the catalogue. Nothing was: all three read the same table. They count
different things. Stock counts lines, an item at a location, so an item in two
places is two; it can't list an item never received, which has no balance.
Tools counts active tools only. The Stores tab already included tools, so a
received tool was counted on both pages, and Materials opened on Stores, so
Project Material was out of sight.

**Decision:** Materials is the one page that counts every item. It opens on All
items, with Stores, Tools and Projects tabs that add up to it, and each item
shows its stock state: in stock, held for a project, out of stock or never
received. One definition serves everything: `catalogueTabOf`, `stockStateOf` and
`summarise` in `modules/inventory/catalogue.service.ts`, read by
`GET /materials/summary`, the rows of `GET /reports/stock-status` and
`check:catalogue`. Stock shows both its lines and the items they make up, and
links to what it can't list.

**Consequences:** A tool's own tab is a view only. `sectionOf` still puts tools
in Stores, so order rules, stock rules and reports are unchanged, and
`?section=STORES` on `GET /materials` still includes them. Stock status keeps
its defaults (active Stores items) and takes `?section=ALL&includeInactive=true`
for Materials, which now shows what an inactive item still holds. An item whose
only stock is held for a project is not "never received", though Stock doesn't
list it, so `notOnStock` and `states.NEVER_RECEIVED` can differ. Add a new way of
counting items here, not on a page. No schema change.

### ADR-032 — Job tracking moves into the platform
**Date:** 2026-11-07 · **Status:** Accepted · **Amends:** the product scope (full project management and production scheduling out of scope)

**Context:** Afrinov tracks each job's progress in ClickUp. Before that it used
the *03 Projects Tracking Schedule* workbook: one sheet per month, each job
broken into steps with planned and actual dates, the person assigned, % complete
and a chart. The business says ClickUp holds the same things, and plans to move
away from it. The workbook's layout was sound but its rules were not: "Actual
End" held the expected finish until a step was done; the baseline was worked out
from gaps, so editing a step moved the plan; variance compared durations, not
dates; completed jobs were marked by strikethrough; and unfinished jobs fell off
when a month's sheet was rolled over.

**Decision:** Job tracking is in scope. A project holds one or more schedules,
each a named list of steps from a template, with a locked baseline, a forecast
and an actual date per step, progress and the user assigned. A split job has a
schedule per part, a recurring job a new schedule each month on the same
project, and a joint job is tracked on one of its projects, naming the others it
covers. Only the project's manager and Admin change its schedules. Durations and
variance are counted in working days (Monday to Friday, less closed days kept in
Settings), variance by end date, and progress weighted by planned working days.
The Procurement step reads the project's orders and deliveries. Jobs in ClickUp
are not imported. Budgets, step dependencies, resource levelling and workshop
scheduling stay out.

**Consequences:** `01-product/product-scope.md`, `capability-map.md` and
`product-roadmap.md` list job tracking as planned. The work follows
`13-project-management/roadmaps/project-tracking-roadmap.md` in six phases; its
Decisions table records the choices and which of them engineering made and may
change. Until Phase 5's cut-over date, ClickUp stays the record.

**Evidence:** `afrinov-docs/docs/13-project-management/roadmaps/project-tracking-roadmap.md`
(Decisions, Field map, Workbook faults not to copy).

### ADR-033 — An item's status is on Movements, an item is cleared before it is deactivated, and on an inactive item nothing moves
**Date:** 2026-11-06 · **Status:** Accepted

**Context:** Deactivating an item moved no stock, so it reached only the audit
log. All movements had no row for it, and Other changes is limited to Admin and
Store Controller with no download. The inventory report also limited its
movements to the items it showed, active ones by default, so deactivating an
item took its past movements out of the Settings > Data export. An item could be
deactivated with stock on hand: that stock could not be issued, adjusted or
written off, and it dropped out of the default stock value with no approval,
which made deactivating a way round the write-off limit (ADR-028). Deliveries on
an order, returns, reversals, tool check-ins, count differences and order lines
did not check the item at all, so a cleared item could fill up again.

**Decision:**
- The ledger stays the truth for quantities (ADR-002). A status change is not a
  ledger line: it moves no stock and belongs to no one location. It has its own
  append-only record, `material_status_changes`, written in the same transaction
  as the change, and a row on Movements with a null quantity, as a due date
  change has. All movements, an item's history and the downloads show it.
- A status change takes a reason from a list, with a note when the reason is
  Other: Obsolete, Superseded, Supplier discontinued, Created in error to
  deactivate; Back in use, Stock came back, Deactivated in error to reactivate.
  Coded, so the reasons can be reported on. Changes from before this record are
  copied from the audit log with no reason.
- `PATCH /materials/:id/status` is the only way to change status. `active` is
  refused on the general update, not ignored, so nothing can skip the record.
  Changing an item to the status it has does nothing, so a retry is safe.
- An item is deactivated only when clear: no stock on hand anywhere, held for a
  project included; no tool out on loan; no adjustment waiting for approval; no
  draft, pending, approved or part-received order still owing some. There is no
  override: it would reopen the way round the write-off limit. Stock issued to
  someone does not count, as most of it is used and never comes back.
- Inactive means nothing moves: every path that moves stock, and raising or
  sending an order, is refused until the item is reactivated, in the same words,
  naming who to ask. Reactivating needs only a reason, so stock that turns up can
  always be booked. Used up and broken move no stock, so they can still be booked.
- The item's row is the lock: `checkMaterialActive` holds it `FOR SHARE` and a
  status change `FOR UPDATE`, so a movement finishes first and is seen by the
  check, or waits and is refused. Every path takes its balance lock first.

**Consequences:** An inactive item holds no stock unless it did before this rule,
and `check:item-status` lists those; each is reactivated, cleared and deactivated
again. It also confirms each item's flag agrees with its newest status change.
Other changes still names a status change, as the audit trail. A store person
needs someone who can reactivate to hand when a return comes in for an inactive
item. Locations, projects, recipients and suppliers keep their status under
Other changes; this pattern can extend to them. A later lifecycle with a phasing
out stage, no new orders but stock still issued, would replace the active flag.
Migration `20260101000051_material_status_changes` adds the table and only adds;
the pre-flight query is in `docs/engineering/DATABASE_ASSURANCE.md`.

**Numbering:** Recorded first as ADR-032, a number job tracking took at the same
time, and lost from this log when the two merged. Restored here as ADR-033 on
2026-11-07. The comment in that migration still says ADR-032: a migration already
applied is not edited, as its checksum would change.

### ADR-034 — The person collecting a slip confirms it, by counter PIN or signature
**Date:** 2026-11-10 · **Status:** Accepted

**Context:** An issue and a tool loan record a recipient chosen by whoever is at
the counter. Most recipients never sign in, and nothing showed that the person
named took the stock (gap G8, process P-06 step 4 "Unsupported"). Store staff
sign paper slips today. The owner agreed the platform should record proof of
receipt, chose the options below on the prototype of 10 Nov 2026, and answered
that nobody may confirm on another person's behalf.

**Decision:**
- The slip posts first, exactly as before: stock has left the shelf whether or
  not anyone signs, so the ledger says so. A confirmation is a record of its own,
  `receipt_confirmations`, beside the slip (one `issueId`, issue or tool loan),
  and never moves a balance. Issue and check-out, their idempotency keys and
  balance locks are unchanged.
- The person collecting confirms with a counter PIN, a signature drawn on
  screen, or a photo of the signed paper slip. Or the reason they didn't is
  recorded (left, can't, no screen, says the slip is wrong, other), and a real
  confirmation can follow later. A slip is confirmed once: a partial unique
  index allows one row that is not NONE per slip.
- A worker or contractor confirms only their own slip. A machine or site
  can't: the worker or contractor who collected for it confirms, and the slip
  says "collected by".
- A confirmation stores a fingerprint of the slip's lines. A line reversed
  afterwards makes the slip read "changed after it was confirmed".
- A PIN is 4 to 6 digits, typed twice by its owner, kept only as a bcrypt hash
  (cost 10) that no read or audit entry returns. Runs, repeats and repeated
  pairs are refused. A set PIN is replaced only after a reset with a reason. A
  wrong PIN is counted in a transaction of its own, holding the recipient's row,
  so it stands although the confirmation is refused and tries at the same moment
  can't pass the limit (`inventory.receiptPinTries`, 5); then it locks until a
  store controller unlocks it. The PIN is left out of the stored idempotency hash.
- Images sit in `receipt_images`, apart from their record, so they can be
  removed after `inventory.receiptImageKeepMonths` (24, at least 24, or 0 for
  always) and the fact the slip was signed stays. They are personal information
  (POPIA): only `view:reports` sees them.
- `inventory.receiptConfirmation` is off, ask or require; it starts at ask, to
  move to require once the counter is ready. Capturing needs the permission that
  posts that kind of slip; PINs need `manage:recipients`.

**Consequences:** A confirmation proves the hand-over at the counter, nothing
after it. A technician issuing to themselves still confirms with their own PIN,
since recipients are not linked to user accounts. A PIN can be watched or shared,
so each slip shows the method used. Returns and check-ins are not confirmed.
Migration `20260101000053_receipt_confirmations` only adds. A printed slip not
confirmed on screen carries lines to sign on paper. With the setting at require,
the Dashboard counts slips of the last 30 days not confirmed: a window, so the
number can't grow for ever. The server removes images past their keep period
hourly, and `check:receipts` reports the rest, read-only.

**Edge cases (10 Nov 2026):** a review of 33 cases against the merged code,
with the owner's choices, added these rules:
- A tool loan counts as waiting only while a tool on it is still out. Once
  everything is back, the tool is the proof. `check:receipts` lists returned
  loans that were never confirmed, apart from the slips still waiting.
- A disputed slip, of any age, is counted on the Dashboard for whoever corrects
  slips (`reverse:inventory_transaction`: the store controller, with Admin as
  cover), on Ask as well as Required. Issued stock has a Disputed filter.
- While the hand-over is open, only its Skip or Cancel button closes it. A tap
  outside or Escape does nothing until it is done.
- Someone who has since left (inactive) can't use a PIN or sign, but a paper
  slip they signed at the time is accepted as theirs.
- A slip with every line reversed can't be confirmed. The route refuses it
  before any PIN is checked, so no try is counted.
- A PIN unlocked three or more times in 30 days is shown on Recipients and
  listed by `check:receipts` with who unlocked it.
- Before a shorter image keep period is saved, Settings says how many images it
  removes.
- A contractor's staff are set up as their own contractor recipients, each
  with a PIN, and the company as a Site. This is a naming rule, shown on the
  recipient form, and needs no code.
- A disputed slip never holds an image: a dispute is a NONE record, an image
  comes only with the confirmation that settles it, and a confirmed slip can't
  be disputed again. Removing images on schedule can't touch an open dispute.

**Reviewed (25 Nov 2026):** the owner asked whether an issue or tool loan
should move stock only once the person collecting confirms it. Kept as
decided: the slip posts first. The goods have left the shelf whether or not
anyone signs. Holding the stock back would show it as available when it isn't,
so reorder rules wouldn't fire, the next issue would pass the stock floor
(ADR-047) on stock that isn't there, and the next count would show a loss. It
would also leave a tool handed over without a PIN on loan to nobody. ERPs post
a goods issue the same way, with proof of delivery as a later step. Project
material is the one case with a control before stock leaves: the Workshop
Manager's approval (ADR-043), which is also its slip's confirmation. Stores
issues and tool loans have no approval step. Their confirmation records who
took the stock, and an unconfirmed slip is chased. The deployment guide's
go-live day sets every PIN, switches the setting to Required and agrees that
Stores issues and tool loans go over only on the hand-over step. Its upkeep
reviews unconfirmed and disputed slips weekly.

### ADR-035 — Every setting has an effect: idle sign-out is enforced, unread settings are retired
**Date:** 2026-11-11 · **Status:** Accepted

**Context:** Nine settings were stored, shown and editable, but nothing read
them: the session timeout, the three notification switches, the date and time
formats, rows per page, the system description and the default unit of
measure (requirements gap "Settings that do nothing", TD-010). An administrator
changing one would expect an effect. The session timeout matters most: the
threat model names shared shop-floor terminals, and a sign-in lasted a fixed
12 hours whatever the setting said. The owner chose, for each, to build its
effect or take it off the page.

**Decision:**
- **Idle sign-out is enforced by the server.** A sign-in token lasts the idle
  time in `security.sessionTimeoutMinutes` (60; 5 to 720) and carries
  `auth_time`, when the sign-in began. `POST /auth/refresh` issues a new token
  for the idle time from now, for the same sign-in, with the account's roles as
  they are now; it is refused once the sign-in is 12 hours old or the account
  has been deactivated. Every authenticated request is refused with 401 when
  its token is older than the idle time in force now, so a shorter setting
  closes idle sessions at once rather than when their tokens run out. A token
  from before this decision has no `auth_time`; its sign-in counts from its
  issue. The rules are pure functions in `identity/session-policy.ts`.
- **The screen renews while the person works.** `SessionKeeper`, in the app
  shell, records activity (pointer, key, wheel, touch) in storage shared by the
  tabs, renews the token at most once a minute when there has been activity
  since it was issued, warns in the last minute when there has not ("Are you
  still there?", with Stay signed in), and ends the session when the token runs
  out, as a refused request does. A failed renewal for any reason but a refused
  token is tried again after 30 seconds, and a renewal never replaces the token
  of a newer sign-in. The 12-hour limit is not renewable; the warning says so.
- **The default unit of measure is a unit on the list.** It starts a new
  material on the item form, until someone picks another; a unit taken out of
  use since, or a setting that can't be read, starts it on each. The server
  saves only an active listed unit, under its code (`checkUnitOfMeasure`), and
  Settings offers the units in use instead of free text.
- **Seven settings are retired:** `general.systemDescription`,
  `general.dateFormat`, `general.timeFormat`, `general.defaultPageSize` and
  `notifications.enableInAppNotifications`, `…LowStockNotifications`,
  `…PurchaseOrderNotifications`. Nothing sends notifications (no handler reads
  `StockThresholdReached`), stock status and the re-order list already follow
  `inventory.enableStockAlerts`, every date shows one way ("12 Aug 2026,
  14:32") that can't be misread, and lists load more on demand. Settings has no
  Notifications section; its old address opens General.
- Migration `20260101000054_retire_unread_settings` changes data only: it
  deletes the seven rows, gives the two kept settings their new descriptions
  (Settings shows a row's description and the seed never rewrites a row), and
  moves a stored default unit not on the list onto a listed one. Audit history
  of the retired settings stays.

**Consequences:** A setting on the page now does what it says, and one with no
effect is not added: it is built with its effect or not at all. Each
notification switch can return with an alerts feature that reads it. A
shortened idle time signs out everyone idle for longer, at once. Logging out
still only discards the token in the browser; server-side revocation remains
planned. Tests: `session-policy.test.ts`, `auth.routes.test.ts` (session
timeout), `settings.service.test.ts`, `migrations.test.ts`,
`lib/session.test.ts`, `SessionKeeper.test.tsx`, `MaterialForm.test.tsx`,
`SettingsWithEffect.test.tsx`, `SettingsInventory.test.tsx`.

### ADR-036 — Passwords can be changed and reset; two Admins are kept; demo data stays out of production
**Date:** 2026-11-11 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P1, go-live safety) found
that nobody could change or reset a password in the application, although the
seed tells operators to rotate the first admin password after first sign-in
(F1); that an Admin could deactivate or demote any account, including their
own and the last Admin's, after which only direct database access could
recover user management (F2); that behind a reverse proxy every request looks
as if it came from the proxy, so five wrong passwords by anyone blocked
sign-in for everyone (F4, D-36); and that the seed loaded demo items, orders
and a demo ledger in every environment, production included, where the
append-only ledger could never be cleaned and the one-time workbook import
would refuse the database (H1, D-01). The owner approved the recommended
option for each.

**Decision:**
- **Anyone changes their own password** (`POST /auth/password`): the current
  one first, then a new one of 8 to 128 characters that differs from it. The
  change ends every other sign-in of the account, since
  `users.password_changed_at` is checked on every request and a sign-in that
  began before it is refused with 401; this one carries on with the fresh
  token returned. Rate limited as sign-in is.
- **An Admin sets a temporary password for someone else**
  (`POST /users/:id/password`, `manage:users`), never for themselves. It ends
  the person's current sign-ins and sets `users.must_change_password`. Until
  they choose their own, the server accepts only `GET /auth/me`,
  `POST /auth/refresh` and `POST /auth/password` from them (403 otherwise),
  and the screens show only the change-password form. It also clears the
  account's wrong-password count. Both are logged (`PASSWORD_CHANGE`,
  `PASSWORD_RESET`), never the password.
- **Two Admins are kept.** The owner's rule is that the second Admin is
  another person holding every permission, so that one can reset the
  other's password. A change that would leave no active account with the
  Admin role is always refused; once two active Admins exist, one that would
  bring them back to one is refused too (`MIN_ADMINS`). The system starts with
  one, so until a second is named, Settings → Users and the Dashboard warn
  Admins. Nobody deactivates their own account or takes away their own Admin
  role. Account changes take an advisory lock, so two Admins can't remove each
  other at once.
- **The proxy is named.** `TRUST_PROXY` lists the reverse proxy's address or
  range; only those are believed for `X-Forwarded-For`. `true` and hop counts
  are refused at start-up. Sign-in is also limited per account: 10 wrong
  passwords in 15 minutes and the account waits, in memory, per process.
  `12-operations/reverse-proxy.md` gives the proxy setup.
- **Demo data only on request, never in production.** The seed always loads
  permissions, roles, settings and the admin account; it loads the demo
  business only with `SEED_DEMO_DATA=true`, and refuses that flag, writing
  nothing, when `NODE_ENV` is production (`db/seed-plan.ts`). The test
  database seed and CI ask for it.
- Migration `20260101000055_password_change` adds the two columns; existing
  accounts keep their passwords.

**Consequences:** A forgotten password is an Admin's five-minute job for the
other Admin. An Admin who leaves is replaced before their account is
deactivated: give a third person the role first. The first admin's password is changed in the app; the
`db:rotate-admin` script stays for an account nobody can sign in to.
Production is seeded empty of stock, so the cutover imports into it once,
after the count, and the pilot and parallel run use a rehearsal copy
(`workbook-replacement-roadmap.md`). Backups follow
`12-operations/backup-and-recovery.md`, tested on a copy; who runs them and
where copies go are recommended there (encrypted, in South Africa, two places)
for the owner to confirm. Logging out still
only discards the token in the browser (system audit F7, phase P6). Tests:
`identity.service.test.ts`, `auth.routes.test.ts` (passwords),
`login-throttle.test.ts`, `session-policy.test.ts`, `config.test.ts`,
`seed-plan.test.ts`, `PasswordForms.test.tsx`, `PoSigningRoles.test.tsx`.

### ADR-037 — A backup service backs up, copies off site, tests restores and reports to the Dashboard
**Date:** 2026-11-11 · **Status:** Accepted

**Context:** Once the workbook is retired the database is the only record of
stock, and the repository had no backups (system audit H2, risk OPS-01). A
written procedure (ADR-036) relies on someone remembering it every evening.
The owner asked for backups to be implemented, with the recommended owner and
storage: run by the Admin who looks after the server, encrypted, kept on a
second disk and in cloud storage in South Africa.

**Decision:**
- **A backup service** (`apps/backend/backup`, the `backup` service in
  Compose) takes one backup a day at `BACKUP_AT` (18:30, South African time).
  It dumps the database, checks the dump lists the tables it should, encrypts
  it with a passphrase file (AES-256, gpg), keeps it on the backup disk for
  `BACKUP_KEEP_DAYS` (7) and copies it to the off-site store named in
  `BACKUP_REMOTE` with rclone, under `daily/` and, on the 1st, `monthly/`.
  Nothing unencrypted is written to disk. rclone keeps the choice of cloud
  provider open; retention and the deletion lock are the store's own rules.
- **The restore test** (`restore.sh latest --drill`) restores the newest
  off-site copy into a new database, compares movements, balances, units on
  hand, users and migrations with the figures taken at backup time (counted
  before and after the dump, so a copy taken while nothing moved must match
  exactly), records the result and drops the copy. A real restore uses the same
  script without `--drill` and keeps the database; it never restores over an
  existing one.
- **Each run is recorded** in `backup_runs` (migration
  `20260101000056_backup_runs`), written only by the backup service.
  `GET /backups/status` (manage:settings) turns the runs into a state:
  a backup is late after 26 hours, failed, or kept on the server only; a
  restore test is due after 92 days, or failed. Admins see a **Backups** card
  on the Dashboard when anything needs them, and Settings → Data & backup
  shows the state and the latest runs.
- **CI** builds the backup image and runs a backup to an off-site folder and a
  restore test after the integration tests; both must be recorded as OK.

**Consequences:** Backups no longer depend on anyone remembering them, and a
failure is visible to the people who can act on it the next time they open the
Dashboard. Without a key, each night's run is recorded as failed; without
`BACKUP_REMOTE`, backups stay on the server and the Dashboard warns. The key,
the backup disk and the cloud store are set up by hand on the server
(`12-operations/backup-and-recovery.md`); losing every copy of the key loses
every backup. The off-site store is Azure Blob Storage in South Africa North,
geo-redundant to Cape Town, set up by `backup/azure-setup.sh` (adopted on the
owner's instruction, 2026-11-11, because Afrinov's email already runs on
Microsoft 365): files locked for 30 days, and access that can't delete,
renewed yearly. Point-in-time recovery is not covered. Tests:
`backup-status.test.ts`, `backups.real-http.test.ts`, `lib/backups.test.ts`,
and the CI drill.

### ADR-038 — Locations, suppliers and projects close only when nothing still depends on them; a project's status decides whether it is active
**Date:** 2026-11-12 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P2, closing things safely)
found that items follow "inactive means nothing moves" (ADR-033), but
locations, suppliers and projects could be closed while work still depended
on them. A location could be deactivated with stock on it, which could then not
be issued, moved, adjusted or counted, and with tools out on loan that could
never be checked back in (A1, A2). Receiving against an order didn't check the
location was open (A3), and a counter receipt read an item's status before
holding its row (A5). Tools could be lent to a completed project (B1).
Deactivating a supplier refused every delivery against their open orders (D2).
Completing a project checked only its schedules, and cancelling or archiving it
checked nothing (E1, D4). A project's `active` flag and its status were set
separately and could disagree (E2). The owner approved the recommended option
for each.

**Decision:**
- **A location is deactivated only when clear:** no stock on it (Stores or a
  project's), no tool out on loan from it, no adjustment waiting there, not
  where project deliveries are booked, and no active location inside it.
  `GET /locations/:id/deactivation-check` lists what is in the way; the screen
  shows it first. Every movement holds the location's row `FOR SHARE`
  (`checkLocationActive`, stock counts, counter receipts) and deactivation
  holds it `FOR UPDATE`, so the two can't pass each other, as for items.
- **A tool comes back even if its location has closed:** check-in takes a
  `locationId` to put it elsewhere, and a lost tool is written off without its
  location being open, since its return and write-off cancel out there.
- **Every way stock arrives checks the location is open**, receipts against an
  order included; counter receipts use `checkMaterialActive`.
- **No tool is lent to a completed or cancelled project**, as no stock is
  issued to one.
- **An inactive supplier gets no new orders or quotes, but orders already
  raised still go through and are received.** Deactivating lists their open
  orders.
- **A project is completed, cancelled or archived only when nothing still
  depends on it:** no order still open (drafts included), no Procurement RFQ
  still in draft or sent, no tool out on loan to it, no write-off of its stock
  waiting; completing also needs every schedule done or cancelled (ADR-032).
  `GET /projects/:projectNumber/closing-check?to=COMPLETED|CANCELLED` lists what
  is in the way. Issuing, lending and ordering for a project hold its row
  `FOR SHARE`; closing holds it `FOR UPDATE`.
  *Departure from the recommendation:* stock held for the project does not
  block closing, because Leftovers moves that stock to Stores only once the
  project is closed; requiring it first would make every project with stock
  impossible to close. Sales RFQs don't block either: they record prices
  asked for and are never awarded or closed.
- **Status decides whether a project is active:** Completed and Cancelled are
  inactive, every other status active; the separate flag is no longer taken
  from the API or the project form. Migration
  `20260101000057_project_status_decides` lines the flag up with status and adds
  two database checks: status is one of the five values, and `active` agrees
  with it. That makes the recommended `check:project-status` report
  unnecessary: the database refuses a disagreement.

**Consequences:** Closing a location or a project can now take a few steps
(move the stock, check the tools in, cancel the drafts) and the screen says
which. A project's stock still shows under Leftovers after it closes. Reopening
a project is a status change, and it becomes active again. Tests:
`location.service.test.ts`, `project.service.test.ts`,
`tool-loan.service.test.ts`, `goods-receipt.service.test.ts`,
`closing-safely.real-http.test.ts`, `materials-sections.real-http.test.ts`,
`ClearFirstDialog.test.tsx`, `SupplierMaster.test.tsx`,
`mockMaterialSections.test.ts`.

### ADR-039 — Controls: who prices, closes and switches off checks, and what is recorded
**Date:** 2026-11-12 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P3, controls) found ways
round the two-person checks and gaps in what is recorded. The store controller
could set an item's unit cost and then write it off under the approval limit
(C1); a cost change kept no history (C3); a large write-off could be split into
small ones (C2). Changing an approved order's terms didn't send it back for
signing (D1). Two API-only routes booked stock with no count or order (D3).
Anyone with `manage:projects` (store, Procurement, Sales) could complete or
cancel any project (E3). Sign-ins left no record (F3). Nothing linked a
recipient to a user account, so issuing to oneself went unseen (F5). The ledger
and who was blamed for losses needed only a sign-in (F6). Switching off either
approval setting said nothing about removing the second person (C9), and one
button reset every setting at once (C10). The owner approved the phase and
answered no question, so each finding takes its recommended option.

**Decision:**
- **The unit cost is Procurement's and Admin's** (`edit:unit_cost`). Setting it
  on a new item or changing it needs the permission; a change needs a reason.
  Each change is a row of `material_cost_changes` (before, after, reason, who,
  when), shown on the item's page (`GET /materials/:id/cost-history`). A body
  that changes only the cost needs `edit:unit_cost` alone. A cost of 0 counts
  as no cost: the write-off waits for approval.
- **Write-offs are judged over a week.** A write-off's value is added to what
  the same person wrote off of the same item in the last 7 days
  (`WRITE_OFF_WINDOW_DAYS`), less reversals and those someone else approved;
  over the limit, it waits. Manual adjustments, count differences and lost
  tools all use it. A waiting request records `recentValue`.
- **An approved order's signed terms are signed for.** Changing payment terms or
  milestone, settlement discount, penalties, project, delivery method, address,
  country, destination or shipping terms sends it back for signing, as a price
  rise does (`SIGNED_TERMS`). Contacts, notes and dates don't.
- **Every delivery is counted in on Receive stock.** `POST
  /purchase-orders/:id/receive` and `POST /stock-items` are retired: they refuse
  every request (400) with a pointer to Receive stock, as confirm-delivery does.
  `StockItemService` is removed.
- **Closing a project takes `close:project` (Admin) or being its manager.**
  Completing, cancelling and archiving it, and changing its manager (so nobody
  makes themselves manager to close it), are checked with the project's row held
  `FOR UPDATE`. Creating and editing stay with `manage:projects`.
- **A sign-in log.** Each sign-in, wrong email or password, attempt held back by
  the account limit, and sign-out (`POST /auth/logout`, new) is a row of
  `sign_in_events` with the address and browser, kept 12 months by the server's
  hourly sweep, and listed for Admins (`GET /sign-ins`, Settings → Security).
  Writing it is best-effort: a sign-in isn't refused because its row failed. A
  sign-in left alone ends when its token runs out, which writes nothing.
- **A recipient can name its user account** (`recipients.user_id`, unique; a
  worker or contractor only). A slip whose recipient is the account that posted
  it is listed by `GET /reports/self-issued` (last 30 days, `view:audit_log`)
  and shown on the Dashboard. *Choice within the recommendation:* flagged, not
  refused, because one store controller works the counter alone.
- **The ledger is a report.** Movements, its summary, actors and export, an
  issue's outcomes, the tool list and a loan's history need `view:reports`.
  Write-offs by the person responsible also need `adjust:inventory` or
  `approve:write_off`. Every role holds `view:reports` today, so nobody sees
  less now.
- **Switching off a two-person check needs a reason.** Turning off
  `inventory.requireWriteOffApproval` or
  `purchaseOrders.requireApprovalBeforeProcessing` is refused without one; the
  reason is kept in the setting's audit entry. Their descriptions say what
  switching off removes, and the Dashboard tells Admins while either is off.
- **"Reset to defaults" resets one section, after a preview.**
  `GET /settings/reset-preview?category=` lists each setting not at its
  default; `POST /settings/reset` takes the `category` and writes only those.

Migration `20260101000059_controls` (numbered after main's `…058_sales_rfq_equipment_lines`) adds the two tables, the recipient's
account link, the two permissions with their grants, and the two settings'
new descriptions.

**Consequences:** The store controller asks Procurement to price an item. A
project's manager, or an Admin, closes it; a project with no manager is closed
by an Admin. Scripts or tools that called the two retired routes must post a
goods receipt or a counter receipt instead. Tests: `material.service.test.ts`,
`write-off-limit` callers' tests, `procurement.service.test.ts`,
`project.service.test.ts`, `auth.routes.test.ts`, `sign-in-log.test.ts`,
`settings.service.test.ts`, `inventory.routes.test.ts`,
`controls.real-http.test.ts`, `procurement.real-http.test.ts`,
`MaterialDetail.test.tsx`, `projectClose.test.ts`, `SignInLog.test.ts`,
`DashboardControls.test.ts`.

### ADR-040 — Stock accuracy: returns to suppliers, receipt corrections, over-delivery, damaged tools, honest counts and a trustworthy import
**Date:** 2026-11-12 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P4, stock accuracy and
corrections) found real store situations the ledger couldn't record cleanly.
Goods going back to a supplier could only be written off as a loss (A6). A
wrong receipt against an order couldn't be reversed, so the order stayed
overstated (A7). Over-deliveries had no path (A8). A tool checked in damaged
could be lent straight out again (B2). Tool check-out and check-in, and moving
leftovers, weren't retry-safe (B3). Counts showed the book figure (C4), didn't
say whether they covered everything (C5), couldn't count a project's stock
(C6), and one movement held the whole sheet back (C7). The live import of
12 November 2026 found the dry run passing part units on counted items that the
real import then refused, one at a time (H6). The owner approved the phase and
answered none of the questions (Q1–Q3), so each finding takes its recommended
option.

**Decision:**
- **Return to supplier** is a movement of its own, `RETURN_TO_SUPPLIER`,
  against a line of a posted receipt (`POST /goods-receipts/:id/lines/:lineId/return`),
  with a reason and the supplier's reference, kept in `supplier_returns`. It is
  not a loss, so it needs no write-off approval. Against an order, the line's
  received quantity goes down and the order goes back to partly received or
  approved: it owes the goods again. A closed or cancelled order keeps its status.
- **A receipt line against an order is reversed with its order**, on the
  ordinary reversal (`reverse:inventory_transaction`, with a reason): same
  effect on the order. Each posted receipt line now records its movement
  (`goods_receipt_lines.transaction_id`); one posted before is matched when it
  is its receipt's only line like it. A line partly sent back isn't reversed,
  and a return isn't reversed (the goods are received again instead). A whole
  order received at once (retired in ADR-039) stays unreversed.
- **Over-delivery** up to `purchaseOrders.overDeliveryPercent` of the ordered
  quantity (default 0%) is received with a reason per line
  (`goods_receipt_lines.over_delivery_reason`), checked when recorded and when
  posted. The order line shows more received than ordered.
- **A damaged tool is held for repair** (`tool_repairs`): not lent until marked
  repaired or written off as damaged, the write-off going through the
  write-off rules and closing the repair when it posts. Moving a held tool
  moves its hold, oldest first, splitting a row when part of it moves.
- **Tool check-out and check-in, and both leftover moves, take an
  Idempotency-Key**, sent by the Tools and Leftovers screens.
- **Counts**: a sheet (`GET /stock-counts/sheet`) per location and stock, Stores
  or one project's, opened at the database's time. `inventory.blindCounts`
  (default off) leaves the book figures off it, and a line counts as moved when
  anything was posted to it after the sheet opened. A count is FULL or SPOT; a
  full one lists every item with stock there, blanks confirmed as 0. A line
  that moved is held back for a recount and the rest post.
- **The import's dry run checks whole units**, against the database's unit
  list when it can read one, or else the units counted at release, and reports
  every counted item holding part of a unit (`PART_UNIT`) and every unit not on
  the list (`UNLISTED_UNIT`) as blocking. The real import names them all at once.

Migration `20260101000064_stock_accuracy` adds `tool_repairs`,
`supplier_returns`, the movement type, the two receipt line columns and the two
settings.

**Consequences:** The store can put a delivery right without inventing a loss,
and an order's received quantity stays true. A blind count needs the sheet
opened before counting; the count screen does that. Counts and receipts
reported before this ADR read as Spot counts of Stores stock. Tests:
`tool-loan.service.test.ts`, `stock-count.post.test.ts`, `unit-check.test.ts`,
`inventory.service.test.ts`, `stock-accuracy.real-http.test.ts`,
`opening-balances.real-http.test.ts`, `StockCount.test.tsx`, `Tools.test.tsx`,
`TransactionDrawer.test.tsx`, `OrderReceiptLines.test.ts`,
`mockApi.mutation.test.ts`, `mockDelivery.test.ts`.

### ADR-041 — Reports say what their figures mean: South African days, closed months, stocked locations, waiting write-offs, long order histories and Stores items on project issues
**Date:** 2026-11-15 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P5, reports and what figures
mean) found figures that read one way and meant another. Days and months were
UTC, so a movement posted between midnight and 02:00 in South Africa landed on
the day or month before (G2). A past month's stock was rebuilt from the ledger
but valued at today's unit costs, so its report changed whenever a price did
(G1). A location's "items" counted every balance row it had ever held, so an
emptied rack still showed them (A4). Waiting write-offs didn't say how long
they had waited, the list stopped at 200, and nothing on the Dashboard said
they were there (C8). An order's Activity was cut at its newest entries, losing
how it started (D7). The Issue screen refused Stores items on a project's
issue that the server accepted (E4). The owner approved the phase and answered
none of the questions, so each finding takes its recommended option.

**Decision:**
- **Days and months are South African** (UTC+2 all year, no daylight saving):
  `saDayStart`, `saDayOf`, `saToday`, `saMonth`, `saYear` and
  `saMonthRange` (`src/shared/dates.ts`) are the one definition, used by every
  date filter, the reports' default periods, goods receipt numbers and tool
  due days. The frontend's `today()` and `saDay()` (`src/lib/dates.ts`) match.
- **A month is closed by an Admin** (`manage:settings`) once it is over
  (`POST /month-closes`): its stock report is kept as it stands
  (`month_closes.report`) with every item's unit cost then
  (`month_close_prices`). The month's report returns what was kept
  (`valuedAt: CLOSED`, `closed`), and stock used in a closed month is valued
  at its kept prices. Any other period says it is valued at today's prices
  (`valuedAt: TODAY`). It is opened again only with a reason
  (`POST /month-closes/:month/reopen`), which drops what was kept; both are in
  Activity (`MONTH_CLOSE`, `MONTH_REOPEN`). Quantities need no closing: the
  ledger posts corrections at the time they are made, so a past month's
  quantities never change.
- **A location counts the items it holds now** (`inventoryCount`: items with
  stock above 0) and how many of them are held for a project
  (`heldForProjectCount`). What guards deleting it is unchanged.
- **Waiting write-offs say how long they have waited** (`daysWaiting`, in
  South African days, or how long one waited before it was decided), page 50 at
  a time with a cursor, and the Dashboard shows how many wait and the oldest
  (`GET /adjustment-requests/summary`), from 7 days in a warning colour.
- **An order's Activity returns every entry** unless a page is asked for
  (`?limit`, `?before`); the screen shows the newest 50 and "Show older".
- **A Stores item goes on a project's issue**, as the server already allowed:
  the Issue screen offers Stores items alongside the project's material.

Migration `20260101000065_reports` adds `month_closes` and
`month_close_prices`.

**Consequences:** A report means the same thing wherever it is read, and a
closed month's figures are the ones management saw. Reports of periods
before this ADR move by up to two hours at each end. Closing is a deliberate
step: until a month is closed, its report is valued at today's prices and says
so. Tests: `sa-dates.test.ts`, `month-close.service.test.ts`,
`month-end.service.test.ts`, `consumption.test.ts`, `report.service.test.ts`,
`reports.real-http.test.ts`, `datesSouthAfrica.test.ts`, `MonthEnd.test.tsx`,
`LocationStock.test.ts`, `WriteOffApprovals.test.tsx`, `DashboardControls.test.tsx`,
`PoActivity.test.tsx`, `IssueStock.test.tsx`, `mockStoresToProject.test.ts`.

### ADR-042 — Housekeeping: retry-safe creates, drafts always cancellable, dated exchange rates, a server sign-out, manage:roles retired, a second store controller and browser tests in CI
**Date:** 2026-11-15 · **Status:** Accepted

**Context:** The system audit at `c888bbf` (phase P6, housekeeping) found small
gaps. Creating a supplier, an order or an RFQ took no retry key, so a retry
after a dropped connection made a second record (D5). With cancelling switched
off, a draft couldn't be cleared away (D6). Exchange rates are typed in by hand
and nothing said how old they were, though they decide who signs a foreign
order (D8). Signing out only cleared the browser, so a copied token worked
until its idle time ran out (F7). `manage:roles` was granted and checked by
nothing (F8). With one store controller, Admin is the only approver of their
write-offs and their only cover (H4). The Playwright browser tests ran in no
workflow (H5). The owner approved the phase and answered no questions, so each
finding takes its recommended option.

**Decision:**
- **Creating a supplier, purchase order or RFQ takes an Idempotency-Key**, as
  the stock movements do: a retry with the same key and body returns the first
  record, and the same key with different details is refused
  (`IDEMPOTENCY_KEY_REUSED`). The forms send one per submission.
- **A draft order can always be cancelled.** `purchaseOrders.allowCancellation`
  governs orders once submitted.
- **An exchange rate says when it was last changed**: on Settings, and on the
  approval panel of an order that has not locked a rate yet
  (`GET /purchase-orders/:id/approval` returns `rate: { setAt, days, stale }`).
  Over 30 days it is called out, before the order is submitted at it.
- **Signing out ends the sign-in on the server.** `POST /auth/logout` sets
  `users.signed_out_before` to one second after the sign-in began; the
  authentication hook refuses any sign-in that began before it, as it does one
  older than a password change. The token, and any copy of it, stops working
  at once. A sign-in begun later, on another computer or a moment after, carries on,
  so a slow sign-out can't end the next person's session.
- **`manage:roles` is retired**: removed from the code, its row deleted.
  Roles stay fixed in code.
- **A second person holds the store controller role** (no code): an account
  for whoever covers the store, who approves the store controller's write-offs
  over the limit and covers when they are away. The go-live guide says so.
- **The browser tests gate a change**: `frontend-ci.yml` runs them (`e2e`) in
  Chromium against the real backend and a throwaway database, on frontend and
  backend changes. A sign-out journey is added.

Migration `20260101000066_housekeeping` adds `users.signed_out_before`,
deletes `manage:roles`, and rewrites the cancelling setting's description.

**Consequences:** Signing out on a shared counter computer is final. A person
signed in on two computers who signs out on the one they signed in to first
keeps the later one. Frontend CI now also runs on backend changes, and takes a
few minutes longer. Tests: `auth.routes.test.ts`, `procurement.service.test.ts`,
`rate-age.test.ts`, `housekeeping.real-http.test.ts`, `PoDrafts.test.tsx`,
`RateChanged.test.tsx`, `e2e/sign-out.spec.ts`.

### ADR-043 — Project material is issued on the Workshop Manager's approval; Stores stock has nothing to do with projects
**Date:** 2026-11-16 · **Status:** Accepted

**Context:** Project material comes in through the store and goes straight to
the workshop floor (ADR-027). The storeman issued it at the counter, and the
worker collecting it confirmed the slip with a PIN or signature (ADR-034).
The material goes to the workshop rather than to one person, so a worker's
PIN proved little, and nobody who answers for the floor signed off on what
reached it. The owner asked that the Workshop Manager approve project issues
before the stock moves, and answered the questions on 16 Nov 2026: the
Director stands in; the approval replaces the collector's confirmation on a
project slip; less than was asked may be approved; approval is always
required, with no bypass for urgent cases and no setting to switch it off;
the storeman may cancel their own request. Separately, leftovers moved to
Stores are Stores stock and nothing else, and Stores stock is not issued to
projects at all, "to avoid confusion". This reverses ADR-041's last point
(system audit E4), and the 3 Nov rule that a leftover kept its item's project
and was offered on that project's issues.

**Decision:**
- **The storeman asks; the Workshop Manager approves.** On Issue stock, an
  issue with a project is sent for approval (`POST /issue-requests`,
  `issue:inventory`): nothing moves. It is checked as the issue will be
  (recipient, open project, active items and locations, whole units, no
  tools), and what other waiting requests ask for counts against the stock
  held for the project, so two can't wait for the same stock. `POST
  /inventory-issues` refuses a project (400).
- **Approving posts the issue.** `POST /issue-requests/:id/approve`
  (`approve:project_issue`) posts the slip for the quantities approved, each
  line in full unless given less, 0 leaving a line out, at least one issued.
  The movement is the storeman's, as an approved write-off is its asker's.
  The issue's own checks run again, so stock that moved since is refused
  (422) and the request keeps waiting. Only the Workshop Manager approves, or
  the Director standing in (`stand_in`); Admin approves only by holding one of
  those roles, as with orders (ADR-030); nobody decides their own request.
- **The approval is the slip's confirmation.** Approving writes a
  `receipt_confirmations` row with method `APPROVAL`, no signer, the slip's
  fingerprint, and the approver as captured_by. The collector's PIN,
  signature or paper slip isn't asked for on a project slip; the slip shows
  "Approved by …". This amends ADR-034 for project slips: there, nobody
  confirmed on another's behalf.
- **Rejecting and cancelling post nothing.** The Workshop Manager or the
  Director rejects with a reason; the storeman who asked cancels their own
  with a reason. Each decision is in the audit log (`ISSUE_REQUEST`,
  `_APPROVE`, `_REJECT`, `_CANCEL`).
- **A project issue takes only the project's own stock.** Every line of a
  request is stock held for its project; Stores stock is never issued to a
  project, and stock held for a project only to that project
  (`checkIssueStock`).
- **A leftover is Stores stock first.** A Projects item's Stores stock (from
  before stock was held for its project) isn't issued at all
  (`refuseProjectsItemFromStores`); it moves to Stores from Project leftovers,
  now at any time, as only an open project's held stock waits for it to close.
  Nor is a Projects item received at the counter as Stores stock.
- **A project with an issue waiting can't close**: it is a blocker, as a
  waiting write-off is (ADR-038).
- **Issues to approve** (`/stock/issue-approvals`) lists what waits, with
  what is held for the project at each line now, and the decided ones; the
  Dashboard shows how many wait and the oldest, from 2 days in a warning
  colour (`GET /issue-requests/summary`).

Migration `20260101000067_project_issue_approval` adds `issue_requests` and
`issue_request_lines`, the `APPROVAL` receipt method (its CHECK now allows an
approval with no signer), and `approve:project_issue` for the Workshop
Manager, the Director and Admin.

**Consequences:** Project material reaches the floor only when the Workshop
Manager acts: when they are away, the Director must. Consumables the workshop
uses on a job are no longer charged to it: a Stores issue carries no project,
so a job's Stock used shows its project material only; past issues keep their
project. A leftover from before stock was held for its project must be moved
to Stores before it is issued. Tool loans to a project are unchanged.
Tests: `issue-request` flows in `project-issue-approval.real-http.test.ts`,
`inventory.service.test.ts`, `material-section.test.ts`,
`project-leftovers.service.test.ts`, `project.service.test.ts`,
`IssueApprovals.test.tsx`, `IssueStock.test.tsx`, `DashboardControls.test.ts`,
`mockStoresToProject.test.ts`.

### ADR-044 — An adjustment waiting for approval can be sent back for changes, amended and sent again, with its history kept
**Date:** 2026-11-17 · **Status:** Accepted

**Context:** An adjustment over the write-off limit waits for someone other
than whoever asked (ADR-028). The approver could only approve or reject it:
one that was nearly right (the wrong quantity, a thin note) had to be rejected
and asked for from scratch, and what linked the two was in nobody's records.
Whoever asked learned of a rejection only by looking under "Rejected or
withdrawn". FR-INV-WF-001 asks for a third decision, request changes; that the
initiator is told the decision and its comments; that they can amend and
resubmit; and for a complete history of submissions, revisions and decisions.
It also restates what ADR-028 already holds: the balance changes only on
approval.

**Decision:**
- **A third decision: request changes.** `POST /adjustment-requests/:id/request-changes`
  (approve:write_off, never on one's own request, a comment required) sets the
  request to `CHANGES_REQUESTED`. Nothing is posted.
- **A request sent back is still open.** It holds its stock as a waiting one
  does: no other adjustment or count of that stock, its item, location and
  project can't be closed, and a lost tool stays on loan
  (`OPEN_ADJUSTMENT_STATUSES`). Otherwise the same difference could be
  corrected twice, once round the request and once when it is sent again.
  Whoever asked may withdraw it; an approver may reject it.
- **Whoever asked amends it and sends it again.** `POST /adjustment-requests/:id/resubmit`
  (only the person who asked) takes a new quantity, reason, note and person
  responsible for an adjustment made by hand, checked as a new one is. One
  from a stock count or a tool takes a new note only: its quantity is the
  count's or the tool's, so to change it the request is withdrawn and the
  count or check-in done again.
- **A request sent again always waits for approval**, even if it is now worth
  less than the limit: an approver asked about it.
- **Every step is kept.** `adjustment_request_events` has a row for each time
  a request is asked for, sent back, sent again, approved, rejected or
  withdrawn, with who, when, their comment, and the request as it stood
  (quantity, reason, note, value). Rows are only added
  (`recordRequestEvent`). The list returns them, and Write-offs to approve
  shows them under History. The audit log still records each step too.
- **Whoever asked is told in the app.** The Dashboard shows "Sent back to
  you", and Write-offs to approve says how many of the person's own were sent
  back, and how many were rejected by someone else in the last 7 days
  (`sentBackToMe`, `rejectedForMe` on `GET /adjustment-requests/summary`).
  There is no email or other message outside the app: the platform sends
  none.
- **A withdrawal is not a rejection.** A request its own asker takes back,
  while it waits or after it was sent back, becomes `WITHDRAWN`, with the
  `WRITE_OFF_WITHDRAW` audit action (the status before, `WITHDRAWN` after,
  and the reason) and a `WITHDRAWN` history step by that person. `REJECTED`
  is only ever someone else's decision. Before this a withdrawal was stored
  as `REJECTED`, and the list showed "Rejected" beside the name of the person
  who had withdrawn it.
- **No saved draft.** The adjustment form is the draft; it is recorded when it
  is submitted.

Migration `20260101000068_adjustment_changes_requested` adds the status, the
events table, and an event for each request already there (asked for, and
approved, rejected or withdrawn where decided).
`20260101000069_adjustment_withdrawn_status` adds `WITHDRAWN` and
`20260101000070_adjustment_withdrawn_backfill` moves to it the requests their
own asker had turned down.

**Consequences:** A request sent back and then forgotten blocks counting and
adjusting that stock until it is sent again, withdrawn or rejected; the
Dashboard card is there so it isn't forgotten. A rejection is pointed out for
7 days only, with no "seen" mark. Days waited are still counted from when the
request was first asked for.
Tests: `write-off-approval.real-http.test.ts`, `WriteOffApprovals.test.tsx`.

### ADR-045 — A tool's write-off follows the write-off workflow step for step; posting is a step of its own
**Date:** 2026-11-17 · **Status:** Accepted

**Context:** A tool is adjusted in two ways of its own: checked in as lost
(written off against its loan) or, held for repair, written off as damaged.
Both already became an adjustment request (ADR-028) and so had approval,
rejection, sending back, withdrawal and history (ADR-044). The owner asked
for full parity with internal stock write-offs, and the gaps were these: a
lost tool's request sent back could only take a new note, so one that partly
turned up had to be withdrawn and the tool checked in again; the Tools page
said "Write-off waiting for approval" even when it had been sent back, and a
loan didn't say so at all; the history showed the approval and the posting as
one step; and whoever asked was told of a rejection or a send-back but not of
an approval.

**Decision:**
- **A lost tool's write-off sent back takes a new quantity and note.** Its
  reason (Loss) and borrower are the loan's and don't change. The quantity is
  at most what is still out on the loan less other write-offs of it waiting,
  in whole units, checked under the locks a check-in takes
  (`ToolLoanService.checkLostAmendment`). Fewer lost means the rest stay on
  loan, to be checked in. `amendable` on the list says what may change: `ALL`
  (made by hand), `QUANTITY` (lost on loan) or `NOTE` (a stock count's
  difference, or a tool held for repair, which is written off whole).
- **The tool record doesn't change before approval.** As before: a lost tool
  stays on loan and can't be checked in again; a repair stays held and can't
  be marked repaired or written off again; this holds while the request is
  sent back, too (`OPEN_ADJUSTMENT_STATUSES`).
- **Posting is a step of its own.** Approving writes `APPROVED` and then
  `COMPLETED` in the same transaction; `COMPLETED` names the movement posted
  (`transaction_id`) and says what was done (the loan's return and write-off,
  or the repair closed). Steps written in one transaction share a time, so
  `seq` keeps them in the order written. Each request already approved gets
  its `COMPLETED` step by migration.
- **The steps are distinct.** A request's status is one of `PENDING`,
  `CHANGES_REQUESTED`, `APPROVED`, `REJECTED` or `WITHDRAWN`; `RESUBMITTED`
  and `COMPLETED` are steps in its history (a request sent again waits, so its
  status is `PENDING`; one completed is `APPROVED`).
- **Every decision reaches whoever asked.** `GET /adjustment-requests/summary`
  adds `approvedForMe` (approved by someone else in the last 7 days) beside
  `sentBackToMe` and `rejectedForMe`, and Write-offs to approve points out
  each.
- **The Tools page shows where a write-off stands.** A loan shows its lost
  tools waiting and sent back apart (`lostSentBack`), a repair its
  `writeOffStatus`, each linking to Write-offs to approve with that status
  (`?status=`). Write-offs to approve labels a request from a tool ("Tool lost
  on loan", "Tool held for repair").

Migrations `20260101000071_adjustment_completed_step` (the `COMPLETED` value,
`seq` and `transaction_id`) and `20260101000072_adjustment_completed_backfill`.

**Consequences:** The same rules, steps and notices apply to a tool's
write-off and any other adjustment: the workflow is one, not two. A repair
write-off still can't be reduced in part, as a repair is written off whole.
`check:units` now counts lost tools sent back as still waiting.
Tests: `write-off-approval.real-http.test.ts`, `WriteOffApprovals.test.tsx`,
`Tools.test.tsx`.

### ADR-046 — A Projects item is added for one project; a project's RFQ and order lines offer its items
**Date:** 2026-11-17 · **Status:** Accepted

**Context:** Since ADR-023 a Projects item was a plain catalogue entry with no
project of its own, any project order could use it, and the screens never
asked for one: the order said which project it was for. In practice project
material is bought for one job, and the owner asked on 17 Nov 2026 that it be
added for its project on Materials, that a project's items not be ordered or
issued for other jobs, and that the buyer find the item by its project when
picking a line on an RFQ. With every Projects item listed on every RFQ, the
buyer would scroll through every job's material once the platform is in use.

**Decision:**
- **Added for its project.** Adding a Projects item on Materials asks for its
  project (open projects only), and saves it on the item's existing
  `project_number`; it is required there. Edit item can change it until the
  item has any stock movements, for whichever project (`checkMaterialChange` refuses a
  change after, as before), and can't take it off. An older item with no
  project can be given its first one at any time, even after stock has moved:
  its history names no project, so there is none to keep. An item added from an RFQ or order line (+ New item)
  takes that RFQ's or order's project; one added before an order has its
  project has none until it is given one.
- **Lines offer the project's items.** On New request for quotation a line's
  item list waits for the RFQ's project ("Choose the project first"), then
  lists the items for that project, then those with no project yet (added
  before items had one), never another project's. Another project's item a
  line already holds stays listed under its own heading, so a draft can still
  show it. New purchase order narrows to the project's items the same way
  once the order has its project.
- **Materials shows it.** The Projects tab has a **Project** column: the
  project each item was added for, or "No project yet".
- **What doesn't change.** The server's rules are as they were: it already
  checks an item's project is open when given and refuses a project on a
  Stores item, and it still lets an order use any Projects item (ADR-023,
  Phase 1). Issuing already holds an item tagged with a project to that
  project (ADR-043). No migration.

**Consequences:** This refines ADR-023 for new items: a Projects item belongs
to one project again, and a new job gets its own items. Older items without a
project keep working and are offered on every project's lines until given
one. Tests: `projectItems.test.ts`, `MaterialsSections.test.tsx`,
`Rfqs.test.tsx`, `PoNewItem.test.tsx`, `PoProjectMaterial.test.tsx`.

### ADR-047 — The stock floor: a balance lock taken before the read, and a database constraint behind it
**Date:** 2026-11-23 · **Status:** Accepted

**Context:** BR-009 says no movement may take any balance below zero, with no
override. Every path that moves stock checks the balance and refuses an
overdraw, inside a transaction, after taking a transaction-scoped advisory
lock on the balance (`lockInventoryBalances`, `src/shared/inventory/balances.ts`).
That lock was never recorded as a decision, and it was the only thing holding
the rule: under READ COMMITTED a balance read before another transaction
commits is stale, and two inserts never wait for each other, so without the
lock two issues of 10 from 15 both pass their check and leave −5 (shown with
two PostgreSQL 16 sessions on 2026-11-23). An examination of the 14 paths that
write the ledger found every one takes the lock before it reads, but nothing
would notice a new path that didn't, or one that read first: no database
constraint, one race test (issues only), and a deadlock answered as a 500.
Removing the transfer's lock in a test then showed a constraint on the balance
alone is not enough: each overlapping recompute summed only the lines it could
see, both stored 4, and the ledger said −2.

**Decision:**
- **The balance lock is the consistency boundary.** A balance (an item at a
  location, held for a project or for Stores) is changed only by a
  transaction holding its advisory lock, keyed on that triple and taken in
  sorted order. Every path follows one order: **lock, then read, check, write
  the ledger line, recompute**. A reading taken before the lock is not used
  for the check. An advisory lock rather than `SELECT … FOR UPDATE`, because
  the balance row may not exist yet (the first movement creates it by
  upsert) and a row that isn't there can't be locked; rather than
  SERIALIZABLE, because that would need a retry loop on every write path and
  change every transaction, not only stock.
- **The database holds the floor too.** `inventory_balances` has
  `CHECK (quantity >= 0)` (`inventory_balances_quantity_non_negative`,
  migration `20260101000073_stock_floor`). It is on the balance, not on
  ledger lines: a line is a signed movement, and a transfer writes −x then +x
  before it recomputes, so only where the balance ends is checked.
- **The recompute takes the balance lock itself.** `recomputeBalance` calls
  `lockInventoryBalances` for its key. A correct path already holds it, and
  the same transaction takes it again at once; a path that skipped it now
  waits, sums the true total and is refused by the constraint, instead of
  storing a stale figure.
- **A refusal by the database reads as a domain error.** `classifyDatabaseRefusal`
  (`src/shared/errors.ts`) answers the floor constraint (SQLSTATE 23514, Prisma
  P2039 or P2010) with 422 `INSUFFICIENT_BALANCE`, the same code a service
  refusal gives, and a deadlock or write conflict (driver kind
  `TransactionWriteConflict`: P2034 in a model query, P2010 when taking the
  advisory lock) with 409 `CONFLICT`, "nothing was saved, try again". Both stay
  at error level in the log, as unmapped Prisma codes are, each with its own
  event (`stock-floor-refused`, `transaction-conflict`): the first means a
  path skipped its check and is a defect to follow up. `classifyPrismaError`
  is unchanged.
- **Guards.** `src/shared/inventory/ledger-writers.test.ts` fails when a file
  not on its list writes the ledger or the balances, or a listed production
  writer no longer takes the lock, or any listed writer no longer recomputes
  the balance (a line written without a recompute leaves the stored balance
  stale, and the floor can't see that). It is a text search, file by file: a
  new path inside a listed file passes it whether or not that path locks, so
  it prompts a review rather than proving every path (TD-027 would).
  `integration/stock-floor-races.real-http.test.ts`
  races each of the seven paths that can overdraw (issue, transfer, write-off,
  reversal, count, tool check-out, return to supplier) with the requests held
  so they truly overlap (`overlapping`, `integration/helpers.ts`), and expects
  one success, one refusal and the ledger and balance agreeing. The refusal is
  422 `INSUFFICIENT_BALANCE`, except when an issue posts while a count is
  open: the count then finds its stock moved and is refused with 409
  `CONFLICT`, to be counted again. It also races two
  transfers in opposite directions, which name the two balances in opposite
  orders: both must succeed, as `lockInventoryBalances` sorts its keys (without
  the sort they deadlock and one is refused with 409).
- **Rollback.** Migrations stay forward-only. The rollback is a reviewed
  script beside the migration, `prisma/rollbacks/20260101000073_stock_floor.sql`,
  run with `prisma db execute`; it changes no data. `prisma migrate resolve
  --rolled-back` does not unmark a migration that succeeded (tried
  2026-11-23), so the constraint is put back by running the migration's own
  script again, which checks for balances below zero first. Until it is,
  `check:issued-stock` reports it missing. The integration suite runs the
  rollback and the migration inside a transaction it undoes, so a broken
  rollback fails CI.
- **A daily reconciliation finds what the floor can't.** A CHECK sees one row:
  it refuses a balance below zero, not a balance that no longer equals the
  sum of its ledger (shown 2026-11-23: an absolute recompute from a stale sum
  stored 4 over a ledger of −2 and passed it). PostgreSQL can't check that
  relationship, so the application keeps it (the lock and the recompute) and
  the backend checks it. Once a day (`StockReconciliationService.runIfDue`,
  ticked hourly from `server.ts`, due after 23 hours) it runs the
  `check:issued-stock` check in one REPEATABLE READ transaction under a
  try-lock, so balances and ledger are compared at one moment and two
  processes never both run it, and records the result in
  `stock_reconciliation_runs` (migration `20260101000074`, kept a year): OK,
  DRIFT with up to 50 problems and the true count, or FAILED in safe words.
  Drift is logged at error level as `ledger-drift`, a check that could not run
  as `stock-check-failed`. `GET /stock-reconciliation/status`
  (`manage:settings`) reads the newest run: LATE when it is a clean run
  older than 26 hours (DRIFT and FAILED keep their state however old). A
  FAILED run is not the day's check, so the next hourly tick tries again.
  Admins see a Dashboard card unless it is OK, and the list under
  Settings → Data & backup. Its rollback drops only that table.

**Alternatives considered:** (1) Write this ADR only: records the choice, but
a missing or misplaced lock still leaves stock below zero unseen. (2) One
posting function every path goes through (`postMovements`): removes the
convention, but rewrites 14 paths that work; deferred, TD-027. (3) A
conditional `UPDATE … WHERE quantity >= x` on the balance row: replaces the
ledger-first recompute (ADR-002) everywhere. (4) SERIALIZABLE isolation:
retries on every write path. (5) A trigger that keeps and checks the balance:
moves the recompute into SQL, harder to test and change; an incremental
trigger (`quantity = quantity + NEW.quantity`) would make the database keep
balance = Σ ledger even without the lock, and is the candidate when TD-027 is
taken up, under its own ADR. (6) The constraint without the lock in the
recompute — **rejected on evidence**: it does not catch two overlapping
defective paths. (7) Reconciliation by hand each week — replaced by the daily
check: a drift was found only when someone remembered.

**Consequences:** A path that forgets the lock or reads before it is refused
(422, logged as `stock-floor-refused`) instead of leaving stock below zero or
a balance that disagrees with its ledger. A deploy onto a database that
already holds a balance below zero stops at the migration's preflight, which
names the balances, changes nothing and points to the recovery: clear the
failed record, correct them in the previous version, install again
(`DATABASE_ASSURANCE.md`; `deployment.md` checks for them before an update).
A balance that drifts from its
ledger by any other route is on the Dashboard within a day. Correct paths
behave as before. Tests: `errors.test.ts`, `server.database-refusals.test.ts`,
`ledger-writers.test.ts`, `stock-reconciliation.test.ts`,
`stock-reconciliation.job.test.ts`, `stockReconciliation.test.ts`,
`SettingsStockCheck.test.tsx`, `stock-floor.real-http.test.ts`,
`stock-floor-races.real-http.test.ts`, `stock-reconciliation.real-http.test.ts`.

### ADR-048 — What the platform keeps of the stock workbook: item codes, spellings of places, packs and data exceptions
**Date:** 2026-12-01 · **Status:** Accepted

**Context:** The stock workbook the platform replaces keeps knowledge the
import used and then threw away. An item's workbook Product IDs went into
free text in `description`, so nobody could find an item by the code they
knew, and the IDs move when rows are inserted. Each spelling of a place
("STORES", "Store room") was mapped in a file and forgotten, so every import
asked again. Paint and flux are bought and counted in tins and bags, but the
platform keeps them in l or kg: 1.5 tins on a counted unit was refused, and on
l it would have been 1.5 l, a fifth of the truth. And every default the import
applied (negative stock taken as 0, the first of two prices, an item with no
place) lived only in a dry-run report. The import already settles these cases
itself (the mapping refresh, ADR-040's dry run); this keeps what it learnt.

**Decision:**
- **`material_codes`**: each item's earlier codes (a workbook Product ID and
  the name its row had), one row each, written by the import. One item may
  have several (repeated rows counted once, rows joined under one SKU); one
  code may belong to several items, as the workbook reused them. Unique per
  item and code. Replaces the description text.
- **`location_aliases`**: each spelling and the one location it means, unique
  by spelling. The import writes those it used, and stops if one already
  means another place (its stock would land where the platform says the
  spelling isn't); the dry run reads them, so a spelling the platform knows
  is suggested as its place (and still marked in the Check column).
- **Packs on items** (`materials.pack_size`, `pack_label`): an item kept in a
  measured unit may say how much one pack holds and what it is called (a 5 l
  tin: l, 5, tin). The workbook's counts and prices are per pack, so the
  import multiplies quantities, and Required Stock for an item kept topped
  up (Project Material keeps none), by the size and divides the price by it:
  1.5 tins at R92 arrive as 7.5 l at R18.40, the same value.
  Stock, issues and the whole-unit rule stay in the unit, so nothing else
  changes. A pack needs both size and label, a size above 0, and a measured
  unit (refused on "each" by the import, the API and, for size and label, the
  database). Screens show the packs beside the quantity ("7.5 l, 1.5 tins").
  The mapping refresh suggests one for an item on "each" holding part of a
  unit whose name gives a volume or weight (5L, 25kg); a length is taken as
  metres, with no pack.
- **`data_exceptions`**: one row per default the import applied, with its
  kind (the dry run's problem code), where it was in the workbook, the item
  or location it is about where that is known, and a status: OPEN, CONFIRMED
  (the default was right) or FIXED, with who, when and a note once it is
  closed. Rows are added; their status changes; none is deleted by the app.
  Kept: negative stock, stock that doesn't add up, missing and conflicting
  prices, a name in two categories, a tool uncounted or checked out, a merged
  repeat, "To be placed", a mapping row changed for the reviewer, an SKU
  joining different names, a rack with no room, a name not on the lists. Not
  kept: Required Stock blank (Stock status already shows Not set) and notes
  that change nothing.

**Consequences:** The import writes these in its one transaction, so they are
there exactly when the stock is. A rollback script removes them and the pack
columns without touching stock (`prisma/rollbacks/20260101000075_workbook_memory.sql`).
The data exceptions have no screen yet: the "Data to check" page that lists
and closes them is the next phase. Tests: `workbook-memory.test.ts`,
`mapping-refresh.test.ts`, `packs.test.ts`, `MaterialForm.test.tsx`,
`opening-balances.real-http.test.ts`, `workbook-memory.real-http.test.ts`.

**Follow-up (2026-12-01, PR #230), recorded without changing the decision:**
the next phase is delivered. The data exceptions are worked through on the
**Data to check** page (Operations), for whoever holds
`manage:data_exceptions` (the store controller and Admin): grouped by kind
with the dry run's advice and, where there is one, a link to the screen that
puts it right (Count stock, the item, Locations, Tools, Projects, Recipients
or Suppliers), and closed once as CONFIRMED or FIXED with an optional note; a
second close, even at the same moment, is refused (409) so the first answer
stands, and each close is audited. A Dashboard card counts the open ones.
Tests: `data-exceptions.real-http.test.ts`, `DataToCheck.test.tsx`.

### ADR-049 — Quality Control: a Quality Engineer, and each project's Quality Control Plan
**Date:** 2026-11-26 · **Status:** Accepted

**Context:** Quality control runs on paper in each project's `05 - Quality`
folder on OneDrive: a Quality Control Plan (QCP, an inspection and test plan)
printed, signed by the workshop and Quality, stamped "QC 1" and scanned, then
the records that prove each step (mill certificates, welder qualifications,
inspection reports, NDE, concessions, the Certificate of Conformance), all
printed and scanned again into the data pack the client receives. An analysis
of the 263 Quality folders under Completed Projects on 25 Nov 2026 found three
generations of QCP; the current one (AFRI-02A-1438-06-05-02-QCP.xlsx, used
since about AFRI-1194) has three stages, Document Review, Material Control and
Workshop Fabrication, with stage 3 rewritten for each item, and each step
coded per party: A Afrinov Workshop, B Afrinov Quality Engineer, C Client;
H Hold, W Witness, R Review, V Verify, S Surveillance, C Certificate. The
report-number column linking a hold point to its record was filled on 20 of
202 QCPs. The owner decided on 25 Nov 2026: QCP, hold-point sign-offs, records
and a generated data pack in the system; a new Quality Engineer role signs
column B and the Workshop Manager column A; the client does not log in, Quality
uploads the copy the client signed; the current layout is the template. This
decision covers phases 1 and 2 of the Quality Control Roadmap (the role and the
plan); sign-offs, records and the data pack follow in their own decisions.

**Decision:**
- **A Quality Engineer role** (`QUALITY_ENGINEER`, migration 76, on its own as
  Postgres can't use a new enum value in the transaction that adds it) holds
  `view:quality`, `manage:quality` and `view:reports`.
- **Who sees a plan:** `view:quality`, held by the Quality Engineer, the
  Workshop Manager, the Director and the CEO, and a project's own manager for
  that project. A Quality section of its own in the menu lists every project's
  plan for those holding the permission; a project's manager opens theirs from the project.
- **A plan is drafted from the template, in code** (`quality/qcp-template.ts`):
  a change to it is a reviewed change, not a setting. Two departures from the
  workbook: "WSP" reads WPS, and stage 3 gains "Data Pack" before "Release to
  Client", as AFRI-1404's plan has it, because the data pack's approval will
  clear that step. Its number is `AFRI-02A-<job>-06-05-02`, the folder scheme.
- **The plan's life.** Rev 0 is drafted with `manage:quality` (the Quality
  Engineer; Admin holds every permission), from the header of the client
  order: item, quantity, order number, drawing and its revision. A draft's
  header, stages and steps are edited freely; steps are numbered from their
  order. Approving asks for the Quality Engineer's role as well, so an Admin
  approves only by holding it (as ADR-043 for project issues), and is refused
  while any step says nothing about how Workshop or Quality takes part. An
  approved plan is never edited: a change is a revision, drafted as a copy
  with a note saying why, which supersedes the one before when approved, the
  earlier one staying in force until then. A draft can be discarded. A
  completed or cancelled project's plan no longer changes.
- **One draft and one approved plan per project**, held by partial unique
  indexes (migration 77) behind the service, which takes the project's row
  `FOR UPDATE` before any change to its plans so two people can't draft two
  plans or approve two revisions at once. A CHECK keeps an approved or
  superseded plan's approval time.
- **Every change is logged** to `audit_log_entries` (entity type QualityPlan:
  CREATE, UPDATE, APPROVE, REVISE, DISCARD). Drafting and revising take an
  `Idempotency-Key`.
- Migration `20260101000077_quality_plans` adds `quality_plans` and
  `quality_plan_steps` and the role's permissions; its rollback,
  `prisma/rollbacks/20260101000077_quality_plans.sql`, drops them and is
  tested inside an undone transaction. The role's enum value stays, as
  Postgres can't remove one.

**Consequences:** Plans are kept in the system from now on; completed
projects stay in OneDrive and nothing is migrated. The plan has no sign-offs
yet: phase 3 adds them (the Workshop Manager's column A, a hold point clearing
only when signed, the record that cleared it), so until then the signed paper
QCP remains the record. A project with a plan still closes as before; phase 3
stops a project closing with an open hold point.

**Evidence:** `quality-plan.service.ts`, `quality.routes.ts`,
`qcp-template.ts`, `permissions.test.ts`, `openapi.test.ts`,
`integration/quality-plans.real-http.test.ts`, `pages/Quality.tsx`,
`Quality.test.tsx`, `usePermissions.test.tsx`, `Sidebar.test.tsx`.

### ADR-050 — Hold points: a Quality Control Plan in force is signed step by step, and a hold point stops the work after it
**Date:** 2026-11-26 · **Status:** Superseded by ADR-056

**Context:** ADR-049 put each project's Quality Control Plan in the system,
but its sign-offs stayed on the printed QCP: each step's "operation / event
clearance signature" per party, and the report number of the record that
cleared it, which was filled on 20 of 202 paper QCPs. The owner decided on
25 Nov 2026 that the Workshop Manager signs column A, the Quality Engineer
column B, and the client does not log in: Quality records the copy the client
signed. The Quality Control Roadmap's phase 3 makes the hold points real.

**Decision:**
- **Only the plan in force is signed.** A draft isn't approved yet; a
  superseded revision no longer counts; a completed or cancelled project's
  plan is closed.
- **Who signs which column.** A by the Workshop Manager (new permission
  `sign:quality_workshop`, and the role itself), B by the Quality Engineer,
  and C recorded by the Quality Engineer naming who signed for the client on
  the copy. Admin signs only by holding the column's role, as for approvals
  (ADR-043, ADR-049).
- **What has to be signed.** A party takes part in a step when its column has
  a check other than S (Surveillance: spot checks, nothing to sign). A step
  is cleared once each party taking part has signed, or when the Quality
  Engineer marks it not applicable with a reason. W (Witness) is signed like
  the others; a client who did not attend after notice is recorded in the
  note. C (Certificate) is signed for now and gains its uploaded certificate
  in phase 4.
- **A hold point stops the work after it.** An H not yet signed is an open
  hold point: no later step, in plan order, can be signed, rejected or
  marked not applicable until it clears. Steps before it can still be signed.
  The rules are pure functions (`quality-progress.ts`) read by the plan page,
  Waiting for me, signing and closing a project alike.
- **A rejection keeps the step open.** A party may reject its part instead of
  signing, saying why; it signs later once put right. Phase 4 links the
  rejection to the NCR it raises.
- **A signature carries its report number**, the QCP's REPORT NUMBER column,
  typed for now; phase 4 links the record itself.
- **Withdrawing.** Whoever gave a sign-off, rejection or "not applicable" may
  withdraw it, with a reason, only while no later step has been signed or
  skipped. Rows are never deleted; the withdrawal is recorded on the row.
- **Revisions keep what was signed.** Approving a revision carries the
  standing sign-offs of the plan it supersedes to the same steps (same stage
  and description) for each party whose check is unchanged, marked as
  carried; a party whose check changed signs again.
- **A project is completed only with no open hold point** on its plan in
  force (a new closing blocker, `QUALITY`, ADR-038). A job called off may
  still be cancelled.
- **Waiting for me** lists, on every plan in force of an open project, the
  steps up to its next hold point in the columns the person signs.
- Every change holds the project's row first, as plan changes do, so two
  signatures can't pass the order check at once. Partial unique indexes keep
  one standing signature per column and one standing "not applicable" per
  step; CHECKs require a reason for a rejection or "not applicable", keep
  "not applicable" to Quality, and record a withdrawal whole. Signing and
  marking not applicable take an `Idempotency-Key`. Each is audited
  (entity type QualitySignOff: SIGN, REJECT, NOT_APPLICABLE, WITHDRAW).
- Migration `20260101000078_quality_sign_offs`; its rollback,
  `prisma/rollbacks/20260101000078_quality_sign_offs.sql`, drops the table
  and the permission and is tested inside an undone transaction. Roll 78 back
  before 76.

**Consequences:** Hold points are signed in the system from now on; the
printed QCP is no longer the record of who signed, once the pilot agrees. The
client's sign-off rests on Quality's word until phase 4 stores the signed
copy. A project with an approved plan can't be completed until its hold
points are signed or marked not applicable.

**Evidence:** `quality-progress.ts`, `quality-progress.test.ts`,
`quality-sign-off.service.ts`, `project.service.ts` (closing blockers),
`integration/quality-sign-offs.real-http.test.ts`, `pages/Quality.tsx`
(`StepDialog`, `QualityWaiting`), `Quality.test.tsx`, `Sidebar.test.tsx`,
`usePermissions.test.tsx`.

### ADR-051 — Quality records: NCRs, concessions, technical queries, the Certificate of Conformance and filed documents, each linked to its step
**Date:** 2026-11-26 · **Status:** Accepted; amended by ADR-056 and ADR-058

**Context:** The evidence that each step of a Quality Control Plan was done
lived in the project's OneDrive Quality folder as signed paper, scanned: NCRs
(FORM-NCR-001), concession requests (FORM-AFRI-QAS-003), fabrication technical
queries (FORM-AFRI-PRJ-009), the Certificate of Conformance, and the
certificates, reports and photos that come from suppliers and the floor.
ADR-050 left a sign-off with a typed report number and the client's column on
Quality's word. The owner decided on 26 Nov 2026: a new Engineer role
approves concessions as Engineering (T. Nkhuna signed AFRI-1404's), the
Quality Engineer closes NCRs, and an upload is at most 10 MB.

**Decision:**
- **One table of records, by kind** (`quality_records`, migration 80): NCR,
  CONCESSION, TECHNICAL_QUERY, COC and DOCUMENT, numbered per project and
  kind (NCR-<job>-001, CR-, TQ-, DOC-, and AFRI-COC-<job> as printed), with
  the paper form's fields kept as JSON and checked by kind in
  `quality-record.service.ts`. A CHECK holds each kind to its own statuses.
- **NCR:** raised OPEN by the Quality Engineer or the Workshop Manager (from a
  rejected sign-off, or on its own), its corrective action recorded
  (CORRECTED), then CLOSED by the Quality Engineer with whether the action is
  effective and whether the originator is satisfied. Not effective sends it
  back to OPEN. **An open NCR on a step stops that step being signed**, and
  a project is completed only with no open NCR.
- **Concession:** PENDING until approved for Quality (the Quality Engineer)
  and for Engineering (the new `ENGINEER` role, migration 79, permission
  `approve:quality_engineering`), in either order; either may reject it with
  reasons. A CHECK keeps an approved one to both approvals. Admin approves
  only by holding the role.
- **Technical query:** OPEN, ANSWERED by the Engineer or the Quality Engineer,
  CLOSED by the Quality Engineer.
- **Certificate of Conformance:** ISSUED by the Quality Engineer against the
  plan in force, filled from its header and the project's client, only once
  no hold point before its step is open (or none at all without a step).
- **Document:** FILED in its data pack section, as the Index lists them:
  drawings, material certificates, welder qualifications and WPS/PQR, NDE,
  visual and dimensional reports, stress relief, trial assembly and tests,
  client signed copies, pictures, other.
- **Files:** PDF, JPEG or PNG, recognised by their first bytes, at most 10 MB,
  sent as `application/octet-stream` with the name in `X-File-Name`, kept in
  `quality_files` (CHECKs on size and type) so every backup holds them.
  Removed only by whoever added one or the Quality Engineer, while the record
  is open or filed, and never the last file of a record clearing a sign-off.
- **A record clears a sign-off.** A sign-off may name its record; its number
  becomes the report number. A **C (Certificate)** check needs a document or
  COC to sign, and the **client's column** needs the client's signed copy,
  filed under Client signed. A record clearing a standing sign-off isn't
  withdrawn until that sign-off is.
- **History:** every step of a record is a row of `quality_record_events`,
  only added, and goes to the audit log (entity type QualityRecord).
  Raising a record takes an `Idempotency-Key`.
- **Revisions:** approving a revision moves the records on the superseded
  plan's steps to the same steps of the new one, as it carries sign-offs.
- **Waiting for me** adds the records waiting for the person's decision:
  concessions to approve, queries to answer or close, NCRs to close.
- Migrations 79 (the role, on its own) and 80; the rollback
  `prisma/rollbacks/20260101000080_quality_records.sql` drops the records,
  their files and history and the link from sign-offs, tested inside an
  undone transaction. Roll back 80, then 78, then 76.

**Consequences:** The scanned paper is replaced by records in the system for
new projects; the files are in the database, so backups grow with them
(check backup size after the pilot's first projects, as ADR-037 expects).
The client's column now needs the signed copy uploaded. The data pack
(phase 5) is built from these records and their sections.

**Evidence:** `quality-record.service.ts`, `quality-sign-off.service.ts`,
`quality.routes.ts`, `project.service.ts` (closing blockers),
`integration/quality-records.real-http.test.ts`,
`integration/quality-sign-offs.real-http.test.ts`, `pages/QualityRecords.tsx`,
`QualityRecords.test.tsx`, `api/qualityFile.ts`, `usePermissions.test.tsx`,
`Sidebar.test.tsx`.

### ADR-052 — The data pack: generated from the records as one PDF, versioned, and approved before Release to Client
**Date:** 2026-11-26 · **Status:** Accepted; amended by ADR-056

**Context:** The data pack is what the client receives: the cover, the index
with each section marked applicable, the signed Quality Control Plan, and each
section's records behind a divider page. On paper it was printed, signed,
stamped and scanned again, as AFRI-1404's 25-page `14 - Data Pack/DATA
PACK.pdf`. With the plan, its sign-offs and the records in the system
(ADR-049 to ADR-051), the pack can be built from them instead. The roadmap
asked for `pdf-lib` before this phase, to merge the uploaded PDFs; the owner
agreed on 26 Nov 2026.

**Decision:**
- **The index** lists the sections in the paper pack's order: cover, index,
  Quality Control Plan (always in), drawings, material certificates, welder
  qualifications/WPS/PQR, NDE, visual and dimensional reports, stress relief,
  trial assembly and tests, concessions/NCRs/technical queries, client signed
  copies, Certificate of Conformance, pictures, other. A section applies when
  the Quality Engineer ticks it; by default when it has records, then as the
  last version chose.
- **Gaps** are listed before generating and kept on each version: an
  applicable section with nothing filed, a document with no file, a step
  before "Data Pack" not cleared, a data book step with no record, an NCR
  still open, a concession still waiting.
- **Generating** (the Quality Engineer, from the plan in force) makes the next
  version, a draft even with gaps, as one PDF: pdfkit draws the cover, index,
  the plan with who signed each column, the dividers and the forms filled in
  the system (NCR, concession, query, COC) from their fields; pdf-lib copies
  in each document's PDFs and images as filed and numbers every page. A file
  that can't be read is replaced by a page saying so and listed as a gap.
  Numbered `AFRI-02A-<job>-06-05-14`, the paper pack's folder.
- **Approving** (the Quality Engineer's role, as for the plan) takes only the
  latest version, with no gaps, from the plan still in force, and nothing
  changed since it was generated (a record, file, sign-off or the plan's
  approval later than it): otherwise it is generated again. A later approval
  supersedes it; one approved pack per project (partial unique index).
- **The plan's last steps wait for it.** "Data Pack" is signed only once a
  pack is approved, and "Release to Client" only with an approved pack and
  an issued Certificate of Conformance (`refuseUntilPackReady`). The steps
  are known by their description, as the template names them.
- Versions are kept with their index, gaps and PDF in `data_packs` (migration
  81). Generating takes an `Idempotency-Key`; both are audited (entity type
  DataPack). Downloading is for anyone who sees the plan.
- **New dependency:** `pdf-lib` 1.17.1 (MIT; no install scripts), in the
  backend only; `npm audit` reports nothing.
- Rollback `prisma/rollbacks/20260101000081_data_packs.sql` drops the packs
  (records stay, so they can be generated again), tested inside an undone
  transaction. Roll back 81, 80, 78, then 76.

**Consequences:** The pack sent to the client is generated, not scanned; it
grows with the files filed (a PDF per version in the database, so check
backup size with the pilot). Release to Client now needs an approved pack and
an issued COC, so a plan without a "Data Pack" step still needs a pack for
release. A plan whose steps are renamed loses those two checks.

**Evidence:** `data-pack.service.ts`, `data-pack-pdf.ts`,
`quality-sign-off.service.ts`, `integration/data-packs.real-http.test.ts`,
`pages/DataPack.tsx`, `DataPack.test.tsx`.

### ADR-053 — The data pack index: a template, a project's index signed on paper, and a pack that holds what it lists
**Date:** 2026-11-26 · **Status:** Accepted

**Context:** ADR-052 built the data pack from a fixed list of 15 sections
matched to record types, ticked when they had records. AFRI-1404's pack shows
the index is not that: it is a document for the job, with items named after
the work ("Dye Penetrant Test", "Pickle and passivate", "Final Assembly"),
edited per job (the Word index has 11 items, the signed one 10), marked
Applicable, signed by Afrinov Workshop (D. Mokoena) and Afrinov Quality
(M. Khoza) on 22/09/2026 and stamped QC 1, after the QCP and before the pack,
and the signed page is itself page 3 of the pack. The owner decided on
26 Nov 2026: the index is printed from the system, signed and stamped on
paper and the scan uploaded; a default template is kept by the Quality
Engineer in the system; it is signed before the pack is approved; it lists
items and Applicable only, as the paper form.

**Decision:**
- **A default template** (`data_pack_index_template_items`, migration 82),
  seeded with AFRI-1404's 11 items, kept by the Quality Engineer (role
  required, as for approvals). Each item may take a document section and
  kinds of form by default; the Index and the QCP are fixed items, once
  each and always applicable; a section or kind is the default of one item
  at most, so every record has one place.
- **A project's index** (`data_pack_indexes`), AFRI-02A-<job>-06-05-01:
  Rev 0 drafted as a copy of the template, then edited for the job (items
  added, renamed, reordered, applicable or not). Each item has a key that
  stays across edits and revisions.
- **Signed on paper.** Print renders Afrinov's index form (the project table,
  item no, description, Applicable, and the approval block for Afrinov
  Workshop and Afrinov Quality left to sign). Uploading the signed, stamped
  scan (PDF, JPEG or PNG up to 10 MB) signs the index. A signed index changes
  only by a new revision, drafted beside it, which supersedes it once its own
  scan is uploaded; one draft and one signed index per project.
- **Records are filed under items:** by the item chosen on the record
  (`quality_records.index_item_key`), else by the item whose default section
  or kind matches it. A record no applicable item takes is listed as outside
  the pack. Filing a record under another item is allowed at any status.
- **The pack follows the index:** the cover, the index page (the signed scan,
  or while unsigned a drawn page saying so), the QCP, then each applicable
  item behind a divider named as the item. Gaps now include an unsigned index
  and an applicable item with nothing filed. A pack names the index it used
  (`data_packs.index_id`) and is approved only when built from the signed
  index in use. The fixed sections of ADR-052 are replaced.
- Drafting and revising take an `Idempotency-Key`; every change is audited
  (DataPackIndex, DataPackIndexTemplate).
- Rollback `prisma/rollbacks/20260101000082_data_pack_index.sql`, tested
  inside an undone transaction. Roll back 82 first: its template uses the
  document sections of 79.

**Consequences:** The index is agreed before the pack is compiled, as on
paper, and the client receives the signed page. Projects drafted their index
from the template as it stood; a later template change doesn't touch them.
The printed form carries "Afrinov" as text until the backend holds the logo
(roadmap 5b). The COC and Dimensional Inspection Report forms (5b, 5c) reuse
the print and signed-copy pieces built here.

**Evidence:** `data-pack-index.service.ts`, `data-pack-index.service.test.ts`,
`data-pack.service.ts`, `data-pack-pdf.ts`, `quality-record.service.ts`,
`integration/data-pack-index.real-http.test.ts`,
`integration/data-packs.real-http.test.ts`, `pages/DataPack.tsx`,
`pages/DataPackIndex.tsx`, `DataPack.test.tsx`, `DataPackIndex.test.tsx`,
`QualityRecords.test.tsx`.

### ADR-054 — Forms printed from the system and signed on paper: the Certificate of Conformance and the Dimensional Inspection Report
**Date:** 2026-11-26 · **Status:** Accepted; amended by ADR-056 (a COC is issued against the approved plan, not after hold points) and ADR-059

**Context:** ADR-053 printed the data pack index for signing on paper and
took the signed scan back. Two more forms in AFRI-1404's pack are filled the
same way: the Certificate of Conformance (AFRI-02A-0000-06-05-11-COC.docx),
signed by Afrinov's Quality Representative and stamped, and the Dimensional
Inspection Report (internal against the detail drawing, external against the
GA drawing): what to measure on each part, with the measured size,
disposition, NCR reference and signatures written in on the floor. ADR-051
issues the COC in the system and the pack drew it, unsigned. The backend's
PDFs carried no logo. The owner decided on 26 Nov 2026 (roadmap 5b, 5c) that
these are record kinds in Records, not tabs of their own.

**Decision:**
- **The backend holds the logo** (`quality/afrinov-logo.ts`, the frontend's
  `afrinov-logo.png`), drawn on the forms, the pack's cover and the index form.
- **Print** (`GET /quality-records/:id/print`) renders a COC or an inspection
  report on Afrinov's layout, pre-filled (`quality/forms-pdf.ts`).
- **Signed copy** (`POST /quality-records/:id/signed-copy`, the Quality
  Engineer or Workshop Manager): the scan, PDF, JPEG or PNG up to 10 MB, kept
  as a record file with `quality_files.signed_copy` set. Taken on an issued
  COC or an open report. In the pack, the latest signed copy takes the drawn
  page's place; a COC or report without one is a gap.
- **The COC** is still issued in the system once the hold points before it
  are signed (ADR-051); the signed copy is its evidence for the client.
- **A Dimensional Inspection Report** is a new kind (`INSPECTION_REPORT`,
  migration 82), numbered AFRI-02A-<job>-06-05-07-NN, raised by the Quality
  Engineer or Workshop Manager with its variant, drawing and description
  (the plan's, unless others), date and parts, each with features A to Z
  (nominal, tolerance, instrument, instrument ID). It is OPEN until the
  Quality Engineer closes it with the disposition written on the signed
  sheet (ACCEPTED or REJECTED; a rejection needs a note naming the NCR);
  that needs the signed copy. It is filed under the index item taking
  Inspection Reports, and clears a certificate step as a filed document does.
  Measured sizes stay on paper (step 2, roadmap 5d).
- Migration 84 adds `signed_copy`, the report's statuses to the status CHECK,
  and `INSPECTION_REPORT` to the default index's Inspection Reports item.
  Rollback `prisma/rollbacks/20260101000084_quality_forms.sql`, tested inside
  an undone transaction, deletes inspection reports; the enum value of 83
  stays (Postgres can't drop one), unused. Roll back 84 first: 84, 82, 81,
  80, 78, 76.

**Consequences:** The client's pack carries the signed and stamped COC and
inspection sheets, as on paper, and the gaps say which are still to sign. The
paper sheet stays the record of the measured sizes until step 2.

### ADR-055 — The Workshop Manager approves a quality plan, and may send a draft back
**Date:** 2026-11-27 · **Status:** Accepted

**Context:** ADR-049 kept drafting and approving a Quality Control Plan with
the Quality Engineer. The owner decided on 27 Nov 2026 that the Quality
Engineer drafts and edits the plan, mainly, and the Workshop Manager may
draft too; that the Workshop Manager approves it, with the Director standing
in as for project issues (ADR-043); and that the Workshop Manager may send a
draft back. A Workshop Manager may approve a draft they wrote.

**Decision:**
- **Drafting** a plan (Rev 0 from the template, editing a draft, starting a
  revision, discarding a draft) takes `manage:quality` (the Quality
  Engineer) or `sign:quality_workshop` (the Workshop Manager). The data pack
  and its index stay with `manage:quality` and the Quality Engineer's role.
- **Approving** takes the `WORKSHOP_MANAGER` or `DIRECTOR` role itself,
  checked in `QualityPlanService.approve` (`QUALITY_APPROVER_ROLES`), so an
  Admin approves only by holding one; the Quality Engineer no longer does.
  Every step must still say how Workshop or Quality takes part. Who signs the
  columns of a plan in force (ADR-050) is unchanged.
- **Sending back** (`POST /quality-plans/:id/send-back`, the same roles)
  needs a note on what to change. The plan stays a draft and keeps the latest
  send-back (`quality_plans.sent_back_note`, `sent_back_by_id`,
  `sent_back_at`, migration 85); each is audited (`SEND_BACK`). The draft
  counts as changed once edited after it.
- **Waiting for me** (`GET /quality-plans/waiting`) lists, for the Workshop
  Manager and the Director, drafts ready to approve (every step says how
  Workshop or Quality takes part) and not sent back unchanged; and for those
  who draft, drafts someone else sent back and not changed since. The
  Director now sees Waiting for me.
- The data pack's plan page reads "Approved by" with the approver's name.
- Rollback `prisma/rollbacks/20260101000085_quality_plan_send_back.sql`,
  tested inside an undone transaction; the approver is decided in code.
  Rollbacks run 85, 84, 82, 81, 80, 78, 76.

**Consequences:** The workshop that builds to the plan agrees it before work
starts, and changes asked of the Quality Engineer are recorded on the draft
rather than passed on by word of mouth. Plans approved before keep their
approver as recorded. A draft has no "submitted" step: it waits on the
approver once every step names how Workshop or Quality takes part.

### ADR-056 — A quality plan is signed on paper, and its signed copy uploaded
**Date:** 2026-11-27 · **Status:** Superseded by ADR-061 · Supersedes ADR-050 · Amends ADR-051, ADR-052 and ADR-054

**Context:** ADR-050 had each step of a plan in force signed in the system,
column by column, with hold points enforced and progress shown. The owner
decided on 27 Nov 2026 that the Operation/Event Clearance Signature is given
on paper, as it is today: once the Workshop Manager approves the plan (ADR-055)
the Quality Engineer prints it; the Workshop supervisor signs column A, the
Quality Engineer column B and the client column C as the work is done; the plan
is stamped; and once every step is signed the Quality Engineer uploads the
scan. The Workshop Manager only approves the plan. No progress figure is kept.

**Decision:**
- **No sign-offs in the system.** `quality_sign_offs` and migration 78 are
  removed outright (nothing was released), with the routes
  `POST /quality-plan-steps/:id/sign-offs`, `…/not-applicable`,
  `POST /quality-sign-offs/:id/withdraw` and `GET /quality-sign-offs/waiting`,
  `quality-progress.ts` and `QualitySignOffService`. Hold points are kept on
  paper. A step keeps its records; on a revision's approval they still follow
  the same step (stage and description).
- **Print for signing** (`GET /quality-plans/:id/print`, `qcp-pdf.ts`): the
  plan in force on Afrinov's paper layout (AFRI-02A-1404-06-05-02-QCP): the
  header, each step's check activity in A, B and C, the clearance signatures,
  report numbers and remarks left blank, and the Name, Signature, Date and
  Telephone rows at the foot, the client's name filled in. A draft or a
  superseded revision isn't printed (409).
- **Upload signed copy** (`POST /quality-plans/:id/signed-copy`, migration 86,
  `quality_plan_signed_copies`, one per plan, in a table of its own so the file
  is never read with the plan): the Quality Engineer's role, the plan in force
  of an open project, PDF, JPEG or PNG up to 10 MB typed from its first bytes.
  A wrong scan is replaced; each upload is audited (`UPLOAD_SIGNED`).
- **Completing a project** waits for the plan in force to be uploaded signed
  (in place of "no open hold point"); a project may still be cancelled.
- **The data pack**: the plan's page is the signed scan, else the plan as
  printed for signing; "the signed plan not uploaded" is a gap, so a pack can't
  be approved without it. The step checks of ADR-052 (a step before "Data Pack"
  not cleared; "Data Pack" and "Release to Client" signed only once the pack is
  approved, `refuseUntilPackReady`) go. A COC is issued against the approved
  plan, no longer after its hold points (ADR-051).
- **Records**: an NCR is no longer raised from a rejected sign-off
  (`raised_from_sign_off_id` goes), an open NCR no longer stops a step being
  signed, and a record no longer backs a sign-off.
- **Who may do what**: `sign:quality_workshop` becomes `contribute:quality`
  (the Workshop Manager's part: drafting plans, raising and filing records,
  ADR-055), created in migration 76. **Approvals and sign-offs** becomes
  **Approvals** (`/quality/waiting`): plans to approve, plans sent back, and
  records to decide. The Quality page shows each plan in force's signed copy in
  place of steps cleared.
- Rollback `prisma/rollbacks/20260101000086_quality_plan_signed_copy.sql`,
  tested inside an undone transaction. Rollbacks run 86, 85, 84, 82, 81, 80, 76.

**Consequences:** The system holds the plan as agreed and as signed, and the
records and pack around it, but no longer knows which steps are signed until
the scan is in, nor stops work at a hold point: that stays with the paper and
the people signing it. The pilot runs the paper the workshop already uses.

### ADR-057 — The default data pack index is built in, not edited in the app
**Date:** 2026-11-27 · **Status:** Accepted · Amends ADR-053

**Context:** ADR-053 let the Quality Engineer keep the default list each
project's data pack index starts from, on a screen of its own. The owner
questioned the need for it on 27 Nov 2026: the list (AFRI-1404's index) will
rarely change, and each project's own index is already edited for the job.

**Decision:** The default list stays, seeded by migration 82, and every
project's index is still drafted from it, its items still taking documents and
forms by default. The screen for editing it goes: the Default data pack index
button on the Quality page, its dialog, and `GET`/`PUT
/data-pack-index-template`. No migration: the table stays, read when an
index is drafted. A change to the standard list is made as a small code
change with a migration; if that becomes frequent, an editor can return under
Settings.

**Consequences:** One screen and two routes fewer, and the "Takes by default"
boxes are seen only when a project's own index is edited.

### ADR-058 — A concession is signed on paper by two Quality Engineers; the Engineer role goes
**Date:** 2026-11-30 · **Status:** Superseded by ADR-062 (the Engineer role stays gone) · Amends ADR-051

**Context:** ADR-051 approved a concession on screen, once by Quality (the
Quality Engineer) and once by Engineering (a separate Engineer role). The
owner decided on 30 Nov 2026 that concessions are hand-signed on
FORM-AFRI-QAS-003, as AFRI-1404's was. The form's "Quality" and "Engineering"
rows are two Quality Engineers (M. Khoza, T. Nkhuna): the same job, not two
roles. Clients don't approve concessions in practice.

**Decision:**
- A concession is raised as before, with the form's Manufacturer / Supplier
  (Afrinov (Pty) Ltd unless another) and Description (the plan's item unless
  another) too. It prints on the QAS-003 layout (`printConcession`,
  `forms-pdf.ts`): the record's fields filled in, the kinds of change and
  what it affects ticked, the approvals, the requester's and a rejection's
  reasons left to sign by hand.
- It is one of the forms printed and signed (`SIGNED_FORMS`): the signed copy
  is uploaded while it waits (PENDING), and once in, the fields no longer
  change. The Quality Engineer then records the outcome signed on it:
  APPROVE, or REJECT with the reasons written on it; both are refused until
  the signed copy is in. In the data pack the signed copy replaces the drawn
  page; an approved one only is in the pack, as before.
- The on-screen two-step approval goes: `quality_approved_*` and
  `engineering_approved_*` and their CHECK leave migration 79.
- The **Engineer** role and `approve:quality_engineering` go: migration 79
  is removed outright (never released), and 80 no longer adds the role.
  Technical queries are answered and closed by the Quality Engineer. Records
  waiting (`GET /quality-records/waiting`) are the Quality Engineer's only:
  concessions to print, sign and decide, queries, NCRs to close.

**Consequences:** The concession on file is the one signed, as the paper
flow has it; the system knows who recorded the outcome and when, not who
signed. A user who held the Engineer role on a test database loses it when the
database is rebuilt.

### ADR-059 — The inspection report keeps its paper rows, and a disposition per part
**Date:** 2026-11-30 · **Status:** Accepted · Amends ADR-054

**Context:** Compared with Afrinov's Word template and the signed AFRI-1404
report, the printed Dimensional Inspection Report squeezed the Measured Size
heading, had tight rows and no "Page 1 of 1"; the template always prints rows
A to L for the floor to add a dimension by hand; the paper records a
disposition under each part, the system one for the whole report; and the
entry screen was a stack of boxes.

**Decision:**
- **Rows:** each part starts with rows A to L on the entry screen; any not
  needed is removed, and a row may be left blank, printed empty for the floor
  (a row's feature is no longer required; a part still needs one row).
- **Print:** Feature narrower, Instrument Used and Measured Size wider, every
  heading on one line; rows 24 points tall to write in; a footer rule with the
  number on the left and "Page x of y" on the right.
- **Entry screen:** laid out as the sheet: the title band, the header table
  (Document No., Project No., Drawing No., Description; Revision, Date, Drawing
  Type, Quality Engineer), each part a band with its number and name, its rows
  under the sheet's columns.
- **Closing:** the Quality Engineer gives each part's disposition (Accept or
  Reject) and, for a rejected part, its NCR number (else a note saying what
  was rejected), as written on the signed sheet; the report's disposition is
  Rejected if any part is.

**Consequences:** The sheet the floor fills in is the one they know, and
the record says which part was rejected and under which NCR. No migration:
the parts are JSON on the record.

### ADR-060 — Project Control: budgets, crews, timesheets with overtime, capacity and the project report
**Date:** 2026-12-02 · **Status:** Accepted · **Amends:** ADR-032 (budgets, hours and workshop scheduling were out of scope)

**Context:** The projects meeting of 25 November 2026 asked for the planned
and actual hours of each job, budgets from what Sales sold, a monthly view of
whether the workshop can take another job, and one project report; the
requirements pack AFR-PM-REQ-001 v1.0 wrote it up. The Project Control page
(checked against the code at a778414 and 65875bf) found half of it built
(schedules, baseline and variance, the board, the Procurement step, the Sales
RFQ) and proposed decisions D1 to D12. On 2 December 2026 the owner ordered it
built and answered the open questions: a timekeeper records each worker's day
and the Workshop Manager approves it; weekday time before 07:00 or from 17:00
is overtime at 1.5×, Saturday 1.5×, Sunday and public holidays 2×; D1 to D12
as recommended, except the ClickUp import (D7), deferred; step dependencies
and milestones stay out.

**Decision:**
- **Budget (D1, D2, D11):** Sales or the Director accepts an approved Sales
  RFQ as its project's budget once the client orders (`accept:project_budget`).
  Its figures freeze: labour, material, other costs and delivery at cost
  (excl. VAT and markup), the hours each trade is allowed (Σ hours × equipment
  line quantity) and the quotation total as revenue. One budget is current per
  project (a partial unique index); a revised quotation supersedes it with a
  reason. The client's order number is typed once, on the budget; a new
  quality plan draft takes it. A current budget's quotation can't be cancelled.
- **Crews:** a schedule step has a crew of workers and contractors (store
  recipients) with a trade, each with planned hours. A person's trade is a role
  on the Labour rates list, set on Recipients by the store or the Workshop
  Manager. Only the project's manager and Admin change a crew.
- **Timesheets (replaces D4):** one per person per day: clock-in, clock-out
  (may run past midnight, under 24 hours) and stretches of time on schedule
  steps of started schedules, or on workshop activities. Draft, submitted,
  approved or sent back with a reason; an approved day is reopened only with a
  reason. Recorded by the new `TIMEKEEPER` role or the Workshop Manager
  (`record:time`); approved by the Workshop Manager or the Director standing in
  (`approve:time` and the role), never by anyone who recorded, changed or
  submitted the day, nor by the person whose day it is. Every step is a row of
  `timesheet_events`, only added. Only approved time counts as booked.
- **Overtime (replaces D6):** each minute is judged by the South African day
  and time it falls in; times are kept to the minute. The rules and multipliers
  are settings (`projects.ordinaryDayStart`, `overtimeFrom`, `overtimeUntil`,
  the four rates, `publicHolidays`, the daily and weekly limits). A day past
  midnight or past the overtime window needs a note; one over 3 hours of
  overtime in a day or 10 in a week (the Basic Conditions of Employment Act) is
  flagged, not refused. Approving a day fixes its split, the trade's rate and
  the rules. Overtime prices time against the project at the quoted rate (D5);
  payroll stays outside the platform.
- **Figures:** hours allowed, planned, booked, pending and forecast; labour,
  material (received, and still owed on placed orders) and other costs (at
  budget, not tracked: D8) against the budget; margin at quoted rates;
  material quantities received, issued, returned and held, from the ledger,
  never added to cost (ADR-043); signals; capacity per person and trade per
  month (working days × `projects.hoursPerDay`), with a quotation not yet won
  spread over proposed dates; an overtime report. One definition each, in
  `control.service.ts`. Rand figures go only to `view:project_budget` (the
  Director, CEO, Admin) and the project's own manager; margin also needs
  `view:sales_rfq` (D3).
- **At risk and closing:** the project manager flags a schedule at risk with a
  reason. A project isn't completed or cancelled while a day with time on it
  isn't approved, and a step with time on it isn't removed.
- **Out:** the ClickUp import (D7), until a token or export is provided; step
  dependencies, milestones and resource levelling; supplier invoices; payroll.

**Consequences:** Migrations 88 (the `TIMEKEEPER` role value; no rollback, as
Postgres can't remove an enum value), 89 (seven tables, four columns: three
on `project_schedules` for the at-risk flag and `recipients.labour_rate_id`;
five permissions, eleven settings, five activities; a tested rollback) and 90
(after review: reasons required outright, activity names unique whatever
their case; a tested rollback). New pages: Project control, a project's report, Timesheets
and Capacity; the project page gains crews, the at-risk flag and its figures;
Sales RFQs gain Accept as budget; Recipients gain the trade. The figures
depend on the business keeping them up: a budget exists only once Sales
accepts a quotation, hours only once a day is approved, and public holidays
must be listed in Settings.

**Evidence:** `afrinov-docs/docs/04-processes/project-control.md`,
`13-project-management/roadmaps/project-control-roadmap.md`,
`integration/project-control.real-http.test.ts`, `time-rules.test.ts`.
### ADR-061 — The quality plan is signed in the system; a client's person signs column C
**Date:** 2026-12-01 · **Status:** Accepted · Supersedes ADR-056 · Amends ADR-052

**Context:** ADR-056 had the plan in force printed, signed on paper step by
step and its scan uploaded. On 1 Dec 2026 the owner asked for the signing to
be done in the system: the clearance columns still showing the initials of
whoever cleared each step, and the names and dates at the foot written by the
system, with "Approved" where the signature was. The answers given: the client
signs with a login of their own; column A is signed by the Workshop Manager
for now; clients accept a plan signed this way; a progress figure is wanted;
and each user gets a telephone number, printed beside their name.

**Decision:**
- **Signing.** Each step of the plan in force is cleared column by column, A
  by the Workshop Manager, B by the Quality Engineer, C by a client's person
  given the project, by role (an Admin signs only by holding one), and only in
  a column that has a check (`quality-sign-offs.ts`). A clearance is given
  once (`quality_plan_sign_offs`, unique by step and column) and taken back
  only by whoever gave it, while the plan is in force and the project open.
  Each is audited on the plan (`SIGN`, `UNSIGN`). Steps are not held in
  order: hold points are not enforced.
- **Progress.** The plan, and each row of the Quality list, carries the
  clearances given against those asked for.
- **The print.** The clearance columns show each signer's initials, from
  their name; the foot shows for each party the names of those who signed,
  "Approved", the date of their last clearance and their telephones
  (`users.phone`). It is the plan's page in the data pack (amends ADR-052);
  clearances still to sign are a gap there.
- **Revisions.** On a revision's approval, clearances follow their steps as
  records do (same stage and description, in order), where the step still
  asks for that column.
- **Completing a project** waits for every clearance on the plan in force,
  as it waited for the signed copy.
- **A client's person** holds the CLIENT role alone, and an Admin gives them
  projects (`client_project_access`). They see the plans of those projects,
  print them and sign column C; everything else is refused by the client fence
  (`client-fence.ts`) in the authentication hook, because many routes answer
  any signed-in person. In the app they see Quality Control only.
- The upload of a plan signed on paper goes, with its table (migration 92).

**Consequences:** No scan to chase: the plan's signatures are in the record as
the work is done, and the data pack prints them. The client needs a login and
must be given their project; a client who would rather sign on paper can't be
recorded until they have one. Migrations 91 (the role) and 92; the role's
enum value can't be removed, so 91's rollback leaves it.

### ADR-062 — A concession is approved on screen, row by row, and released by the Workshop Manager
**Date:** 2026-12-02 · **Status:** Accepted · Supersedes ADR-058 · Amends ADR-051 and ADR-054

**Context:** Under ADR-058 the Concession Request (FORM-AFRI-QAS-003) was
printed, signed by hand by two Quality Engineers and stamped, and its scan
uploaded before the outcome was recorded. With the quality plan signed in the
system (ADR-061), the owner asked on 2 Dec 2026 for the concession to be fully
digital too, with nothing handwritten. The answers given: the Engineering row
is still a second Quality Engineer; the requester is the person inside
Afrinov who asked for the concession, always; the form's bottom "Afrinov" row
records a final release by the Workshop Manager; a click with a confirmation
is enough; and the stamp is replaced by a printed mark such as "Approved in
Afrinov OMS, 02/12/2026".

**Decision:**
- **Rows** (`concession-approvals.ts`): Quality by a Quality Engineer;
  Engineering by a second, different Quality Engineer; the requester by
  whoever raised the concession; the release by the Workshop Manager, only
  once the other three are given, which makes the concession APPROVED. Each
  is a click with a confirmation, by role (Admin only by holding it), kept on
  the record (`fields.approvals`) and as an event of it. No migration.
- **Rejection**: Quality, Engineering or the release may reject it with
  reasons, which ends it (REJECTED, `fields.rejection`); the requester
  withdraws rather than rejects.
- **No more changes** once anyone has approved it: withdraw and raise another.
- **The print** fills each row with the name, "Approved" and the date, the
  rejection's reasons, and "Approved in Afrinov OMS, <date>" (or "Rejected in
  Afrinov OMS") where the stamp was. It is the concession's page in the data
  pack; a concession signed on paper before keeps its scan.
- **No signed copy** is uploaded for a concession any more (amends ADR-054);
  the requester's name is the raiser's, no longer typed.
- **Approvals page**: a concession waits on whoever may give its next row,
  the Workshop Manager among them.

**Consequences:** A concession is decided where it is raised, with who
approved each row and when on record; nothing is chased on paper. Every
requester must be someone with an account who raises the concession.

### ADR-063 — A Request for Inspection precedes the inspection report, and holds its step
**Date:** 2026-12-02 · **Status:** Accepted · Amends ADR-051, ADR-054 and ADR-061

**Context:** Afrinov's Request for Inspection (FORM-AFRI-QAS-008) asks for an
inspection of an operation of the QCP, with 48 hours' notice. The owner asked
on 2 Dec 2026 for it in the system, ahead of the Dimensional Inspection
Report. The answers given: the inspection is done inside Afrinov; the Workshop
Manager raises the request and the Quality Engineer works on the report; the
report's items (part number and description) come from the request and aren't
edited in the report; the step's sign-off waits for the inspection; and the
request needn't go in the data pack.

**Decision:**
- **A record of its own** (`INSPECTION_REQUEST`, migration 93; numbered
  RFI-[job]-001): raised only by the Workshop Manager role, on a step of the
  plan in force, with the form's fields (to, attention, company, PO number,
  items, types of inspection, additional parties, inspection required,
  proposed date, contact, address). The operation and its Quality check point
  (Hold, Witness, Verify, Review) are the step's, fixed when it is raised.
- **48 hours' notice**: the proposed date is at least two days after today
  (South African).
- **The report comes from the request**: an inspection report is prepared
  only by the Quality Engineer role, from an open request of the project
  (`inspection_request_id`, migration 94), one at a time (a withdrawn report
  doesn't count); its parts are the request's items, their number and name
  fixed, and it is on the request's step. The request isn't changed or
  withdrawn while its report stands.
- **The step waits**: the step's columns B and C (Quality and the client)
  aren't signed while a request on it is open; column A (the workshop) is.
  Closing the report closes the request.
- **Printed** on FORM-AFRI-QAS-008 as the paper, with "Requested in Afrinov
  OMS" and the date where it was signed. **Not in the data pack.**
- The Approvals page shows the Quality Engineer each request whose report
  isn't prepared.

**Consequences:** A report now always starts from a request: an inspection
report can't be prepared on its own any more (those prepared before keep
working). The Workshop Manager no longer prepares reports. A hold point on
the plan is still not enforced by the plan alone: a step waits only once an
inspection of it is requested.

### ADR-064 — A Dimensional Inspection Report is measured and signed on screen
**Date:** 2026-12-02 · **Status:** Accepted · Amends ADR-054 and ADR-059

**Context:** Under ADR-054 and ADR-059 the report was printed, the floor wrote
the measured sizes and the disposition by hand, the Quality Engineer signed it,
QC stamped it, and the scan was uploaded before the report was closed. The
owner asked on 2 Dec 2026 for this to be fully digital, as the concession is
(ADR-062). The answers given: only the Quality Engineer enters readings; the
internal sheet's Created by is whoever measured, Reviewed by a Quality
Engineer, Approved by the Workshop Manager, and the external sheet keeps the
Quality Engineer only; a reading out of tolerance rejects its part and raises
an NCR; and no paper fallback.

**Decision:**
- **Readings on screen** (`inspection-readings.ts`, the same rules in the
  frontend's `lib/inspection.ts`): the Quality Engineer role saves each row's
  reading (MEASURE) and may add rows while measuring. A tolerance is read into
  limits where it can be (±2, +0.5/-0, 1036-1040, min, max) and the reading
  marked IN or OUT; otherwise the Quality Engineer judges it PASS or FAIL.
- **Submitting** (SUBMIT, the Quality Engineer): blank rows are dropped, every
  other row needs its reading and a result; a part with a row OUT or FAIL is
  rejected and an NCR raised for it (sources Quality, the out-of-tolerance
  rows in its description, the report as its document reference), its number
  on the report; the submitter signs Created by.
- **Signing**: an internal report is PENDING (migration 95) until REVIEW by a
  Quality Engineer and APPROVE by the Workshop Manager role, which closes it
  and its request; an external report closes on submission. A submitted
  report is sent back (SEND_BACK, with a reason) by whoever would sign next:
  its readings and NCRs stay, its signatures and dispositions go.
- **Printed** with the readings (out of tolerance in red), each part's
  disposition, NCR, Quality Engineer and date, the three signature rows filled
  with names, "Approved" and dates, and "Inspected in Afrinov OMS" where the
  stamp was. **No signed copy** is uploaded; the generated page is its page in
  the data pack, and a report not yet approved is a gap.
- A report signed on paper before keeps its scan and its close from the sheet.

**Consequences:** The floor's measurements are data, checked against the
tolerance as they are entered, with who entered and signed what on record.
Every reading is entered by a Quality Engineer, on a device on the floor or
afterwards. An instrument register with calibration dates is left for later.

### ADR-065 — A hydraulic cylinder test is entered on screen; its release is signed on paper
**Date:** 2026-12-03 · **Status:** Accepted · Amends ADR-063

**Context:** Afrinov tests hydraulic cylinders on some jobs and records it on
its Hydraulic Cylinder Test Report Sheet (a stroke test, a static pressure
test, nine final checks, and the approval of the technician, Quality and the
Workshop supervisor; job 1420's two sheets were the example). The request for
inspection could tick "Pressure test", but nothing followed from it. The owner
asked on 3 Dec 2026 for the test in the system. The answers given: the test is
internal and Quality checks it; a pressure test step is added to a job's plan
only where the job needs one; the pressure drop must be zero, any drop fails
the test; the Quality Engineer enters the results and types the hydraulic
technician's name; the Workshop supervisor, who has no account, signs the
release on the printed sheet; a request asking for both a dimensional
inspection and a pressure test closes once both reports are closed; and a
double acting cylinder is tested at one pressure, checking only that it
retracts as it should once the setup is changed to return it.

**Decision:**
- **A record of its own** (`CYLINDER_TEST`, migration 96; numbered
  HCT-[job]-001), prepared only by the Quality Engineer role from an open
  request that ticks Pressure test, one sheet per cylinder: the request's
  items, their serial number and description fixed (migration 97). A request
  now takes one report of each kind it asks for: the cylinder test for
  Pressure test, the dimensional inspection report for anything else
  (`reportsAskedFor`); it closes once each is closed, and its step's Quality
  and client clearances wait until then.
- **Entered on screen** (`cylinder-test.ts`, mirrored in the frontend's
  `lib/cylinderTest.ts`): each cylinder's details (single or double acting,
  bore, rod, stroke, operating and test pressure, hydraulic fluid), up to five
  stroke cycles (extend pressure, stroke achieved, leakage, remarks, and for a
  double acting cylinder whether it retracted), the static pressure test (test
  pressure, hold time, pressure drop, leakage, rod movement) and the nine
  final checks.
- **Judged by the system**: a cylinder fails on a stroke short of its length,
  any leak, a failed retract, **any pressure drop at all**, rough rod
  movement, or a final check answered NO; an NCR is raised for it on
  submission (sources Quality, the failures in its description).
- **Signed**: submitting (the Quality Engineer, with the technician's name)
  signs it as tested by the technician and verified by Quality, and makes it
  PENDING; it prints on Afrinov's sheet with the Workshop supervisor's release
  left blank, is signed on paper, and the scan's upload (`signed_copy`) closes
  it. Sent back with a reason before then, it is entered again, its NCRs kept.
- **In the data pack** under the index's test reports item (the template's
  TEST item takes CYLINDER_TEST), its signed scan in place of the printed sheet,
  a gap until it is uploaded.

**Consequences:** A cylinder's test is data, judged as it is entered, with the
technician, Quality and the date on record; only the supervisor's release is
on paper. A pressure test step goes on a job's plan by hand where it needs
one; the template is unchanged.

### ADR-066 — A signer's remark with a clearance on the plan
**Date:** 2026-12-03 · **Status:** Accepted · Amends ADR-061

**Context:** Each step of a Quality Control Plan has one Remarks box, written
by whoever drafts the plan and fixed with it at approval. The Workshop
Manager, the Quality Engineer and the client's person clear their columns in
the system (ADR-061) but could say nothing as they did, while on the paper
plan people write in the Remarks column as the job goes ("witnessed with the
client's representative", "two welds re-tested"). The owner asked on 3 Dec
2026 for the parties to be able to add their remarks, and for them to be
optional.

**Decision:**
- **A remark goes with a clearance** (`quality_plan_sign_offs.remark`,
  migration 98): whoever signs a step's column may add one of their own, up
  to 500 characters, never required. It is theirs alone: no one edits
  another's, and taking the clearance back takes its remark too.
- **The plan's own remarks are unchanged**: written by those who draft it and
  fixed at approval, as the rest of the approved plan.
- **Shown and printed under the step's remarks**, each as "A (PM): …" with
  its column and the signer's initials; on screen with their name and date.
- **Kept across revisions**: a clearance carried to a new revision
  (ADR-061) carries its remark. Audited with the clearance.

**Consequences:** What happened at a step is recorded by the person who
cleared it, on the plan, instead of in emails or on a paper copy. Remarks
can't be required at a Witness or Hold point; that is left to the parties.

### ADR-067 — The pressure test picked per item: single acting, double acting or mechanical seal
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-065

**Context:** ADR-065 put Afrinov's Hydraulic Cylinder Test Report Sheet on
screen, one sheet per cylinder, the cylinder's type among its details. The
owner pointed out on 4 Dec 2026 that a pressure test is one of three, each with
its own record sheet: the Single Acting Cylinder Test, the Double Acting
Cylinder Test and the Mechanical Seal Test, and that the Quality Engineer picks
the test an item takes. The mechanical seal sheet (a low pressure water leak
test) had no place in the system. The double acting form in use (AFRI-1420)
is the single acting one with "DOUBLE ACTING CYLINDER" in its section
headings; the seal sheet of AFRI-1437 shows a seal passed with no leakage and
every final check YES, and carries no number of its own.

**Decision:**
- **The test is picked for each item** (`testType` on each sheet:
  SINGLE_ACTING, DOUBLE_ACTING or MECHANICAL_SEAL), first among its details;
  the sheet that follows is that test's. Only the picked test's sections are
  kept.
- **A cylinder test is as before** (ADR-065): the cylinder's details, the
  stroke test (with a Retracted column for a double acting cylinder, which the
  paper form lacks), the static pressure test with no drop allowed, and the
  nine final checks, its headings naming the single or double acting cylinder.
- **A mechanical seal test is its own sheet**: seal type, serial number (the
  request's item), test pressure and test medium; the water pressure test
  (test pressure, hold time in minutes, leakage, remarks); and its six final
  checks. **It passes only with no leakage and every final check YES**;
  anything else fails it and raises its NCR, as a cylinder's does.
- **One record holds both**: a request's items may mix cylinders and seals,
  each printed on its own sheet. The record keeps its number (HCT-…), as the
  paper sheets carry none; on screen it is now the "Pressure test".
- **Sheets entered before** this keep their cylinder type, read as the test.

**Consequences:** A seal is tested and released on the same record as the
cylinders of its request, on Afrinov's own sheet, with no new kind, status or
migration. The number's prefix still says HCT for a record of seals only.

### ADR-068 — A Certificate of Conformance dated, with its part and its scope
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-054

**Context:** The Certificate of Conformance (ADR-054) carried the order, item,
delivery address, drawing and quantity, with a general statement, and was
dated by hand when signed. Certificates of compliance issued to clients, as
the owner showed on 4 Dec 2026, are dated when issued, name the part and its
revision, and say in a Remarks line what each certifies. One part may have
several, each for its own scope: trial assembly as per the drawing, seals as
per the bill of materials, fasteners as per the bill of materials. A
certificate of compliance is the same document as Afrinov's Certificate of
Conformance, issued to the client.

**Decision:**
- **Dated when issued** (`issueDate`): today unless another date is given,
  printed under the certificate number. The signature keeps its own date.
- **The part and its revision** (`partNumber`, optional), e.g. CH9753 Rev E,
  printed under the item.
- **What it certifies** (`remarks`, optional, up to 300 characters), printed
  in a Remarks row above the Quality Representative; it names the record
  ("Certificate of Conformance, Seals inspected as per the BOM…") so a job's
  certificates are told apart in its records and its data pack.
- **One per scope**: a job may already have more than one certificate
  (AFRI-COC-[job], AFRI-COC-[job]-2, …); each is printed, signed, stamped and
  its scan uploaded as before. No new kind of record.
- Certificates issued before print as they did, without the rows they lack.

**Consequences:** A certificate for each scope of a delivery is issued in the
system, as the client receives them, with no migration.

### ADR-069 — A concession request is raised by the Quality Engineer
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-051, ADR-062

**Context:** A concession request (FORM-AFRI-QAS-003) could be raised by the
Quality Engineer or the Workshop Manager (ADR-051), whoever raised it giving
the requester's approval (ADR-062). The owner decided on 4 Dec 2026 that the
request comes from the Quality Engineer, not the Workshop Manager.

**Decision:**
- **Only a Quality Engineer raises a concession request.** The Workshop
  Manager is refused, and New record no longer offers it to them; they still
  raise NCRs, queries and documents, and an NCR may say a concession is
  needed.
- **The rows are unchanged:** Quality and Engineering by two different
  Quality Engineers, the requester's approval by whoever raised it (now a
  Quality Engineer, who may also give one of the other two), and the release
  by the Workshop Manager once the other three are given.
- **Concessions raised by the Workshop Manager before** keep them as their
  requester.

**Consequences:** A deviation is put to the client by Quality; the workshop's
say is the release.

### ADR-070 — A Request for Inspection raised by the Quality Engineer too
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-063

**Context:** A Request for Inspection (FORM-AFRI-QAS-008, ADR-063) could be
raised only by the Workshop Manager, so the Quality Engineer could prepare no
inspection report or pressure test until the workshop had asked. NCRs and
technical queries could already be raised, and finished, by the Quality
Engineer. The owner decided on 4 Dec 2026 that the Quality Engineer need not
wait for the Workshop Manager: either may raise a request, and the form shows
who did.

**Decision:**
- **Either the Workshop Manager or a Quality Engineer raises a request**, on
  a step of the plan in force, with its items, its types and **48 hours'
  notice for everyone**. Everything after is unchanged: the Quality Engineer
  prepares its reports, the step's Quality and client clearances wait on it,
  and it closes with them.
- **It shows who raised it, in what role** (`requestedAs`: WORKSHOP_MANAGER
  or QUALITY_ENGINEER, kept when it is raised; the Workshop Manager's when the
  person holds that role). The form prints "Requested by" as their name and
  role, e.g. "M. Khoza, Quality Engineer"; the contact person and number are
  theirs unless changed. Requests raised before read as the Workshop
  Manager's, the only one who could raise them.
- NCRs and technical queries are unchanged: either raises them.

**Consequences:** Quality can call an inspection itself; the same Quality
Engineer may raise a request and prepare its report.

### ADR-071 — The data pack index signed off in the system
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-053

**Context:** The data pack index (ADR-053) was printed, signed by hand in its
approval block (Afrinov Workshop and Afrinov Quality), stamped, and its scan
uploaded. The system knew who uploaded the scan, not who signed or when. Both
rows are Afrinov's own people; no client signs the index. The owner decided on
4 Dec 2026 to sign it off in the system, as the plan, the concession and the
inspection report already are (ADR-061, ADR-062, ADR-064): Quality first, then
the Workshop; the Director may stand in for the Workshop Manager; and the
paper way stays for a client who asks for it.

**Decision:**
- **Afrinov Quality signs off first**, by a Quality Engineer, confirming the
  items. This **locks the draft**: it isn't edited until the sign-off is taken
  back.
- **Then Afrinov Workshop**, by the Workshop Manager or the Director standing
  in, as for approving a plan (ADR-055). This **signs the index** and
  supersedes the one signed before, as uploading its scan did.
- **Two different people.** Whoever signed off as Quality can't sign off as
  the Workshop, even holding both roles.
- **Each sign-off keeps** the signer, their name and role as they were, the
  time, an optional remark (up to 500 characters), and a **SHA-256 of the
  items** signed off (`data_pack_index_sign_offs`, migration 99). The
  Workshop is refused if the items differ from those Quality signed off. A
  confirmation says what the sign-off means.
- **Take back:** each signer may take back their own sign-off while the index
  is a draft; once signed, it changes only by a new revision.
- **Send back:** the Workshop Manager or the Director may send the draft back
  with what to change. Quality's sign-off is taken back and the note shows on
  the draft until Quality signs off again. Indexes to sign off and those sent
  back are on Approvals (`GET /data-pack-indexes/waiting`).
- **Printed**, an index signed off in the system shows each row's initial and
  surname, "Signed off in system" and the date, and a line that it was signed
  off in the Afrinov Operations Management System in place of the stamp; no
  stamp is drawn. It is the pack's index page.
- **Paper stays for a client who asks:** a draft still prints blank and an
  uploaded signed copy still signs it; a sign-off begun in the system gives
  way to the scan (kept in the audit log). Indexes signed on paper before keep
  their scans.
- Every sign-off, take-back and send-back is audited.
- **The database rule on a signed index** (migration 87) now allows a signed
  or superseded index either its whole signed copy or, signed off in the
  system, none at all; its sign-offs are the record. The rollback restores the
  old rule NOT VALID, so indexes already signed off don't stop it.

**Consequences:** The index's authorization is recorded in the system against
each person, like the other quality sign-offs. Its strength rests on each
person keeping their own login. A client's contract asking for wet signatures
still decides for that client.

### ADR-072 — A failed pressure test is tested again until it passes, every attempt kept
**Date:** 2026-12-04 · **Status:** Accepted · Amends ADR-065, ADR-067

**Context:** A pressure test (ADR-065) was submitted once: a failed item raised
its NCR, but the test still went for the Workshop supervisor's release, and a
retest meant sending it back and entering it again over the failed figures.
The owner said on 4 Dec 2026 that a project usually takes one type of test,
two cylinders being tested at the same time, never two types on one item; and
that a test that fails is done again and again, the item stripped or changed
as needed, until it passes, while one that passes the first time is not
repeated. The owner chose to show the client every attempt, the failed ones
included.

**Decision:**
- **Each submission is an attempt** (`fields.attempts`): its number, date,
  technician, Quality's verification and the sheets tested in it, kept as
  submitted. A test submitted before has its one attempt read from its fields.
- **A failed item is retested alone.** A submission with a failure keeps the
  test open: the items that passed keep their result and date; a failed item
  waits for its retest, its details and NCR kept, its readings and checks
  cleared. The next attempt takes only what is still to pass.
- **One NCR per item.** A first failure raises it; a failure again is added to
  it (`RETEST_FAILED`), with the attempt and date; whatever NCR is given for
  the item, the one raised stays.
- **The release is signed once, after every item has passed.** A test with a
  failed item can't be released; one submitted failed before this is sent back
  to be retested.
- **Send back undoes the last attempt only**, its figures kept for correction;
  what passed in an earlier attempt keeps its result.
- **The print shows every attempt**, a page per item per attempt, marked
  "Attempt N of M", a failed attempt's page marked not released; while open,
  the items waiting for their retest follow. The data pack takes the same pages,
  and the signed release is a scan of them.
- **No limit on attempts**, and no rule of one test type per pressure test: the
  owner said "usually", so a mixed test stays possible (ADR-067).

**Consequences:** The test record shows how the item came to pass, beside its
NCR. The client sees the failures; the cylinders that passed first time are not
re-dated by another's retest.

### ADR-073 — Job cards from the plan, with the timesheet beside them
**Date:** 2026-12-07 · **Status:** Accepted; work added by its person, the self-started weekend card, the refusal to send an empty card and when a reason is asked for superseded by ADR-074 · Amends ADR-032, ADR-060

**Context:** The Director asked on 7 Dec 2026 that each person start the day
with a job card taken from the plan, and account for the day on a timesheet
beside it, so idle time shows and the plan moves with what was done. The owner
approved a prototype of it the same day. The aim is to start in January 2027,
with the workshop.

**Decision:**
- **The plan links its steps.** A step may have a phase, the steps that must
  finish first (`project_step_links`, a circle refused) and an order it waits
  for; its dates follow from those before it. A crew member may have hours a
  day. The plan shows as steps, a chart or blocks joined by arrows.
- **A card each working morning.** From the day in `projects.jobCardsFrom`
  (blank is off), everyone active with a trade gets one when the ordinary day
  starts. Its work is fixed; more than the day holds is allowed and shown as
  overbooked. It is filled in on a phone or printed and captured.
- **The person says hours and whether it is finished**: yes, no with the hours
  still needed, or not started. Percentages are worked out, never typed; a step
  with a crew takes its progress from approved cards. Unallocated time is the
  clocked time, less any lunch it covers, less the hours booked.
- **HR loads clock times only** (`HR` role, `load:clock_times`). No clock-out
  counts as zero until HR puts it right.
- **Approval** is by the Workshop Manager or the Director, never of their own
  or one they ever filled in, changed or sent, and the same for sending back and
  reopening; it posts the day to Timesheets (ADR-060) and moves the
  plan. A posted day changes only through its card.
- **The cut-off** is midnight at the end of the next working day; a card not
  sent then is closed at zero.
- **Pay is left out**: overtime is still as ADR-060 has it, on a weekday before
  `projects.ordinaryDayStart` (07:00 unless changed) or from
  `projects.overtimeFrom` (17:00 unless changed). Booked hours start with ordinary
  time when they fit before the clock-out, so clocking in early isn't by itself
  overtime. A day that runs past midnight or the overtime window needs a
  reason on its card, as on Timesheets (ADR-060).

**Amended 2026-12-11 and 2026-12-14:** work planned for someone after their card went out joins
today's card until they send it or it closes at the cut-off, at once when a crew
is saved or rework is added and otherwise within five minutes. A card started for
a day off takes none. Work already on a card is still never changed or taken off.

**Amended 2026-12-08:** the Timesheets page is gone, as people fill in their own
on Job cards. Its overtime report, and recording a day without a card (cards go
out on working days only), are tabs there; `/timesheets` leads there. The list
of days not recorded is no longer shown. The working days themselves, and their
API, stay: approved cards post to them. A worker also starts their own card for
a weekend or other closed day (`POST /job-cards/mine`): its lines have nothing
planned, which is how it is told apart (since 2026-12-08 by `day_off`, `extra` in the API), so it needs no hours and
leaves no idle day. The Timekeeper role stays until every worker has a sign-in
linked on Recipients, which *Everyone* on Job cards shows. Lunch (12:00 to 13:00)
comes off only as far as the clocked time covers it, so a morning of 07:00 to
11:00 is four hours, not three. The overtime report is now the foot of a
*Timesheets* tab, which lists every timesheet of a period by status
(`timesheetReport`).

**Amended again 2026-12-08, after running the edge cases:**
- **Hours for pay come from the clock times** (`paidSplit`), less lunch, with
  overtime judged on them, card or no card. On an ordinary weekday, clocking in
  before the ordinary start isn't paid unless approved work began then. A
  project is still costed at the hours booked to it. This replaces "Pay is left
  out" above: the system gives the hours, not the rand.
- **Work not on the card can be added** by its person: a step of any job under
  way, or a workshop activity. Someone not on the step's crew gives hours only.
  Planned work can't be taken off. A card with nothing on it isn't sent.
- **HR marks people away** (`absences`: leave, sick, absent): no card is made,
  and it isn't idle time.
- **A missing clock-out, or a late finish without a reason, no longer blocks.**
  The first stops only the approval; a reason is asked for at sending, and an
  approver sees when there isn't one.
- **Clock times** still to come, or the same in and out, are refused; over
  14 hours is confirmed.
- **Cards missed while the server was off** are made when it is back, up to
  seven days.
- **Progress** is worked out again when the crew changes or a day without a card
  is approved; a step reaches 100% only when everyone on it says it is finished.
  **Rework** gives a finished step more hours, with a reason.
- **A person takes back** a card they sent until it is decided. Hours on a
  schedule cancelled since are still accepted. A difference of up to 15 minutes
  needs no reason, and finished with no hours needs one.
- **Only its own person fills in, sends or takes back a timesheet** (the owner,
  8 Dec 2026). This replaces "printed and captured" above: someone with no
  sign-in can't send one, so it closes at zero for the job, and their pay still
  comes from the clock. The same holds for a day without a card once job
  cards have started (`needOwnDay`): weekend work goes on the person's own card,
  and a draft left from before can only be deleted.
- A card for a day off is now marked `day_off` in the database, `extra` in the API.

**Amended 2026-12-08: the clocking file.** HR uploads the clocking system's
Person Authentication Record as it comes, in place of pasting lines. The browser
reads it, so nothing of it but names, numbers and times reaches the server. A
day runs from the first Check-In to the last Check Out or Overtime Out, as in
HR's own summary; a check-out before the first check-in ends the night before. HR
says once who each person is, by number and name together, as numbers have been
given twice (`clocking_people`, migration 103). A gap in the file never undoes a saved time,
and one that differs is saved only if HR ticks it.

**Amended 2026-12-09: hours sent before the clock times.** A timesheet can be
sent before HR loads the day. With more hours than the ordinary day, its person
is asked to confirm them first. When HR loads clock times that hold fewer hours,
less lunch, than it books, it goes back to its person at once, with a new
cut-off counted from that day, rather than waiting for the approver to send it back.

**Amended 2026-12-09: lunch is a setting.** When lunch starts and how long it
is are *Lunch starts* and *Lunch minutes* under Settings, Projects
(`projects.lunchFrom`, `projects.lunchMinutes`, migration 104), next to the
ordinary start and overtime times, which already were. They start at 12:00 for
an hour, as before; 0 minutes takes no lunch off. Lunch still comes off only as
far as the clocked time covers it, for the hours a card may book, where they
fall in the day, and the hours for pay. An approved day keeps the lunch it was
approved with, as it keeps the overtime rules, so a change applies to days not
yet approved.

**Consequences:** Migrations 100 (the `HR` role value; no rollback), 101, 102,
103 and 104 (rollbacks tested). Who approves office staff
and managers is not decided.

### ADR-074 — Only a manager gives out work
**Date:** 2026-12-14 · **Status:** Accepted · Amends ADR-073

**Context:** The owner's review of 11 Dec 2026 asked that every clocked hour be
either on work given out or unallocated, and that only a manager or an Admin
gives out work. Since 8 Dec a worker could add any job under way, or a workshop
activity, to their own card, and start their own for a weekend. From the start
of job cards, someone holding `record:time` could also record their own day
without a card, on any started job.

**Decision:**
- **New work comes from the plan only.** Lines put on a card from now on come from a step's crew, or
  from the weekend work below. `PUT /job-cards/:id` refuses `added` and
  `removed` (400) rather than ignoring them, so a page opened before can't seem
  to have saved work. `POST /job-cards/mine` and `GET /job-cards/work` are gone.
- **The project's manager or an Admin gives out weekend and closed-day work**
  (`PUT /project-steps/:id/day-off-work`, table `day_off_work`): a day, people
  already on the step's crew, and their hours. The cards go out when that day
  begins, or at once if it has, until its cut-off, so a Saturday call-out can be
  put in on Monday. The hours are part of those planned for the person on the
  step, not more. What is on a card doesn't change.
- **A card with nothing on it can be sent.** Its clocked hours are unallocated.
- **No day is recorded without a card from the start date on** (409): cards cover
  working days, and weekends are given out. One recorded before can still be
  changed, sent and approved.

**Consequences:** Real work nobody planned shows as unallocated until its manager
plans it; it then reaches a card not yet sent. Pay is unchanged: it comes from the
clock. Work already added to a card stays on it, and can be sent with no hours as
it can't be taken off. Migration 105; its rollback drops the table, and weekend
work still to come with it.

**Amended 2026-12-14 (one word, Unallocated):** the screens had two figures,
"Not planned" and "Unallocated", worked out differently, and a card closed at zero
showed the standard day whatever was clocked.
- **One figure, worked out in one place** (`cardTotals`): the hours clocked less
  lunch, less the hours worked on the card. Until the card is sent the hours
  planned stand in for those worked, and until HR loads the clock times the
  standard day stands in for those clocked. It is marked *provisional* until both
  are in. A card closed at zero leaves all that was clocked unallocated.
- **The screens show the server's figure** and never work out their own, so it
  stays as it is while hours are typed and changes when the card is sent.
- **Over or under plan** is hours worked less hours planned, apart from it, and
  blank until the card is sent.
- "Not planned" and "idle" are gone from the screens, the printed card, Excel and
  the API (`plannedUnallocatedMinutes`, `notPlannedMinutes`, `idleDays` and
  `idleFlag`); a test on each side keeps them out of the job card files. Nothing of pay reads unallocated time.

**Amended 2026-12-14 (a reason only when over plan):** ADR-073 asked for a reason
when hours were more than 15 minutes from plan either way, when work wasn't
started, took longer than was left, or was finished with no hours, and for any
work on a day off.
- **A line needs a reason if, and only if, more was worked than planned**, from the
  first minute (`lineProblem`). It is asked for on sending, not on saving for
  later. Anything else may carry a note. A day off follows the same rule.
- **A day that runs past midnight or the overtime window needs one reason of its
  own** (`job_cards.late_reason`), apart from its jobs'. It is asked for when HR's
  clock times are in before sending; otherwise the approver is told there is none,
  and the posted day's note says so.
- **The cut-off's time is a setting**, `projects.jobCardCutOff`: 24:00, as before,
  until an Admin changes it, from 06:00 to 24:00 on the next working day. A card
  keeps the deadline it was given.

A late project will have fewer reasons to explain it: those given on work that took
longer, and cards never sent. Migration 106; its rollback drops the late reasons from
the cards and the setting, and an approved day keeps its own in its note.

**Amended 2026-12-14 (typed clock times, and night shifts said, not guessed):**
ADR-073 took a clock-out before the clock-in as the next morning's, so a
mistyped time became a night at work.
- **A clock-out before the clock-in is refused unless HR says it is a night shift**
  (`night` for each person on `PUT /clock-times/:date`), on the screen and on the
  server. It is never assumed, not even where the clocking file shows the morning
  after. Night shifts saved before read back as night shifts.
- **Times are typed as 0700, 700, 7:00 or 07:00** and become 07:00; Tab goes down the
  times in, then the times out, then to Save. The server still takes HH:MM alone.
- Equal times, times still to come and over 14 hours are treated as before.

No migration. A page left open over the release can't save a night shift until it
is reloaded.

**Amended 2026-12-14 (days without a card wait for HR too):** a day recorded
without a job card was approved on the clock times typed with it. Now, as a card:
- **It isn't approved until HR's clock times are in with a clock-out**, nor while its
  hours are more than they hold less lunch, or a stretch falls outside them
  (`dayHoldUp`). The approver is told why and sends it back.
- **HR's times are then kept as the day's**, not those typed with it; its history
  keeps the typed ones. They can't be changed while it stays approved.
- If HR's times run late and nobody said why, the day's note says so, as a card's does.

Days approved before are left as they are, and HR can still load times for them
once. No migration. While job cards are switched off, HR loads times for every day
recorded by hand.

**Amended 2026-12-14 (who sees whom):** `view:time` opened everyone's cards, hours
and clock times together, so HR saw who was busy, a project's manager and a
supervisor saw nothing, a worker couldn't see their own week, and the names and
planned hours on every schedule's crews went to anyone signed in.
- **Seeing everyone's work is a permission of its own**, `view:workload`: Admin,
  Workshop Manager, Director, CEO, Timekeeper and the new `SUPERVISOR` role.
  *Everyone*, *To approve* and *Days without a card* need it with `view:time`. HR
  keeps Timesheets, which they pay from, and Clock times.
- **Whoever manages an open project sees who is busy**, all of it but clock times and
  overtime, until their last one closes. Anyone else sees their own week.
- **The server decides whose rows come back** (`workloadScope`): someone who sees only
  their own gets their own, whoever they ask for. `GET /job-cards/workload` takes a
  range and replaces `GET /job-cards/busy/:date`.
- **Names and hours on a crew** go to those who see who is busy, whoever plans that
  project, and the person themselves. Everyone else has how many people are on the
  step and their hours together, on the schedule, in Project control and its report.
  The audit log leaves those entries, job cards and recorded days out for them too.
- **A Supervisor only looks**: they approve, give out, record and load nothing.

Capacity stays as it was, open to those who plan work or take it on, with its names.
Migration 107 adds the role's name, which can't be taken back; 108 the permission,
the role and its grants. 108's rollback deletes the role, so anyone who was only a
Supervisor is left with none: give them another first.

**Amended 2026-12-14 (the week ahead):** Who is busy answered nothing for days to
come, and the preview of a later day under *Everyone* gave the same hours out again,
as it took no work to be done before then.
- **Days to come are what the plan gives**, walked forward a day at a time from today
  (`planAhead`, `walkPlan`): each day's work is taken off what is left; a step with
  nothing left opens those after it the next day; one with nobody on it, such as a
  delivery, is done when expected; an earlier card not sent yet counts as done to plan,
  except on a working day before its person's card for that day is out, as that card
  will give them its hours again; someone
  away gets none; a day off has only the work given out for it.
- **One rule gives a day's work**, `dayWork`, to the morning's cards and to the view.
- They are **provisional and marked `projected`**, worked out afresh each time, at
  most 184 days from today. Asking writes nothing.
- **The Director's Job cards open there:** this week on a Monday, otherwise the
  coming Monday to Sunday. Signing in lands where it did.

No migration and no setting.

**Amended 2026-12-14 (date ranges):** *Everyone* showed one day, *Who is busy* a day
or a week, and *Timesheets* two dates at most 92 days apart, read whole.
- **One control** (`RangePicker`) for the three: a day, a week (Monday to Sunday), a
  month or dates of one's own, a step back and on, and the last three months. At most
  **184 days**, refused by the server beyond that.
- **A person's name opens their week**, and a day of it their card, for those who see
  time. HR's Timesheets names open nothing: HR sees nobody's week but their own.
- **One small row for each person and day** (`day-figures.ts`): one query adds up a
  card's lines and joins its clock times. `cardTotals` and `paidSplit` then work out the
  hours, as before; SQL holds no second lunch or overtime rule.
- **Timesheets come 100 at a time.** The counts by status and the hours for pay cover
  the whole range, from the small rows. Excel still has every row.
- **`projects.weekDays`** (migration 109): a week shows all seven days, as now, or Monday
  to Friday. It only hides columns: every total counts all seven days, and the screen says
  what was on the two it leaves out.

60 people over 184 days answer in under a second, held by a test. The query uses the
indexes there already are, so migration 109 adds none.

### ADR-075 — A step of the plan is signed with its evidence, A first, and Quality may send it back
**Date:** 2026-12-08 · **Status:** Accepted · Amends ADR-061, ADR-063

**Context:** The plan in force was signed column by column (ADR-061), but a
step could be signed before anything showed it had been done: the walkthrough
signed the drawing step before the drawing was filed. The owner wants the
sign-off to follow the work: the Workshop Manager (column A) files or checks
the record of the step, then signs; the Quality Engineer (column B) inspects
that record and signs, or sends the step back. On 8 Dec 2026 the owner
decided: a record is needed only for a step that names a verification
document; an open NCR on a step holds B; B and C sign only after A, and A
isn't taken back while either stands; Quality may send a step back to A with a
note; steps signed before the rule are left as they are; NCRs belong to the
step they were found on, shown on it and never counted as evidence.

**Decision:**
- **Evidence.** A step whose verification document is filled in is signed, in
  any column, only once a record of it is on the step: a document with at
  least one file, a Certificate of Conformance, an inspection report or a
  pressure test, not withdrawn or rejected (`step-evidence.ts`: `isEvidence`,
  `signRefusal`). An NCR, query, concession or request is never evidence. A
  step naming no document needs none.
- **A first.** Where the step asks column A for anything, B and C are signed
  only after A. Column A is taken back only while neither stands
  (`takeBackRefusal`).
- **NCRs hold B.** An NCR raised on the step and still open or corrected holds
  column B, not A or C; it is shown on the step in red, a closed one in grey.
  NCRs raised from an inspection report or pressure test already take the
  report's step.
- **Send back.** The Quality Engineer may send a step back to the workshop
  while A is signed and B and C are not (`POST /quality-plan-steps/:id/send-back`,
  `sendBackStep`): A's clearance is taken back, and kept with the note in
  `quality_step_send_backs` (migration 112), whose rows are only added (a
  trigger refuses an update or a direct delete). The step shows the latest note
  until A is signed again. Audited as `SEND_BACK_STEP`.
- **The only evidence of a signed step stays.** Such a record isn't withdrawn,
  and such a document doesn't lose its last file, until another record shows
  the step or its clearances are taken back (`evidenceHoldRefusal`).
- **Each step says why it waits.** The plan gives each step's records (with
  files and `evidence`), `needsEvidence`, `openNcrs`, `waiting` (the reason per
  column still to sign, as `signRefusal` words it) and `sentBack`. The screen
  lists the records under the verification document as links, offers "+ Add
  record" (the step and section filled in) and "Raise NCR" on the step, and
  disables a sign-off with its reason.
- **Nothing is checked again.** A column already signed keeps its clearance;
  the rule applies when a column is signed. All of it runs under the project's
  row lock that signing, filing and withdrawing already take.

**Consequences:** The plan's signatures now follow its records; a pack built
from a plan signed under the rule has the records the plan names. The client's
column waits for the workshop's. A client is still invited by an Admin
(ADR-061); an invitation by email is a later change.

### ADR-076 — Steps ready to sign are signed together; a hold point not released is warned of
**Date:** 2026-12-08 · **Status:** Accepted · Amends ADR-061, ADR-075

**Context:** With the evidence rule (ADR-075) each step is signed once its
record is on file, which on a plan of forty steps is forty dialogs, and a
signer had to scan the whole table to find what they could sign. The owner
asked for a simpler way to work through the plan that keeps the plan and the
records in step. On 8 Dec 2026 the owner decided: signing several steps at
once is allowed for every kind of check (H, W, R, V, S, C), not only reviews;
a hold point not yet released warns on later steps for now, without blocking
them; and a side panel for a step sits alongside the links on its row, which
stay.

**Decision:**
- **Ready to sign.** The plan screen shows **Ready to sign (N)**: the steps
  this person may sign now, in their own columns (asked of them, not signed,
  and with no reason waiting from `signRefusal`). They tick the steps they
  have checked, or Select all, may add one remark given with each, and
  **Sign selected** signs them through `POST /quality-plans/:id/sign-offs`
  (`party`, `stepIds`, up to 2000, as many as a plan holds, `remark`; `QualityPlanService.signMany`).
- **All or none.** Every step is signed under the same rules and the same
  project row lock as one at a time (`signSteps`, shared with `signOff`; the
  steps read in one query and the sign-offs written together), checked in
  plan order, in one transaction: if any step can't be signed (already signed,
  not asked of that column, waiting on its record, A or an NCR), none is, and
  the answer names it. A step from another plan, or an empty list, is refused.
  Each step signed is its own `SIGN` audit row. A client's person reaches the
  route for column C (`client-fence.ts`), their project checked as they sign.
- **Hold points warn.** A step with an H in any column is a hold point,
  released once everyone whose column holds it has signed (`isHoldReleased`).
  The plan in force gives each step `holdBefore`: the nearest earlier hold
  point not yet released (`unreleasedHoldBefore`, `step-evidence.ts`). The
  sign-off dialog, the step's panel and Ready to sign warn of it; signing
  isn't refused.
- **A step's panel.** The step's number opens a panel beside the table with its
  description, the records on it (as on the row, with **+ Add record** and
  **Raise NCR**), each column's check and who signed it, when and their remark,
  why a column waits, and Sign-off and Send back. The row keeps its own links
  and buttons.

**Consequences:** A signer works from the list of what is ready rather than the
whole table, and the rules of ADR-075 hold for every step signed. Whether a
hold point should block later steps is left open; making it block is a change
to `signRefusal` alone. The QCP and index link and record pages come next.

### ADR-077 — The data pack index is approved by the Quality Engineer alone
**Date:** 2026-12-09 · **Status:** Accepted · Amends ADR-071

**Context:** ADR-071 had the index signed off in the system twice: Afrinov
Quality by a Quality Engineer, which locked the draft, then Afrinov Workshop by
the Workshop Manager or the Director, a different person, who could also send
it back. On 9 Dec 2026 the owner decided the index is approved by the Quality
Engineer only, and the Afrinov Workshop row is removed.

**Decision:**
- **One sign-off.** `POST /data-pack-indexes/:id/sign-offs` is answered only
  for a Quality Engineer, as Afrinov Quality; the sign-off signs the index and
  supersedes the one signed before (`DataPackIndexService.signOff`). It keeps
  the signer's name and role, an optional remark and the SHA-256 of the items.
  `party` may be left out; WORKSHOP is refused (400).
- **Removed:** the Workshop's sign-off, taking a sign-off back, sending a draft
  back, and `GET /data-pack-indexes/waiting`, with the indexes on Approvals.
  A draft is never locked before it is signed, so nothing waits on anyone.
- **The print and the pack** show the Afrinov Quality row alone, and "Signed
  off in the Afrinov Operations Management System by Afrinov Quality"
  (`index-pdf.ts`); the pack's gap reads that the Quality Engineer signs it off.
- **What was there before.** Workshop sign-offs given under ADR-071 stay in
  `data_pack_index_sign_offs` and the audit log, but aren't shown or printed.
  Migration 113 (data only) signs each draft Quality had already signed off,
  waiting only for the Workshop, superseding the index signed before it; its
  rollback returns an index signed by Quality alone to a draft and signs the
  one it superseded again. A scan uploaded still signs an index for a client
  who asks.

**Consequences:** One person approves the index, so it no longer waits on the
Workshop; the Workshop Manager's part in the data pack is the plan and its
records. The table's CHECK still allows WORKSHOP rows, for the history.

### ADR-078 — The data pack carries the form the system prints, its signed copy after it
**Date:** 2026-12-09 · **Status:** Superseded by ADR-079 · Amends ADR-054, ADR-065

**Context:** Under ADR-054 the latest signed copy of the COC replaced the page
the system drew, and under ADR-065 the scan of the signed pressure test sheet
did the same, so the pack held only the scan. Where the scan is of a form not printed from the system, as in
the AFRI-1421 simulation, the record entered in the system was nowhere in the
pack. On 9 Dec 2026 the owner decided the pack shows every form the system
generates.

**Decision:**
- **The printed form always.** For each form kind (`FORM_PAGES`: COC, pressure
  test, inspection report, concession) the pack prints the form from the
  record's fields, as `printed` in `data-pack.service.ts` draws it, signed or
  not.
- **The signed copy after it.** The latest file uploaded with `signed_copy`
  follows the printed form as its proof, then the record's other files.
  Earlier signed copies stay on the record but out of the pack, as before.
- **Gaps unchanged.** A COC or pressure test without its signed copy is still
  a gap (`SIGNED_FORMS`).

**Consequences:** A signed form takes one page more in the pack (two for a
pressure test printed over several pages). The client sees what was entered in
the system and the signatures on paper side by side, and a scan that differs
from the record can be spotted in the pack.

### ADR-079 — Only a signed form goes in the data pack
**Date:** 2026-12-09 · **Status:** Accepted · Supersedes ADR-078, amends ADR-054

**Context:** ADR-078 put the form the system prints in the pack in front of
its signed copy. For the COC and the pressure test that page is unsigned: the
COC's signature line and the Workshop supervisor's release are signed on
paper. An unsigned form also went into a draft pack while it waited. On 9 Dec
2026 the owner decided that a form not signed doesn't go in the data pack.

**Decision:**
- **Signed on paper** (`SIGNED_FORMS`: COC, pressure test): the latest
  signed copy goes in alone, as under ADR-054; the unsigned page it was
  printed from never does.
- **Signed on screen** (inspection report, concession): the form as the
  system prints it, with its signatures.
- **Not signed yet** (`notSignedYet` in `data-pack.service.ts`): a COC or
  pressure test without its signed copy, or an inspection report whose
  readings aren't submitted, stays out of every version, a draft included,
  and is a gap until signed. A concession goes in only once approved, as
  before.

**Consequences:** Every form in a pack carries its signatures. A draft pack
no longer shows a form waiting to be signed; the gaps name it instead. The
pack built under ADR-078 for AFRI-1421 is replaced by a new version.

### ADR-080 — Documents filed under the index; one list of sections
**Date:** 2026-12-10 · **Status:** Accepted · Amends ADR-051, ADR-053

**Context:** A document was filed in one of eleven fixed sections, and the
project's data pack index then placed it by that section. Data packs don't
always hold the same things, so the index is edited for each job, and the
section a document went in could name nothing on it: the person filing had to
know which section the index item took. A section not on the fixed list
couldn't be added at all. On 10 Dec 2026 the owner decided both.

**Decision:**
- **Filed under the index.** Once a project has an index (a draft or the
  signed one), a document is filed under one of its items open to records,
  and takes the item's default section, or Other (`documentSection` in
  `quality-record.service.ts`). Filed under another item later, it takes
  that item's section. Before the project has an index, it is filed in a
  section, as before.
- **One list of sections** (`quality_document_sections`, migration 115, in
  place of the `QualityDocumentSection` type). It starts with the eleven
  sections and is shared by every project. The Quality Engineer or the
  Workshop Manager adds a section while filing (`POST
  /quality-document-sections`), shown first any section with a like name;
  the Quality Engineer renames, orders, retires and restores them on the
  Data pack sections page (`PATCH`). A section is retired, never deleted
  (the records and index items naming it hold it by a foreign key); a
  retired one is no longer offered, and stays where it is already chosen.
  Names are unique however spelt (a case-insensitive index); Other is never
  retired. An index item's "Takes by default" reads the same list.

**Consequences:** The data pack and the filing agree by construction: a
document is where its index item puts it. A project's index may take a
section added for another job. The rollback of 115 puts the fixed type back,
moving a record in an added section to Other.

### ADR-081 — No warning of a hold point not yet released
**Date:** 2026-12-10 · **Status:** Accepted · Amends ADR-076

**Context:** ADR-076 named, on every later step, the nearest hold point not
yet signed by everyone holding it: in Ready to sign, the sign-off dialog and
the step's panel. Signing was never refused for it. On a real job the
workshop runs ahead of the paperwork, so almost every step in Ready to sign
carried the note, which said nothing the person signing could act on. On
10 Dec 2026 the owner asked for it to be removed.

**Decision:** The warning is removed from the screens, and the plan no
longer carries `holdBefore` (`unreleasedHoldBefore` is gone from
`step-evidence.ts`). Signing after a hold point is unchanged: allowed. What
a step waits for is still shown where it is refused (`waiting`, ADR-075):
its record, column A before B and C, an open NCR, a request for inspection
(ADR-063).

**Consequences:** Ready to sign lists the steps without notes on hold
points. Whether a hold point was respected is read from the plan's
sign-off dates, as on paper.

### ADR-082 — The index editor shows what each item holds
**Date:** 2026-12-10 · **Status:** Accepted · Amends ADR-053

**Context:** Each item of the index editor showed a section dropdown reading
"No documents" and six tick boxes for the kinds of form. They are a setting,
made once and filled in by the built-in default, yet they read as a checklist
and as a list of what was uploaded. Nothing warned when a kind of form had no
item to go under, so a COC could be left out of the pack unnoticed. On 10 Dec
2026 the owner agreed to show the setting as a line, the records under each
item, and a warning; and then, to keep the editor plain, not to edit the
setting there at all.

**Decision:**
- Each item shows **Goes here automatically: …** (its documents' section
  and the forms it takes by kind), read only: the section dropdown, the
  form boxes and adding a section from an item are gone from the editor. An
  item keeps what the built-in default gave it (the API still takes
  `defaultSection` and `defaultKinds`, so the default and existing indexes
  are unchanged); an item added in the app takes only what is filed under
  it by name.
- Under it, the records filed there by number and title, each opening its
  record when clicked (a new tab from the editor; "Nothing filed yet", or
  "Not applicable"), placed as the server places them (`itemOf`,
  mirrored in the frontend's `lib/dataPackIndex.ts`) and worked out again
  as the items are edited.
- `unplacedKinds` names the kinds of form no applicable item takes; the
  editor and the Data pack tab (`unplaced` on the overview) warn that a
  record of one would be left out unless filed under an item by hand, from
  the record.
- The record form's index item list offers **Add an item to the index…** to
  whoever edits the index (the Quality Engineer). The record is put aside in
  memory (`lib/recordDraft.ts`, never the browser's storage, so files and
  text stay in the tab), the editor opens with a new item ready to name, and
  saving returns to the record with the new item chosen; cancelling returns
  to it as it was, no item chosen. Browser Back brings the record back too.
  The list on a form (an NCR, a COC) offers it as well as a document's. On a
  signed index with no draft it asks first, then edits the signed items as
  the next revision, started only on saving (its idempotency key kept until the
  save succeeds, so a retried save reuses the revision), so cancelling leaves no empty revision.

**Consequences:** The routing of records stays as it was, and the person
editing the index sees its effect before saving. A document whose item is
missing no longer has to be abandoned to add it. The warning doesn't block
saving or the pack: a job may have no record of some kind.

### ADR-083 — The index is signed, and the pack generated, once nothing is missing
**Date:** 2026-12-10 · **Status:** Accepted · Amends ADR-052, ADR-053 and ADR-077

**Context:** The index was signed off as soon as it was edited for the job,
before anything was filed, and a data pack could be generated at any time
as a draft listing its gaps. A signed index said nothing about whether the
pack held what it listed, and a draft with gaps was a version nobody would
approve. On 10 Dec 2026 the owner asked for the index to be signed only once
its records are filed, and the pack generated only once nothing is missing,
keeping the Quality Engineer's own review before approval.

**Decision:**
- A draft index is signed off (in the system, or by uploading the signed
  scan) only once every applicable item has a record filed under it, placed
  as the pack places records (`unfilledItems` in
  `data-pack-index.service.ts`); otherwise INVALID_STATE naming the items.
  A form not signed yet counts as filed here; it stays a gap of the pack. An
  item the job has nothing for is marked not applicable.
- `DataPackService.generate` refuses while `gapsOf` lists anything, the
  index's own sign-off and the plan's clearances among them, returning them
  in `details.gaps`, and refuses a version with a filed file it can't read.
  Every version holds everything the index lists. A record no applicable
  item takes is not a gap: it is left out, shown under "Not in the pack",
  and the editor and Data pack tab warn of a kind no applicable item takes.
- Approval stays a step of its own: the Quality Engineer downloads and
  reviews the version, then approves it; something found on review is put
  right and the pack generated again. No second reviewer.

**Consequences:** The index is signed near the end of the job, as the
statement that the pack holds what it lists; a client who wants the
contents agreed early is sent the printed draft. A revision being drafted
holds back generating until it is signed. Versions generated with gaps
before this keep them; the Gaps column still shows them.

### ADR-084 — A pressure test is run from a handwritten sheet and certified in the system
**Date:** 2026-12-12 · **Status:** Accepted · Amends ADR-065, ADR-072 and ADR-079

**Context:** The pressure test was entered on screen and its printed results
signed on paper by the Workshop supervisor, that scan closing the test. On
the floor the test is written up by hand on the test sheet as it runs, and
the figures on screen were copied from it; the paper held N/A where a figure
didn't apply, which the screen couldn't take, and a Retracted column the
floor doesn't fill in. On 12 Dec 2026 the owner asked for the data pack to
hold two pressure test documents: the handwritten sheet itself, and a
certificate generated from the results entered from it, mirroring it.

**Decision:**
- While a test is open, Print gives the blank test sheet for the floor, a
  page per item still to test, with the project, the item's serial number and
  its test heading filled in. The Quality Engineer or the Workshop Manager
  prints it and uploads the handwritten, ink-signed scan as the record's
  signed copy (only while OPEN; event `ADD_HANDWRITTEN_SHEET`).
- Submitting an attempt needs a handwritten sheet not yet tied to an
  attempt; submitting ties every such sheet to it (`attempts[].sheetFiles`),
  so each attempt keeps its own sheet. A sheet tied to an attempt can't be
  removed.
- The Retracted column is removed from the stroke test and no longer judged
  (old data keeps it, ignored). Leakage takes Yes, No or N/A, and the
  pressure drop a figure or N/A, as written on the sheet; N/A fails nothing.
- Once every item has passed (PENDING), the certificate is issued (action
  `ISSUE`) by a Quality Engineer, or the Workshop Manager standing in, and
  only once the last attempt has its sheet. It is numbered
  `AFRI-PTC-<job>-NNN`, one count per project from 001
  (`certificateNumber`), kept in `fields.certificate`, and closes the test
  and, as before, its request. The certificate shows the final results as
  entered under the heading of each item's test, with the facts of the job,
  and is signed in the system by its issuer; the handwritten sheet keeps the
  ink signatures, the release among them. (ADR-087 replaced this: one
  certificate for the test, without the readings, signed by hand.)
- In the data pack the test goes in under its index item as the
  certificate, then each attempt's handwritten sheets in order (the
  certificate first since 2026-12-14; before, it followed the sheets). An open test is a gap
  ("results not submitted", or "retest not submitted" once an attempt has
  failed and the test is open again for the failed items), a submitted one
  too ("certificate not issued");
  the pressure test leaves `SIGNED_FORMS`, which is now the COC alone.

**Consequences:** The pack holds the floor's own record of the test beside
a clean certificate of it. A test closed before this change from a signed
release keeps going in as it did. A test can no longer close from an
uploaded scan, and a test sent back is resubmitted against its sheet.

### ADR-085 — A plan may be signed by hand, its scan uploaded
**Date:** 2026-12-12 · **Status:** Accepted · Amends ADR-061 and ADR-075

**Context:** A plan in force is signed in the system, column by column
(ADR-061). On some jobs the floor signs the Operation/Event clearances on
the printed plan, as it always did, while the steps, verification documents,
data book ticks and checks are kept in the system. On 12 Dec 2026 the owner
asked for both: a plan built in the system and signed by hand, its scan
uploaded, and the plan signed in the system, which may still go to the
client to sign their steps and add remarks; both in the data pack.

**Decision:**
- Each plan is signed `SYSTEM` (the default) or `HAND` (`quality_plans.signing`,
  migration 116). The Quality Engineer or the Workshop Manager chooses, on a
  draft or the plan in force of an open project (`PUT
  /quality-plans/:id/signing`, event `SET_SIGNING`); a revision keeps it.
- A plan signed by hand prints with its clearance columns and foot blank
  (`/print?blank=true`, "to sign by hand"). Its scan is uploaded by the
  Quality Engineer or the Workshop Manager (PDF, JPEG or PNG up to 10 MB,
  `quality_plan_hand_copies`, event `ADD_SIGNED_COPY`), only to the plan in
  force, and clears the plan the moment it is uploaded: for the project's
  completion and for the data pack's gaps. A later scan takes its place in
  the pack; a plan with a scan stays signed by hand (revise it to change).
- The plan in the system stays, as the roadmap for filing records, and may
  still be signed there, the client's column C and remarks included. In the
  data pack the plan's page comes first, as printed with its clearances so
  far, then the latest hand-signed scan. Printed with its clearances from the
  system, the plan carries "System generated · signed in the Afrinov OMS"
  under its heading, so it is never taken for the plan signed by hand; the
  blank print to sign by hand keeps the plain heading.
- Before uploading, the page warns of steps naming a verification document
  with no record of it and of steps with an NCR still open. These are
  warnings: the scan clears the plan all the same.
- The Workshop Manager may now send a step back to the workshop too, as the
  Quality Engineer does (ADR-075), on either kind of plan.
- A client's person downloads the scan of their own project's plan
  (`GET /quality-plan-signed-copies/:id`).

**Consequences:** A job can keep the floor's ink signatures without losing
the plan as the system's checklist. Signing in the system no longer has to
be finished for such a plan, so its progress figure is shown beside
"Signed by hand", not as a gap. The rules for signing in the system are
unchanged for what is signed there.

### ADR-086 — A client's person is invited to sign chosen steps of the plan
**Date:** 2026-12-13 · **Status:** Accepted · Amends ADR-061

**Context:** A client's person signs column C of the plan in force, but only
once an Admin has made their account and given them the project (ADR-061).
On 13 Dec 2026 the owner asked for the Workshop Manager and the Quality
Engineer to invite the client from the plan itself: picking the steps the
client is to sign and the client's address. Afrinov has no mailbox to send
from yet.

**Decision:**
- On the plan in force of an open project, the Quality Engineer or the
  Workshop Manager (`CLIENT_INVITE_ROLES`) invites a client's person: an
  address and the steps they are to sign, chosen per invite from the steps
  with a check in column C (`quality_plan_client_invites` and their steps,
  migration 117). An Afrinov account's address, or a switched-off client
  account's, is refused; one invite waits per address per plan.
- The platform sends no mail. The invite gives a link once, `/client-invite#<token>`,
  with a message ready to paste, which the sender emails from their own
  mailbox. Only the token's SHA-256 is kept; the token is in the address's
  fragment so it reaches no server log. A link lasts 7 days; it is sent again
  with a new link (the old one stops working) or revoked.
- The link shows, with no sign-in, the project, the plan and the steps.
  Accepting it with no account for the address makes one, the `CLIENT` role
  alone, with the name and password the person gives; with a client account
  already, its password is checked as a sign-in is. Either way the account is
  given the project, the invite is accepted and the person is signed in on
  the plan. Accepting is rate limited as a sign-in.
- A person who came by invite to a project signs in column C only the steps
  of their accepted invites on the plan in force, not revoked
  (`invitedStepsOf`); an invite on an earlier revision gives nothing on the
  next, and revoking an accepted invite takes its steps away, keeping what
  was signed. A person given the project by an Admin, with no invite, signs
  every column-C step as before.

**Consequences:** The Workshop Manager and the Quality Engineer now make
client accounts, though only client-only accounts limited to the project of
the plan they invite to. Column C must still be signed on every step that
asks it before the project completes: steps not picked for anyone wait for
another invite, or for a plan signed by hand (ADR-085). Email from the
platform can be added later without changing the invite.

### ADR-087 — The pressure test certificate certifies the test and is signed by hand

**Date:** 2026-12-15 · **Status:** Accepted · Amends ADR-084

**Context:** The certificate of ADR-084 printed a page per item with the
test's sections as entered, so the pack showed the same figures twice: on
the certificate and on the handwritten sheets behind it. On 15 Dec 2026 the
owner asked for the certificate to do one thing, to prove and certify that
the test was run and passed, and to be signed by hand.

**Decision:**
- One certificate for the whole test, set as the COC is (a framed page, the
  logo and number at the top, the title over the logo's colours): the job
  (project, client, order, item, drawing, test record and request), a row
  per item with its serial number, description, test, **test pressure**, date
  tested and result (with the attempt it passed in when there were several),
  and the statement that the items were pressure tested and passed as
  recorded on the handwritten sheets filed with it. No readings, cycles,
  leakage, pressure drop or final inspection: those stay on the sheets.
- `ISSUE` still numbers it (`AFRI-PTC-<job>-NNN`) and closes the test. Nothing
  on it is signed in the system: it prints with two signatures to give by
  hand, approved for release by the Workshop Manager and certified by the
  Quality Engineer, each with name, signature and date.
- Its signed scan is uploaded as the test's signed copy, now also taken on a
  closed test with a certificate (event `ADD_SIGNED_COPY`); a signed copy
  that is no attempt's handwritten sheet is the certificate's
  (`certificateScans`). In the data pack the latest scan goes in first, then
  the handwritten sheets; until one is uploaded the test stays out and is a
  gap ("certificate … not signed yet: upload its signed copy").

**Consequences:** A certificate issued before this change is printed in the
new form and waits for its signed scan like any other before the next pack.
A scan uploaded to a closed test can't be removed; a later one replaces it in
the pack.

### ADR-088 — Alerts by email, watched from outside, recovered within a working day
**Date:** 2026-12-22 · **Status:** Accepted · Builds on ADR-037 and ADR-047

**Context:** OPS-01 holds the release: nothing tells anyone when the system is
down, backups fail or stock figures stop adding up, unless an Admin happens to
look at the Dashboard; no recovery objectives were agreed; installing a version
was a list of commands copied by hand. There is no production server yet.
ADR-088 is the next free number: 075 to 087 are taken by the open quality
control pull request.

**Decision (owner, 22 Dec 2026):**
- **Recovery objectives:** RPO 24 hours, RTO one working day. The nightly backup
  gives the first; entries lost to a server loss are entered again from the
  paper slips. A shorter RPO would need continuous log archiving, not asked for.
- **The API sends its own alerts, by email.** Every five minutes it checks what
  it can see: the database, server errors, slow pages against the read target of
  QA-08, the stock floor refusing a movement, the backups and restore tests
  (ADR-037) and the daily stock check (ADR-047). An alert is sent when a
  condition opens, again every 24 hours while it stays open, and once when it
  clears. Its state is kept in memory: after a restart an open condition is sent
  again, which is wanted. Nothing is stored, so no migration.
- **Email goes through Microsoft Graph**, from an app registration allowed to
  send as one mailbox only, to both Admins. Not SMTP with a password: Microsoft
  turns basic sign-in for SMTP off by default at the end of December 2026.
  Without the settings an alert is logged only (event `alert`), as in
  development, tests and CI. A test message proves delivery on demand.
- **An Azure availability test watches from outside**, polling
  `/api/v1/health/ready` through nginx and emailing the same people, for what the API can't report:
  the server or the API itself being down.
- **A release is installed with `ops/deploy.sh`**, run on the server by an
  Admin: checks, a backup, the install, readiness and a smoke test, and on
  failure the exact way back. No pipeline from GitHub to the server, which
  would need the server open to GitHub and a deploy key held there.

**Consequences:** The two Admins hear of a failure within about five minutes
(the outside test, within ten). The alert settings are secrets in the server's
`.env`, never in the repository. OPS-01 narrows to what only the server can
show: the install, a restore there, and alerts delivered there.

### ADR-090 — Who stands in for whom is one list, and time decisions say when someone did
**Date:** 2026-12-28 · **Status:** Accepted · Builds on ADR-039, ADR-043 and ADR-060

**Context:** The owner went through every role (Role Access and Permissions,
28 Dec 2026). The Director can stand in for every role; the Workshop Manager
stands in for the Quality Engineer and an absent Project Manager. Before any of
that is built, the stand-ins that already exist were each written their own
way: project issues named two roles in `issue-request.service.ts`, order
signing had its own table in `po-approval.ts`, and time approval a list in
`timesheet.service.ts`. Project issues and order signatures kept whether a
stand-in decided; a working day or job card approved by the Director did not.
ADR-089 is left for the flow test of the open quality control pull request,
which numbered it 088 before main took 088 for alerts.

**Decision (owner, 28 Dec 2026):**
- **One list of duties** (`src/shared/stand-ins.ts`, `DUTIES`): each names the
  role that usually does it and the roles that stand in. `actingAs` says whether
  someone may do it and whether they stand in; `mayDo` and `holdersOf` read the
  same list. Project issues, order signing and time approval read it, with the
  same people allowed as before:

  | Duty | Usually | Stand-ins |
  |---|---|---|
  | Approve a project issue | Workshop Manager | Director |
  | Approve, send back or reopen time | Workshop Manager | Director |
  | Sign a project order | Procurement Manager | CEO, Workshop Manager |
  | Countersign a project order | Director | CEO, Workshop Manager |
  | Sign a Stores order | Procurement Manager | Workshop Manager |

  A new stand-in is a line there, not a role check in a service.
- **A time decision keeps whether it was a stand-in's** (migration 121):
  `timesheets.decided_stand_in`, `job_cards.decided_stand_in` and
  `timesheet_events.stand_in`, set on an approval, a return and a reopening.
  Screens and the Excel name the decider "(standing in)". Null means not
  known: decisions before the migration (who held which role then isn't kept,
  so nothing is filled in), steps that are no decision, and a job card sent
  back by the clock times.
- **Nothing else changes.** There is no check that the usual person is away;
  nobody approves their own work, two signatures still come from two people.
- **The quality stand-ins wait for the quality branch.** Marking a plan's
  approval as a stand-in's and keeping a person to one column of a step change
  code that the open quality control pull request rewrites, so they follow it.

**Consequences:** Who may stand in reads in one place, and a test holds it to
the lists it replaced. Admin still does none of these duties without holding a
role that does. Rolled back by `prisma/rollbacks/20260101000121_time_stand_ins.sql`.
Migration 121 follows the quality branch's 110 to 120, so neither renumbers the
other; `prisma migrate deploy` applies those when they arrive, though their
numbers are lower.

### ADR-091 — The Procurement Manager does all of Procurement
**Date:** 2026-12-28 · **Status:** Accepted · Builds on ADR-020, ADR-030 and ADR-090

**Context:** The Procurement Manager signed orders and saw them, but couldn't
raise one, add a supplier or see a delivery: that was the buyer's work, so a
small team needed two people for every order even when the manager was there.

**Decision (owner, 28 Dec 2026):**
- **The Procurement Manager holds the buyer's permissions** (migration 122):
  suppliers, adding an item from an order line, unit costs, projects, and
  raising, submitting, cancelling and closing project orders and requests for
  quotation.
- **They raise Stores orders too** (`order:stores_stock`), as the store does.
- **They see deliveries, and book none in.** `view:goods_receipt`, but not
  `receive:inventory`: the store keeps booking stock in, so a delivery is
  counted by someone other than whoever ordered it. Receiving asks for
  `receive:inventory` first, so holding `order:stores_stock` doesn't open it.
- **Nobody signs an order they raised**, as before. One the Procurement Manager
  raises is signed by the CEO or the Workshop Manager standing in (ADR-090);
  over the threshold the Director, or a stand-in, still countersigns. A Stores
  order they raise is signed by the Workshop Manager.

**Consequences:** Orders the Procurement Manager raises wait for the CEO or the
Workshop Manager, so each needs to be on hand. Nobody else's access changes.
Rolled back by `prisma/rollbacks/20260101000122_procurement_manager_buys.sql`.

### ADR-092 — The Director stands in for every role
**Date:** 2026-12-28 · **Status:** Accepted · Builds on ADR-030, ADR-043, ADR-060, ADR-090 and ADR-091

**Context:** The owner wants the Director able to do any role's work when it
needs doing, not only their own (Role Access and Permissions, 28 Dec 2026).
The Director held twelve permissions and stood in for the Workshop Manager on
project issues and time only.

**Decision (owner, 28 Dec 2026):**
- **Every permission but Admin's own, and Quality's** (migration 123): managing users,
  settings and the audit log stay with Admin, kept apart by the owner. Quality's
  work (`manage:quality`, `contribute:quality`) waited for the quality services'
  role checks to be rewritten, and came with ADR-094 (migration 126). The
  Director raises and receives orders, issues and counts stock, keeps suppliers,
  locations and recipients, raises Sales RFQs, records time and loads clock
  times, as the roles that usually do.
- **A stand-in on the Procurement Manager's signature** (`DUTIES` in
  `stand-ins.ts`): on project and Stores orders, marked as standing in. On an
  order over the threshold, the Director who signs the Manager's step can't
  also give the Director's: the CEO or the Workshop Manager countersigns.
- **The safeguards bind the Director as the role they stand in for:** nobody
  approves their own work or signs an order they raised, two signatures come
  from two people, column C of a quality plan stays with the client, and
  someone always holds Admin. No check that the usual person is away.
- **Quality waits for the quality branch.** `manage:quality` and
  `contribute:quality`, and the Director in Quality's role checks
  (raising and approving records, the data pack index), change code the open
  quality control pull request rewrites, so they follow it. The Director keeps
  `view:quality` and approving plans by role (ADR-055).

**Consequences:** The Director's lists grow: orders waiting on the Procurement
Manager now wait on them too, and Sales RFQs and the store's pages open for
them. A Director who loads a day's clock times may still approve it; nothing
relates the two, as nothing did for HR. Rolled back by
`prisma/rollbacks/20260101000123_director_stands_in.sql`, with the code.

### ADR-093 — A Project Manager role
**Date:** 2026-12-28 · **Status:** Accepted · Builds on ADR-032, ADR-039, ADR-060, ADR-074 and ADR-092

**Context:** Afrinov has a Project Manager job, but the platform had no role
for it: any user could be named a project's manager, and being named handed
them the project's budget and spend, its schedule and work, and its closing
(Role Access and Permissions, 28 Dec 2026).

**Decision (owner, 28 Dec 2026):**
- **A role of its own** (`PROJECT_MANAGER`, migrations 124 and 125). Across
  every project: setting projects up (`manage:projects`), who is busy and
  capacity (`view:workload`), every order with its prices
  (`view:purchase_order`), quality plans and records (`view:quality`) and
  reports. The budget, schedule, crews, work given out, closing and handover
  stay with being named on a project, as before.
- **Approves nothing.** The Workshop Manager keeps time, project issues and
  quality plans.
- **Only the role is named** (`shared/project-managers.ts`): a project's manager
  holds the Project Manager, Director or Admin role (400 otherwise), checked
  with the project's row held and under the accounts lock; someone managing an
  open project keeps one of those roles (409 otherwise), so the gap can't
  reopen by taking the role away.
- **Managers named before are listed, then settled one by one.** They keep
  their projects, and editing a project leaves its manager alone;
  `npm run check:project-managers` (read-only) lists them.
- **Two stand-ins for an absent Project Manager:** the Director (who holds
  `manage:project_schedule` since ADR-092) and the Workshop Manager (given it
  by migration 125) change any project's schedule and give out its work. The
  Workshop Manager neither closes the project nor sees its money. A schedule
  change by anyone but the project's manager is marked `standingIn` in its
  audit record.

**Consequences:** The Project Manager follows every project's orders on the
Procurement step and on Orders, and sees who is busy, but not clock times,
timesheets or a day's job cards, which need `view:time`. Capacity also opens to
`view:workload`: of the roles holding it, only the Project Manager had no other way in. Rolled back
by `prisma/rollbacks/20260101000125_project_manager_permissions.sql`, with the
code (the enum value of migration 124 stays); after migration 108 is put back,
run 125 again.

### ADR-094 — Stand-ins in Quality
**Date:** 2026-12-29 · **Status:** Accepted · Builds on ADR-049, ADR-061, ADR-062, ADR-064, ADR-069, ADR-077, ADR-084, ADR-090 and ADR-092

**Context:** The Director stands in for every role (ADR-092), and the Workshop
Manager stands in for the Quality Engineer, but each of Quality's role checks
named one role, and the Director held neither `manage:quality` nor
`contribute:quality`, which waited for the quality branch (Role Access and
Permissions, Phase 5; owner, 28 Dec 2026).

**Decision (owner, 28 Dec 2026):**
- **The Director acts as the Quality Engineer and the Workshop Manager, never
  the client** (`quality/quality-roles.ts`, from the duties in
  `shared/stand-ins.ts`), and holds Quality's work (migration 126). Each check
  still names its usual role; `qualityRolesOf` adds the Director's. Column C,
  and a client's projects, stay with the client.
- **The Workshop Manager raises Quality's records "for Quality":** a COC, a
  concession, an inspection report and a pressure test. They also enter and
  submit a report or a test. The record keeps `raisedAs` (and a report
  `preparedAs`), which an edit never sets. Forms print the name with
  "Workshop Manager, for Quality", or "Director, for Quality".
- **Whoever raised a concession doesn't release it, and whoever prepared a
  report doesn't approve it.** Whoever raised a concession still gives its
  requester's approval, as the form asks.
  - A concession is never released by whoever raised it, nor by whoever gave
    its Quality or Engineering approval. So one the Workshop Manager raised is
    released by the Director. Whoever raised it withdraws it rather than
    rejecting it at release.
  - An inspection report is never approved by whoever prepared it, nor by
    whoever reviewed it. So one the Workshop Manager prepared is approved by
    the Director after a Quality Engineer's review. One prepared standing in
    isn't reviewed by its preparer.
- **One column of a step a person** (`signRefusal`), so the Director, who can
  stand in for columns A and B, never clears a step alone.
- **Stand-ins are recorded.**
  - A plan the Director approves without the Workshop Manager's role is
    marked `approved_standing_in` (migration 126) and shown as
    "(standing in)".
  - Columns A and B signed by the Director, and an index the Director signs
    off, are marked `standingIn` in the audit log.
  - The index's sign-off keeps the role DIRECTOR; migration 126 widens its
    check to allow it.
  - A concession's Quality, Engineering or release row, and an inspection
    report's review or approval, given by the Director without the role are
    marked `standingIn` in the record's audit entry (and on the report's
    signature); so is a data pack section the Director adds or keeps. Whoever
    gives the requester's row, or acts in their own role, is never marked.
- **The certificate's two signatures stay apart.** A pressure test's
  certificate is issued in the system by the Quality Engineer, or by the
  Workshop Manager or the Director for Quality. It is still signed by hand
  by two people, and prints who certifies it: "Quality Engineer", or
  "Workshop Manager, for Quality" or "Director, for Quality" for a stand-in.
  It is approved for release by the Workshop Manager, or, when the Workshop
  Manager certified it, by "Director, for the Workshop Manager".
- **What waits on someone is what waits on their own roles.** The Director's
  list holds only what the Workshop Manager can't do on a record they raised
  or prepared: its release, or its approval.

**Consequences:** When no Quality Engineer is free, the Workshop Manager can
raise and enter the whole of a job's quality record, and a second person
still decides each one. Rolled back by
`prisma/rollbacks/20260101000126_director_in_quality.sql`, together with the
code. The rollback takes the permissions back and drops the column; the
audit log keeps who stood in, and putting the migration back fills the
column from it. It puts the index check back NOT VALID, so
sign-offs the Director gave stay.
