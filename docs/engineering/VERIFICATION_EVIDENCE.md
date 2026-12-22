<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-011</b></td>
<td align="center"><b><i>Verification evidence</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-011 updated=2026-12-22 by="Ntokozo Maselala" body=721343186558 -->

# Verification evidence

Raw command output backing every claim in `BASELINE_ASSESSMENT.md` and the
final report. Each entry records the exact command, the exit status, and the
key result. Nothing here is marked passing unless it was run and its output
inspected.

Environment: Node v24.21.0, npm 11.21.0, PostgreSQL 16 (Docker), worktree at
`59e30ad` plus the changes described in the final report.

## Static and build checks

| Check | Command | Exit | Result |
|---|---|---|---|
| Install | `npm ci` (from `afrinov-platform/`) | 0 | Lockfile resolved, no audit failures |
| Typecheck | `npm run typecheck` | 0 | Backend + frontend clean |
| Lint | `npm run lint` | 0 | ESLint clean, both workspaces |
| Unit tests | `npm test` | 0 | Backend 60 files / 852 tests; frontend 82 files / 856 tests |
| Build | `npm run build` | 0 | Backend `tsc`; frontend Vite build (chunk-size warning only) |
| Workflow lint | `actionlint .github/workflows/*.yml` | 0 | No findings |

## Dependency security

| Check | Command | Exit | Result |
|---|---|---|---|
| Production audit | `npm audit --omit=dev --audit-level=high` | 0 | 0 vulnerabilities |
| Full audit | `npm audit` | 0 | 0 vulnerabilities (dev included) |

## Database

| Check | Command | Exit | Result |
|---|---|---|---|
| Migrate clean DB | `npx prisma migrate deploy` | 0 | 27 migrations applied to an empty database |
| Drift detection (before fix) | `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` | 0 | Non-empty: two `AddForeignKey` statements for `inventory_balances` (DATA-03) |
| Drift detection (after fix) | same | 0 | `-- This is an empty migration.` — schema and migrations agree |
| Drift exit-code semantics | `... --script --exit-code` | 2 | Confirms a non-empty diff is a failing gate; 0 when empty, 1 on error |
| FK enforcement | `INSERT INTO inventory_balances(...) VALUES ('ghost','ghost2',...)` | 1 | Rejected: `violates foreign key constraint "inventory_balances_material_id_fkey"` |
| Orphan refusal | migrate against a DB seeded with an orphan row | 1 | `ERROR: inventory_balances has 1 orphan material row(s) and 1 orphan location row(s)...`; no partial DDL left (FKs absent) |
| Failed-migration state | `prisma migrate deploy` again after the refusal | 1 | `Error: P3009 — migrate found failed migrations in the target database`; the row in `_prisma_migrations` has `finished_at` NULL |
| Orphan recovery | delete orphan, `prisma migrate resolve --rolled-back 20260101000027_inventory_balance_foreign_keys`, redeploy | 0 | `All migrations have been successfully applied` |

## Integration tests (real HTTP + real PostgreSQL)

| Run | Command | Exit | Result |
|---|---|---|---|
| Full suite, fresh database | `npm run test:integration` | 0 | 17 files / 124 tests passing, 0 skipped |
| Full suite, reused database | `npm run test:integration` | 0 | 17 files / 121 passing, 3 skipped (opening-balance import is once-per-database, by design) |
| AUD-01 regression only | `npx vitest run --config vitest.integration.config.ts integration/identity-audit-atomicity.real-http.test.ts` | 0 | 5/5 passing (user, material, project, settings, plus the successful-update case) |

## Secret scanning

| Check | Command | Exit | Result |
|---|---|---|---|
| Scan (before config) | `gitleaks detect --source . --redact --exit-code 1` | 1 | 7 findings across 296 commits |
| Scan (with placeholder allowlist) | `... --config .gitleaks.toml ...` | 1 | 1 finding — the real historical credential only |
| Scan (with baseline) | `... --config .gitleaks.toml --baseline-path .gitleaks-baseline.json ...` | 0 | No new leaks |
| Negative test | plant a synthetic `ghp_…` token, rescan | 1 | Detected — the gate is not vacuous |
| Baseline content | `grep -c '<secret value>' .gitleaks-baseline.json` | 1 | 0 matches — the baseline stores no secret value |

## Test-first evidence for the fixes

**AUD-01** — with a fix reverted (the project `create` method restored to its
non-transactional shape), the matching failure-injection case fails:

```
AssertionError: expected { …(13) } to be null
 FAIL  … > rolls a project create back when the audit insert fails
 Test Files  1 failed (1)
      Tests  1 failed | 4 passed (5)
```

With the fix restored, the same file passes 5/5. This demonstrates the test
detects the defect rather than merely executing the code path.

**DATA-03** — the drift check output before the migration is the two
`AddForeignKey` statements quoted above; after the migration it is empty.

## Production readiness review, 2026-11-27

Backs [`PRODUCTION_READINESS_ASSESSMENT.md`](PRODUCTION_READINESS_ASSESSMENT.md)
and [`REMEDIATION_PLAN.md`](REMEDIATION_PLAN.md). Environment: Windows 11, Node
v24.21.0, npm 11.19.0, PostgreSQL 16 (Docker, `backend-test-db-1`), Docker Compose
v5.5.1. A separate git worktree at `71395dc`, branch
`chore/production-readiness-review`, so the developer's own checkout and running
servers were not touched. Throwaway databases `afrinov_prr_test` (integration) and
`afrinov_prr_api_test` (the API on `127.0.0.1:4710`), each dropped and rebuilt
before use.

### Gates, baseline and after

| Check | Command (from `afrinov-platform/`) | Baseline `71395dc` | After the changes |
|---|---|---|---|
| Install | `npm ci` | exit 0; 809 packages, 18 s; "found 0 vulnerabilities" | not re-run (no dependency changed) |
| Install scripts | `npm install-scripts ls` | "No packages with unreviewed install scripts." | — |
| Typecheck | `npm run typecheck` | exit 0 | exit 0 |
| Lint | `npm run lint` | exit 0 | exit 0 |
| Unit tests | `npm test` | exit 0; backend 89 files / 1,429; frontend 145 files / 1,672 | exit 0; backend 93 files / 1,464; frontend 145 files / 1,672 |
| Build | `npm run build` | exit 0 | exit 0 |
| Document control | `npm run docs:test`, `docs:check`, `docs:links` | exit 0 each | exit 0 each; "223 documents, every header current"; "0 relative link(s) lead nowhere" |
| Integration | `npm run test:integration --workspace=@afrinov/backend` | exit 0; 41 files / 400 | exit 0; 42 files / 423, on a database rebuilt for the run |
| Migrate empty database | `npm run db:test:migrate` | 76 migrations applied | 76 applied |
| Drift | `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code` | — | exit 0, `-- This is an empty migration.` |
| Production audit | `npm audit --omit=dev --audit-level=high` | — | exit 0, 0 vulnerabilities |
| Outdated | `npm outdated --workspaces --long` | patches and held-back majors only | — |
| Compose | `docker compose [-f docker-compose.yml] [-f docker-compose.prod.yml] [--profile test] config` | `db` `0.0.0.0:5432`, `backend` `0.0.0.0:4000` (file alone) | `127.0.0.1` for `db`, `backend` and `test-db`, alone and with the overlay |

The first full unit run after the changes failed one test,
`reporting.service.test.ts > stockStatus > filters by category`, with
`ApiError: category must be one of …`: the fixture asked for `ELECTRICAL`, which
the schema does not have (PRR-06). With the test asking for a real category and
checking the refusal, the backend suite passed 1,462 / 1,462; after the cubic fixes on PR #220 (the `?report=` case below), 1,464 / 1,464, and integration 423 / 423.

### Continuous integration

| Workflow | Last run on `main` | Commit | Result |
|---|---|---|---|
| Backend CI (checks, migration drift, integration) | 45782684666 | `02e4146` | success, all three jobs |
| Frontend CI (checks, Playwright on a real backend) | 45782684614 | `02e4146` | success, both jobs |
| Security CI, CodeQL, Docs CI | on `71395dc` | `71395dc` | success |

`git diff --stat 02e4146 71395dc -- afrinov-platform/apps` is empty: the
backend and frontend runs on `02e4146` cover the baseline's code.

### GitHub settings (read only)

| Read | Result |
|---|---|
| `gh api repos/…/branches/main/protection` | 404 "Branch not protected" |
| `gh api repos/…/rulesets` | one ruleset, "Restrictions", `enforcement: disabled` |
| `gh api repos/…/code-scanning/alerts?state=open` | 4: `js/polynomial-redos` (`supplier-fields.ts:40`), `js/incomplete-sanitization` ×3 (`workbook-report.ts:9`, `vendor-list.ts:228`, `reconciliation.ts:160`) |
| `gh api repos/…/dependabot/alerts?state=open` | 0 |
| `gh api repos/…/secret-scanning/alerts?state=open` | 0 |

