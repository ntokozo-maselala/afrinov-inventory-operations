<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-006</b></td>
<td align="center"><b><i>Functional Requirements</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>15/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-006 updated=2026-12-15 by="Sbonakaliso Ngcobo" body=b67194bf5fe0 -->

# Functional Requirements

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; FR-INV-008, FR-PROC-001 and the Quality, Workbook import and Job tracking sections against 6bcf296, 2026-12-02; the Project control section against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; unallocated time against PR #245, 2026-12-14; a reason only over plan (migration 106) against PR #246, 2026-12-14; typed clock times and night shifts against PR #247, 2026-12-14; recorded days waiting for HR against PR #248, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; the week ahead (ADR-074) against PR #250, 2026-12-14; date ranges (ADR-074, migration 109) against PR #251, 2026-12-14; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09

Traceable to Business Requirements (see `requirements-traceability-matrix.md`).

## Inventory
- **FR-INV-001** The system shall allow authorised users to create and edit
  Material master records (name, category, unit of measure, required-stock
  threshold). *(→ BR-001)*
  *Status:* Implemented (plus description, unit cost, active flag, and a pack size and name for an item counted in packs, ADR-048; category fixed after creation).
- **FR-INV-002** The system shall allow authorised users to record a Goods
  Receipt, creating an immutable inventory transaction. *(→ BR-003)*
  *Status:* Implemented (counter receipt or PO receipt).
- **FR-INV-003** The system shall allow authorised users to record a Stock
  Issue against a material, location, quantity, employee, and optional
  project reference. *(→ BR-004)*
  *Status:* Implemented, with a recipient from the Recipients list instead of an employee (ADR-008); several items per entry.
- **FR-INV-004** The system shall allow authorised users to record a Stock
  Transfer between two locations as a linked pair of transactions with no
  net quantity change. *(→ BR-005)*
  *Status:* Implemented.
- **FR-INV-005** The system shall allow authorised users to record a Stock
  Adjustment with a mandatory reason code. *(→ BR-006)*
  *Status:* Implemented; reason code required by request validation.
- **FR-INV-006** The system shall compute InventoryBalance as the sum of all
  posted transactions for a material/location, never as a directly editable
  field. *(→ BR-001, BR-012)*
  *Status:* Implemented: the balance row is recomputed from the ledger sum after every movement; no endpoint edits it.
- **FR-INV-007** The system shall flag any material whose total on hand has
  run short of its Required Stock: URGENT below 20% of it, WARNING below 40%
  (configurable). *(→ BR-007)*
  *Status:* Implemented. Corrected 2026-11-02 from "at or below its required-stock threshold": Required Stock is the quantity to keep on hand, not a threshold (A-05, ADR-014).
- **FR-INV-008** The system shall track tools as checked-out-to-person state,
  distinct from consumable quantity tracking. *(→ BR-008)*
  *Status:* Implemented: check-out and check-in to a recipient with a due date, due date changes, damaged tools held for repair, lost tools written off (`04-processes/tool-loans.md`).

## Procurement
- **FR-PROC-001** The system shall allow authorised users to maintain a
  Supplier master (name, contact details). *(→ BR-013)*
  *Status:* Implemented: create, list, edit, deactivate and reactivate (TD-013 resolved).
- **FR-PROC-002** The system shall allow authorised users to create a
  Purchase Order against a supplier with one or more material lines and
  quantities. *(→ BR-014)*
  *Status:* Implemented; on by default, behind `PROCUREMENT_ENABLED` (ADR-019).
- **FR-PROC-003** The system shall allow a Goods Receipt to be matched
  against an open Purchase Order, updating the PO's received quantity and
  status. *(→ BR-014)*
  *Status:* Implemented (on by default); only APPROVED or PARTIALLY_RECEIVED orders.
- **FR-PROC-004** The system shall allow a Goods Receipt to be recorded
  without a Purchase Order (ad hoc receipt), consistent with current
  practice, subject to permission. *(→ BR-003)*
  *Status:* Implemented as counter receipts (`receive:inventory`); always available.

## Reporting
- **FR-REP-001** The system shall provide a current-stock report filterable
  by category and location. *(→ BR-001, BR-009)*
  *Status:* Implemented (also by material).
- **FR-REP-002** The system shall provide a movement-history report
  filterable by material, date range, and transaction type. *(→ BR-002)*
  *Status:* Implemented (also by project).
- **FR-REP-003** The system shall provide a stock-value report by category
  and overall. *(→ BR-009)*
  *Status:* Implemented; plus month-end report by category.
- **FR-REP-004** The system shall provide a consumption report filterable by
  project number. *(→ BR-010)*
  *Status:* Implemented; also by recipient and date range.

