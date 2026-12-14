<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-001</b></td>
<td align="center"><b><i>Aggregate Model</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-001 updated=2026-12-14 by="Ntokozo Maselala" body=fb73a6a1892b -->

# Aggregate Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; aggregates added on 2026-12-02 against 6bcf296; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control's on 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; work joining today's job cards against PR #243, 2026-12-14; only a manager gives out work (ADR-074, migration 105) at step 1 of the job card changes, 2026-12-14

Aggregates define transactional consistency boundaries — what must be
saved together, atomically. In the code each boundary is one Prisma
`$transaction` inside a service method.

```
PurchaseOrder (aggregate root)
   |-- PurchaseOrderLine[]           (created with the order; never edited afterwards)
   (Supplier referenced by id, not owned)

GoodsReceipt (aggregate root)
   |-- GoodsReceiptLine[]
   (PurchaseOrder optional, referenced by id)

InventoryTransaction (aggregate root, single-entity aggregate)
   (Material, Location, User actor, Project, Recipient referenced by id;
    transfer legs paired through pairedWithId; a reversal points at the
    row it reverses through reversesId)
   -- creating one is the ONLY way InventoryBalance changes

InventoryBalance (not an aggregate — a read model, recomputed from the
   ledger sum for each affected material/location in the same database
   transaction as the movement)

Material (aggregate root)       Location (aggregate root)     Supplier (aggregate root)
   |-- MaterialCode[]              |-- LocationAlias[]
Project (aggregate root)        Recipient (aggregate root)
   |-- ProjectSchedule[] -- ProjectStep[]

QualityPlan (aggregate root)    -- every change takes the project's row FOR UPDATE first
   |-- QualityPlanStep[]           (replaced together when a draft is saved; records keep their step)
   |     |-- QualityPlanSignOff[]  (one per column A, B, C; ADR-061)
QualityRecord (aggregate root)
   |-- QualityRecordEvent[]        (added to only)
   |-- QualityFile[]
   (QualityPlanStep referenced by id; held to the same project by a constraint trigger;
    a report's request for inspection likewise, ADR-063)
DataPackIndex (aggregate root)  DataPack (aggregate root; plan and index referenced by id)
DataException (single-entity aggregate; added by the import, closed once)
ProjectBudget (aggregate root)  -- one current per project (partial unique index); its figures never edited,
                                   superseded instead; only the client's order number is corrected in place
   |-- ProjectBudgetLabour[]       (hours and cost per trade, frozen with it)
   (ProjectStep.crew: ProjectStepCrew[] belongs to the Project aggregate, set whole by setCrew)
Timesheet (aggregate root)      -- one per person per day; changed only as DRAFT or RETURNED,
                                   or written APPROVED by a job card's approval (below)
   |-- TimeEntry[]                 (replaced together on save; each priced and split by minute)
   |-- TimesheetEvent[]            (added to only; a snapshot per step)
WorkActivity (single-entity aggregate; made inactive, never deleted)
JobCard (aggregate root)        -- one per person per day; its planned lines fixed once on it, work planned that day added until it is sent or closed at the cut-off, to a day-off card only what is given out for that day (ADR-074); approving it writes its Timesheet
   |-- JobCardLine[]               (a step or an activity; `added` is true on those its person added, before ADR-074)
ClockTime, Absence              -- one per person per day each, from HR
ClockingPerson                  -- who a name and number in the clocking file is
   (ProjectStep.after: ProjectStepLink[] belongs to the Project aggregate)
```

Racks were folded into Location (a Location of type Rack) and are no longer an
aggregate of their own.

## Rule
*Intended:* no aggregate reaches across and mutates another aggregate's
internals directly; a Goods Receipt publishes `GoodsReceived` and
Procurement applies it to its own PO.

*As implemented:* posting a goods receipt updates the purchase order
directly, in the same database transaction:
`InventoryService.postGoodsReceipt` inserts the RECEIPT rows, increments
each `PurchaseOrderLine.receivedQty` (refusing to exceed the ordered
quantity), marks the receipt POSTED and sets the order to
PARTIALLY_RECEIVED or RECEIVED. (`PurchaseOrderService.receive`, receive
everything outstanding, which also wrote inventory rows directly, is retired
by ADR-039.)
`GoodsReceived` is dispatched afterwards but has no handler (TD-007).
Approving a job card likewise writes its Timesheet, and its steps' progress,
in the same transaction (`postJobCardDay`, `settleProgress`, ADR-073). The
"balance changes only via transactions" rule (ADR-002) does hold: every
balance write is a recompute from the ledger.

## Evidence
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:1677` — goods receipt posting (`postGoodsReceipt`)
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:936` — `receive`, retired: it refuses (ADR-039)
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:497` (`create`, lines created with the order), `:626` (`update`)
- `afrinov-platform/apps/backend/prisma/schema.prisma:414-459` — transaction references, `pairedWithId`, `reversesId`
- `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-21`
