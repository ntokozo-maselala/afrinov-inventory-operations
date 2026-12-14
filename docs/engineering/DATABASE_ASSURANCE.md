<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-003</b></td>
<td align="center"><b><i>Database assurance</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-003 updated=2026-12-14 by="Ntokozo Maselala" body=f97bc27c0afb -->

# Database assurance

How database changes are verified, what the current schema/migration state is,
and the recovery considerations for the migration added in this workstream.

## Integrity model

- `inventory_transactions` is the ledger and is append-only through the API
  (ADR-002). Corrections are made by reversal (ADR-005), never by editing or
  deleting a posted row.
- `inventory_balances` is a materialised sum of the ledger for a
  `(material_id, location_id)` pair, recomputed after every movement. The
  integration helper `ledgerAndBalance()` asserts the ledger sum equals the
  stored balance after each workflow.
- Materials reconciles with Stock and Tools (ADR-031): `npm run check:catalogue`
  prints how the pages relate, and fails if an item on either isn't on Materials
  or the tabs don't add up to the catalogue, read-only.
- An item's status is one record (ADR-033): `npm run check:item-status` fails if
  an item's active flag disagrees with its newest `material_status_changes` row,
  and lists inactive items still holding stock, read-only. A status change is
  never a ledger line, so it cannot affect a balance.
- A slip is confirmed once, by the right person (ADR-034): a partial unique
  index allows one confirmation per slip, and `npm run check:receipts` fails if
  a confirmation names a slip that doesn't exist or a worker's slip was
  confirmed by someone else. It also lists slips still waiting, disputed or
  changed after they were confirmed, read-only. A confirmation never moves stock.
- An issue's figures add up (ADR-026): issued = returned + used up + broken +
  still out, with still out never negative. `npm run check:issued-stock`
  (`src/modules/inventory/issued-stock-check.ts`) checks that, and the
  ledger sums, across a whole database, read-only; `integration/consumable-math.real-http.test.ts`
  runs it after every operation on issued stock.
- Balance-changing workflows and PO-receipt workflows take transaction-scoped
  PostgreSQL advisory locks in a stable `(materialId, locationId)` order, so
  concurrent movements serialize instead of both passing a read-then-write
  check. This is the remediation for the prior audit's DATA-01/02/04 findings.
- No balance is below zero: the balance lock comes before the read, and a
  database constraint refuses what a path that skipped it would leave (ADR-047,
  "Stock floor" below).

## Schema and migration state

- 109 migrations (2026-12-14), applied in order, on a clean
  PostgreSQL 16 database.
- `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma`
  returns an **empty** diff against a freshly migrated database, i.e. the
  committed migrations reproduce the schema exactly. This is now enforced in CI
  (`backend-ci.yml`, `migration-drift` job).

## Proof of receipt (ADR-034)

Migration `20260101000053_receipt_confirmations` only adds: two tables, three
enums, four columns on `recipients` (all empty or zero), a partial unique index,
two CHECKs and three settings rows. It changes no existing row, so it needs no
pre-flight query. After deploying, `check:receipts` should report no slips
confirmed and every rule kept. Signatures and slip photos older than
`inventory.receiptImageKeepMonths` are removed hourly by the server, which marks
`image_removed_at` and keeps the record. To roll back, redeploy the previous
version and leave the tables: the old code ignores them.

## Item status record (ADR-033)

Migration `20260101000051_material_status_changes` only adds: a table, its
indexes and enum, then a copy of past status changes from the audit log. It
changes no existing row. Before deploying it, run this on the target database:

```sql
SELECT count(*) FROM audit_log_entries
WHERE entity_type = 'Material' AND action = 'UPDATE'
  AND ("after" ? 'active')
  AND ("before"->>'active') IS DISTINCT FROM ("after"->>'active')
  AND (actor_id IS NULL OR actor_id NOT IN (SELECT id FROM users));
```

It must return 0: `actor_id` is required, so a change made by no known user
stops the migration. After deploying, run `check:item-status`,
`check:catalogue` and `check:issued-stock`, and clear any inactive item the
first one lists: reactivate it, issue or write off what it holds, and deactivate
it again. Run `check:item-status` before the rule goes live, so the size of that
job is known. To roll back, redeploy the previous version and leave the table:
the old code ignores it, and `check:item-status` lists any change made meanwhile.

## DATA-03 — missing foreign keys (fixed)

**Problem.** `schema.prisma` declares:

```prisma
material Material @relation(fields: [materialId], references: [id], onDelete: Restrict)
location Location @relation(fields: [locationId], references: [id], onDelete: Restrict)
```

