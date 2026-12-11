<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-009</b></td>
<td align="center"><b><i>Requirements Traceability Matrix</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-009 updated=2026-12-11 by="Ntokozo Maselala" body=bdb1724c9fdd -->

# Requirements Traceability Matrix

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; BR-013 and BR-015 to BR-017 against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; BR-018 against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

Paths in the Code column are under `afrinov-platform/apps/backend/src/`.
Tests are listed in `11-testing/test-traceability.md`.

| Business Req | Functional Req(s) | Primary Domain | Target Doc | API | Code | Status |
|---|---|---|---|---|---|---|
| BR-001 (current on-hand qty) | FR-INV-001, FR-INV-006, FR-REP-001 | Inventory | `03-domain/domain-model.md` | `/materials`, `/reports/current-stock` | `modules/inventory/material.service.ts`, `shared/inventory/balances.ts`, `modules/reporting/reporting.service.ts` | Implemented |
| BR-002 (why the balance is what it is) | FR-INV-006, FR-REP-002 | Inventory | `03-domain/domain-events.md` | `/inventory-transactions`, `/reports/movement-history` | `modules/inventory/inventory.service.ts` | Implemented |
| BR-003 (record goods receipt) | FR-INV-002, FR-PROC-003, FR-PROC-004 | Procurement/Inventory | `04-processes/goods-receiving.md` | `/stock-receipts`, `/goods-receipts` | `modules/inventory/stock-receipt.service.ts`, `modules/procurement/goods-receipt.service.ts` | Implemented |
| BR-004 (record issue to employee/project) | FR-INV-003 | Inventory/Operations | `04-processes/stock-issuing.md` | `/inventory-issues`, `/inventory-transactions/:id/returns`, `/inventory-transactions/:id/outcomes` | `modules/inventory/inventory.service.ts`, `consumable-outcome.service.ts` | Implemented (to a recipient) |
| BR-005 (transfer stock) | FR-INV-004 | Inventory | `04-processes/stock-transfer.md` | `/inventory-transfers` | `modules/inventory/inventory.service.ts` | Implemented |
| BR-006 (correct stock counts) | FR-INV-005 | Inventory | `04-processes/stock-adjustment.md` | `/inventory-adjustments`, `/stock-counts`, `/inventory-transactions/:id/reversal` | `modules/inventory/inventory.service.ts`, `modules/inventory/stock-count.service.ts` | Implemented |
| BR-007 (low-stock alert) | FR-INV-007 | Inventory | `04-processes/reporting-and-controls.md` | `/reports/stock-status`, `/reports/low-stock`, `/reports/reorder-list/export` | `shared/inventory/stock-status.ts` | Implemented (% bands) |
| BR-008 (tool check-out tracking) | FR-INV-008 | Inventory | `04-processes/tool-loans.md` | `POST /tools/check-out`, `/tools/check-in`, `/tools/loans/:id/due-date`, `GET /tools/loans/:id/history` | `modules/inventory/tool-loan.service.ts`, `modules/inventory/tool-loan-terms.ts` | Implemented (with due dates) |
| BR-009 (stock value / movement reporting) | FR-REP-001, FR-REP-003 | Reporting | `04-processes/reporting-and-controls.md` | `/reports/stock-value`, `/reports/month-end`, `/reports/inventory` | `modules/reporting/` | Implemented |
| BR-010 (consumption per project) | FR-REP-004 | Reporting/Operations | `04-processes/reporting-and-controls.md` | `/reports/consumption`, `/reports/project-consumption/:projectNumber` | `modules/reporting/consumption.service.ts` | Implemented |
| BR-011 (role-based restriction) | FR-SEC-002 | Identity & Access | `10-security/access-control.md` | all mutating routes | `shared/permissions.ts`, `shared/authorization.ts` | Implemented |
| BR-012 (audit trail) | FR-SEC-001, FR-SEC-003 | Identity & Access | `07-data/audit-model.md` | `/audit` | services' audit writes, `modules/audit/audit.routes.ts` | Partly (TD-006, TD-008) |
| BR-013 (supplier master) | FR-PROC-001 | Procurement | `04-processes/supplier-management.md` | `/suppliers`, `PATCH /suppliers/:id` | `modules/procurement/procurement.service.ts` | Implemented (TD-013 resolved) |
| BR-014 (PO lifecycle) | FR-PROC-002, FR-PROC-003 | Procurement | `04-processes/purchase-order-lifecycle.md` | `/purchase-orders` | `modules/procurement/procurement.service.ts` | Implemented, on by default (ADR-019) |
| BR-015 (project quality file) | FR-QC-001 to FR-QC-004 | Quality | `04-processes/quality-control.md` | `/quality-plans`, `/projects/:projectNumber/quality-records`, `/quality-records`, `/data-pack-indexes`, `/data-packs` | `modules/quality/` | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072); pilot not started |
| BR-016 (what the workbook knew) | FR-MIG-001, FR-MIG-002 | Inventory / workbook import | `07-data/migration-strategy.md` | `/materials` (pack), `/data-exceptions` | `modules/migration/`, `modules/data-exceptions/` | Implemented (ADR-048) |
| BR-017 (job tracking) | FR-OPS-001 | Operations | `13-project-management/roadmaps/project-tracking-roadmap.md` | `/projects/:projectNumber/schedules`, `/project-schedules`, `/project-board` | `modules/operations/project-schedule.service.ts` | Implemented (ADR-032); ClickUp not yet retired |
| BR-018 (project control) | FR-PC-001 to FR-PC-007 | Project Control | `04-processes/project-control.md` | `/sales-rfqs/:id/accept-budget`, `/projects/:projectNumber/budget`, `/project-steps/:id/crew`, `/project-schedules/:id/at-risk`, `/timesheets`, `/projects/:projectNumber/control`, `/project-control/overview`, `/capacity`, `/overtime` | `modules/project-control/`; crews and the at-risk flag in `modules/operations/project-schedule.service.ts` | Implemented (ADR-060); ClickUp import deferred |
| BR-019 (job cards) | FR-JC-001 to FR-JC-008 | Project Control | `04-processes/project-control.md` | `/job-cards`, `/clock-times`, `/clocking-people`, `/absences`, `/project-schedules/:id/delays`, `/project-steps/:id/rework` | `modules/project-control/job-card.*.ts`; the plan in `modules/operations/schedule-plan.service.ts` | Implemented (ADR-073); off until a start day is set |

Downstream: each Functional Requirement maps to an API endpoint
(`08-api/resource-model.md`), a UI page (`09-frontend/page-inventory.md`),
and automated tests (`11-testing/test-traceability.md`).

## Evidence
- The files and routes named in the table, at commit 4e6d76f; the rows for
  BR-013 and BR-015 to BR-017 at 6bcf296; BR-015's status through ADR-072 at
  PR #233 (2026-12-06), against `afrinov-platform/apps/backend/src/modules/quality/`
  and the tests listed for BR-015 in `11-testing/test-traceability.md`; BR-018 at 03de161; BR-019 at 03c6d0a.
