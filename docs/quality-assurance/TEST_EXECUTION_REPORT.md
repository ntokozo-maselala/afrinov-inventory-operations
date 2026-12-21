<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-006</b></td>
<td align="center"><b><i>Test execution report</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-006 updated=2026-12-21 by="Ntokozo Maselala" body=523338669427 -->

# Test execution report

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

What was run on 18 and 19 December 2026, what each run showed, and where the evidence
is. Failed and invalid runs are kept as well as the runs that replaced them. The
plan is in the [test plan](TEST_PLAN.md) and defects are in the
[defect register](DEFECT_REGISTER.md). The machine-readable totals of the baseline run of
18 December are in [`evidence/summary.json`](evidence/summary.json); the
runs after it (the fixes, QA-03 to QA-06 and QA-09) are recorded in this
report only. The run also wrote four
tables. The repository ignores every `*.csv` (they are usually workbook exports with business data), so these four are kept with the run's evidence outside git, not committed:

- `summary.json`: totals for every experiment below;
- `authorization-matrix.csv`: 3,864 role × route results;
- `client-fence.csv`;
- `route-coverage.csv`;
- `rtm.csv`.

**Environment** for every run: Windows 11, Node v24.21.0, npm 11.19.0,
PostgreSQL 16 in `backend-test-db-1`, a new `afrinov_qa_*_test` database per
check. The throwaway API ran on `127.0.0.1:4710` (system inventory §8).

## Summary

