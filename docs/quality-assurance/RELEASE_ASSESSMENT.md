<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-003</b></td>
<td align="center"><b><i>System verification and release assessment</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>29/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-003 updated=2026-12-29 by="Sbonakaliso Ngcobo" body=f190556e756e -->

# System verification and release assessment

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

The conclusion of the verification of 18 December 2026. It answers one
question: does the application demonstrably work as an integrated system under
realistic conditions, and what evidence supports that? It adds to the
[production readiness assessment](../engineering/PRODUCTION_READINESS_ASSESSMENT.md)
(ENG-012), which keeps the release verdict for the platform. Where the two
differ, this page says why.

## Verdict

**NOT RELEASE READY.**

**As integrated software, it works.** The verification found two input-handling
defects (QA-01, QA-02) and a stock write refused after waiting 5 seconds on
the database (QA-09); all three are now fixed and verified.
The verification checked the whole system on real PostgreSQL:

- every local gate and every automated suite, and on PR #253 every CI check
  (15 of 15 passed);
- every route listed without a token and as every role; as a client, 276 of
  the 278 (not sign-out and password change, which would end the probe's
  sign-in). The list missed three of the 281 routes, the quality file
  uploads; QA-03's tests and the integration suite cover them, but the role
  and hostile-input sweeps didn't call them;
- 275 of the 278 routes with hostile input (not sign-out and the two password
  routes), DELETE routes included in the rerun after the fixes;
- races on the decisions that pay people and move stock;
- the overtime rules case by case;
- the database afterwards.

Stock never went below zero, and every balance matched its ledger after about
140,000 requests. No role reached anything it lacks the permission for, and no
decision was made twice. The only failures in those runs were two ways that unusual text in
a request makes the server answer 500 (QA-01, QA-02). Neither writes
anything. Fixing QA-02 showed it also let a client's person read one other
project in a narrow case (see the defect register). Both are now fixed and
verified. A third defect came out of the browser runs on 19 December: a
stock write that waited more than 5 seconds on the database was refused
with 500, nothing posted (QA-09). It is fixed and verified too.

The verdict doesn't change, for the reasons ENG-012 gives. They are outside
the code, and this verification can't close them:

1. **OPS-01:** nothing is installed, restored or watched on a production host.
   *Narrowed on 22 December 2026 (ADR-088): recovery objectives agreed (RPO 24 hours, RTO one working day); alerts by email and an outside availability test built; releases, rollback and restore scripted; all rehearsed on an isolated stack (`VERIFICATION_EVIDENCE.md`, OPS-01 rehearsal). What remains needs the server: the install, a restore there, and alerts delivered there.*
2. ~~**SEC-07:** the bootstrap admin password in the public history has no
   recorded rotation.~~ **Closed** on 21 December 2026: every database on the
   development machine was checked and no account accepts it, and the owner
   confirmed the app was never installed elsewhere and the password never
   used elsewhere (`EXCEPTIONS.md`, EX-01). OPS-01 alone now blocks.

QA-01 and QA-02 were fixed on 18 December 2026, at the owner's request, with
regression tests that fail on the old code; they leave the verdict as it was.

**What would change the verdict.** With OPS-01 done (SEC-07 is closed and
QA-01/02 are fixed), the release becomes **CONDITIONALLY READY**. It is conditional on the
owner accepting:

- RQ-1 to RQ-5: the open time rules;
- the P2 items in ENG-012's remediation plan, each decided, accepted with its
  risk written down, or scheduled
  ([before a production release](../engineering/PRODUCTION_READINESS_ASSESSMENT.md#before-a-production-release), step 7);
- the recorded gaps: one store controller, Quality and job cards not yet in
  use.

It becomes **RELEASE READY** when Phase 4 of the
[roadmap](../../workbook-replacement-roadmap.md) is complete: accounts,
training, the parallel run against the workbook, and the production import.

## Statistics

| Measure | Value |
|---|---|
| Automated tests run | At the baseline, 4,300 (1,661 backend unit, 1,961 frontend unit, 670 integration, 8 browser). Latest counts, CI on `3130af58` (PR #253), with every test this verification added (later commits changed the performance check and the reports, not the tests): **4,343** (1,672 backend unit, 1,961 frontend unit, 698 integration, 12 browser). 0 failed |
| New tests written and run | 7 race tests (six runs each, one mutation run), 11 overtime decisions, 10 Admin-floor races; for the fixes, 10 integration and 4 unit regression tests; for QA-04 and QA-05, 2 race and 6 integration tests; for QA-03, 8 integration tests; for QA-06, 4 browser workflow specs |
| Probe requests | 68,908 over the 278 routes listed (281 exist; the three quality uploads were missed, see the execution report's correction) and 16 roles; 175 server errors, all QA-01/02. After the fixes, the hostile-input phase again: 64,580 requests over 275 routes, 0 server errors |
| Routes called by the integration suite | 248 of 278 (89%) at the baseline: 241 of the 271 literal routes, and all 7 template (decision) routes. 252 of 278 (91%) with QA-05's tests. On the corrected count, 255 of 281 (91%): the three quality uploads the route list missed are called through `fetch`. The 26 left are all reads. QA-03's sweep sends a request to every route but the three public ones, but only without signing in, so it isn't counted here |
| Requirements | 188 functional: 172 verified by integration, 15 by unit or structure, 1 partial (RPT-06), 0 unverified. 47 non-functional checked by their own experiments. Since QA-07 (added in `2ff6a1f4`; the catalogue's source baseline is `fce66061`): 193 functional, all traced to tests: 181 integration (2 of them traced by hand), 10 their screens' tests (3 by hand), 2 unit; RPT-06 still partial; 53 non-functional, 56 since OPS-01 (NFR-REL-12, NFR-OPS-06 and NFR-OPS-07, the first two partial). PR #259 added RPT-07, and later fixes more, to 198 functional with PR #268 (RPT-08), 200 with PR #274 (LOC-07, LOC-08) and 201 with PR #276 (QC-14, the flow test, traced to its integration suite by hand), traced in the [matrix](REQUIREMENTS_MATRIX.md) |
| Defects | 3 found (QA-01 Low, QA-02 Medium, QA-09 Low), all fixed and verified; 0 open; 0 Critical, 0 High |
| Test gaps and process findings | 6 (QA-03 to QA-08), all closed: QA-03 to QA-06 with tests, QA-07 with the requirements under document control, QA-08 with agreed targets and a check that measures them |
| Decisions needed from the owner | 5 (RQ-1 to RQ-5) |

## Critical workflow results

| Workflow | Evidence | Result |
|---|---|---|
| BP-01 Buy stock | `procurement`, `stock-receipts`, `stock-accuracy`, `stock-on-order` | Verified |
| BP-02 Issue Stores stock and confirm | `inventory`, `receipts`, browser `issue-and-confirm` | Verified, through the API and the screens (QA-06) |
| BP-03 Project issue on approval | `project-issue-approval`, X-07, browser `project-issue-approval` | Verified, including races; through the screens too (QA-06) |
| BP-04 Adjustments and write-offs | `write-off-approval`, `writeoff-responsible`, X-07 | Verified, including races |
| BP-05 Count stock | `stock-counts`, `stock-accuracy` | Verified |
| BP-06 Tools | `tool-loans` | Verified |
| BP-07 Price a job, accept a budget | `sales-rfqs`, `project-control` | Verified; correcting the order number (`PATCH …/budget`) tested since QA-05 closed |
| BP-08 Plan a job | `project-schedules`, `week-ahead` | Verified |
| BP-09 Record and approve time | `job-cards`, `job-card-edge-cases`, `project-control`, `date-ranges`, X-07, X-10, browser `job-card-to-approved-day` | Verified, through the screens too (QA-06); rules RQ-1 to RQ-5 open |
| BP-10 Control a job | `project-control` | Verified |
| BP-11 Quality file | nine quality suites, `data-packs`, `data-pack-index`, browser `sign-quality-plan` | Verified; signing a plan through the screens too (QA-06) |
| BP-12 Close a month | `month-end` | Verified |
| BP-13 Close a project only when clear | `closing-safely`, `quality-records`, `quality-plans` | Verified |
| BP-14 Run the system | `auth`, `controls`, `backups`, `stock-reconciliation`, X-04 to X-08, X-14 | Verified |

## Findings by discipline

**Integration.** No module disagreed with another:

- the ledger with balances;
- orders with receipts;
- requests with slips and confirmations;
- days with costs.

The only integration faults were at the edge, both now fixed: QA-01, the
HTTP layer passing a value the database can't store, and QA-02, the router
and the routes decoding a path differently.

**Security:**

- Authentication holds on all 278 routes that need a sign-in: 275 in the
  sweep, the three quality uploads in QA-03's tests. The other three,
  `POST /auth/login`, `GET /health` and `GET /health/ready`, are public.
- Authorization holds: 1,855 correct refusals, none breached.
- The client fence holds route by route. One cross-project read through a
  `%` in a given project's number (QA-02) is fixed.
- Injection strings caused nothing: queries are bound or go through Prisma.
- Headers and CORS are correct, and there are no vulnerable dependencies.

Still open from earlier reviews: SEC-06 (token storage), SEC-03
(the owner role on the database), SEC-05 (proxy setting at deployment) and
TD-014 (reads open to any signed-in person).

**Data integrity:**

- Holds under hostile input, load and races (X-07, X-08, X-13).
- Refused writes left no partial records.
- Ledger and audit rows are still immutable only by convention (TD-006).

**Performance:**

- At 25 simultaneous users on a developer machine, reads have a p95 of
  34–126 ms.
- Writes to one stock row queue on its lock, with a p95 of 280 ms.
- There are no errors. Since 19 December there are targets (QA-08), and
  `check:performance` meets every one on a developer machine: all reads p95
  92 ms against 500, the slowest page 416 ms (484 ms under stress), writes
  p95 457 ms against 1,000, exports under 0.1 s against 10 s. Page by page
  the margin is small.
- Production hardware is untested. The full check runs at the rehearsal on
  a machine sized like production; if the rehearsal shares the production
  server, the writes stay unmeasured and going live needs a recorded
  exception.

**Reliability and recovery:**

- The API stayed up through every probe.
- A lost database answers 503 (unit tests; `health/ready`).
- The backup drill passes in CI.
- Production recovery is unproven (OPS-01); it is rehearsed on an isolated stack (ADR-088).

## Production readiness by dimension

ENG-012's table stands. This verification changes only these rows:

| Dimension | ENG-012 | Now | Why |
|---|---|---|---|
| Functional correctness | Meets | **Meets** | Re-verified on the new baseline, which adds Quality, Project Control and job cards |
| Security | Conditional | **Conditional** (QA-01/02 fixed) | The probe and sweeps now cover 278 of the 281 routes, not 186; the other three are the quality uploads, covered by tests instead |
| Data integrity | Meets, with recorded debt | **Meets, with recorded debt** | New race evidence on approvals and the Admin floor |
| Performance | Adequate for the expected load | **Meets its targets on a developer machine** | Targets agreed (QA-08); every one met at 25 users, though the slowest pages came close (484 ms against 500 under stress); measured on a production-sized host at the rehearsal, or, if it shares the production server, read-only after go-live with an exception for the writes |
| Test maturity | Meets | **Meets** | QA-03 to QA-06 closed with tests: the four critical workflows now run through the browser |

## Known limitations of this verification

- No production host, data or deployment was tested.
- Four business workflows (BP-02, BP-03, BP-09, BP-11) are driven through
  the browser; the other ten are verified through the API.
- One API process only; scheduled jobs weren't tested with two.
- The requirements were read from code, not signed by the business; the
  parallel run is where the business confirms them.
- The authorization oracle reads the first check in each handler. Checks
  inside services were observed, not predicted.
- The probe's 542 client-side failures were replayed and passed, but those
  requests weren't part of the original run.
- No third-party penetration test.

## Recommended actions

In order:

1. **OPS-01** (owner, operator): the host steps of `docs/proposals/2026-12-ops-01/plan.md`, section 5; the rest was built and rehearsed on 22 December 2026 (ADR-088). **SEC-07**: closed on
   21 December 2026 (EX-01).
2. **QA-01, QA-02** (engineering, P2): done on 18 December 2026, merged
   with their regression tests in PR #253.
3. **QA-06**: closed with tests on 19 December 2026 (Playwright specs for
   BP-02, BP-03, BP-09 and BP-11). **QA-09**: fixed on 19 December 2026
   (a transaction now has 15 s, not 5).
4. **RQ-1 to RQ-5** (owner): settle the Friday, overtime-start, lunch,
   office-approval and unallocated-time questions before job cards go live.
5. **QA-03, QA-04, QA-05**: closed with tests on 18 and 19 December 2026
   (the Admin-floor race, the three untested writes, and what a request
   that isn't signed in can do with its body; that order is kept).
6. **QA-07**: closed on 20 December 2026 (the catalogue and its matrix are
   controlled documents; rebuild the matrix at each release with
   `npm run docs:requirements`). **QA-08**: closed on 19 December 2026 (targets agreed;
   the check runs at the rehearsal: deployment guide, Part 9, step 3).
7. ~~Merge PR #253.~~ **Done** on 21 December 2026 (`1ecaaa3d`); every
   workflow passed on `main` at that commit.
