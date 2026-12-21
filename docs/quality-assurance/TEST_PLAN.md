<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-QA-007</b></td>
<td align="center"><b><i>Master test plan</i></b><br><i>Quality Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-QA-007 updated=2026-12-21 by="Ntokozo Maselala" body=d50c60432444 -->

# Master test plan

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `63b80e62`, 2026-12-18 · **Edition:** 1

How the system was verified on 18 December 2026: what was tested, how, where,
and what was left out and why. The results are in the
[test execution report](TEST_EXECUTION_REPORT.md); the system it was planned
against is in the [system inventory](SYSTEM_INVENTORY.md).

## 1. Starting point

The last full verification ran on `9dfe496` on 30 November 2026
([ENG-014](../engineering/READINESS_EVIDENCE_REPORT.md)). The hostile-input
probe and the role-by-route authorization sweep last ran on 27 November
([ENG-012](../engineering/PRODUCTION_READINESS_ASSESSMENT.md)). Since then 33
migrations (77–109) and four large areas have landed: Quality Control (ADR-049
to 072), Project Control (ADR-060), job cards (ADR-073/074) and date ranges.
They add about 10,000 lines and roughly 85 routes that no probe or sweep has
ever called.

So this plan does two things:

1. **Re-run every gate** on the new baseline, as ENG-014 did, so the evidence is
   current.
2. **Point the black-box tests at the new surface**: probe every route with
   hostile input, sweep every route as every role, sweep the client fence
   route by route, and race the decisions the new modules added.

## 2. Scope

**In scope**

