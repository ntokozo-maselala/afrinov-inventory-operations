<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-002</b></td>
<td align="center"><b><i>Business Process Model (Overview)</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-002 updated=2026-12-11 by="Ntokozo Maselala" body=4da0d390c7ab -->

# Business Process Model (Overview)

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; process list against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

Detailed versions of each process live in `04-processes/`. This is the map.

```
SUPPLIER                 STORES                    PROJECT / WORKSHOP
   |                        |                              |
   |--- delivers goods ---->|                              |
   |                        |--- Goods Receipt ----------->|
   |                        |    (stock increases)         |
   |                        |                              |
   |                        |<--- material/tool request ---|
   |                        |--- Stock Issue ------------->|
   |                        |    (stock decreases)         |
   |                        |                              |
   |                        |<== Stock Transfer (rack A -> rack B) ==>|
   |                        |                              |
   |                        |--- Stock Adjustment ---------|
   |                        |    (count correction, damage, scrap)   |
```

## Processes in scope
1. Procure-to-Stock (`04-processes/procure-to-stock.md`)
2. Goods Receiving (`04-processes/goods-receiving.md`)
3. Stock Issuing (`04-processes/stock-issuing.md`)
4. Stock Transfer (`04-processes/stock-transfer.md`)
5. Stock Adjustment (`04-processes/stock-adjustment.md`)
6. Tool Check-Out/Check-In (`04-processes/tool-loans.md`; a distinct state
   machine, see `03-domain/state-machines.md`) — implemented
7. Supplier Management (`04-processes/supplier-management.md`)
8. Purchase Order Lifecycle (`04-processes/purchase-order-lifecycle.md`)
9. Reporting & Controls (`04-processes/reporting-and-controls.md`)
10. Quality Control of a project (`04-processes/quality-control.md`): the
    plan, its records and the data pack; moves no stock (ADR-049 to ADR-059 and ADR-061 to ADR-072)
11. Project Control (`04-processes/project-control.md`): a job's budget from
    the quotation the client ordered, crews, working days recorded and
    approved, overtime, and hours and spend against the budget; and job
    cards, each worker's day from the plan with their own timesheet (ADR-073);
    moves no stock (ADR-060)

## Implemented sub-processes not in the original map
- Stock count by location, posting differences as adjustments
  (`04-processes/stock-adjustment.md`).
- Return of unused stock against an issue (`04-processes/stock-issuing.md`).
- Reversal of a mistaken movement (ADR-005; `04-processes/stock-adjustment.md`).
- Counter receipt without a purchase order (`04-processes/goods-receiving.md`).
- Month-end reporting, and closing a month (`04-processes/reporting-and-controls.md`, ADR-041).
- Write-offs over the limit approved by someone else, sent back and resubmitted (`04-processes/stock-adjustment.md`, ADR-028, ADR-044).
- Project material issued on the Workshop Manager's approval, and slips confirmed by the person collecting (`04-processes/stock-issuing.md`, ADR-034, ADR-043).
- Checking the defaults the workbook import took, on Data to check (`07-data/migration-strategy.md`, ADR-048).
- Job tracking: each project's schedules of steps (`13-project-management/roadmaps/project-tracking-roadmap.md`, ADR-032).

## Explicitly not modelled as a process (v1)
Scrap sale, office asset assignment — these are recorded in the workbook but
sit outside the inventory-to-stock loop (see `product-scope.md`).

## Evidence
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:83-170`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:60-76`
