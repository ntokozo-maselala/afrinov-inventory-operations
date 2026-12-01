<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-07-003</b></td>
<td align="center"><b><i>Migration Strategy</i></b><br><i>Data Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-07-003 updated=2026-12-01 by="Ntokozo Maselala" body=bb7efa82e9ae -->

# Migration Strategy

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; the mapping refresh and repeated rows in PR #227, 2026-12-01; packs, codes, spellings and data exceptions at migration 20260101000075, 2026-12-01

Two kinds of migration exist: **schema migrations** (how the database
structure changes) and the **workbook import** (how the stock workbook's
data enters the platform once, at go-live).

## Schema migrations
Prisma SQL migrations in `afrinov-platform/apps/backend/prisma/migrations/`,
applied in name order by `npx prisma migrate deploy` (wrapped by
`npm run db:migrate`, and run automatically when the backend container
starts and in the CI integration job).

| Migration | What it does |
|---|---|
| `20260101000000_initial` | Creates every table, enum and index of the original schema |
| `20260101000001_location_management` | Adds location master-data columns (code, address, contacts, notes, audit ids), partial unique index on `code`, indexes on type/active; backfills codes for three seed locations. Idempotent (`IF NOT EXISTS`) |
| `20260101000002_supplier_name_uniqueness` | Enables `citext`; unique index on `citext(name)` for suppliers. Fails if case-variant duplicates already exist |
| `20260101000003_transaction_reversals` | Adds `inventory_transactions.reverses_id`, unique, FK to the reversed row |
| `20260101000004_simplify_purchase_order_statuses` | Replaces the 12-value PO status enum with 7 values, mapping old values (SUBMITTED→PENDING_APPROVAL, SENT/SHIPPED→APPROVED, DELIVERED/FULLY_RECEIVED→RECEIVED, REJECTED→CANCELLED with reason "Rejected"); adds `closed_at/closed_by_id/close_reason` |
| `20260101000005_recipients` | Creates `recipients` (case-insensitive unique name), converts any user ids already in `inventory_transactions.recipient_id` into WORKER recipients, nulls the rest, adds the FK |
| `20260101000006_inventory_returns` | Adds `RETURN` to `InventoryTransactionType` |

The two gaps once recorded here are closed (checked against the code at `f659e5d`, 2026-11-26): the `inventory_balances` foreign
keys are created by migration `20260101000027` (TD-005), and
`20260101000000_initial/README.md` names the right folder (TD-016). Prisma
migrations only go forward; there are no down migrations. A migration that
adds a constraint or table a release may need to undo has a hand-written
rollback script in `prisma/rollbacks/` (ADR-047): today
`20260101000073_stock_floor.sql` and `20260101000074_stock_reconciliation_runs.sql`,
each tested inside a transaction that is then undone
(`integration/stock-floor.real-http.test.ts`,
`integration/stock-reconciliation.real-http.test.ts`).

## Workbook import
**Source:** the stock workbook (`AFRI-03A-08-IAM-02 - Stock Inventory1.xlsm`,
kept out of git). The importer reads the four **Main** sheets (one row per
item and location: Brought Forward, IN, OUT, Current Stock, Required Stock)
and the matching **Summary** sheets (unit price) for four categories:
Consumables, Fasteners/Slugs/Insulation, Tooling/PPE/Electrical and
Project Material. It also reads the `Project No.` and `Employees` lists.
Tools are imported from the `Tools Main` register (one row per tool or set
of identical tools; "Required Tools" is how many the store owns), with a
serial number suggested for a single tool from the end of its name.
*Unverified:* whether this workbook is the same
dataset as `07__July_2026_Report.xlsm` described in
`02-business-analysis/current-state-as-is.md`.

**Tool:** `npm run import:workbook` in `apps/backend`
(`scripts/import-workbook.ts`, logic in `src/modules/migration/`). Output
files go to `import-reports/` (git-ignored: they contain business data).

### Steps
1. **Dry run** (default; never writes to the database. With `DATABASE_URL`
   set it reads two things from it: the unit list, and the spellings of
   places the platform already knows):
   `npm run import:workbook -- --file <workbook.xlsm>`. Reads and checks
   every row and writes `workbook-dry-run-<timestamp>.md` listing what
   would be loaded and every problem, each marked BLOCKING or review.
