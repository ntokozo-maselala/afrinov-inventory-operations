<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-007</b></td>
<td align="center"><b><i>Module Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>03/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-007 updated=2026-12-03 by="Ntokozo Maselala" body=a6fe7010b654 -->

# Module Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; module list against 6bcf296, 2026-12-02; project-control against 03de161, 2026-12-03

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
│   │   │                     #   project figure, capacity and the overview (ADR-060)
│   │   ├── reporting/        # reports and Excel/PDF exports; month close writes its own records
│   │   ├── settings/         # typed settings catalog and its API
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
└── scripts/                  # import-workbook.ts, diag-login.ts, diagnostic.ts (not built)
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
`quality_records` (a draft plan, an open NCR or a missing signed copy stop
it). `project-control/` reads `sales` (an approved Sales RFQ becomes a
budget), `operations` (schedules, steps and crews, recipients and their
trades), `procurement` (orders for spend) and the ledger (material
quantities), and writes only its own tables; a project's close reads its
`timesheets` (a day with time on the project waiting stops it), and a Sales
RFQ that is a current budget can't be cancelled. `data-exceptions/` reads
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
