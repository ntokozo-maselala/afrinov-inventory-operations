<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-04-011</b></td>
<td align="center"><b><i>Process: Project Control</i></b><br><i>Business Process</i></td>
<td align="center"><sub>Last updated</sub><br><b>28/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-04-011 updated=2026-12-28 by="Sbonakaliso Ngcobo" body=77bb0cf3bc06 -->

# Process: Project Control

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** `feature/project-control`, 2026-12-02; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; work joining today's job cards against PR #243, 2026-12-14; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; unallocated time against PR #245, 2026-12-14; a reason only over plan (migration 106) against PR #246, 2026-12-14; typed clock times and night shifts against PR #247, 2026-12-14; recorded days waiting for HR against PR #248, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; the week ahead (ADR-074) against PR #250, 2026-12-14; date ranges (ADR-074, migration 109) against PR #251, 2026-12-14

How a job is measured against what Sales sold it for: the quotation the client
ordered becomes the project's budget, the project manager plans a crew with
hours on each schedule step, a timekeeper records each person's working day
and the Workshop Manager approves it, and the platform works out hours, spend,
overtime, capacity and the project report from those records. Decision:
ADR-060 (amends ADR-032). The plan, the requirements and their status: the
[Project Control Roadmap](../13-project-management/roadmaps/project-control-roadmap.md).
Schedules, baselines and the board are described in the
[Project Tracking Roadmap](../13-project-management/roadmaps/project-tracking-roadmap.md).

## Who takes part

