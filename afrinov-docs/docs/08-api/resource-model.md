<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-08-008</b></td>
<td align="center"><b><i>Resource Model</i></b><br><i>API Reference</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-08-008 updated=2026-12-01 by="Ntokozo Maselala" body=adafd12794c1 -->

# Resource Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; DataException against PR #230, 2026-12-01

Every route below is under `/api/v1` and requires a valid token unless
marked *public*. "auth" means any signed-in user; otherwise the named
permission is required (see `authorization.md`).

| Resource | Table(s) | Operations (method path — permission) |
|---|---|---|
| Auth | `users` | `POST /auth/login` — *public*; `GET /auth/me` — auth |
| User | `users`, `user_roles` | `GET /users`, `GET /users/:id`, `POST /users`, `PATCH /users/:id` (name, active, roles) — manage:users; `GET /users/lookup` — view:users |
| Material | `materials` | `GET /materials` (category, active, q), `GET /materials/:id` — auth; `POST /materials` — create:material; `PATCH /materials/:id` (incl. active) — edit:material |
| StockItem (action) | `materials` + `inventory_transactions` | `POST /stock-items` — retired (ADR-039): add the item, then receive it |
| Location | `locations` | `GET /locations` (q, type, active), `GET /locations/:id` — auth; `POST` — create:location; `PATCH /:id` — edit:location; `PATCH /:id/status` — manage:location_status; `DELETE /:id` (only when unused) — delete:location |
| Rack | — | Dropped in Phase 3.3 (migration `20260101000022_drop_racks`): a rack is a Location of type Rack, inside its room (`parentId`). Each rack's last record is in the audit log (`MOVE_TO_LOCATION` or `DISCARD`) |
| Supplier | `suppliers` | `GET /suppliers` (q) — auth; `POST /suppliers` — create:supplier. Update/deactivate **Planned** |
| PurchaseOrder | `purchase_orders` (+lines) | Unless `PROCUREMENT_ENABLED=false`. `GET /purchase-orders` (status, projectNumber, kind=stores\|projects, awaitingMyApproval), `GET /:id`, `GET /:id/history`, `GET /:id/approval` — view:purchase_order; `POST` and `PATCH /:id` — create:purchase_order; `POST /:id/submit` — submit:purchase_order; `/approve` — approve:purchase_order; `/receive` — receive:purchase_order; `/close` — close:purchase_order; `/cancel` — cancel:purchase_order. For an order without a project (a Stores order), viewing, create, edit, submit, approve, close, cancel and receive need order:stores_stock instead, and each side's orders are not found to the other (ADR-020, ADR-021). `GET /receivable` lists the APPROVED and PARTIALLY_RECEIVED orders the user receives, with no prices (receive:inventory); receiving a project order needs receive:purchase_order, and its stock is held for the project (ADR-027). `POST /:id/confirm-delivery` is retired: it refuses (400) and points to Receive stock |
| GoodsReceipt | `goods_receipts` (+lines) | Unless `PROCUREMENT_ENABLED=false`. `GET /goods-receipts`, `GET /:id` — view:goods_receipt; `POST /goods-receipts`, `POST /:id/post` — receive:inventory |
| StockReceipt (action) | `goods_receipts` (POSTED) + `inventory_transactions` | `POST /stock-receipts` (supplier, delivery/invoice number, date, 1–50 lines) — receive:inventory. Always available |
| InventoryTransaction | `inventory_transactions` | `GET /inventory-transactions` (materialId, type, from, to, projectNumber, limit) — auth. Read-only; no update or delete route |
| InventoryIssue (action) | inserts ISSUE rows | `POST /inventory-issues` (recipient, optional project, 1–50 lines) — issue:inventory |
| Return (action) | inserts a RETURN row | `POST /inventory-transactions/:id/returns` — issue:inventory |
| Counter return (action) | RETURN rows and `consumable_outcomes` rows, one transaction | `POST /inventory-returns` (1–100 lines; each `quantity`, `usedUp`, `broken`, at least one) — issue:inventory; `GET /inventory-returns/returnable` lists lines with `trackUse` |
| ConsumableOutcome (used up or broken) | `consumable_outcomes` (added to only) | `GET /inventory-transactions/:id/outcomes` — auth; `POST /inventory-transactions/:id/outcomes` — issue:inventory; `POST /consumable-outcomes/:id/withdrawal` (reason) — reverse:inventory_transaction. Issue rows in `GET /inventory-transactions` carry `trackUse`, `usedUpQuantity`, `brokenQuantity` |
| Reversal (action) | inserts opposite rows | `POST /inventory-transactions/:id/reversal` (reason) — reverse:inventory_transaction |
| InventoryTransfer (action) | inserts two linked rows | `POST /inventory-transfers` — transfer:inventory |
| InventoryAdjustment (action) | inserts an ADJUSTMENT row | `POST /inventory-adjustments` — adjust:inventory |
| StockCount (action) | inserts COUNT_VARIANCE adjustments | `POST /stock-counts` (location, 1–2000 lines) — adjust:inventory |
| DataException (Data to check, ADR-048) | `data_exceptions` (added by the workbook import; status changes, rows stay) | `GET /data-exceptions` (status OPEN, CONFIRMED or FIXED; kind; limit up to 1000), `GET /data-exceptions/summary`, `PATCH /data-exceptions/:id` (status CONFIRMED or FIXED, optional note; once: a closed one is 409 INVALID_STATE) — manage:data_exceptions |
| ToolCheckOut / ToolCheckIn (action) | `inventory_transactions` (`LOAN` with `due_on`, `LOAN_RETURN`) | `GET /tools` — signed in; `POST /tools/check-out` — checkout:tool; `POST /tools/check-in` — checkin:tool |
| ToolLoanExtension (a due date change) | `tool_loan_extensions` (added to only) | `POST /tools/loans/:id/due-date` — extend:tool_loan; listed on each loan in `GET /tools`, among the movements in `GET /inventory-transactions` (type `DUE_DATE_CHANGE`, no quantity) and in `GET /tools/loans/:id/history` |
| Project | `projects` | `GET /projects` (q, status, active), `GET /projects/:projectNumber` — auth; `POST`, `PATCH`, `DELETE` (archive) — manage:projects |
| Recipient | `recipients` | `GET /recipients` (q, type, active), `GET /recipients/:id` — auth; `POST`, `PATCH /:id` (incl. active) — manage:recipients |
| Report: CurrentStock | derived | `GET /reports/current-stock` (category, locationId, materialId) — view:reports |
| Report: MovementHistory | derived | `GET /reports/movement-history` (materialId, type, from, to, projectNumber, limit) — view:reports |
| Report: StockStatus | derived | `GET /reports/stock-status` (status, category, section, includeInactive) — view:reports |
| Report: CatalogueSummary | derived | `GET /materials/summary`: how the catalogue adds up against Stock and Tools (ADR-031) — view:reports |
| MaterialStatusChange | `material_status_changes` | `PATCH /materials/:id/status` (active, reasonCode, note; 409 lists what stands in the way), `GET /materials/:id/deactivation-check` — edit:material (ADR-033) |
| Report: StockValue | derived | `GET /reports/stock-value` — view:reports |
| Report: LowStock | derived | `GET /reports/low-stock` — view:reports (empty when stock alerts are off) |
| Report: ReorderList | derived | `GET /reports/reorder-list/export` (.xlsx) — view:reports |
| Report: ProjectConsumption | derived | `GET /reports/project-consumption/:projectNumber` — view:reports |
| Report: Consumption | derived | `GET /reports/consumption` and `/export` (.xlsx) (from, to, projectNumber, category, recipientId) — view:reports |
| Report: MonthEnd | derived | `GET /reports/month-end` and `/export` (.xlsx) (month `YYYY-MM`) — view:reports |
| Report: Inventory | derived | `GET /reports/inventory` and `/export` (`format=xlsx` or `format=pdf`) — view:reports |
| Setting | `settings` | `GET /settings`, `/settings/values`, `/settings/:key` — auth; `PUT /settings/:key`, `PATCH /settings`, `POST /settings/reset` — ADMIN role and manage:settings |
| AuditLogEntry | `audit_log_entries` | `GET /audit` (entityType, entityId, limit) — view:audit_log |
| Health | — | `GET /health`, `GET /health/ready` — *public* (also at the root) |
| Role | `roles` | No endpoint; roles are assigned through `/users` |

## Evidence
- `afrinov-platform/apps/backend/src/modules/identity/auth.routes.ts:10-27`, `afrinov-platform/apps/backend/src/modules/identity/user.routes.ts:24-69`
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts:27-161`, `afrinov-platform/apps/backend/src/modules/inventory/stock-item.routes.ts:37-58`, `afrinov-platform/apps/backend/src/modules/inventory/rack.routes.ts:34-80`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:10-170`
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.routes.ts:78-224`
- `afrinov-platform/apps/backend/src/modules/operations/project.routes.ts:40-85`, `afrinov-platform/apps/backend/src/modules/operations/recipient.routes.ts:32-71`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:26-198`
- `afrinov-platform/apps/backend/src/modules/settings/settings.routes.ts:26-75`
- `afrinov-platform/apps/backend/src/modules/audit/audit.routes.ts:17-38`, `afrinov-platform/apps/backend/src/modules/health/health.routes.ts:17-33`
