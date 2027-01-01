<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-008</b></td>
<td align="center"><b><i>State Machines</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/01/2027</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-008 updated=2027-01-01 by="Sbonakaliso Ngcobo" body=2aff46aed8e7 -->

# State Machines

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Project, Rack and the quality and data exception machines against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; the working day and budget machines against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; sending a purchase order back (ADR-095, migration 127) against PR #281, 2026-12-31; signing an order someone changed (ADR-096, migration 128) against PR #282, 2026-12-31; editing an order's one delivery date (ADR-099) against `039171d6` (PR #290), 2027-01-01

## Purchase Order
Seven states (ADR-007; migration `20260101000004` mapped the old ones):
```
DRAFT -> PENDING_APPROVAL -> APPROVED -> PARTIALLY_RECEIVED -> RECEIVED -> CLOSED
  \             \               \              \
   +-------------+---------------+--> CANCELLED  (only before anything is received)
                                   PARTIALLY_RECEIVED -> CLOSED (closing short, reason required)
DRAFT -> APPROVED  (submit, when the approval setting is off)
PENDING_APPROVAL -> DRAFT  (whoever it is waiting on sends it back, reason required;
                            while a price or exchange rate is missing, anyone who signs its kind)
APPROVED -> PENDING_APPROVAL  (an edit changes what was signed for: see Edit)
```
Rules, as enforced:
- **Submit** (`DRAFT` only, at least one line) → `PENDING_APPROVAL`; or
  straight to `APPROVED` when `purchaseOrders.requireApprovalBeforeProcessing`
  is false.
- **Approve**: `PENDING_APPROVAL` → `APPROVED` on the last signature it needs,
  only when every line has a price and an order in another currency has an
  exchange rate: the Procurement Manager, then the Director on a project order
  from `purchaseOrders.directorApprovalFrom`, in rand excluding VAT (ADR-030,
  `04-processes/purchase-order-lifecycle.md`). Never whoever raised it, or
  changed what it is signed for since it was last signed for and approved, in a
  draft too (ADR-096).
- **Send back**: `PENDING_APPROVAL` → `DRAFT`, by whoever could sign it next,
  with a reason, never whoever raised it. While it can't be signed at all (a
  missing price or exchange rate), by anyone who signs its kind. Signatures and the locked exchange rate are cleared (ADR-095).
- **Receive**: goods receipts may be posted only against `APPROVED` or
  `PARTIALLY_RECEIVED` orders. Posting sets `RECEIVED` when every line's
  received quantity reaches its ordered quantity, otherwise
  `PARTIALLY_RECEIVED`. A line can never be received above its ordered
  quantity, beyond an over-delivery allowance (ADR-040). "Receive everything
  outstanding" (`POST /purchase-orders/:id/receive`) is retired (ADR-039):
  every delivery is booked on Receive stock.
- **Close**: `PARTIALLY_RECEIVED` or `RECEIVED` → `CLOSED`; a reason is
  required when any line is short.
- **Cancel**: `DRAFT`, `PENDING_APPROVAL` or `APPROVED` → `CANCELLED`, with
  a reason. While `purchaseOrders.allowCancellation` is off, only a `DRAFT`
  never approved before (revision 0) can be; one sent back after an approval
  can't (ADR-095).
- **Edit**: prices, VAT, order details, notes and the order's one
  delivery date (ADR-099), in `DRAFT` or `PENDING_APPROVAL`, and also
  `APPROVED` when `purchaseOrders.allowEditAfterApproval` is on. Materials
  and quantities are never editable. Changing an `APPROVED` order raises its
  revision; it goes back to `PENDING_APPROVAL` if its value rises, its VAT rate or
  signed terms change, a line loses its price, or it now needs a signature it
  lacks.
- Every transition is guarded by `WHERE status = <expected>`; a concurrent
  change returns 409 CONFLICT.
- There is no reject transition: a signer sends an order back (ADR-095), and
  whoever raises its kind cancels it.

