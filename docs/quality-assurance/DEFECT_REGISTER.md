<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-001</b></td>
<td align="center"><b><i>Defect register</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>28/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-001 updated=2026-12-28 by="Sbonakaliso Ngcobo" body=3ce38bbe8ba2 -->

# Defect register

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

Every defect and finding this verification raised, with its evidence. IDs
`QA-nn` are new and never reused. Findings already registered elsewhere
(SEC-03, SEC-05, SEC-06, SEC-07, OPS-01, TD-006, TD-014, TD-027) aren't
repeated: the [release assessment](RELEASE_ASSESSMENT.md) lists them as they
stand.

**Severity** follows the master directive: Critical, High, Medium, Low,
Informational. **Priority** follows the
[remediation plan](../engineering/REMEDIATION_PLAN.md): P1 before release, P2
soon, P3 when convenient, P4 informational.

## Summary

| ID | Title | Kind | Severity | Priority | Status |
|---|---|---|---|---|---|
| QA-01 | A NUL character in a path, query or body answers 500 | Defect | Low | P2 | Fixed, verified |
| QA-02 | Project and time routes decode their parameter twice: a `%` in a project number makes its pages answer 500 | Defect | Medium | P2 | Fixed, verified |
| QA-03 | The request body is parsed before authentication | Observation | Informational | P4 | Closed: kept, held by tests |
| QA-04 | The Admin floor was tested only without a database | Test gap | Low | P3 | Closed: race tests added |
| QA-05 | Three write routes had no integration test | Test gap | Low | P3 | Closed: tests added |
| QA-06 | No business workflow is tested through the browser | Test gap | Medium | P2 | Closed: four workflow specs added |
| QA-07 | The requirements weren't in the repository and predated the last thirteen pull requests (#241 to #253) | Process | Informational | P3 | Closed: catalogue and matrix under document control |
| QA-08 | No performance targets exist | Process | Informational | P3 | Closed: targets agreed, a check measures them |
| QA-09 | A stock write that waits more than 5 seconds inside its transaction is refused with 500 | Defect | Low | P3 | Fixed, verified |
| QA-10 | On a new server, the scripts run on it stop for want of a generated Prisma client | Defect | Medium | P2 | Fixed, verified |

