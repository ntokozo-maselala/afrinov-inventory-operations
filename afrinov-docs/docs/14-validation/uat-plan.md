<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-14-006</b></td>
<td align="center"><b><i>UAT Plan</i></b><br><i>Validation</i></td>
<td align="center"><sub>Last updated</sub><br><b>02/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-14-006 updated=2026-12-02 by="Ntokozo Maselala" body=26d1115f935a -->

# UAT Plan

**Status:** DRAFT · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; journeys 6 and 7 against 6bcf296, 2026-12-02

Run in staging with migrated (reconciled) data. Participants: Store
Controller and at least 2–3 workshop technicians (representative of the 52
`Employees`), a project lead, and the business owner. Scenarios: the user
journeys in `01-product/user-journeys.md`, run for real by the actual
people who will use the system day to day — not just engineering.

*Unverified / Planned:* no staging environment or UAT record exists in the
repository; the tool check-out journey can now be run on the Tools page.

Two journeys need their own set-up. Data to check (journey 6) is run by the
store controller straight after the rehearsal import, on the defaults that
import took. The quality file (journey 7) needs people beyond the store: a
Quality Engineer, who drafts the plan and signs column B, the Workshop
Manager (or the Director) to approve it,
a Workshop supervisor to sign column A, and a client representative, or a
plan already signed by the client, so that signing on paper and uploading
the signed copy are exercised end to end. Quality's own
acceptance is its pilot on two live projects alongside paper (phase 6 of
`13-project-management/roadmaps/quality-control-roadmap.md`), not yet started.
