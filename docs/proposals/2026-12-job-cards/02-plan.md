<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-013</b></td>
<td align="center"><b><i>Job cards review: the plan</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-013 updated=2026-12-14 by="Ntokozo Maselala" body=ebaca920ae88 -->

# Job cards review: the plan

**Status:** DRAFT · **Owner:** Product/Engineering · **Written against:** `main` at 8a4fe6ce plus the
change in pull request #243 (commit 0c5c8780), 14 Dec 2026

Phase 3 of the five changes asked for on 11 December 2026. The owner approved the prototype,
the models and every recommendation (Q5 to Q13) on 14 December 2026. This is how to build
them. Step 0 is pull request #243; each later step starts only when the owner says go.

The system as it is: [00-as-is.md](00-as-is.md). The models: [01-models.md](01-models.md).
Short paths are those of 00-as-is.md: `pc/` is the backend's `modules/project-control/`, `ops/`
its `modules/operations/`, `be/` the backend and `fe/` the frontend's `src/`.

## 1. The steps

One branch and one pull request each, in this order. Each leaves the system working.

| Step | Change | What a user notices | Migration | Estimate |
|---|---|---|---|---|
| 0 | Put in what was waiting (pull request #243) | Work planned during the day reaches unsent cards | None | 0.5 day |
| 1 | **C-2a** Only a manager allocates | No "Add work"; the project's manager gives out weekend work | 105 | 2 days |
| 2 | **C-2b** One word, Unallocated | One column, marked Provisional until it is settled | None | 1.5 days |
| 3 | **C-3** A reason only when over plan | A reason box appears on a line over plan, and nowhere else | 106 | 1 day |
| 4 | **C-4** HR types the clock times | 0700 and Tab; a night shift is asked about | None | 1.5 days |
| 5 | **I-6** Days without a card wait for HR too | They can't be approved before HR's times are in | None | 0.5 day |
| 6 | **C-5a** Who sees whom | A worker sees their own week; the Supervisor role | 107, 108 | 2 days |
| 7 | **C-5b** The week ahead | The Director opens on the coming week | None | 1.5 days |
| 8 | **C-6** Date ranges | Day, Week, Month or Custom on three tabs | 109 | 2.5 days |

About 13 working days, with tests and documents. ASSUMPTION: one developer, and a review of
each pull request within a day.

C-2 is two steps because they can go wrong in different ways: step 1 changes what a person may
do, step 2 only what the figures are called and how they are worked out.

Step 1 comes first because I-1 holds only once nobody can put other work on a card.

## 2. Decisions the plan rests on

| Question | Answer, 14 Dec 2026 | Built in |
|---|---|---|
| Q5 | Add work and the worker-started weekend card go. The project's manager allocates weekend work | Step 1 |
| Q6 | The formula: clocked, less lunch, less worked. Hours under plan show as variance **and** leave the clocked time unallocated | Step 2 |
| Q7 | Once a card is sent, the provisional figure uses the hours worked | Step 2 |
| Q8 | A late finish still needs a reason, once for the day | Step 3 |
| Q9 | Tab goes down the column | Step 4 |
| Q10 | A `SUPERVISOR` role; a project manager is whoever manages an open project; the CEO and Timekeeper keep what they see; HR keeps Timesheets and Clock times | Step 6 |
| Q11 | The week ahead is where Job cards opens for the Director. Sign-in lands where it does today | Step 7 |
| Q12 | A day without a card waits for HR's clock times | Step 5 |
| Q13 | A card with nothing on it can be sent | Step 1 |

Still open, each left in one place so that an answer is a small change:

| Question | Today's answer, kept | Where it is decided |
|---|---|---|
| Q1 Who types the hours worked | Only the worker | `needOwn`, `pc/job-card.service.ts:135` |
| Q2 The deadline | Midnight at the end of the next working day | A setting, `projects.jobCardCutOff`, from step 3 |
| Q3 Unallocated time and pay | No effect | Nothing in `paidSplit` reads it; a test keeps it so (step 2) |
| Q4 Who may allocate | The project's manager and Admin | `projectFor`, `ops/project-schedule.service.ts:356` |

### Found while planning

**X-12. Hours recorded without a card are a second way to self-allocate.** `checkDay`
(`pc/timesheet.service.ts:368-393`) takes any step of any started schedule, whoever is on its
crew, and any workshop activity. Once job cards have started, a person holding `record:time`
records their own day there (`needOwnDay`, `:308`). Taking "Add work" off the card alone would
leave this open, against I-1 and I-2. Step 1 closes it: from the day job cards start, no new
day is recorded without a card. Cards cover every working day, and step 1 adds weekends.

**Who sees pay hours.** 01-models.md said two things about the Supervisor and Timesheets. The
approved prototype shows a Supervisor Everyone and Timesheets, so the plan follows it.

## 3. Step 0: put in what is waiting

Pull request #243 holds the change that was waiting (`addNewWork`, `pc/job-card.job.ts:87`): work the
plan gains during the day joins today's unsent cards. Steps 1 and 7 build on it, and it touches
files that steps 1 to 8 also change.

- **Done:** merged on 14 December 2026, with this folder.
- **Before step 1:** record the test counts and the type-check of `main`, as the baseline for
  every later step.

## 4. Step 1, C-2a: only a manager allocates

**Done:** merged on 14 December 2026 (pull request #244).

### Behaviour

- A worker can't add work to a card, take a planned line off, or start a card.
- The project's manager, or an Admin, gives out weekend and closed-day work on the step: the
  day, the people and their hours. Each person must already be on the step's crew, so nobody
  is booked outside the plan.
- The card goes out at the start of that day, as on a working day. For a day already begun, or
  one just past whose deadline hasn't come, it goes out as soon as it is saved, so a Saturday
  call-out can still be put right on Monday.
- A card with no lines can be sent. It says "Nothing was allocated to you".
- From the job card start date on, no new day is recorded without a card (X-12).

### Files

| File | Change |
|---|---|
| `pc/job-card.service.ts` | Remove `workToAdd`, `changeWork`, `startDayOff`, `openWork` and `daysOff`. `save` loses `work` and the empty-card refusal (`:546`). `cardTotals`: a day off is never "overbooked", as it now has planned hours against a day of 0 |
| `pc/job-card.job.ts` | `issue` takes a day off's work from the new table; `tickJobCards` issues on a day that has some; `addNewWork` covers day-off cards |
| `pc/job-card.routes.ts` | Remove `POST /job-cards/mine`, `GET /job-cards/work`, `dayOffSchema`, and `added` and `removed` from the save body |
| `ops/project-schedule.service.ts` | `setDayOffWork`, beside `setCrew` and behind the same `lockStep`; the step view lists it |
| `pc/project-control.routes.ts` | The new route, followed by `newWorkOnCards` as the crew's is |
| `pc/timesheet.service.ts` | `create` refuses a day on or after the start date |
| `fe/components/JobCardSheet.tsx` | Remove `AddWork`, Take off and the `new:` lines |
| `fe/pages/JobCards.tsx` | Remove `DayOffForm` |
| `fe/components/ProjectControlDialogs.tsx` | "Weekend or closed-day work" beside a step's crew |
| `be/src/openapi/document.ts`, `fe/lib/jobCards.ts` | Follow the API |

### Migration 105, `day_off_work`

A new table; nothing existing changes.

| Column | Rule |
|---|---|
| `step_id`, `recipient_id`, `work_date` | Unique together; indexed by `work_date` |
| `minutes` | CHECK: above 0, at most 1440 |
| `set_by_id`, `updated_at` | Who allocated it, and when |

**Rollback:** drops the table. Cards already issued stay, with their planned hours. Weekend
work allocated for days to come is lost, so print it first.

### API

| Route | Change |
|---|---|
| `PUT /project-steps/:id/day-off-work` | New, with an idempotency key. Body `{ workDate, people: [{ recipientId, hours }] }`; the list replaces that day's. Planner only (403). Refused (400): a working day, someone not on the crew, a finished step, a day whose deadline has passed. Refused (409): someone marked away or whose card is already sent |
| `PUT /job-cards/:id` | `added` and `removed` are refused (400), not ignored, so an old open page can't seem to have saved work |
| `POST /job-cards/mine`, `GET /job-cards/work` | Gone |
| `POST /timesheets` | 409 on or after the start date: "Job cards cover this day" |

### What happens to what is there

- Cards already sent or approved keep their added lines and activities, as they were agreed.
- An unsent card keeps work added before the release and can still be sent. Nothing more can
  be added. From step 3, such a line has 0 planned, so its hours need a reason.
- A day recorded without a card before the release can still be changed, sent and approved.

### Tests

- **New, I-2:** a worker is refused by the API when sending `added`, when starting a card, when
  allocating weekend work, and when recording a day without a card. A Workshop Manager who
  doesn't manage the project is refused too.
- **New:** weekend work goes out on its day, once, even when two backends tick together; a
  Saturday put in on Monday goes out at once; an empty card is sent and approved.
- **New:** migration 105 rolls back.
- **Changed, because the owner changed the rule:** `job-card-edge-cases` `:110`, `:177` and
  `:384`; `job-cards` `:404` and the day-off group `:415-478`; `JobCards.test.tsx` `:91` and
  `:109`. Each becomes a test that the old path is refused, or that the new one works.

### Risks

| Risk | What is done |
|---|---|
| Real work not in the plan has nowhere to go, so it shows as unallocated | That is what I-1 asks for. The manager plans it, and it reaches the unsent card within five minutes, or at once when the crew is saved |
| A manager forgets weekend work | It can be put in until the deadline. After that the hours are still paid, as pay comes from the clock |
| This reverses the owner's decision of 8 December | Recorded in a new ADR-074 |

## 5. Step 2, C-2b: one word, Unallocated

### Behaviour

One function works the figure out, `cardTotals` (`pc/job-card.service.ts:91`):

| HR's times | Card | Unallocated | Provisional? |
|---|---|---|---|
| In | Sent, approved or closed | max(0, clocked less lunch − worked) | No |
| In | Not sent yet | max(0, clocked less lunch − planned) | Yes |
| Not in | Not sent yet | max(0, standard day − planned) | Yes |
| Not in | Sent | max(0, standard day − worked) (Q7) | Yes |
| Not in | Closed at zero | The standard day | Yes |

- Worked is 0 on a card closed at zero, so its clocked hours are all unallocated (X-5).
- With no clock-out, clocked is 0 (I-9).
- A day off has no standard day, so before HR's times it shows 0, provisional.
- ASSUMPTION: the second row. The definition asked for doesn't cover a card not sent after HR's
  times are in; using the plan avoids showing the whole day as unallocated until it is sent.

Variance is worked − planned, per line and for the day, and is blank until the card is sent.
It is never added to Unallocated.

### Files

| File | Change |
|---|---|
| `pc/job-card.service.ts` | `cardTotals` returns `unallocatedMinutes`, `provisional`, `varianceMinutes`, `overbookedMinutes`; `plannedUnallocatedMinutes` goes |
| `pc/job-card.reports.ts` | `notPlannedMinutes` goes; "idle" becomes "unallocated" in names and text |
| `pc/job-card-pdf.ts:55` | "Unallocated (provisional)" |
| `pc/timesheet-report.ts` | An Unallocated column in the rows and the Excel export, with "Provisional" beside it |
| `fe/pages/JobCards.tsx`, `fe/components/JobCardSheet.tsx`, `fe/lib/jobCards.ts` | Every place in 00-as-is.md section 6. "Booked" becomes "Worked" where the card isn't approved yet (I-8) |

The sheet used to work the figure out again as a person typed. Built as the approved prototype
has it instead: the server's figure, by the plan until the card is sent, so there is one function
in all. On their own card, the person typing sees hours worked and
over or under plan follow what they type. The server's variance, which everyone else sees, stays
blank until the card is sent.

**Migration:** none. No unallocated figure is stored. **Settings:** none;
`projects.hoursPerDay` is the standard day.

**API:** `plannedUnallocatedMinutes` and `notPlannedMinutes` go and the four fields above come,
on the cards, Who is busy and the timesheet report. The frontend ships with it; nothing else is
known to read them.

### Tests

- **New:** the five rows above, and the three worked examples of 01-models.md: 2 h
  unallocated and +1 h over; 7 h 31 min; and 0 h, held.
- **New, I-1:** over a spread of clock times, plans and hours, worked + unallocated = clocked
  less lunch whenever the card is settled and the hours fit.
- **New, Q3:** the same clock times pay the same whatever is unallocated.
- **New, the words:** a test reads the source of the job card screens, the printed card and the
  export, and fails on "not planned", "unplanned", "no planned work" or "nothing planned". "Not
  planned yet" on a step with no dates (`fe/lib/projectSchedule.ts:54`) is not a person's
  hours and stays.
- **Changed:** `job-cards` `:336`, `JobCards.test.tsx` `:66` and `:254` for the new names.

**Risk:** figures people have seen will change, most on cards not sent yet. Tell the workshop
on the day: Unallocated now means one thing.

## 6. Step 3, C-3: a reason only when over plan

### Behaviour

- A line needs a reason if, and only if, its worked minutes are more than its planned minutes.
  No tolerance: one minute over counts. The check is on sending, not on saving for later.
- Not started, finished with no hours, under plan, and more still needed no longer need one. A
  note can still be given on any line.
- Hours worked, whether it is finished, and the hours left are still asked for as today.
- A day that runs past midnight or the overtime window needs one reason for the day, apart from
  the lines. As today, it is asked for when HR's times are in before sending; otherwise the
  approver is told it is missing.

### Files

| File | Change |
|---|---|
| `pc/job-card.rules.ts` | `lineProblem` (`:76-92`); `REASON_TOLERANCE` and the "slower" rule go; `cutOff` takes the hour |
| `pc/job-card.service.ts` | `save` takes `lateReason`; `lateWithNoReason` reads it; the posted day's note includes it |
| `pc/job-card.routes.ts` | `lateReason` in the save body |
| `fe/components/JobCardSheet.tsx`, `fe/lib/jobCards.ts` | The box becomes required on a line over plan, named as such for screen readers; `linesBody` checks it before sending |
| `be/src/modules/settings/settings.service.ts`, `fe/pages/SettingsSections.tsx` | The deadline setting |

### Migration 106, `late_reason_and_cut_off`

- `job_cards.late_reason`, optional text.
- The setting `projects.jobCardCutOff`, starting at `24:00`: the time on the next working day
  when an unsent card closes. Allowed from `06:00` to `24:00`. It is read when a card's deadline
  is set, so changing it doesn't move the deadline of cards already out. This is the hook for Q2.

**Rollback:** drops the column and deletes the setting's row. Late reasons given since are
lost; the posted days keep them in their notes.

### API

`PUT /job-cards/:id` takes an optional `lateReason` (up to 500 characters), and the card
returns it. Refusals stay 400, naming the job: "AFRI-1901 Weld frame: it took 1 h longer than
planned. Say why."

### Tests

- **New:** at plan, one minute over, and one minute under; over with only spaces as the reason;
  not started with none; all at the API as well as in the rules.
- **New:** cards sent under the old rule load, and can be approved, with any mix of reasons.
- **New:** the deadline at 12:00 and 24:00, over a weekend and a closed day, in South African
  time; migration 106 rolls back.
- **Changed, because the rule changed:** `job-card.rules.test.ts:22-39`, `job-cards` `:178`,
  `job-card-edge-cases` `:459` and `:496`.

### Risk

A late project explains itself from these reasons (`delays`, `pc/job-card.reports.ts:73`). It
will have fewer: those of work over plan, and cards never sent. If that proves too little, a
note can be asked for on work not started, which is the owner's call.

## 7. Step 4, C-4: HR types the clock times

### Behaviour

- `0700`, `700`, `7:00` and `07:00` all become `07:00` on leaving the box. `2515`, `7` and
  `24:00` are refused in words, and what was typed stays there to be put right.
- Tab goes to the next person's time in, then from the last to the first time out, then to Save.
  Shift+Tab goes back. People whose day is approved are skipped.
- A time out before the time in is a question: fix it, or say it is a night shift. Nothing is
  saved until it is answered. Equal times are refused.
- The upload stays, with the same boxes and the same question. Where the file itself shows the
  morning after, the row says "Finished the next morning", and HR still confirms it.

### Files

| File | Change |
|---|---|
| `fe/lib/clockTime.ts` | New: `readClock(text)`, giving `HH:MM` or why not |
| `fe/components/ClockInput.tsx` | New: the text box, used by both screens |
| `fe/pages/JobCards.tsx` (`ClockForm`), `fe/components/ClockUpload.tsx` | Use it; the night shift question |
| `fe/lib/jobCards.ts:24` | `shiftMinutes` takes whether it is a night shift and no longer guesses |
| `pc/job-card.service.ts:699-735` | Refuses out before in unless `night` is set (`:721` is the silent rule today) |
| `pc/job-card.routes.ts:48` | `night` in the body |

**Migration and settings:** none. Times already saved keep their date, so an old night shift is
read back as one and isn't asked about again.

**API:** `PUT /clock-times/:date` takes `night?: boolean` for each person, and
`GET /clock-times/:date` returns it. Out before in without it is 400: "Sipho Ndlela: the time
out is before the time in. Fix it, or say it is a night shift." `load:clock_times` is still
needed, and only HR and Admin hold it. The server still takes `HH:MM` alone.

Moving with Tab is done on the key itself, not by numbering the boxes, so the rest of the page
keeps its order for screen readers.

### Tests

- **New:** `readClock` over every form above, and 00:00, 23:59, 24:00, 0760 and letters.
- **New:** Tab down a column of three with one approved; Shift+Tab back; nothing is sent while a
  question is open.
- **New, API:** out before in with and without `night`; a night shift over 14 hours still asks;
  a Workshop Manager is refused.
- **Changed:** tests that load a night shift now say so (`job-card-edge-cases` `:496`).

**Risk:** a page left open over the release can't save a night shift. It is refused in words,
and reloading fixes it.

## 8. Step 5, I-6: days without a card wait for HR too

After step 1 these are only days before job cards started, or begun before the release.

- **Rule:** `TimesheetService.approve` (`pc/timesheet.service.ts:594`) refuses a day until HR's
  row in `clock_times` is there with a time out, and while its hours are more than HR's, less
  lunch, or fall outside HR's times. The approver sends it back. HR's times, not those typed
  with the day, are then kept as the day's clock times.
- **Files:** `pc/timesheet.service.ts`; `fe/pages/Timesheets.tsx` shows why it waits, as a card
  does.
- **Migration, settings:** none. Days already approved aren't touched.
- **API:** `POST /timesheets/:id/approve` answers 409 with the reason, as a card's does.
- **Tests, new:** refused with no HR times, with no time out, and with too many hours; approved
  once they are right. **Changed:** `project-control` `:319`, `:337` and `:360`, and
  `job-card-edge-cases` `:435`, load HR's times first, through a helper.
- **Risk:** while job cards are switched off, HR must load times for every day recorded by hand.
  That is what I-6 says. Make sure HR knows before this goes live.

## 9. Step 6, C-5a: who sees whom

### Behaviour

| | Who is busy | Everyone | Timesheets |
|---|---|---|---|
| Right needed | `view:workload`, or managing an open project; otherwise own rows only | `view:workload` and `view:time` | `view:time` |
| Supervisor (new), Workshop Manager, Director, CEO, Timekeeper, Admin | Everyone | Yes | Yes |
| A project's manager with no other role | Everyone | No | No |
| HR | Own, if linked | No | Yes |
| Anyone else with a card | Own, as "My week" | No | No |
| Client | Refused, as today (`client-fence.ts`) | No | No |

- The server works out whose rows come back, in one function, `workloadScope`. Someone with only
  their own who asks for another person gets their own rows, never the other's.
- Clock times and overtime are in the answer only for those who hold `view:time`.
- **Crews (X-7):** a schedule gives names and hours only to those who see workload, plan that
  project, or are the person. Others get how many people and the total hours.
- The Supervisor can't approve, allocate, record time or load clock times.

### Files

| File | Change |
|---|---|
| `be/src/shared/permissions.ts`, `be/prisma/schema.prisma`, `be/src/db/seed.ts`, `be/src/modules/identity/user.routes.ts:10` | The role and the permission |
| `pc/workload.service.ts` | New: the answer for a range, and `workloadScope` |
| `pc/job-card.routes.ts` | The new route; `view:workload` as well on `/job-cards/day`, `/print` and `/waiting` |
| `ops/project-schedule.service.ts:182`, `ops/project.routes.ts:195-217` | Crews cut by viewer |
| `fe/hooks/usePermissions.ts`, `fe/api/authService.ts`, `fe/pages/SettingsSections.tsx`, `fe/mock/mockApi.ts` | The role and `workload:view` |
| `fe/pages/JobCards.tsx`, `fe/api/landingPath.ts` | Tabs by role; a Supervisor alone lands on Job cards |
| `fe/components/ProjectControlPanel.tsx`, `ProjectBlocks.tsx`, `ProjectStepForm.tsx`, `fe/pages/ProjectDetail.tsx`, `fe/lib/projectReportExport.ts` | Read a crew that may be only a count |

### Migrations 107 and 108

- **107 `supervisor_role`:** adds the value to `RoleName`, alone, as PostgreSQL can't use a new
  value in the transaction that adds it. **No rollback:** a value can't be removed. Unused, it
  does nothing.
- **108 `view_workload`:** the permission, the role, and grants to Admin, Workshop Manager,
  Director, CEO, Timekeeper and Supervisor; `view:time` to Supervisor. **Rollback:** takes the
  grants, the permission and the role away. Anyone who was only a Supervisor is left with no
  role, so reassign them first.

### API

`GET /job-cards/workload?from&to&recipientId&page`, up to 184 days and 50 people a page:

```json
{
  "from": "2026-12-14", "to": "2026-12-20", "scope": "all", "by": "day",
  "people": [{
    "recipient": { "id": "…", "name": "Sipho Ndlela", "trade": "Welder" },
    "totals": { "plannedMinutes": 420, "workedMinutes": 0, "varianceMinutes": null, "unallocatedMinutes": 60, "provisional": true },
    "periods": [{ "from": "2026-12-14", "to": "2026-12-14", "status": "OPEN", "plannedMinutes": 420, "workedMinutes": 0,
      "varianceMinutes": null, "unallocatedMinutes": 60, "overbookedMinutes": 0, "provisional": true, "projected": false }]
  }],
  "totals": {}, "nextPage": null
}
```

`by` is the server's choice: days for a range of up to 14 days, weeks for one of up to 100 days, months for a longer one. `GET
/job-cards/busy/:date` goes once the screen uses this.

### Tests

- **New, the matrix:** one test for each role in the code, against each of the routes above.
- **New:** a worker asks for a colleague by id, and gets only themselves; a project manager gets
  no clock times, and loses everyone when their last open project closes.
- **New:** a storekeeper reading a schedule gets no names or hours; its manager does.
- **New:** a Supervisor is refused approving, allocating and loading; 108 rolls back.

**Risk:** HR loses Everyone, Who is busy and Days without a card. They keep Timesheets, which
they pay from, and it lists the same days. Any storekeeper or salesperson who used crew names on
a project page loses them there. The Capacity page, which Sales and project managers use, stays
as it is.

## 10. Step 7, C-5b: the week ahead

### Behaviour

- Who is busy answers for days to come with what the plan gives, marked `projected` and
  provisional.
- The Director's Job cards page opens there: this week on a Monday, otherwise the coming Monday
  to Sunday.

### How it is worked out

`workFor` (`pc/job-card.service.ts:354`) can't simply be asked for Friday: it assumes no work is
done before then, so it would give the same hours out again. Its rule for one day becomes a
function without a database, `dayWork(state, day)`, and then:

1. Start from what each person has left on each open step, as today, less what is planned on
   cards already out and not sent.
2. For each working day, give out the day's work with `dayWork`, and take it off what is left.
3. A step whose people all have nothing left counts as done, which opens the steps after it from
   the next day.
4. On a day off, only weekend work allocated in step 1 counts. Someone marked away gets none.

The morning's cards use the same `dayWork`, so the view and the cards can't drift apart.

**Files:** `pc/job-card.rules.ts` (`dayWork`), new `pc/plan-ahead.ts`, `pc/job-card.service.ts`,
`pc/workload.service.ts`, `fe/pages/JobCards.tsx:55`. **Migration, settings:** none. **API:** the
same route, with `projected: true` on days to come. Nothing is written.

### Tests

- **New, rules:** a 20 h step at 8 h a day gives 8, 8, 4 and then nothing; the next step starts
  the day after; hours with no daily figure spread to the step's end; a closed day, leave and
  weekend work.
- **New, I-4:** the first day of the view equals the cards the morning then issues.
- **New:** asking for the week ahead writes no card and no line.

**Risk:** it assumes everything goes to plan, so it is least sure at the end of the week. The
screen says Provisional, and it is worked out afresh each time.

## 11. Step 8, C-6: date ranges

### Behaviour

- Who is busy, Everyone and Timesheets share one control: Day, Week, Month, Custom, with back,
  forward and "Last 3 months". At most 184 days.
- A week is Monday to Sunday, as weekly overtime already is. A setting shows all seven days or
  only Monday to Friday. Hours on a hidden day still count in the totals, and the screen says so
  when there are any.
- Totals are shown for each person. Opening a person shows their week, and each day's card from
  there for those who may open it.

### Files

| File | Change |
|---|---|
| `fe/components/RangePicker.tsx`, `fe/lib/range.ts` | New: the control and its South African dates |
| `fe/components/PersonWeek.tsx` | New: a person's week |
| `fe/pages/JobCards.tsx` | The three tabs use them |
| `pc/workload.service.ts` | Weeks and months; pages of people |
| `pc/timesheet-report.ts`, `pc/job-card.routes.ts:40` | Pages of rows; 184 days |
| `be/src/modules/settings/settings.service.ts`, `fe/pages/SettingsSections.tsx` | The week setting |

### Speed

One SQL query adds up each card's lines and joins its clock times, giving one small row for each
person and day. `cardTotals` then turns that row into the figures. The lunch rule and the rules
kept with an approved day stay in that one function: writing them again in SQL would make a
second definition that could disagree with the first.

Timesheets fetches its rows 100 at a time. The counts by status and the pay totals cover the
whole range and come from the small rows. The Excel export still holds the whole range.

**Target:** 60 people over 184 days, about 8 000 cards, in under a second on the CI database. If
`EXPLAIN` shows the existing indexes on `work_date` aren't used, add one in migration 109.

### Migration 109, `week_days_setting`

`projects.weekDays`: `all` (the start) or `working`. **Rollback:** deletes its row.

### API

`GET /job-cards/timesheets` gains `page` and returns `nextPage`, `counts` by status and `pay` for
the whole range. Both it and the workload route refuse over 184 days (400).

### Tests

- **New:** a range's totals equal the sum of its days, for a mix of card states; a week across a
  month and a year end; the totals are the same under both week settings.
- **New:** everyone is on exactly one page; the target above, with made-up people.
- **New, browser:** pick three months, open a person, go back a week, at phone width too.
- **Changed:** `job-card-edge-cases` `:398` (92 days becomes 184), `JobCards.test.tsx` `:223`.

**Risk:** pay totals move from adding listed rows to adding small rows. A test compares the two
over the same data before the old way is removed.

## 12. The rules, and the test that holds each

| Rule | Test | Step |
|---|---|---|
| I-1 Allocated or unallocated, no third | Worked + unallocated = clocked less lunch | 2 |
| I-2 Only a manager or Admin allocates | Every self-allocation path refused by the API | 1 |
| I-4 Project hours come only from planning | A card's lines equal the plan's; the week ahead writes nothing | 1, 7 |
| I-6 No approval without HR's times | Cards (there today) and days without one | 5 |
| I-7 Nobody approves their own hands' work | There today; run again with the Supervisor role | 6 |
| I-8 Only approved time counts | There today; the project figures don't change on sending | 2 |
| I-9 Unsent closes at zero; no clock-out is zero | There today; run again with the deadline setting | 3 |
| South African time | Deadline, week and month edges around 22:00 UTC | 3, 8 |

## 13. Doing each step

1. Branch from `main`. Run the type-check, lint and all tests, and keep the counts.
2. Build the change with its tests. A test that contradicts a new rule is changed only if it is
   listed above, and the pull request says which and why. Any other failure is a fault to fix.
3. Run them again, with the integration tests on a throwaway database, the migration drift check
   and the rollback test. Check the screen in a browser as each role it touches.
4. Update the documents, and `npm run docs:stamp`:
   - Business Rules AFRI-OMS-02-004 (`business-rules.md`): the rules in section 12, as each is
     built. Only I-7, I-8 and I-9 are there today.
   - `project-control.md` (its job cards section and PC-R rules), `database-schema.md`, the
     decision log, `CHANGELOG.md`, and the list of rollbacks in `AGENTS.md`.
   - A new **ADR-074** in step 1: only a manager allocates, reversing the part of ADR-073 of 8
     December. Later steps add to it.
5. Open the pull request, and stop. The next step starts when the owner says go.

**Going live.** Back up the database, then run the migration, then start the backend and frontend
together, outside working hours. Steps 1, 3 and 6 change what people do each day, so tell them
the day before. To undo a step, put the code back first and then run its rollback, newest first.

## Assumptions

- ASSUMPTION: job cards are not yet relied on for pay, so a change in what is asked for can go live step by step.
- ASSUMPTION: the estimates are working days for someone who knows this code, and leave out waiting for review.
- ASSUMPTION: migration numbers follow on from 104; another change merged first moves them.
- ASSUMPTION: a person given weekend work must be on the step's crew already; the manager adds them there first.
- ASSUMPTION: after HR's times are in, a card not sent yet shows clocked less planned, as provisional.
- ASSUMPTION: the Capacity page stays as it is, though it shows people's load to Sales and project managers.
- ASSUMPTION: the measure "% of steps over plan" stays a model only, as asked; `job_card_lines` already keeps what it needs.
