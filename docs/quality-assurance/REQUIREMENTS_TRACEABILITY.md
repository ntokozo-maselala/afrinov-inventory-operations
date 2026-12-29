<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-004</b></td>
<td align="center"><b><i>Requirements traceability</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-004 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=6141fc3bcad4 -->

# Requirements traceability

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

Which requirements the system has, and what evidence shows each one works. The
full matrix, one row per requirement with its tests and source files, was
written as `rtm.csv`, kept outside git because the repository ignores every
`*.csv`. Since 20 December 2026 (QA-07) the catalogue and the matrix are in
the repository: [catalogue](REQUIREMENTS_CATALOGUE.md), generated from
[`requirements/catalogue.mjs`](requirements/catalogue.mjs), and
[matrix](REQUIREMENTS_MATRIX.md), both written by `npm run docs:requirements`. This page summarises it, says how it
was built and how far to trust it, and lists the requirements that need a
decision.

## 1. Where the requirements come from

There is no single signed requirements specification. The requirements below
are the 188 functional and 47 non-functional requirements read from the code
on 11 December 2026 (commit `748873d8`), each with its rules and source files.
That catalogue was built for the owner and was then kept outside the repository; since QA-07 it is in it, at `fce66061` with 193 functional and 53 non-functional requirements. It was checked against:

- the 74 decisions in [`decision-log.md`](../../afrinov-docs/docs/00-governance/decision-log.md) (ADR-001 to ADR-074);
- the specification set in `afrinov-docs/docs/` (processes, domain, API);
- the owner's recorded answers on time and overtime (Project Control, 2–3
  December 2026; job cards, 7 and 14 December 2026).

**Its limit:** requirements read from code describe what the system does, not
what the business asked for. Where they agree with an ADR or a process
document, the business asked for it. Where only the code says it, the
requirement is the code's, and the business accepts it by using the system, or
doesn't. The parallel run against the workbook (Phase 4 of the
[roadmap](../../workbook-replacement-roadmap.md)) is where the business
confirms it.

The catalogue as traced here predated PRs #241 to #253 (the job card forecast,
job cards' five changes, date ranges, browser-test ports and this
verification's fixes); since QA-07 it includes them. The rules those added are in `AGENTS.md` ("A job card
comes from the plan", "One rule gives a day's work", "A range adds up its
days"), and their integration suites (`week-ahead`, `date-ranges`,
`job-card-edge-cases`) are traced under JC below.

## 2. How each requirement was traced

A script matched each requirement's source files to the tests that reach them:

1. **Integration:** an integration suite calls a route defined in the
   requirement's source file or module, imports the file, or names its symbol
   or ADR.
2. **Unit:** a unit test file imports one of the source files.
3. **Frontend:** the requirement lives in the browser app, and its page or
   library has a test.

Five requirements had no match. They were traced by hand: their tests are
named in the catalogue's `tests` field, and the matrix shows their trace as
"by hand".

**How far to trust a trace.** A trace shows that a test reaches the
requirement's code: on a real database for an integration trace, in isolation
for a unit or frontend one. It doesn't show that the test asserts
every rule the requirement lists. To check that, the rules of the 20
requirements that carry the most risk were read against their tests'
assertions (section 4).

## 3. Results

