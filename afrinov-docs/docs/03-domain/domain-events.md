<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-004</b></td>
<td align="center"><b><i>Domain Events</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-004 updated=2026-12-11 by="Ntokozo Maselala" body=1845d2107116 -->

# Domain Events

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

Business-meaningful things that happened — the vocabulary the system should
think and log in, independent of any particular messaging technology.

The code has an in-process dispatcher (`shared/events.ts`) and dispatches
some of these events, but **no handler is registered anywhere**, so
dispatching has no effect today and the "Consumed by" column is intent, not
behaviour (TD-007).

| Event | Raised by (in code) | Intended consumer | Status |
|---|---|---|---|
| `SupplierCreated` | — | Reporting | Declared in `DomainEvent`, never dispatched |
| `PurchaseOrderCreated` | — | Reporting | Declared, never dispatched |
| `PurchaseOrderApproved` | — | Reporting | Declared, never dispatched |
| `PurchaseOrderCancelled` | — | Reporting | Declared, never dispatched |
| `GoodsReceived` | goods-receipt posting; counter receipt | Procurement, Reporting | Dispatched, no handler (the PO is updated directly instead) |
| `InventoryIncreased` | counter receipt; return; stock item with opening quantity | Reporting | Dispatched, no handler |
| `InventoryIssued` | issue | Reporting, Operations | Dispatched, no handler |
| `InventoryTransferred` | transfer | Reporting | Dispatched, no handler |
| `InventoryAdjusted` | adjustment; stock count | Reporting | Dispatched, no handler |
| `StockThresholdReached` | issue, when `inventory.enableStockAlerts` is on and the item is URGENT or WARNING | Reporting/Procurement | Dispatched, no handler |
| `MaterialCreated` / `MaterialDeactivated` | — | Reporting | **Planned** (not in the `DomainEvent` type) |
| `LocationCreated` / `LocationMerged` | — | Reporting | **Planned** |
| `ToolCheckedOut` / `ToolCheckedIn` | — | Reporting | **Planned** |
| `UserCreated` / `RoleAssigned` | — | Audit log | **Planned** (user changes are written to the audit log directly) |

Reversals and the opening-balance import raise no events. A write-off
waiting for approval raises none until it is approved: approving it posts
through `InventoryService.adjust`, which dispatches `InventoryAdjusted` as any
adjustment does. Job tracking, Sales RFQs, Quality Control, Data to check and
Project Control, added since this table was written, dispatch no events.
Quality records keep each step in `quality_record_events` and the audit log.
A working day keeps its steps in `timesheet_events` only; Project Control's
audit log entries are for budgets, crews, the at-risk flag, workshop
activities and a discarded draft (`07-data/audit-model.md`). Job cards (ADR-073)
dispatch none either; what people do on one, clock times and absences go on the
audit log.

## Note on implementation weight
At Afrinov's current scale, these events do not require a message broker.
The dispatcher runs handlers synchronously in the caller's request
(ADR-001). The value here is the **vocabulary**: naming what happened in
business terms.

## Evidence
- `afrinov-platform/apps/backend/src/shared/events.ts:6-38`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:343-361,425-427,483-491,530-532,620-622`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:115-119`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-count.service.ts:97,110`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-item.service.ts:136-145`