- Both workspaces in `afrinov-platform/` at `63b80e62`, with a clean tree.
- All 278 API routes then listed, all 16 roles and all 109 migrations. The
  server registers 281: the list missed the three quality file uploads (see
  the execution report's correction).
- The business processes BP-01 to BP-14 of the inventory, through the
  integration suite.
- Concurrency of the decisions added since the last review.
- Single-user latency of the routes the probes and sweeps called (X-03 to X-05),
  and a load baseline.

**Out of scope, and why**

| Not tested | Why | What would be needed |
|---|---|---|
| Production host, production data, deployed instance | Not reachable from this machine; nothing is deployed (OPS-01) | An installed host (`deployment.md` Parts 1–9) |
| Third-party business integrations, e-mail, notifications | There are none (system inventory §1). The one outside service is the off-site backup copy (`rclone`, when `BACKUP_REMOTE` is set): the backup and restore drill (X-14) covers the backup and a restore, not the copy off site, which needs a host with a remote (OPS-01) | The off-site copy made and restored on the production host (`deployment.md` Part 8) |
| Business workflows driven through the browser | At the baseline the browser suite held 8 tests of sign-in and failure handling; writing workflow specs was new development, not verification. Since 19 December 2026, at the owner's request, four workflows run through the browser (BP-02, BP-03, BP-09, BP-11, QA-06); the other ten are verified through the API only | A Playwright spec for each of the other workflows that matter, as they are next changed |
| Penetration test by a third party | Outside the means of this exercise | An independent tester |
| Two API processes at once | The supported deployment is one process; scheduled jobs run inside it | Decision on scaling first |
| Load beyond 25 simultaneous users | The business has one store controller and a workshop of tens | The targets agreed on 19 December 2026 are set at 25 people (QA-08); a larger target would need a new decision |
| Restore on the production host | Same as OPS-01 | The host |

## 3. Environment and safety

| Rule | How it was kept |
|---|---|
| Never touch production | Production isn't reachable from this machine |
| Never touch the developer's data | Every database used was created for its check, named `afrinov_qa_<check>_test` (the [execution report](TEST_EXECUTION_REPORT.md) names each one), in the test container only, and dropped afterwards. A script refused any other name. The dev servers on :4000 and :5173 were not stopped or called |
| Isolated API | A throwaway API on `127.0.0.1:4710` with its own random `JWT_SECRET`. Rate limits were raised there only, so the probe measured the routes rather than the limiter. Browser tests ran on ports 4810 and 5810 |
| No secrets in the evidence | The seed admin password was read from the git-ignored `.env.test` into the shell, never printed. Probe accounts used generated passwords and `@example.test` addresses |
| Preserve the working tree | The tree was clean at the start. The only change to product code was a temporary mutation of one line, restored with `git checkout` and checked with `git diff --quiet` (TEST_EXECUTION_REPORT, X-07) |
| No security control weakened | No control was switched off. The rate limit was raised on the throwaway API only, and its own test (`server.root.test.ts`) still ran |

## 4. Test data

- **Seeded:** reference data plus demo data (`SEED_DEMO_DATA=true`) through
  `db:test:seed`, which refuses any database not named `*_test`.
- **Made by each test:** every integration suite and the new race suite make
  their own records, named with a run id (`runId()`), so a suite never depends
  on another's data.
- **Probe accounts:** one account per role, `qa-<role>-<stamp>@example.test`,
  plus one client account given one demo project.
- **Clean-up:** each database is dropped after its check, so nothing is left
  to clean up.
- **No real data:** no real item names, people or figures from the workbook were
  used (the repository is public).

## 5. Test levels and techniques

| Level | Technique | Oracle (how a pass is decided) |
|---|---|---|
| Static | Typecheck, lint, dependency audit, migration drift | Exit status; an empty drift diff |
| Unit | Existing suites | Their assertions |
| Integration (real HTTP, real PostgreSQL) | Existing 58 suites; state-transition and decision-table tests inside them | Their assertions, including database reads after each step |
| Concurrency | New suite `concurrent-decisions.real-http.test.ts`; repeated 6 times; one mutation run to show it can fail | The database afterwards: one decision row, one posting, balance equals ledger, no negative stock |
| Authentication | P1: every route with no token | 401 on every protected route |
| Authorization | P4: 14 roles × 276 of the 278 routes listed: every role but Admin (it holds every permission) and Client (the fence, P5). Not called: `POST /auth/logout` and `POST /auth/password`, as in P5. Nor the three quality uploads the route list missed (`files.post`, [the correction](TEST_EXECUTION_REPORT.md#correction-three-routes-the-route-list-missed)): they are outside this criterion, and a role without the permission is refused one in `quality-records.real-http.test.ts`. The expected answer comes from the permission each handler requires (`requirePermission`, or either of two where the handler checks one before the other), read from the source | On the 179 routes with a route-level permission among the 278 listed (182 of 281 once the three quality uploads are counted): a role without it gets 403, and a 2xx without it is a failure unless the handler's own rule allows it (reviewed one by one: `kindsSeen` on `GET /purchase-orders`). On the 99 without one: any answer below 500 is expected, since the check is in the service or the read is open to any signed-in person (TD-014); a successful write there is reviewed. Any other answer is reviewed |
| Client fence | P5: a client-only account on 276 of the 278 routes. Not called: `POST /auth/logout` and `POST /auth/password`, which are inside the fence and would end or change the probe's own sign-in; they are part of the authentication contract, tested elsewhere: sign-out in `controls.real-http.test.ts`, `housekeeping.real-http.test.ts`, `auth.routes.test.ts` and the browser's `sign-out.spec.ts`; a password change in `auth.routes.test.ts` | 403 outside the fence (`shared/client-fence.ts`); their own project only |
| Robustness | P3, as Admin: hostile path ids (10) on every GET route with a parameter, and (in the rerun after the fixes) every DELETE route; query values (18 × 25 parameter names) on every GET route; bodies (7) on every POST, PUT and PATCH route. Not called: `POST /auth/logout`, `POST /auth/password` and `POST /users/:id/password`, which would end or change the probe's own sign-in. Nor the three quality uploads the route list missed: they were not probed, so the no-5xx result does not cover them ([the correction](TEST_EXECUTION_REPORT.md#correction-three-routes-the-route-list-missed)) | No 5xx, no timeout; a 4xx with the error envelope |
| Browser | Existing Playwright suite | Its assertions |
| Performance | Latency of every probe request; a 60-second load baseline with 10 and 25 virtual users | Recorded, not judged at the time: no target existed. Judged since QA-08's targets: met |
| Recovery | Backup and restore drill | Ran in CI on the last backend change; not re-run locally (see the execution report) |

Equivalence classes for the hostile inputs: valid-looking but unknown UUIDs,
wrong type (`abc`), boundaries (`-1`, `0`, `1e309`, 20-digit numbers), empty,
injection strings (SQL, HTML, path traversal, NUL), impossible dates
(`2026-02-30`, `2026-13-45`), JSON in a query string, oversized values (3,000
and 5,000 characters, a 100,000-character name), and malformed or
prototype-polluting bodies.

## 6. Risk-based priorities

Highest first. Each risk is matched to the tests that address it.

| # | Risk | Likelihood × impact | Tests |
|---|---|---|---|
| 1 | Stock goes negative or the ledger and balance disagree | Low × Critical | Stock-floor suites, reconciliation suite, new issue-request races |
| 2 | A role does what it shouldn't on the new modules | Medium × High | P4, P5 |
| 3 | A decision is made twice (double approval, double posting, double pay) | Medium × High | New race suite |
| 4 | Hostile input crashes a route (500) on the new modules | Medium × Medium | P3 |
| 5 | Overtime or labour cost miscalculated | Medium × High | `time-rules.test.ts`, project-control, job-card and date-range suites |
| 6 | A migration doesn't match the schema | Low × High | Drift check |
| 7 | A vulnerable dependency | Low × High | `npm audit`, CI's audit job |

## 7. Entry and exit criteria

**Entry:** a clean tree at a commit on `main`; the test database container up;
ports free for the throwaway servers.

**Exit, for a pass of this verification:**

- every gate exits 0;
- no 5xx from any probe;
- no 2xx without the permission;
- nothing outside the client fence reaches a client;
- every race leaves the database consistent, on every repetition.

**Outcome (18 December 2026).** "No 5xx from any probe" was **not met on the
baseline**: X-03 found 175 (QA-01, QA-02). After the fixes the probe was run
again and found 2 more of the same fault (X-03 run 3); with the fix completed,
run 4 gave **0 × 5xx** on the 275 routes it calls. The other criteria were
met on the baseline. The probe's three skipped routes are named in §5.

A finding below these bars is a defect, entered in the
[defect register](DEFECT_REGISTER.md).

## 8. Coverage gaps at the start

The integration suite calls 241 of the 271 routes written as literal paths, and all 7 template routes. These 30 it doesn't call.
The no-token and role sweeps (P1, P4) call all of them, and the hostile-input
phase (P3) all but `POST /auth/password` and `POST /users/:id/password`, which
it skips so as not to change the probe's own sign-in. Of those two, a password
change is tested in `auth.routes.test.ts`; the Admin's temporary password
(`POST /users/:id/password`) has no test of what it does (QA-05).

| Kind | Routes |
|---|---|
| Exports (Excel) | `GET /inventory-transactions/export`, `/reports/month-end/export`, `/reports/consumption/export`, `/reports/procurement-savings/export`, `/reports/reorder-list/export`, `/reports/inventory/export` |
| Prints and files | `GET /job-cards/day/:date/print`, `/data-pack-indexes/:id/print`, `/data-pack-indexes/:id/signed-copy`, `/quality-records/:id/print`, `/data-packs/:id/pdf`, `/quality-files/:id`, `/rfqs/:id/suppliers/:supplierId/quote-file` |
| Lookups and lists | `GET /activity/actors`, `/users/lookup`, `/inventory-transactions/actors`, `/projects`, `/purchase-orders/projects-by-material`, `/job-cards/waiting`, `/project-control/overview`, `/timesheets/bookable-steps`, `/trades`, `/reports/low-stock`, `/settings/values` |
| Writes | `POST /auth/password`, `POST /users/:id/password`, `DELETE /locations/:id`, `PATCH /projects/:projectNumber/budget` |
| Health | `GET /health`, `GET /health/ready` |

Some of these are called by the browser suite (`/auth/password` through
sign-in flows), the Postman collection or a unit test of the route. The list is
what the integration suite's own literals show. The first count, 240, missed
`POST /project-steps/:id/rework`: `job-card-edge-cases.real-http.test.ts`
calls it through a helper whose path holds a quote inside `${…}`, which the
tracer's pattern stopped at; corrected, it finds that route and no other. The
three writes after `/auth/password` are the ones
that matter: they are recommended for integration tests (QA-05).

**After QA-05's tests (18 December 2026)** the suite calls 245 of the 271
literal routes and all 7 template routes, 252 of 278: the four writes above
now have tests (`POST /auth/password` through the temporary-password test).
The 26 left are all reads: exports, prints and files, lookups, and health.
On the corrected count of 281 routes, 255: the three quality uploads the
list missed are called through `fetch`.
