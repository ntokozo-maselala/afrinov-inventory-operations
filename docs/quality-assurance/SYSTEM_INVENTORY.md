<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-005</b></td>
<td align="center"><b><i>System inventory</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-005 updated=2026-12-21 by="Ntokozo Maselala" body=04ea3a4c8ba0 -->

# System inventory

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

What the system is made of, as found in the repository on the baseline commit,
not as the specifications describe it. It is Phase 0 of the
[system verification](README.md): the map the tests were planned against.
Every figure was counted from the code at the baseline; how each was counted
is given beside it, so it can be counted again.

## 1. Architecture

| Layer | What it is | Where |
|---|---|---|
| Browser app | React 19 single-page app, Vite 8, Tailwind CSS 4. Signs in with a bearer token kept in `localStorage` (SEC-06) | `afrinov-platform/apps/frontend` |
| API | Fastify 5 on Node 24, Zod 4 validation, OpenAPI document from the same schemas | `afrinov-platform/apps/backend/src` |
| Data access | Prisma 7 through `@prisma/adapter-pg` (`pg` 8), plus bound raw SQL for locks and reports | `src/shared/db.ts`, services |
| Database | PostgreSQL 16, 109 migrations, 81 models, 36 enums | `prisma/schema.prisma`, `prisma/migrations` |
| Scheduled work | Inside the API process: idempotency-key pruning (hourly), stock reconciliation (daily, ADR-047), job-card issue and cut-off (every five minutes, ADR-073) | `server.ts`, `stock-reconciliation.job.ts`, `job-card.job.ts` |
| Backup service | A separate container: encrypted `pg_dump`, off-site copy, restore drill, rows in `backup_runs` | `apps/backend/backup` |
| Delivery | Docker image (Node 24, non-root), two Compose files, loopback-only ports in production | `Dockerfile`, `docker-compose*.yml` |
| CI | Five workflows: backend, frontend, security (audit, gitleaks, no spreadsheets), CodeQL, document control | `.github/workflows` |

