<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-07-001</b></td>
<td align="center"><b><i>Audit Model</i></b><br><i>Data Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>31/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-07-001 updated=2026-12-31 by="Sbonakaliso Ngcobo" body=783c62377c39 -->

# Audit Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Suppliers, Import, Data to check and Quality rows against 6bcf296, 2026-12-02; Project Control rows against 03de161, 2026-12-03, and the Labour rates row against bddf4d8 (PR #235), 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; work joining job cards already out against PR #243, 2026-12-14; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09; sending a purchase order back (ADR-095, migration 127) against PR #281, 2026-12-31

Two records answer "who changed what, when":

1. **The stock ledger** (`inventory_transactions`). Every stock movement is
   a row with `actor_id` (the signed-in user), `posted_at`, type, signed
   quantity and a reference. Rows are never updated or deleted by any
   endpoint; mistakes are corrected by a reversal row pointing at the
   original through `reverses_id` (ADR-005). For stock, the ledger is the
   audit trail.
2. **The audit log** (`audit_log_entries`). A row per audited action:
   `actor_id`, `action`, `entity_type`, `entity_id`, optional `before` and
   `after` JSON, `created_at`.

## What writes an audit entry
| Area | Actions (`action` value) |
|---|---|
| Users | CREATE, UPDATE (name, active, roles; before and after) |
| Materials | CREATE (also via POST /stock-items before ADR-039), UPDATE (a unit cost change also writes `material_cost_changes`, with its reason), ACTIVATE / DEACTIVATE (with the reason; before ADR-033 a status change was an UPDATE) |
| Locations | CREATE, UPDATE, ACTIVATE / DEACTIVATE, DELETE |
| Racks | CREATE, UPDATE, ARCHIVE (until Phase 3.2 retired the Racks page); MOVE_TO_LOCATION and DISCARD by racks to locations, each carrying the rack's full record |
| Projects | CREATE, UPDATE, ARCHIVE |
| Recipients | CREATE, UPDATE |
| Suppliers | CREATE, UPDATE |
| Purchase orders | UPDATE, PO_SUBMIT, PO_SUBMIT_AUTO_APPROVE, PO_APPROVE, PO_SEND_BACK, PO_RECEIVE, PO_CANCEL, PO_CLOSE |
| Stock | RECEIVE_STOCK (counter receipt), STOCK_COUNT, RETURN, REVERSE, CONSUMABLE_OUTCOME, CONSUMABLE_OUTCOME_WITHDRAW (entity: the issue) |
| Import | IMPORT_OPENING_BALANCES (entity `WorkbookImport`; the item codes, location aliases and data exceptions it writes are in the same transaction, ADR-048) |
| Data to check | UPDATE on `DataException` (confirmed or fixed, with the note; once) |
| Quality plans | CREATE, UPDATE, DISCARD, APPROVE, SEND_BACK, REVISE, SIGN and UNSIGN (a step's column given or taken back) (entity `QualityPlan`, ADR-049, ADR-055, ADR-061) |
| Quality records | Each step of a record, as its own history row in `quality_record_events` (only added) and an audit entry on `QualityRecord`: RAISE, ISSUE (a COC), FILE (a document), REQUEST (a request for inspection), PREPARE (an inspection report or a cylinder test), EDIT, the actions (CORRECT, CLOSE, APPROVE, REJECT, ANSWER, WITHDRAW; MEASURE, SUBMIT, REVIEW and SEND_BACK of a report or test), FILE_UNDER (an index item), ADD_FILE, ADD_SIGNED_COPY, RELEASED (a cylinder test's signed release) and REMOVE_FILE; an NCR closed as not effective or the originator not satisfied is NOT_EFFECTIVE or NOT_SATISFIED (ADR-051). What one record does to another is on the other: NCR_RAISED on a report or test for each NCR it raises, RETEST_FAILED on an NCR when its item fails a retest (ADR-072), REPORT_PREPARED, REPORT_CLOSED, INSPECTED and REOPENED on a request for inspection (ADR-063, ADR-065) |
| Data pack index and pack | CREATE, UPDATE, REVISE, SIGN_OFF (Afrinov Quality's sign-off, which signs it, ADR-077), SIGN (its stamped scan uploaded) on `DataPackIndex`, and, from before ADR-077, TAKE_BACK, SEND_BACK and SIGN with `signOffsReplaced` (ADR-071); GENERATE and APPROVE on `DataPack` (ADR-052, ADR-053) |
| Project budgets | PROJECT_BUDGET_ACCEPT (its cost by kind, revenue and hours per trade, and the reason when it supersedes one) and PROJECT_BUDGET_ORDER_REF on `ProjectBudget` (ADR-060). `GET /audit` hides these from anyone without `view:project_budget`, as it hides Sales RFQs without `view:sales_rfq` |
| Crews and at risk | STEP_CREW (the crew before and after), AT_RISK and AT_RISK_CLEARED on the schedule (ADR-060); DAY_OFF_WORK, weekend or closed-day work given out, before and after (ADR-074) |
| Working days | TIMESHEET_DISCARD on `Timesheet` (ADR-060): a draft never submitted, deleted, keeps its last state here, without rates or costs. A day's other steps are not audit actions: they are rows of its own history table, `timesheet_events`, whose kinds are RECORDED, CHANGED, SUBMITTED, RETURNED, APPROVED and REOPENED, each with a snapshot (rates and costs shown only with `view:project_budget`). Those rows are only added, except that discarding a draft deletes them with it (cascade) |
| Workshop activities | CREATE and UPDATE on `WorkActivity` (ADR-060) |
| Job cards | JOB_CARD_STARTED (a day off, until ADR-074), JOB_CARD_WORK_PLANNED (work joining a card already out), JOB_CARD_SAVED, JOB_CARD_SENT, JOB_CARD_TAKEN_BACK, JOB_CARD_APPROVED, JOB_CARD_RETURNED (`byClockTimes` when HR's clock times sent it back) and JOB_CARD_REOPENED on `JobCard` (ADR-073). A card issued, or closed at its cut-off, by the system is not audited |
| Clock times and absences | CLOCK_TIMES, ABSENCE and ABSENCE_CLEARED on `Recipient`; CLOCKING_PERSON on `ClockingPerson` (ADR-073) |
| Rework | STEP_REWORK on the schedule (ADR-073) |
| Labour rates | CREATE and UPDATE on `LabourRate`, holding the hourly rate. `GET /audit` hides them from anyone who may not read the rates (`manage:labour_rates` or `view:sales_rfq`) |
| Settings | SETTING_UPDATE, SETTING_BULK_UPDATE, SETTING_RESET (one section; `after.section`). Switching off a two-person check keeps `after.reason` (ADR-039) |

**Not written to the audit log** (the ledger row still records the actor
where stock moves): stock issues, transfers, adjustments, purchase-order
creation, goods-receipt creation and posting, and logins. Sign-ins, failed and
throttled attempts and sign-outs go on their own log, `sign_in_events`, kept
12 months and shown to Admins on Settings → Security (ADR-039). Several services
(for example materials, users, suppliers, locations) write the audit entry
as a separate statement after the change, not inside the same database
transaction, so a failure between the two can leave a change unaudited
(TD-008).

## Reading the audit log
`GET /api/v1/audit` (permission `view:audit_log`, held only by ADMIN),
filterable by `entityType` and `entityId`, newest first, `limit` 1–500
(default 100). The Settings → History page reads the settings entries.
Purchase-order history is also served at
`GET /api/v1/purchase-orders/:id/history` (permission
`view:purchase_order`).

## Immutability
No endpoint updates or deletes audit entries or ledger rows. This is an
application convention: there are no database grants, triggers or row
rules preventing UPDATE/DELETE (TD-006). `audit_log_entries.actor_id` has
no foreign key to `users`.

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma:414-459,518-531`
- `afrinov-platform/apps/backend/src/modules/audit/audit.routes.ts:11-37`
- `afrinov-platform/apps/backend/src/shared/permissions.ts:30,42-45` — `view:audit_log` only via ADMIN's full list
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:268-276,415-423` — REVERSE, RETURN
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:289-364,434-536` — issue, transfer, adjust write no audit entry
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:105-113`, `afrinov-platform/apps/backend/src/modules/inventory/stock-count.service.ts:101-109`
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.service.ts:138-167,186-195,220-248` — create (none), update, submit
- `afrinov-platform/apps/backend/src/modules/identity/identity.service.ts:87-95,115-149` — audit after the transaction
- `afrinov-platform/apps/frontend/src/pages/SettingsSections.tsx` — `GET /audit?entityType=Setting&limit=100`
- `afrinov-platform/apps/backend/prisma/migrations/` — no GRANT or REVOKE statements, and no trigger that protects the audit log or ledger (migration 87's constraint triggers keep quality records on their own project)
- `afrinov-platform/apps/backend/src/modules/project-control/*.service.ts`, `afrinov-platform/apps/backend/src/modules/audit/audit.routes.ts` (the `ProjectBudget` guard)
- `afrinov-platform/apps/backend/src/modules/quality/*.service.ts`, `afrinov-platform/apps/backend/src/modules/data-exceptions/data-exception.service.ts`, `afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts`
