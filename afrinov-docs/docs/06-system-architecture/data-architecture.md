<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-004</b></td>
<td align="center"><b><i>Data Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-004 updated=2026-12-11 by="Ntokozo Maselala" body=87cc23f9ce63 -->

# Data Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; data classes and storage against 6bcf296, 2026-12-02; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Data classes
| Class | Examples (Prisma models) | Characteristics |
|---|---|---|
| Master data | Material (with MaterialCode), Location (with LocationAlias; racks are locations), Supplier, Project, Recipient, User, LabourRate | Changes rarely, referenced everywhere |
| Transactional data | InventoryTransaction, PurchaseOrder (+lines), GoodsReceipt (+lines), Rfq, SalesRfq, AdjustmentRequest, IssueRequest, ReceiptConfirmation, ProjectSchedule (+steps) | Created continuously; ledger rows are never updated or deleted by any endpoint |
| Quality records and documents | QualityPlan (+steps, sign-offs), QualityRecord (+events, files), DataPackIndex, DataPack | Each project's quality file (ADR-049); uploaded scans and files (PDF, JPEG, PNG up to 10 MB) and each generated pack PDF are kept **in the database**: record files in `quality_files` (a COC's or cylinder test's signed copy among them) and each pack's PDF in `data_packs`, so a plan or record list never loads them; a signed index's scan is held on its own `data_pack_indexes` row |
| Project control | ProjectBudget (+labour per trade), ProjectStepCrew, Timesheet (+entries, events), WorkActivity | A job's frozen budget and each person's working day (ADR-060); a budget's figures are superseded, never edited (only the client's order number is corrected); every step of a day that is kept is in `timesheet_events` (a draft never submitted may be discarded with its events); approved days hold the rate, split and rules they were approved under |
| Job cards | JobCard (+lines), ClockTime, ClockingPerson, Absence, ProjectStepLink | Each worker's day from the plan and what HR loads (ADR-073); an approved card posts a Timesheet. The clocking file itself is read in the browser and never sent or kept: only the names, numbers and times read from it are stored |
| Import knowledge | DataException | Written once by the workbook import; status changes, rows never deleted (ADR-048) |
| Reference data | Enums: MaterialCategory, LocationType, InventoryTransactionType, AdjustmentReasonCode, RecipientType, RoleName, the quality statuses and kinds; tables: Role, Permission, UnitOfMeasure, DataPackIndexTemplateItem (`data_pack_index_template_items`, the built-in default index, migration 82) | Small, mostly static |
| Configuration | Setting (typed key/value, catalog in `settings.service.ts`) | Edited by administrators, audited |
| Derived data | InventoryBalance; report figures (stock value, stock status, month-end, consumption) | Computed from the ledger; never a separate source of truth |
| Audit data | AuditLogEntry | Written by services; no endpoint updates or deletes it |

`InventoryBalance` is an ordinary table, not a database view. After every
stock movement the service recomputes the row for each affected
(material, location) pair as the sum of its ledger quantities and upserts
it, in the same database transaction as the movement. Reports that need
stock at a past date (month-end) rebuild it from the ledger instead of
reading this table.

## Storage
Single relational database: PostgreSQL 16 accessed through Prisma 7 (see
`07-data/database-schema.md`). Relational fits well because the domain is
fundamentally about consistent sums and referential integrity — a balance
must always equal the sum of its transactions.

Files are stored in the database, not on disk: RFQ quote files, slip
signatures and photos, and the quality module's files, signed copies and data
pack PDFs. They are therefore in every backup (ADR-037) and grow it; there is
no separate file store to back up or keep in step.

## System of record
This platform is intended to become the system of record for inventory.
The stock workbook stays authoritative until the opening balances are
imported and reconciled (`07-data/migration-strategy.md`). *Unverified:*
the cut-over date and whether the workbook will be frozen afterwards are
business decisions not recorded in the repository.

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma` — all models and enums
- `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-21` — balance recompute
- `afrinov-platform/apps/backend/src/modules/reporting/month-end.service.ts:5-9,78-79` — month-end rebuilds stock from the ledger
- `afrinov-platform/apps/backend/src/modules/settings/settings.service.ts:161-193` — settings catalog
- `afrinov-platform/apps/backend/docker-compose.yml` — `postgres:16-alpine`
