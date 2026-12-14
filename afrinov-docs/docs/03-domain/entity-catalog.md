<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-007</b></td>
<td align="center"><b><i>Entity Catalog</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-007 updated=2026-12-14 by="Ntokozo Maselala" body=67ccdaed9536 -->

# Entity Catalog

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Material, Supplier, order lines and the entities added on 2026-12-02 against 6bcf296; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; the Project Control entities on 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14

For every entity: purpose, owner (domain), key attributes, lifecycle,
source in the AS-IS system, mutability, and auditability. Column-level
detail is in `07-data/database-schema.md`.

## Material
- **Purpose:** the thing being tracked as stock.
- **Owner:** Inventory.
- **Attributes:** id, sku (unique), name, description, category (enum:
  FASTENERS_SLUGS_INSULATION, TOOLING_PPE_ELECTRICAL, PROJECT_MATERIAL,
  CONSUMABLES, TOOLS), unitOfMeasure (a row of `units_of_measure`, COUNTED
  or MEASURED), requiredStock, unitCost (optional; set only with
  edit:unit_cost and a reason, each change a `material_cost_changes` row,
  ADR-039), active, trackUse (each issue is later marked used up or broken;
  never on a tool, ADR-026), projectNumber (a Projects item's project,
  ADR-046), packSize and packLabel (an item kept in a measured unit and
  counted in packs, a 5 l tin; both or neither, size above 0; ADR-048).
- **Lifecycle:** created, then active or inactive (`PATCH /materials/:id`).
  Category cannot be changed after creation (it is not in the update
  schema).
- **AS-IS source:** one row per `*Main` sheet; the import reads four
  categories (not Tools), see `07-data/migration-strategy.md`.
- **Mutable:** name, description, unit, Required Stock, unit cost, track use,
  pack size and label, and its project until it has stock movements. Its
  status changes only on `PATCH /materials/:id/status`, with a reason, once
  it is clear (ADR-033).
- **Auditable:** yes (CREATE, UPDATE).

## MaterialCode
- **Purpose:** an item's earlier codes: a workbook Product ID and the name
  its row had, so an item can be found by the code people know (ADR-048).
- **Attributes:** material, code, the name as written, source, import.
  Unique per item and code; one code may belong to several items, as the
  workbook reused them.
- **Lifecycle:** written by the workbook import, in its one transaction.

## LocationAlias
- **Purpose:** a spelling of a place the workbook used and the one location it
  means, so the next import suggests it by itself (ADR-048).
- **Attributes:** alias (the spelling, unique), location, source, import.
- **Lifecycle:** written by the import; it stops if a spelling already means
  another place.

## DataException
- **Purpose:** a default the workbook import applied because it could not
  know better, kept until someone checks it (ADR-048).
- **Attributes:** kind (the dry run's problem code, such as NEGATIVE_STOCK or
  PRICE_CONFLICT), status (OPEN, CONFIRMED, FIXED), material and location
  where known, sheet, row, Product ID and item name, detail, source, import,
  createdAt, resolvedAt, resolvedBy, resolutionNote.
- **Lifecycle:** added OPEN by the import; closed once, as CONFIRMED (the
  default was right) or FIXED, on **Data to check**; a second close is 409.
  Never deleted.
- **Auditable:** yes, each close.

## Location
- **Purpose:** where stock physically sits.
- **Attributes:** id, name (unique), code (optional, unique), type (RACK,
  STOREROOM, SHOP_FLOOR_AREA, CONTAINER, OFF_SITE), active, address,
  description, contact person/phone/email, notes.
- **Lifecycle:** created, then active or inactive; deleted only when
  nothing refers to it (no racks, receipt lines, transactions or balances).
- **AS-IS source:** free-text `Location`/`Rack` column, mapped by a person
  during import (see `07-data/migration-strategy.md`).
- **Mutable:** all master fields.
- **Auditable:** yes (CREATE, UPDATE, ACTIVATE/DEACTIVATE, DELETE).

