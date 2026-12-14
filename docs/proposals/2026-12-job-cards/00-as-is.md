<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-011</b></td>
<td align="center"><b><i>Job cards review: the system as it is</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-011 updated=2026-12-14 by="Ntokozo Maselala" body=c625ef2c33c8 -->

# Job cards review: the system as it is

**Status:** DRAFT · **Owner:** Product/Engineering · **Read against:** `main` at 8a4fe6ce plus the
uncommitted change in the working tree that puts newly planned work on today's unsent cards, 14 Dec 2026

Phase 0 of the five changes asked for on 11 December 2026 (C-2 to C-6). Read only: no
application code was changed. Line numbers are those of the working tree.

Short paths used below:

| Short | Full path |
|---|---|
| `pc/` | `afrinov-platform/apps/backend/src/modules/project-control/` |
| `ops/` | `afrinov-platform/apps/backend/src/modules/operations/` |
| `be/` | `afrinov-platform/apps/backend/` |
| `fe/` | `afrinov-platform/apps/frontend/src/` |
| `docs/` | `afrinov-docs/docs/` |

## 1. Where the rules are written

The codes I-1 to I-9 appear in no document or source file. The nearest written rules are:

| Rule asked for | Written today | Enforced by |
|---|---|---|
| I-1 Allocated or unallocated, no third kind | Nowhere. ADR-073 says the opposite: work not on the card, including a workshop activity, can be added (`docs/00-governance/decision-log.md`, ADR-073, "Amended again 2026-12-08") | Not enforced, see X-1 |
| I-2 Only a manager or admin allocates | PC-R06 (`docs/04-processes/project-control.md:146`), for crews | `ops/project-schedule.service.ts:356-364`; broken by X-1 |
| I-4 Project hours come only from planning | ADR-073, "A card each working morning" | `pc/job-card.service.ts:354-370`; broken by X-1 |
| I-6 No approval without HR's clock times | ADR-073 | `pc/job-card.service.ts:118-124`, `:595-596`; not for a day without a card, see X-2 |
| I-7 Nobody approves their own hands' work | `docs/02-business-analysis/business-rules.md:45`, PC-R12 | `pc/job-card.service.ts:271-276`, `pc/timesheet.service.ts:463-471` |
| I-8 Only approved time counts | `business-rules.md:47`, PC-R13 | `pc/control.service.ts`, `ops/schedule-plan.service.ts:34-45` |
| I-9 Unsent closes at zero; no clock-out is zero | `business-rules.md:49` | `pc/job-card.job.ts:119`, `pc/job-card.rules.ts:34-39` |
| South African time | PC-R15, ADR-041 | `pc/time-rules.ts` (`localParts`, `localInstant`) |

## 2. Data model

| Table | What it holds | Where |
|---|---|---|
| `project_step_crew` | Who is on a step: planned hours, hours a day, what they last said is left | `be/prisma/schema.prisma:551-571` |
| `job_cards` | One card a person a day: status, `day_minutes` (the standard day when issued), `day_off`, `due_at`, who filled, sent and decided | `schema.prisma:796-829` |
| `job_card_lines` | A step **or** a workshop activity: `planned_minutes`, `worked_minutes`, `outcome`, `left_minutes`, `reason`, `added` | `schema.prisma:833-856` |
| `clock_times` | HR's in and out, one a person a day; no out is allowed | `schema.prisma:721-736` |
| `absences` | Leave, sick, absent | `schema.prisma:763-777` |
| `clocking_people` | Who a name in the clocking file is | `schema.prisma:740-754` |
| `timesheets`, `time_entries`, `timesheet_events` | The approved working day a card posts to, and its history | `schema.prisma:601-702` |
| `recipients.user_id` | Links a worker to a sign-in | `schema.prisma:1016` |
| `projects.manager_id` | A project's manager, who is a user, not a role | `schema.prisma:376` |