**External integrations: none at run time.** The backend's production
dependencies (`apps/backend/package.json`) hold no mail, SMS, payment, storage
or HTTP client library, and no service calls `fetch` to another host. Excel and
PDF files are generated in the process (`exceljs`, `pdfkit`, `pdf-lib`). The
product calls no outside service: no e-mail, notifications, payment or
third-party API. So the master directive's tests of product "external
integrations" are **not applicable**: there is nothing to send to. Outside the
API process there are PostgreSQL and the backup container, and one
operational integration: the backup copies each encrypted dump off site with
`rclone` when `BACKUP_REMOTE` is set (`backup/backup.sh`, ADR-037). That copy
is covered by the backup verification (X-14, CI's backup and restore test),
not by an API test; the off-site store itself was not reached from here. Imports from the
stock workbook are file uploads, tested as part of the migration module.

## 2. Modules

Counted with `find src/modules/<m> -name '*.ts' ! -name '*.test.ts' | xargs cat | wc -l`;
routes as the server registers them under `/api/v1`, 281 in all: 274 written as literal paths, and 7 registered in a loop from a template (job-card and timesheet decisions). Corrected on 19 December 2026: this first said 278, read from the route files with `app.get|post|put|patch|delete`, which misses the three quality file uploads registered as `files.post` (see the [execution report](TEST_EXECUTION_REPORT.md#correction-three-routes-the-route-list-missed)).

| Module | Lines (no tests) | Routes | Unit test files | What it does |
|---|---:|---:|---:|---|
| inventory | 8,389 | 66 | 23 | Items, stock, receipts, issues, returns, transfers, adjustments, write-offs, counts, tools, ledger, reconciliation |
| quality | 5,673 | 41 | 6 | Quality Control Plans, sign-offs, records (NCR, concession, COC, inspection, request for inspection, pressure test), data packs |
| project-control | 4,755 | 49 | 3 | Budgets, timesheets, overtime, job cards, workload, Project Control figures |
| reporting | 3,935 | 18 | 9 | Inventory, consumption, month-end, movements, savings, exports |
| procurement | 3,515 | 37 | 12 | Suppliers, purchase orders, approval, receiving, RFQs |
| migration | 2,952 | — | 9 | Workbook import (opening balances, data exceptions) |
| operations | 2,837 | 29 | 5 | Projects, recipients, issue requests, schedules, slips and receipt confirmation |
| sales | 1,192 | 13 | 1 | Sales RFQs (pricing a job) |
| identity | 844 | 12 | 5 | Sign-in, sessions, users, roles |
| settings | 732 | 7 | 2 | Settings catalogue (68 keys) |
| audit | 323 | 3 | 3 | Audit log, activity |
| data-exceptions | 168 | 3 | 0 | Data to check (ADR-048) |
| backups | 98 | 1 | 1 | Backup status |
| health | 33 | 2 | 0 | Liveness and readiness |

Shared code (`src/shared`) holds the rules every module uses: authorization,
the client fence, errors, idempotency, units, dates, paging and query filters.

The frontend has 51 page components (`src/pages`: the `.ts` and `.tsx` files that aren't tests). Some pages serve more than one route, so the app's 80 routes (each `<Route` in `App.tsx`, one of them written over two lines) outnumber them.

## 3. Dependencies between modules

The modules share the database, not calls over a network, so a dependency is
one service calling another inside a transaction.

```text
identity ──► every module (authenticate hook, requirePermission, client fence)
settings ──► inventory (approval limits), project-control (time rules, job cards), procurement (signing)
procurement ──receive──► inventory ledger ──► reporting, month-end
operations (issue requests, projects) ──issue──► inventory ledger
inventory (adjustment requests) ──approve──► inventory ledger
operations (schedules, steps) ◄──progress── project-control (job cards, timesheets)
sales (approved RFQ) ──accept──► project-control (budget)
quality ──project closes only when clear──► operations (projects)
project-control, quality, procurement, inventory ──► operations.projects (close only when clear, ADR-038)
```

**Critical integration boundaries**, where one module's write must agree with
another's figures:

1. **Ledger and balance** (`inventory_transactions` → `inventory_balances`):
   every stock path locks, checks, writes, recomputes (ADR-047), under a
   `CHECK (quantity >= 0)`, with a daily reconciliation.
2. **Purchase order → receipt → stock** (`lowerReceived`, `lockOrderLine`).
3. **Issue request → slip → receipt confirmation** (ADR-034, ADR-043).
4. **Job card → working day → step progress → plan** (`postJobCardDay`,
   `settlePlan`, ADR-073/074).
5. **Timesheet → overtime split → labour cost → Project Control**
   (`time-rules.ts`, `control.service.ts`).
6. **Quality plan → sign-offs → project close → data pack** (ADR-049, 052, 061).
7. **Month close → report prices** (`MonthCloseService.pricesFor`, ADR-041).

## 4. API and integration inventory

| Kind | Count | How counted |
|---|---:|---|
| Route registrations | 281 | Registered under `/api/v1`, read with Fastify's `onRoute` hook; 7 of them from a template loop. First given as 278 (see §2) |
| OpenAPI operations | 281 | `/api/docs/json` from the running API: the same 281 routes (first explained here as including root-level health, which was wrong) |
| Routes with a route-level permission | 182 | First `requirePermission(req, PermissionCode.X)` in each handler or its `onRequest` hook; 11 accept either of two permissions. First given as 179: the three quality uploads the route list missed check theirs in `onRequest` (two `contribute:quality` or `manage:quality`, the index scan `manage:quality`) |
| Routes with no route-level permission | 99 | The remainder: checked in the service (own card, own day, the client fence) or open to any signed-in person (TD-014), plus 3 public routes |
| Public routes | 3 (+ root `GET /`) | `POST /auth/login`, `GET /health`, `GET /health/ready` |
| Roles | 16 | `ROLE_NAMES` in `user.routes.ts` |
| Permission codes | 53 | `PermissionCode` in `shared/permissions.ts` (the entries of the object; `ALL_PERMISSION_CODES` is its values) |

The machine-readable list of routes, with each one's permission and the
integration tests that call it, was written as `route-coverage.csv`, kept
outside git because the repository ignores every `*.csv`.

## 5. Data model overview

81 models in nine groups. Arrows are foreign keys that carry business meaning.

| Group | Main tables | Integrity held by |
|---|---|---|
| Identity | `users`, `roles`, `permissions`, `user_roles`, `sign_in_events`, `client_project_access` | FKs; "someone always holds Admin" under an advisory lock (ADR-036) |
| Catalogue | `materials`, `units_of_measure`, `material_codes`, `material_status_changes`, `material_cost_changes` | Pack CHECKs (ADR-048); unit rule in `checkWholeUnits` |
| Stock | `inventory_transactions` (the ledger, which also holds loans and slips by type), `inventory_balances`, `stock_count_lines`, `adjustment_requests`, `adjustment_request_events`, `tool_loan_extensions`, `tool_repairs` | `CHECK (quantity >= 0)`; row locks; reconciliation runs |
| Slips | `issue_requests`, `issue_request_lines`, `receipt_confirmations`, `recipients` (a slip is the `issue_id` its ledger lines share) | One confirmation per slip; `pin_hash` never returned |
| Procurement | `suppliers`, `purchase_orders`, `purchase_order_lines`, `rfqs`, `rfq_suppliers`, `rfq_quote_prices`, `rfq_quote_files`, `sales_rfqs` and its lines | Order-line locks; received ≤ ordered |
| Projects | `projects`, `project_schedules`, `project_steps`, `project_budgets` | Status decides `active` (CHECK); one current budget (partial unique index) |
| Time | `timesheets`, `time_entries`, `timesheet_events`, `job_cards`, `job_card_lines`, `clock_times`, `day_off_work`, `labour_rates` | `@@unique([recipientId, workDate])` on timesheets; rows `FOR UPDATE` |
| Quality | `quality_plans`, `quality_plan_sign_offs`, `quality_records`, `quality_files`, `data_packs`, `data_pack_indexes`, `data_pack_index_sign_offs` | Kind CHECKs; one DRAFT and one APPROVED plan (partial unique indexes); same-project triggers |
| Operations | `settings`, `audit_log_entries`, `idempotency_keys`, `month_closes`, `backup_runs`, `stock_reconciliation_runs`, `data_exceptions` | Mixed. `audit_log_entries` is append-only by convention (TD-006); `backup_runs` and `stock_reconciliation_runs` are written by their jobs and only read by the app. `settings` are changed in place (each change audited). `month_closes` are closed and reopened with a reason. A `data_exceptions` row is never deleted but is resolved once (`resolved_at`). `idempotency_keys` are pruned after their retention period (`src/shared/idempotency.ts`) |

The full verbatim schema is in `prisma/schema.prisma`; the integrity rules
each table depends on are in [`DATABASE_ASSURANCE.md`](../engineering/DATABASE_ASSURANCE.md).

## 6. Business processes

| # | Process | Start → end | Modules |
|---|---|---|---|
| BP-01 | Buy stock | Need → order → approval → signing → receipt → stock → return to supplier | procurement, inventory |
| BP-02 | Issue Stores stock | Counter → slip → PIN or signature confirmation | inventory, operations |
| BP-03 | Issue project material | Request → Workshop Manager approval → slip (approval is the confirmation) | operations, inventory |
| BP-04 | Put stock right | Adjustment / write-off → approval or sent back → posted | inventory |
| BP-05 | Count stock | Sheet → count → differences → approval | inventory |
| BP-06 | Lend a tool | Loan → return / damaged → repair / lost → write-off | inventory |
| BP-07 | Price and win a job | Sales RFQ → approval → accepted as budget | sales, project-control |
| BP-08 | Plan a job | Schedule → steps → crew → dates | operations |
| BP-09 | Record time | Job card or timesheet → HR clock times → approval → cost and progress | project-control |
| BP-10 | Control a job | Budget vs booked hours, spend, margin, signals | project-control |
| BP-11 | Keep the quality file | Plan → approval → sign-offs → records → data pack | quality |
| BP-12 | Close a month | Month close → kept prices → reports | reporting |
| BP-13 | Close a project | Only when clear: orders, loans, write-offs, NCRs, plan signed | operations, all |
| BP-14 | Run the system | Users and roles, settings, backups, reconciliation, sign-in log | identity, settings, backups |

## 7. Existing tests

| Layer | Files | Tests | Runs in CI |
|---|---:|---:|---|
| Backend unit | 108 | 1,661 | `Backend: typecheck, lint, unit tests, build` |
| Frontend unit (jsdom) | 169 | 1,961 | `Frontend: typecheck, lint, unit tests, build` |
| Backend integration (real HTTP, real PostgreSQL) | 58 before this verification, 63 after (five suites added: `path-and-text-values`, `concurrent-decisions`, `admin-writes`, `body-before-sign-in`, `transaction-waits`) | see the [execution report](TEST_EXECUTION_REPORT.md) | `Backend: integration tests (real Postgres)` |
| Browser (Playwright, real backend) | 7 specs (3 at the baseline) | 12 (8 at the baseline) | `Frontend: browser tests` |
| Backup and restore drill | — | 1 | last step of the integration job |
| Migration drift | — | 1 | `Backend: migration drift and database integrity` |

**Integration route coverage:** at the baseline, the integration suite calls 241 of the 271
literal routes it then counted (89%; 245 once QA-05's tests were added), and all 7 template routes through its `api('METHOD', '/path')` client. On the corrected count, 255 of 281: the three uploads it missed are called through `fetch`. The 30 it didn't
call at the baseline are listed in the [test plan](TEST_PLAN.md#8-coverage-gaps-at-the-start);
now 26 remain, all reads: exports, prints and files, lookups, and health. Counted by matching every
`'METHOD', '/path'` literal in `integration/*.ts` to the route patterns. A
call built from a variable path is not seen, so the true figure is at least
this.

**Where coverage is thinnest:** Project Control has 4,755 lines and 3 unit
test files, and Quality 5,673 lines and 6. Both lean on their integration
suites (`job-cards`, `job-card-edge-cases`, `project-control`, `week-ahead`,
`date-ranges`, and nine quality suites), which is the right layer for
rules that live in SQL and transactions, but leaves pure rules tested
through HTTP only.

## 8. Test environment

| Item | Value |
|---|---|
| Machine | Windows 11 developer workstation |
| Runtime | Node v24.21.0, npm 11.19.0 |
| Database | PostgreSQL 16 in Docker container `backend-test-db-1` (port 5433), one new `afrinov_qa_*_test` database per check, dropped after |
| API under test | A throwaway API on `127.0.0.1:4710`, `NODE_ENV=development`, a random `JWT_SECRET`, rate limits raised only so the probe isn't throttled |
| Not touched | The developer's own servers on :4000 and :5173 and every other database in the containers |
| Production | Not reachable from this machine and not part of this verification (OPS-01) |

## 9. Architectural and testing risks

| # | Risk | Why it matters | How the verification treated it |
|---|---|---|---|
| AR-1 | 99 routes have no route-level permission; their checks live in services or nowhere | A read open to any signed-in person may show more than a role should (TD-014) | Swept every route as every role; the client fence swept separately |
| AR-2 | A new stock path must follow the lock order by hand (TD-027) | A missed lock passes a stale check | Re-ran the stock-floor race suites; added races on approvals |
| AR-3 | Decisions (approve, sign) are guarded by row locks, not by unique constraints, in time and quality | Two deciders at once could both succeed | New race tests on timesheet, issue-request and write-off approval |
| AR-4 | Scheduled jobs run inside the API process | Two API processes would run them twice | Not tested: one process is the supported deployment; recorded as a limitation |
| AR-5 | Time rules depend on settings and South African days | A wrong day boundary misprices overtime | Covered by `time-rules.test.ts` and the date-range suites; checked in this run |
| AR-6 | Ledger and audit rows are immutable by convention only (TD-006) | Direct SQL can rewrite history | Outside what HTTP tests can show; stays a recorded risk |
| AR-7 | No load test exists | Behaviour under many users unknown | Baseline latency measured from the probe; load untested |
