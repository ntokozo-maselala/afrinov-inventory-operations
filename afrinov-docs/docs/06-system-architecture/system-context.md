<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-010</b></td>
<td align="center"><b><i>System Context</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-010 updated=2026-12-22 by="Ntokozo Maselala" body=767eed411f87 -->

# System Context

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; context diagram against 6bcf296, 2026-12-02; the operational connections against `74e1e685` (PR #256), 2026-12-22; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

```
          AFRINOV USERS (Store Controller, Technicians, Procurement, Sales,
           Project managers, Workshop Manager, Quality Engineers, Timekeeper,
           HR, workshop workers for their own job card, Management)
          CLIENT'S PERSON (Client role: their projects' quality plans only,
           column C; every other route refused by the client fence, ADR-061)
                              |
                       browser (React SPA)
                              |  HTTPS/JSON  /api/v1
                              v
                  AFRINOV OMS (Fastify API, one deployable)
                              |
   +-----------+-----------+--+--------+-----------+-----------+
   |           |           |           |           |           |
Procurement  Sales      Inventory  Operations   Quality    Reporting
(on unless  (with      (ledger,   (projects,  (plans,     (read-only,
 disabled)  procurement master     schedules,  records,    Excel/PDF)
             on)        data,      recipients) data pack)
                        counts)
   +-----------+-----------+--+--------+-----------+-----------+
                              |
                       Project Control (budgets, working days, overtime,
                        hours and spend; job cards, ADR-073; reads the
                        others, and sets crews, progress and the at-risk
                        flag on Operations' schedules)
                              |
                        PostgreSQL 16 (also holds uploaded files)

  Stock workbook (.xlsm) --> import:workbook CLI (one-off, see 07-data)
  Paper forms (COC, a cylinder test's release; the index for a client who asks):
      printed from Quality --> signed on paper --> scan uploaded
  Clocking system (.xlsx) --> read in HR's browser --> clock times (no live link)
  API --> Microsoft Graph (alert email to the Admins, ADR-088)
  backup service --> Azure Blob storage (encrypted copies off site, ADR-037)
  Azure availability test --> the site's /api/v1/health/ready (from outside, ADR-088)
```

## External systems (v1)
None for the business. This platform is self-contained, replacing the stock workbook. No
live business integration exists (suppliers are contacted outside the system; no
accounting system integration). The workbook enters once, through the
command-line import; reports leave as downloaded Excel or PDF files. A
client's person signs in only to see and sign column C of their projects'
quality plans (ADR-061); the data pack reaches them as a downloaded PDF
(ADR-052). For its own operation, each once set up for a production server:
the API emails alerts through Microsoft Graph when all five email settings
are given, the backup service copies off site to Azure Blob storage when
`BACKUP_REMOTE` and its access are set, and an Azure availability test,
made in Azure, watches the site from outside (`integration-architecture.md`; `12-operations/alerting.md`).

## Future integration points
Finance (stock valuation / GL posting), a document store for scanned
delivery notes/invoices (the future Document Management context). Neither
is built.

## Evidence
- `afrinov-platform/apps/frontend/src/api/client.ts:57-68` — browser calls `/api/v1`
- `afrinov-platform/apps/backend/src/server.ts:246-278` — modules behind one server; procurement gated
- `afrinov-platform/apps/backend/src/modules/project-control/job-card.routes.ts` — job cards and clock times
- `afrinov-platform/apps/frontend/src/lib/clockFile.ts` — the clocking file, read in the browser
- `afrinov-platform/apps/backend/scripts/import-workbook.ts:1-18`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:66-198` — exports
