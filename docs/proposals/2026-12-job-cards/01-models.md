<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-012</b></td>
<td align="center"><b><i>Job cards review: the models</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-012 updated=2026-12-14 by="Ntokozo Maselala" body=826814174941 -->

# Job cards review: the models

**Status:** DRAFT · **Owner:** Product/Engineering · **Last verified against code:** 0c5c8780 (pull request #243), 14 Dec 2026

Phase 1 of the five changes asked for on 11 December 2026. How the day works, how a timesheet
moves, how the hours add up, who sees what, and what changes. The system as it is, with its
line references, is in [00-as-is.md](00-as-is.md); X-1 to X-11 below are its section 8. The
models show the system **as it would be**. Where that depends on an answer still to come, it
says so.

## 1. A day, from plan to plan

```mermaid
flowchart TB
  subgraph PM["Project manager or Admin"]
    P1["Plan steps, crew and hours a day (I-2, I-4)"]
    P2["Plan more work for today"]
  end
  subgraph SYS["System"]
    S1["07:00: issue one card each, from the plan"]
    S2["Put the new work on cards not sent yet"]
    S3{"Sent by the deadline? (Q2)"}
    S4["Close at zero (I-9)"]
    S5["Work out unallocated and variance"]
    S6["Post the hours and move the plan (I-8)"]
  end
  subgraph W["Worker"]
    W1["See my job card"]
    W2["Enter hours and whether it is finished"]
    W3["Give a reason where worked is over planned (C-3)"]
    W4["Send"]
  end
  subgraph HR["HR"]
    H1["Type or upload clock times (C-4)"]
    H2{"Time out after time in?"}
    H3["Say if it is a night shift, or fix it"]
  end
  subgraph WM["Workshop Manager, or Director standing in"]
    A1{"Clock times in? (I-6)<br/>Not my own hands' work? (I-7)"}
    A2["Approve"]
    A3["Send back with a reason"]
  end
  P1 --> S1 --> W1 --> W2 --> W3 --> W4 --> S3
  P2 --> S2 --> W1
  S3 -- No --> S4
  S3 -- Yes --> S5
  H1 --> H2
  H2 -- Yes --> S5
  H2 -- No --> H3 --> H2
  S5 --> A1
  A1 -- Yes --> A2 --> S6 --> P1
  A1 -- Wrong hours --> A3 --> W2
  S4 -. reopened .-> W2
```

Nothing leads from the worker to the plan: a worker who did work that isn't on the card tells
their manager, who plans it, and it joins the card if it isn't sent yet. Until then that time
is unallocated (I-1). Who in the workshop may plan is Q4.

## 2. A timesheet day

The states are those in the code (`JobCardStatus`), so no migration is needed.

```mermaid
stateDiagram-v2
  [*] --> Draft: Card issued from the plan (I-4)
  Draft --> Draft: Save. Only its own person (Q1)
  Draft --> Submitted: Send [every line answered, a reason on each line over plan (C-3), before the deadline]
  Submitted --> Draft: Taken back by its own person, not yet decided
  Submitted --> SentBack: Sent back with a reason [not their own hands (I-7)]
  Submitted --> SentBack: HR's clock shows fewer hours than booked
  SentBack --> Submitted: Put right and sent [same guards as Send]
  Submitted --> Approved: Approve [clock times in (I-6), WM or Director, not their own hands (I-7)]
  Draft --> ClosedAtZero: Deadline passed (I-9)
  SentBack --> ClosedAtZero: New deadline passed (I-9)
  ClosedAtZero --> SentBack: Reopened with a reason (I-7)
  Approved --> SentBack: Reopened with a reason (I-7), its hours no longer count (I-8)
  Approved --> [*]
```

| State here | In the code | Counts towards booked hours and cost |
|---|---|---|
| Draft | OPEN | No |
| Submitted | SUBMITTED | No, shown as waiting (I-8) |
| Sent back | RETURNED | No |
| Approved | APPROVED | **Yes** |
| Closed at zero | CLOSED | No, zero hours worked |

## 3. How the hours add up

For one person and one day:

| Figure | Formula |
|---|---|
| Clocked, less lunch | Out − in − the part of lunch they were at work for. **0 with no clock-out** (I-9) |
| Planned | Σ hours planned on allocated steps |
| Worked | Σ hours entered on allocated steps. 0 when the card closed at zero (I-9) |
| **Unallocated** | max(0, clocked less lunch − worked) |
| **Unallocated, provisional**, until HR loads the times | max(0, standard day − planned). The standard day is `projects.hoursPerDay`, 8 |
| **Variance**, per step and in total | Worked − planned: over (+) or under (−). Always shown as its own figure, never added to Unallocated |

Every clocked hour is in one of two places: worked on an allocated step, or unallocated (I-1).
Variance isn't a third place. It compares two figures and takes no hours of its own.

```mermaid
flowchart LR
  C["Clocked, less lunch"] --> A["Allocated: worked on planned steps"]
  C --> U["Unallocated: the rest"]
  A --> V["Compared with the plan: over or under (variance)"]
```

### Worked examples

| | (a) Over plan | (b) Nothing planned | (c) No clock-out |
|---|---|---|---|
| Clocked | 07:00 to 16:00, 9 h | 07:29 to 16:00, 8 h 31 min | 07:00, no time out |
| Less lunch, 12:00 to 13:00 | 8 h | 7 h 31 min (7.52 h) | 0 h |
| Planned | 5 h | 0 h | Say 5 h |
| Worked | 6 h | 0 h | Say 5 h entered |
| **Allocated** | **6 h** | **0 h** | **0 h counted** |
| **Variance** | **+1 h, a reason is required** | 0 h | Not judged yet |
| **Unallocated** | **2 h** | **7 h 31 min (7.52 h)** | **0 h** |
| Before HR loaded the times | 3 h provisional (8 − 5) | 8 h provisional (8 − 0) | 3 h provisional (8 − 5) |
| Can be approved? | Yes | An empty card isn't sent today, see X-11 | No, held until HR puts the time out right |

In (a) the extra hour never shows as unallocated: 6 + 2 = the 8 hours clocked.

### Where the definition needs a decision

**Hours under plan (X-3).** Planned 5 h, worked 3 h, clocked 8 h less lunch.

| Reading | Unallocated | Variance | Adds up to the 8 h clocked? |
|---|---|---|---|
| **1. The formula (used here, RECOMMENDED)** | 5 h | −2 h | Yes: 3 + 5 |
| 2. Under plan is never unallocated | 3 h | −2 h | No: 2 h are in neither, a third category, against I-1 |

**A sent card before HR loads (X-4).** Planned 5 h, worked 6 h, no clock times yet. As
asked, it reads 3 h provisional (8 − 5), and drops to 2 h once HR loads 07:00 to 16:00. Using
the hours worked once the card is sent would show 2 h from the start. The prototype does what
was asked; using the hours worked is RECOMMENDED, because the figure then changes only when
the clock disagrees.

**A card with nothing planned (X-11).** If a worker can't add work (I-2), a card with no lines
can't be filled in, and today an empty card can't be sent, so it would close at zero as if
the person had failed to send it. RECOMMENDED: let it be sent as it is ("Nothing was allocated
to me"), so the day reads as unallocated, not as missing.

### A measure to add later: steps over plan

Modelled only, not to be built yet.

> % of steps over plan = lines with worked > planned ÷ lines with hours planned, × 100, for
> one person over a range of dates.

- It counts approved cards only (I-8), so it changes when a day is reopened.
- A step worked on three days counts as three: the plan is judged each day.
- Example: 10 planned lines in a week, 3 over plan, gives 30%.
- It reads the hours already kept on `job_card_lines`, so it needs no new data.
- It says nothing of why. The plan may have been too tight, so it starts a conversation about
  the planning as much as the person.

## 4. Who sees what (C-5)

"Asked for" is the brief; "role in the code" is where it would land.

| Asked for | Role in the code | My job card | Who is busy | Everyone, Timesheets | Clock times | Approve | Allocate (Q4) |
|---|---|---|---|---|---|---|---|
| Worker | No role: a person whose `recipients.user_id` is the account | Own | **Own only** | No | No | No | No |
| Supervisor | **None** (R-1) | Own, if linked | Everyone | Everyone | No | No | Q4 |
| Workshop Manager | WORKSHOP_MANAGER | Own, if linked | Everyone | Everyone | No | Yes (I-7) | Q4; today only on projects they manage |
| Project Manager | **None**: `projects.manager_id` (R-2) | Own, if linked | Everyone | R-2 | No | No | Yes, their own projects |
| Director | DIRECTOR | Own, if linked | Everyone, **opens on the week ahead** | Everyone | No | Yes, standing in (I-7) | Q4; today only on projects they manage |
| HR | HR | Own, if linked | R-3 | Timesheets, for pay | **Yes** | No | No |
| Admin | ADMIN | Own, if linked | Everyone | Everyone | Yes | Only holding one of the two roles | Yes |
| (not on the list) | CEO | Own, if linked | R-3: everyone today | R-3: everyone today | No | No | No |
| (not on the list) | TIMEKEEPER | Own, if linked | R-3: everyone today | R-3: everyone today | No | No | No |
| (not on the list) | STORE_CONTROLLER, PROCUREMENT, APPROVER, PROCUREMENT_MANAGER, SALES, QUALITY_ENGINEER, TECHNICIAN, VIEWER | Own, if linked | Own only | No | No | No | No |
| (not on the list) | CLIENT | No | No | No | No | No | No |

Roles that aren't clear:

- **R-1 Supervisor.** RECOMMENDED: a new `SUPERVISOR` role that sees and approves nothing. It
  needs a migration adding an enum value, which can't be rolled back.
- **R-2 Project Manager.** RECOMMENDED: whoever manages an open project, as the Capacity page
  already decides (`pc/project-control.routes.ts:117-126`), with no new role. Who is busy
  only, since Timesheets shows hours for pay.
- **R-3 CEO, HR and Timekeeper.** They see everyone today and the list leaves them out. Taking
  it away from HR would cost them the Timesheets page they pay from. RECOMMENDED: the CEO
  keeps everything, HR keeps Timesheets, the Timekeeper keeps what they have until that role
  is retired.

Who is busy would get a permission of its own (RECOMMENDED: `view:workload`), so a project
manager sees who is busy without the clock and pay hours behind `view:time`. A Supervisor gets
both, as the approved prototype shows. The server decides whose rows come back: without it, only the caller's own, whatever is asked for.

## 5. As it is, and as it would be

### C-2 One word: Unallocated

| | Today | To be |
|---|---|---|
| *Everyone*, a day | Two columns, Not planned and Unallocated | One, Unallocated, marked Provisional until HR loads the times |
| Over or under plan | Not shown; the difference is left to the reader | Its own column, "Over or under plan" |
| *Who is busy* totals | Booked, Unallocated, Not planned that morning, Overtime | Allocated, Over or under plan, Unallocated, Overtime |
| My job card | "3 h of this day has no planned work. Add what you work on." | "3 h unallocated (provisional)" |
| The printed card | "Not planned 3 h" | "Unallocated (provisional) 3 h" |
| API | `plannedUnallocatedMinutes`, `notPlannedMinutes` | `unallocatedMinutes`, `provisional`, `varianceMinutes`, and `overbookedMinutes` (which only the negative of the old field said) |
| A closed card | The standard day | The clocked hours, all unallocated (X-5) |
| Excel | No unallocated figure | A column for it, as it is asked for in exports |

### C-3 A reason only when over plan

| | Today | To be |
|---|---|---|
| Over plan | Reason, beyond 15 minutes | Reason, from the first minute |
| Under plan, not started, more still needed | Reason | None required; a note may be given |
| Finished with no hours | Reason | None required |
| A day off | Reason | Follows the same rule: with nothing planned, any hours are over plan |
| Past midnight or the overtime window | Reason on some line | One reason for the day, apart from the steps, as it is about overtime (Q8) |
| The screen | One box, always there | A required box appears on a line once it is over plan |
| Old records | — | Load as they are. The rule is checked only on sending, so no migration |

### C-4 HR types the clock times

| | Today | To be |
|---|---|---|
| The box | The browser's time box with its picker | A text box: 0700, 7:00 and 07:00 all become 07:00 |
| Range | The browser's | 00:00 to 23:59, said in words when wrong |
| Out before in | Silently the next morning | A warning; saved only once HR says it is a night shift. The server refuses it otherwise |
| Out equal to in | Refused by the server | Refused on the screen too |
| Tab | In, out, then the next person | Down the column: the next person's time in, then every time out |
| The upload | There | Kept, with the same boxes and the same night shift question |

### C-5 Who is busy, by role

| | Today | To be |
|---|---|---|
| A worker | No tab; the API refuses | Their own week; the API returns only their rows |
| Crews through the API | Any signed-in person reads all names and planned hours (X-7) | Names and hours only for those who see workload, plan the project, or are the person |
| Project manager, supervisor | No | Everyone |
| Director | Opens on Everyone, today | Opens on Who is busy, the coming Monday to Sunday |

### C-6 Date ranges

| | Today | To be |
|---|---|---|
| Who is busy, Everyone | One day | Day, Week, Month or Custom |
| Timesheets | From–to, up to 92 days | The same control; up to 184 days |
| Totals | Per day | Per person over the range |
| Opening a person | One day's card | Their week, with each day's card one click away |
| Days ahead | Who is busy is empty | What the plan gives, as provisional |
| Speed | Every card and line read into memory | Added up in the database by person and day; the list of days fetched a page at a time |

**The week** runs Monday to Sunday, as weekly overtime already does
(`projects.weeklyOvertimeLimit`). A new setting, `projects.weekDays`, shows Monday to Sunday
or working days only. It changes which days are shown; hours worked on a hidden day still
count in the totals, so a total never depends on the setting.

**Looking ahead needs new code.** Today's forecast works out each future day as if no work is
done in between (`pc/job-card.service.ts:354-370`), so asking it for Friday would give out the
same hours again. The week ahead has to walk the plan forward day by day, using up each
person's hours, and follow the expected dates of steps whose turn hasn't come.

## 6. Open questions

Not decided here. The four asked to be kept open:

| | Question | What the code does now | The hook to leave |
|---|---|---|---|
| Q1 | Who types the hours worked? | Only the worker (owner, 8 Dec 2026) | One function decides it (`needOwn`) |
| Q2 | The deadline: 12:00 or midnight on the next working day? | Midnight | A setting, `projects.jobCardCutOff`, starting at 24:00 |
| Q3 | Does unallocated time affect pay? | No | None: the system only reports it |
| Q4 | Which roles may allocate? | The project's manager and Admin | One function decides it (`projectFor`) |

Found while modelling. **The owner accepted every recommendation below on 14 December 2026**;
how each is built is in [02-plan.md](02-plan.md).

| | Question | For | Accepted |
|---|---|---|---|
| Q5 | Should Add work and the worker-started weekend card go? They are the self-allocation I-2 rules out, and were the owner's decision on 8 December (X-1). If so, who gives out weekend work? | C-2 | Yes. The project's manager allocates a weekend day, and the card goes out that morning |
| Q6 | Hours under plan: unallocated, by the formula, or not (X-3)? | C-2 | The formula |
| Q7 | Once a card is sent, should the provisional figure use the hours worked (X-4)? | C-2 | Yes |
| Q8 | Is a reason still needed for a late finish (X-6)? | C-3 | Yes, once for the day |
| Q9 | Does Tab go down the Time in column, or in, out, next person? | C-4 | Down the column, as asked |
| Q10 | Roles R-1, R-2 and R-3 | C-5 | As in section 4 |
| Q11 | Is the Director's week ahead where Job cards opens, or where sign-in lands? | C-5 | Where Job cards opens; sign-in stays on the orders waiting for them |
| Q12 | Should a day without a card also wait for HR's clock times (X-2)? | Any time | Yes: I-6 has no exception |
| Q13 | Should someone with nothing planned be able to send their card as it is (X-11)? | C-2 | Yes |

## Assumptions

- ASSUMPTION: "standard day" is the existing setting `projects.hoursPerDay`, kept on each card when issued (`day_minutes`).
- ASSUMPTION: lunch is the one set today, 12:00 for an hour, taken off only as far as the person was at work through it. An approved card keeps the lunch it was approved with; today's Settings apply to the rest.
- ASSUMPTION: time clocked before 07:00 counts in Unallocated if nobody booked it, as it does today, though it isn't paid on a weekday.
- ASSUMPTION: "over plan" is judged to the minute, with no tolerance, replacing today's 15 minutes.
- ASSUMPTION: 700 is accepted as 07:00 as well as the three forms asked for; 24:00 and a bare 7 are refused.
- ASSUMPTION: the Director's week ahead is the week containing today on a Monday, else the next Monday to Sunday.
- ASSUMPTION: 184 days is enough for "at least 3 months" and covers any six months.
- ASSUMPTION: API field names may change with the frontend in one release, as nothing else is known to read them.
