<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-003</b></td>
<td align="center"><b><i>Business Requirements</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-003 updated=2026-12-11 by="Ntokozo Maselala" body=962536dc4f7c -->

# Business Requirements

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; BR-004, BR-013 and BR-015 to BR-017 against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; BR-018 against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

Written in business language, independent of implementation.

**BR-001** The organisation must be able to determine the current on-hand
quantity of any material, at any location, at any time.
*Status:* Implemented — balances per material and location (`/reports/current-stock`, Stock page).

**BR-002** The organisation must be able to determine why a current
quantity is what it is (full movement history), not just what it is.
*Status:* Implemented — the ledger with actor, time, type and reference (`/inventory-transactions`, Movements page).

**BR-003** The organisation must be able to record the receipt of purchased
goods against a supplier, with a reference to the supplier's delivery or
invoice document.
*Status:* Implemented — counter receipts with supplier and delivery/invoice number; PO receipts when procurement is on.

**BR-004** The organisation must be able to record material or tools issued
to an employee, optionally against a client project.
*Status:* Implemented — issued to a recipient (a worker, machine, site or contractor; ADR-008), optionally against a project; project material only on the Workshop Manager's approval (ADR-043); the person collecting confirms the slip (ADR-034). Tools are lent, not issued (BR-008).

**BR-005** The organisation must be able to transfer stock between
locations without it appearing as a loss or gain.
*Status:* Implemented — linked transfer pair.

**BR-006** The organisation must be able to correct stock counts (damage,
loss, count variance) with a recorded reason.
*Status:* Implemented — adjustments with a reason code; stock counts; reversals.

**BR-007** The organisation must be alerted when a material's stock falls
below its required threshold.
*Status:* Implemented as in-product status (URGENT/WARNING) and a re-order list; no push notifications.

**BR-008** The organisation must be able to track which tools are currently
checked out, and to whom.
*Status:* Implemented — Tools page and `/tools` check-out/check-in (`04-processes/tool-loans.md`).

**BR-009** The organisation must be able to report stock value and
movement, per category and overall.
*Status:* Implemented — stock value per category, month-end report, movement history.

**BR-010** The organisation must be able to report material and tool
consumption per client project.
*Status:* Implemented — stock used by project and project-consumption report.

**BR-011** The organisation must restrict who can perform which stock
operations (issue vs. adjust vs. approve a purchase order).
*Status:* Implemented — role-based permissions checked on the server.

**BR-012** The organisation must retain a complete, unalterable audit trail
of who changed inventory data and when.
*Status:* Partly implemented — the ledger is append-only; the audit log misses some actions and is not protected at database level (TD-006, TD-008).

**BR-013** The organisation must be able to manage a list of approved
suppliers rather than re-typing supplier names per transaction.
*Status:* Implemented — create, edit, deactivate and reactivate suppliers (TD-013 resolved).

**BR-014** The organisation must be able to track purchase orders from
creation through to receipt.
*Status:* Implemented; on by default, behind `PROCUREMENT_ENABLED` (ADR-019).

**BR-015** The organisation must be able to keep each project's quality file:
what is checked at each step of the job, the evidence that each check was
done, the non-conformances and how they were closed, and the data pack the
client receives.
*Status:* Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072): the Quality Control Plan, quality
records and the generated data pack (`04-processes/quality-control.md`); the
pilot on live projects has not started.

**BR-016** The organisation must not lose what its stock workbook knew when it
moves off it: the codes people know items by, how places were spelled, items
bought and counted in packs, and the assumptions made while loading it that
someone must then check.
*Status:* Implemented (ADR-048): item codes, location aliases, packs on items,
and data exceptions worked through on Data to check.

**BR-017** The organisation must be able to plan and follow each client job's
steps and dates, replacing ClickUp and the projects tracking workbook.
*Status:* Implemented (ADR-032): schedules of steps, the project page and the
Project board; the move off ClickUp (Phase 5) has not started.

**BR-018** The organisation must be able to measure each client job against
what it was sold for: the hours and cost the quotation allowed against the
hours worked and the money spent, who worked on it and when, and the overtime
it took, with the workshop's load to judge whether another job fits.
*Status:* Implemented (ADR-060): a project's budget from the quotation the
client ordered, crews, working days recorded and approved, overtime by the
owner's rules, the Project control overview, the project report and Capacity.
It is not payroll; the ClickUp import waits for a token or an export.

**BR-019** The organisation must be able to tell each worker what to do each
working day from the plan, have them account for that day, and see idle time and
the plan's progress from what was done (the Director, 7 Dec 2026).
*Status:* Implemented (ADR-073): job cards, their timesheets, clock times from
HR, hours for pay, and steps that wait for others. Off until the start day is
set in Settings → Projects.

Implementation status is traced to code and tests in
`requirements-traceability-matrix.md` and `11-testing/test-traceability.md`.
*Unverified:* the requirements themselves are pending the business owner's
Milestone 0 review.
