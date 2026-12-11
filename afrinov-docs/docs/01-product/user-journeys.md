<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-008</b></td>
<td align="center"><b><i>Key User Journeys</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-008 updated=2026-12-11 by="Ntokozo Maselala" body=19f71af7bab9 -->

# Key User Journeys

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; journeys 6 and 7 against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; journey 8 against 03de161, 2026-12-03, and its job cards against PR #239, 2026-12-08; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## 1. Technician draws material for a job
1. George needs 20x M16 bolts for project `AFRI-1325`.
2. Opens Issue screen, searches "M16", selects the fastener, location `D-1`
   defaults from where stock exists.
3. Enters quantity 20, selects project `AFRI-1325`, confirms.
4. System checks available balance ≥ 20, creates an `InventoryTransaction`
   (type: Issue), updates the derived balance, logs George as `Issued To`
   (or `Performed By`, if self-service) — mirrors today's `FS&I Issued`
   sheet, minus the risk of a bad manual edit.

*As implemented:* the storeman issues on the Issue stock page; George is
chosen from the Recipients list as "Issued To" (required), the signed-in
storeman is recorded as the actor; several items can go in one entry; the
location is picked by the user, not defaulted.

## 2. Stock arrives from a supplier
1. Delivery arrives from `Hydroscand` against invoice `E127076`.
2. Store controller opens Goods Receipt, optionally matches an open PO, or
   records ad hoc if no PO exists yet (today's reality — no PO sheet exists
   at all). *As implemented:* the Receive stock page records a counter
   receipt (supplier and invoice number required); PO matching needs
   procurement switched on.
3. Enters items and quantities from the delivery note; system creates
   Receipt transactions, updates balances, stores the invoice/delivery
   reference — same fields as today's `Delivery/Invoice No.` column, now
   structured.

## 3. Store controller notices low stock
1. Dashboard surfaces materials running short of `Required Stock` (on hand
   below 40% of it is Warning, below 20% Urgent; the bands are settings)
   (today: the store controller has to notice a rack looks empty).
2. Controller reviews, decides to order, creates a Purchase Order against a
   supplier from the Supplier Master.
3. PO tracked through to Received status until goods receipt closes it.
   *As implemented:* there is no "Sent" status — DRAFT → PENDING_APPROVAL →
   APPROVED → PARTIALLY_RECEIVED → RECEIVED → CLOSED (ADR-007), and only
   with procurement switched on. Today the controller downloads the re-order
   list from the Stock status page instead.

## 4. Technician checks out a tool
1. Vincent needs the Ryobi drill.
2. Opens Tools screen, checks it's currently "in stores", checks it out to
   himself, optionally against a project.
3. System records a Check-Out transaction; the tool shows as "with Vincent"
   until he checks it back in — replacing the `Check In/Out` column on
   `Tools Issued`, but now queryable ("what does Vincent currently have?").

*Implemented* on the Tools page (`/tools`): a check-out records a `LOAN`
movement to the recipient, and the check-in says whether the tool came
back in good order, damaged or lost (`04-processes/tool-loans.md`).

## 5. Manager reviews monthly position
1. Opens Reporting, filters by category and date range.
2. Sees stock value, movement summary, top/bottom stock quantities — the
   role today's Dashboard and `*Stock Summary` sheets play, but computed
   from the transaction ledger rather than maintained by hand.

*As implemented:* the Month-end report page (and Excel download) shows,
per category, stock on hand, value, status and stock used for a chosen
month; the Stock used page filters by date range, project and recipient.

## 6. Store controller checks what the import assumed
1. After the workbook import, the Dashboard's **Data to check** card shows
   how many defaults the import took.
2. Nomvula opens Data to check (Operations), grouped by kind: negative stock
   taken as 0, the price chosen when two conflict, items put in "To be placed", mapping
   rows changed for review. Each says what to do and, where the workbook gives
   one, the sheet and row it came from.
3. Where an exception names an item or place, a link opens the screen that
   puts it right (Count stock, the item, Locations); one with none, such as a
   name found in two categories, is put right by hand. Once done, it is marked **Fixed**, and one that was right is
   marked **Confirmed**, with a note. Who and when are kept (ADR-048).

## 7. Quality Engineer builds a job's data pack
1. A project starts: the Quality Engineer drafts its Quality Control Plan
   from the template; the Workshop Manager approves it (or sends it back with
   a note).
2. The plan in force is signed in the system, step by step and column by
   column, by the Workshop Manager, the Quality Engineer and the client's
   person as the work goes. Before an inspection, the Workshop Manager or a
   Quality Engineer requests it; the Quality Engineer enters the inspection
   report's readings (and a cylinder's hydraulic test, retested until it
   passes) on screen. The Workshop column may be cleared meanwhile; the
   step's Quality and client columns wait until those are closed. NCRs and concessions are raised against its steps; the COC
   is printed, signed and its scan uploaded.
3. The Data pack tab lists what is missing. The Quality Engineer may
   generate a version at any time, gaps and all, as a draft to check; once
   the index is signed, every clearance on the plan is given and nothing is missing, the
   latest version is approved, and the PDF goes to the client
   (`04-processes/quality-control.md`).

## 8. A job is measured against its quotation
1. The client orders: on Sales RFQs, Sales chooses **Client ordered: accept
   as budget** on the approved quotation and types the client's order
   number. The job's cost and each trade's hours freeze as its budget.
2. The project's manager opens each schedule step's **Crew**, chooses the
   workers and contractors (each with a trade, set on Recipients) and their
   planned hours.
3. Each worker sends their own job card. Until job cards start, the timekeeper opens **Job cards → Days without
   a card**: everyone with a trade and no card, and what the plan suggests for them. They record each
   person's clock-in, clock-out and what each stretch went on, and submit it.
4. The Workshop Manager approves the day on **Job cards → To approve**, or sends
   it back saying what to put right; the Workshop Manager's own day, or one they recorded,
   changed or sent, goes to the Director, or to another Workshop Manager where there is one. Overtime is split and priced as it is approved.
5. The manager, the Director and the CEO follow the job on its project page,
   the board and **Project control**: hours against the allowance, and for
   those who may see money, spend against the budget. The **Report**
   downloads as Excel or PDF. Before the next job is quoted, **Capacity**
   says whether the workshop has room for it
   (`04-processes/project-control.md`).

*Unverified:* the names (George, Vincent) and the example items come from
the July workbook and are illustrative.

## Evidence
- `afrinov-platform/apps/frontend/src/pages/IssueStock.tsx`, `afrinov-platform/apps/frontend/src/pages/ReceiveStock.tsx`, `afrinov-platform/apps/frontend/src/pages/MonthEnd.tsx`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:10-18,35-44`
- `afrinov-platform/apps/frontend/src/pages/DataToCheck.tsx`, `afrinov-platform/apps/frontend/src/pages/Quality.tsx`, `afrinov-platform/apps/frontend/src/pages/DataPack.tsx`
- `afrinov-platform/apps/frontend/src/pages/JobCards.tsx`, `afrinov-platform/apps/frontend/src/pages/Timesheets.tsx` (its tabs on Job cards), `afrinov-platform/apps/frontend/src/pages/ProjectControl.tsx`, `afrinov-platform/apps/frontend/src/pages/ProjectReport.tsx`, `afrinov-platform/apps/frontend/src/pages/Capacity.tsx`
