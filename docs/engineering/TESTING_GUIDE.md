<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-010</b></td>
<td align="center"><b><i>Testing guide</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>30/11/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-010 updated=2026-11-30 by="Ntokozo Maselala" body=fb03d1bed21b -->

# Testing guide

The repository already has a layered suite. This guide explains what each layer
is for, how to run it, and what it does and does not prove. Nothing here
replaces the tests themselves; it explains how to use them.

## Layers

| Layer | Location | Count (2026-11-30, with the RE-01 to RE-03 tests) | Proves |
|---|---|---|---|
| Backend unit | `apps/backend/src/**/*.test.ts` | 94 files / 1,465 tests | Business rules, validators, services in isolation (Prisma mocked at the module boundary) |
| Frontend unit / component | `apps/frontend/src/**/*.test.{ts,tsx}`, and the browser suite's helpers in `apps/frontend/e2e/*.test.ts` | 147 files / 1,678 tests | Component rendering, interaction, form validation, states |
| Backend integration | `apps/backend/integration/*.real-http.test.ts` | 42 files / 423 tests | Real HTTP → Fastify → Prisma → PostgreSQL, including authorization and concurrency |
| End-to-end | `apps/frontend/e2e/*.spec.ts` | 3 specs, 8 tests (sign-in, sign-out, failure handling) | The browser path through frontend + backend + database; run in CI by `frontend-ci.yml` `e2e` (system audit H5) |

Counts move with every feature: run the suites and read the totals.

## Running them

From `afrinov-platform/`:

```sh
npm test                 # both unit suites
npm run typecheck
npm run lint
npm run build
```

Backend integration tests need a real, disposable PostgreSQL database. See
`apps/backend/README.md` ("Running it locally"). In short:

```sh
cd apps/backend
# .env.test names a loopback database ending in _test, and SEED_ADMIN_PASSWORD.
# DATABASE_URL set in the shell overrides it, for a database of your own.
npm run db:test:migrate
npm run db:test:seed        # with demo data, which the suites read
npm run test:integration
```

Browser tests use the same kind of database, migrated and seeded with demo
data, and start the backend on 4000 and Vite on 5173 themselves, both on
`127.0.0.1` only, never the local network (`apps/frontend/e2e/origin.ts`). So
nothing else may be listening there:

```sh
cd apps/frontend
npx playwright install chromium   # once, or after a Playwright upgrade
npx playwright test
```

If something already answers on 4000 or 5173 (your dev servers), the suite
refuses to start and names the port: stop it and run again. The suite stops
its own servers with everything they started: at teardown, from an exit
hook if the run ends before teardown (an error), and through the terminal
on Ctrl+C, as they share the runner's process group. Only a runner killed
outright (SIGKILL, Task Manager) leaves them behind
(`apps/frontend/e2e/servers.ts`).

The harness refuses any non-loopback or non-`_test` database
(`requireIsolatedTestDatabaseUrl`), so a misconfiguration cannot point the suite
at development or production data.

## Running the CI checks locally

Every required check on `main` can be repeated on a developer machine before a
pull request. The commands below are the ones the workflows run, with the
changes a local machine needs. The
[readiness evidence report](READINESS_EVIDENCE_REPORT.md) is a full run of them.