| Role | What they do |
|---|---|
| Sales (`accept:project_budget`) | Accepts the approved quotation the client ordered as the project's budget, with the client's order number; asks Capacity whether a quotation fits |
| Director (`view:project_budget`, `accept:project_budget`, `approve:time`, `view:time`, `view:workload`) | Sees budget, spend and margin; may accept a budget; approves a day the Workshop Manager recorded, or stands in for them; as `approve:time` also keeps the workshop activities, can add or switch one off |
| CEO (`view:project_budget`, `view:time`, `view:workload`) | Sees budget, spend and margin, job cards, timesheets, overtime and who is busy |
| Project manager (the project's `managerId`) | Plans each step's crew and hours, gives out weekend and closed-day work (as Admin may), marks a job at risk; sees that project's budget and spend, and, while a project of theirs is open, who is busy, without clock times (ADR-074) |
| Workshop Manager (`record:time`, `approve:time`, `view:time`, `view:workload`, `manage:labour_rates`) | Until job cards start, records days; approves days someone else recorded (a timekeeper, or another Workshop Manager), never one they recorded, changed or submitted; keeps the workshop activities; sets a worker's trade and the labour rates (`manage:labour_rates`) |
| Supervisor (`SUPERVISOR`: `view:time`, `view:workload`) | Sees everyone's job cards, timesheets and who is busy; approves, gives out, records and loads nothing (ADR-074) |
| Timekeeper (`TIMEKEEPER`: `record:time`, `view:time`, `view:workload`, `view:reports`) | Until job cards start, records each person's day and submits it; views reports |
| HR (`HR`: `load:clock_times`, `view:time`) | Loads the clock times job cards are measured against (ADR-073); sees timesheets, not who is busy (ADR-074) |
| Store controller (`manage:recipients`) | Keeps the recipients list, a worker's trade among it |
| Quality Engineer | Sees the plan and hours like everyone; no rand; records no time (D12) |
| Everyone signed in but clients | Sees schedules, each step's hours and how many people are on it, and material quantities of any project; a crew's names only where they see who is busy, plan the project or are on it; their own week under *My week* (ADR-074) |

Admin holds every permission, but approves a day only by holding the Workshop
Manager's or the Director's role, as for project issues (ADR-043).

## How it goes

```
Sales RFQ approved ──▶ client orders ──▶ Accept as budget (frozen)
                                              │
Project manager: schedule ──▶ steps ──▶ crew with planned hours ──▶ start
                                              │
Each day: timekeeper records ──▶ submits ──▶ Workshop Manager approves
                     ▲                         │ (or sends back with a reason)
                     └──── corrects ◀──────────┘
                                              │
Figures: hours by trade and step, spend against budget, material, signals,
capacity by month, overtime by person and project, the project report
```

1. **The quotation becomes the budget.** On an approved Sales RFQ, *Client
   ordered: accept as budget* asks for the client's order number. The cost
   (labour, material, other costs and delivery, excl. VAT and markup) and the
   hours each trade is allowed are frozen; the quotation total is the
   revenue. A revised quotation, accepted, replaces it with a reason, and the
   old one stays in the history.
2. **The plan gets a crew.** On the project page, *Crew* on a step lists the
   workers and contractors who will do it, each with planned hours. Planned
   hours are effort: a one-day step can hold two hours, a crew of four on one
   day thirty-two.
3. **Each day is recorded.** On a job card (below), or, for a day
   before job cards start, on Job cards → Days without a card, which lists
   everyone with a trade and no card (from the start date it records nothing). *Record* opens the person's day with the plan's suggestion laid
   out from the ordinary start; the timekeeper types the clock-in and
   clock-out and what each stretch of time went on (a schedule step or a
   workshop activity), then submits it.
4. **The Workshop Manager approves it.** *To approve* lists the
   days submitted. The Workshop Manager approves a day, or sends it back
   saying what to put right. A day waits for HR's clock times, with a clock-out: it
   can't be approved while its hours are more than they hold less lunch, or fall
   outside them, and the screen says which. HR's times are then kept as the day's,
   and HR can't change them unless it is reopened (ADR-074). Nobody decides on a day they recorded, changed
   or submitted, or on their own day: one the Workshop Manager recorded is
   approved by the Director (or by another Workshop Manager, where there is
   one). An approved day found wrong is reopened with a reason,
   corrected and approved again; its history keeps every version.
5. **The figures follow.** The project page's *Hours, spend and material*,
   the *Report* (on screen, or downloaded as Excel or PDF), the board's hours
   and forecast cost columns, *Project control* (every open job) and
   *Capacity* read what was recorded.

## Job cards (ADR-073)

From the date set in `projects.jobCardsFrom`, the plan gives each worker a job
card every working morning, and the timesheet beside it replaces recording the
day by hand.

1. The project manager plans phases, steps, what must finish first, and each
   person's hours a day.
2. When the ordinary day starts, everyone active with a trade gets a card. A
   card with too little work shows the hours unallocated; with too much, that
   it is overbooked. Work planned for them later that day joins the card
   until it is sent or closed; what is on it already does not change.
3. The worker fills in hours and whether each job is finished, on a phone.
   Nobody else can fill it in or send it for them. A worker's account is linked to their name on Recipients. Work can't be
   added to the card or taken off it: only the project's manager or an Admin gives
   out work, or the Director or the Workshop Manager standing in (ADR-074, ADR-093). A card with nothing on it is sent as it is.
   A job that took longer than planned needs a reason, from the first minute; any
   other line may have a note. A day that ran past midnight or the overtime hours
   needs one reason of its own when HR's clock times are in; sent before that, the
   approver is told if it is missing. One sent by
   mistake is taken back until it is decided.
4. HR (`load:clock_times`) uploads the clocking system's Excel file, or types the
   clock times, and marks who is on leave, sick or absent: they get no card.
   A time may be typed as 0700, 700, 7:00 or 07:00; Tab goes down the times in, then
   from the last one to the first time out, down those, then to Save; Shift+Tab goes
   back, and people already approved are skipped. A time out before the time in is a question, from the
   file too: fix it, or say it is a night shift. Nothing is saved until it is answered.
   A timesheet sent before the clock times, with more hours worked than
   they hold once lunch is taken off, goes back to its person as they are loaded,
   with a new cut-off.
5. The Workshop Manager or the Director agrees, or sends it back. The hours are
   posted as the person's working day, the plan moves, and a late job says why.
6. Work on a weekend or other closed day is given out by the project's manager:
   *Weekend* beside a step takes the day and the hours of people on its crew. Their
   cards go out when that day begins, or at once if it has, until its cut-off, so
   a Saturday call-out can be put in on Monday. Such a card is filled in, sent and agreed as any other.
   *Everyone* names those with no sign-in, who can't fill in their own.
7. A card not sent by its deadline closes at zero: midnight at the end of the
   next working day, unless an Admin sets an earlier time under **Settings,
   Projects**. A card already out keeps the deadline it was given. The Workshop Manager or the Director may reopen one.

*Timesheets* lists every timesheet of a period and where it stands: approved,
waiting for approval, sent back (with the reason), not sent yet or closed at
zero. There is no outright rejection: one that is wrong is sent back, put right
and sent again. Only approved hours count towards a project. They come 100 at a
time, newest first; the counts beside each status and the hours for pay are for
all the dates chosen, and Excel has every row.

**Hours for pay** are by person, from the clock times less lunch, whatever was
booked or approved. On an ordinary weekday, clocking in early isn't paid unless
approved work began then. Excel has them on their own sheet.

Lunch, the ordinary start and the overtime times are set under **Settings,
Projects**: *Lunch starts* and *Lunch minutes* (12:00 for an hour to begin with;
0 takes none off). Lunch comes off only as far as someone was at work through
it. A change applies to days not yet approved; an approved day keeps the rules
it was approved with.

A finished step that has to be done again is given more hours with **Rework** on
the project's schedule.

**Unallocated** means one thing everywhere: the hours clocked, less lunch, less
the hours worked on the card.

| Clock times | Card | Unallocated |
|---|---|---|
| In | Sent or approved | Clocked less lunch, less worked |
| In | Closed at zero | All of it: clocked less lunch |
| In | Not sent, or sent back | Clocked less lunch, less planned: *provisional* |
| Not in | Sent or approved | The standard day, less worked: *provisional* |
| Not in | Closed at zero | The standard day: *provisional* |
| Not in | Not sent, or sent back | The standard day, less planned: *provisional* |

It is never below zero. A day with no clock-out has none, as it counts as zero,
and a day off has no standard day. *Over or under plan* is hours worked less
hours planned, shown on a card waiting for approval or approved, and is never added
to it. Neither changes pay.

"Who is busy" shows each person's worked and unallocated hours, overtime on a
day with unallocated hours, and anyone with nothing worked for seven days. *Everyone*,
*Who is busy* and *Timesheets* are each for a day, a week (Monday to Sunday), a month
or any dates (at most 184 days, both ends counted), with a button for the last three months. Over more
than two weeks *Who is busy* adds up by week, and over more than 100 days by month. A
person's name opens their week, and a day of it their job card, for those who see
timesheets. An Admin can have a week show Monday to Friday only (**Settings,
Projects**, *Days a week shows*): hours on a Saturday or Sunday still count in the
totals, and the page says what was on them. Days to come show what the plan gives if everything
goes to plan: each day's hours are taken off what is left, so it is least sure at the
end of the week. They are provisional and worked out afresh each time; nothing is
given out until the morning. Someone away gets no hours that day, and theirs wait for
them. A card already out counts as done to plan; before someone's card for
a working day goes out, an earlier one not sent doesn't, as the morning gives its
hours again. A delivery, or any step with nobody on it, is taken as
done on the day it is expected. The Director's page opens on the week ahead: this
week on a Monday, otherwise the coming one.

Who sees what on Job cards (ADR-074); the server decides, whatever is asked for:

| | Who is busy | Everyone, Days without a card | Timesheets |
|---|---|---|---|
| Supervisor, Workshop Manager, Director, CEO, Timekeeper, Admin | Everyone | Yes | Yes |
| A project's manager, while one of theirs is open | Everyone; clock times and overtime only with `view:time` as well | No | No |
| HR | Their own, as *My week* | No | Yes |
| Anyone else with a job card | Their own, as *My week* | No | No |
| A client's person | No | No | No |

## Business rules

| ID | Rule | Where it is enforced |
|---|---|---|
| PC-R01 | Only an approved Sales RFQ becomes a budget, on an open project, once | `ProjectBudgetService.accept` |
| PC-R02 | One budget is current per project; a replacement needs a reason | Partial unique index `project_budgets_one_current_key`; CHECK `project_budgets_superseded_check` |
| PC-R03 | A current budget's quotation can't be cancelled | `SalesRfqService.cancel` |
| PC-R04 | Hours allowed per trade = Σ hours × equipment line quantity | `labourByRole` |
| PC-R05 | A crew member is an active worker or contractor with a trade; planned hours > 0, to 2 places | `ProjectScheduleService.setCrew`; CHECK `project_step_crew_hours_check` |
| PC-R06 | Only the project's manager, Admin, or the Director or Workshop Manager standing in (ADR-093), changes a crew or the at-risk flag | `lockSchedule` / `projectFor` |
| PC-R28 | Only the project's manager, Admin, or the Director or Workshop Manager standing in (ADR-093), gives out weekend or closed-day work, to people on the step's crew, at most 24 hours a person a day, until the day's cut-off; what is on a card doesn't change | `ProjectScheduleService.setDayOffWork`; CHECK `day_off_work_minutes_check` |
| PC-R29 | Nobody adds work to a card or takes it off, starts a card, or records a day without one from the job card start date on | `PUT /job-cards/:id`; cards are made only by `tickJobCards` and `giveOutDayOffWork`, with no route to start one; `TimesheetService.create` |
| PC-R30 | Worked + unallocated = clocked less lunch, once a card is sent or closed, HR's times are in and the hours fit them; provisional until then; no effect on pay | `cardTotals` |
| PC-R32 | A clock-out before the clock-in is refused unless HR says it is a night shift, ending the next morning; equal times always are | `JobCardService.setClockTimes`, `checkClock` |
| PC-R34 | Who is busy returns everyone only to holders of `view:workload` and whoever manages an open project; anyone else gets their own rows, whoever they ask for. A crew's names and hours follow the same rule, plus whoever plans that project; others get the count and the total | `workloadScope`, `crewScope` |
| PC-R35 | Days to come are the plan walked forward by the rule the morning's cards go by; at most 184 days from today, and asking writes nothing | `planAhead`, `walkPlan`, `dayWork` |
| PC-R36 | A range is at most 184 days, and its figures are its days' added up, whichever days a week shows; the counts by status and the hours for pay cover the whole range, whatever page is listed | `checkRange`; `cardDays`, `otherDays`, `timesheetReport`, `workload` |
| PC-R07 | One day per person and date; clock-in on that date; a shift lasts at most 24 hours | Unique `timesheets_recipient_id_work_date_key`; CHECK `timesheets_clock_check`; `checkDay` |
| PC-R08 | Stretches lie inside the clock times, never overlap, and are on a step or an activity, not both | `checkDay`; CHECK `time_entries_target_check` |
| PC-R09 | Time is booked only to steps of started schedules (or done since) of open projects | `checkDay`, project row held `FOR SHARE` |
| PC-R10 | A person's days never overlap each other (a night shift into the next day) | `checkDay` |
| PC-R31 | A job card line needs a reason if, and only if, more was worked than planned, from the first minute; the day needs its own when it runs past midnight or the overtime window and HR's times are in | `lineProblem`, `runsLate` |
| PC-R11 | A day is submitted only with its clock-out and at least one stretch, and a note when it runs past midnight or the overtime window | `TimesheetService.submit`; CHECK `timesheets_submitted_check` |
| PC-R12 | A day is decided only by the Workshop Manager or the Director, never by anyone who recorded, changed or submitted it, nor the person whose day it is | `checkDecider` |
| PC-R33 | A day recorded without a job card is approved only with HR's clock times in, a clock-out, hours within them less lunch and every stretch inside them; those times are then the day's, and stay while it is approved | `dayHoldUp`, `TimesheetService.approve`, `JobCardService.setClockTimes` |
| PC-R13 | Only approved time counts as booked; sent-back time counts nowhere. A job card sent and waiting counts as not approved, as a recorded day does | `control.service.ts`, `job-card.sent.ts` |
| PC-R27 | Forecast hours = booked + not approved + left. On a step not done, left is what the person last said is still needed, on a job card approved or waiting; else planned less recorded | `ControlService.project`, `sentLeft`, `leftOf` |
| PC-R14 | Overtime: weekday before the ordinary start or from the overtime start, all Saturday, Sunday and public holiday time; each at its multiplier | `time-rules.ts` `splitTime`, `splitCost` |
| PC-R15 | A minute is judged by the South African day and time it falls in; a shift is split at midnight | `localParts` (UTC+2, ADR-041) |
| PC-R16 | Times are to the minute and never rounded; money is rounded half up to cents once per stretch | `splitCost`; CHECK `time_entries_times_check` |
| PC-R17 | More than the daily or weekly overtime limit is flagged, not refused | `dayFlags` |
| PC-R18 | Approval fixes the split, the trade's rate and the rules used | `TimesheetService.approve` (`rules` on the day) |
| PC-R19 | A project isn't completed or cancelled while a day with time on it isn't approved | `closingBlockers` |
| PC-R20 | A step with time on it isn't removed | `ProjectScheduleService.removeStep`; FK `time_entries_step_id_fkey` RESTRICT |
| PC-R21 | Material cost is the project's order lines: received, and still owed on placed orders; drafts are listed, not counted | `materialOf` |
| PC-R22 | Material issued and returned are quantities only, never added to cost | `materialsAccountability` (ADR-043) |
| PC-R23 | Other costs and delivery are shown at budget and marked not tracked | `ControlService.project` (D8) |
| PC-R24 | Rand figures only for `view:project_budget` or the project's own manager; margin also needs `view:sales_rfq` | `controlViewer`, server-side |
| PC-R25 | Capacity per person per month = working days × `projects.hoursPerDay`; load = recorded, or on job cards sent and waiting, + the hours left (PC-R27) spread over the step's remaining working days | `CapacityService.month` |
| PC-R26 | Every step of a day is kept, only added. A draft never submitted may be discarded (recorded for the wrong person or day): its events go with it, and its last state, without rates or costs, stays in the audit log | `timesheet_events`; `TimesheetService.discard` |

## Settings (Settings → Projects)

| Setting | Default | Effect |
|---|---|---|
| Hours in a working day | 8 | Capacity per person per working day |
| Ordinary time starts (weekdays) | 07:00 | Weekday time before it is overtime |
| Weekday overtime starts | 17:00 | Weekday time from it is overtime |
| Weekday overtime runs to | 24:00 | Time after it needs a note |
| Weekday overtime, Saturday, Sunday, Public holiday (× rate) | 1.5, 1.5, 2, 2 | Multipliers of the trade's hourly rate |
| Public holidays | none | Days whose time is at the public holiday rate. List them in Closed days too |
| Overtime flagged above (hours a day / a week) | 3 / 10 | Flags for the approver |

The defaults are the owner's answer of 2 December 2026. A change applies to
days saved or approved after it; an approved day keeps the rules it was
approved under.

## Before the first day is recorded

1. Give each worker and contractor their trade on Recipients (the store or the
   Workshop Manager).
2. Give the timekeeper an account with the Timekeeper role (Settings → Users).
3. List the year's public holidays in Settings → Projects, in Public holidays
   and in Closed days.
4. Check the workshop activities on Job cards → Days without a card.
5. Accept each running job's quotation as its budget, and plan the crews.

## What the figures can't show

- Supplier invoices aren't recorded, so other costs (crane hire,
  accommodation, travel) are at budget, and material "spent" is what was
  received at the order's price.
- Labour is priced at the quotation's rates and the overtime multipliers, not
  at wages: Project Control is not payroll. It gives the hours for pay, not the pay.
- Workshop consumables from Stores are overhead, not project spend (D9).
- HR marks leave, sickness and absence on working days only (step 4 of job
  cards); a day nobody has marked or recorded is a prompt, not a rule.
