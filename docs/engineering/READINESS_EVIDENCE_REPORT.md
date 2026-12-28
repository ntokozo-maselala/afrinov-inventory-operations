<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-014</b></td>
<td align="center"><b><i>Readiness evidence report</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-014 updated=2026-12-22 by="Ntokozo Maselala" body=4d2e0b75dbda -->

# Readiness evidence report

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `9dfe496`, 2026-11-30 · **Edition:** 1

Every check that guards a production release, run again on one commit of `main`,
with what each one showed and what should change as a result. It gives the
[production readiness assessment](PRODUCTION_READINESS_ASSESSMENT.md) fresh evidence
for its verdict. It doesn't replace that verdict. Findings carry over to the
[remediation plan](REMEDIATION_PLAN.md); the commands follow
[`QUALITY_GATES.md`](QUALITY_GATES.md) and the workflows in `.github/workflows/`.

## Summary

All fourteen checks passed on `9dfe496`, the merge of PR #223. That is every
job the eleven required checks on `main` run, plus the backup-and-restore drill
and the document-control checks. In numbers: 3,567 tests, no failures, no
retries; no vulnerable dependency; no new secret in 613 commits; no CodeQL
alert; and an empty Prisma drift diff between the migrations and the schema.
That diff covers only what Prisma can describe, not CHECK constraints: the
stock floor's CHECK is checked separately (see row 9).

The browser tests ran on a developer machine for the first time. The
assessment of 2026-11-27 listed that as not attempted.

**The verdict stays NOT READY.** Nothing in the code blocks a release. Two
things outside the code still do, and both are owner actions:

- **SEC-07:** rotate the bootstrap admin password that is still in the public
  history. *Closed since, on 2026-12-21: no local database accepts it and the
  owner reports no other use (`EXCEPTIONS.md`, EX-01). OPS-01 alone now
  blocks.*
- **OPS-01:** show the platform installed, restored and watched on the
  production host. *Narrowed on 22 December 2026 (ADR-088): recovery objectives agreed (RPO 24 hours, RTO one working day); alerts by email built; releases, rollback and restore scripted; these rehearsed on an isolated stack, the alerts in log mode (`VERIFICATION_EVIDENCE.md`, OPS-01 rehearsal). What remains needs the server: the install, a restore there, alerts delivered by email there, and the Azure availability test made and seen to fire.*

The run found five things to change, none of them blocking (P3 or P4). They are
listed in [Changes to be made](#changes-to-be-made).

## Scope and method

- **Examined:** the `main` branch at
  `9dfe496415820419d0823a3f66764ecde555a54e`, with a clean working tree. This
  covers both workspaces in `afrinov-platform/`, the 76 Prisma migrations, the
  backup service in `apps/backend/backup/`, the whole git history, and the 223
  controlled documents.
- **Not examined:**
  - No production host, production data or deployed instance. That is what
    OPS-01 waits on.
  - No load test, penetration test or hostile-input probe of a running API.
    The 2026-11-27 review ran the probe, the authorisation sweep and the Postman
    collection, and no API code has changed since.
  - CodeQL was not run on this machine (see the differences from CI below).
- **Environment:**
  - Windows 11, Node v24.21.0, npm 11.19.0.
  - PostgreSQL 16.15 in the Docker container `backend-test-db-1`, Docker
    Compose 5.5.1.
  - Playwright 1.65.1 with Chromium.
  - The packages already installed, not a fresh `npm ci`; `npm ls --all`
    reports no missing or invalid package.
- **Databases:** each suite ran on its own new database, created for the run
  and dropped after it:
  - `afrinov_prr_test`: integration tests and the backup drill.
  - `afrinov_e2e_test`: browser tests.
  - `afrinov_drift_test`: migration drift.
  - `afrinov_trace_test`: the traced rerun behind RE-01, then a second run
    on the same database to test reuse.

  None of the developer's own databases (`afrinov_test`,
  `afrinov_postman_test`, `afrinov_live_demo`) was used or changed.
- **Method:** each check ran with the command its CI job uses, from
  `afrinov-platform/` unless the table says otherwise. Every result below was
  read from the command's own output and exit status.