| # | Experiment | Kind | Result |
|---|---|---|---|
| X-01 | Typecheck, lint, build, dependency audit, migration drift | Static | **Pass**: all exit 0; 0 vulnerabilities; 109 migrations, empty drift diff |
| X-02 | Unit tests | Regression | **Pass**: backend 1,661 / 1,661 (108 files); frontend 1,961 / 1,961 (169 files). Latest, with the fixes' tests and QA-08's, CI on `3130af58` (PR #253): backend 1,672 / 1,672 |
| X-03 | Hostile-input probe, 275 of the 278 routes listed (281 exist: see [the correction](#correction-three-routes-the-route-list-missed)) | Robustness, security | **Fail on the baseline**: 175 × 500 on 66 routes, all from a NUL character or a double-decoded `%` (QA-01, QA-02); no other input caused a 5xx. **Pass after the fixes** (run 4, DELETE routes included): 64,580 requests, 0 × 5xx. See [Fixes](#fixes-qa-01-and-qa-02) |
| X-04 | No-token sweep, every route listed | Authentication | **Pass**: 278 / 278 answer 401, or are public. The three routes the list missed: 401 in QA-03's tests |
| X-05 | Role × route authorization sweep, 276 of the 278 routes listed (not sign-out or password change) | Authorization | **Pass**: no role got a 2xx without the route's permission; 1,855 correct 403s. Not swept: the three routes the list missed |
| X-06 | Client fence, every route listed | Authorization | **Pass**: 276 / 276 as expected; own project 200, another's 403. The three routes the list missed refuse a client account (QA-03's tests) |
| X-07 | Decision races (new suite) and a mutation run | Concurrency, integrity | **Pass**: 7 / 7, six runs; the suite catches a removed lock |
| X-08 | Admin-floor race | Concurrency | **Pass**: 10 / 10 |
| X-09 | Latency and load baseline | Performance | **Recorded**: no target existed to judge it (QA-08). Since QA-08's targets: **Pass**, every target met; see [QA-08](#qa-08-performance-targets-and-their-check) |
| X-10 | Overtime decision table | Business rules | **Pass**: 11 / 11 |
| X-11 | Integration suite, real PostgreSQL | Integration, end-to-end | **Pass**: 58 files, 663 / 663 (297 s); with X-07's suite, 59 files, 670 / 670 (251 s). Latest, CI on `3130af58` (PR #253), with every test this verification added: 63 files, 698 / 698 |
| X-12 | Browser suite (Playwright, real backend) | End-to-end | **Pass**: 8 / 8 (16 s). Latest, with QA-06's four workflow specs, CI on `3130af58` (PR #253): 12 / 12 |
| X-13 | Data integrity after all of the above | Integrity | **Pass**: every balance equals its ledger, none negative; five `check:*` scripts clean |
| X-14 | Backup and restore drill | Recovery | **Pass in CI**, on a backend identical to the baseline |
| X-15 | Security configuration | Security | **Pass**: headers, CORS allow-list, API docs gated by environment |
| X-16 | CI, CodeQL, secret scan on the baseline | Supply chain | **Pass**: every check on `63b80e62` succeeded; 0 open CodeQL alerts |

**Totals of executed tests and requests:**

| Source | Count | Passed | Failed | Notes |
|---|---:|---:|---:|---|
| Unit tests | 3,622 | 3,622 | 0 | At the baseline. Latest, CI on `3130af58` (PR #253): 3,633 (1,672 backend, 1,961 frontend) |
| Integration tests | 670 (663 + 7 new) | 670 | 0 | Run 2 of X-11. Latest, CI on `3130af58` (PR #253): 698 (670 + 10 for QA-01/02, 6 for QA-05, 2 for QA-04, 8 for QA-03, 2 for QA-09) |
| Browser tests | 8 | 8 | 0 | Latest, CI on `3130af58` (PR #253): 12 (8 + 4 for QA-06) |
| Overtime decisions | 11 | 11 | 0 | |
| Race repetitions | 6 runs × 7 tests, 10 Admin races | all | 0 | |
| Probe requests (X-03 to X-06) | 68,908 | — | 175 server errors | Judged per request, not as test cases |

## X-01: Static gates

- **Hypothesis:** the baseline compiles, lints, builds and has no known
  vulnerable dependency; the migrations match the schema.
- **Procedure:** from `afrinov-platform/`: `npm run typecheck`, `lint`, `build`;
  `npm audit --omit=dev --audit-level=high` and `npm audit`. In
  `apps/backend`, on the empty `afrinov_qa_drift_test`:
  `npx prisma migrate deploy`, then
  `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code`.
- **Observed:**
  - typecheck exit 0 (30 s);
  - lint exit 0 (28 s);
  - build exit 0 (28 s);
  - 0 vulnerabilities, production and all;
  - 109 migrations applied; `-- This is an empty migration.`, exit 0.
- **Conclusion:** supported. Prisma's diff can't see CHECK constraints; the
  stock floor's CHECK is asserted by `stock-floor.real-http.test.ts` in X-11.

## X-02: Unit tests

`npm test`:

- backend: 108 files, 1,661 passed, 61 s;
- frontend: 169 files, 1,961 passed.

The log holds error lines (for example "Workbook generation failed", 429s and
"Readiness check failed"). Those are tests of error paths, not failures. No
test was retried.

## X-03: Hostile-input probe

- **Hypothesis:** no input to any route makes the server answer 5xx or hang;
  bad input gets a 4xx in the error envelope.
- **Independent variables:**
  - path ids: NUL, `a<NUL>b`, `abc`, SQL, traversal, `%00`, 5,000 characters,
    `-1`, a 23-digit number, an unknown UUID;
  - query values: 18 values under 25 parameter names;
  - bodies: 7 (a NUL in every string field, not JSON, `[]`, `null`, a string,
    `__proto__`, impossible values and a 100,000-character name).
- **Controlled:** one API, Admin token, rate limits raised, one database.
- **Procedure:** `probe.mjs` P3, as Admin: hostile path ids and query values
  on every GET route, hostile bodies on every POST, PUT and PATCH route. Runs 1
  and 2 skipped the 9 DELETE routes; runs 3 and 4 (`probe-p3.mjs`, after the
  fixes) send them the hostile path ids too. Every run skips three routes that
  would end or change the probe's own sign-in: `POST /auth/logout`,
  `POST /auth/password` and `POST /users/:id/password`. So the probe covers 275
  of the 278 routes, not every one.
- **Run 1** (09:03–09:18): 57,218 requests, 13 × 500. The probe's `%00` was
  itself URL-encoded (`%2500`), so most routes received the text `%00`. Only
  the 13 routes that decode their parameter a second time turned it into a
  NUL. That is how QA-02 was found.
- **Run 2** (09:21–09:41, real NUL added, the 7 decision routes the first run
  missed added): 64,490 requests.
  - 2xx: 33,790; 4xx: 29,983.
  - **500: 175**, on 66 routes:
    - NUL in a path on 46 routes;
    - NUL in a query on 16 (`materialId`, `locationId`, `q`, `search`,
      `status`, `type`, `from`);
    - NUL in a body on 4 (`POST /projects`, `/suppliers`, `/work-activities`,
      `/sales-rfqs`);
    - `%00` double-decoded on 13 project and time routes.
  - The server log: 201 `PrismaClientKnownRequestError` P2039 (PostgreSQL
    22021), 7 `URIError: URI malformed`, 6 "Inventory report export failed".
  - **No 500 came from any other input**: SQL strings, scripts, traversal,
    impossible dates, huge numbers and prototype pollution all got 4xx or a
    correct 2xx.
  - **Status 0 (no answer reached the client): 542**, in one burst of 529
    consecutive requests (`/data-packs/:id/pdf` then `/quality-files/:id`)
    and 13 isolated ones. Replayed exactly, all 913 answered correctly
    (404, or 200 for a list) in under 50 ms each. The API stayed up the whole
    time, and its log has no error at those moments. **Classified as
    environment**: the client machine dropping connections after about 52,000
    requests. Not a product defect, and not counted as a pass for those
    requests until replayed.
- **Data after the refused writes:** no sales RFQ, supplier or project row
  was left by any 500 (a database query found none). Each create runs in one
  transaction.
- **Conclusion on the baseline:** hypothesis rejected for NUL characters and
  `%`. Defects QA-01 and QA-02.
- **Run 3** (after the first fix, DELETE routes added, fresh
  `afrinov_qa_p3_test`): 64,580 requests over 275 routes, 0 status 0.
  **500: 2**, both `GET /stock-counts?locationId=` with a NUL. The stock-count
  list matches the location inside the audit log's JSON, where PostgreSQL
  refuses a NUL as SQLSTATE `22P05`, not `22021`: the first fix covered only
  one of the two. The fix was completed (both SQLSTATEs) with a unit and an
  integration test, the integration test first shown failing.
- **Run 4** (the completed fix, fresh `afrinov_qa_p3b_test`, 470 s): 64,580
  requests over 275 routes, 9 of them DELETE: 2xx 33,791, 4xx 30,789,
  **5xx 0**, status 0 none. The API log has no `Unhandled error`; its 184
  NUL refusals were classified (182 × `22021`, 2 × `22P05`).
- **Conclusion after the fixes:** supported for the 275 routes probed.

## X-04: No-token sweep

Every route without a token, with an unknown UUID for path parameters: 278 of
278 answered 401, or were public (`/auth/login`, `/health`, `/health/ready`).
**Supported.**

## X-05: Authorization sweep

- **Hypothesis:** a role without the permission a route requires gets 403
  and nothing else.
- **Oracle:** the permission each handler requires, read from the route
  source: the first `requirePermission(req, PermissionCode.X)`, or "A or B"
  where a handler checks `userHasPermission(A)` before `requirePermission(B)`
  (9 routes). Each role's permissions come from `RolePermissions`.
- **Procedure:** the 14 roles other than Admin and Client, each with its own
  signed-in account, called 276 of the 278 routes listed (all but `POST /auth/logout` and
  `POST /auth/password`, which would end or change its own sign-in) with
  unknown ids and an empty body, 14 × 276 =
  3,864 requests.
- **Observed:**
  - **1,855** correct 403s;
  - **639** allowed for a role that holds the permission (2xx, or 400/404
    for the empty body and unknown ids);
  - **1,344** on routes with no route-level permission: reads open to any
    signed-in person (TD-014, registered), or checked in the service;
  - **14** successful writes without a route-level permission, all
    `POST /auth/refresh`, which any signed-in person may call;
  - **11** 403s for roles that hold `view:reports`: `GET
    /inventory-transactions/writeoffs-by-responsible` also requires
    `adjust:inventory` or `approve:write_off` (`inventory.routes.ts:282`), by
    design;
  - **1** 2xx without the route-level permission: Store Controller on
    `GET /purchase-orders`. By design: `kindsSeen` (`procurement.routes.ts:317`)
    lets whoever handles Stores orders list them. The oracle doesn't read that
    form.
- **Conclusion:** supported. No role reached a write it lacks the permission
  for.
- **Run 1 (invalid):** the probe sent a body with GET requests, which `fetch`
  refuses before sending. All 1,960 GET results were client errors, so run 1
  is discarded. Its route list had also missed 7 routes registered from a
  template string (`/job-cards/:id/${path}`, `/timesheets/:id/${path}`). Both
  were fixed for run 2.

## X-06: Client fence

- **Hypothesis:** a client-only account (ADR-061) gets 403 on every route
  outside `shared/client-fence.ts`, and sees only the project it was given.
- **Procedure:** `probe-client.mjs`, with a client given one demo project, on
  all routes except sign-out and password change (276).
- **Observed:**
  - 276 / 276 as expected, 9 of them inside the fence;
  - its own project's page 200, another project's 403;
  - the plan list answered with only its own projects (none had a plan).
- **Run 1:** 8 DELETE routes answered 400. The script sent a JSON content type
  with no body, and Fastify refused the body before authentication ran
  (QA-03). Sent as a browser sends a DELETE, all 8 were 403.
- **Conclusion:** supported.

## X-07: Decision races

**New suite:** `apps/backend/integration/concurrent-decisions.real-http.test.ts`
(7 tests). Each fires two requests with `Promise.all`, then reads the database.

| Test | Hypothesis | Observed |
|---|---|---|
| Same day recorded twice at once | One day, the other 409 | [201, 409]; 1 row |
| Two approvers approve one day at once | One approval, one priced entry | [200, 409]; 1 `APPROVED` event; 1 entry |
| Workshop Manager and Director approve one issue request at once | One issue, one confirmation | [201, 409]; 1 ledger line; 1 receipt confirmation; held stock 10 → 6 |
| Two requests asked at once for more than is held | Asking reserves stock; one is accepted | [202, 422]; 1 waiting |
| Stock falls after asking; both approved at once | One issued; never below zero | [201, 422 `INSUFFICIENT_BALANCE`]; held 4 → 1; balance equals ledger |
| Two people approve one write-off at once | One posting | [201, 409]; on hand 20 → 12; 1 `APPROVED` event |
| One approval sent twice at once with one idempotency key | Posted once, no 5xx | 2xx/4xx only; on hand 12 → 6; 1 `APPROVED` event |

- **Runs:**
  - First run: 1 failure. The test's hypothesis was wrong, not the system: it
    expected two requests for 4 of 6 held to be accepted, and the system
    refused the second at asking, because asking reserves stock
    (`issue-request.service.ts:177-190`). The test was redesigned into the two
    rows above.
  - Second run: a wrong body field on the test's own clean-up call (`note`
    for `reason`).
  - Then 7 / 7, and 7 / 7 on each of five more runs.
- **Mutation check:** the timesheet row lock (`timesheet.service.ts:450`,
  `SELECT … FOR UPDATE`) was removed for the run, and the file restored with
  `git checkout` (checked by `git diff --quiet`).
  - The first attempt was invalid: its test filter skipped the test that
    creates the day.
  - With both timesheet tests selected, 3 / 3 runs failed as they should.
    Both approvals succeeded ([200, 200]), and the day was priced twice: two
    entries, 600 minutes worked against 540 at work.
  - So the test detects the fault it targets.

## X-08: Admin-floor race

- **Hypothesis (ADR-036):** with three active Admins, two deactivations at
  once can't leave one.
- **Procedure:** `admin-race.mjs`, 10 repetitions, each starting at exactly
  three active Admins.
- **Observed:** 10 / 10 [200, 409]: "This would leave one active Admin, and
  nobody to reset their password…"; two Admins remained.
- **Invalid first attempt:** its set-up deactivated survivors from earlier
  iterations, which the rule itself refused, so iterations 2–5 started at
  four Admins. That attempt's first iteration was valid and passed.
- **Conclusion:** supported (QA-04).
- **Into the suite (18 December 2026):** the race is now in
  `concurrent-decisions.real-http.test.ts`, which CI's integration job runs:
  it passed in CI on `107c1bed` (PR #253) (61 files, 688 / 688); see
  [QA-04: the Admin-floor race in the suite](#qa-04-the-admin-floor-race-in-the-suite).

## X-09: Latency and load baseline

- **Single requests (X-03 to X-05, 68,105 timed requests on a developer
  machine):** p50 11 ms, p95 21 ms, p99 40 ms, max 911 ms. The slowest single
  answers were a project schedule (911 ms), the issue list (746 ms) and the
  adjustment summary (737 ms), each once, during the probe's heaviest load.
- **Load:** `load.mjs`, 60 s each, 15 common reads plus one stock write in ten,
  every write on the same stock (worst-case contention).

  | Users | Requests | Req/s | p50 | p95 | p99 | Errors | Writes (all 201) | Write p95 |
  |---:|---:|---:|---:|---:|---:|---:|---:|---:|
  | 10 | 19,172 | 319 | 16 ms | 172 ms | 196 ms | 0 | 1,915 | 204 ms |
  | 25 | 18,989 | 316 | 68 ms | 227 ms | 266 ms | 0 | 1,891 | 280 ms |

  At 25 users, reads alone had a p95 between 34 ms (suppliers) and 126 ms (job
  cards waiting). Writes to one stock row queue on its lock, as designed
  (ADR-047).

- **Invalid first load run:** the test item's opening stock (R200,000) went
  to approval, so every write was correctly refused 409, "already has an
  adjustment waiting". The item was repriced and the run repeated. Reads in
  that run: p95 41 ms (10 users), 102 ms (25 users), no errors.
- **Not measured:** memory and CPU of the process, frontend load time, the
  production host.

## X-10: Overtime decision table

- **Hypothesis:** the server splits time exactly as the owner's rules say:
  - ordinary time is 07:00–17:00 on weekdays;
  - weekday time before 07:00 or from 17:00 is overtime;
  - Saturday is all Saturday time, and Sunday all Sunday time;
  - a listed public holiday is all holiday time;
  - a shift is split at midnight into the day each part falls in.
- **Procedure:** `overtime.mjs`: `POST /timesheets` with one entry each, one
  new person per case; 2026-09-24 set as a public holiday for the run, then
  cleared.

| Case | Situation | Expected (minutes) | Result |
|---|---|---|---|
| OT-01 | Weekday 08:00–11:00 | ordinary 180 | Pass |
| OT-02 | Weekday 05:30–07:30 (early clock-in) | overtime 90, ordinary 30 | Pass |
| OT-03 | Weekday 16:00–19:00 | ordinary 60, overtime 120 | Pass |
| OT-04 | Friday 16:00–19:00 | ordinary 60, overtime 120 | Pass (Friday is an ordinary weekday: RQ-1) |
| OT-05 | Saturday 08:00–12:00 | Saturday 240 | Pass |
| OT-06 | Sunday 08:00–12:00 | Sunday 240 | Pass |
| OT-07 | Public holiday (Thursday) 07:00–11:00 | holiday 240 | Pass |
| OT-08 | Friday 22:00 – Saturday 02:00 | overtime 120, Saturday 120 | Pass |
| OT-09 | Saturday 22:00 – Sunday 02:00 | Saturday 120, Sunday 120 | Pass |
| OT-10 | Weekday 15:00–17:00 | ordinary 120 | Pass |
| OT-11 | Weekday 17:00–18:00 | overtime 60 | Pass |

The multipliers (1.5, 1.5, 2, 2) are checked by `project-control.real-http.test.ts`
("fixes the rate and rules") in X-11. What isn't settled is the rules, not
the arithmetic: RQ-1 to RQ-5.

## X-11: Integration suite

- **Run 1** on the new `afrinov_qa_it_test`: `db:test:migrate`, `db:test:seed`,
  `test:integration`: **58 files, 663 / 663, 297 s**, exit 0.
- **Run 2**, with X-07's suite added, on the new `afrinov_qa_it2_test`:
  **59 files, 670 / 670, 251 s** (265 s with migrate and seed), exit 0.
- With the tests added for QA-01, QA-02, QA-04 and QA-05: locally on a fresh
  `afrinov_qa_qa04b_test`, 61 files, 688 / 688; and in CI on `107c1bed` (PR #253),
  the "Backend: integration tests (real Postgres)" job, **61 files, 688 / 688**.
- With QA-03's first 7 tests as well: locally on a fresh
  `afrinov_qa_qa03full_test`, 62 files, 695 / 695 (320 s); and in CI on
  `e5605c55` (PR #253), **62 files, 695 / 695**.
- **Latest**, with QA-03's client-account test: locally on a fresh
  `afrinov_qa_qa03e_test`, 62 files, 696 / 696; and in CI on `5e1439b7`
  (PR #253), **62 files, 696 / 696**.

These suites are the end-to-end workflow evidence for BP-01 to BP-14. Each
signs in real accounts over HTTP, runs a business process step by step against
PostgreSQL, and reads the database after each step:

- `procurement`, `stock-receipts`;
- `project-issue-approval`, `receipts`;
- `write-off-approval`, `stock-counts`, `tool-loans`;
- `sales-rfqs`, `project-schedules`, `job-cards`, `project-control`;
- `quality-*`, `data-packs`, `month-end`, `closing-safely`;
- and the rest.

## X-12: Browser suite

`CI=true E2E_BACKEND_PORT=4810 E2E_FRONTEND_PORT=5810 npx playwright test` on
`afrinov_qa_e2e_test`: **8 / 8** in 16.2 s, none retried. Ports 4810 and 5810
were free afterwards. The developer's servers on 4000 and 5173 were not
touched. Scope is sign-in and failure handling only (QA-06). Since QA-06's
specs (19 December 2026), it also drives four workflows: see
[QA-06](#qa-06-browser-workflow-tests).

## X-13: Data integrity after everything

After X-03 to X-10 on `afrinov_qa_api_test`, about 140,000 requests in all:

- **Every balance equals its ledger.** SQL over every balance, with Stores
  stock as `held_for_project = ''` and NULL in the ledger: 0 different, 0
  ledger groups without a balance, **0 negative**.
- **The load test's two items add up exactly:**
  - 90,000 − 1,891 = 88,109 on 1,892 ledger lines;
  - 90,000 − 1,915 = 88,085 on 1,916 lines.
- **The repository's read-only checks:** `check:issued-stock` ("Everything
  adds up"), `check:units`, `check:catalogue`, `check:item-status` and
  `check:receipts` all exit 0.

## X-14: Backup and restore drill

Not re-run locally. The last backend change is `74e264d4`, and the backend
tree there is identical to the baseline (`git diff 74e264d4 63b80e62 --
afrinov-platform/apps/backend` is empty). On `74e264d4`, CI's integration job
(run 49335034620):

- kept an encrypted dump of 82 tables (493,003 bytes);
- restored it into a new database, which matched the backup: 408 ledger rows,
  135 balances, 109 migrations;
- dropped the restored database and wrote `RESTORE_TEST OK` and `BACKUP OK`.

That shows the backup service works. It doesn't show the production host is
backed up (OPS-01).

## X-15: Security configuration

On the throwaway API:

- **Helmet headers present:**
  - CSP `default-src 'none'` with `frame-ancestors 'none'`;
  - HSTS one year;
  - `nosniff`;
  - `X-Frame-Options SAMEORIGIN`;
  - `Referrer-Policy no-referrer`.
- **CORS:** a request from `https://evil.example` gets no
  `Access-Control-Allow-Origin`, and its preflight is answered only for the
  allow-listed origin.
- **API docs:** served only when `isApiDocsEnabled` allows it for the
  environment.

The bearer token is kept in `localStorage`: SEC-06, registered, unchanged.

## X-16: CI and supply chain on the baseline

GitHub check runs for `63b80e62` all succeeded:

- frontend jobs, browser tests;
- `Analyze` for JavaScript/TypeScript and Actions;
- the production dependency audit;
- secret scanning (gitleaks with the baseline);
- no spreadsheets;
- document control.

The backend jobs were skipped as unchanged; they passed on `74e264d4`.
CodeQL reports **0 open alerts**. gitleaks isn't installed on this machine, so
the secret scan is CI's.

## Fixes: QA-01 and QA-02

The owner authorised both fixes on 18 December 2026. They were made on branch
`fix/qa-01-02-null-and-percent`, from the baseline.

**Hypothesis.** QA-01 answers 500 only because `classifyPrismaError` doesn't
know PostgreSQL's refusal of a NUL, and QA-02 only because 12 route reads
decode a parameter the router has already decoded. Then the fixes turn every
500 found into a 400 or 404, and nothing else changes.

**Procedure.**

1. Wrote `integration/path-and-text-values.real-http.test.ts` (9 tests) and
   unit tests in `errors.test.ts` (2) and `client-fence.test.ts` (1).
2. Ran the new integration file on a fresh `afrinov_qa_fix_test` with the
   fixes: 9 / 9.
3. Set the fixes aside (`git stash` of the source only) and ran it again on
   the old code: **9 / 9 failed**, each with a 500 or the wrong project, so the
   tests detect both faults. Then restored the fixes.
4. Ran typecheck, lint, the backend unit tests and the full integration suite
   on a fresh database.

**Observations.**

- The server log showed a second shape of QA-01 the register's first fix
  missed: a raw query (`$executeRaw` in `rfq.service.ts`) reports the NUL as
  `P2010`, not `P2039`. The fix keys on the driver's SQLSTATE `22021`, so
  both are covered and every other `P2039` and `P2010` is still a defect.
- **QA-02 was worse than first recorded.** The old code let a client's person
  given project `IT-%41-…` read project `IT-A-…`, which they were not given:
  the fence decoded the raw path once and the route decoded it twice. The
  register said "no fence bypass"; that is corrected there.
- The hostile-input probe, rerun on the fixed code (X-03 run 3), found the
  first QA-01 fix incomplete: inside JSON, PostgreSQL refuses a NUL as
  `22P05`. The fix now covers `22021` and `22P05`; run 4 gave 0 × 5xx.
- The fence's own single decode was right and stays; the register's first
  recommendation to remove it was wrong, because the fence reads the raw path.
- The frontend encodes each project number once, so it needs no change.
- One full integration run was invalid: the source was set aside for step 3
  while it ran, so some files may have loaded the old code. It was stopped,
  its processes ended, and the suite was run again on a fresh
  `afrinov_qa_fix3_test`.

**Results.**

| Check | Result |
|---|---|
| Backend typecheck, lint | exit 0, exit 0 |
| Backend unit tests | 108 files, **1,665 / 1,665** (1,661 + 4) |
| New integration tests, old code | 10 / 10 failed, as expected (the `22P05` one against the first fix) |
| New integration tests, fixed code | 10 / 10 |
| Full integration suite, fixed code | 60 files, **679 / 679**, 252 s, before the `22P05` test was added; with it, 680, run by CI on the PR |
| Hostile-input probe, fixed code | Run 4: 64,580 requests, 275 routes, **0 × 5xx** |

**Conclusion.** The hypothesis holds: both faults are fixed, the regression
tests fail without the fixes, and nothing else in the suite changed. QA-01 and
QA-02 are closed as fixed and verified, and the hostile-input probe passes
(X-03 run 4).

## QA-04: The Admin-floor race in the suite

Added on 18 December 2026, at the owner's request.

**Hypothesis (ADR-036).** With exactly three active Admins, two changes at
once that each remove one Admin can't both succeed: the `afrinov:admins` lock
makes the second count see the first.

**Set-up.** The integration suite shares one database, and earlier suites
leave Admins active. Each round makes two Admins for itself, deactivates every
other active Admin but the bootstrap one through the API (each step leaves
three or more, so the floor allows it), and checks that three are active. The
Admins it found are put back afterwards.

**Tests**, in `concurrent-decisions.real-http.test.ts`:

| Test | Rounds | Must hold |
|---|---:|---|
| Two Admins removing each other at once | 5 | One succeeds; the other 409 "one active Admin", or 401 if the other's change landed before its sign-in was checked; two Admins left; one of the pair active |
| One Admin deactivating one and removing another's Admin role at once | 3 | `[200, 409]`; two Admins left |

**Results.**

| Check | Result |
|---|---|
| Typecheck, lint | exit 0 |
| The suite alone, fresh `afrinov_qa_qa04_test`, 3 runs | 9 / 9 each |
| With the lock taken out (`pg_advisory_xact_lock` line removed) | Both fail in round 0: `[200, 200]`, one Admin left. Restored with `git checkout` |
| Full integration suite, fresh `afrinov_qa_qa04b_test` | 61 files, **688 / 688** |
| CI on `107c1bed` (PR #253), integration job | 61 files, **688 / 688** |

**Conclusion.** Supported. QA-04 is closed.

## QA-05: Tests for the three untested writes

Added on 18 December 2026, at the owner's request.

**What the routes do, read from the code.** `POST /users/:id/password`
(`UserService.setTemporaryPassword`): sets a temporary password with
`mustChangePassword` and `passwordChangedAt`, audits `PASSWORD_RESET`, clears
the sign-in lockout; refused for one's own account. `DELETE /locations/:id`
(`LocationService.remove`): refused while a location is inside it or anything
refers to it (receipt lines, ledger lines, balances); otherwise deleted and
audited. `PATCH /projects/:projectNumber/budget`
(`ProjectBudgetService.setClientOrderRef`): changes the client's order number
on the budget in force and audits the old and new; it does not replace the
budget, as QA-05 first said.

**Tests.** 5 in `integration/admin-writes.real-http.test.ts`, 1 in
`integration/project-control.real-http.test.ts` (where a budget exists). On a
fresh `afrinov_qa_qa05_test`: both files 32 / 32, typecheck and lint exit 0.

**Can they fail?** Each rule was broken in the source, the test run, and the
file restored (`git checkout`):

| # | Fault put in | Result |
|---|---|---|
| M1 | Temporary password doesn't clear the lockout | Caught (1 failed) |
| M2 | Temporary password doesn't set `passwordChangedAt` | Caught |
| M3 | An Admin may set their own temporary password | Caught |
| M4 | A location with stock history may be deleted | Caught |
| M5 | Deleting a location isn't audited | Caught |
| M6 | Correcting the order number isn't audited | Caught: `expected undefined to deeply equal { clientOrderRef: 'PO 4500123' }` |

M4 to M6 were first run straight after M3 on the same database and are
**invalid**: under M3 the Admin had set their own temporary password, so every
later sign-in failed and every test was skipped. They were rerun on a fresh
`afrinov_qa_qa05b_test`. M6's first rerun used a name filter that skipped the
tests which make the budget, so it was run again on the whole file, where it
failed on the missing audit row, the fault put in.

**Coverage after.** 252 of 278 routes (245 of 271 literal, all 7 template);
the 26 left are all reads.

## QA-03: Tests for a request's body before sign-in

Added on 19 December 2026, at the owner's request. The order QA-03 records is
kept: most routes check sign-in in `preHandler`, after the body is parsed.

**What the tests hold.** `integration/body-before-sign-in.real-http.test.ts`,
8 tests. The routes are collected as the server registers them, so a new route
is covered without a change to the test: 281 under `/api/v1`, 3 of them public.

| Test | Holds |
|---|---|
| Routes known | The three public routes exist; more than 100 write routes seen |
| Sign-in on every route | Every route but `GET /health`, `GET /health/ready` and `POST /auth/login` has `authenticate` in its own `onRequest` or `preHandler` |
| Large bodies | All five routes allowed more than 1 MB have `authenticate` in `onRequest` |
| No-token sweep | All 278 routes besides the three public ones answer 401 `UNAUTHENTICATED` to a well-formed request; nothing written |
| Bad bodies | 140 write routes × 7 bodies without a token: only 400, 401 or 415, each in the error envelope with a request id; nothing written |
| Size | 1 MB + 10 bytes to `POST /locations`: 413 `PAYLOAD_TOO_LARGE`. 8 MB to each large route: 401 |
| Client account | Signed in as a client: 8 MB to each large route is 403 (the fence, in the same `onRequest` hook); nothing written |
| The order | Forged token: malformed JSON to `POST /locations` is 400, `{}` is 401. DELETE with a JSON content type and no body is 400, without one 401. A large route is 401 even with malformed JSON |

"Nothing written" compares a hash of every table's rows (all but
`_prisma_migrations`) before and after, so a row added, changed or removed in
any table fails it. The first version compared only the counts of four tables;
cubic's review of `e5605c55` pointed out that this didn't hold the claim.

**Can they fail?** Each fault was put in the source, the file run, and the
source restored (`git checkout`):

| # | Fault put in | Result |
|---|---|---|
| M1 | `authenticate` removed from `DELETE /locations/:id` | First version of the file: **not caught**, the route still answered 401 because `requirePermission` refuses a request nobody signed in (but it skips the account checks: deactivated, signed out, password changed). The "Sign-in on every route" test was added for it, and it was caught: `['DELETE /api/v1/locations/:id']` |
| M2 | The RFQ quotation file checks sign-in in `preHandler` (after reading up to 10 MB) | Caught by "Large bodies" |
| M3 | Fastify's own refusals answered as 500 | Caught by "Bad bodies" (405 wrong answers), "Size" and "The order" |

**Results.** Typecheck and lint exit 0. On a fresh `afrinov_qa_qa03_test`,
7 / 7; in CI on `e5605c55`, with the whole suite, 62 files, 695 / 695. With
the client-account test and the hashed footprint, on a fresh
`afrinov_qa_qa03d_test`, 8 / 8; the whole suite on a fresh
`afrinov_qa_qa03e_test`, 62 files, 696 / 696; in CI on `5e1439b7`,
**62 files, 696 / 696**.

**Conclusion.** Supported. QA-03 is closed: the order is kept, and the
tests hold what makes it harmless.

## QA-06: Browser workflow tests

Added on 19 December 2026, at the owner's request: four Playwright specs in
`apps/frontend/e2e/`, with `workflow.ts` beside them for the API set-up,
the run's own accounts and signing in through the sign-in page. What each
does and checks is in the [defect register](DEFECT_REGISTER.md#qa-06-no-business-workflow-is-tested-through-the-browser).

**Procedure.** A fresh `afrinov_qa_qa06_test`, migrated and seeded with demo
data as CI seeds it; the suite's own servers on ports 4720 and 5720
(`E2E_BACKEND_PORT`, `E2E_FRONTEND_PORT`), leaving 4000 and 5173 alone.

**Runs.**

| Run | Result |
|---|---|
| Each spec alone | 1 / 1 each, after fixes to the specs (below) |
| The whole browser suite, 12 workers, no retries | **12 / 12** (23 s) |
| The four specs three times each, 12 workers | 10 / 12, **invalid**: two job-card runs fought over the morning job (below) |
| The same, after the spec waits for another run of itself | job-card spec three times: 3 / 3; the four specs three times each on 4 workers: **12 / 12** |
| Typecheck, lint (frontend) | exit 0 |
| CI on `e4f865e0` (PR #253), browser job | **12 / 12** |

**What the runs showed about the specs.** The job-card spec at first used one
day for every run. The morning job issues a card to every worker and settles
every active plan as of the morning it is given, so one run moved another's
not-yet-started step and that run's fitter got an empty card. The spec now
holds a lock in the temp folder while it runs, touching it every 5 seconds;
a lock untouched for 30 seconds was left by a run that died and is taken
over. Whether the run passes or fails, it then puts back what it changed
beyond its own records: the job-card setting, its browser and API sessions,
its database connection and the lock, newest first. The records it made stay,
as every browser spec leaves its own: the accounts and the project carry the
run's id in their names, and the plan and the job card belong to that project. CI runs the spec once, so it never waits there. After cubic's review
of `e4f865e0` (the lock outlived a failed set-up, and a slow run could pass
for a dead one), on a fresh `afrinov_qa_qa06b_test`: the job-card spec three
times, 3 / 3, the lock gone afterwards; the whole browser suite, 12 / 12. In the BP-11 spec a signer's remark carries the same tooltip as
the mark in the column, so the check looks for the mark itself.

**What the runs showed about the system.** On 12 workers, three times each,
three stock adjustments in the set-up ran past Prisma's 5-second limit for a
transaction and were refused with 500: recorded as QA-09, since fixed (see
[QA-09](#qa-09-a-stock-write-that-waited-on-the-database)). On 4 workers it
didn't happen.

**Can they fail?** Six faults put in the screens' code, one at a time, each
file restored from git:

| # | Fault put in | Spec | Result |
|---|---|---|---|
| M1 | Issue sends `qty` for `quantity` | BP-02 | Caught: the issue refused, 400 not 201 |
| M2 | Stock not reloaded after an issue | BP-02 | Caught: the screen offered the old figure, not "47 each on hand" |
| M3 | Approval sends `id` for `lineId` | BP-03 | Caught: the approval refused |
| M4 | Approved list shows the quantity asked for as approved | BP-03 | Caught: no "(approved 4 each)" |
| M5 | Job card sends `hours` for `workedHours` | BP-09 | Caught: the card refused |
| M6 | Sign-off sends `column` for `party` | BP-11 | Caught: the sign-off refused |

**Frontend unit tests on this machine.** The full run, three times, failed 6
to 9 tests that differ each run, mostly 5-second timeouts, in files these
specs don't touch; run alone, the failing files pass (66 / 66). CI is the
record for them.

**Conclusion.** Supported. QA-06 is closed.

## QA-09: A stock write that waited on the database

Investigated and fixed on 19 December 2026, at the owner's request.

**Is it the load?** A throwaway API on `127.0.0.1:4711` with a fresh
`afrinov_qa_qa09_test`, and a script sending simultaneous adjustments, each
on an item of its own:

| Batch | Rounds | Answers | Slowest |
|---:|---:|---|---:|
| 10, 20, 40, 80 | 3 each | all 201 | 385 ms |
| 40, 80, 160, with all 28 logical cores kept busy | 2 each | all 201 | 860 ms |

No expired transaction in the API's log. CPU load alone made no adjustment
wait; adjustments of the same stock do queue behind its balance lock, by
design, and that wait is the cause.

**The cause.** The 5 seconds passed inside the transaction, waiting on the
database: for the stock's balance lock, which a write takes before it reads
(ADR-047), or for a database slow after a restart. Prisma allows an
interactive transaction 5 s by default.

**The fix.** `TRANSACTION_TIMEOUT_MS`, 15 s, the shared client's default
(`src/shared/db.ts`); calls that set their own already allowed 20 s or more.

**Test.** `integration/transaction-waits.real-http.test.ts`, 2 tests: another
transaction holds the stock's balance lock 7 s while an adjustment of it
arrives through the API.

| Run | Result |
|---|---|
| With the fix, fresh `afrinov_qa_qa09b_test` | 2 / 2; the adjustment waited about 7 s, then posted once; ledger and balance 12 |
| With the client's default taken out | **Fails**: 500 `INTERNAL_ERROR`, the fault QA-09 recorded; restored |
| Typecheck, lint, backend unit tests | exit 0; 1,665 / 1,665 |
| Full integration suite, fresh `afrinov_qa_qa09c_test` | 63 files, 698 / 698 (749 s, on a machine slow since a restart that day) |
| CI on `48002217` (PR #253), integration job | **63 files, 698 / 698** |

**Conclusion.** Supported. QA-09 is fixed.

## QA-08: Performance targets and their check

On 19 December 2026, at the owner's request. The targets are in
`docs/engineering/QUALITY_GATES.md`, "Performance targets"; the check is
`npm run check:performance --workspace=@afrinov/backend`.

**Procedure.** A fresh `afrinov_qa_qa08_test`, migrated and seeded with demo
data as CI seeds it; a throwaway API on `127.0.0.1:4712`. The check signed in
as the seeded Admin and ran with `--writes` (`PERF_THROWAWAY_DATABASE=yes`).

| Run | Rate limits | Result |
|---|---|---|
| Target load: 25 people, a page about every 2 s, 60 s, one request in ten a write | Production's (1,000 a minute, 5 sign-ins) | Exit 1, **correctly**: the timesheet export answered 400, as it needs a date range the check hadn't sent. Every page and write met its target |
| The same, the check now asking for this month | Production's | **Exit 0, every target met**: 669 reads, p95 92 ms, max 674 ms; the slowest page, the Movements list, p95 416 ms; 60 writes, p95 457 ms, max 1,714 ms; 7 exports, the slowest 94 ms; nothing failed or throttled |
| Stress: no pause between pages | Raised | **Exit 0**: 7,305 reads, p95 326 ms, max 932 ms; the slowest page, Job cards waiting, p95 484 ms; 802 writes, all on one item, p95 828 ms, max 1,398 ms; nothing failed |
| After cubic's review of `1c49ddfc`: PDF exports added, missing routes skipped, a run without writes incomplete | — | See below |
| Procurement switched off, read-only, 15 s | Production's | **Exit 3, as designed**: the purchase-order list and both procurement-savings exports listed as skipped; 183 reads, p95 51 ms; every measured export met (the two procurement exports skipped); "Incomplete: … stock writes were not measured" |
| `--users 0` | — | **Exit 2**: "--users needs a whole number of at least 1" |
| Target load with writes, procurement on, 9 exports (two PDFs) | Production's | **Exit 0, every target met**: 672 reads, p95 56 ms, the slowest page p95 80 ms; 61 writes, p95 142 ms; the slowest export, the inventory PDF, 140 ms |
| After cubic's review of `3130af58`: one small read (`/purchase-orders?limit=1`) says whether procurement is on, instead of fetching every route twice | — | See below |
| Procurement off, read-only, 10 s, on an API just started | Production's | Exit 1: three pages missed, each only by its first call (545 to 596 ms, nothing failed): a just-started server pays a one-off cost on each route's first call, which the old probe had been paying unseen. The check now reads each page once, unmeasured, before the load; exports are not warmed |
| The same, 60 s | Production's | **Exit 3, as designed**: 738 reads, p95 73 ms; three procurement routes skipped |
| Target load with writes, procurement on, on an API started cold | Production's | **Exit 0, every target met**: 668 reads, p95 82 ms, the slowest page p95 117 ms; 58 writes, p95 409 ms; the slowest export, the inventory PDF, 184 ms |

The judging is unit-tested (`src/shared/performance-targets.test.ts`, 7 tests
at the time; 9 since cubic's reviews added a very large run and a write
waiting for approval): nearest-rank percentiles, a single failed or throttled request failing
a run, each page judged alone and all reads together, an export by its
slowest answer, and an empty run failing.

**The margin.** Taken together, reads are well inside the target. Page by
page they are not always: at the target pace each page gets about 40
requests, so its p95 (the 38th of 40, nearest rank) is set by its three
slowest answers, and three slow answers move it (the Movements list's 416 ms
in one run, 67 ms in the next). In the stress run the slowest page came within
16 ms of the target. The pages to watch on the production server are the
Movements list, Job cards waiting, the stock value and the low-stock report.

**Not measured.** The production server; memory and CPU of the process;
the screens' own load time.

**Conclusion.** Supported on a developer machine. QA-08 is closed; the
production run is part of the rehearsal (deployment guide, Part 9, step 3).

## QA-07: The requirements under document control

On 20 December 2026, at the owner's request.

**What was done.** The catalogue (`requirements/catalogue.mjs`) was copied
into the repository and brought from `748873d8` to `fce66061`, pull request
by pull request (#241 to #253), the rules checked against the code where one
is named (the Supervisor's permissions, the cut-off and days-a-week
settings, the decision routes). `npm run docs:requirements` then wrote the
catalogue page and the matrix, and `docs:stamp` their headers.

**Runs.**

| Check | Result |
|---|---|
| The catalogue loads; duplicate ids | 193 functional, 53 non-functional, 16 roles; none |
| First trace, as the first run made it | 177 integration, 9 frontend, 4 unit, 3 none (AUTH-08, SOD-07, PO-02) |
| Frontend counted only with a test file beside the page or library | 7 frontend; POR-01 and POR-08 had none beside their files |
| Each untraced requirement searched by hand | All five tested: AUTH-08 by `landingPath` and `App.landing`; SOD-07 by `procurement` (closing short needs a reason), `write-off-approval` and `project-issue-approval` (an empty rejection reason is 400); PO-02 by `procurement` (the order's fields); POR-01 by `HandoverPanel` (Required) and `IssueStock` (Off); POR-08 by `Movements` (who confirmed; the paper lines on a slip not confirmed). Recorded in the catalogue as `tests` |
| Credit by reachability, after cubic's review of `2ff6a1f4`: a source is credited only with the routes whose route file reaches it through its imports, no longer every route in its module | 36 requirements lose suites they never reached; 2 rise from unit to integration (LED-03, MIG-01) |
| Final trace | **All 193 traced**: 179 integration, 2 by hand; 7 frontend, 3 by hand; 2 unit. RPT-06 stays partial |
| `npm run docs:test` | 23 / 23, three new for this tool |
| `docs:requirements:check` after one requirement's text changed without regenerating | **Fails**, naming the page and the command to run; restored, passes |
| `docs:check` | Every header current, 240 documents |

**Not done.** The 188 requirements carried over were not each read against
the code again: what changed since `748873d8` was read from each pull
request and its code. The matrix is a trace, as in section 2 of the
[traceability page](REQUIREMENTS_TRACEABILITY.md): it shows a test reaches a
requirement's code, not that it asserts every rule.

**Conclusion.** Supported. QA-07 is closed.

## Correction: three routes the route list missed

Found on 19 December 2026, while writing QA-03's tests, which collect the
routes as the server registers them. The server registers **281** routes
under `/api/v1`, not 278: 274 written as literal paths and 7 from a
template. The route list behind the [system inventory](SYSTEM_INVENTORY.md)
and every probe and sweep (X-03 to X-06) was read from the route files with
`app.get|post|put|patch|delete`, which misses three routes the Quality module
registers as `files.post` in a scope of its own (so only they take
`application/octet-stream`):

- `POST /quality-records/:id/files`
- `POST /quality-records/:id/signed-copy`
- `POST /data-pack-indexes/:id/signed-copy`

The inventory first explained the 281 OpenAPI operations as including
root-level health; they are the same 281 routes.

**What covers the three now.**

| Check | Covered by |
|---|---|
| No token | QA-03's tests: 401; `authenticate` runs in `onRequest`, before the body is read |
| Client account | QA-03's tests: 403, before the body is read |
| A role without the permission | `quality-records.real-http.test.ts`: a store controller is refused an upload (403). The 14-role sweep (X-05) didn't call them |
| Hostile input | Not probed (X-03). The file's type is read from its first bytes, and its name header is decoded once inside a `try` (400 if malformed) |
| Called by the integration suite | Yes, through `fetch`, which the static count doesn't see: `quality-records`, `data-packs`, `data-pack-index` and `cylinder-tests` |

**The figures, corrected.** Every figure in these reports stays as it was run
over the 278 routes listed. On the full 281: the integration suite calls 255
(252 found by the static count, plus the three uploads), 91%; the 26 it
doesn't call are all reads.

## Reproduction

The probe and race scripts were written for this run and are kept outside the
repository with the run's raw logs. They can be rebuilt from the procedures
above. The race suite (X-07) is in the repository. To repeat a probe:

1. create a `*_test` database, then migrate and seed it;
2. start an API on a spare loopback port with the test `.env` and raised rate
   limits;
3. sign in one account per role;
4. call every route the [system inventory](SYSTEM_INVENTORY.md) counts, as above.