## Rack (retired)
- **Now:** a Location of type Rack, located in its room (`parentId`, one
  level). The separate Rack record was copied onto locations (Phase 3.1),
  its page and API retired (3.2) and its table dropped (3.3); its project,
  capacity and status were dropped, as decided.
- **History:** the audit log keeps each rack's entries (CREATE, UPDATE,
  ARCHIVE) and its last full record (`MOVE_TO_LOCATION` or `DISCARD`), so
  Movements still names it.

## Supplier
- **Purpose:** external vendor of materials.
- **Attributes:** id, name (unique ignoring case), contact name/email/phone,
  notes, active.
- **Lifecycle:** created, edited, deactivated and reactivated
  (`PATCH /suppliers/:id`). An inactive supplier gets no new orders and
  isn't asked on a new RFQ; orders already placed with them carry on, and a
  quote on an RFQ already sent to them can still be recorded (ADR-038).
- **AS-IS source:** free-text `Supplier Name`; the purchase order template's
  vendor list. The import takes supplier names typed in by the buyer.
- **Mutable:** the master fields and active.
- **Auditable:** yes (CREATE, UPDATE).

## PurchaseOrder / PurchaseOrderLine
- **Purpose:** a formal order for material from a supplier.
- **Attributes (PO):** id, number, supplier, status, notes,
  expectedDeliveryDate, createdBy/At, approved/delivered/cancelled/closed
  by and at, cancellation and close reasons.