## Goods Receipt
```
(created) SUBMITTED -> POSTED          procurement receipts
(created) POSTED                       counter receipts (POST /stock-receipts)
```
Rules: a receipt can be posted only once and only from `SUBMITTED`; the
`DRAFT` state exists in the enum but no code creates it. Once POSTED it is
never edited. A counter receipt (no PO) can be corrected by reversing its
transactions; a receipt against a purchase order cannot be reversed
(it also changed the order's received quantities).

## Tool
```
IN_STORE -> CHECKED_OUT (to a recipient, optional project) -> IN_STORE (good or damaged)
                |
                -> LOST (written off: no longer owned)
```
*Verified against code 2026-10-13.* There is no stored state: a tool's state is
read from the ledger. Check-out is a `LOAN` transaction (negative) that takes
the tool off its location to a recipient; tools lent together share a slip
(`issueId`). Check-in is a `LOAN_RETURN` (positive) against the loan
(`referenceType` `ToolLoan`), back to the same location, with `reasonCode`
`DAMAGE` when it came back damaged. A tool lost on loan is checked in on paper
(`LOAN_RETURN`, `reasonCode` `LOSS`) and written off at once (`ADJUSTMENT`,
`LOSS`). A loan is open while what was lent exceeds what came back. Stock on
hand is what is on the shelf; owned = on hand + out on loan, which is what
stock status counts against Required Stock. Each loan has a due date, agreed
at check-out (`dueOn` on the `LOAN` row) and moved, later or earlier, only by
a due date change (`tool_loan_extensions`); the most recent change wins. A loan open past it is in one more state, worked out
from the date and never stored: ON_LOAN, DUE_SOON (due tomorrow or today),
OVERDUE, then NEEDS_DECISION `inventory.toolEscalateDays` past due, until it
is checked in, given a new due date or written off (`04-processes/tool-loans.md`). A loan
from before due dates falls due `inventory.toolOverdueDays` (default 7) after
it went out. Loans are not reversed; they are put
right by checking the tool in or out again. Tools cannot be issued.
(`apps/backend/src/modules/inventory/tool-loan.service.ts`,
`apps/backend/src/modules/inventory/tool-loan-terms.ts`,
`apps/backend/src/shared/inventory/tool-loans.ts`)

## Inventory Transaction
```
(none) -> POSTED   (no further states)
```
Transactions are created once and never transition (ADR-002). A mistake
is corrected by a **reversal**: a new row of the same type with the
opposite sign whose `reversesId` points at the original (ADR-005). A row
can be reversed at most once (unique `reversesId`); a reversal cannot itself
be reversed; both legs of a transfer are reversed together; an issue that
has had stock returned against it cannot be reversed until the returns are
reversed, nor one marked used up or broken until those outcomes are
withdrawn (ADR-026); no reversal may take a balance below zero.

A consumable outcome (`consumable_outcomes`) has no states either: it is
added once and withdrawn, at most once, by a second row naming it.

## Project
`status` is one of PLANNING, ACTIVE, ON_HOLD, COMPLETED, CANCELLED, set by
`PATCH /projects/:projectNumber`; archiving sets CANCELLED. The status
decides `active` (Completed and Cancelled are inactive), held by a database
check (ADR-038). A project is completed or cancelled only when clear of
what both outcomes share: no open order, open RFQ, tool on loan, write-off of
its stock waiting for approval, or issue of its material waiting for the
Workshop Manager (ADR-038, ADR-043). Completing it also needs every schedule
done or cancelled (ADR-032) and, for Quality, no plan still a draft, no NCR
open and every clearance on the plan in force signed (ADR-051, ADR-061);
cancelling doesn't. Both need every working day with time on the
project approved: a draft, submitted or sent-back day stops it until it is
approved or its time is moved off (ADR-060), and every job card with its work
on it approved or closed (ADR-073). Closing it needs close:project or being its
manager (ADR-039), and so does reopening a completed or cancelled one, which
also needs a reason, kept as a REOPEN entry in its history. A completed project
isn't archived, as archiving would record it as cancelled (Feature 23). `GET /projects/:projectNumber/closing-check` lists what stands in the way
(`closingBlockers` in `project.service.ts`).

## Rack
Retired: a rack is a Location of type Rack and follows the location's
active/inactive status.

## Quality Control Plan (ADR-049, ADR-055, ADR-061)
```
(drafted) DRAFT -> APPROVED -> SUPERSEDED   (when a revision is approved)
          DRAFT -> (discarded)
          DRAFT -> DRAFT   (sent back with a note, cleared by the next change)
```
Drafted from the template by the Quality Engineer or the Workshop Manager;
approved or sent back only by the `WORKSHOP_MANAGER` or `DIRECTOR` role, and
not while a step says nothing about how Workshop or Quality takes part. An
APPROVED plan is never edited: a revision, with a reason, is a new DRAFT
beside it, and approving it supersedes the plan in force. One DRAFT and one
APPROVED plan per project (partial unique indexes). Each step of the plan in
force is signed in the system column by column (A, B, C); that is not a
state, but a project can't be completed until every clearance is given, and
a step's B and C wait while a request for inspection of it is open.

## Quality record (ADR-051, ADR-054, ADR-059, ADR-062 to ADR-065)
```
NCR               OPEN -> CORRECTED -> CLOSED      (CLOSE with "not effective" or "not satisfied" goes back to OPEN)
Concession        PENDING -> APPROVED | REJECTED   (approved row by row on screen, released by the Workshop Manager)
Technical query   OPEN -> ANSWERED -> CLOSED
COC               ISSUED
Document          FILED
Request           OPEN -> CLOSED                   (once every report it asks for is closed)
Inspection report, internal  OPEN -> PENDING -> CLOSED   (readings submitted; reviewed and approved; PENDING -> OPEN when sent back)
Inspection report, external  OPEN -> CLOSED              (closed when its readings are submitted)
Inspection report, on paper  OPEN -> CLOSED              (one signed on paper before ADR-064: closed with each part's disposition from its scan, ADR-054, ADR-059)
Cylinder test     OPEN -> PENDING -> CLOSED        (every item passed; closed by its signed release; a failed item keeps it OPEN for a retest, ADR-072)
any               -> WITHDRAWN                     (with a reason: by whoever raised it while open, by the Quality Engineer at any time)
```
Each kind's statuses are held by a CHECK. Every step is a row of
`quality_record_events`, only added. A concession isn't edited once anyone
approves it; a submitted report or test only once sent back.

## Data pack index (ADR-053) and data pack (ADR-052)
```
Index   DRAFT -> SIGNED (by uploading its stamped scan) -> SUPERSEDED (when a revision is signed)
Pack    DRAFT (each version generated) -> APPROVED -> SUPERSEDED (by a later approved version)
```
Only a draft index prints for signing; a signed index changes only by a
revision. A pack is approved only if it is the latest version, has no gaps,
was built from the signed index and nothing has changed since.

## Working day (timesheet, ADR-060)
```
(recorded) DRAFT -> SUBMITTED -> APPROVED
                    SUBMITTED -> RETURNED   (sent back, with a reason)
                    RETURNED  -> SUBMITTED  (amended and sent again)
                    APPROVED  -> RETURNED   (reopened for correction, with a reason)
DRAFT never submitted -> (discarded; its last state kept in the audit log)
```
Recorded and changed (as DRAFT or RETURNED) and submitted by `record:time`;
approved, sent back or reopened only by the Workshop Manager or the Director,
never by whoever recorded, changed or submitted it, nor the person whose day
it is (`checkDecider`). A day with a stretch past midnight or after the
overtime window needs a note to be submitted. Approval fixes the split, the
rate and the rules used. A closed project's approved time isn't reopened.
Every step is a row of `timesheet_events`, except a discard: it deletes the
draft and its events, and writes TIMESHEET_DISCARD to the audit log.

## Job card (ADR-073)
```
(issued from the plan, or from the work given out for a day off) OPEN
OPEN, RETURNED -> SUBMITTED   (sent by its own person)
SUBMITTED -> OPEN             (taken back by its person, until decided)
SUBMITTED -> APPROVED         (posts the working day and moves the plan)
SUBMITTED -> RETURNED         (sent back with a reason, or by HR's clock times holding fewer hours than it books)
OPEN, RETURNED -> CLOSED      (at its cut-off, at zero)
APPROVED, CLOSED -> RETURNED  (reopened with a reason)
```
Approved, sent back by hand and reopened only by the Workshop Manager or the
Director, never by its own person or anyone who filled it in or sent it; the
system itself sends one back when HR loads clock times holding fewer hours than
it books. Sending back or reopening counts the cut-off again from that day; reopening an approved card
reopens the working day it posted, and only while its schedules are active. It
can't be approved without a clock-out. What people do on one is on the audit
log; closing at the cut-off isn't.

## Project budget (ADR-060)
```
(accepted from an approved Sales RFQ) CURRENT -> SUPERSEDED   (when a revised quotation is accepted, with a reason)
```
One current per project (partial unique index); a current budget's Sales RFQ
can't be cancelled.

## Data exception (ADR-048)
```
(added by the import) OPEN -> CONFIRMED | FIXED   (once; a second close is 409)
```
Never deleted; who closed it, when and the note are kept.

## Evidence
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:1-17,170-447`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:180-287` — reversal rules
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:542-624` — goods receipt posting and PO status
- `afrinov-platform/apps/backend/src/modules/procurement/goods-receipt.service.ts` — receipts created SUBMITTED
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:72-82` — counter receipts created POSTED
- `afrinov-platform/apps/backend/prisma/schema.prisma:278-286,350-354`
- `afrinov-platform/apps/backend/prisma/migrations/20260101000004_simplify_purchase_order_statuses/migration.sql`
- `afrinov-platform/apps/backend/src/modules/operations/project.service.ts:14-20,190-198`
- `afrinov-platform/apps/backend/src/modules/quality/quality-plan.service.ts`, `quality-record.service.ts`, `data-pack.service.ts`, `data-pack-index.service.ts`
- `afrinov-platform/apps/backend/src/modules/data-exceptions/data-exception.service.ts`
- `afrinov-platform/apps/backend/src/modules/project-control/timesheet.service.ts`, `budget.service.ts`, `job-card.service.ts`, `job-card.job.ts`
