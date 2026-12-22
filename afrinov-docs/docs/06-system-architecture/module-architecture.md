<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-007</b></td>
<td align="center"><b><i>Module Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-007 updated=2026-12-22 by="Ntokozo Maselala" body=23e29720f92c -->

# Module Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; module list against 6bcf296, 2026-12-02; `alerts/`, `backup/` and `ops/` against `74e1e685` (PR #256), 2026-12-22; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; project-control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

```
afrinov-platform/apps/backend/
├── src/
│   ├── index.ts              # entry point: validate config, start server
│   ├── server.ts             # Fastify setup: CORS, helmet, JWT, rate limits, error handler, routes
│   ├── modules/
│   │   ├── identity/         # sign-in, sessions, password, users and their roles, sign-in log
│   │   ├── inventory/        # materials, locations, ledger, movements, counts, tools and repairs,
│   │   │                     #   write-off and issue approvals, slip confirmations, leftovers,
│   │   │                     #   the daily stock reconciliation
│   │   ├── procurement/      # suppliers, RFQs, purchase orders, goods receipts, supplier returns
│   │   ├── operations/       # projects, schedules and steps (job tracking), recipients ("Issued To") and PINs
│   │   ├── sales/            # Sales RFQs, their costing and quotation, labour rates
│   │   ├── quality/          # quality plans, records, data pack index and data pack; their PDFs (ADR-049)
│   │   ├── project-control/  # budgets, timesheets, workshop activities, overtime rules, every
│   │   │                     #   project figure, capacity and the overview (ADR-060); job cards,
│   │   │                     #   clock times and hours for pay (ADR-073)
│   │   ├── reporting/        # reports and Excel/PDF exports; month close writes its own records
│   │   ├── settings/         # typed settings catalog and its API
│   │   ├── alerts/           # five-minute checks; alert email through Microsoft Graph (ADR-088)
│   │   ├── audit/            # GET /audit, /activity
│   │   ├── backups/          # GET /backups/status (reads backup_runs)
│   │   ├── data-exceptions/  # the Data to check API (ADR-048)
│   │   ├── health/           # /api/v1/health, /api/v1/health/ready
│   │   └── migration/        # workbook reading, mapping and its refresh, opening balances,
│   │                         #   reconciliation, item codes, aliases and data exceptions
│   ├── shared/               # config, db, errors, events, permissions, authorization, decimal, ids,
│   │                         # version, inventory/balances, inventory/stock-status
│   ├── openapi/              # OpenAPI document served at /api/docs
│   └── db/                   # migrate.ts (runs prisma migrate deploy), seed.ts
├── prisma/                   # schema.prisma, migrations/
├── integration/              # integration tests against a real database
├── backup/                   # the backup service's image and scripts (ADR-037)
├── ops/                      # deploy.sh, rollback.sh, restore.sh, smoke-test.sh, evidence.sh (ADR-088)
└── scripts/                  # import-workbook.ts, check-*.ts, alerts.ts, diag-login.ts, diagnostic.ts (not built)
```

There is no `suppliers/` module (suppliers live in `procurement/`), no
`documents/` module (document management is **Planned**; quality files and
RFQ quote files are kept by their own modules), and no `infrastructure/`
folder (bootstrap is `server.ts`). The procurement routes for purchase
orders, goods receipts and RFQs, and the Sales routes, are registered unless
`PROCUREMENT_ENABLED=false`; supplier routes are always registered. The
quality routes take uploads as `application/octet-stream` in a scope of
their own, so no other route starts accepting them.

`quality/` depends on `operations` data (the project and its manager) and on
users' roles; a project's close in `operations` reads `quality_plans` and
`quality_records` (a draft plan, an open NCR or a clearance still to sign
stop it). `project-control/` reads `sales` (an approved Sales RFQ becomes a
budget), `operations` (schedules, steps and crews, recipients and their
trades), `procurement` (orders for spend), the ledger (material
quantities), `quality` (a plan's completion blocker, open NCRs, the plan in
force and the latest data pack, for the report's Quality panel) and
`settings` (the overtime rules, hours per day and closed days). It writes
its own tables and shared audit rows (`audit_log_entries`); crews and the
at-risk flag are written through `operations`' `ProjectScheduleService`. An
approved job card writes its person's hours left on `project_step_crew` itself,
then moves the steps' progress and dates through `settleProgress` and
`settlePlan` (`operations/schedule-plan.service.ts`); the job cards job marks a
step done when Stores has received its order (ADR-073). A project's close reads
its `timesheets` and job cards (a day with time on the project not yet approved
stops it, as does a card with its work on it not yet approved or closed, hours
entered or not), and a Sales RFQ that is a current budget can't be cancelled. `data-exceptions/` reads
the rows `migration/` writes. None of these moves stock.

## Module boundary rule
*Intended:* a module depends only on another module's public interface and
never reaches into another module's tables; `reporting` owns no write path.

*As implemented:* `reporting`'s reports and exports have no write path;
its one write path is month close (ADR-041), which writes `month_closes`,
`month_close_prices` and audit entries of its own. The other rules
are not enforced and are currently broken (TD-004):

| From | Depends on | How |
|---|---|---|
| `inventory/inventory.service.ts` | `settings` | imports `SettingsService` |
| `inventory/stock-receipt.service.ts` | `procurement` | imports `generateGRNumber`; writes `goods_receipts` |
| `procurement/goods-receipt.service.ts` | `inventory` | imports `InventoryService` (so inventory ↔ procurement depend on each other) |
| `procurement/procurement.service.ts` | inventory tables | inserts `inventory_transactions` and recomputes balances when receiving a whole order |
| `reporting/*` | inventory, master-data and settings | reads tables directly with Prisma; imports `SettingsService` |
| `shared/inventory/stock-status.ts` | `settings` | shared code importing a module |
| `db/seed.ts` | `inventory` | imports `modules/inventory/balances.js` |

## Evidence
- `afrinov-platform/apps/backend/src/` — folder layout
- `afrinov-platform/apps/backend/src/server.ts:246-278` — route registration; procurement gate at :269-271
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:15`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:11,72`
- `afrinov-platform/apps/backend/src/modules/procurement/goods-receipt.service.ts:4`
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:324-335`
- `afrinov-platform/apps/backend/src/shared/inventory/stock-status.ts:11`
- `afrinov-platform/apps/backend/src/db/seed.ts` — import of `../modules/inventory/balances.js`
- `afrinov-platform/apps/backend/src/modules/project-control/control.service.ts:34-46` — what Project Control reads (operations, quality, sales, settings, procurement pricing)
- `afrinov-platform/apps/backend/src/modules/project-control/budget.service.ts`, `timesheet.service.ts`, `work-activity.service.ts` — its own tables and audit rows
- `afrinov-platform/apps/backend/src/modules/operations/project.service.ts` (`closingBlockers`), `sales/sales-rfq.service.ts` (a current budget's cancel guard)
