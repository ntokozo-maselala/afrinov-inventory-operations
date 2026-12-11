<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-001</b></td>
<td align="center"><b><i>Business Capability Map</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-001 updated=2026-12-11 by="Ntokozo Maselala" body=1d60ed0d8e87 -->

# Business Capability Map

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; map and statuses against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; the Project Control row against PR #234, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

```
                              AFRINOV OPERATIONS
                                      |
     +--------------+-----------+-----+--------+--------------+
     |              |           |              |              |
   SALES       PROCUREMENT   INVENTORY     OPERATIONS      QUALITY
     |              |           |              |              |
  Sales RFQs    Supplier mgmt Material master Projects     Quality plan
  Labour rates  RFQs          Location mgmt   Job tracking Quality records
                Purchase      Stock balances  Workshop     Data pack
                 orders       Stock movements  consumption
                Goods receipt Tool check-out/in
                              Reorder alerts
                              Data to check
     |              |           |              |              |
     +--------------+-----------+-----+--------+--------------+
                                      |
                                  REPORTING
                                      |
                                  MANAGEMENT
```

## Capability classification
| Capability | Class | v1? | Implementation status |
|---|---|---|---|
| Material master management | Core | Yes | Implemented |
| Location master management | Core | Yes | Implemented (no merge tooling) |
| Supplier master management | Core | Yes | Implemented (add, edit, deactivate) |
| Requests for quotation | Core | Yes | Implemented (`13-project-management/roadmaps/rfq-roadmap.md`) |
| Purchase order management | Core | Yes | Implemented, on by default (ADR-019) |
| Goods receipt | Core | Yes | Implemented |
| Stock issue | Core | Yes | Implemented |
| Stock transfer | Core | Yes | Implemented |
| Stock adjustment | Core | Yes | Implemented (plus stock counts, reversals) |
| Tool check-out/in | Core (category-specific) | Yes | Implemented (`04-processes/tool-loans.md`) |
| Reorder alerting | Supporting | Yes | Implemented (in-product) |
| Reporting & analytics | Supporting | Yes | Implemented |
| Project consumption reference | Supporting | Yes | Implemented (projects are a full master) |
| User/role administration | Supporting | Yes | Implemented (roles fixed in code) |
| Workbook import and its data checks | Supporting | Yes | Implemented: dry run, mapping refresh, opening balances; item codes, location aliases, packs and Data to check (ADR-048) |
| Quality control (plan, records, data pack) | Core (workshop) | Yes | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072, `04-processes/quality-control.md`); pilot not started |
| Sales pricing (Sales RFQs, labour rates, quotations) | Supporting | Yes | Implemented, with procurement on |
| Document management | Supporting | Future | Not built (quality files and RFQ quote files are kept by their own modules) |
| Fixed asset / office equipment register | Strategic (adjacent) | Future | Not built |
| Scrap sales tracking | Strategic (adjacent) | Future | Not built |
| Finance/GL integration | Strategic | Future | Not built |
| Job tracking (schedules, steps, chart, board of open jobs) | Supporting | Yes | Implemented, phases 0 to 4 (ADR-032, `13-project-management/roadmaps/project-tracking-roadmap.md`); moving off ClickUp not started |
| Project Control (budgets, crews, timesheets and overtime, capacity, project report) | Supporting | Yes | Implemented (ADR-060, `13-project-management/roadmaps/project-control-roadmap.md`); the ClickUp import waits for a token or export |
| Job cards (daily work from the plan, own timesheet, clock times, hours for pay) | Supporting | Yes | Implemented (ADR-073, `04-processes/project-control.md`); off until a start day is set |
| Step dependencies (what must finish first) | Supporting | Yes | Implemented (ADR-073) |
| Milestones, resource levelling | External / not this system | Future or never | Not built (ADR-060) |
| Payroll/HR | External | Never (this system) | Not built |

Status per `03-domain/business-transactions.md` and
`02-business-analysis/requirements-traceability-matrix.md`. Recipients
("Issued To", ADR-008), racks and month-end reporting are implemented
capabilities not listed in the map above.