The table above is the baseline. After PRs #220 and #221, at the owner's request:

| Read | Result |
|---|---|
| `gh api repos/…/branches/main/protection` | `enforce_admins` true; pull request required (0 approvals); force pushes and deletion off; `required_status_checks.strict` true; 11 checks, each `app_id` 15368: the 6 of Security CI, Docs CI and CodeQL, and `Backend: typecheck, lint, unit tests, build`, `Backend: migration drift and database integrity`, `Backend: integration tests (real Postgres)`, `Frontend: typecheck, lint, unit tests, build`, `Frontend: browser tests (Playwright, real backend)` (GATE-02) |
| `for n in 1 2 3 5; do gh api "repos/…/code-scanning/alerts/$n"; done` and `gh api 'repos/…/code-scanning/alerts?state=open'` | each of the four `fixed`, `fixed_at` 2026-11-27T07:23:24Z, the first scan of `main` after PR #220; the open-alert query returns 0 (SEC-08) |
| `gh pr checks 221` at `7c96c86` | 16 checks; every Backend and Frontend job ran and passed, CodeQL, Security CI and Docs CI passed |
| `gh pr checks 222` and `gh pr view 222 --json mergeStateStatus` (documentation only), with the eleven checks required | `Backend: what changed` and `Frontend: what changed` success; the five Backend and Frontend test jobs `skipped`; Security CI, Docs CI and CodeQL passed; `mergeStateStatus` CLEAN. A docs-only pull request is not blocked by the required Backend and Frontend checks |

### The running API

