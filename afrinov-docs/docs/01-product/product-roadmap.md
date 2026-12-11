<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-004</b></td>
<td align="center"><b><i>Product Roadmap</i></b><br><i>Roadmap</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-004 updated=2026-12-11 by="Sbonakaliso Ngcobo" body=6df31e2134dc -->

# Product Roadmap

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; milestones 4 and 7, Job tracking, Quality control and Sales against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-074 to ADR-076 (migrations 105 to 109) against PR #237, 2026-12-09; Project control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

This sequencing follows the document dependency chain in
`13-project-management/development-workflow.md`: understand the business
before designing the domain, design the domain before the architecture,
architecture before data/API/UI.

Delivery is now planned and tracked in `workbook-replacement-roadmap.md`
at the repository root (Phases 0–6). The milestones below are the original
sequence; each carries its implementation status at commit 4e6d76f.

## Milestone 0 — Business & System Understanding (this documentation set)
Business context, AS-IS/TO-BE, capability map, domain model, SAP study,
gap analysis, target system context. **Gate: review with business owner.**
*Status:* documentation exists; the business-owner review gate is *Unverified* (`14-validation/stakeholder-review.md`).

## Milestone 1 — Domain & Data Foundation
Finalise domain model, entity catalog, data model, migration strategy from
the existing `.xlsm` files. No UI yet.
*Status:* done — Prisma schema, migrations, workbook import tooling (`07-data/`).

## Milestone 2 — Inventory Core
Material master, Location master, InventoryTransaction ledger,
InventoryBalance views, basic issue/receipt/transfer/adjustment, category
reporting. This alone replaces the `*Main`/`*Issued`/`*Stock Report` sheets
for all five categories.
*Status:* done — plus stock counts, returns, reversals and recipients.

## Milestone 3 — Procurement
Supplier master, Purchase Orders, Goods Receipt matched to POs, reorder
alerting against `Required Stock`.
*Status:* built and on by default (ADR-019): supplier master aligned to the purchase order template's vendor list, with edit; POs with prices, VAT, approval by order value, template-style numbers and revisions, the order document; receiving against an order from its page; in-product re-order list. See the [Procurement Alignment Roadmap](../13-project-management/roadmaps/procurement-alignment-roadmap.md) and [Procurement Workflow Roadmap](../13-project-management/roadmaps/procurement-workflow-roadmap.md). Requests for quotation, aligned with the RFQ sheet of the Manhours and Material workbook, are built: raised and sent to suppliers as PDFs, their quotes recorded with their own PDFs, compared side by side, and awarded as a draft purchase order. See the [RFQ Roadmap](../13-project-management/roadmaps/rfq-roadmap.md). Ordering is split as Afrinov works (ADR-020, ADR-021): Procurement buys project items for one project, and the storeman orders, approves and receives Stores stock in Store → Order stock. Project material comes through the store too (ADR-027): the storeman receives a project order into stock held for its project and issues it to that project straight away; see the [Project Material Through the Store Roadmap](../13-project-management/roadmaps/project-material-through-the-store-roadmap.md). See the [Stores Ordering Roadmap](../13-project-management/roadmaps/stores-ordering-roadmap.md) and the [Stores and Procurement Separation Roadmap](../13-project-management/roadmaps/stores-procurement-separation-roadmap.md).

## Milestone 4 — Tools & Category-Specific Behaviour
Tool check-out/check-in state tracking, PPE/consumable distinctions if
required (pending A-06 in the assumptions register; A-05 is corrected).
*Status:* tool loans built (`04-processes/tool-loans.md`): check-out with a
due date, check-in, due date changes, tools held for repair, lost tools
written off (ADR-024, ADR-025, ADR-040, ADR-045); consumables that track use
(ADR-026). PPE distinctions not built.

## Milestone 5 — Reporting & Dashboard
Stock value, movement history, low-stock alerts, project-filtered
consumption — replacing the Dashboard and `*Stock Summary` sheets.
*Status:* done — stock value, stock status, stock used by project/recipient, month-end report, Excel/PDF exports.

## Milestone 6 — Identity, Access & Audit
Users, roles, permissions, audit trail — capability that doesn't exist at
all in the current spreadsheet system.
*Status:* done with gaps — users, fixed roles, permissions, audit log, idle sign-out (TD-006, TD-008; TD-010 resolved by ADR-035).

## Milestone 7 — Migration & Cutover
Import and reconcile historical data from `07__July_2026_Report.xlsm` and
prior monthly workbooks; parallel-run period; sign-off; retire the
spreadsheets.
*Status:* import, dry run and reconciliation tooling built; cutover not evidenced in the repository (Phase 4 in the root roadmap). The importer reads `AFRI-03A-08-IAM-02 - Stock Inventory1.xlsm`, not `07__July_2026_Report.xlsm`. It settles the workbook's usual edge cases itself (the mapping refresh), keeps item codes, place spellings and packs, and lists every default it took on **Data to check** (ADR-040, ADR-048).

## Job tracking
Each project's schedules of steps, with baseline, forecast and actual dates,
the user assigned, progress, a chart and a board of open jobs, replacing
ClickUp and the retired *03 Projects Tracking Schedule* workbook.
*Status:* phases 0 to 4 built (ADR-032): schedules and steps, the project
page, the chart and the board of open jobs, and the Procurement step reading
the orders. Phase 5, moving off ClickUp, not started. See
`13-project-management/roadmaps/project-tracking-roadmap.md`.

## Quality control
Each project's quality file in the platform: the Quality Control Plan, its
records and the data pack the client receives (ADR-049 to ADR-059 and ADR-061 to ADR-076).
*Status:* phases 1 to 5 built and merged; the plan is signed in the system
column by column (ADR-061), concessions are approved on screen (ADR-062), and
inspections are requested and their reports and hydraulic cylinder tests
entered on screen (ADR-063 to ADR-065), and the data pack index is signed off
in the system, by the Quality Engineer alone (ADR-071, ADR-076); the COC and a cylinder test's release are still signed
on paper. Phase 0's open questions and the phase 6 pilot are with the
business; go-live proposed for 10 May 2027. See
`13-project-management/roadmaps/quality-control-roadmap.md` and
`04-processes/quality-control.md`.

## Project control
Each job measured against what Sales sold it for: its budget from the
quotation the client ordered, crews and planned hours on its steps, working
days recorded by the timekeeper and approved by the Workshop Manager,
overtime by the owner's rules, hours and spend against the budget, the
Project control overview, the project report and Capacity (ADR-060).
*Status:* phases 1 to 5 built (PR #234). Phase 6, the ClickUp import, waits
for a token or an export. See
`13-project-management/roadmaps/project-control-roadmap.md` and
`04-processes/project-control.md`.

## Job cards
Each worker's day taken from the plan, with their own timesheet beside it:
linked steps, a card each working morning, clock times from HR, approval that
posts the day and moves the plan, and hours for pay (ADR-073).
*Status:* built and merged (PR #239), off until the start day is set in
Settings → Projects; the aim is January 2027, with the workshop. Who approves
office staff and managers is not decided.

## Sales
Sales RFQs that price a job for a client, from Procurement's quotes and the
labour rates, with the quotation PDF.
*Status:* built, with procurement on.

## Future / candidate modules (not scheduled)
Document management, fixed-asset register (Office Device List), scrap
tracking, finance/GL integration, payroll, the rest of full project
management (milestones, resource levelling; budgets came with Project Control
and step dependencies with job cards), CRM. For Quality: an incoming check at Receive stock with material
certificates (5e), and instrument IDs linked to Tools for calibration.