No unallocated figure is stored: it is worked out each time it is read. `job_cards`,
`clock_times` and `absences` are indexed by `work_date` and unique by person and day.
Settings already there: `projects.hoursPerDay` (8), `lunchFrom`, `lunchMinutes`,
`ordinaryDayStart`, `closedDays`, `jobCardsFrom` (`be/src/modules/settings/settings.service.ts:319-336`).

## 3. Routes and who may call them

| Route | Permission | Where |
|---|---|---|
| `GET /job-cards/mine` | Signed in; the person comes from the account | `pc/job-card.routes.ts:87` |
| `POST /job-cards/mine` (start a day off) | Signed in and linked to a worker | `:90-97` |
| `GET /job-cards/work` (everything that can be added) | Signed in, with an open card | `:99-103` |
| `GET /job-cards/day/:date`, `/print`, `/waiting`, `/busy/:date`, `/timesheets`, `/timesheets/export` | `view:time` | `:105-141` |
| `GET /job-cards/:id` | Its own person, or `view:time`; anyone else gets "not found" | `:143`, `pc/job-card.service.ts:447-451` |
| `PUT /job-cards/:id`, `POST …/take-back` | Its own person only | `:146-164`, `job-card.service.ts:135-138` |
| `POST …/approve`, `/return`, `/reopen` | `approve:time`, then the Workshop Manager or Director role, then not their own hands | `:166-179`, `job-card.service.ts:271-276` |
| `GET /clock-times/:date` | `load:clock_times` or `view:time` | `:181-184` |
| `PUT /clock-times/:date`, `/clocking-people`, `/absences` | `load:clock_times` | `:186-204` |
| `PUT /project-steps/:id/crew` (allocating) | The project's manager, or `manage:project_schedule` (Admin) | `pc/project-control.routes.ts:162`, `ops/project-schedule.service.ts:356-364` |

Who holds them (`be/src/shared/permissions.ts:102-197`):

| Role in the code | `view:time` | `approve:time` | `record:time` | `load:clock_times` |
|---|---|---|---|---|
| ADMIN | Yes | Yes, but decides only with one of the two roles | Yes | Yes |
| WORKSHOP_MANAGER | Yes | Yes | Yes | No |
| DIRECTOR | Yes | Yes | No | No |
| CEO | Yes | No | No | No |
| HR | Yes | No | No | Yes |
| TIMEKEEPER | Yes | No | Yes | No |
| The other nine (STORE_CONTROLLER, PROCUREMENT, APPROVER, PROCUREMENT_MANAGER, SALES, QUALITY_ENGINEER, TECHNICIAN, VIEWER, CLIENT) | No | No | No | No |

There is no Worker, Supervisor or Project Manager role. The quality forms say so too: "The
Workshop supervisor has no account" (`be/src/modules/quality/forms-pdf.ts:430`).

## 4. Screens

All in `fe/pages/JobCards.tsx`:

| Tab | Shown to | Period | Where |
|---|---|---|---|
| My job card | Everyone | Own cards: the last ten, and any still open | `:112-137`; the card is `fe/components/JobCardSheet.tsx` |
| Everyone | `time:view` | One day; a day ahead shows what the plan would give | `:189-273` |
| To approve | `time:approve` | All waiting | `:462-481` |
| Timesheets | `time:view` | From–to, starting at this month | `:278-358` |
| Clock times | `clock:load` | One day | `:483-563`; the upload is `fe/components/ClockUpload.tsx` |
| Who is busy | `time:view` | One day | `:612-657` |
| Days without a card | `time:view` | One day | `fe/pages/Timesheets.tsx` (`NoCardTab`) |

The tab that opens first: Clock times for HR, Everyone for those with `time:view`, else My
job card (`JobCards.tsx:55`). At sign-in, under the "by-role" setting, the Director starts
on the purchase orders waiting for them (`fe/api/landingPath.ts:27`, `:41`).

## 5. The formulas today