but the initial migration created `inventory_balances` with only its composite
primary key. No later migration added the constraints, so the database did not
enforce the relations the application assumed. An out-of-band write or an
application defect could leave a balance row referencing a deleted material or
location.

**Evidence.** Before the fix, the drift check emitted exactly two statements:

```sql
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_material_id_fkey"
  FOREIGN KEY ("material_id") REFERENCES "materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_location_id_fkey"
  FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

**Fix.** Migration `20260101000027_inventory_balance_foreign_keys`. It is
forward-only and additive — no column or row is modified.

**Why it cannot half-apply.** The migration runs inside a single `DO` block
that first takes an `ACCESS EXCLUSIVE` lock on `inventory_balances`, then counts
orphan rows. If any orphan exists it raises an exception with the counts and
refuses. The `DO` block is one transaction, so the refusal is atomic: no partial
schema change is left behind. The same pattern is used by
`20260101000022_drop_racks`.

**What the refusal does not avoid.** The failed-migration state is real. Prisma
records the attempt in `_prisma_migrations` with a null `finished_at`, and every
subsequent `prisma migrate deploy` stops with:

```
Error: P3009
migrate found failed migrations in the target database, new migrations will not be applied.
The `20260101000027_inventory_balance_foreign_keys` migration started at … failed
```

The refusal is therefore safe for the schema, not invisible to the operator.
Clearing it requires an explicit step (see the recovery procedure below).

**Verified behaviour (see `VERIFICATION_EVIDENCE.md`):**

- On a clean database: applies successfully.
- On a database seeded with one orphan row: refuses with
  `inventory_balances has 1 orphan material row(s) and 1 orphan location row(s)...`.
- After deleting the orphan and clearing the failed migration record: applies.
- After applying: inserting a balance with a non-existent material is rejected
  by `inventory_balances_material_id_fkey`.

**Operator guidance.** On a real environment, check for orphans before
deploying:

```sql
SELECT count(*) FROM inventory_balances b
  WHERE NOT EXISTS (SELECT 1 FROM materials m WHERE m.id = b.material_id)
     OR NOT EXISTS (SELECT 1 FROM locations l WHERE l.id = b.location_id);