## Results

| # | Check | CI job it stands for | Command | Exit | Result |
|---|---|---|---|---|---|
| 1 | Typecheck | `Backend: typecheck, lint, unit tests, build`; `Frontend: …` | `npm run typecheck` | 0 | Both workspaces clean (76 s) |
| 2 | Lint | same | `npm run lint` | 0 | 0 errors, 0 warnings (24 s) |
| 3 | Unit tests, backend | same | `npm test` | 0 | 93 files, **1,464 / 1,464** (40 s) |
| 4 | Unit tests, frontend | same | `npm test` | 0 | 145 files, **1,672 / 1,672** (50 s) |
| 5 | Build | same | `npm run build` | 0 | Backend `tsc`; frontend `tsc -b && vite build`, no warnings (15 s) |
| 6 | Integration tests | `Backend: integration tests (real Postgres)` | `npm run db:test:migrate`, `db:test:seed`, `test:integration` (in `apps/backend`) | 0 | 42 files, **423 / 423** on a new database (106 s) |
| 7 | Backup and restore drill | same job, last step | `backup.sh`, then `restore.sh latest --drill`, in the image built from `apps/backend/backup` | 0 | Encrypted dump of 54 tables (263,858 bytes), copied off site. Restored into a new database that matched the backup: 407 ledger rows, 135 balances, 63 users, 76 migrations. `backup_runs` reads `RESTORE_TEST OK false`, `BACKUP OK true`, as CI requires |
| 8 | Browser tests | `Frontend: browser tests (Playwright, real backend)` | `CI=true npx playwright test` (in `apps/frontend`) | 0 | **8 / 8** passed the first time, none retried (14.2 s). Ports 4000 and 5173 were free again afterwards |
| 9 | Migration drift | `Backend: migration drift and database integrity` | `npx prisma migrate deploy`; `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code` | 0 | 76 migrations applied to an empty database; `-- This is an empty migration.` Prisma's diff can't see CHECK constraints, so the stock floor (`inventory_balances_quantity_non_negative`, ADR-047) is checked by `integration/stock-floor.real-http.test.ts`, "is in place on a freshly migrated database", which passed in row 6 |
| 10 | Dependency audit | `Dependency security audit (production)` | `npm audit --omit=dev --audit-level=high`; `npm audit` | 0 | 0 vulnerabilities, production and development |
| 11 | Secret scan | `Secret scanning` | `gitleaks detect --source . --redact --no-banner --config .gitleaks.toml --baseline-path .gitleaks-baseline.json --exit-code 1` | 0 | 613 commits (32.5 MB), "no leaks found". Without the baseline: exactly one finding, `generic-api-key` in `defaultAdmin.ts`, commit `db1501ac0b` (SEC-07). The baseline holds back nothing else |
| 12 | No spreadsheets | `No spreadsheets in the tree` | the job's `git ls-files \| grep -iE …` | 0 | None tracked |
| 13 | CodeQL | `Analyze (actions)`, `Analyze (javascript-typescript)` | read from GitHub: `gh api …/code-scanning/analyses?ref=refs/heads/main`, `…/code-scanning/alerts?state=open` | — | Workflow run `45996092193` on `9dfe496` succeeded; CodeQL 2.27.6 found 0 results in both languages; 0 open alerts on `main` |
| 14 | Document control | `Document control` | `npm run docs:test`, `docs:check`, `docs:links` | 0 | 20 / 20 tool tests; "223 documents, every header current"; 0 relative links lead nowhere |

The browser tests were:

- signing in;
- refusing wrong credentials;
- a copied token refused after sign-out;
- a failed read shows a retry;
- a dropped network shown as a connection problem;
- a refused change keeps the form and says why;
- an expired session returns to sign-in;
- an outage doesn't sign anyone out.

### How this run differed from CI

