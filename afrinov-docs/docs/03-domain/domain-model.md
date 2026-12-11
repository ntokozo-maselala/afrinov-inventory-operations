<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-005</b></td>
<td align="center"><b><i>Domain Model</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-005 updated=2026-12-11 by="Ntokozo Maselala" body=7365229569a6 -->

# Domain Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Material, Rack, PurchaseOrder and the quality and import concepts against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; the Project Control concepts against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Core concepts and relationships
```
Supplier 1----* PurchaseOrder 1----* PurchaseOrderLine *----1 Material
                     |
                     | (receipt, optional)
                     v
Supplier 1----* GoodsReceipt 1----* GoodsReceiptLine *----1 Material, *----1 Location
                     |
                     v
            InventoryTransaction *----1 Material
            InventoryTransaction *----1 Location
            InventoryTransaction *----0..1 Project
            InventoryTransaction *----0..1 Recipient   ("Issued To")
            InventoryTransaction *----1 User (actor)
            InventoryTransaction 0..1----0..1 InventoryTransaction (transfer pair; reversal)
                     |
                     v
            InventoryBalance (derived: Material x Location -> quantity)

Material: category is an enum attribute (5 values)
Material *----1 UnitOfMeasure; Material 1----* MaterialCode (earlier codes)
Location 1----* LocationAlias (workbook spellings); a rack is a Location
DataException *----0..1 Material, *----0..1 Location
Project *----0..1 User (manager)
Project 1----* ProjectSchedule 1----* ProjectStep

Project 1----* QualityPlan 1----* QualityPlanStep
Project 1----* QualityRecord *----0..1 QualityPlanStep; QualityRecord 1----* QualityFile
Project 1----* DataPackIndex; Project 1----* DataPack *----1 QualityPlan, *----0..1 DataPackIndex

Project 1----* ProjectBudget (one current) 0..1----1 SalesRfq (a quotation is at most one budget); ProjectBudget 1----* ProjectBudgetLabour *----1 LabourRate
ProjectStep 1----* ProjectStepCrew *----1 Recipient *----0..1 LabourRate (trade)
Recipient 1----* Timesheet (one per day) 1----* TimeEntry *----0..1 ProjectStep, *----0..1 WorkActivity
Timesheet 1----* TimesheetEvent
Recipient 1----* JobCard (one per day) 1----* JobCardLine *----0..1 ProjectStep, *----0..1 WorkActivity; JobCard 0..1----0..1 Timesheet
Recipient 1----* ClockTime (one per day); Recipient 1----* Absence (one per day)
ProjectStep *----* ProjectStep (ProjectStepLink: starts after)
```

## Key attributes
- **Material**: id, SKU, name, description, category, unit of measure,
  Required Stock, unit cost (optional; one price per item), active flag, and
  for an item counted in packs its pack size and label (ADR-048).
- **Location**: id, unique name, optional unique code, type (rack /
  storeroom / shop-floor area / container / off-site), active flag, address,
  description, contact fields, notes.
- **Rack**: retired as a record of its own; a rack is a Location of type
  Rack inside its room (`parentId`).
- **Supplier**: id, name (unique ignoring case), contact details, notes,
  active flag.
- **Project**: project number (primary key, e.g. `AFRI-1325`), name,
  optional code, status, manager, client, dates, notes, active flag.
- **Recipient**: id, name (unique ignoring case and surrounding spaces),
  type (worker / machine / site / contractor), notes, active flag.
- **PurchaseOrder**: id, number `AFRI-NNNN` for new orders (the template's
  numbering: one past the highest `AFRI-NNNN` issued, or `purchaseOrders.firstNumber` if that is higher; orders raised before the
  switch keep their `PO-YYYY-NNNN` numbers), supplier, status, project (none for a
  Stores order), lines (material, ordered and received quantity, unit price
  and discount), VAT, notes, expected delivery date, created-by, signatures
  and lifecycle timestamps/actors.
- **QualityPlan, QualityRecord, DataPackIndex, DataPack**: a project's quality
  file (ADR-049 to ADR-059 and ADR-061 to ADR-072); see `entity-catalog.md`.
- **ProjectBudget, ProjectStepCrew, Timesheet, TimeEntry, WorkActivity**: a
  job's budget, crews and working days (ADR-060); see `entity-catalog.md`.
  A recipient who is a worker or contractor may have a trade
  (`labour_rate_id`).
- **JobCard, JobCardLine**: a worker's day from the plan, and each piece of work
  on it (ADR-073). **ClockTime**: a person's clock-in and clock-out for a day.
  **Absence**: a day they are on leave, sick or absent. **ClockingPerson**: who
  someone in the clocking file is. **ProjectStepLink**: a step that starts after
  another finishes. See `entity-catalog.md`.
- **GoodsReceipt**: id, number `GR-YYYY-NNNN`, optional PO, supplier,
  delivery/invoice reference, status, lines (material, location, quantity,
  optional PO line), received-by, received-at.
- **InventoryTransaction**: id, material, location, type (RECEIPT, ISSUE,
  TRANSFER_OUT, TRANSFER_IN, ADJUSTMENT, RETURN), signed quantity, reference
  (type + id, polymorphic), recipient, adjustment reason code and note,
  project, actor, posted-at, paired transfer leg, reversed transaction.
  Never updated after posting, except that the two legs of a new transfer
  or transfer reversal are linked to each other when created (ADR-002,
  ADR-005).
- **InventoryBalance**: material, location, quantity — recomputed as
  `SUM(InventoryTransaction.quantity)` for that pair after every movement.

A Tool is a Material with category TOOLS, optionally with a serial number
when it is kept as one unit. It is lent, not issued: a check-out is a
`LOAN` movement to a recipient and a check-in a `LOAN_RETURN`, so what is
out and with whom is derived from the ledger (`04-processes/tool-loans.md`).

## Design note carried from the AS-IS analysis
The workbook's `Brought Forward` figure becomes the balance as of a point in
time, computable from the ledger. The month-end report does exactly this:
it rebuilds each item's stock at the end of a month from the ledger rows
posted before that date. At go-live the workbook's current stock enters as
one dated opening-balance RECEIPT per item and location
(`07-data/migration-strategy.md`).

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma:102-475`; Project Control's models from `model ProjectBudget` (line 473) to `model TimesheetEvent` (line 648) at 03de161, and job cards' from `model ProjectStepLink` to `model JobCardLine` at 03c6d0a
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:1095` — `generatePONumber`, `formatPONumber`
- `afrinov-platform/apps/backend/src/modules/quality/` — QualityPlan, QualityRecord, DataPackIndex, DataPack services
- `afrinov-platform/apps/backend/src/modules/project-control/` — budget, timesheet, work activity and control services
- `afrinov-platform/apps/backend/src/modules/procurement/goods-receipt.service.ts` — `generateGRNumber`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:256-261,475-478` — the only updates link the legs of a new pair
- `afrinov-platform/apps/backend/src/modules/reporting/month-end.service.ts:5-9,79`