| Figure | Formula | Where |
|---|---|---|
| Planned, one line | Hours a day if set, else what is left ÷ working days left, to the quarter hour | `pc/job-card.rules.ts:101-108` |
| Planned, the day | Σ planned minutes of the lines | `pc/job-card.service.ts:92` |
| At work | Out − in − the part of lunch covered; **0 with no clock-out** | `pc/job-card.rules.ts:34-39` |
| At work before HR loads, **or when the card is closed** | The standard day | `job-card.service.ts:98` |
| Booked | Σ worked minutes of **every** line, added work and activities too; 0 when closed. Counts a card that is only sent | `:94` |
| Not planned | Standard day − planned; below 0 is "Overbooked". Uses the plan, never the clock | `:102`; screen `JobCards.tsx:225`, `:250`, `:407-410` |
| Unallocated | max(0, at work − booked) | `:105`; the same sum is repeated as a worker types in `JobCardSheet.tsx:99-100` |
| Who is busy | The same figures; booked and unallocated are 0 until the card is sent | `pc/job-card.reports.ts:35`, `:49-55` |

So "Not planned" and "Unallocated" are two different questions: what the plan left open that
morning, and what the clock says nobody booked. On *Everyone* they sit side by side
(`JobCards.tsx:238-239`).

**When a reason is asked for** (`pc/job-card.rules.ts:76-92`): any difference from plan of
more than 15 minutes **either way** (`:10`, `:87`), not started, finished with no hours, more
still needed than the plan says, and any work on a day off. Separately, a day past midnight or
past the overtime window needs a reason on some line (`job-card.service.ts:127-131`, `:564`).
The server decides; the screen has one column, "Reason, if different"
(`JobCardSheet.tsx:147`, `:166`), and shows the server's refusal.

**Clock times.** The inputs are the browser's `type="time"` (`JobCards.tsx:537-538`,
`ClockUpload.tsx:196-197`), a box with a picker rather than a drop-down. The server takes only
`HH:MM` with two digits each (`pc/time-rules.ts:73-84`). An out at or before the in silently
becomes the next morning (`job-card.service.ts:721`; `fe/lib/jobCards.ts:24-28`). The same
time twice, a time still to come, and a shift over 14 hours not confirmed are refused
(`job-card.service.ts:720-733`).

**Periods.** The Timesheets report reads every card and line of the period in full, adds up in
the server's memory, returns every row with no paging (`pc/timesheet-report.ts:73-150`) and
refuses more than 92 days (`pc/job-card.routes.ts:40`, `:75`).

## 6. Every place the old wording appears (C-2)

| Words or name | Where |
|---|---|
| "Not planned" (two columns) | `fe/pages/JobCards.tsx:219`, `:238` |
| "Nothing planned" | `JobCards.tsx:224`; `fe/components/JobCardSheet.tsx:163` |
| "Not planned that morning" | `JobCards.tsx:622` |
| "… of this day has no planned work. Add what you work on." | `JobCardSheet.tsx:161` |
| "Nothing is planned for you. Add what you worked on." | `JobCardSheet.tsx:163` |
| "Not planned" on the printed card | `pc/job-card-pdf.ts:55` |
| `notPlannedMinutes` in the API | `pc/job-card.reports.ts` (`busy`, per person and in the totals); `fe/lib/jobCards.ts:118` |
| `plannedUnallocatedMinutes` in the API | `job-card.service.ts:102`; `fe/lib/jobCards.ts:72` |
| "idle hours" and "idle" in alerts | `JobCards.tsx:607`, `:627` |
| "the hours not planned" in the process | `docs/04-processes/project-control.md:96` |

The Excel export has none of these words, and no unallocated column either
(`pc/timesheet-report.ts:175`). "Not planned yet" on a schedule
(`fe/lib/projectSchedule.ts:54`) means a step with no dates, not a person's hours, so it is
left out of C-2.

## 7. Tests there today

| File | Covers |
|---|---|
| `be/src/modules/project-control/job-card.rules.test.ts` | Cut-off, what a line needs (including reasons under plan, `:22-39`), lunch, pay |
| `be/integration/job-cards.real-http.test.ts` | Issue, seeing only your own (`:152`), reasons (`:178`), HR and no clock-out (`:193`), who approves (`:209`), busy (`:336`), the report (`:351`), a day off (`:415-478`) |
| `be/integration/job-card-edge-cases.real-http.test.ts` | Added work (`:110`), work planned later (`:139`, `:162`), pay, leave, late days, the 92-day limit (`:398`), the 15-minute tolerance (`:459`) |
| `fe/pages/JobCards.test.tsx`, `fe/lib/jobCards.test.ts`, `fe/components/ClockUpload.test.tsx` | The screens, including adding work (`JobCards.test.tsx:109`) |