| Test | Result before the changes | After |
|---|---|---|
| Hostile-input probe: every GET, documented and common query parameters, 8 bad values each | 11,343 calls; 88 × 500 on `category` (6 routes) and `type` (5 routes); no 429 | 11,343 calls; **0 × 5xx**; no 429 |
| Authorisation sweep: 88 writes and every GET per low-privilege account | VIEWER 403 ×80, 400 ×3, 404 ×5; APPROVER the same; TECHNICIAN 403 ×72, 400 ×11, 404 ×5; **no 2xx write**, no 5xx | VIEWER, APPROVER, TECHNICIAN as before; SALES 403 ×73, 400 ×6, 404 ×9; PROCUREMENT 403 ×53, 400 ×18, 404 ×16, 415 ×1; **no 2xx write**, no 5xx |
| Record-level: a non-manager VIEWER on a real schedule, step and slip | 403 on all five; schedule unchanged | the same |
| Valid bodies on real records (after cubic, PR #220): a non-manager VIEWER creates a schedule on an Admin's project, starts next month, re-plans | — | 403, 403, 403; the project's schedules read back identical. With the five above, all 8 VIEWER routes that did not answer 403 in the sweep refuse a valid request. The probe rerun on the same code: 11,343 calls, 0 × 5xx |
| Postman, 426 requests | 1,223 / 1,223; 183 no-token calls all 401 | 1,223 / 1,223; 183 all 401; p50 10 ms, p95 56 ms, p99 290 ms |

A first probe run reached the global limit of 1,000 requests a minute, and most of
its calls were answered 429; it was discarded, the throwaway API restarted with
`RATE_LIMIT_GLOBAL=100000`, and the probe changed to refuse to report when any call
is throttled.

### Test-first evidence for the fixes

**PRR-02 / TD-029.** `integration/query-filters.real-http.test.ts` with the five
changed service and route files put back as they were at `71395dc`:

```
 Test Files  1 failed (1)
      Tests  11 failed | 11 passed (22)
```

The 11 failures are the 11 "refuses a value the enum does not have" tests; the 11
passing are "still lists for a real value and for an empty one". With the changes:
22 / 22. After the cubic fix on PR #220 the file has a 23rd case, a Movements report
with an unknown `?type=`, which passes on the old code too (it ignored the type) and
on the new: 23 / 23.

**PRR-03 / SEC-08.** The old `cleanWebsite` regex against `a` + n × `|` + `a`:

```
n=5000  old 11.3ms  new 0.11ms
n=10000 old 46.0ms  new 0.01ms
n=20000 old 181.7ms new 0.01ms
n=40000 old 720.5ms new 0.01ms
```

Doubling the length quadruples the time. `supplier-fields.test.ts` gives
`cleanWebsite` 200,000 separators and allows 500 ms; on that curve the old regex
would take about 18 s, so the test fails on the old code.

## Readiness evidence run, 2026-11-30

Every gate run again on `main` at `9dfe496`, each suite on its own new database.
The commands, exit statuses and results are in the
[readiness evidence report](READINESS_EVIDENCE_REPORT.md):

- **Unit tests:** backend 1,464 / 1,464, frontend 1,672 / 1,672.
- **Integration:** 423 / 423 on a new database; on a reused one, 420 passed
  and 3 skipped.
- **Browser tests:** 8 / 8, the first run on a developer machine.
- **Backup-and-restore drill:** both runs OK.
- **Migrations:** 76 applied; Prisma's drift diff empty. The diff can't see
  CHECK constraints, so the stock floor's is checked by
  `integration/stock-floor.real-http.test.ts`, which passed.
- **Security:** 0 vulnerabilities; gitleaks found no new leak in 613 commits;
  CodeQL 0 alerts.
- **Documents:** 223 current.

## SEC-07 check, 2026-12-21

Whether any account still accepts the admin password committed in
`db1501ac0b`. Read-only: each container stopped before the check was started,
checked and stopped again; nothing was written.

- **Method:** for every database in each container, every row of `users` was
  read and its bcrypt hash compared with the committed value (`bcryptjs`, the
  library the API uses). The value was read from Git inside the script and
  never printed. Each database printed how many accounts it read, so none was
  skipped silently; only the built-in `postgres` database, which has no
  `users` table, was.
- **Control:** the same comparison matched a fresh hash of the value and
  refused a wrong one.
- **Scope and result:**

  | Container (port) | Databases with users | Matches |
  |---|---|---|
  | Test server (5433) | 31 | 0 |
  | Development database, holding the stock import (5432) | 2 (24 accounts) | 0 |
  | Production rehearsal (5442) | 1 (1 account) | 0 |
  | Presentation (5499) | 1 (11 accounts) | 0 |
  | Outcomes demo (5451) | 2 (71 accounts) | 0 |
  | Demo (5439) | 1 (6 accounts) | 0 |

  No stored hash in any of them accepts the committed value. Whether the
  account that file seeded exists was not checked in every database, and
  doesn't decide the result: an account there with another password is not
  at risk from this value.
- **Not verified, the owner's confirmation:** the app was never installed on
  any other machine or server, and the value was never used for any other
  account or service.

## OPS-01 rehearsal, 2026-12-22

The release, rollback, restore and alerting of ADR-088, run end to end on an
isolated stack: a fresh clone of the OPS-01 branch in its own folder, its own
Compose project (`afrinov-ops01`), its own ports (database 5452, API 4110, from a Compose file of the
rehearsal's own, not committed: the committed `docker-compose.rehearsal.yml`
uses 5442 and 4100, which the long-standing local rehearsal holds)
and its own random secrets, never printed. Production Compose files, so the
API ran as `production`. The off-site store was a folder (`:local:`) inside
the backup volume, as in CI: this shows the copy and the restore path, not
Azure or any storage independent of the server, which the restore test on
the server shows (deployment guide, 8.3). No other
stack or database on the machine was touched; the stack was removed
afterwards, with its clone. The commands are in `ops/` and the deployment
guide.

| Step | What was done | Result |
|---|---|---|
| A | First install (guide, Part 4) | Ready; smoke test 5 / 5; 109 migrations |
| B | Entries through the API (`check:performance --writes`) | Every performance target met on this machine; 61 ledger lines |
| C | Backup, then the restore test from the off-site copy (Part 8.3) | Restored copy matched the backup's figures (ledger 61, migrations 109); recorded; copy dropped |
| D | `ops/deploy.sh v-b`: a release with one migration (a table, rehearsal only, never pushed) | Backup taken and named; the migration listed before installing; ready; smoke test 5 / 5; 110 migrations; both releases' images kept |
| E | Entries after the release, so after its backup | 128 ledger lines |
| F | `ops/rollback.sh` | Backup restored into a new database, matching its figures; swapped in; the earlier version started from its kept images, no build; smoke test 5 / 5. Live: ledger 61, migrations 109, the release's table absent. Kept as `afrinov_failed_…`: ledger 128, migrations 110, the table present. `check:issued-stock`: everything adds up |
| D2 | `ops/deploy.sh v-c`: a release without migrations | "None: the way back is ops/deploy.sh v-a"; smoke test 5 / 5 |
| G | The database volume deleted; the stack started on an empty database; `ops/restore.sh latest` | The newest off-site copy restored, matching the backup (ledger 61 before and after); smoke test 5 / 5; `check:issued-stock`: everything adds up; the empty database kept as `afrinov_replaced_…`. Run again after the fix below: a backup of the restored database taken and copied off site |
| H | The database container stopped, then started | 43 s later the API sent "PROBLEM: The API cannot reach the database" (to the log: no Microsoft 365 account here); at the next check after it came back, "Cleared" |
| I | `ops/evidence.sh` | The record written; none of the stack's three secrets appears in it or in the log (checked by search) |

**Found and fixed during the rehearsal:**

- The first run's rollback rebuilt the earlier version from source, and a
  network reset in `npm` during the build left the API stopped. `deploy.sh`
  now keeps the running version's images (and screens) before changing
  anything, and `rollback.sh` starts them without building (step F above).
- After `npm ci` the server's own scripts stopped with "`@prisma/client` does
  not provide an export named `PrismaClient`": nothing generated the client.
  The deployment guide's Part 2 had the same gap, so on a new server the
  go-live import would have stopped the same way: QA-10 in the
  [defect register](../quality-assurance/DEFECT_REGISTER.md). Fixed in the
  scripts and the guide.
- The restore tool's own last line told the operator to point `DATABASE_URL`
  at the copy, which the scripts had already swapped in; it is no longer shown
  there.

**Not shown here, and why:** email delivery through Microsoft Graph and the
Azure availability test need Afrinov's Microsoft 365 and Azure accounts; the
mailer is tested against Graph's documented answers (`alert-mailer.test.ts`).
The host's network exposure (`ss`), memory and operating system lines of the
record are blank on a Windows development machine. All are for the production
server (OPS-01; `docs/proposals/2026-12-ops-01/plan.md`, section 5).

### Round 2, after the review of PR #256

Merged to `main` with the fixes as `74e1e685` on 2026-12-22.

The release scripts again, after the fixes of the review, at `4f01e1c8`, on
a new isolated stack set up as above (a fresh clone, `afrinov-ops01`, ports
5452 and 4110, random secrets, removed afterwards). `AFRINOV_API_URL` was
left unset: every script found the stack's own API on 4110 through Compose.
Versions: v-a is `4f01e1c8`; v-b is v-a plus one migration,
`20260101000199_ops01_rehearsal_probe`, which creates the table
`ops01_rehearsal_probe (id integer PRIMARY KEY)` and inserts one row; v-d
(`7003404e`) is v-a with `RUN false` added at the end of the backend's
Dockerfile. v-b and v-d were commits in the rehearsal's clone only, removed
with it and never pushed; their contents, given here, are what to make again
to repeat the run (v-b's id was not kept). Exit is the script's exit status.

| Step | What was done | Exit | Result |
|---|---|---|---|
| A, B | Install of v-a; entries through the API; a backup | — | Smoke test 5 of 5; 109 migrations; 63 ledger lines |
| H | `ops/deploy.sh` to `origin/main`, from before the release scripts | 1 | Refused ("has no ops/deploy.sh"), nothing changed |
| I | `ops/deploy.sh v-b` with an untracked file in the checkout | 1 | Refused, nothing changed |
| G | `ops/deploy.sh v-d`: its build fails | 1 | Stopped at "building the images": the checkout back on v-a by itself, the image tags back on v-a's, no state file left, the API ready throughout, the history line "STOPPED before the cutover" |
| G2 | `ops/rollback.sh` after G | 1 | Refused: no release noted |
| D, E | `ops/deploy.sh v-b`; entries after it | 0 | 110 migrations, the probe table there; the state file noted the cutover; 129 ledger lines |
| F | `ops/rollback.sh --yes` | 0 | Kept images used; live back at 109 migrations and 63 lines, the probe table gone; the failed database kept with 110 and 129; `check:issued-stock` "Everything adds up" |
| K | `ops/deploy.sh v-b` again; its backup removed from the server's disk; `ops/rollback.sh --yes` with the bare name noted | 0, 0 | The copy fetched from `daily/` off site and restored, matching its figures (63 lines, 109 migrations) |
| J | `ops/restore.sh latest --yes` | 0 | Restored and matching, smoke test passed, a backup taken afterwards |
| L | `ops/evidence.sh` with `--site` alone, with an `http://` address, then with none | 1, 1, 0 | The first two refused; the record written. It said the checkout was not clean, rightly: the rehearsal had written its record into the checkout under a name not ignored |

**Found and fixed during round 2:** `deploy.sh`'s way back ran from an EXIT
trap after `main` had returned, when its local variables were gone, so the
first run of G stopped with "step: unbound variable" and left the checkout on
v-d. The values the trap reads are now global; G above is the run after the
fix.
