<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-006</b></td>
<td align="center"><b><i>Quality gates</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>21/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-006 updated=2026-12-21 by="Ntokozo Maselala" body=ee8377d0eb4e -->

# Quality gates

Every gate has a purpose, an executable check, an explicit pass/fail rule, a
trigger, and a failure policy. Gates run in CI (`.github/workflows/`) and can be
reproduced locally with the same commands.

## Gate matrix

| Gate | Check (command) | Pass rule | Trigger | Failure policy |
|---|---|---|---|---|
| Install | `npm ci` | Lockfile resolves | Every PR / push | Block |
| Typecheck | `npm run typecheck` | Exit 0 | Every PR; each app's check runs when its paths, the workspace manifests or its workflow changed (the frontend's also on backend paths), else skipped as a pass | Block (required on `main`) |
| Lint | `npm run lint` | Exit 0 | As typecheck | Block (required on `main`) |
| Unit tests | `npm test` | All pass | As typecheck | Block (required on `main`) |
| Build | `npm run build` | Exit 0 | As typecheck | Block (required on `main`) |
| Integration tests | `npm run test:integration` | All pass | Every PR; runs when backend paths, the workspace manifests or `backend-ci.yml` changed | Block (required on `main`) |
| Migration drift | `prisma migrate diff … --exit-code` | Empty diff (exit 0) for every schema difference Prisma can describe; CHECK constraints are outside it, and the stock floor's `CHECK (quantity >= 0)` is checked by `check:issued-stock` and the daily stock check | As integration tests | Block (required on `main`) |
| Migration apply | `prisma migrate deploy` on a clean DB | Exit 0 | As integration tests | Block (required on `main`) |
| Browser tests | `npx playwright test` on a real backend | All pass | Every PR; runs when frontend or backend paths, the workspace manifests or `frontend-ci.yml` changed | Block (required on `main`) |
| Dependency audit (prod) | `npm audit --omit=dev --audit-level=high` | No high/critical | Every PR / push / weekly | Block |
| Dependency audit (full) | `npm audit` | — | Every PR / push | Advisory only |
| Secret scanning | `gitleaks detect … --exit-code 1` | No new leak | Every PR / push | Block |
| CodeQL | `github/codeql-action` | No new alerts | PR, push, weekly | Block (via branch protection) |
| Workflow lint | `actionlint` | Exit 0 | Local / review | Advisory |
| Document control | `npm run docs:test` and `npm run docs:check` | All pass; every controlled document's header current | Every PR / push | Block |
| Relative links | `npm run docs:links` | — | Every PR / push | Advisory only |
| Performance | `npm run check:performance --workspace=@afrinov/backend` | Exit 0 (every target in "Performance targets" below met, writes included) on a rehearsal with a machine of its own, sized like production | Before go-live, at the rehearsal (deployment guide, Part 9, step 3); again after a change that may slow a page, an export or a stock write. Where the rehearsal shares the production server, writes can't be measured safely before go-live: that needs an exception in `EXCEPTIONS.md`, and a read-only run on production after go-live, exit 3 (exit 1 fails) | Blocks go-live. Not in CI: it measures a host, and CI's shared runners vary too much to judge one |

## Where each gate runs

- **Stage A (change validation):** `backend-ci.yml` `checks` job and
  `frontend-ci.yml` `checks` job — typecheck, lint, unit tests, build.
- **Stage B (PR assurance):** the above plus `backend-ci.yml` `integration`,
  `migration-drift`, `frontend-ci.yml` `e2e` (the Playwright browser tests,
  system audit H5), `security-ci.yml` (audit + secret scan), and `docs-ci.yml`
  (document control).
- **Stage C (main-branch verification):** the same workflows run on `push` to
  `main`, re-verifying the merged commit.
- **Weekly:** `security-ci.yml` and `codeql.yml` re-run on a schedule so a newly
  published advisory or a new CodeQL query fails without a code change.

## Running the gates locally

From `afrinov-platform/`:

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm audit --omit=dev --audit-level=high
npm run docs:stamp   # after changing any document, then commit what it writes
npm run docs:check
```

Integration tests and migration checks need a disposable PostgreSQL database
(see `apps/backend/README.md`). The drift check:

```sh
cd afrinov-platform/apps/backend
DATABASE_URL=… npx prisma migrate deploy
DATABASE_URL=… npx prisma migrate diff \
  --from-config-datasource --to-schema prisma/schema.prisma --script --exit-code
```

Secret scan (from the repository root):

```sh
gitleaks detect --source . --redact --no-banner \
  --config .gitleaks.toml --baseline-path .gitleaks-baseline.json --exit-code 1