**Use a new database for each check.** A suite run twice on one database can
skip tests (the opening-balance import, under "Conventions that matter"), and
evidence from a database that an earlier run changed is weaker. With the test
container on port 5433, started as `apps/backend/README.md` ("Running it
locally") says, with `POSTGRES_TEST_PASSWORD` set in the shell to the password
in `.env.test`'s `DATABASE_URL`:

```sh
docker exec backend-test-db-1 psql -U afrinov -d postgres -c "CREATE DATABASE afrinov_check_test OWNER afrinov"
# point DATABASE_URL at it (the .env.test URL with the name changed), migrate, seed, run the check
docker exec backend-test-db-1 psql -U afrinov -d postgres -c "DROP DATABASE afrinov_check_test"
```

### Migration drift (`Backend: migration drift and database integrity`)

From `apps/backend`, on a new, empty database:

```sh
npx prisma migrate deploy
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code
```

Exit 0 and `-- This is an empty migration.` pass. The diff covers what Prisma
can describe, not CHECK constraints: the stock floor's is checked by
`integration/stock-floor.real-http.test.ts`.

### Backup and restore drill (last step of `Backend: integration tests`)

CI runs the backup image with `--network host`. Under Docker Desktop (Windows,
macOS) that doesn't reach the test container the same way, so join the Compose
network and name the container instead. From `apps/backend`, in Git Bash or
another POSIX shell, after the integration tests:

```sh
docker build --quiet --tag afrinov-backup:local backup
drill="$(mktemp -d)"; mkdir -p "$drill/disk" "$drill/secrets"
# the image runs as postgres, so it must be able to write the disk and read the key, as in CI
chmod 777 "$drill/disk"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))" > "$drill/secrets/backup_key"
chmod 644 "$drill/secrets/backup_key"
# the password in .env.test's DATABASE_URL, percent-decoded (it is the same for every database there)
PGPASSWORD="$(node -e "const l=require('fs').readFileSync('.env.test','utf8').split(/\r?\n/).find((s)=>s.startsWith('DATABASE_URL='));console.log(decodeURIComponent(new URL(l.slice(13).replace(/^\"|\"\$/g,'')).password))")"
backup() {
  MSYS_NO_PATHCONV=1 docker run --rm --network backend_default \
    -e PGHOST=backend-test-db-1 -e PGUSER=afrinov -e PGPASSWORD="$PGPASSWORD" \
    -e PGDATABASE=afrinov_check_test -e BACKUP_REMOTE=:local:/backups/offsite \
    -v "$drill/disk:/backups" -v "$drill/secrets:/run/secrets:ro" \
    --entrypoint "$1" afrinov-backup:local "${@:2}"
}
backup /opt/afrinov-backup/backup.sh
backup /opt/afrinov-backup/restore.sh latest --drill
docker exec backend-test-db-1 psql -U afrinov -d afrinov_check_test -tAc \
  "SELECT kind || ' ' || status || ' ' || offsite FROM backup_runs ORDER BY finished_at DESC LIMIT 2"
```

It passes when the query prints two lines, `RESTORE_TEST OK false` then
`BACKUP OK true`, as CI requires. `MSYS_NO_PATHCONV=1` stops Git Bash rewriting the container
paths; it does nothing elsewhere. Remove `$drill` afterwards: it holds the key.

### Secret scan (`Secret scanning`)

gitleaks is not installed by `npm ci`. Use the version `security-ci.yml` pins
(8.30.1), checked before it runs:

1. Download `gitleaks_8.30.1_checksums.txt` and the archive for your platform
   from the gitleaks release page on GitHub.
2. Check that the file's `gitleaks_8.30.1_linux_x64.tar.gz` line is the
   SHA-256 that `security-ci.yml` pins. Then the file is the one CI trusts.
3. Check your archive against its own line in that file (`sha256sum`), and only
   then unpack it.

From the repository root:

```sh
gitleaks detect --source . --redact --no-banner \
  --config .gitleaks.toml --baseline-path .gitleaks-baseline.json --exit-code 1
```

"no leaks found" passes. Without `--baseline-path` it reports exactly one
finding, the password tracked as SEC-07; anything more is a new secret.

### CodeQL (`Analyze (actions)`, `Analyze (javascript-typescript)`)

CodeQL needs the CodeQL CLI bundle, about 1 GB, so it isn't part of a normal
setup. To read what GitHub found for a commit already pushed:

```sh
gh api "repos/<owner>/<repo>/code-scanning/analyses?ref=refs/heads/<branch>" \
  --jq '.[] | "\(.commit_sha[0:7]) \(.category) results=\(.results_count)"'
gh api "repos/<owner>/<repo>/code-scanning/alerts?state=open&ref=refs/heads/<branch>" --jq length
```

To run it before pushing, install the CLI bundle and follow GitHub's CodeQL CLI
documentation. The workflow analyses `actions` and `javascript-typescript`,
both with `build-mode: none` and the default queries.

### The rest

| Check | Command (from `afrinov-platform/` unless stated) |
|---|---|
| Typecheck, lint, unit tests, build | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build` |
| Dependency audit | `npm audit --omit=dev --audit-level=high` (fails the job), then `npm audit` (informational) |
| No spreadsheets | From the repository root: `git ls-files \| grep -iE '\.(xl[st][xmb]?\|xlam?\|f?ods\|ots\|numbers\|csv)$'` prints nothing |
| Document control | `npm run docs:test`, `npm run docs:check`, `npm run docs:links` |

## What each layer proves — and does not

- **Unit tests** prove logic and edge cases with dependencies mocked. They do
  not prove the database constraints, the HTTP contract, or authorization at the
  boundary.
- **Integration tests** prove the real request path, including role enforcement
  and concurrency. Prefer them for anything that depends on the database,
  transactions, or permissions.
- **E2E** proves the assembled browser path. It is intentionally narrow
  (critical journeys) because browser tests are slow and flaky-prone.

## Conventions that matter

- Integration suites create their own rows with a per-run suffix and leave them
  behind; the ledger is append-only by design. Do not depend on seed data that
  another suite might move.
- `ledgerAndBalance()` asserts the ADR-002 invariant (stored balance equals the
  ledger sum). Use it after any movement.
- The opening-balance import can run once per database, so three of its tests
  skip on a reused database and pass on a fresh one. This is by design, not a
  regression. On 2026-11-30 a fresh database gave 423 passed, and a second run
  on the same database 420 passed and 3 skipped.
- Failure injection uses test-only PostgreSQL triggers (see
  `integration/identity-audit-atomicity.real-http.test.ts`); the trigger is
  dropped in `afterAll`.

## Adding a test for a defect

1. Reproduce the failure with a test first and record its failing output.
2. Implement the smallest correct fix.
3. Re-run the focused test, then the surrounding suite.
4. Record the evidence (see `VERIFICATION_EVIDENCE.md` for the format).

A test that passes both before and after a fix proves nothing about the defect.
Confirm it fails against the unfixed code before you claim it as a regression
test.