| CI | This run | Why it still stands for the job |
|---|---|---|
| Ubuntu runner, a Postgres service container | Windows 11, the local test container, a new database per suite | Same PostgreSQL major version, an empty database each time, the same migrate and seed steps |
| `npm run db:seed` with `NODE_ENV=test`, `SEED_DEMO_DATA=true` | `npm run db:test:seed` | The wrapper sets the same two values and refuses any database not named `*_test` |
| Backup drill with `docker run --network host` | `--network backend_default`, `PGHOST=backend-test-db-1` | Host networking doesn't reach the database the same way under Docker Desktop on Windows; the scripts and image are the same |
| gitleaks 8.30.1 Linux build, checked against a pinned SHA-256 | gitleaks 8.30.1 Windows build, checked against the release's `gitleaks_8.30.1_checksums.txt` | That file's Linux line is the hash `security-ci.yml` pins, so the file is the one CI trusts |
| CodeQL analysed on the runner | GitHub's own analysis of the same commit, read back | Running CodeQL here would need the CodeQL bundle (about 1 GB); the result read is for `9dfe496` itself, not an older commit |
| `npm ci` | The installed packages | `npm ls --all` exits 0; CI's own run on `9dfe496` installed from the lockfile |

## Changes to be made

Priorities as in the [remediation plan](REMEDIATION_PLAN.md): **P3** low, **P4**
informational. None blocks a release.

**All five changes landed on 2026-11-30**, on the owner's approval (PR #225).
The tests run for each are in the remediation plan's change register; they are
what was checked, not the "Done when" column word for word. RE-01's last
condition stays open until the next Prisma upgrade records its trace check.

| ID | Finding | Priority | Evidence | Change to make | Done when |
|---|---|---|---|---|---|
| RE-01 | Prisma runs overlapping queries on one transaction's connection, so `pg` warns that this will stop working in `pg` 9 | P3 | `NODE_OPTIONS=--trace-deprecation npm run test:integration`: `Client.query` ← `PgTransaction.performIO` (`@prisma/adapter-pg`) ← `interpretNode` ← `Array.map` (`@prisma/client` runtime). `pg` 8.23.1 is installed only through `@prisma/adapter-pg` 7.10.1; no `pg` 9 exists yet | No code change: today `pg` queues the queries, and 423 / 423 pass. Add `pg` to the "Held back" list in `AGENTS.md`: never override it to 9; on each Prisma upgrade, rerun the suite with `--trace-deprecation` and see whether the warning has gone | `AGENTS.md` records the hold, and the next Prisma upgrade records the result |
| RE-02 | The browser tests' Vite server listens on every network interface, and it passes `/api` through to the test backend | P3 | `e2e/global-setup.ts:73` starts `vite --port 5173 --host --strictPort`; the run printed `Network: http://192.168.0.116:5173/` (Wi-Fi). The backend itself is on `127.0.0.1` (line 62), but `vite.config.ts:22` sends `/api` to it | Bind Vite to loopback, as the Compose files are (SEC-03): drop `--host` or use `--host 127.0.0.1`, and use the same host name in `baseURL`, `CORS_ORIGIN` and the readiness check so IPv4 and IPv6 can't disagree | A run prints no `Network:` line, and 8 / 8 still pass on Windows and in CI |
| RE-03 | The production bundle contains a 27 kB `mockApi` chunk that it never loads | P4 | `vite build` writes `dist/assets/mockApi-*.js` (27.39 kB). Only code behind `FRONTEND_ONLY` imports it (`api/client.ts:303-307`, `api/rfqQuoteFile.ts:22` and `:48`), and `vite.config.ts` refuses a production build with `VITE_FRONTEND_ONLY=true` | Make the flag a value the bundler can fold, by reading `import.meta.env.VITE_FRONTEND_ONLY` at each import, or a `define` constant, so a production build leaves the chunk out | `vite build` writes no `mockApi` chunk, and `buildGuard.test.ts` and the demo build still pass |
| RE-04 | On Windows, the guarded seed and migrate wrapper triggers Node's DEP0190 warning | P4 | `npm run db:test:seed` prints `[DEP0190] Passing args to a child process with shell option true`; `scripts/test-database.ts:28-33` passes an argument list with `shell: true` on Windows | Pass one command line, as `apps/frontend/e2e/servers.ts` already does (every word is fixed, none comes from outside) | `db:test:migrate` and `db:test:seed` print no DEP0190 on Windows |
| RE-05 | There is no local recipe for three CI checks: the backup drill, the secret scan and CodeQL | P4 | `TESTING_GUIDE.md` covers unit, integration and browser tests only. The CI drill's `--network host` doesn't carry over to Docker Desktop. gitleaks and CodeQL are not installed by `npm ci` | Add "Running the CI checks locally" to `TESTING_GUIDE.md`: the drill on the Compose network, a checksum-verified gitleaks, and CodeQL read from GitHub or run from its bundle. Bring the guide's reused-database figures up to date while there: it still says 124 tests, and the suite now runs 423 (420 and 3 skipped on a reused database) | A developer can repeat every row of the Results table from the guide alone |