Five business questions (RQ-1 to RQ-5) aren't defects. They are in the
[traceability page](REQUIREMENTS_TRACEABILITY.md#5-gaps-and-decisions-needed).

---

## QA-01: A NUL character in a path, query or body answers 500

| Field | Value |
|---|---|
| Module | All modules that read a text parameter into a query; shared error handling |
| Severity / priority | Low / P2 |
| Environment | Throwaway API `127.0.0.1:4710`, database `afrinov_qa_api_test`, baseline `63b80e62` |
| Preconditions | Signed in as any user who may call the route |
| Reproduction | `curl -H "authorization: Bearer $T" http://127.0.0.1:4710/api/v1/projects/%00` (also `/timesheets/%00`, `/job-cards/%00`, `/materials/%00`, `/suppliers/%00`) |
| Expected | 400 `VALIDATION_ERROR` (or 404): a value that can't be stored is the caller's mistake |
| Actual | 500 `INTERNAL_ERROR`, and the server logs `Unhandled error` at error level as a defect |
| Evidence | Probe run 1: 13 × 500 on routes that decode their parameter twice (QA-02). Probe run 2, with a real NUL: see [execution report](TEST_EXECUTION_REPORT.md#x-03-hostile-input-probe). Server log: `PrismaClientKnownRequestError` `P2039`, driver cause PostgreSQL `22021` `invalid byte sequence for encoding "UTF8": 0x00` |
| Root cause | PostgreSQL refuses the NUL character in `text`. Prisma reports it as `P2039`, which `classifyPrismaError` (`src/shared/errors.ts:97`) doesn't recognise, so it falls through to the internal-error path. The same class of fault as TD-029 (an unknown enum value reaching Prisma) |
| Business impact | None to data: nothing is written, and the answer leaks nothing (the envelope is generic). But any client or bot can fill the error log with false defects, which blunts the alerting OPS-01 asks for |
| Security impact | No disclosure, no bypass. Noise in the defect log |
| Recommended fix | In `classifyPrismaError`, answer a Prisma error whose driver cause is SQLSTATE `22021` as `Errors.validation('One of the values provided is not valid.')`. One change covers paths, queries and bodies |
| Fix | Authorised by the owner on 18 December 2026. `classifyPrismaError` (`src/shared/errors.ts`) answers any Prisma error whose `meta.driverAdapterError.cause.originalCode` is `22021`, or `22P05` (a NUL matched inside JSON, found by rerunning the probe on the first fix), with 400 `VALIDATION_ERROR`, logged as a warning. The server log showed a second shape the recommendation missed: a raw query (`$executeRaw` in `rfq.service.ts`) reports the same cause as `P2010`, so the driver's code decides, not the P-code. Other driver causes are unchanged: the two the database refuses with a known meaning (the stock floor's CHECK under `P2039`, and a deadlock or write conflict under `P2010`/`P2034`) are still answered by `classifyDatabaseRefusal` first, as 422 and 409 (ADR-047), and any cause neither recognises is still a 500 logged as a defect |
| Regression test | `src/shared/errors.test.ts`: `P2039` and `P2010` with cause `22021` give 400 and no driver text; with another cause, null. `integration/path-and-text-values.real-http.test.ts`: a NUL in a path (`/projects/%00`), a query (`/materials?q=a%00b`) and a body (`POST /locations`) gives 400, and nothing is saved; a NUL matched inside JSON (`/stock-counts?locationId=%00`, `22P05`) gives 400 too |
| Verification | The new integration tests fail on the old code (500) and pass with the fix. The hostile-input probe on the fixed code: 64,580 requests, 0 × 5xx (X-03 run 4). Backend unit tests 1,665 / 1,665; the full integration suite: see the [execution report](TEST_EXECUTION_REPORT.md#fixes-qa-01-and-qa-02) |
| Status | Fixed, verified |

## QA-02: Project and time routes decode their parameter twice

| Field | Value |
|---|---|
| Module | operations (`project.routes.ts`), inventory (`material.routes.ts` project leftovers), project-control (`job-card.routes.ts:66`, `project-control.routes.ts:89`), `shared/client-fence.ts:23` |
| Severity / priority | Medium / P2 |
| Preconditions | Signed in as Admin, or anyone who may create a project |
| Reproduction | 1. `POST /api/v1/projects` `{"projectNumber":"QA 50% OFF","name":"QA percent project","status":"ACTIVE"}` → 201. 2. `GET /api/v1/projects/QA%2050%25%20OFF` → **500**. 3. `GET /api/v1/projects/QA%2050%25%20OFF/schedules` → **500**. Also `/projects/abc%25zz`, `/timesheets/x%25`, `/job-cards/x%25` → 500, while `/materials/x%25` → 404 |
| Expected | A project the API accepts can be opened. A malformed parameter answers 400 or 404 |
| Actual | Fastify already decodes path parameters. These routes call `decodeURIComponent` again. A literal `%` not followed by two hex digits makes it throw `URIError`, answered 500. A `%` that is followed by two hex digits is silently turned into another character, so `/projects/A%2541` reads project `AA` |
| Evidence | Responses above, request ids `req-217x`, `req-2183` in the QA API's log; 13 `decodeURIComponent` calls on route parameters: 10 in project and material routes, two shared `param` helpers used by every job-card and Project Control route, and the fence (`grep -rn decodeURIComponent src`; the other four decode upload file-name headers, which is correct) |
| Root cause | A second decode of a value the router has decoded. The project number schema allows any 1 to 64 characters (`project.routes.ts:14`), so the app can create a project it can't then open |
| Business impact | A project whose number holds `%` can't be opened, planned, budgeted or closed in the app. Real numbers follow `AFRI-nnnn`, so it is unlikely, but nothing stops it |
| Security impact | **A narrow client-fence bypass** (corrected on 18 December 2026; the first entry said "none found", which was wrong). The fence decodes the raw path once and the route decoded it twice, so they could read different projects. A client given a project numbered `X%41` who asks for `/projects/X%2541` passes the fence, which checks `X%41`, and reads project `XA`, which they were not given. It needs an Admin to give a client a project whose number holds `%` and two hex digits, so it is unlikely, but it is a cross-project read. Shown on the old code by the integration test below |
| Recommended fix | Remove the second decode in the 12 route places: use the parameter as Fastify gives it. The fence is the exception: it reads the raw path, so its one decode is what makes it check the project the route reads, and it stays |
| Fix | Authorised by the owner on 18 December 2026. The 10 project and material route reads and the two `param` helpers use the parameter as given. The fence keeps its single decode through `decodedOnce`, which refuses a malformed escape instead of throwing. Refusing `%` in a new project number was not done: it would be a new business rule |
| Regression test | `integration/path-and-text-values.real-http.test.ts`: a project numbered `IT 50% OFF …` opens with its schedules, closing check, leftovers, control, budget and procurement pages, and can be changed; `IT-%41-…` reads itself, not `IT-A-…`; `/projects/abc%25zz`, `/job-cards/x%25` and `/timesheets/x%25` answer below 500; a client's person opens the project they were given and is refused the others, and given `IT-%41-…` reads that project, not `IT-A-…`. `src/shared/client-fence.test.ts`: the fence decodes once and refuses `%ZZ` and a lone `%` |
| Verification | All ten integration tests in that file (nine at first, then one for the second shape of QA-01) fail on the old code (500, or the wrong project) and pass with the fix, as the [execution report](TEST_EXECUTION_REPORT.md#fixes-qa-01-and-qa-02) records (10 / 10). The frontend encodes each project number once (`encodeURIComponent`), which is what the router decodes, so it needs no change |
| Status | Fixed, verified |

## QA-03: The request body is parsed before authentication

| Field | Value |
|---|---|
| Severity / priority | Informational / P4 |
| Observation | `authenticate` is a `preHandler` hook (it runs after Fastify parses the body). An unauthenticated request with a malformed JSON body gets 400 `FST_ERR_CTP_INVALID_JSON_BODY` instead of 401. The client-fence sweep showed the same: a DELETE with a JSON content type and no body got 400 before the fence was checked |
| Evidence | Client-fence sweep, run 1: 8 DELETE routes answered 400 `BAD_REQUEST`. Run 2, sent as a browser sends a DELETE: all 403 |
| Impact | No handler runs, and the default 1 MB body limit bounds the work. The five routes allowed more (the slip confirmation, 7.5 MB; the RFQ quotation file and three quality files, 10 MB) check sign-in in `onRequest`, before the body is read, so a request that isn't signed in can't make the server read more than 1 MB. (This entry first said the upload routes' 10 MB bounded it; corrected 19 December 2026.) The order only changes which error is given |
| Recommendation | None needed. If an attacker-facing 401 first is wanted, move `authenticate` to `onRequest` |
| Tests | 19 December 2026, at the owner's request: `integration/body-before-sign-in.real-http.test.ts` holds what makes the order harmless. (1) Every route but the three public ones (`GET /health`, `GET /health/ready`, `POST /auth/login`) has `authenticate` in its own `onRequest` or `preHandler`. (2) Every route allowed more than 1 MB has it in `onRequest`. (3) All 278 routes besides the three public ones (281 are registered; the probes' list held 278, see the execution report's correction) answer 401 `UNAUTHENTICATED` to a well-formed request without a token. (4) The 140 write routes, each sent seven bad bodies (malformed, empty, `null`, a NUL, plain text, form data, no content type) without a token, answer only 400, 401 or 415 in the error envelope with a request id. (5) 1 MB + 10 bytes to `POST /locations` is 413; 8 MB to each large route is 401. (6) Signed in as a client, 8 MB to each large route is 403. A hash of every table's rows is unchanged after each sweep. (7) The order itself: with a forged token, malformed JSON to `POST /locations` is 400 and `{}` is 401; a DELETE with a JSON content type and no body is 400, without one 401; a large route is 401 even with malformed JSON. Moving `authenticate` to `onRequest` changes (7), and (5)'s 413, which would become 401. The counts in (1) and (3) are of the 18 and 19 December runs. The client invite link (ADR-086) adds two public routes, `POST /client-invites/preview` and `/accept` (the token in the body is the credential): with it the test holds five public routes, and (1) and (3) hold for every other registered route, however many there are then |
| Verification | 7 / 7 on a fresh database, and in CI on `e5605c55` (62 files, 695 / 695). With (6) and the hashed footprint, 8 / 8, and the whole suite 62 files, 696 / 696 on a fresh database and in CI on `5e1439b7`. Each of three changes made on purpose was caught, then put back. (a) `authenticate` removed from `DELETE /locations/:id`: caught by (1). From outside it still answered 401, because `requirePermission` refuses a request nobody signed in, but it skips the account checks. (b) The RFQ quotation file signing in at `preHandler`: caught by (2). (c) Fastify's own refusals answered as 500: caught by (4), (5) and (7) |
| Status | Closed: the order is kept, and the tests above hold it |

## QA-04: The Admin floor was tested only without a database

| Field | Value |
|---|---|
| Severity / priority | Low / P3 |
| Finding | "Someone always holds Admin; never two or more down to one" (ADR-036) is enforced under the `afrinov:admins` advisory lock. Its only tests were unit tests against an in-memory database (`identity.service.test.ts:197`, `:200`); no test raced two deactivations on PostgreSQL |
| This run | Race X-08: three active Admins, two deactivations at once, 10 repetitions on a real database: every time one 200, one 409 "This would leave one active Admin…", two Admins left |
| Recommendation | Move the race into `integration/concurrent-decisions.real-http.test.ts` on its own database state (the suite's shared database holds other suites' Admins, so it must count first) |
| Fix | 18 December 2026, at the owner's request: `concurrent-decisions.real-http.test.ts`, "the Admin floor (ADR-036)". Each round starts at exactly three active Admins: Admins other suites left active are deactivated through the API (each step leaves three or more) and put back afterwards. Two Admins removing each other at once, 5 rounds: one succeeds, the other is refused (409 "one active Admin", or 401 if the other's change landed first), two Admins left, one of the pair active. One Admin's deactivation of one and role removal of the other at once, 3 rounds: [200, 409], two left |
| Verification | 3 runs of the suite alone, 9 / 9 each. With the `afrinov:admins` lock taken out, both tests fail in round 0 (`[200, 200]`, one Admin left); restored. Full integration suite on a fresh database: 61 files, 688 / 688 |
| Status | Closed: race tests in the suite |

## QA-05: Three write routes had no integration test (closed)

**At the baseline:** `POST /users/:id/password` (an Admin sets a temporary password),
`DELETE /locations/:id` and `PATCH /projects/:projectNumber/budget` (correct
the client's order number on the budget in force; the first entry called it
"replace the current budget with a reason", which is
`POST /sales-rfqs/:id/accept-budget`, already tested). Each was
called by the probes (no 5xx, correct 403s) but no test asserted what they did
on a real database. The recommendation was one integration test each.
(Corrected on 18 December 2026: the first entry also listed
`POST /project-steps/:id/rework`, which `job-card-edge-cases.real-http.test.ts`
does test, through a helper whose path the route tracer couldn't read.)

**Closed on 18 December 2026** with tests, each first shown able to fail by
breaking the rule it checks (see the
[execution report](TEST_EXECUTION_REPORT.md#qa-05-tests-for-the-three-untested-writes)):

- `integration/admin-writes.real-http.test.ts`: a temporary password ends the
  person's sign-ins, clears a lockout from wrong guesses, allows nothing but
  choosing a new password, and is audited without the password; refused for
  one's own account, an unknown person and anyone without `manage:users`.
  Deleting a location nothing refers to removes it and audits it; one with a
  location inside it, or with stock history, is refused and kept; refused
  without `delete:location`.
- `integration/project-control.real-http.test.ts`: correcting the order
  number changes the budget in force only, audits the old and new numbers,
  and is refused over 100 characters, without `accept:project_budget`, or
  with no budget. The budget
replacement and the temporary password carry the most risk.

## QA-06: No business workflow is tested through the browser

The Playwright suite holds 8 tests: signing in, a wrong password, signing out,
and five failure cases. None issues stock, approves an order, fills a job card
or signs a plan through the screens. The frontend's 1,961 unit tests mock the
API. So "what the screen shows equals what the server stored" is tested only
on each side separately. **Impact:** a field the screen sends under the wrong
name, or a figure it shows from the wrong property, passes every suite.
**Recommendation:** one Playwright spec per critical workflow on the real
backend, starting with BP-02 (issue and confirm a slip), BP-03 (project issue
approval), BP-09 (job card to approved day) and BP-11 (sign a plan).

**Tests added** (19 December 2026, at the owner's request): one Playwright
spec per workflow, on the real backend, each setting up its own data through
the API, doing the work a person does through the screens, then reading back
through the API what the server stored:

| Spec | Workflow | Through the screens | Read back from the server |
|---|---|---|---|
| `issue-and-confirm.spec.ts` | BP-02 | A store controller issues 3 of an item to a worker; the worker checks the slip and confirms it with their PIN on the same screen | One slip, to the worker, issued by the store controller, one line of 3; receipt `PIN` signed by the worker; 47 left of 50; the screen then offers "47 each on hand" |
| `project-issue-approval.spec.ts` | BP-03 | The store controller asks for 5 for a project; the Workshop Manager approves 4 with a note on Issues to approve | A request of 5, nothing moved while it waited; then approved at 4, by the Workshop Manager, with the note; 16 left of 20 held for the project; one slip of 4 confirmed by `APPROVAL`; the Approved list shows "(approved 4 each)" |
| `job-card-to-approved-day.spec.ts` | BP-09 | On My job card, the fitter fills in the timesheet beside their job card (4 h, finished) and sends it for approval; the Workshop Manager approves the timesheet on To approve | The job card's timesheet sent at 240 min, then approved; the step at 100 %, started and finished that day; 4 h booked to the project; the fitter's page shows it approved |
| `sign-quality-plan.spec.ts` | BP-11 | The Workshop Manager approves the plan and signs column A with a remark; the Quality Engineer, offered only column B, signs it; the client's person signs C | The plan approved at Rev 0; a sign-off per column, each by its own party, the remark kept; three `SIGN` entries on the audit log; every signer's screen shows the three marks |

A job card is issued by the backend's morning job, not through the API, so
that spec runs the job (loaded by a computed path, so the frontend's typecheck
doesn't take in the backend) on a past working day, as the integration suite
does, and runs one at a time, under a lock it keeps alive while it runs: the job settles every active plan as of the
morning it is given, so two runs side by side moved each other's plan.

**Can they fail?** Six faults of the kind this finding names, each put in the
screen's code, its spec run, and the file restored: the issue sending `qty`
for `quantity`; the stock list not reloaded after an issue (the old figure
shown); an approval sending `id` for `lineId`; the Approved list showing the
quantity asked for as the quantity approved; a job card sending `hours` for
`workedHours`; a sign-off sending `column` for `party`. All six were caught.

**Runs.** Each spec alone, then all 12 browser tests on 12 workers, none
retried: 12 / 12. The four specs three times each on 4 workers: 12 / 12.

**Status:** closed.

## QA-07: The requirements aren't in the repository

The 235 requirements this verification traced were read from code on 11
December 2026 and live outside the repository. They predate PRs #241 to
#253 (first recorded here as #243 to #252; see the correction below).
**Recommendation:** keep the requirements catalogue under document control
beside this folder and regenerate it with each release, so the traceability
matrix can be rebuilt from the repository alone.

**Correction.** The catalogue predated thirteen pull requests, not ten: PRs
#241 and #242 (the job card forecast) came after it too, and so did #253.

**Fix** (20 December 2026, at the owner's request):

- **The catalogue is in the repository**, as data under the QA folder:
  [`requirements/catalogue.mjs`](requirements/catalogue.mjs). Its baseline
  is now `fce66061`. Brought up to date from each pull request since, read
  against the code where a rule is named: 5 functional requirements added
  (JC-09 to JC-13: unallocated time, days waiting for HR, who sees whom, the
  week ahead, any dates), 6 non-functional (NFR-SEC-13 and 14, NFR-ERR-06,
  NFR-REL-11, NFR-PERF-01 and 02, from QA-01 to QA-03, QA-08 and QA-09), 9
  amended (AUTH-03, PC-04, PC-06, JC-01 to JC-03, JC-05, JC-06, JC-08), the
  Supervisor role added to the roles, and the job cards gap tied to RQ-1 to
  RQ-5. The town
  the company is in was left out, as the public repository doesn't carry it.
  193 functional and 53 non-functional requirements.
- **Two controlled documents are generated from it:** the
  [catalogue](REQUIREMENTS_CATALOGUE.md) (AFRI-OMS-QA-008) and the
  [traceability matrix](REQUIREMENTS_MATRIX.md) (AFRI-OMS-QA-009), which
  replaces the `rtm.csv` kept outside git.
- **`npm run docs:requirements`** writes both; `docs-ci.yml` runs
  `docs:requirements:check`, which fails when the catalogue page and its
  data differ or the matrix lists other requirements. The matrix itself is
  rebuilt when the catalogue changes and at each release, as it depends on
  every test. The tool's own tests run with `docs:test`.
- **The trace is stricter than the first one.** It finds routes registered
  on any receiver (the first missed the quality uploads); counts only the
  suites (`helpers.ts` traces nothing on its own); credits a requirement's
  source only with the routes whose route file reaches it through its
  imports, where the first credited every route in the same module (36
  requirements lose suites they never reached); and counts a frontend
  requirement as tested only when its page or library has a test file. That last check found two requirements with no test beside their
  file (POR-01, POR-08); both are tested elsewhere (`HandoverPanel`,
  `IssueStock`, `Movements`), and those tests are recorded in the catalogue
  as hand traces, with three more (AUTH-08, SOD-07, PO-02).

**Result:** all 193 traced, 188 by the tool and 5 by hand: 179 to integration suites on a real
database, 2 more by hand; 7 to their screens' tests, 3 more by hand; 2 to
unit tests. RPT-06 stays partial (endpoints with no screen). A trace shows a
test reaches the code, not that it asserts every rule. **Status:** closed.

## QA-08: No performance targets exist

No document sets a response time, throughput or concurrency target. This
verification measured a baseline (execution report, X-09) but can't judge it.
**Recommendation, for the owner to agree:** p95 under 500 ms and no errors for
reads at 25 simultaneous users on the production host; exports under 10 s.
These are about ten times the baseline measured here, which leaves room for a
smaller server and a larger database.

**Decision** (19 December 2026, the owner, by asking for QA-08 to be fixed):
the recommended targets, made exact, and one added for stock writes after
QA-09. 25 people at once for 60 s, each opening a page about every 2 s;
every page read and all reads together p95 within 500 ms; every export within
10 s; stock writes p95 within 1 s; no request failed (a 429 included). Written
in `docs/engineering/QUALITY_GATES.md`, "Performance targets", with a gate row
that blocks go-live.

**The check:** `npm run check:performance --workspace=@afrinov/backend`
(`scripts/check-performance.ts`), judged by `src/shared/performance-targets.ts`
(unit-tested, 7 tests). It reads 16 common pages and every export, as a
spreadsheet and, where offered, a PDF; skips a route the deployment doesn't
register (procurement off); and with `--writes` (refused unless the database
may be thrown away) posts stock writes. Exit 0 only when every target is met
with writes measured; 3 when writes weren't measured, so a read-only run is
never a pass. The deployment guide runs it on the
rehearsal stack before go-live (Part 9, step 3).

**Measured** on a throwaway API with a fresh, seeded database, on the
verifier's laptop: at the target load, under the production rate limits, every
target met (all reads p95 92 ms, the slowest page p95 416 ms, writes p95
457 ms, the slowest export 94 ms, nothing failed); as a stress run with no
pause, still met (reads p95 326 ms, the slowest page p95 484 ms, writes on one
item p95 828 ms). Page by page the margin is small: each page gets about 40
requests at the target pace, so its p95 (nearest rank, the 38th of 40) is
set by its three slowest answers. A later run, with PDF exports added and the
check refusing an incomplete run, met every target again (reads p95 56 ms,
the slowest page 80 ms, writes p95 142 ms, the inventory PDF 140 ms). The first run missed one target, correctly: the
timesheet export answered 400 without a date range, as the check had asked
without one; the check now asks for this month, as the page does.

**Still to do** (OPS-01): the full check, writes included, at the rehearsal on a machine of its own sized like production (deployment guide, Part 9, step 3). If the rehearsal shares the production server, writes can't be measured safely before go-live: going live then needs an exception in `docs/engineering/EXCEPTIONS.md`, and a read-only run on production after go-live ends at best incomplete (exit 3).

**Status:** closed.

## QA-09: A stock write that waits more than 5 seconds inside its transaction is refused with 500

First recorded as an observation under heavy parallel load; its cause, found
on the owner's request to fix it, is the wait, not the load.

| Field | Value |
|---|---|
| Severity / priority | Low / P3 |
| Observation | Found on 19 December 2026 while running QA-06's specs three times each on 12 browser workers at once, on the verifier's laptop, minutes after Docker had restarted. Three `POST /inventory-adjustments` calls ran past Prisma's default 5-second limit for an interactive transaction (in `recomputeBalance`, `src/shared/inventory/balances.ts:57`) and were refused: "A query cannot be executed on an expired transaction … 5021 ms passed". They were answered 500 `INTERNAL_ERROR` |
| Is that answer right? | By design, yes: `classifyPrismaError` leaves transaction failures to the internal-error path so they are logged at error severity as defects, never played down (`src/shared/errors.ts:135`). The transaction was rolled back, so nothing was written |
| Not the load | On a throwaway API (fresh `afrinov_qa_qa09_test`), simultaneous adjustments each on an item of its own, three rounds of 10, 20, 40 and 80: all 201, slowest 385 ms. Then with all 28 logical cores kept busy, two rounds of 40, 80 and 160: all 201, slowest 860 ms, and no expired transaction in the API's log. So CPU load alone made no adjustment wait. Adjustments of the same stock do queue behind its balance lock, by design (ADR-047), which is the wait described next |
| Cause | The 5 seconds passed inside the transaction, while it waited on the database. A stock write takes its balance lock before it reads (ADR-047), so it waits for whoever holds that stock: a count with many lines, the daily reconciliation, another write; or for a database slow after a restart, as on the verifier's machine. Prisma's default allows an interactive transaction 5 s; past it the write was refused and nothing posted. Reproduced exactly: with the balance lock held 7 s by another transaction, an adjustment of that stock answered 500 `INTERNAL_ERROR` |
| Impact | At a load well beyond the expected one, a stock write can fail outright rather than slow down. Nothing is half written, but the person sees a server fault |
| Recommendation | Raise the transaction limit; keep the 500 for a transaction that still runs out, as a defect to look into |
| Fix | 19 December 2026, at the owner's request: the shared client gives every interactive transaction `TRANSACTION_TIMEOUT_MS`, 15 s, unless its call sets its own (`src/shared/db.ts`). Every call that set its own already allowed 20 s or more, so none is shortened. 15 s is well inside the 30 s a request may take. `AGENTS.md` records the rule |
| Verification | `integration/transaction-waits.real-http.test.ts`: with the balance lock held 7 s by another transaction, the adjustment waits about 7 s, then posts once (201), ledger and balance both 12; and the limit is checked to sit above 7 s and below 30 s. With the client's default taken out, the adjustment fails: 500 `INTERNAL_ERROR`, the fault recorded; restored. Typecheck, lint, backend unit tests 1,665 / 1,665; full integration suite on a fresh database, 63 files, 698 / 698 |
| Status | Fixed, verified |

---

## QA-10: On a new server, the scripts run on it stop for want of a generated Prisma client

| Field | Value |
|---|---|
| Severity / priority | Medium / P2 |
| Observation | Found on 22 December 2026 in the OPS-01 rehearsal (`docs/engineering/VERIFICATION_EVIDENCE.md`): on a fresh clone, after `npm ci`, `npm run check:issued-stock` stopped at once: "The requested module '@prisma/client' does not provide an export named 'PrismaClient'" |
| Cause | Prisma 7 writes its client only when `prisma generate` runs. The containers do it in their build; on the server's own copy nothing did. The deployment guide's Part 2 ran `npm ci` alone, so every script run on the server (`import:workbook` and the `check:*` of Part 10, `db:rotate-admin`) would stop the same way |
| Impact | On go-live day the one production import (Part 10.5) would stop before writing anything. Nothing would be damaged, but go-live would wait on someone finding the fix. A rehearsal on the same server (Part 9) would most likely have found it first |
| Fix | 22 December 2026: Part 2 runs `npm run db:generate --workspace=@afrinov/backend` after `npm ci`; `ops/deploy.sh` and `ops/rollback.sh` install through `install_dependencies` (`ops/lib.sh`), which does both |
| Verification | On the rehearsal's clone: after generating, `check:issued-stock` reports "Everything adds up"; `deploy.sh` and `rollback.sh` pass ShellCheck in CI |
| Status | Fixed, verified |