The figures below are the baseline run's, on the catalogue of 11 December
(188 functional, 47 non-functional). Since QA-07 the current figures, on 193
and 53 (201 and 56 now: OPS-01 added NFR-REL-12, NFR-OPS-06 and NFR-OPS-07, PR #259 added RPT-07, PR #266 added PO-13 and PO-14, the Feature 12 fixes added TOOL-09, the Feature 13 fixes RPT-08, the Feature 19 fixes LOC-07 and LOC-08, and the flow test QC-14), are in the [matrix](REQUIREMENTS_MATRIX.md), made with a stricter
trace ([QA-07](DEFECT_REGISTER.md#qa-07-the-requirements-arent-in-the-repository)).

| Verdict | Count |
|---|---:|
| Implemented, verified by an integration test on a real database | 172 |
| Implemented, verified by unit tests (backend or frontend) | 14 |
| Implemented, verified by structure (schema and drift check) | 1 |
| Partially implemented (RPT-06: report endpoints with no screen) | 1 |
| Implemented, unverified | 0 |
| Not implemented | 0 in the catalogue; see the recorded gaps below |
| **Total** | **188** |

By area:

| Area | Reqs | Integration | Unit / structure | Note |
|---|---:|---:|---:|---|
| AUTH sign-in, users, access | 15 | 13 | 2 | AUTH-08 landing page, AUTH-09 menus: browser rules |
| SOD separation of duties | 14 | 14 | 0 | |
| CAT catalogue | 13 | 13 | 0 | |
| LOC locations | 6 | 6 | 0 | |
| RCV receiving | 8 | 7 | 1 | |
| ISS issuing | 7 | 7 | 0 | |
| POR proof of receipt | 9 | 6 | 3 | POR-01 "Required" mode is enforced in the browser only (by design, ADR-034) |
| ADJ adjustments | 7 | 7 | 0 | |
| LED ledger | 8 | 7 | 1 | LED-03 exact decimals: unit tests |
| TOOL tools | 8 | 8 | 0 | |
| REC recipients | 2 | 2 | 0 | |
| PRJ projects | 6 | 6 | 0 | |
| SCH schedules | 11 | 11 | 0 | |
| SUP suppliers | 3 | 3 | 0 | |
| RFQ | 7 | 6 | 1 | |
| SRFQ sales RFQs | 4 | 3 | 1 | |
| PO purchase orders | 12 | 10 | 2 | |
| RPT reports | 6 | 4 | 1 | RPT-06 partial |
| PC Project Control | 7 | 7 | 0 | |
| JC job cards | 8 | 8 | 0 | |
| QC quality | 13 | 13 | 0 | |
| SET settings | 4 | 4 | 0 | |
| AUD audit | 2 | 2 | 0 | |
| MIG workbook import | 8 | 5 | 3 | MIG-01, 05, 06: unit tests of the reader |

**Non-functional requirements** (47) are verified by their own checks rather
than by tracing: security (NFR-SEC) by the probe, the sweeps and the
configuration tests; reliability (NFR-REL) by the integration, race and
browser suites, the reconciliation suite and the backup drill; operability by
the health checks and logs. Their results are in the
[execution report](TEST_EXECUTION_REPORT.md).

## 4. Critical requirements checked by hand

Each was read against the assertions of the named test, not only its name.

| Req | Rule checked | Test and assertion | Result |
|---|---|---|---|
| LED-05 / ADJ | Stock never below zero; lock, then read | `stock-floor-races`: concurrent issues; balance equals ledger afterwards, never negative | Holds |
| LED | Balance equals ledger | `stock-reconciliation`: the suite fails if any balance differs from its ledger | Holds |
| SOD | Nobody approves their own write-off | `write-off-approval`: requester's approve answers 403 with the reason | Holds |
| SOD | Project issue approved by Workshop Manager or Director only | `project-issue-approval`: storeman 403, Admin without the role refused, Director stand-in recorded | Holds |
| ISS | A project issue takes only stock held for it | `project-issue-approval`, `materials-sections` | Holds |
| ADJ | One adjustment of a stock waits at a time | `write-off-approval`: a second adjustment of the same stock is refused, "already has an adjustment waiting for approval" | Holds |
| PO | Received never more than ordered; a return to the supplier lowers received | `stock-receipts` (outstanding and received), `stock-accuracy` (`RETURN_TO_SUPPLIER`) | Holds |
| AUTH | Password change and sign-out end other sign-ins | `auth`, browser `sign-out.spec.ts`: the copied token is refused | Holds |
| AUTH-15 | A client's person sees only their plans | `who-sees-whom`, `quality-plans`; this run's client-fence sweep ([X-06](TEST_EXECUTION_REPORT.md#x-06-client-fence)) | Holds |
| AUTH | Someone always holds Admin; never two or more down to one | `identity.service.test.ts` (unit, "no active Admin", "last Admin"); this run's race X-08 on a real database, 10 of 10 | Holds |
| PC | Only APPROVED time counts as booked | `project-control`: booked figures after approval only | Holds |
| PC | Nobody approves their own time | `project-control`: recorder's approve refused; Director approves the Workshop Manager's | Holds |
| PC | Overtime split by the rules | `time-rules.test.ts`, and this run's decision table OT-01 to OT-11 | Holds |
| JC | No hours approved without HR's clock times | `job-cards`, `job-card-edge-cases`: approval refused while waiting for clock times | Holds |
| JC | A card's unallocated time worked out once | `job-cards`: card totals from `cardTotals` | Holds |
| QC | An approved plan is never edited; revision supersedes | `quality-plans` | Holds |
| QC | A project closes only with no plan still a draft, no NCR open and every clearance signed | `quality-plans`: "discards an unwanted draft revision…" (completing is refused, 409 "Rev 2 is still a draft"); `quality-records`: "keeps the project from being completed while it is open"; `quality-plans`: "completes the project once its plan in force is signed throughout" | Holds |
| QC | Concession approved row by row by two different Quality Engineers, then released | `quality-records`: "approves a concession on screen, row by row … (ADR-062)" | Holds |
| SET | A setting change by Admin only; two-person settings need a reason | `controls` | Holds |
| MIG | Import keeps exceptions, never deletes them | `data-exceptions`, `workbook-memory` | Holds |

## 5. Gaps and decisions needed

**Recorded gaps** (in the catalogue, not defects in the code):

| Severity | Gap | Owner |
|---|---|---|
| High | One store controller: approvals fall to Admin when they are away (ADR-042 gives a second person the role at go-live) | Owner |
| High | No production environment (OPS-01) | Owner and operator |
| Medium | Quality Control built, pilot not started; who stands in for the Quality Engineer, and when a Witness point is waived, still with the business | Owner |
| Medium | Job cards built, switched off until a start day is set | Owner |
| Low | A job's other costs and delivery show at budget: supplier invoices aren't recorded | Owner |
| Low | Endpoints with no screen (movement history, project consumption, inventory export) are live and answer requests, though no screen calls them: they are attack surface, kept behind their permissions and secured like any other route | Engineering |
| Low | Two procurement switches, backend and frontend, must match | Operator |

**Requirements that are ambiguous or open.** These weren't resolved by
inventing a rule. Each is a decision for the business owner:

| # | Question | What the system does now | Why it matters |
|---|---|---|---|
| RQ-1 | Does Friday have its own hours (a shorter day, overtime earlier)? The verification brief asked for "Friday overtime rules"; no decision records one | Friday is an ordinary weekday: overtime from 17:00 (OT-04 confirms) | If the workshop finishes earlier on Fridays, Friday afternoons are under-costed as overtime |
| RQ-2 | Does weekday overtime start at 16:00 or 17:00? | 17:00, a setting (`projects.overtimeFrom`) | Open since 7 December 2026 |
| RQ-3 | Is lunch 30 or 60 minutes? | 60 minutes from 12:00, a setting | Open since 8 December 2026 |
| RQ-4 | Who approves office staff's and managers' time? | The Workshop Manager or Director, never the person or whoever recorded it | Open since 7 December 2026 |
| RQ-5 | Does unallocated time on a card reduce pay? | Pay is clocked hours less lunch; unallocated time is reported, not deducted | Labour-law advice was to come first |

RQ-2 to RQ-5 are settings or reports, so answering them needs no code. RQ-1
might need one setting (Friday's ordinary end) if the answer is yes.