## Quality
- **FR-QC-001** The system shall let Quality draft each project's Quality
  Control Plan from the current template, have it approved by the Workshop
  Manager (or the Director), have each step of the plan in force signed in the
  system, column by column, by the Workshop Manager (A), the Quality Engineer
  (B) and the client's person (C), each only where the step has a check in that
  column, and print it with the signers' initials; an approved plan changes only by an
  approved revision. *(→ BR-015)*
  *Status:* Implemented (ADR-049, ADR-055, ADR-061).
- **FR-QC-002** The system shall keep a project's quality records (NCRs,
  concessions, technical queries, Certificates of Conformance, documents and
  Dimensional Inspection Reports, requests for inspection and hydraulic
  cylinder tests), each with its paper form's fields, its files and every step
  it went through; concessions approved, inspections requested and readings
  entered on screen. *(→ BR-015)*
  *Status:* Implemented (ADR-051, ADR-054, ADR-059, ADR-062 to ADR-065, ADR-067 to ADR-070, ADR-072).
- **FR-QC-003** The system shall generate the client's data pack from the
  signed index, the plan and the records, list what is missing, and allow only
  a complete, current version to be approved. *(→ BR-015)*
  *Status:* Implemented (ADR-052, ADR-053, ADR-057, ADR-071, ADR-077).
- **FR-QC-004** The system shall not let a project be completed while its plan
  is a draft, an NCR is open, or a clearance on the plan in force is still to sign.
  *(→ BR-015)*
  *Status:* Implemented.

## Workbook import
- **FR-MIG-001** The system shall keep each item's workbook codes, each
  spelling of a place and the one location it means, and an item's pack size
  and name, from the workbook import. *(→ BR-016)*
  *Status:* Implemented (ADR-048).
- **FR-MIG-002** The system shall keep each default the import applied that
  someone must check (the kinds ADR-048 keeps: negative stock, stock that
  doesn't add up, missing and conflicting prices, a name in two categories, a
  tool uncounted or checked out, a merged repeat, "To be placed", a mapping
  row changed for the reviewer, an SKU joining different names, a rack with no
  room, a name not on the lists) as an open data exception; list them for the
  store controller with what to do and, where the workbook gives one, the
  sheet and row; and let each be confirmed or marked fixed once, keeping who
  and when. Required Stock left blank (imported as 0, shown as Not set on
  Stock status) and notes that change nothing are not kept. *(→ BR-016)*
  *Status:* Implemented: Data to check (ADR-048). A name in two categories
  has no single sheet and row, and no link to a screen that fixes it.

## Job tracking
- **FR-OPS-001** The system shall keep each project's schedules of steps with
  planned and actual dates, the person assigned and progress, and show every
  open job on one board. *(→ BR-017)*
  *Status:* Implemented (ADR-032).

## Project control
- **FR-PC-001** The system shall take a project's budget from the approved
  Sales RFQ the client ordered: its cost by kind (excl. VAT and markup) and
  the hours each trade is allowed, frozen, with the client's order number;
  one current budget per project, replaced only with a reason. *(→ BR-018)*
  *Status:* Implemented (ADR-060, `ProjectBudgetService`).
- **FR-PC-002** The system shall keep each schedule step's crew (workers and
  contractors with a trade) and their planned hours, and let the project's
  manager mark a schedule at risk with a reason. *(→ BR-018)*
  *Status:* Implemented (ADR-060).
- **FR-PC-003** The system shall record each person's working day (clock-in,
  clock-out and stretches on steps or workshop activities), have it submitted
  and approved or sent back by someone who neither recorded, changed nor
  submitted it, and keep every step of it. It is approved only once HR's clock
  times are in and its hours fit them, and keeps those times. *(→ BR-018)*
  *Status:* Implemented (ADR-060, ADR-074, `TimesheetService`).
- **FR-PC-004** The system shall split each minute of an approved day into
  ordinary time and overtime by the rules in Settings → Projects, price it at
  the trade's rate and multiplier, and flag days over the daily or weekly
  overtime limits or past midnight. *(→ BR-018)*
  *Status:* Implemented (ADR-060, `time-rules.ts`).
- **FR-PC-005** The system shall show each job's hours against its allowance
  and, to those who may see money, its money against its budget: spend and
  forecast cost on the project page (once it has a schedule) and in the
  project report (on screen, Excel and PDF), with what the figures can't
  show; forecast cost against budget on the board and the Project control
  overview.
  *(→ BR-018)*
  *Status:* Implemented (ADR-060, `control.service.ts`).
- **FR-PC-006** The system shall show each person's and each trade's load in
  a month against their capacity, and whether a quotation not yet won fits.
  *(→ BR-018)*
  *Status:* Implemented (ADR-060, `CapacityService`).