```

If the count is non-zero, resolve the rows (repair the reference or remove the
balance, in consultation with the data owner) before deploying. If the
migration has already refused, Prisma records it as failed and later deploys
stop until the record is cleared:

```sh
npx prisma migrate resolve --rolled-back 20260101000027_inventory_balance_foreign_keys
```

then deploy again. Do not clear the record without first resolving the orphans.

## Concurrency assurance

The prior audit's DATA-01/DATA-02/DATA-04 hazards (concurrent issues
overdrawing stock, duplicate goods-receipt posting, over-receipt of a PO line)
are covered by advisory-lock serialization and by real-PostgreSQL integration
tests that race two requests and assert exactly one succeeds. Those suites pass
here (see `VERIFICATION_EVIDENCE.md`).

Two quick local requests often run one after the other by chance, so a plain
race test can pass with the lock removed. Since ADR-047 the stock races use
`overlapping` (`integration/helpers.ts`): it holds `inventory_transactions` in
EXCLUSIVE mode (reads pass, inserts wait), starts the requests, waits until
`pg_stat_activity` shows each one waiting on a lock, then lets go. It polls
from outside its own transaction, because inside one `pg_stat_activity` is a
snapshot that never refreshes. Removing the transfer's lock makes its race
test fail (checked 2026-11-23).

## Stock floor (ADR-047)

No balance is ever below zero (BR-009). Two layers hold it:

1. **The balance lock, taken before the read.** Every path that moves stock
   takes `lockInventoryBalances`, then reads, checks, writes the ledger line
   and recomputes. `recomputeBalance` takes the lock as well, so a path that
   skipped it still recomputes from the true total.
2. **The constraint.** `inventory_balances_quantity_non_negative`,
   `CHECK (quantity >= 0)`, added by `20260101000073_stock_floor`. A path that
   skips the check is refused (422 `INSUFFICIENT_BALANCE`, logged as
   `stock-floor-refused`) instead of leaving stock below zero.

The constraint alone is not enough, and this was shown rather than assumed:
with the transfer's lock removed and no lock in the recompute, two overlapping
transfers each summed only the lines they could see, both stored 4, and the
ledger said −2. With the lock in the recompute, the second sums −2 and is
refused.

**Preflight.** The migration locks `inventory_balances`, counts balances
below zero and refuses before adding the constraint, naming the first ten
(item, location, project, quantity) and how many more, so a populated
database is never half changed. Prisma then records it failed (P3018, then
P3009 on every later deploy). Because Compose starts the API only after
`prisma migrate deploy` succeeds, the new version's API is down at that point
and can't post the corrections, and the previous version's deploy stops on
the same P3009 until the record is cleared. Recovery, followed end to end on
a test database on 2026-11-24 (main's migrations 001–072, a balance of −2,
this version refused; the previous version refused with P3009, then started
after the resolve with "No pending migrations"; after the correction this
version applied 073 and 074):

1. `npx prisma migrate resolve --rolled-back 20260101000073_stock_floor`.
2. Start the previous version again (`deployment.md`, Part 11). No restore is
   needed: the migration changed nothing.
3. Correct each named balance there with an adjustment.
4. Install this version again; the record stays as rolled back beside the
   new applied one.

Check first, and this never happens: `deployment.md`, Part 11, "Installing a
new version", lists any balance below zero before the update.

**Rollback.** `npx prisma db execute --file prisma/rollbacks/20260101000073_stock_floor.sql`
drops the constraint and changes no data. `migrate resolve --rolled-back`
does not unmark a migration that succeeded (it only changes a failed record),
so Prisma still lists it as applied and a later deploy won't put the
constraint back. Put it back with
`npx prisma db execute --file prisma/migrations/20260101000073_stock_floor/migration.sql`,
which runs the preflight first. Until then `npm run check:issued-stock`
reports the constraint missing; `migration-drift` can't see CHECK
constraints, so that check is how a forgotten rollback is found.
`integration/stock-floor.real-http.test.ts` runs the rollback, the migration
and the preflight inside a transaction it undoes.

**Guard.** `src/shared/inventory/ledger-writers.test.ts` fails when a
TypeScript file under `src/` that is not on its list writes
`inventory_transactions` or `inventory_balances` in a form it recognises (a
direct Prisma call, or raw `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` with or
without a schema; a write through an alias or a variable holding the table
name, or from a file outside `src/`, is not seen), when a listed production
writer stops taking the lock, or when any listed writer stops recomputing the
balance. The demo seed is the one writer not required to lock: it runs in a
single process before the API starts. The guard works file by file, not path
by path: a file passes if it calls the lock and the recompute anywhere, so a
new path inside a listed file is only as safe as its review and its race
test. One posting function (TD-027) would close that gap.

**Daily reconciliation.** The constraint sees one row, so it cannot tell a
balance that no longer equals its ledger (shown 2026-11-23: an absolute
recompute from a stale sum stored 4 over a ledger of −2, and passed). That
relationship is kept by the application and checked once a day by the
backend: `StockReconciliationService.runIfDue` runs the `check:issued-stock`
check in one REPEATABLE READ transaction under a try-lock and records it in
`stock_reconciliation_runs` (migration `20260101000074`, kept a year). Drift is
an error-level `ledger-drift` log event and a Dashboard card for Admins, with
the list under Settings → Data & backup. Rollback:
`prisma/rollbacks/20260101000074_stock_reconciliation_runs.sql` drops only that
table, tested inside an undone transaction like the floor's.

**Workbook memory and Quality Control (migrations 75 to 87).** Migration
`20260101000075_workbook_memory` (ADR-048) adds two nullable pack columns on
`materials`, three tables (`material_codes`, `location_aliases`,
`data_exceptions`) and checks (a pack's size above 0 with its label; a data
exception's status); no existing row changes. Migrations 76 to 87 (no 78 or
79, removed before release) add the `QUALITY_ENGINEER` role, nine quality
tables, three permissions, the built-in data pack index (82), partial unique
indexes for one DRAFT and one APPROVED plan per project, a CHECK per record
kind's statuses, and constraint triggers that keep a record's step and a
pack's plan and index on their own project (87); no stock, project or order
row changes. Each has a rollback in `prisma/rollbacks/` except 76 (an enum
value stays) and 83 (its enum value is dropped by 80's rollback, so 83 is run
again straight after 80 is put back). Rollbacks run newest first: 87, 86, 85,
84, 82, 81, 80, 77, then 75. Each is tested inside an undone transaction:
`workbook-memory.real-http.test.ts`, `quality-plans.real-http.test.ts`,
`quality-records.real-http.test.ts`, `quality-forms.real-http.test.ts`,
`data-packs.real-http.test.ts`, `data-pack-index.real-http.test.ts`. Quality
files and generated packs are stored in the database (`bytea`; an upload is
capped at 10 MB, while a generated pack has no upper limit beyond a size
above 0, and holds the files of every record it includes: those under an applicable index item, not withdrawn, rejected or still pending), so they are in every
backup and grow it.

**Project Control (migrations 88 to 90).** Migration
`20260101000088_timekeeper_role` adds the `TIMEKEEPER` value to `RoleName`
on its own (an enum value can't be used in the transaction that adds it); it
has no rollback, as Postgres can't remove an enum value, and the rollback of 89
leaves the role row with no permissions. Migration
`20260101000089_project_control` (ADR-060) adds seven tables
(`project_budgets`, `project_budget_labour`, `project_step_crew`,
`work_activities`, `timesheets`, `time_entries`, `timesheet_events`), four
columns (`recipients.labour_rate_id` and the at-risk columns on
`project_schedules`), five permissions, eleven `projects.*` settings and five
workshop activities, with its rules held by the database: a partial unique
index for one current budget per project, and CHECKs on amounts, a
superseded budget's fields, planned hours, the at-risk fields, a day's clock
times and statuses, and an entry's target, minutes and categories. Migration
`20260101000090_project_control_checks` requires a superseded budget's and a
sent-back day's reason outright (a NULL passed the CHECKs 89 wrote) and adds
`work_activities_name_ci_key` on `lower(btrim(name))`, an expression index
Prisma's schema can't express (so `migrate diff` doesn't see it, and the
schema names it in a comment). No stock, order or quality row changes.
Rollbacks run newest first: 90, then 89; both are tested inside an undone
transaction in `project-control.real-http.test.ts`.

**Job cards (migrations 100 to 109).** Migration `20260101000100_hr_role` adds
the `HR` value to `RoleName` on its own and has no rollback. Migration
`20260101000101_job_cards` (ADR-073) adds four tables (`project_step_links`,
`clock_times`, `job_cards`, `job_card_lines`), two columns each on
`project_steps` and `project_step_crew`, the `load:clock_times` permission and
the `projects.jobCardsFrom` setting, blank so nothing starts. Its rules are held
by the database: one card and one clock time a person a day, a step never linked
to itself, a returned card with its reason and an approved one linked to
a timesheet and naming who decided (that the timesheet is that person's, for
that day, is the service's rule, not the database's). `20260101000102_job_card_fixes` adds `absences` and work a
person adds to a card; `20260101000103_clocking_people` adds that table; and
`20260101000104_lunch_settings` adds two settings;
`20260101000105_day_off_work` (ADR-074) adds the weekend work a project's manager or an Admin gives out; and
`20260101000106_late_reason_and_cut_off` adds an optional column to `job_cards` and a setting. No stock, order or quality row
changes. `20260101000107_supervisor_role` adds an enum value, on its own and with no rollback, and
`20260101000108_view_workload` a permission, a role and their grants (ADR-074).
`20260101000109_week_days_setting` adds the setting `projects.weekDays`. Rollbacks run newest first, 109, 108, then 106 to 101; 109's is tested in
`date-ranges.real-http.test.ts`, 108's in `who-sees-whom.real-http.test.ts`, the others in `job-cards.real-http.test.ts` or `job-card-edge-cases.real-http.test.ts`.
108's rollback deletes the Supervisor role and takes it off whoever holds it, so give them another role first; Prisma still
lists 108 as applied, so run its own script again before a version that reads `view:workload`, or nobody sees who is busy.

## Backup, restore and rollback

A backup service (`apps/backend/backup`, ADR-037) backs the database up every
evening, encrypted, to a backup disk and an off-site store, and its restore
test restores the newest off-site copy into a new database and compares it
with the figures taken at backup time. Each run is recorded in `backup_runs`
and shown to Admins on the Dashboard. CI runs a backup and a restore test on
every backend change (`backend-ci.yml`, "Backup and restore drill"). Still
**not verifiable from this repository**: the production key, disk and cloud
store, a restore test there, and agreed recovery objectives (RPO/RTO). Those
keep finding OPS-01 open as a release gate. The migration itself is forward-only and additive,
so application rollback does not require a database rollback; the new
constraints can be dropped if necessary without data loss.

## Known limitation

A migration that applies cleanly to an **empty** database is not proof it is
safe for a **populated** one. The orphan preflight and the `ACCESS EXCLUSIVE`
lock reduce that risk for this migration, and the refusal path was exercised
against a database containing a deliberately orphaned row. Operators must still
run the orphan preflight above against the real database before deploying.
