<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-13-020</b></td>
<td align="center"><b><i>Project Control Roadmap</i></b><br><i>Roadmap</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-13-020 updated=2026-12-11 by="Ntokozo Maselala" body=a4fd1d2534b9 -->

# Project Control Roadmap

**Status:** IN REVIEW · **Owner:** Engineering · **Last verified against code:** `feature/project-control`, 2026-12-02; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

What the projects meeting of 25 November 2026 asked for, and what was built
on 2 December 2026 on the owner's order and answers (ADR-060). The process is
[Process: Project Control](../../04-processes/project-control.md); schedules,
baselines and the board come from the
[Project Tracking Roadmap](project-tracking-roadmap.md) (ADR-032).

## Sources

| Source | What it is | Authority |
|---|---|---|
| Projects meeting, 25 Nov 2026 (transcript) | What the projects team asked for | Business need |
| AFR-PM-REQ-001 v1.0 | Requirements pack written from the transcript without the code | Read against the code; FR-005, RULE-003 and AC-005 void (a misheard "Gantt chart") |
| Project Control page (claude.ai artifact, checked at a778414 and 65875bf) | Fit-gap, figure definitions, proposed records, P0–P6, D1–D12 | Engineering's proposal |
| Project Control tour (MP4, 2 Dec 2026, 7:58) | Narrated walk-through of the prototype | Same proposal, shown |
| Owner's answers, 2 Dec 2026 | Timesheets, overtime, D1–D12, dependencies | Decides where the others disagree |

## Phases