- **FR-PC-007** The system shall not let a project be completed or cancelled
  while a day with time on it is not approved, nor a step with time on it be
  removed. *(→ BR-018)*
  *Status:* Implemented.

## Job cards
- **FR-JC-001** The system shall let a step have a phase, the steps that must
  finish first and an order it waits for, work its dates out from them, and
  refuse a circle. *(→ BR-019)*
  *Status:* Implemented (ADR-073, `schedule-plan.service.ts`).
- **FR-JC-002** From the start day set, the system shall give every active
  worker and contractor with a trade a card when an ordinary working day starts,
  with their planned work and hours, unless they are marked away; and make good
  up to seven days missed while it was off. *(→ BR-019)*
  *Status:* Implemented (ADR-073, `job-card.job.ts`).
- **FR-JC-003** The system shall let only its own person fill in, send and take
  back a card: hours, and whether each job is finished. They can't add work to
  it, take any off or start a card. To send it, they give a reason for each job
  that took longer than planned, and one for a day that ran past midnight or the
  overtime window when HR's clock times are in; sent before that, the approver is
  told if it is missing. *(→ BR-019)*
  *Status:* Implemented (ADR-073, ADR-074, `JobCardService`).
- **FR-JC-004** The system shall have the Workshop Manager or the Director, never
  the card's own person or anyone who filled it in, approve, send back or reopen
  a card; approval posts the working day and moves the plan. *(→ BR-019)*
  *Status:* Implemented (ADR-073).
- **FR-JC-005** The system shall close at zero a card not sent by the time set in
  Settings → Projects on the next working day: midnight at its end to begin with.
  *(→ BR-019)*
  *Status:* Implemented (ADR-073, ADR-074, `cutOff`).
- **FR-JC-006** The system shall take clock times from HR, from the clocking
  system's file or typed (0700, 700, 7:00 or 07:00, each kept as 07:00), and leave, sickness and absence; ask
  about a time out before the time in, and save it only as a night shift HR says
  it is; and send back a sent timesheet that books more than the clock times hold
  less lunch. *(→ BR-019)*
  *Status:* Implemented (ADR-073, ADR-074).
- **FR-JC-007** The system shall work out each person's hours for pay from the
  clock times, less lunch, split by the overtime rules, with lunch and overtime
  times set in Settings → Projects and kept with each approved day. *(→ BR-019)*
  *Status:* Implemented (ADR-073, `paidSplit`, `keptRules`).
- **FR-JC-008** The system shall list every timesheet of a period by where it
  stands, on screen and in Excel, and show who is busy and their unallocated
  time, marked provisional until it is settled. *(→ BR-019)*
  *Status:* Implemented (ADR-073, ADR-074, `cardTotals`).
- **FR-JC-009** The system shall let only the project's manager or Admin give out
  a step's work for a weekend or other closed day, to people on its crew, until
  that day's cut-off; each gets a card that day with it. *(→ BR-019)*
  *Status:* Implemented (ADR-074, `ProjectScheduleService.setDayOffWork`).
- **FR-JC-010** The system shall show who is busy to those who see everyone's work
  and to whoever manages an open project, and to anyone else only their own days;
  and give the names and hours on a crew only to them, whoever plans the project and
  the person themselves. *(→ BR-019)*
  *Status:* Implemented (ADR-074, `workloadScope`, `crewScope`).
- **FR-JC-011** The system shall show, for up to 184 days to come, the hours the plan
  gives each person a day, marked provisional, to whoever may see that person's days
  (FR-JC-010), and open Job cards for the Director on the week ahead. *(→ BR-019)*
  *Status:* Implemented (ADR-074, `planAhead`).
- **FR-JC-012** The system shall show Everyone, Who is busy and Timesheets for a day,
  a week, a month or chosen dates (at most 184 days, both ends counted), with each person's totals, and
  open a person's week from their name and a day's card from there, each for those who
  may see it. *(→ BR-019)*
  *Status:* Implemented (ADR-074, `RangePicker`, `PersonWeek`).

## Identity & Access
- **FR-SEC-001** The system shall require authentication for any operation
  that creates or modifies inventory data. *(→ BR-011, BR-012)*
  *Status:* Implemented: every business endpoint requires a token.
- **FR-SEC-002** The system shall enforce role-based permissions for issue,
  receive, adjust, and PO-approval actions. *(→ BR-011)*
  *Status:* Implemented.
- **FR-SEC-003** The system shall record actor, timestamp, and action for
  every create/update/delete operation. *(→ BR-012)*
  *Status:* Partly implemented: the ledger records actor and time for every stock change; the audit log misses issues, transfers, adjustments, PO creation and goods receipts (TD-008).

## Evidence
Code and test links per requirement: `requirements-traceability-matrix.md`
and `11-testing/test-traceability.md`.
