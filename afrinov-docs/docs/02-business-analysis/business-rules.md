<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-004</b></td>
<td align="center"><b><i>Business Rules</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-004 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=92b23afc7360 -->

# Business Rules

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; rules added 2026-12-02 against 6bcf296; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control rules 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; unallocated time against PR #245, 2026-12-14; a reason only over plan (migration 106) against PR #246, 2026-12-14; typed clock times and night shifts against PR #247, 2026-12-14; recorded days waiting for HR against PR #248, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; the week ahead (ADR-074) against PR #250, 2026-12-14; date ranges (ADR-074, migration 109) against PR #251, 2026-12-14; roles and stand-ins (ADR-090 to ADR-094, migrations 121 to 126) against PR #275, 2026-12-29

Rules inferred from the spreadsheet's structure and formulas, to be
confirmed with the business owner (see assumptions register). The last
column says how the platform implements each rule today.

| ID | Rule | Source | Implemented as |
|---|---|---|---|
| BR-001 | Current stock = brought-forward balance + total received - total issued, for a given material at a given location | `Current Stock`/`Brought Forward`/`IN`/`OUT` columns on every `*Main` sheet | Balance = sum of all signed ledger rows for the material and location; the workbook's current stock enters once as a dated opening-balance receipt |
| BR-002 | A material has a Required Stock, the quantity to keep on hand; it should be reordered when it runs short of it | `Required Stock` column | `requiredStock` per item (not per location); status URGENT/WARNING when total on hand is below 20%/40% of it (configurable) |
| BR-003 | Every stock movement records a date/time, the item, the location/rack, the quantity, and the direction (IN/OUT) | `*Issued` sheet structure, consistent across categories | Every ledger row: postedAt, material, location, signed quantity, type, actor |
| BR-004 | A stock issue may optionally reference a project number | `Project No.` column on `*Issued` sheets | Optional project on issues (must exist and be active) |
| BR-005 | A goods receipt may optionally reference a supplier name and a delivery/invoice number | `Supplier Name` / `Delivery/Invoice No.` columns | Stricter: a counter receipt **requires** a supplier and a delivery/invoice number |
| BR-006 | Tools are tracked individually as checked out to a person, not as a consumed quantity | `Tools Issued` `Check In/Out` column, distinct from other categories | Implemented as check-out/check-in loans to a recipient (`LOAN`/`LOAN_RETURN`); a single tool can carry its serial number |
| BR-007 | A material belongs to exactly one of five categories | Sheet family structure | `Material.category`, five enum values; fixed after creation |
| BR-008 | Stock value is computed and tracked at both category and overall level | `*Stock Summary` sheets and Dashboard "Stock Value" | Computed on request: on hand × current unit price, per category and total |
| BR-009 (proposed, not in AS-IS) | A stock issue must not take the balance below zero without an explicit override/reason | Not enforced today — recommended new rule | Stricter: no movement may take any balance below zero, with **no override** (fixed rule, not a setting) |
| BR-010 (proposed) | Every inventory transaction must be attributable to an authenticated user | Not enforced today — recommended new rule | Every ledger row has the signed-in user as actor |
| BR-011 (proposed) | Once posted, an inventory transaction is immutable; corrections are new adjustment transactions | Not enforced today — recommended new rule (see ADR-002) | Immutable via the API; corrections are reversals linked to the original (ADR-005) or adjustments |
| (new, no ID) | Every issue names who received the stock | ADR-008 | Required active recipient on every issue |
| (new, no ID) | Project material's project is the order's, not the catalogue item's | ADR-023 | A project order or RFQ takes any Projects item; a Stores order Stores items only; an item's old project tag governs only its leftovers |
| (new, no ID) | Project stock is held for its project and goes only to it | ADR-027 | A project order's delivery is held for the order's project; an issue takes a project's own stock only for that project; returns go back to it; a closed project's held stock moves to Stores with its item |
| (new, no ID) | With procurement on, stock is received into the store only against an approved Stores order | ADR-022 | `POST /stock-receipts`, and `POST /goods-receipts` without an order, refused (400); the order must be APPROVED or PARTIALLY_RECEIVED |
| (new, no ID) | Returned stock cannot exceed what is still out on the issue | Platform rule (no workbook source) | Return quantity ≤ issued − already returned |
| (new, no ID) | An item counted in packs is kept in its measured unit; a pack is a view of it | Paint and flux counted in tins and bags (ADR-048) | `pack_size` and `pack_label` on a measured item; stock, issues and the whole-unit rule stay in the unit; the import multiplies workbook counts by the size and divides the price |
| (new, no ID) | Every default the workbook import takes that someone must check is checked by a person | ADR-048 | A data exception per default of the kinds ADR-048 keeps (not Required Stock left blank), closed once as confirmed or fixed on Data to check |
| (new, no ID) | A quality plan is approved by the Workshop Manager, signed in the system column by column, and never changed once approved except by an approved revision | Quality's paper QCP (ADR-055, ADR-061) | Approval by role; each clearance by role, a client's person only for their projects; one draft and one approved plan per project |
| (new, no ID) | A step's Quality and client clearances wait for its requested inspection; an out-of-tolerance reading or any pressure drop in a cylinder test raises an NCR | Quality's paper forms (ADR-063 to ADR-065) | Refused while a request on the step is open; NCRs raised on submission |
| (new, no ID) | A project is not completed with its quality file open | ADR-051, ADR-061 | Refused while a plan is a draft, an NCR is open, or a clearance on the plan in force is still to sign |
| (new, no ID) | The client's data pack is released only when complete | ADR-052, ADR-053 | Approved only from the signed index, as the latest version, with no gaps and nothing changed since |
| (new, no ID) | A job's budget is the quotation the client ordered, frozen | Projects meeting of 25 Nov 2026 (ADR-060) | Accepted from an approved Sales RFQ; one current per project; replaced only with a reason |
| (new, no ID) | Nobody approves their own working day, or one they recorded, changed or submitted | Owner, 2 Dec 2026 (ADR-060) | Only the Workshop Manager or the Director decides, and `checkDecider` refuses those hands: a day a Workshop Manager recorded goes to the Director, or to another Workshop Manager where there is one |
| (new, no ID) | Overtime is weekday time before 07:00 or from 17:00 (1.5×), Saturday (1.5×), Sunday and public holidays (2×); more than 3 h of overtime a day or 10 h of overtime a week is flagged | Owner, 2 Dec 2026; BCEA (ADR-060) | Judged minute by minute in South African time; every figure a setting; approval fixes the split and the rules used |
| (new, no ID) | No hours are approved without HR's clock times, with or without a job card: they are in with a clock-out, and the hours fit them less lunch | Owner, 14 Dec 2026 (ADR-074) | `clockHoldUp` for a card, `dayHoldUp` for a day recorded without one, whose stretches also fall inside them; HR's times are kept as the day's and stay while it is approved |
| (new, no ID) | Only approved time counts | ADR-060 | Booked hours and labour spend count APPROVED days; a project isn't completed or cancelled while any day with time on it (draft, submitted or sent back) is not approved |
| (new, no ID) | Only the project's manager or an Admin gives out work, or the Director or the Workshop Manager standing in (ADR-093); nobody gives themselves any | Owner, 14 Dec 2026 (ADR-074); 28 Dec 2026 (ADR-093) | `projectFor` on a step's crew and its weekend work; a job card refuses work added or taken off; from the job card start date no hours are recorded without a card |
| (new, no ID) | Every clocked hour, less lunch, is either worked on allocated work or unallocated; there is no third kind, and unallocated time changes nobody's pay | Owner, 14 Dec 2026 (ADR-074) | `cardTotals`, read by the card, Who is busy, Timesheets, the printed card and Excel; `paidSplit` never reads it |
| (new, no ID) | A card's project hours come only from the project's plan: its crews, and the weekend or closed-day work given out on its steps | Owner, 14 Dec 2026 (ADR-074) | `workFor` reads the plan; `issue`, `addNewWork` and `giveOutDayOffWork` write the lines; nothing else does |
| (new, no ID) | Only its own person fills in, sends or takes back a timesheet | Owner, 8 Dec 2026 (ADR-073) | `needOwn` on the card; `needOwnDay` on a day without one once job cards start |
| (new, no ID) | A job that took longer than planned needs a reason, from the first minute, and nothing else on a card does; a day that runs past midnight or the overtime window needs one of its own, once HR's clock times are in | Owner, 14 Dec 2026 (ADR-074) | `lineProblem` and `runsLate` when the card is sent; without HR's clock times the approver is told a late reason is missing |
| (new, no ID) | A timesheet not sent by its deadline, midnight at the end of the next working day unless an Admin changes the time in Settings (06:00 to 24:00; a card already out keeps its deadline), counts as zero for the job | ADR-073, ADR-074 | `cutOff` with `projects.jobCardCutOff`; `tickJobCards` closes the card; the Workshop Manager or the Director may reopen it |
| (new, no ID) | Once job cards start, a crewed step's percentage is worked out from approved time and the hours left, never typed; a step with no crew keeps its typed one | ADR-073 | `settleProgress`; 100% only once everyone on the step says it is finished, or Stores has received the order it waits for |
| (new, no ID) | A clock-out before the clock-in isn't saved until HR fixes it or says it is a night shift, typed or from the clocking file | Owner, 14 Dec 2026 (ADR-074) | `JobCardService.setClockTimes` refuses it without `night`; `checkClock` asks on the screen |
| (new, no ID) | Hours for pay come from the clock, less lunch; clocking in early on a weekday isn't paid unless approved work began then | ADR-073 | `paidSplit`; lunch and overtime times are settings, kept with an approved day |
| (new, no ID) | Someone sees who is busy only for themselves, unless they hold `view:workload` or manage an open project; clock times and overtime need `view:time` as well | Owner, 14 Dec 2026 (ADR-074) | `workloadScope` on the server decides whose rows come back, whatever is asked for |
| (new, no ID) | Days to come are shown as the plan gives them if everything goes to plan, always provisional; showing them gives nobody a card or any hours | Owner, 14 Dec 2026 (ADR-074) | `planAhead` only reads; `dayWork` is the one rule for a day's work, for the cards too |
| (new, no ID) | Figures for a range of days, at most 184, are those of its days added up; hiding Saturday and Sunday changes no figure, and the screen says what was on them | Owner, 14 Dec 2026 (ADR-074) | `workload` and `timesheetReport` add up the same small rows for job cards (`cardDays`); Timesheets adds those of days with no card, recorded by hand, only clocked or away (`otherDays`); `projects.weekDays` is read only for what is shown |
| (new, no ID) | The names and hours on a job's crews go only to those who see who is busy, whoever plans that project, and the person themselves; others get how many people and their hours together | Owner, 14 Dec 2026 (ADR-074) | `crewScope`, read by the schedule, Project control and the audit log |
| (new, no ID) | Rand figures of a job go only to management and its own manager | ADR-060 | Cut on the server (`controlViewer`): `view:project_budget` or the project's manager; margin also needs `view:sales_rfq` |

*Unverified:* the "Source" column describes the July workbook, which is not
in the repository. These rules seed `functional-requirements.md` and
`11-testing/acceptance-testing.md`.

## Evidence
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:289-432,497-536`
- `afrinov-platform/apps/backend/src/shared/inventory/stock-status.ts:22-43`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:35-44` — receipt requires `deliveryRef`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.service.ts:229-261`
- `afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts:1-9`