No test says that a worker can't allocate work to themselves; several say they can.

## 8. Where the code contradicts the rules

| No. | The rule | What the code does |
|---|---|---|
| **X-1** | I-1, I-2, I-4 | **A worker can add work to their own card**: any step of any job under way, on its crew or not, or a workshop activity ("Not a project"). `job-card.service.ts:490-524`, "Add work" in `JobCardSheet.tsx:223`. They also start their own card for a weekend and choose its jobs (`job-card.service.ts:423-445`). Both are owner decisions recorded in ADR-073 on 8 December. An activity is the third category I-1 rules out |
| **X-2** | I-6 | A day **without** a card is approved on clock times typed by whoever recorded it, not HR's (`timesheet.service.ts:520-617`). Once job cards have started only the person themselves may record one (`:307-311`), and it also needs `record:time`, so today it needs a worker who is a Timekeeper, Workshop Manager or Admin |
| **X-3** | C-2's two sentences disagree | "Clocked − lunch − booked" puts hours worked **under** plan into Unallocated. "Hours under plan are variance, never unallocated" keeps them out. The two agree only at or over plan. The code does the first |
| **X-4** | C-2, before HR loads | The code takes the standard day − **booked**. The definition asked for takes the standard day − **planned**, so it ignores what a sent card already says |
| **X-5** | C-2, a closed card | Unallocated is the standard day, even when HR's clock says otherwise (`job-card.service.ts:98`) |
| **X-6** | C-3, "if and only if" | A late finish needs a reason whatever was planned (PC-R11, ADR-060). Also, the reasons given are what explains a late job on the project page (`pc/job-card.reports.ts`, `delays`): with none asked for under plan, it will say less |
| **X-7** | C-5, a worker sees only their own | Cards are protected. But any signed-in person can read every schedule with each person's name and planned hours (`ops/project.routes.ts:195-217`, `ops/project-schedule.service.ts:182-189`), and `GET /job-cards/work` gives a worker every job and its crew's ids |
| **X-8** | C-5, the four who see everyone | CEO, HR and Timekeeper see everyone today and are not on the list. A project manager is on the list and sees nobody unless they also hold another role |
| **X-9** | Q1, already answered in code | Only the worker types their hours (`job-card.service.ts:530`), as the owner decided on 8 December. The printed card still says it can be captured by someone else (`job-card-pdf.ts:1-2`) |
| **X-10** | Q2, already answered in code | Midnight at the end of the next working day, fixed in `pc/job-card.rules.ts:19-22`; not a setting |
| **X-11** | I-2 with C-2 | A card with no work on it can't be sent (`job-card.service.ts:546`). That is safe only while its person can add work; without it, someone with nothing planned would always close at zero |
| **X-12** | I-1, I-2 | A day recorded without a card takes any step of any started schedule, whoever is on its crew, and any workshop activity (`timesheet.service.ts:368-393`). Once job cards have started, a person with `record:time` records their own day there (`:308`), so it is a second way to self-allocate. Found while planning |

I-7, I-8 and I-9 hold for job cards as asked. One point of wording: *Everyone* and *Who is
busy* call hours on a sent card "booked", where I-8 and PC-R13 keep that word for approved
time.

## Assumptions

- ASSUMPTION: "Business Rules AFRI-OMS-02-004" is `afrinov-docs/docs/02-business-analysis/business-rules.md`, as the document register says.
- ASSUMPTION: the uncommitted work in the tree stays and goes in before these changes, because C-2 and I-2 both rely on a manager's later planning reaching the card the same day.
- ASSUMPTION: "Who is busy" means the tab on Job cards, not the Capacity page, which shows people's load by month to Sales and project managers as well.