```

## Investigating a failure

| Gate failed | First thing to look at |
|---|---|
| Typecheck / lint | The reported file and line; these are deterministic |
| Unit tests | The failing test name and assertion; run just that file |
| Integration tests | Is PostgreSQL reachable and is `SEED_ADMIN_PASSWORD` set? See `apps/backend/README.md` |
| Migration drift | Run the `migrate diff` command; the emitted SQL is the missing change. Add a migration; do not edit the schema to match a wrong database |
| Dependency audit | The advisory's package and severity; check whether a patched version exists in range |
| Secret scan | The file, line and commit in the report. **Do not paste the value anywhere.** If it is real: rotate, then remove |
| Document control | The files it names. Run `npm run docs:stamp` and commit what it writes; never edit a header by hand. See `docs/document-control/README.md` |

## Performance targets

Agreed by the owner on 19 December 2026 (QA-08). On a developer's laptop all
reads together came to about a fifth of the read target, which leaves room
for a smaller server and a larger database; the slowest pages came closer
(484 ms under stress), so they are the ones to watch
(`docs/quality-assurance/TEST_EXECUTION_REPORT.md`, QA-08). The figures live in code too
(`apps/backend/src/shared/performance-targets.ts`, which `check:performance` judges by):
change both together.

| What | Target |
|---|---|
| The load | 25 people at once for 60 s, each opening a page about every 2 s |
| Page reads | 95 in 100 answered within **500 ms**, for every page and for all pages together |
| Exports (spreadsheets and PDFs) | Each answered within **10 s** |
| Stock writes during the load | 95 in 100 within **1 s** |
| Failures | **None**: a request with no answer, or with an answer of 400 or above (a 429 from the rate limit included), misses the targets; and a stock write counts only if it answers **201** (posted): any other answer, a 202 (waiting for approval) included, is a failure |

The pages are the ones people open most: the item, stock, movement, order,
supplier, project, recipient, quality plan and settings lists, and the
Dashboard's summaries. The pace keeps one machine running the check under the
production rate limit (1,000 requests a minute from one address), as 25
people on 25 machines would be.

**Running it.** The check signs in once (an Admin, so every page opens) and
only reads unless asked to write:

```sh
PERF_API_URL=http://127.0.0.1:<API port>/api/v1 PERF_EMAIL=<admin> PERF_PASSWORD=<password> \
  npm run check:performance --workspace=@afrinov/backend
```

`--writes` adds the stock writes, one request in ten, all on one new item (the
worst case for its balance lock). It creates records, so it is refused unless
`PERF_THROWAWAY_DATABASE=yes`: use it only on a stack that is deleted
afterwards with its database volume (`docker compose down -v`), such as the rehearsal. `--think-ms 0` runs the same load with no
pause, a stress run for a stack with its rate limits raised. `--users` and
`--seconds` take whole numbers of at least 1. Never put the password in a
script or a commit.

It ends with one of four exit codes: **0** every target met, writes included
(the only pass); **1** a target missed, each named on a line marked MISS;
**2** the check could not run; **3** incomplete, every page and export measured met its
target but stock writes were not measured (a run without `--writes`). Exports
are measured as spreadsheets and, where a report offers one, as PDFs. A page
or export the deployment doesn't register (procurement switched off) is
listed as skipped, neither passed nor missed: one small read says whether
procurement is on. Before the load it reads each page once, unmeasured, as a
server just started pays a one-off cost on each route's first call that
people using a running system never see; its time isn't counted, but a
warm-up that fails (400 or above, or no answer) fails the run, marked MISS.
Exports are measured cold, once each. A request unanswered after two minutes
counts as failed, so an endpoint that hangs can't hold the check.

## Exceptions

A gate may be bypassed only through a documented exception in `EXCEPTIONS.md`
that names the gate, the reason, the mitigating control, the accountable owner,
and an expiry or review date. No security finding may be silently suppressed.

## Deliberately not gated

- **Coverage percentage threshold.** Coverage numbers alone do not prove test
  quality. Critical behavior (authorization, ledger integrity, configuration)
  is covered by targeted tests, and the AUD-01 test was shown to fail against
  the unfixed code. A coverage gate would add ceremony without that evidence.
- **Mutation testing.** Not introduced. It is a reasonable next step once the
  existing suite is stable in CI; noted in `IMPLEMENTATION_ROADMAP.md`.
- **DAST, SBOM, artifact signing, progressive delivery.** No running
  environment, artifact registry, or deployment pipeline exists in this
  repository to attach them to. Adding them would be ceremony, not control. See
  `IMPLEMENTATION_ROADMAP.md` for the conditions under which each becomes worth
  adding.