- **Attributes (Line):** material, orderedQty, receivedQty (raised as goods
  are received, lowered by a return to the supplier or a reversed receipt
  line, ADR-040), unitPrice (the supplier's list price) and the line's
  discount; the order carries VAT, settlement discount, project (none for a
  Stores order) and its signatures (ADR-030).
- **Lifecycle:** see `state-machines.md`.
- **AS-IS source:** does not exist today; new capability.
- **Mutable:** only notes and expected delivery date, while DRAFT,
  PENDING_APPROVAL or (if the setting allows) APPROVED. Lines are never
  edited after creation.
- **Auditable:** yes, except creation.

## GoodsReceipt / GoodsReceiptLine
- **Purpose:** records goods physically arriving.
- **Attributes:** id, number, optional PO, supplier, deliveryRef, status,
  receivedBy, receivedAt; lines: material, location, quantity, optional PO
  line.
- **AS-IS source:** rows where `In/Out = IN` on `*Issued` sheets.
- **Lifecycle:** counter receipts are created already POSTED; receipts
  recorded through the procurement API are created SUBMITTED and then
  posted.
- **Mutable:** no endpoint edits a receipt.
- **Auditable:** counter receipts yes (RECEIVE_STOCK); procurement receipt
  create and post no.

## InventoryTransaction
- **Purpose:** the immutable ledger entry for any stock movement.
- **Attributes:** id, material, location, type (RECEIPT, ISSUE,
  TRANSFER_OUT, TRANSFER_IN, ADJUSTMENT, RETURN), signed quantity,
  reference (type + id), recipient, reason code and note, project, actor,
  postedAt, pairedWith (transfer), reverses (reversal).
- **AS-IS source:** rows on `*Issued` sheets (Receipt/Issue), implicit for
  Transfer/Adjustment (not modelled distinctly in the workbook).
- **Mutable:** never after posting (ADR-002); corrected by reversal
  (ADR-005).
- **Auditable:** is itself the audit trail for stock.

## ConsumableOutcome
- **Purpose:** what became of part of an issue line of an item that tracks
  use: USED_UP or BROKEN (ADR-026). Moves no stock.
- **Attributes:** id, issue (an ISSUE transaction), outcome, quantity, note,
  withdraws (the outcome a withdrawal withdraws), actor, createdAt.
- **Mutable:** never; a mistake is withdrawn by a second row, with a reason.
- **Auditable:** `CONSUMABLE_OUTCOME`, `CONSUMABLE_OUTCOME_WITHDRAW`.

## MaterialStatusChange
- **Purpose:** an item deactivated or reactivated, and why (ADR-033). Moves no
  stock; Movements lists it with no quantity.
- **Attributes:** id, material, active (the status it changed to), reasonCode,
  note, actor, createdAt. reasonCode is null only on changes from before this
  record.
- **Mutable:** never; a mistake is put right by changing the status back.
- **Auditable:** Material `ACTIVATE`, `DEACTIVATE`.

## InventoryBalance
- **Purpose:** current on-hand quantity per material per location.
- **Attributes:** material, location, quantity, updatedAt.
- **AS-IS source:** `Current Stock` cell.
- **Mutable:** only by recompute from the ledger after a movement.
- **Auditable:** N/A; audit lives at the transaction level.

## Project
- **Purpose:** ties issues and returns to a client job.
- **Attributes:** projectNumber (PK, e.g. `AFRI-1325`), name, code,
  description, status (PLANNING, ACTIVE, ON_HOLD, COMPLETED, CANCELLED),
  manager (User), client, start/end date, notes, active.
- **AS-IS source:** `Project No.` sheet and column on `*Issued` sheets.
- **Lifecycle:** created; `DELETE` archives it (inactive and CANCELLED).
  Issues against an inactive project are refused.
- **Auditable:** yes (CREATE, UPDATE, ARCHIVE).

## Recipient ("Issued To")
- **Purpose:** who receives issued stock: a worker, machine, client site or
  contractor (ADR-008). Not a user account.
- **Attributes:** id, name (unique ignoring case), type, notes, active, and
  for a worker or contractor a trade (`labourRateId`, a Labour rates role,
  ADR-060).
- **AS-IS source:** `Employees` sheet and the free-text `Issued To:` column.
- **Lifecycle:** created, then active or inactive; never deleted.
- **Auditable:** yes (CREATE, UPDATE).

## User
- **Purpose:** a person who signs in and performs actions.
- **Attributes:** id, email (unique), name, active, roles.
- **AS-IS source:** none; the workbook has no accounts. `Issued By:` maps
  to the transaction's actor.
- **Mutable:** name, active, roles (administrator only).
- **Auditable:** yes (CREATE, UPDATE).

## Setting, AuditLogEntry, Role, Permission
Supporting entities; see `07-data/database-schema.md` and
`07-data/audit-model.md`. Other entities added since this catalog was first
written are in `07-data/database-schema.md`: adjustment and issue requests
(ADR-043, ADR-044), receipt confirmations (ADR-034), tool repairs and loan
extensions, project schedules and steps (ADR-032), RFQs and Sales RFQs,
labour rates, month closes (ADR-041), sign-in events, backup and stock
reconciliation runs.

## QualityPlan
- **Purpose:** a project's Quality Control Plan: what is checked at each step
  of the job and how the Workshop (A), Quality (B) and the client (C) take
  part (ADR-049).
- **Owner:** Quality.
- **Attributes:** project, revision (0, then one more each time), status
  (DRAFT, APPROVED, SUPERSEDED), item, quantity, client order, drawing and
  revision, stages and their steps (description, verification document, data
  book, check for A, B and C: H, W, R, V, S or C, remarks; in
  `quality_plan_steps`), revision note, who approved it and when, the
  send-back note, by whom and when; each step's clearances in
  `quality_plan_sign_offs` (A, B, C; ADR-061), each with its signer's optional remark (ADR-066).
- **Lifecycle:** drafted from the template (`quality/qcp-template.ts`) by the
  Quality Engineer or the Workshop Manager; approved, or sent back with a
  note, by the Workshop Manager or the Director standing in (ADR-055); signed in
  the system step by step: A by the Workshop Manager, B by the Quality
  Engineer, C by the client's person (ADR-061). Never edited once approved: a revision, with a
  reason, supersedes it when approved. One draft and one approved per
  project.
- **Auditable:** yes.

## QualityRecord
- **Purpose:** what proves a step: an NCR, concession, technical query,
  Certificate of Conformance, document, request for inspection, Dimensional
  Inspection Report or hydraulic cylinder test (ADR-051, ADR-054, ADR-063 to ADR-065).
- **Attributes:** project, kind, number within the project (NCR-1438-001,
  CR-, TQ-, DOC-, RFI-, HCT-; AFRI-COC-1438; an inspection report
  AFRI-02A-1438-06-05-07-01), status, title, step of the plan, section (for a document), document
  revision, index item, the request a report was prepared from, the paper form's fields (JSON checked by kind), its
  files (`quality_files`: PDF, JPEG or PNG up to 10 MB, one may be its signed
  copy) and its events (`quality_record_events`, added to only).
- **Lifecycle:** NCR: OPEN → CORRECTED → CLOSED (back to OPEN if not
  effective). Concession: PENDING → APPROVED or REJECTED on screen (ADR-062).
  Technical query: OPEN → ANSWERED → CLOSED. COC: ISSUED. Document: FILED.
  Request for inspection: OPEN → CLOSED once every report it asks for is
  closed (ADR-063, ADR-065). Inspection report: OPEN → PENDING (submitted) →
  CLOSED (approved; external: on submission) (ADR-064). Hydraulic cylinder
  test: OPEN → PENDING (submitted) → CLOSED (its signed release uploaded)
  (ADR-065). Any may be WITHDRAWN with a reason.
- **Auditable:** yes, every step.

## DataPackIndex
- **Purpose:** what a project's data pack holds, in order (ADR-053).
- **Attributes:** project, revision, status (DRAFT, SIGNED, SUPERSEDED),
  items (name, applicable, what each takes by default), the signed scan, who
  uploaded it and when.
- **Lifecycle:** drafted from the built-in default (migration 82, not edited
  in the app, ADR-057), edited for the job, printed, signed by uploading its
  stamped scan; changed after signing only by a revision.

## DataPack
- **Purpose:** the PDF the client receives, generated from the plan in force,
  the signed index and the records (ADR-052).
- **Attributes:** project, version, status (DRAFT, APPROVED, SUPERSEDED), the
  plan and index it was built from, its sections and gaps, page count, the
  PDF and its size, who generated and approved it and when.
- **Lifecycle:** each version generated by the Quality Engineer; only the
  latest, with no gaps and nothing changed since, is approved.

## ProjectBudget
- **Purpose:** what a job was sold for, measured against (ADR-060).
- **Attributes:** project, Sales RFQ (unique), client's order number, labour,
  material, other and delivery cost (excl. VAT and markup), revenue excl.
  VAT, accepted by and at, superseded by, at and why; labour per trade
  (`ProjectBudgetLabour`: hours = Σ hours × line quantity, and cost).
- **AS-IS source:** the quotation in the job file.
- **Lifecycle:** accepted from an approved Sales RFQ; one current per
  project; superseded by a revised quotation with a reason, never edited
  (only the client's order number is corrected).
- **Auditable:** yes (PROJECT_BUDGET_ACCEPT, PROJECT_BUDGET_ORDER_REF), seen
  only with `view:project_budget`.

## ProjectStepCrew
- **Purpose:** who is planned on a schedule step, with planned hours (ADR-060).
- **Attributes:** step, recipient (a worker or contractor with a trade),
  planned hours (> 0).
- **Lifecycle:** set whole by the project's manager; copied to next month's
  schedule for those still eligible; someone taken off keeps the hours they
  recorded.

## Timesheet / TimeEntry / TimesheetEvent
- **Purpose:** one person's working day (ADR-060).
- **Attributes:** recipient, work date (unique together), status (DRAFT,
  SUBMITTED, RETURNED, APPROVED), clock-in and clock-out, note, recorded,
  submitted and decided by and at, return reason, the rules approved under.
  Entries: start and end, minutes, a step or an activity (not both), note,
  minutes per category (ordinary, weekday overtime, Saturday, Sunday,
  holiday), the trade, hourly rate and cost. Events: kind, actor, time,
  from and to status, reason and a snapshot, only added.
- **AS-IS source:** paper timesheets.
- **Lifecycle:** recorded as DRAFT, submitted, then approved or sent back
  (RETURNED); an approved day is reopened with a reason; a draft never
  submitted may be discarded (its last state kept in the audit log).
- **Auditable:** every step in `timesheet_events`, except a discard, which
  deletes the draft with its events and writes TIMESHEET_DISCARD to the audit
  log.

## WorkActivity
- **Purpose:** what time not on a project goes on (ADR-060).
- **Attributes:** name (unique ignoring case), active.
- **Lifecycle:** five seeded; added and switched off by whoever approves
  days; one on recorded days keeps its name and is never deleted.
- **Auditable:** yes (CREATE, UPDATE).

## DayOffWork
- **Purpose:** a step's work for someone on a weekend or other closed day, given
  out by the project's manager or Admin (ADR-074).
- **Attributes:** step, recipient, work date (unique together), minutes (above 0,
  at most 1440), who set it and when.
- **Lifecycle:** replaced for a day until it is on the person's card; goes with
  the step, or with the person leaving its crew.
- **Auditable:** yes (DAY_OFF_WORK on the schedule).

## JobCard / JobCardLine
- **Purpose:** one person's work for a working day from the plan, with their
  timesheet beside it (ADR-073).
- **Attributes:** recipient, work date (unique together), status (OPEN,
  SUBMITTED, RETURNED, APPROVED, CLOSED), the ordinary day's minutes, whether it
  is for a day off, issued at, due at, filled in, sent and decided by, when sent
  and decided, return reason, why the day ran late, the working day it posted. Lines: a step or an
  activity (not both), planned and worked minutes, outcome (FINISHED,
  MORE_NEEDED, NOT_STARTED), minutes left, reason, and whether its person added it (before ADR-074).
- **Lifecycle:** see `state-machines.md`.
- **Auditable:** yes (JOB_CARD_STARTED until ADR-074, _WORK_PLANNED, _SAVED, _SENT, _TAKEN_BACK, _APPROVED,
  _RETURNED, _REOPENED).

## ClockTime / ClockingPerson / Absence
- **Purpose:** what HR loads: a person's clock-in and clock-out, who a name and
  number in the clocking file is, and leave, sickness or absence (ADR-073).
- **Attributes:** clock time: recipient, date, in, out (none counts as zero),
  loaded by. Clocking person: number and name (unique together), recipient or
  none when left out. Absence: recipient, date, kind (LEAVE, SICK, ABSENT).
- **AS-IS source:** clock times and people, the clocking system's Person
  Authentication Record; absences, marked by HR.
- **Auditable:** yes: CLOCK_TIMES, ABSENCE and ABSENCE_CLEARED on `Recipient`,
  CLOCKING_PERSON on `ClockingPerson`.

## ProjectStepLink
- **Purpose:** a step starts after another finishes (ADR-073).
- **Attributes:** step, the step it waits for; never itself, and the service
  refuses a circle. A step may also have a phase and an order it waits for.

## Tool (Material subtype behaviour)
- **Purpose:** a Material in the Tools category with check-out tracking.
- **Attributes:** `serialNumber` (unique, for a tool kept as one unit). There
  is no holder or status column: who has a tool is derived from its open
  `LOAN` movements less their `LOAN_RETURN`s (`shared/inventory/tool-loans.ts`).
- **AS-IS source:** `Tools Main`/`Tools Issued` with `Check In/Out` column.

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma:28-531`
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts:18-25` (update schema has no category)
- `afrinov-platform/apps/backend/src/modules/inventory/location.service.ts:64-78,214-224`
- `afrinov-platform/apps/backend/src/modules/inventory/rack.service.ts:157-170`
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.routes.ts:33-36,78-95`
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:442-447`
- `afrinov-platform/apps/backend/src/modules/procurement/goods-receipt.service.ts` (created SUBMITTED)
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:72-82` (created POSTED)
- `afrinov-platform/apps/backend/src/modules/operations/project.service.ts:14-20,190-198`
- `afrinov-platform/apps/backend/src/modules/operations/recipient.service.ts:1-3`
- `afrinov-platform/apps/backend/src/modules/project-control/` (budget, timesheet and work activity services)
