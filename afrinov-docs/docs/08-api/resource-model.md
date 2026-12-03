<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-08-008</b></td>
<td align="center"><b><i>Resource Model</i></b><br><i>API Reference</i></td>
<td align="center"><sub>Last updated</sub><br><b>03/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-08-008 updated=2026-12-03 by="Sbonakaliso Ngcobo" body=8ea2dd86725b -->

# Resource Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; DataException against PR #230, 2026-12-01; the rows added on 2026-12-02 (quality, job tracking, RFQs, approvals, slips, month close) against 6bcf296

Every route below is under `/api/v1` and requires a valid token unless
marked *public*. "auth" means any signed-in user; otherwise the named
permission is required (see `authorization.md`).

| Resource | Table(s) | Operations (method path — permission) |
|---|---|---|
| Auth | `users`, `sign_in_events` | `POST /auth/login` — *public*; `GET /auth/me`, `POST /auth/refresh`, `POST /auth/password`, `POST /auth/logout` — auth (ADR-035, ADR-036, ADR-042) |
| User | `users`, `user_roles` | `GET /users`, `GET /users/:id`, `POST /users`, `PATCH /users/:id` (name, active, roles) — manage:users; `GET /users/lookup` — view:users |
| Material | `materials` | `GET /materials` (category, active, q), `GET /materials/:id` — auth; `POST /materials` — create:material; `PATCH /materials/:id` (incl. active) — edit:material, except a change of only `unitCost` (and its reason), which edit:unit_cost alone allows (Procurement). An item kept in a measured unit may carry `packSize` and `packLabel` (both or neither, size above 0; ADR-048). `unitCost` needs edit:unit_cost, on create and on change; changing it on `PATCH` also needs a `unitCostReason`, kept in `material_cost_changes` (ADR-039) |
| UnitOfMeasure | `units_of_measure` | `GET /units-of-measure` — auth. COUNTED units take whole numbers, MEASURED ones up to 4 decimals |
| MaterialCode, LocationAlias | `material_codes`, `location_aliases` | No endpoint: written by the workbook import, read by its dry run (ADR-048) |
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
| AdjustmentRequest (write-off waiting for approval) | `adjustment_requests`, `adjustment_request_events` (added to only) | Raised by an adjustment, count or tool write-off over the limit. `GET /adjustment-requests`, `/summary` — approve:write_off or adjust:inventory; `POST /:id/approve`, `/:id/request-changes` — approve:write_off, never one's own (ADR-028, ADR-044); `POST /:id/reject` — approve:write_off, or whoever asked withdrawing it; `POST /:id/resubmit` — adjust:inventory, whoever asked |
| IssueRequest (project issue waiting for approval) | `issue_requests` (+lines) | `POST /issue-requests` — issue:inventory; `GET /issue-requests`, `/summary` — issue:inventory or approve:project_issue; `POST /:id/approve` (each line's quantity may be lowered), `/:id/reject` — approve:project_issue, held by the Workshop Manager and the Director (ADR-043); `POST /:id/cancel` — issue:inventory, the storeman who asked |
| ReceiptConfirmation (a slip confirmed by the person collecting) | `receipt_confirmations` | `POST /slips/:slipId/confirmation` (counter PIN, signature, photo of the signed slip, or the reason) — issue:inventory or checkout:tool; `GET /slips/:slipId/confirmation/image`, `/slips/unconfirmed/summary` — view:reports; `GET /slips/images/past-keep` — manage:settings. Never moves stock (ADR-034) |
| ToolCheckOut / ToolCheckIn (action) | `inventory_transactions` (`LOAN` with `due_on`, `LOAN_RETURN`) | `GET /tools` — signed in; `POST /tools/check-out` — checkout:tool; `POST /tools/check-in` — checkin:tool |
| ToolLoanExtension (a due date change) | `tool_loan_extensions` (added to only) | `POST /tools/loans/:id/due-date` — extend:tool_loan; listed on each loan in `GET /tools`, among the movements in `GET /inventory-transactions` (type `DUE_DATE_CHANGE`, no quantity) and in `GET /tools/loans/:id/history` |
| ToolRepair (a tool held for repair) | `tool_repairs` | `POST /tools/repairs/:id/repaired`, `POST /tools/repairs/:id/write-off` (through an adjustment request) — adjust:inventory (ADR-040, ADR-045) |
| Project | `projects` | `GET /projects` (q, status, active), `GET /projects/:projectNumber` — auth; `POST`, `PATCH`, `DELETE` (archive) — manage:projects; closing a project or changing its manager also needs close:project or being its manager (ADR-039) |
| ProjectSchedule, ProjectStep (job tracking, ADR-032) | `project_schedules`, `project_steps` | `GET /projects/:projectNumber/schedules`, `/project-schedules/:id`, `/project-board`, `/my-project-steps`, `/project-step-templates` — auth; `POST /projects/:projectNumber/schedules`, `PATCH /project-schedules/:id`, `POST /project-schedules/:id/steps`, `/replan`, `/next-month`, `PATCH /project-steps/:id` — the project's manager, or manage:project_schedule for any project |
| Leftovers (action) | `materials` (section changes) | `GET /projects/:projectNumber/leftovers`, `/materials/no-project/leftovers`; `POST …/move`: a closed project's items, or Projects items with no project, moved to Stores with their stock and history |
| RFQ (Procurement) | `rfqs`, `rfq_lines`, `rfq_suppliers`, `rfq_quote_prices`, `rfq_quote_files` | Unless `PROCUREMENT_ENABLED=false`. `GET /rfqs`, `/rfqs/:id`, `/:id/history`, a quote's file — view:purchase_order; create, edit, `/:id/send`, a supplier's quote or decline (`PUT …/suppliers/:supplierId/quote`, `/quote-file`, `POST …/decline`), `PUT /:id/recommended-quote`, `/:id/award` (a draft order), `/:id/cancel` — create:purchase_order |
| SalesRfq (a job priced for a client) | `sales_rfqs` (+equipment, labour, material, allowance and other-cost lines) | Unless `PROCUREMENT_ENABLED=false`. `GET /sales-rfqs`, `/:id`, `/:id/history` — view:sales_rfq; create, edit, `/quote-options`, `/:id/submit`, `/:id/cancel` — manage:sales_rfq; `/:id/approve`, `/:id/send-back` — approve:sales_rfq, never one's own |
| LabourRate | `labour_rates` | Unless `PROCUREMENT_ENABLED=false`. `GET /labour-rates` — manage:labour_rates or view:sales_rfq; `POST /labour-rates`, `PATCH /labour-rates/:id` (incl. inactive) — manage:labour_rates (the Workshop Manager) |
| QualityPlan (ADR-049, ADR-055, ADR-060) | `quality_plans`, `quality_plan_steps`, `quality_plan_sign_offs` | `GET /quality-plans` (status, projectNumber) — view:quality; `GET /quality-plans/:id`, `/projects/:projectNumber/quality-plans`, `/quality-plans/:id/print` (PDF, with the signers' initials) — view:quality, the project's manager, or a client's person given the project; `GET /quality-plans/waiting` — auth (what waits on the caller); `GET /quality-plans/template`, `POST /projects/:projectNumber/quality-plans`, `PATCH /quality-plans/:id` (a draft only), `POST /quality-plans/:id/revisions` (reason), `DELETE /quality-plans/:id` (a draft) — manage:quality or contribute:quality; `POST /quality-plans/:id/approve`, `/send-back` (note) — the `WORKSHOP_MANAGER` or `DIRECTOR` role, checked in the service; `POST /quality-plan-steps/:id/sign-offs` (party A, B or C), `DELETE /quality-plan-steps/:id/sign-offs/:party` — by role: A the Workshop Manager, B the Quality Engineer, C a client's person given the project |
| QualityRecord (ADR-051, ADR-054, ADR-059, ADR-061 to ADR-064) | `quality_records`, `quality_record_events` (added to only), `quality_files` | NCR, concession, technical query, COC, document, request for inspection, Dimensional Inspection Report or hydraulic cylinder test. `GET /projects/:projectNumber/quality-records` (kind), `/quality-records/:id`, `/quality-records/:id/print` (COC, request, report, cylinder test or concession form), `/quality-files/:id` — view:quality or the project's manager; `POST /projects/:projectNumber/quality-records`, `PATCH /quality-records/:id`, `POST /quality-records/:id/actions` (CORRECT, CLOSE, APPROVE, REJECT, ANSWER, WITHDRAW, MEASURE, SUBMIT, REVIEW, SEND_BACK; who may take each is checked by role in the service), `/files`, `/signed-copy` (octet-stream, 10 MB), `PATCH /quality-records/:id/index-item`, `DELETE /quality-files/:id`, `GET /quality-records/waiting` — manage:quality or contribute:quality |
| DataPackIndex (ADR-053, ADR-057) | `data_pack_indexes`, `data_pack_index_template_items` (the built-in default, migration 82) | `GET /projects/:projectNumber/data-pack-index`, `/data-pack-indexes/:id/print`, `/signed-copy` — view:quality or the project's manager; `POST /projects/:projectNumber/data-pack-index` (drafted from the default), `PATCH /data-pack-indexes/:id` (a draft's items), `POST /data-pack-indexes/:id/revisions`, `/signed-copy` (the stamped scan, which signs it) — manage:quality, and the service also requires the `QUALITY_ENGINEER` role |
| DataPack (ADR-052) | `data_packs` (each version's PDF) | `GET /projects/:projectNumber/data-pack` (index, records by item, gaps, versions), `/data-packs/:id/pdf` — view:quality or the project's manager; `POST /projects/:projectNumber/data-packs` (generate a version), `/data-packs/:id/approve` (the latest, with no gaps and nothing changed since) — manage:quality, and the service also requires the `QUALITY_ENGINEER` role (Admin only by holding it) |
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
| AuditLogEntry | `audit_log_entries` | `GET /audit` (entityType, entityId, limit) — view:audit_log; `GET /activity`, `/activity/actors` (Movements' other changes) — view:audit_log |
| MonthClose (ADR-041) | `month_closes`, `month_close_prices` | `GET /month-closes` — view:reports; `POST /month-closes` (close a month that is over), `POST /month-closes/:month/reopen` (reason) — manage:settings |
| SignInEvent | `sign_in_events` | `GET /sign-ins` — manage:users; kept 12 months (ADR-039) |
| BackupRun, StockReconciliationRun | `backup_runs`, `stock_reconciliation_runs` | `GET /backups/status`, `GET /stock-reconciliation/status` — manage:settings (read only: the backup service and the daily stock check write them; ADR-037, ADR-047) |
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
- `afrinov-platform/apps/backend/src/modules/quality/quality.routes.ts`, `afrinov-platform/apps/backend/src/modules/data-exceptions/data-exception.routes.ts`
- `afrinov-platform/apps/backend/src/modules/inventory/receipt.routes.ts`, `afrinov-platform/apps/backend/src/modules/inventory/tool.routes.ts`, `afrinov-platform/apps/backend/src/modules/procurement/rfq.routes.ts`, `afrinov-platform/apps/backend/src/modules/sales/sales-rfq.routes.ts`, `afrinov-platform/apps/backend/src/modules/backups/backup.routes.ts`, `afrinov-platform/apps/backend/src/modules/inventory/stock-reconciliation.routes.ts`
