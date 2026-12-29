<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-00-005</b></td>
<td align="center"><b><i>Glossary</i></b><br><i>Governance</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-00-005 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=717ee1e88563 -->

# Glossary

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; terms added 2026-12-02 against 6bcf296; Project Control terms 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; the Timekeeper row (ADR-074) against PR #244, 2026-12-14; unallocated time against PR #245, 2026-12-14; a reason only over plan (migration 106) against PR #246, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09; the flow test (ADR-089, migrations 119 and 120) against PR #276, 2026-12-29

Terms are defined the way they are used **in this documentation and target
system**. Where the current spreadsheet uses a different word for the same
idea, that's noted — this becomes the AS-IS → TO-BE terminology bridge.

| Term | Definition | Spreadsheet equivalent |
|---|---|---|
| Material | Anything trackable as inventory: fastener, consumable, tool, PPE item, project material | Row in a `*Main` sheet |
| Material Category | One of: Fasteners/Slugs/Insulation, Tooling/PPE/Electrical, Project Material, Consumables, Tools | Sheet family (e.g. "FS&I", "TP&E") |
| Projects material | A catalogue item in the Projects section (category Project Material): bought by Procurement on a project order, which says which project it is for; received by the store into stock held for that project and issued to it straight away (ADR-027). It has no project of its own (ADR-023); only leftovers received before the separation carry one | Project Material sheets |
| Stock held for a project | Stock whose movements name a project in `held_for_project`: received against that project's order, issued only to it, and moved to Stores with its item once the project closes (ADR-027). Stock held for no project is Stores stock | — |
| Location | A physical place stock can sit: a rack, a shop area, a storeroom, a container | `Location`/`Rack` column (free text today) |
| Inventory Balance | The current on-hand quantity of a material at a location, derived from transactions | `Current Stock` cell |
| Inventory Transaction | A single, immutable, dated movement of stock (receipt, issue, transfer out/in, adjustment, return) | A row in a `*Issued` sheet |
| Goods Receipt | The event of stock arriving from a supplier and being recorded IN | Rows where `In/Out = IN` |
| Stock Issue | The event of stock leaving stores for use (by a person, on a project) | Rows where `In/Out = OUT` / `Check Out` |
| Stock Transfer | Movement of stock between two locations without changing total on-hand | Not currently modelled distinctly — appears as manual dual edits |
| Stock Adjustment | A correction to on-hand quantity not caused by a receipt or issue (count variance, damage, scrap) | Not currently modelled; `Scrap Material` sheet is the closest analogue |
| Required Stock | The quantity of an item to keep on hand. Stock status is on hand as a percentage of it, and an order tops stock back up to it; it is not a reorder trigger (ADR-014). Shown as Required in the application | `Required Stock` column |
| Brought Forward | Opening balance carried from the prior period | `Brought Forward` column |
| Project | A client job that consumes material and tools, identified by number | `Project No.` (e.g. `AFRI-1325`), `Project No.` sheet |
| Supplier | An external vendor that supplies materials | `Supplier Name` (free text) |
| Issued By / Issued To | Issued By: the signed-in user who records the issue. Issued To: the recipient — a worker, machine, client site or contractor (ADR-008) | Columns on `*Issued` sheets |
| Check Out / Check In | Tool-specific movement: a tool lent to a recipient (`LOAN`) and returned (`LOAN_RETURN`), on the Tools page | `Check In/Out` column on `Tools Issued` |
| Scrap | Waste metal (mild steel, stainless steel, copper, brass, aluminium, machine-shop shavings) sold for value | `Scrap Material` sheet |
| Stock Value | The monetary value of on-hand inventory, shown per category and overall | Summary figure on Dashboard / `*Stock Summary` sheets |
| Recipient | Who issued stock goes to: a worker, machine, client site or contractor; not a user account (ADR-008) | `Employees` sheet / `Issued To:` |
| Return | Unused stock coming back from an issue, recorded against that issue | Not modelled |
| Reversal | A new transaction that cancels a mistaken one by posting its opposite, linked to it (ADR-005) | Editing or deleting a row |
| Counter receipt | Receiving stock without a purchase order, with the supplier and delivery/invoice number | Rows where `In/Out = IN` |
| Stock count | Counting a location and posting the differences as COUNT_VARIANCE adjustments | Not modelled |
| Stock status | URGENT, WARNING, OK or NOT_SET: on hand as a share of Required Stock, by configurable bands | `URGENCY` column |
| Opening balance | The one-off receipt per item and location that loads the workbook's stock at go-live | `Current Stock` at cut-over |
| Month-end report | Per-category stock, value, status and stock used as at a month's end, rebuilt from the ledger | `*Stock Summary` / `*Stock Report` sheets |
| Rack | A Location of type Rack, inside its room (the separate rack record was retired in Phase 3.3) | `Rack` column |
| Unit of measure | The unit an item is kept in: COUNTED (each, pair, box: whole numbers only) or MEASURED (m, kg, l: up to 4 decimals) | `Unit` column |
| Pack | How much of a measured unit one pack holds and what it is called (a 5 l tin), on an item counted in packs. A view of the unit, never a unit: stock stays in l or kg and screens show the packs beside it (ADR-048) | Counts and prices per tin or bag |
| Material code | An earlier code of an item, such as a workbook Product ID and the name its row had, kept by the import (ADR-048) | `Product ID` column |
| Location alias | A spelling of a place the workbook used ("STORES", "Store room") and the one location it means (ADR-048) | Free-text `Location` |
| Data exception | A default the workbook import applied because it could not know better (negative stock taken as 0, the price chosen when two conflict, "To be placed"), kept until someone confirms it or marks it fixed on **Data to check** (ADR-048) | — |
| Slip | One issue or tool loan handed over at the counter (one `issueId`), confirmed by the person collecting by counter PIN, signature or a photo of the signed slip (ADR-034) | A signed paper slip |
| Write-off request | An adjustment over the write-off limit, waiting for someone other than whoever asked; approved, rejected, sent back for changes or withdrawn (ADR-028, ADR-044) | — |
| Schedule, step | A project's plan of work (Kick-off, Engineering, Procurement, Manufacturing…), each step with its Plan and Actual dates (ADR-032) | *03 Projects Tracking Schedule* workbook, ClickUp |
| Quality Engineer | The role that owns each project's quality file: drafts the Quality Control Plan, raises and closes records, builds the data pack (ADR-049) | — |
| Quality Control Plan (QCP) | A project's list of stages and steps, each with its verification document and how the Workshop (A), Quality (B) and client (C) take part: H (Hold), W (Witness), R (Review), V (Verify), S (Surveillance), C (Certificate). Approved by the Workshop Manager; the plan in force signed in the system step by step, column by column (ADR-049, ADR-055, ADR-061), or, if chosen, signed by hand on the printed plan and its scan uploaded, which clears it, the plan in the system staying the roadmap (ADR-085). A client's person may be invited from the plan to sign chosen steps (ADR-086) | `AFRI-02A-<job>-06-05-02-QCP.xlsx` |
| NCR | Non-conformance report (FORM-NCR-001): raised OPEN, its corrective action recorded (CORRECTED), CLOSED by the Quality Engineer once effective and the originator satisfied (ADR-051) | Paper NCR |
| Concession | Permission to accept work outside its specification (FORM-AFRI-QAS-003), approved on screen row by row (Quality and Engineering by two Quality Engineers, the requester, the Workshop Manager's release) or rejected with reasons (ADR-062) | Paper concession request |
| Request for inspection (RFI) | A request, by the Workshop Manager or a Quality Engineer (ADR-070), for a step of the plan in force to be inspected (FORM-AFRI-QAS-008), with its items and 48 hours' notice; it is raised and tracked in the system, with no sign-off of its own. Any type but Pressure test takes a dimensional inspection report, Pressure test takes a hydraulic cylinder test, and the step's Quality and client clearances wait until those are closed, when the request closes too (ADR-063, ADR-065) | Paper request for inspection |
| Technical query (TQ) | A question to engineering or the client (FORM-AFRI-PRJ-009), answered and closed by the Quality Engineer (ADR-051) | Paper TQ |
| Certificate of Conformance (COC), certificate of compliance | The certificate to the client that an item conforms, issued against the approved plan, dated, with the part and what it certifies (its scope; one per scope, ADR-068), printed on its paper layout, signed, stamped and its scan uploaded (ADR-051, ADR-054) | `AFRI-02A-<job>-06-05-11` |
| Dimensional Inspection Report | The parts (a request's items) and features to measure; the readings entered on screen, each In or Out against its tolerance, or marked PASS or FAIL where there is none; a rejected part raising an NCR. An internal report is reviewed by a Quality Engineer and approved by the Workshop Manager; an external one closes when it is submitted (ADR-059, ADR-064) | `AFRI-02A-<job>-06-05-07-NN` |
| Pressure test (hydraulic cylinder test) | A sheet per item of a request, for the test the Quality Engineer picks for it (ADR-067): a single or double acting cylinder test on Afrinov's Hydraulic Cylinder Test Report Sheet (stroke test, static pressure test with no pressure drop allowed, final checks), or a mechanical seal test on the Mechanical Seal Test Report Sheet (a low pressure water leak test, no leakage allowed, final checks); entered on screen; a failed item tested again until it passes, every attempt kept (ADR-072); run from a printed blank sheet written up and signed by hand, uploaded per attempt, and certified once every item has passed with a pressure test certificate (`AFRI-PTC-<job>-NNN`): issued in the system, one certificate for the whole test with each item's test pressure, signed by hand by the Workshop Manager and the Quality Engineer, its scan uploaded; both go in the data pack (ADR-084, ADR-087) | The paper test sheets |
| Flow test (water flow test) | A Water Flow Test Report Sheet per item of a request ticking Flow test, for water-cooled equipment (ADR-089): its datasheet figures, the instruments and their calibration, the inlet and outlet pressure, flow and water temperature at 50, 75 and 100 % of rated flow and at 100 % again after the hold, the hold and the final checks; fails on a flow out of tolerance, a pressure drop over its maximum, a pressure over the maximum working pressure, a repeat more than 2 % off, a hold under 15 minutes, an instrument out of calibration or a NO; run as the pressure test, from a printed sheet written up by hand, retested until it passes, and certified with a Water Flow Test Certificate (`AFRI-FTC-<job>-NNN`), one for the whole test, signed by hand by the tester, a witness and Quality, its scan uploaded | The paper report sheet and certificate (AFRI-02A-1483-07-002) |
| Data pack | The PDF the client receives at the end of a job: cover, the signed index, the signed plan, dividers and every record filed under the index, generated by the system in versions and approved by the Quality Engineer (ADR-052) | The paper data book in OneDrive's `05 - Quality` |
| Data pack index | A project's list of what its data pack holds, drafted from the built-in default and signed off in the system by the Quality Engineer alone, as Afrinov Quality; printed with the sign-off, it is the pack's index page. For a client who asks, signed and stamped on paper and the scan uploaded (ADR-053, ADR-057, ADR-071, ADR-077) | `AFRI-02A-<job>-06-05-01` |
| Signed copy | The scan of a form printed from the system and signed on paper (the COC, a pressure or flow test's handwritten sheet (ADR-084) and its certificate signed by hand (ADR-087, ADR-089), a plan signed by hand (ADR-085), and the data pack index for a client who asks), uploaded as PDF, JPEG or PNG; the concession, request, inspection report and index are signed in the system, and the plan either in the system or by hand (ADR-054, ADR-061 to ADR-065, ADR-071, ADR-085) | The signed paper itself |
| Project budget | What a job was sold for, frozen from the approved Sales RFQ the client ordered: labour, material, other costs and delivery at cost (excl. VAT and markup), the hours each trade is allowed, and the client's order number; one current per project, superseded only with a reason (ADR-060) | The quotation in the job file |
| Crew | The workers and contractors (store recipients with a trade) planned on a schedule step, each with planned hours (ADR-060) | ClickUp assignees |
| Trade | A worker's or contractor's role on the Labour rates list: it prices their hours and decides which allowance they count against (ADR-060) | — |
| Timekeeper | The role that records each person's working day and submits it (`TIMEKEEPER`, ADR-060). Once job cards start they record only their own days, and only those before the start date: from then on no day is recorded without a card (ADR-074), and the role stays until every worker has a sign-in linked on Recipients (ADR-073) | Paper timesheets |
| Supervisor | The role that sees everyone's job cards, timesheets and who is busy, and changes nothing (`SUPERVISOR`, ADR-074) | Workshop supervisors |
| Job card | One person's work for one working day, taken from the plan each morning, with their timesheet beside it; OPEN, SUBMITTED, RETURNED, APPROVED or CLOSED (ADR-073) | — |
| Clock times | A person's clock-in and clock-out for a day, loaded by HR from the clocking system's file or typed (ADR-073) | The clocking system's Person Authentication Record |
| Hours for pay | A day's clocked hours less lunch; on an ordinary weekday none before the ordinary start unless approved work began then (ADR-073) | HR's own summary |
| Unallocated time | Clocked time less lunch, less the hours worked on the card. Until the card is sent, less the hours planned; until HR loads the clock times, the standard day stands in for them; provisional until both are in (ADR-074) | Not planned, idle |
| Over or under plan | Hours worked less hours planned on a sent card, line by line and for the day; never part of unallocated time (ADR-074) | — |
| Cut-off | The time on the next working day when a job card not sent closes at zero: midnight at its end unless an Admin sets another (`projects.jobCardCutOff`, ADR-073, ADR-074) | — |
| Late reason | Why a day ran past midnight or the overtime window: one for the day, apart from the reasons on its jobs (ADR-074) | — |
| Working day (timesheet) | One person's day: clock-in, clock-out and stretches on schedule steps or workshop activities; DRAFT, SUBMITTED, RETURNED or APPROVED, with every step kept (ADR-060) | Paper timesheet |
| Workshop activity | What time not on a project goes on: maintenance, cleaning, training, waiting (ADR-060) | — |
| Overtime | Weekday time before the ordinary start (default 07:00) or from the overtime start (default 17:00), and all Saturday, Sunday and public holiday time, priced at its multiplier of the trade's rate; settings in Settings → Projects (ADR-060) | — |
| At risk | A schedule its project's manager has flagged, with the reason (ADR-060) | — |
| Capacity | A person's working hours in a month: its working days × the hours in a working day; load above it is overload (ADR-060) | — |
| Bounded Context | A domain-driven-design boundary: a subsystem with its own model and language | New concept, not in spreadsheet |
| SAP | Enterprise software this project studies as a reference model, not a target to replicate | External reference |
