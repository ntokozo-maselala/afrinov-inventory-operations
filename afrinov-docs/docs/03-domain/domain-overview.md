<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-006</b></td>
<td align="center"><b><i>Domain Overview</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-006 updated=2026-12-11 by="Ntokozo Maselala" body=4bda89abc648 -->

# Domain Overview

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; domains table against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Domains identified
| Domain | Responsibility | Backend module | Status |
|---|---|---|---|
| Procurement | Suppliers, requests for quotation, purchase orders, goods receipts, returns to suppliers | `procurement/` | Implemented; on unless `PROCUREMENT_ENABLED=false` |
| Inventory | Materials (with units, packs and earlier codes), locations (racks are locations), ledger, balances, counts, tools, write-off and issue approvals, slip confirmations, the daily stock check | `inventory/` | Implemented |
| Operations | Projects, their schedules of steps (job tracking), and recipients ("Issued To") | `operations/` | Implemented: projects are a full master record, not reference-only |
| Sales | Sales RFQs that price a job for a client, and the labour rates they use | `sales/` | Implemented; on unless `PROCUREMENT_ENABLED=false` |
| Quality | Each project's Quality Control Plan, its records (NCR, concession, technical query, COC, documents, requests for inspection, inspection reports, hydraulic cylinder tests) and the data pack | `quality/` | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072); pilot not started |
| Project Control | Each job's budget from the quotation the client ordered, crews, working days and overtime, hours and spend against the budget, capacity; each worker's job card, clock times and hours for pay | `project-control/` | Implemented (ADR-060, ADR-073); job cards off until a start day is set; not payroll |
| Reporting | Read-only reports and Excel/PDF exports; closed months | `reporting/` | Implemented |
| Identity & Access | Users, roles, permissions, sign-ins; audit log | `identity/`, `audit/` | Implemented |
| Workbook import | One-off import of the stock workbook, and what it couldn't know (Data to check) | `migration/`, `data-exceptions/` | Implemented (ADR-015, ADR-048) |
| Document Management (future) | Delivery notes, invoices, PO documents as attachments | — | **Planned**. Quality files and RFQ quote files are kept in their own modules |

## Potential future domains (not built now)
Finance, Manufacturing, Asset Management (for `Office Device List`).

## Why these boundaries
They mirror the business process observed in the spreadsheet: a
supplier-facing side (Procurement), a stock-facing side (Inventory), and a
consumption-facing side (Operations/Projects) — the same three-part shape
SAP uses across Purchasing → Materials Management → Production/Plant
Maintenance (see `05-sap-study/sap-lessons-for-afrinov.md`), scaled down to
what Afrinov needs. *Unverified:* that these match the business owner's
intent (Milestone 0 review, `14-validation/stakeholder-review.md`).

## Evidence
- `afrinov-platform/apps/backend/src/modules/` — module folders
- `afrinov-platform/apps/backend/src/server.ts:269-271` — procurement gate
- `afrinov-platform/apps/backend/src/shared/config.ts:84-86` — `PROCUREMENT_ENABLED`
