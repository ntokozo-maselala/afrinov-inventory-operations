<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-14-006</b></td>
<td align="center"><b><i>UAT Plan</i></b><br><i>Validation</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-14-006 updated=2026-12-11 by="Ntokozo Maselala" body=ad603042ff95 -->

# UAT Plan

**Status:** DRAFT · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; journeys 6 and 7 against 6bcf296, 2026-12-02; journey 8 against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

Run in staging with migrated (reconciled) data. Participants: Store
Controller and at least 2–3 workshop technicians (representative of the 52
`Employees`), a project lead, and the business owner. Scenarios: the user
journeys in `01-product/user-journeys.md`, run for real by the actual
people who will use the system day to day — not just engineering.

*Unverified / Planned:* no staging environment or UAT record exists in the
repository; the tool check-out journey can now be run on the Tools page.

Three journeys need their own set-up. Data to check (journey 6) is run by the
store controller straight after the rehearsal import, on the defaults that
import took. The quality file (journey 7) needs people beyond the store: a
Quality Engineer, who drafts the plan and signs column B, the Workshop
Manager (or the Director) to approve it,
a Workshop supervisor to sign column A, and a client representative, or a
plan already signed by the client, so that signing on paper and uploading
the signed copy are exercised end to end. Quality's own
acceptance is its pilot on two live projects alongside paper (phase 6 of
`13-project-management/roadmaps/quality-control-roadmap.md`), not yet started.

A job measured against its quotation (journey 8, Project Control, ADR-060)
needs Sales to accept a real quotation as the budget, the project's manager
to plan crews, the timekeeper to record a week of real working days (with
some overtime, a Saturday and, if one falls in the week, a public holiday),
and the Workshop Manager to approve them, with the Director approving a day
the Workshop Manager recorded. Accept it when the hours and overtime on the
project page, the report and the overtime report agree with the paper
timesheets for that week, and a store controller who is not that project's
manager sees no rand.

Journey 8's job cards (ADR-073) also need a test day set as the start in Settings → Projects, a
plan with linked steps, two or three workers with linked accounts filling in
their own on their phones, HR uploading that day's clocking file, and the
Workshop Manager approving one and sending one back. Accept it when the plan's
progress and the hours for pay agree with what the workers did and HR's own
summary, and a card left unsent closes at zero at its cut-off.
