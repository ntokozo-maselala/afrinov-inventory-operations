<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-007</b></td>
<td align="center"><b><i>Stakeholder Map</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-007 updated=2026-12-14 by="Ntokozo Maselala" body=abf7f3a3b3ac -->

# Stakeholder Map

**Status:** DRAFT · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Quality, Workshop Manager and Clients rows against 6bcf296, 2026-12-02; Timekeeper, Workshop Manager and Project leads for Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14

| Stakeholder | Role today (AS-IS) | Goals | Pain points | System needs |
|---|---|---|---|---|
| Business owner ("your boss") | Sets direction, reviewed the first prototype | Wants inventory understood as a piece of a larger operational system, not a standalone app | First version modelled the spreadsheet too literally | Architecture that visibly maps to business processes; ability to validate scope before build |
| Store/inventory controller | Maintains the workbooks day to day | Accurate, fast stock lookups; less manual reconciliation | Multiple sheets per category to keep in sync; manual `Current Stock` edits drift from reality | Single source of truth; automatic balance derivation; low-stock alerts |
| Workshop floor staff (52 named in `Employees`) | Issue/receive/check out stock, recorded as `Issued By`/`Issued To` | Get material or tools quickly without paperwork friction | — | Fast issue/receive screens, usable on the shop floor |
| Project leads | Consume material against `AFRI-####` project numbers; plan who works on each step | Know what's been used and spent against their project, and whether it is within its planned hours | Project cost of materials not easily summarised today | Reporting by project number; crews, hours and spend against the budget; the project report (ADR-060) |
| Procurement/buyer (implicit — no dedicated sheet today) | Places orders with suppliers (`JHB Bolts`, `Hydroscand`, `SIEVERT`, etc.) informally | Buy the right quantity at the right time | No supplier master, no PO tracking, no visibility into what's already on order | Supplier master, PO lifecycle, goods receipt matching |
| Quality (Quality Engineers) | Keep each project's QCP, NCRs, certificates and reports as files in OneDrive's `05 - Quality` folders; assemble the data pack by hand | Every job's quality file complete before the client's pack is released | No view of what is missing; forms re-typed for each job | Plan, records and a generated data pack (ADR-049 to ADR-059) |
| Workshop Manager | Runs the workshop and its supervisors, one of whom signs column A of the plan on paper; approves each project's quality plan and the project material leaving the store | Work and material under control; plans that match the job | Approvals by paper and word of mouth | Issues to approve (ADR-043), quality plan approval (ADR-055), labour rates, working days to approve and the workshop activities (ADR-060) |
| Supervisors | Run the workshop's people on the day, under the Workshop Manager | See who is on what and who has unallocated hours | Only by asking around | Job cards, timesheets and who is busy, to read only (`SUPERVISOR`, ADR-074) |
| Timekeeper | Records each worker's day on paper today | Every day recorded, on the right step, the day it was worked | Hours re-typed and never set against the job | Until job cards start, records each day (ADR-060, ADR-073) |
| HR | Has the clocking system's record of who was in, and who is away | Hours for pay that follow the clock | — | Upload the clocking file, mark who is away, hours for pay in Excel (ADR-073) |
| Clients (external) | Receive the data pack and sign column C of the plan | A complete, signed data pack with the item | — | No sign-in; Quality uploads the copy the client signed |
| Finance (future) | Not currently integrated | Know stock value, cost of materials issued to projects | Stock value only appears as a Dashboard/Stock Summary figure with no breakdown by transaction | Stock valuation reporting (future integration point) |
| IT/Engineering (you) | Building and maintaining the system | Deliver a system that matches business intent, not just the old spreadsheet's shape | Ambiguous requirement ("study SAP") | Clear domain model and architecture docs (this set) |
| Suppliers (external) | Deliver goods against orders | Get paid, be asked for the right quantities | No formal PO issued to them today (informal ordering) | Out of scope for v1 UI access; referenced as master data only |

*Unverified:* every row is a stakeholder description pending the business
owner's review (`14-validation/stakeholder-review.md`); see
`00-governance/assumptions-register.md`.