| Phase | What | Status |
|---|---|---|
| P0 | ADR-060 amending ADR-032; scope documents | Done |
| P1 | A project's budget from the accepted Sales RFQ; budget against spend; `view:project_budget` | Built |
| P2 | A trade on each worker; crews with planned hours on steps | Built |
| P3 | Timesheets: recorded, submitted, approved, sent back, reopened; overtime split and priced | Built (replaces the crew sheet of D4) |
| P4 | Monthly capacity by person and trade; "can we take this job?" | Built |
| P5 | Project report (screen, Excel, PDF), at-risk flag, hours and budget columns on the board, Project control overview | Built |
| P6 | Moving off ClickUp: cut-over and import | Not started: the import waits for a ClickUp token or export (D7) |
| P7 | Job cards from the plan, with the timesheet beside them; step dependencies; clock times and hours for pay (ADR-073, asked for by the Director on 7 Dec 2026) | Built and merged (PR #239). Job cards are off until `projects.jobCardsFrom` is set; step dependencies work without it |

## Requirements and where they are met

Verification: **IT** `integration/project-control.real-http.test.ts` (real HTTP, real PostgreSQL),
**UT** a unit test (named), **FE** a frontend test (named), **R** read in review only.

| ID | Requirement | Source | Implementation | Verified by |
|---|---|---|---|---|
| PC-BUD-01 | The approved quotation the client takes becomes the project's budget, frozen | Meeting; D1 | `budget.service.ts` `accept`; `POST /sales-rfqs/:id/accept-budget` | IT "freezes the approved quotation…" |
| PC-BUD-02 | Budget at cost excl. VAT and markup; revenue is the quotation total | D2 | `labourCost…revenueExVat` columns | IT (74 900 cost, 104 260 revenue) |
| PC-BUD-03 | Hours allowed by trade = Σ hours × line quantity | Page; pack FR-004 corrected | `labourByRole` | IT (GA 96 h = 64 + 16 × 2) |
| PC-BUD-04 | A revised quotation supersedes the budget with a reason; history kept | D1 | `accept` | IT "is superseded by a revised quotation…" |
| PC-BUD-05 | The client's order number is typed once; the quality plan takes it | D11 | `QualityPlanService.create` | IT "keeps the client's order number once…" |
| PC-BUD-06 | Budget and spend only to management and the project's manager, enforced by the server | Meeting ("only finance-related"); D3 | `controlViewer`; `GET /projects/:n/budget` | IT "shows the budget to management…", "sets hours by trade…" |
| PC-CRW-01 | Several people per step, each with planned hours | Meeting; pack FR-014 | `ProjectStepCrew`; `PUT /project-steps/:id/crew` | IT "plans a crew…"; FE "lets the project's manager set a step's crew…" |
| PC-CRW-02 | Crew are store recipients with a trade, not users | Page | `setCrew`; `PUT /recipients/:id/trade` | IT "the trade…", "plans a crew…" |
| PC-TIM-01 | Clock-in and clock-out per person per day; attendance, worked, project and unbooked time kept apart | Directive §5.3 | `timesheets`, `dayTotals` | IT "records a day…" (720 / 690 / 690 / 30 min) |
| PC-TIM-02 | Time per step or workshop activity | Meeting; directive | `time_entries` | IT; FE "records a day from the plan's suggestion…" |
| PC-TIM-03 | Submit, approve, send back with a reason, reopen; history kept | Directive; owner | `TimesheetService`; `timesheet_events` | IT "lets the Director approve a day the Workshop Manager recorded, and keeps every step" |
| PC-TIM-04 | Nobody approves a day they recorded or changed | Owner; ADR-028 | `checkDecider` | IT "is approved by the Workshop Manager, never by whoever recorded it…" |
| PC-TIM-05 | An estimate never becomes an actual by itself | Meeting; pack FR-060/061 | Suggestions only prefill a draft | FE "records a day from the plan's suggestion…"; R |
| PC-TIM-06 | Missing days identified | Directive | `GET /timesheets/missing` | IT "approves Sipho's night, and lists the days not recorded" |
| PC-TIM-07 | Retry-safe recording and decisions | ADR-042 | Idempotency keys on create, submit, approve, return, reopen | IT (replay of `POST /timesheets`, approve) |
| PC-OT-01 | Weekday overtime before 07:00 or from 17:00, at 1.5× | Owner, 2 Dec | `splitTime`, settings | UT `time-rules.test.ts`; IT (2 h after 17:00) |
| PC-OT-02 | Saturday 1.5×, Sunday and public holidays 2× | Owner, 2 Dec | `splitTime`, `splitCost` | UT |
| PC-OT-03 | Shifts across midnight split at midnight, past midnight needs a note | Directive §5.4 | `splitTime`, `dayFlags`, `submit` | UT; IT "needs a note for a night past midnight…" |
| PC-OT-04 | Over 3 h a day or 10 h a week flagged | Owner (BCEA) | `dayFlags` | UT; IT (flags) |
| PC-OT-05 | Overtime by person and by project | Directive | `GET /overtime` | IT "reports the month's overtime…" |
| PC-OT-06 | Every overtime figure is a setting; approval keeps the rules used | Directive ("never hardcode") | `SETTING_CATALOG`; `rules` | IT (`rules.rates`); UT |
| PC-CAP-01 | Monthly capacity by person and trade | Meeting | `CapacityService.month` | IT "answers capacity for the month…" |
| PC-CAP-02 | "Can we take this job?" from a quotation's hours over proposed dates | Meeting | `GET /capacity?salesRfqId=…` | IT (GA 96 h proposed) |
| PC-RPT-01 | Hours allowed, planned, booked, pending, forecast by trade and step | Meeting; page | `ControlService.project` | IT (11.5 h BM, 108 h GA planned) |
| PC-RPT-02 | Spend: labour at the trade's rate with overtime; material received and owed; other at budget | Meeting; D5, D8 | `ControlService.project`, `materialOf` | IT (labour R 4 650) |
| PC-RPT-03 | Material received, issued, returned and held for the project; never added to cost | Directive §5.6; ADR-043 | `materialsAccountability` | R (reads the ledger; quantities are covered by the ledger's own tests) |
| PC-RPT-04 | One project report, cut to the role, with its as-of time and gaps, on screen, in Excel and as PDF | Meeting; pack FR-054; page P5 | `/projects/:n/report`; `projectReportExport.ts` | FE `projectReportExport.test.ts` (no spend or margin sheet when the server sent none) |
| PC-RPT-05 | At-risk flag with a reason, on the board and report | Meeting | `setAtRisk` | IT "flags a job at risk…"; FE "marks a schedule at risk only with the reason" |
| PC-RPT-06 | Every open job at a glance | Directive §5.7 | `GET /project-control/overview` | R |
| PC-RPT-08 | Hours and budget columns on the board, the budget only for those who may see it | Page P5 | `ProjectBoard.tsx`, from the overview | FE `ProjectBoard.test.tsx` (money column hidden when the server sends none) |
| PC-RPT-07 | Quality on the report: plan in force with its clearances signed off (ADR-061; was its signed copy), open NCRs, data pack | Recheck, 2 Dec | `ControlService.project` | IT (`quality` for the manager, not the store) |
| PC-GOV-01 | A project isn't closed while its time waits; a step with hours isn't removed | Page | `closingBlockers`, `removeStep` | UT `project.service.test.ts`; IT "won't remove a step with hours…" |
| PC-GOV-02 | The migration rolls back | AGENTS.md | `prisma/rollbacks/20260101000089_project_control.sql` | IT "rolls migration 89 back and forward again…" |

## Where the sources disagreed, and what was done

| # | The sources | Decided by | Outcome |
|---|---|---|---|
| X1 | The page's crew sheet: the Workshop Manager confirms hours per step, no clock times, no approval (D4). The directive: clock-in/out, submission, approval, rejection | Owner, 2 Dec | A timekeeper records clock times and stretches; the Workshop Manager approves. Once job cards start (ADR-073), each worker sends their own and HR loads the clock times |
| X2 | The page: overtime is load over 100% (D6). The directive: weekday after 17:00, Saturday 1.5×, Sunday 2×, "verify" | Owner, 2 Dec | Owner's rules, each a setting; public holidays 2× |
| X3 | The directive: dependencies and milestones. The page and ADR-032: out | Owner, 2 Dec | Out; recorded in ADR-060. Dependencies came in with ADR-073, 7 Dec; milestones stay out |
| X4 | The pack: ClickUp import a Must (BR-015). ADR-032: not imported. The page: import open jobs (D7) | Owner, 2 Dec | Deferred until a token or export exists |
| X5 | The pack: a Finance role | Page (D3) | No Finance role: rand to `view:project_budget` |
| X6 | The pack: FR-005, RULE-003, AC-005 (a "contract" record) | Page | Void: "contract" is "Gantt chart" misheard |
| X7 | The pack: purchase, receipt, issue and consumption values may double count (RULE-009) | Page; ADR-043 | Material cost is the order lines only; issues are quantities |
| X8 | The directive: README, SETUP, … as root files | Repository conventions | The existing controlled set under `afrinov-docs/docs/` is updated instead |

## Known limitations

- **The overview works a project at a time** (`ControlService.overview` calls
  the project figures for each open job). Fine for tens of jobs; for hundreds,
  aggregate in SQL.
- **Capacity spreads a plan evenly** over the step's remaining working days;
  it doesn't level resources or know leave, though HR marks leave for job
  cards (ADR-073).
- **The demo build** (frontend only) shows a notice where Project Control
  would be: its in-memory API has no figures to offer.
- **ClickUp** stays the record of hours until its cut-over (P6).
