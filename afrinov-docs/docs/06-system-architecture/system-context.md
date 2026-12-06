<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-010</b></td>
<td align="center"><b><i>System Context</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>06/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-010 updated=2026-12-06 by="Sbonakaliso Ngcobo" body=a59a00747bf2 -->

# System Context

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; context diagram against 6bcf296, 2026-12-02; quality control (ADR-060 to ADR-071, migrations to 96) against PR #233, 2026-12-06

```
          AFRINOV USERS (Store Controller, Technicians, Procurement, Sales,
           Project managers, Workshop Manager, Quality Engineers, Management)
          CLIENT'S PERSON (Client role: their projects' quality plans only,
           column C; every other route refused by the client fence, ADR-060)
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
                        PostgreSQL 16 (also holds uploaded files)

  Stock workbook (.xlsm) --> import:workbook CLI (one-off, see 07-data)
  Paper forms (COC, a cylinder test's release; the index for a client who asks):
      printed from Quality --> signed on paper --> scan uploaded
```

## External systems (v1)
None. This platform is self-contained, replacing the stock workbook. No
live integration exists (suppliers are contacted outside the system; no
accounting system integration). The workbook enters once, through the
command-line import; reports leave as downloaded Excel or PDF files. A
client's person signs in only to see and sign column C of their projects'
quality plans (ADR-060); the data pack reaches them as a downloaded PDF
(ADR-052).

## Future integration points
Finance (stock valuation / GL posting), a document store for scanned
delivery notes/invoices (the future Document Management context). Neither
is built.

## Evidence
- `afrinov-platform/apps/frontend/src/api/client.ts:57-68` — browser calls `/api/v1`
- `afrinov-platform/apps/backend/src/server.ts:246-278` — modules behind one server; procurement gated
- `afrinov-platform/apps/backend/scripts/import-workbook.ts:1-18`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:66-198` — exports
