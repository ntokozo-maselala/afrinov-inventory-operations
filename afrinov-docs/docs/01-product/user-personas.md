<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-009</b></td>
<td align="center"><b><i>User Personas</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-009 updated=2026-12-14 by="Ntokozo Maselala" body=6de27005be39 -->

# User Personas

**Status:** DRAFT · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Quality Engineer, Workshop Manager and Administrator against 6bcf296, 2026-12-02; Timekeeper and the Workshop Manager's working days against 03de161, 2026-12-03, and their job cards against PR #239, 2026-12-08; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14

## Store Controller — "Nomvula"
**Responsible for:** keeping the Main sheets/system accurate; the closest
role to today's spreadsheet owner.
**Goals:** know current stock without cross-checking sheets; trust the
number on screen; be alerted before something runs out.
**Needs:** category-agnostic stock search, low-stock dashboard, transaction
history per material, ability to record adjustments with a reason.

## Workshop Technician — "George" / "Tisetso"
**Responsible for:** taking material or tools out of stores to do the job.
**Goals:** get what's needed fast; not fill in more paperwork than
necessary.
**Needs:** a quick "issue" screen — pick material or tool, quantity, project
number (optional), done. Works on a shared terminal or tablet on the floor,
not a desktop spreadsheet.

## Procurement/Buyer (new role, not explicit today)
**Responsible for:** ordering from suppliers before stock runs out.
**Goals:** see what's running short of `Required Stock`; know what's already on order
so they don't double-order; get goods receipted quickly and accurately.
**Needs:** supplier master, PO creation, PO status tracking, receipt matching.

## Project Lead
**Responsible for:** running a client job (`AFRI-####`).
**Goals:** know what material and tools have been consumed against their
project.
**Needs:** a project-filtered movement report. *Status:* implemented (Stock
used page by project; the movement-history API filters by project).

## Administrator
**Responsible for:** users, roles, categories, locations, suppliers —
system configuration.
**Goals:** keep master data clean (this role effectively doesn't exist
today, which is how "Store", "Stores", "STOREROOM" all ended up as separate
locations).
**Needs:** master-data management screens with merge/dedupe tooling.
*Status:* master-data screens exist (Materials, Locations, Projects,
Recipients, Suppliers, Settings → Users); racks are locations. The workbook
import keeps each place's spellings and lists what it couldn't know on
**Data to check** for the store controller (ADR-048); merge/dedupe tooling
is **Planned**.

## Quality Engineer
**Responsible for:** each project's quality file: the Quality Control Plan,
the NCRs, concessions, technical queries, certificates and inspection
reports, and the data pack the client receives at the end of the job.
**Goals:** know, before the client asks, what is still missing from a job's
pack; stop a job closing with an open non-conformance; stop assembling the
pack by hand from OneDrive folders.
**Needs:** the plan drafted from the current template and printed in its
paper layout; records raised against the plan's steps with their forms and
files; forms printed to sign and their scans uploaded; a data pack generated
with its gaps listed. *Status:* implemented (`QUALITY_ENGINEER` role,
ADR-049; `04-processes/quality-control.md`).

## Workshop Manager
**Responsible for:** the workshop's work and the material it draws for
projects.
**Goals:** approve what leaves the store for a project; approve each
project's quality plan; approve each person's working day; keep the labour
rates Sales prices from.
**Needs:** Issues to approve (ADR-043), Quality → Approvals (ADR-055),
Job cards → To approve, and the workshop activities (ADR-060), the
Labour rates page, and purchase orders, which they sign standing in for the
Procurement Manager on a Stores order or for a project order's signers, at
any value (ADR-030). *Status:*
implemented; the Director stands in for project issues, quality plans and
working days.

## Supervisor
**Responsible for:** the workshop's people on the day.
**Goals:** see who is on what, who has hours with no work on them, and what was sent.
**Needs:** Job cards → Everyone, Timesheets and Who is busy, to read. Approving stays
with the Workshop Manager, and giving out work with the project's manager.
*Status:* implemented (`SUPERVISOR` role, ADR-074).

## Timekeeper
**Responsible for:** recording each worker's and contractor's working day.
**Goals:** every day recorded the day it was worked, on the right step or
activity, without re-typing paper timesheets.
**Needs:** a day sheet listing everyone with a trade and what the plan
suggests for them, a quick way to record clock times and stretches. *Status:* implemented (`TIMEKEEPER` role,
ADR-060; starts on Job cards when that is their only role, or with HR, and the start page is by role; `04-processes/project-control.md`).

## Workshop worker
**Responsible for:** the work on their job card, and their own timesheet.
**Goals:** know the day's work each morning; account for the day on a phone.
**Needs:** My week (their own days) and My job card (the planned work, a place for hours and "Is it
finished?", and the reason when one is sent back). Work, a weekend's too, comes
only from the project's manager or an Admin (ADR-074). *Status:* implemented (ADR-073), off until a start day is set;
needs an account linked to their name on Recipients.

## HR
**Responsible for:** clock times, and who is on leave, sick or absent.
**Goals:** load a day in one upload; hours for pay that follow the clock.
**Needs:** Job cards → Clock times and Timesheets, with its Excel file.
*Status:* implemented (`HR` role, ADR-073).

## Business Owner / Manager
**Responsible for:** oversight, decisions on scope and investment.
**Goals:** trust the numbers; see the operation at a glance; understand how
this system fits the rest of the business.
**Needs:** dashboard/reporting, not data entry.

*Unverified:* personas and names are illustrative, pending the business
owner's review.