2. **Review files.** The first dry run also writes:
   - `mapping.xlsx` — a suggested SKU (prefix CON/FSI/TPE/PRJ) and unit for
     each workbook row, and the platform location for each location
     spelling, with its type and the room it is located in (a rack's room,
     named by the storeman; a rack left without one is listed for review).
     Rows are matched by category, old Product ID, item name and
     location as written, not by row number. An item counted in packs but
     kept in m, l or kg has a **Pack size** and **Pack label** (a 5 l tin: l,
     5, tin); its counts and price are read per pack, so 1.5 tins at R92 load
     as 7.5 l at R18.40 (ADR-048). The dry run reads the spellings the
     platform already knows (`location_aliases`) and suggests each as its
     place.
   - `master-data.xlsx` — projects and recipients from the workbook lists;
     suppliers are typed in by the buyer (the workbook has none).
   The storeman and buyer correct these; later dry runs read them back and
   re-check.
   **When the workbook changes** after the mapping was made (rows inserted,
   so Product IDs move to other items), a dry run brings `mapping.xlsx` up to
   date itself (`mapping-refresh.ts`), keeping the earlier file beside it as
   `mapping-before-refresh-<timestamp>.xlsx`. It doesn't while the workbook is
   missing a sheet or an item name, or the mapping has a row it can't read, as
   those rows would look gone. A row that still matches keeps every choice,
   with one exception: an item counted in "each" that holds part of one gets
   m, l or kg when its name gives a size with a number (6000MM, 5L, 300 LNG).
   A row whose Product ID or location spelling changed keeps its SKU; a new
   row gets the next SKU; a place spelt like a mapped one apart from case,
   spaces and punctuation ("A-2", "a2") is suggested the same way, and any
   other new place is suggested as a new location to check; items with no
   location go to "To be placed", unless the mapping already says where they
   go (that decision stands). Each row it adds or changes says why in a
   **Check** column and is listed for review until a person clears the cell;
   each row it leaves out, as the workbook no longer has it, is listed in the
   dry-run report. A row repeated in the mapping itself is kept, and still
   blocks, as does a required column header (Category, Old Product ID, Item
   name, Location as written, New SKU, Unit of measure; on Locations,
   Location as written, Platform location, Type) that is missing, renamed or
   repeated; an optional one, such as Located in, is only listed for review.
   The run that refreshes never imports; the next one may.
   **Identical repeated rows** of materials (same item, place, stock figures
   and Required Stock) are counted once, keeping both Product IDs, and listed
   for review; when their prices differ, the first row's is used (or the
   repeat's, when the first has none) and the note names both, for the buyer,
   as wherever else two prices meet. Repeated
   material rows whose stock or Required Stock differ still block, as nothing
   can tell which is right. The Tools register lists each tool of one
   model on its own row, so repeated tool rows stay separate tools (review),
   whatever their figures.
3. **Apply** (once per database):
   `npm run import:workbook -- --file <workbook> --apply --database <name> --date <YYYY-MM-DD> --actor <email>`.
   Refuses unless: there are no blocking problems; `--database` matches the
   database in `DATABASE_URL`; the date is not in the future; the actor is
   an active user; no opening balances were imported before; no planned SKU
   already exists. In one database transaction it creates projects,
   recipients and suppliers (skipping existing ones), locations (reusing
   existing ones, rooms first, each in its room by the Locations page's
   rules), items, and one RECEIPT per item and location with
   `reference_type = 'OpeningBalance'`, dated `--date`, and writes an
   `IMPORT_OPENING_BALANCES` audit entry. In the same transaction it keeps
   what it learnt (ADR-048): each item's workbook Product IDs and names
   (`material_codes`), each spelling of a place it used (`location_aliases`;
   it stops if a spelling already means another place), its pack, and one
   `data_exceptions` row, OPEN, for each default of the kinds ADR-048 lists
   (negative stock taken as 0, a price missing or chosen from two, an item in
   "To be placed", a mapping row changed for the reviewer, and so on), linked
   to its item or location where known. Defaults a reviewed mapping settles
   (a new SKU for a missing or reused Product ID, repeated tool rows kept as
   separate tools) and blank Required Stock (Stock status shows it as Not
   set) get none.
4. **Reconcile** (read-only):
   `npm run import:workbook -- --file <workbook> --reconcile`. Compares, per
   category, item count, units and rand value of the posted opening
   balances with the plan built from the workbook, lists every item that
   differs, and writes `reconciliation-<timestamp>.md`.

Location cleansing follows ADR-003: each spelling is mapped to one platform
location in `mapping.xlsx` by a person; nothing is merged automatically. The
dry run only suggests a mapping (the first run for every spelling, a refresh
for a new one), and a refreshed suggestion stays marked for review until a
person clears its Check cell.

### Not yet decided (Unverified)
Cut-over date, who signs off the reconciliation, whether the workbook is
frozen after go-live, and whether history before the opening date is ever
imported. See `workbook-replacement-roadmap.md` at the repository root and
`00-governance/assumptions-register.md`.

## Evidence
- `afrinov-platform/apps/backend/prisma/migrations/*/migration.sql`
- `afrinov-platform/apps/backend/src/db/migrate.ts:6`
- `afrinov-platform/apps/backend/docker-compose.yml` — `command:` runs `prisma migrate deploy`
- `afrinov-platform/apps/backend/scripts/import-workbook.ts:1-18,95-189`
- `afrinov-platform/apps/backend/src/modules/migration/workbook-reader.ts:1-7,21-26`
- `afrinov-platform/apps/backend/src/modules/migration/mapping.ts:1-8`
- `afrinov-platform/apps/backend/src/modules/migration/mapping-refresh.ts:1-17`
- `afrinov-platform/apps/backend/src/modules/migration/workbook-analysis.ts` (repeated rows: `DUPLICATE_ROW_MERGED`)
- `afrinov-platform/apps/backend/src/modules/migration/master-data.ts:1-7`
- `afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts:1-9,55-80`
- `afrinov-platform/apps/backend/src/modules/migration/reconciliation.ts:1-8`
- `.gitignore` — `*.xlsm`, `import-reports/`
