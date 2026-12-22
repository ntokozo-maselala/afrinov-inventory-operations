<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-010</b></td>
<td align="center"><b><i>Changelog</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-010 updated=2026-12-22 by="Ntokozo Maselala" body=d26340ca92db -->

# Changelog

**Status:** DRAFT · **Owner:** Product/Engineering

What changes from one release of the platform to the next, newest first, for the
people who install it and the people who use it. Nothing has been released yet:
the workspaces are at version `0.1.0` and there is no release tag. This log starts
with the production readiness review of 2026-11-27; earlier changes are in the
merged pull requests on GitHub and in `git log`. How a release is made is in
[`release-process.md`](afrinov-docs/docs/13-project-management/release-process.md).

## Unreleased

### Added

- **Alerts by email** (ADR-088). Every five minutes the system checks the
  database, server errors, page speed, the stock floor, backups, restore tests
  and the daily stock check, and emails both Admins when something goes wrong,
  every day while it stays wrong, and once when it clears. It sends through
  Microsoft 365 as one mailbox (deployment guide, 8.5); until that is set up,
  alerts are written to the log. An Azure test watches the site from outside
  (8.6). `npm run alerts -- --test` sends a test message; each Admin confirms
  it arrived.
- **Release scripts** for the server (`apps/backend/ops/`, ADR-088):
  `deploy.sh` installs a version with its checks, a backup and a smoke test;
  `rollback.sh` goes back after a release that changed the database, without
  needing the network; `restore.sh` puts a backup in place of the live
  database; `evidence.sh` writes the server's record for OPS-01.
- Recovery objectives agreed: at most a day of entries lost, back within a
  working day.

### Fixed

- **For whoever installs it:** the backend image no longer carries the
  backup key or the off-site access. The Docker build copied
  `apps/backend/secrets/` into it; `.dockerignore` now leaves that folder and
  any backup copy out. No production server had been set up.
- **For whoever installs it:** the deployment guide now generates the database
  client after `npm ci` (Part 2). Without it, every script run on the server,
  the go-live import included, stopped at once (QA-10).
- **For whoever installs it:** a new install adds the `ALERT_*` settings to
  `apps/backend/.env` (Part 3). The five email settings (the three
  `ALERT_GRAPH_*`, `ALERT_FROM`, `ALERT_TO`) go all or none: some but not all
  stops the API at start. `ALERT_SITE` is optional.

- Work given to someone after their job card went out that morning now shows on
  the card, until they send the timesheet or its cut-off passes.
- A job's forecast hours and cost, and **Capacity**, now use the hours people
  say are still needed on their job cards. They used the larger of the plan and
  the hours booked, so a job running over read too low.
- **Not approved** hours and cost on a project now include job cards sent and
  waiting for approval, which showed only once approved. So do the warning of
  time waiting and the count of days not approved beside the month's overtime.
  The hours of someone whose trade was taken off are listed under **No trade**.
- The API document (`/api/docs`) lists the 400 that `GET /timesheets/day/:date`
  answers for a date that isn't a real YYYY-MM-DD day. The route already
  refused it; only the document left it out. Found by the API collection run
  of 2026-12-03.
- The audit log (`GET /audit`) no longer shows a labour rate's changes, which
  hold its hourly selling rate, to someone who may not read the labour rates
  (`manage:labour_rates` or `view:sales_rfq`), such as the store controller.
  Found in review of PR #235.
- `cross-spawn` is 7.1.2, past the critical advisory GHSA-ghv9-86vm-4v8m
  (CVE-2026-137199: command injection on Windows when spawning batch files,
  fixed in 7.1.0). An in-range update of a dependency of Prisma, ESLint and
  `cross-env`; no application source files changed.
- A list or report asked for with a `?category=` or `?type=` value it doesn't know
  now answers **400** ("category must be one of …", "type must be one of …")
  instead of **500**. One exception, as before: a Movements report
  (`/inventory-transactions?report=…`) sets the type itself and ignores
  `?type=`, unknown values included. Affects
  `/materials`, `/locations`, `/inventory-transactions` (and its summary and
  export), and the current-stock, movement-history, stock-status, consumption
  (and export) and re-order list export reports. Real values and an empty value
  list as before (TD-029).