Changed with this report, so these are not left to do:

- the readiness assessment no longer says the browser tests were never run on a
  developer machine;
- the engineering index lists this report;
- the verification evidence points here;
- the remediation plan lists RE-01 to RE-05.

## Release blockers, unchanged

| ID | What is needed | Who | Evidence this run adds |
|---|---|---|---|
| SEC-07 | Rotate or remove the bootstrap admin account wherever the committed password was used, and record it in `EXCEPTIONS.md` (EX-01) | Owner | The secret scan still finds it in commit `db1501ac0b`, and only it. Rotating it doesn't remove it from history; the baseline keeps the scan green meanwhile. *Closed 2026-12-21 (EX-01)* |
| OPS-01 | Install on the production host (`deployment.md` Parts 1–9, `TRUST_PROXY` set), prove a restore there, prove alerting (RPO and RTO agreed 2026-12-22, ADR-088) | Owner and operator | The drill passes here and in CI. That shows the backup service works, not that the production host is backed up. *Since 2026-12-22 the objectives are agreed and alerting, releases and recovery are built and rehearsed (ADR-088); the host steps remain* |

When both are done, the assessment's verdict moves to **CONDITIONALLY READY**. SEC-07 is, since 2026-12-21: OPS-01's host evidence alone remains.

## Outstanding questions

- Should a fresh `npm ci` be part of the next edition? This run trusted the
  installed packages, after checking them with `npm ls --all`.

## Evidence

Command output was read in the session that ran it, and the checks are repeatable
from the commands in the Results table. Points that need more than a number:

- **Throwaway databases.** Each was created with `CREATE DATABASE <name> OWNER
  afrinov` in `backend-test-db-1`, migrated (76 migrations), seeded with demo data
  where the suite needs it, and dropped afterwards. The container then held only
  `afrinov_test`, `afrinov_postman_test` and `afrinov_live_demo`, as before the
  run.
- **Backup drill.** The key was a new random 32-byte value in a scratch folder. The
  off-site store was a local folder (`BACKUP_REMOTE=:local:/backups/offsite`), as
  in CI. The drill restored into `afrinov_restored_20261130_103401` and dropped
  it.
- **Build output.** The largest chunks: `exceljs` 929 kB (256 kB gzip) and `jspdf`
  400 kB (130 kB gzip), each loaded only when someone exports; the app's entry
  147 kB (45 kB gzip), React 258 kB (82 kB gzip).
- **Integration reruns.** With `NODE_OPTIONS=--trace-deprecation` on a new
  database: 423 / 423 (84 s), and the stack quoted under RE-01. Then again on
  that same database: 420 passed, 3 skipped (76 s). The 3 are the opening-balance
  import tests, which run once per database by design (`TESTING_GUIDE.md`,
  "Conventions that matter"). Nothing failed on the reused database.
- **Unit-test log.** 94 lines mention "warn" or "error". All are request logs
  from tests that send refused requests on purpose: `FORBIDDEN`,
  `VALIDATION_ERROR`, `UNAUTHENTICATED`, `TOO_MANY_REQUESTS`.
- **CodeQL history on `main`.** 0 results on every analysis from `daedfad`
  (the merge of PR #220) to `9dfe496`; the 4 at `71395dc` were SEC-08, fixed since.
- **Working tree.** `git status --short` was empty after every check: none of
  them wrote a tracked file.
