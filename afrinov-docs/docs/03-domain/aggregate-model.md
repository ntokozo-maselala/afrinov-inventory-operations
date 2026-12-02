<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-001</b></td>
<td align="center"><b><i>Aggregate Model</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>02/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-001 updated=2026-12-02 by="Ntokozo Maselala" body=eb4b4c0668e8 -->

# Aggregate Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; aggregates added on 2026-12-02 against 6bcf296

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
   |-- signed copy
QualityRecord (aggregate root)
   |-- QualityRecordEvent[]        (added to only)
   |-- QualityFile[]
   (QualityPlanStep referenced by id; held to the same project by a constraint trigger)
DataPackIndex (aggregate root)  DataPack (aggregate root; plan and index referenced by id)
DataException (single-entity aggregate; added by the import, closed once)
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
`GoodsReceived` is dispatched afterwards but has no handler (TD-007). The
"balance changes only via transactions" rule (ADR-002) does hold: every
balance write is a recompute from the ledger.

## Evidence
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:542-624` — goods receipt posting
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:289-356` — receive all outstanding
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:138-167` — lines created with the order; `update` changes only notes and expected date (:170-198)
- `afrinov-platform/apps/backend/prisma/schema.prisma:414-459` — transaction references, `pairedWithId`, `reversesId`
- `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-21`