- Tidying a supplier's website no longer takes time that grows with the square of
  its length; the import reports keep a value ending in `\` inside its table cell
  (SEC-08, four CodeQL alerts).

### Changed

- **Job cards for any dates** (ADR-074): Everyone, Timesheets and Who is busy each show a
  day, a week, a month or chosen dates (at most 184 days, both ends counted), with a button for the last
  three months and each person's totals. A name opens that person's week, and a day of it
  their card, for those who may see each. Timesheets opens on the month and lists 100 at
  a time; its counts, hours for pay and Excel cover all the dates. A new setting, **Days a
  week shows**, can leave out Saturday and Sunday: their hours still count, and the page
  says so. API: `GET /job-cards/timesheets` takes `page`, returns `nextPage`, `counts` and
  `people`, and up to 184 days (it was 92); `GET /job-cards/workload` returns
  `hidesWeekends`, `hidden` and, with view:time, each day's `cardId`. Run migration
  `20260101000109`.
- **Who is busy shows the days to come** (ADR-074): the hours the plan gives each person,
  a day or a week at a time, marked provisional and worked out afresh each time. The
  Director's Job cards page opens there, on the week ahead. A worker's **My week** shows
  their own. The preview of a later day under **Everyone** no longer gives the same hours
  out again. API: `GET /job-cards/workload` returns days up to 184 from today with
  `projected: true`, and `totals.projectedMinutes`. Nothing is written, and there is no
  migration.
- Who sees whom on Job cards (ADR-074). A new **Supervisor** role sees everyone's job
  cards, timesheets and who is busy, and changes nothing. Whoever manages an open project
  sees who is busy, without clock times. A worker sees their own days under **My week**,
  and the server sends them nobody else's. HR keeps Timesheets and Clock times, and loses
  Everyone, Who is busy and Days without a card. The names and hours on a project's crews
  go only to those who see who is busy, plan the project or are on it; others see how many
  people and their hours together, and the audit log leaves those entries out for them.
  API: `GET /job-cards/workload` (a range) replaces `GET /job-cards/busy/:date`;
  `/job-cards/day/:date` and `/job-cards/waiting` need the new `view:workload` as well as
  `view:time`; schedules and project control return `crewCount`. Upgrade: run migrations
  `20260101000107` and `20260101000108`, then give each supervisor the role in Settings →
  Users. Tell HR, and anyone in stores or sales who reads crew names on a project, the day
  before. Overtime on Who is busy is now the overtime paid, as on Timesheets: less lunch,
  and from the clock-in at a weekend. Rolling back: 107 can't be undone and does nothing unused; 108's rollback deletes
  the Supervisor role and takes it off whoever holds it, so give them another role first.
- A day recorded without a job card waits for HR's clock times, as a job card does
  (ADR-074). It can't be approved until they are in with a clock-out, nor while its
  hours are more than they hold less lunch or fall outside them, and **To approve** says
  why. HR's times are then kept as the day's, and stay while it is approved. API:
  `POST /timesheets/:id/approve` answers 409 with the reason; days return `holdUp` and
  `hrClock`. Upgrade: no migration. Tell HR first: while job cards are switched off, they
  load clock times for every day recorded by hand.
- HR types clock times as 0700, 700, 7:00 or 07:00, and Tab goes down the times in, then
  the times out, then to Save. A time out before the time in, typed or from the clocking
  file, is no longer taken as the next morning's: HR fixes it or says it is a night shift,
  and nothing is saved until then (ADR-074). API: `PUT /clock-times/:date` refuses a
  clock-out before the clock-in without `night: true`, and `GET` returns `night`.
  Upgrade: no migration; pages left open must be reloaded to save a night shift.
- A job card asks for a reason only on a job that took longer than planned, from the
  first minute, and the box says so (ADR-074). Work done in less time, not started,
  or still needing hours no longer needs one, and work on a day off follows the same
  rule; a note can be given on any line. A day that ran past midnight or the overtime
  hours needs one reason of its own, **Why the day ran late**, when HR's clock times are
  in before it is sent; otherwise the approver sees that there is none.
- When an unsent card closes is now a setting, **Settings, Projects**: a time on the
  next working day, 24:00 (midnight at its end) as before until an Admin changes it.
  API: `PUT /job-cards/:id` takes `lateReason`, and cards return `lateReason` and
  `mayRunLate`. Upgrade: run migration `20260101000106` (it adds `job_cards.late_reason`
  and the setting `projects.jobCardCutOff`) before starting the new backend, and tell
  workers the day before, as what their card asks changes.
- **Unallocated** means one thing on job cards, Who is busy, Timesheets, the printed
  card and Excel: the hours clocked less lunch, less the hours worked (ADR-074).
  Until a card is sent the hours planned stand in, and until HR loads the clock
  times the standard day does; the figure is marked **Provisional** until both are
  in. "Not planned" and "idle hours" are gone, and **Over or under plan** is shown
  beside it. A card closed at zero now shows the hours really clocked as
  unallocated, not the standard day. Pay doesn't change.
  API: on job cards `plannedUnallocatedMinutes` is replaced by `provisional`,
  `varianceMinutes` and `overbookedMinutes`; `GET /job-cards/busy/:date` drops
  `notPlannedMinutes` and renames `idleDays` and `idleFlag` to `unallocatedDays` and
  `unallocatedFlag`; timesheet rows gain `unallocatedMinutes` and `provisional`.
- Only a project's manager or an Admin gives out work (ADR-074). **Add work** and
  the weekend card a worker started are gone from **My job card**, and a card with
  nothing on it can be sent. Weekend and holiday work is given out with
  **Weekend** beside a step on the project's page.
- From the job card start date, no hours are recorded without a card.
  API: `POST /job-cards/mine` and `GET /job-cards/work` are gone; `PUT /job-cards/:id`
  answers **400** to `added` or `removed`; `PUT /project-steps/:id/day-off-work` is
  new; `POST /timesheets` answers **409** for a day from the start date on.

  Upgrade: run migration `20260101000105`. It adds one table and changes no rows.
- `docker-compose.yml` publishes the database and the API on `127.0.0.1` only, as
  the production overlay already did. A developer stack is no longer reachable
  from other machines; use an SSH tunnel. Running containers keep their old ports
  until they are recreated (SEC-03, in part).
- Backend and Frontend CI run on every pull request, skipping their jobs (as a
  pass) when the pull request touches none of their paths, and their jobs are
  named `Backend: …` / `Frontend: …`. `main` is protected and requires all eleven
  CI checks, so nothing merges with failing tests, a migration that drifts or a
  newly introduced secret (GATE-02, PRs #220 and #221). The secret scan's
  baseline still allows the one known password in history. No account in
  any local database checked on 21 December 2026 accepts it, and the owner
  reports no other use (SEC-07, closed).
- A production build no longer contains the demo's in-memory mock data: the
  `mockApi` and `mockReceipts` chunks (about 30 kB) are left out, and only a
  169-byte refusal stays. The demo bundle (`npm run build:frontend-only`) and a
  dev server in any mode keep them (RE-03).
- The stock workbook import settles the workbook's usual edge cases itself instead
  of blocking on them. When the workbook has changed since the mapping file was
  made, the dry run brings the mapping up to date (a row whose Product ID or
  location spelling changed keeps its SKU, new rows get the next SKU, a length
  or tin held in part gets m, l or kg from a size in its name, items with no
  location go to "To be placed" unless the mapping already says where), keeps
  the earlier file, marks every added or changed row for review and lists the
  rows it left out. A material row repeated with the same stock and Required
  Stock is counted once with both Product IDs kept (a different price is named
  for the buyer); repeated material rows whose stock or Required Stock differs
  still block. Repeated tool
  rows stay separate tools, as before.
- The platform keeps what the import learns from the workbook (ADR-048, one
  migration, `20260101000075_workbook_memory`). An item can be kept in l or kg
  but counted in packs: a pack size and name on the item (a tin of 5 l), set
  in the item form and shown beside its stock ("7.5 l, 1.5 tins"). The import
  turns a workbook count of packs into the unit and its price per pack into a
  price per unit, so half a tin is no longer refused or read as half a litre.
  Each item's workbook Product IDs, each spelling of a place, and every
  default the import applied (as an open data exception to confirm) are kept
  in the database; the next dry run suggests known spellings by themselves.
  Upgrade: run the migration. It adds two nullable columns, three tables with
  their indexes and foreign keys, and checks (a pack's size above 0 with its
  label; a data exception's status); no existing row changes.
- **Data to check** (Operations, for the store controller and Admin): the
  defaults the workbook import took, grouped by kind with what to do about each,
  where each was in the workbook, and, where there is one, a link to the screen
  that puts it right.
  Each is confirmed (the default was right) or marked fixed, once, with an
  optional note; who and when are kept, and a Dashboard card counts the open
  ones. New permission `manage:data_exceptions`, given to the store controller
  by the seed on the next start.
- **Quality Control** (a new Quality section, ADR-049 to ADR-059, PR #226):
  each project's quality file in the platform. A **Quality Control Plan** is
  drafted from the current QCP template by the Quality Engineer or the
  Workshop Manager, approved or sent back by the Workshop Manager (the
  Director standing in), printed in its paper layout, signed on paper by the
  Workshop supervisor, the Quality Engineer and the client, and its scan
  uploaded; an approved plan changes only by an approved revision.
  **Records** (NCRs, concessions, technical queries, Certificates of
  Conformance, documents and Dimensional Inspection Reports) are raised,
  linked to a step of the plan where they concern one, with their paper
  forms' fields and files (PDF,
  JPEG or PNG, up to 10 MB, kept in the database); the COC, concession and
  inspection report print for signing and take their signed copies. The
  **data pack** follows a project's index, printed, signed and uploaded; it
  is generated as one PDF in versions, lists what is still missing, and is
  approved only when complete. A project is completed only with no draft
  plan, no open NCR and, once a plan is approved, its signed copy in. New
  role `QUALITY_ENGINEER`; new permissions `view:quality`, `manage:quality`
  and `contribute:quality` (the Workshop Manager), with `view:quality` for
  the Director and CEO; a project's own manager sees its plan from the
  project page. New dependency `pdf-lib`.
  Upgrade: run migrations `20260101000076` to `20260101000087` (there is no 78
  or 79): a role, nine tables, three permissions, the built-in data pack
  index, checks and constraint triggers; no stock, project or order row
  changes. Each has a tested rollback in `prisma/rollbacks/` except 76 and 83.
  Then give the Quality Engineers their role under Settings → Users. The
  pilot on live projects has not started.
- **Project Control** (ADR-060, amends ADR-032, PR #234): each job measured
  against what Sales sold it for. Sales (or the Director) accepts the approved
  Sales RFQ the client ordered as the project's **budget**: its cost by kind
  and the hours each trade is allowed freeze, with the client's order number,
  which a new quality plan takes; a revised quotation supersedes it with a
  reason. The project's manager plans each step's **crew** (workers and
  contractors with a trade, set on Recipients) with planned hours, and can
  mark a schedule **at risk**. A new **Timekeeper** role, or the Workshop
  Manager, records each person's **working day** on Timesheets (clock-in,
  clock-out, stretches on steps or workshop activities); the Workshop Manager
  approves it, or sends it back, with the Director standing in. Nobody
  decides on a day they recorded, changed or submitted, or their own: a day a
  Workshop Manager recorded goes to the Director, or to another Workshop
  Manager. **Overtime** is judged minute by minute
  in South African time: a weekday before 07:00 or from 17:00 at 1.5×,
  Saturday 1.5×, Sunday and public holidays 2×, more than 3 h a day or 10 h a
  week flagged; every figure is a setting in Settings → Projects. New screens:
  **Project control** (every open job), a project's **Report** (on screen,
  Excel or PDF), **Timesheets** and **Capacity** ("can we take this job?");
  the project page shows hours, spend and material, and the board hours and
  forecast cost. Rand figures go only to `view:project_budget` or the
  project's own manager, and margin also needs `view:sales_rfq`, cut on the
  server. New permissions
  `view:project_budget`, `accept:project_budget`, `record:time`,
  `approve:time` and `view:time`. It is not payroll: labour is priced at
  the quotation's rates, and other costs stay at budget.
  Upgrade: run migrations `20260101000088` (the `TIMEKEEPER` role value) to
  `20260101000090`: seven tables, four columns, five permissions, eleven
  settings, five workshop activities, checks and a partial unique index; no
  stock, order or quality row changes. 89 and 90 have tested rollbacks; 88 has
  none, as Postgres can't remove an enum value. Then follow "Before the first
  day is recorded" in `afrinov-docs/docs/04-processes/project-control.md`:
  trades on Recipients, the timekeeper's account, the public holidays (in
  Public holidays and in Closed days) and each running job's budget. The
  ClickUp import waits for a token or an export.
- **Job cards** (ADR-073, amends ADR-032 and ADR-060, PR #239): from the day set
  in Settings → Projects (`projects.jobCardsFrom`; blank, the default, is off),
  every worker and contractor with a trade gets a card each working morning from
  the plan, and fills in their own **timesheet** beside it on a phone: the hours,
  and whether each job is finished. A step may now have a phase, steps that must
  finish first and an order it waits for, and a crew member hours a day. The
  Workshop Manager or the Director approves, sends back or reopens, never their
  own card or one they filled in or sent; approving
  posts the working day and moves the plan. A card not sent by midnight at the
  end of the next working day closes at zero. A new **HR** role uploads the
  clocking system's Excel file or types clock times, and marks leave, sickness
  and absence; hours for pay come from the clock times. A timesheet booking more
  hours than its clock times hold goes back to its person as HR loads them.
  **Job cards** replaces the Timesheets page (`/timesheets` leads there).
  *Lunch starts* and *Lunch minutes* (12:00 and 60) join the overtime times in
  Settings; an approved day keeps the rules it was approved with.
  Upgrade: run migrations `20260101000100` (the `HR` role value) to
  `20260101000104`: six tables, the `load:clock_times` permission and three
  settings. 101 to 104 have tested rollbacks; 100 has none. No card goes out
  until the start day is set: first link each worker's account on Recipients,
  and give HR its role.
- After sign-in, a timekeeper or technician lands on their own start page by
  default (unless Settings → General sends everyone to one page, or the
  sign-in followed a link to another page); the sign-in page and the sign-in
  form used to race, and the Dashboard sometimes won. A reload keeps the
  start page.
- The browser tests start Vite on `127.0.0.1` only. With `--host` it listened on
  every interface, and passed `/api` through to the test backend, for the length
  of a run (RE-02).

### Documentation

- New: the production readiness assessment, its audit and the remediation plan
  (`docs/engineering/`, `docs/audits/system/`).
- Corrected: schema comments on how balances are written (TD-020); the
  orientation in `task_context.md` (TD-021); the registers and indexes.
- New: the readiness evidence report (`docs/engineering/READINESS_EVIDENCE_REPORT.md`),
  and in the testing guide, how to run every CI check locally (RE-05).
- `AGENTS.md` holds `pg` below 9 while Prisma needs its queueing (RE-01).
- The specification set, the READMEs and the orientation describe the latest
  features: Quality Control, the workbook memory and Data to check, and job
  tracking as built. New: the process
  `afrinov-docs/docs/04-processes/quality-control.md`.
- ADR-060 and the new process `afrinov-docs/docs/04-processes/project-control.md`
  and roadmap `13-project-management/roadmaps/project-control-roadmap.md`
  describe Project Control; the specification set, the READMEs and the
  orientation describe it too.
- ADR-073, its process and the specification set describe job cards; the test,
  migration and table counts are brought up to date.

### Tests

- `GET /audit` now has its own tests (TD-023), and each fix above has a regression
  test that fails on the code before it.
- `src/db/pg-hold.test.ts` fails if `pg` 9 is installed (RE-01);
  `src/api/mockModules.test.ts` and `e2e/origin.test.ts` guard RE-03 and RE-02.
