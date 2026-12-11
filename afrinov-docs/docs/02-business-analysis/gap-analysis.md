<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-007</b></td>
<td align="center"><b><i>Gap Analysis: AS-IS vs TO-BE</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-007 updated=2026-12-11 by="Ntokozo Maselala" body=b15c46344d79 -->

# Gap Analysis: AS-IS vs TO-BE

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; rows added 2026-12-02 against 6bcf296; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control row 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

| Current (AS-IS) | Problem | Target (TO-BE) | Status in platform |
|---|---|---|---|
| `Current Stock` is a hand-typed cell | Can silently diverge from actual movement history; no way to detect or explain drift | `InventoryBalance` derived from summed `InventoryTransaction` rows | Implemented |
| Location free text (`Store`, `Stores`, `STOREROOM`, `Storeroom`, `Store room `, `store room`, ...) | Same physical place counted as multiple locations; breaks any "stock by location" report | Normalised `Location` master, migration cleansing maps variants to one canonical row | Implemented: Location master; import maps each spelling in `mapping.xlsx`, keeps it as a location alias and suggests known spellings by itself next time (ADR-048) |
| Supplier free text (`Hydroscand`, `Hydroscand `, etc. — inconsistent trailing spaces observed) | No supplier history, no way to compare suppliers, no spend visibility | `Supplier` master, transactions reference it by ID | Partly: Supplier master (add, edit, deactivate); receipts and orders reference it; quotes compared on RFQs and Procurement savings; no spend report |
| No Purchase Order concept | Ordering is informal; no visibility into what's already on order before reordering again | `PurchaseOrder` + `PurchaseOrderLine`, lifecycle tracked to receipt | Implemented, on by default (`PROCUREMENT_ENABLED`, ADR-019) |
| Five near-identical sheet families per category | Every change (new column, new report) must be repeated five times; drift between categories is inevitable | One `Material` schema with `category`, one transaction ledger, category as a filter not a fork | Implemented |
| `Required Stock` is a silent target level | Nobody is alerted; relies on someone noticing a rack looks empty | Active reorder alerting (FR-INV-007) | Implemented in product (status, re-order list); no push alerts |
| No user accounts | Anyone with the file can edit anything; `Issued By`/`Issued To` are unverified free text | Authenticated users, role-based permissions, actor recorded on every transaction | Implemented; Issued To is a Recipients list (ADR-008) |
| No audit trail | Cannot answer "who changed this and why" | Immutable transaction ledger + audit log (`07-data/audit-model.md`) | Implemented with gaps (TD-006, TD-008) |
| Tools tracked via a `Check In/Out` column, easy to leave inconsistent | Can't reliably answer "who currently has this tool" | Explicit Tool state machine (`03-domain/state-machines.md`) | Implemented (2026-10-13): check-out and check-in as ledger movements, Tools page with who has what, overdue loans; Tools register imported |
| Dashboard manually refreshed via dropdown selectors | Point-in-time snapshot, not live; requires opening the file | Live reporting views computed from the ledger | Implemented (dashboard, reports, month-end) |
| Items bought in tins and bags counted as whole units; workbook Product IDs only in free text | Half a tin refused or read as half a litre; nobody can find an item by its old code | Measured units with packs; earlier codes kept per item | Implemented (ADR-048) |
| Assumptions made while loading the workbook (negative stock as 0, the price chosen when two conflict, no place) | Silent defaults become the record | Each kept as a data exception until a person confirms or fixes it | Implemented: Data to check (ADR-048) |
| Quality file kept as loose files in OneDrive, data pack assembled by hand | No view of what is still missing before the client's pack; open NCRs don't stop a job closing | Plan, records and a generated data pack in the system | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072); pilot not started |
| A job's hours and cost against its quotation worked out by hand, if at all; timesheets on paper | Nobody sees a job going over its hours or budget until it is finished; overtime is unchecked | Budget from the quotation, crews, working days approved in the system, overtime by the owner's rules, hours and spend per job | Implemented (ADR-060); the ClickUp import deferred |
| No daily record of what each person was given to do and did | Idle time goes unseen, and the plan doesn't move with the work | A job card each morning from the plan, the worker's own timesheet, and a plan that moves with approved hours | Implemented (ADR-073); off until a start day is set |
| Office equipment (`Office Device List`) mixed into the same workbook family conceptually, but structurally different (no IN/OUT) | Blurs inventory (consumed) with fixed assets (owned, assigned, insured) | Explicitly out of scope for v1; candidate separate Asset Management module | Out of scope (not built) |

*Unverified:* the AS-IS column describes the July workbook, which is not in
the repository.

## Priority
The highest-value gap to close first is **balance-from-transactions**
(ADR-002) and **location normalisation** (ADR-003) — both are structural
problems that get worse the longer they're left, and both block reliable
reporting, which is the thing the business actually looks at day to day.
Both are now implemented, and so is tool tracking (check-out and check-in).

## Evidence
- `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-21`
- `afrinov-platform/apps/backend/prisma/schema.prisma:133-184`
- `afrinov-platform/apps/backend/src/modules/migration/mapping.ts:1-8`
- `afrinov-platform/apps/backend/src/shared/config.ts:84-86`
