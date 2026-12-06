<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-11-008</b></td>
<td align="center"><b><i>Test Traceability</i></b><br><i>Testing</i></td>
<td align="center"><sub>Last updated</sub><br><b>06/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-11-008 updated=2026-12-06 by="Sbonakaliso Ngcobo" body=7af738b3140e -->

# Test Traceability

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; BR-008 and BR-015 to BR-017 against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; BR-018 against 03de161, 2026-12-03

Requirement → code → tests that exist today. Paths are under
`afrinov-platform/apps/backend/` unless they start with `frontend/`.
"Status" is the implementation status, not a sign-off.

| Business Req | Functional Req | Code | Tests | Status |
|---|---|---|---|---|
| BR-001 | FR-INV-001, FR-INV-006 | `src/modules/inventory/material.service.ts`, `src/shared/inventory/balances.ts` | `src/modules/inventory/balances.test.ts`, `src/modules/inventory/stock-item.service.test.ts`, integration `ledgerAndBalance` checks | Implemented |
| BR-002 | FR-REP-002 | `src/modules/inventory/inventory.service.ts` (`queryHistory`), `src/modules/reporting/reporting.service.ts` | `integration/inventory.real-http.test.ts` (history newest first) | Implemented |
| BR-003 | FR-INV-002, FR-PROC-003/004 | `src/modules/inventory/stock-receipt.service.ts`, `src/modules/procurement/goods-receipt.service.ts` | `src/modules/inventory/stock-receipt.service.test.ts`, `src/modules/procurement/goods-receipt.service.test.ts`, `integration/stock-receipts.real-http.test.ts`, `integration/procurement.real-http.test.ts`, `frontend/src/pages/ReceiveStock.test.tsx` | Implemented |
| BR-004 | FR-INV-003 | `src/modules/inventory/inventory.service.ts` (`issue`, `returnToStock`) | `src/modules/inventory/inventory.service.test.ts`, `src/modules/inventory/inventory.routes.test.ts`, `integration/inventory.real-http.test.ts`, `integration/returns.real-http.test.ts`, `src/modules/inventory/consumable-outcome.service.test.ts`, `integration/consumable-outcomes.real-http.test.ts`, `frontend/src/components/TransactionDrawer.test.tsx`, `frontend/src/pages/IssueStock.test.tsx` | Implemented |
| BR-005 | FR-INV-004 | `inventory.service.ts` (`transfer`) | `integration/inventory.real-http.test.ts` (two linked legs) | Implemented |
| BR-006 | FR-INV-005 | `inventory.service.ts` (`adjust`), `src/modules/inventory/stock-count.service.ts` | `src/modules/inventory/inventory.routes.test.ts`, `integration/stock-counts.real-http.test.ts`, `frontend/src/pages/StockCount.test.tsx` | Implemented |
| BR-007 | FR-INV-007 | `src/shared/inventory/stock-status.ts`, `src/modules/reporting/reporting.service.ts` | `src/shared/inventory/stock-status.test.ts`, `src/modules/reporting/reorder-export.test.ts`, `integration/reorder-list.real-http.test.ts`, `frontend/src/pages/StockStatus.test.tsx` | Implemented (as % bands) |
| BR-008 | FR-INV-008 | `src/modules/inventory/tool-loan.service.ts`, `tool-loan-terms.ts`, `tool-repair.service.ts` | `src/modules/inventory/tool-loan.service.test.ts`, `src/modules/inventory/tool-loan-terms.test.ts`, `integration/tool-loans.real-http.test.ts`, `frontend/src/pages/Tools.test.tsx` | Implemented |
| BR-009 | FR-REP-001, FR-REP-003 | `reporting.service.ts` (`currentStock`, `stockValue`), `src/modules/reporting/month-end.service.ts`, `frontend/src/pages/Stock.tsx` | `src/modules/reporting/reporting.service.test.ts`, `src/modules/reporting/month-end.test.ts`, `integration/month-end.real-http.test.ts`, `frontend/src/pages/Stock.test.tsx` (current-stock table and Required header) | Implemented |
| BR-010 | FR-REP-004 | `src/modules/reporting/consumption.service.ts`, `reporting.service.ts` (`projectConsumption`) | `src/modules/reporting/consumption.test.ts`, `integration/consumption.real-http.test.ts`, `frontend/src/pages/Consumption.test.tsx` | Implemented |
| BR-011 | FR-SEC-002 | `src/shared/permissions.ts`, `src/shared/authorization.ts` | `src/shared/permissions.test.ts`, `src/shared/authorization.test.ts`, `integration/inventory.real-http.test.ts` (read-only user) | Implemented |
| BR-012 | FR-SEC-001, FR-SEC-003 | `src/server.ts` (`authenticate`), services' audit writes | `src/security.regression.test.ts`, `integration/auth.real-http.test.ts` | Partly implemented (audit gaps, TD-008) |
| BR-013 | FR-PROC-001 | `src/modules/procurement/procurement.service.ts` (`SupplierService`) | `src/server.procurement.test.ts` (route stays registered when procurement is off); `src/modules/procurement/supplier.service.test.ts` (template fields, duplicate name and vendor code, update) | Create and update (`PATCH /suppliers/:id`) |
| BR-014 | FR-PROC-002/003 | `procurement.service.ts`, `goods-receipt.service.ts` | `src/modules/procurement/procurement.service.test.ts`, `integration/procurement.real-http.test.ts` | Implemented (on by default, behind `PROCUREMENT_ENABLED`) |
| BR-015 | FR-QC-001 to FR-QC-004 | `src/modules/quality/` | `src/modules/quality/data-pack-index.service.test.ts`, `integration/quality-plans.real-http.test.ts`, `integration/quality-records.real-http.test.ts`, `integration/quality-forms.real-http.test.ts`, `integration/data-pack-index.real-http.test.ts`, `integration/data-packs.real-http.test.ts` (each also runs its migrations' rollbacks), `frontend/src/pages/Quality.test.tsx`, `frontend/src/pages/QualityRecords.test.tsx`, `frontend/src/pages/DataPack.test.tsx`; since ADR-061: `src/modules/quality/quality-sign-offs.test.ts`, `src/modules/quality/concession-approvals.test.ts`, `src/modules/quality/inspection-readings.test.ts`, `src/modules/quality/cylinder-test.test.ts`, `src/modules/quality/calendar-date.test.ts`, `src/test-support/pdf-text.test.ts`, `integration/inspection-requests.real-http.test.ts`, `integration/inspection-readings.real-http.test.ts`, `integration/cylinder-tests.real-http.test.ts`, `frontend/src/lib/inspection.test.ts`, `frontend/src/lib/cylinderTest.test.ts` | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072) |
| BR-016 | FR-MIG-001, FR-MIG-002 | `src/modules/migration/`, `src/modules/data-exceptions/` | `src/modules/migration/workbook-memory.test.ts`, `src/modules/migration/mapping-refresh.test.ts`, `integration/workbook-memory.real-http.test.ts`, `integration/opening-balances.real-http.test.ts`, `integration/data-exceptions.real-http.test.ts`, `frontend/src/lib/packs.test.ts`, `frontend/src/components/MaterialForm.test.tsx`, `frontend/src/pages/DataToCheck.test.tsx` | Implemented (ADR-048) |
| BR-017 | FR-OPS-001 | `src/modules/operations/project-schedule.service.ts`, `project-schedule.rules.ts` | `src/modules/operations/project-schedule.rules.test.ts`, `integration/project-schedules.real-http.test.ts`, `frontend/src/pages/ProjectDetail.test.tsx`, `frontend/src/pages/ProjectBoard.test.tsx` | Implemented (ADR-032) |
| BR-018 | FR-PC-001 to FR-PC-007 | `src/modules/project-control/`, `operations/project-schedule.service.ts` (crews, at risk) | `src/modules/project-control/time-rules.test.ts` (the overtime split, pricing and flags), `src/modules/operations/project.service.test.ts` (closing while a day waits), `src/modules/audit/audit.routes.test.ts` (budget entries hidden), `integration/project-control.real-http.test.ts` (budget, crews, working days, overtime, who decides, rights per role, capacity, closing, the review fixes, and the rollbacks of migrations 89 and 90), `frontend/src/lib/projectControl.test.ts`, `frontend/src/lib/projectReportExport.test.ts`, `frontend/src/pages/Timesheets.test.tsx`, `frontend/src/pages/ProjectDetail.test.tsx`, `frontend/src/pages/ProjectBoard.test.tsx`, `frontend/src/hooks/useSettings.test.ts`, `frontend/src/pages/Login.test.tsx` and `frontend/src/App.landing.test.tsx` (the Timekeeper lands on Timesheets) | Implemented (ADR-060) |

Update as each requirement is implemented and tested — this table links
`02-business-analysis/business-requirements.md` to the actual test suite.

## Evidence
- The files named in the table (all exist at commit 4e6d76f; those of BR-008 and BR-015 to BR-017 at 6bcf296; those BR-015 lists "since ADR-061" at PR #233, 2026-12-06; those of BR-018 at 03de161).
