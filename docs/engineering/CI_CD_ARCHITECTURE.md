<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-002</b></td>
<td align="center"><b><i>CI/CD architecture</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-002 updated=2026-12-22 by="Ntokozo Maselala" body=1297d02bbdb2 -->

# CI/CD architecture

How changes are verified, from a push to the merge of a reviewed commit. The
existing platform (GitHub Actions) is reused; no new CI system was introduced.

## Workflows

| Workflow | File | Trigger | Jobs |
|---|---|---|---|
| Backend CI | `.github/workflows/backend-ci.yml` | Every PR (the jobs skip, as a pass, when no backend, workspace-manifest or workflow file changed); push to `main` on those paths | `changes`, then `checks` (typecheck, lint, unit tests, build), `migration-drift`, `integration` (real PostgreSQL) |
| Frontend CI | `.github/workflows/frontend-ci.yml` | Every PR (the jobs skip, as a pass, when no frontend, backend, workspace-manifest or workflow file changed); push to `main` on those paths | `changes`, then `checks` (typecheck, lint, unit tests, build), `e2e` (Playwright in Chromium against the real backend and a throwaway PostgreSQL; system audit H5) |
| Security CI | `.github/workflows/security-ci.yml` | Every PR and push to `main`; weekly schedule | `dependency-audit`, `secret-scan` |
| CodeQL | `.github/workflows/codeql.yml` | PR and push to `main`; weekly schedule | `analyze` (`javascript-typescript`, `actions`) |
| Docs CI | `.github/workflows/docs-ci.yml` | Every PR and push to `main` | `document-control` (the tool's tests, every document's Afrinov header current, relative links listed) |

## Staging model

The workstream maps onto the staged pipeline model as follows.

- **Stage A — change validation.** Every relevant push/PR runs install,
  typecheck, lint, unit tests, and build. These are fast, deterministic, and
  run first.
- **Stage B — pull request assurance.** Before merge: the Stage A checks plus
  integration tests against a real PostgreSQL service, the browser tests
  (`frontend-ci.yml` `e2e`), migration apply and drift detection, the production dependency audit, the secret scan, and CodeQL. All
  eleven are required checks on `main` (see "Branch protection" below).
- **Stage C — main-branch verification.** The same workflows re-run on `push`
  to `main`, so the merged commit is verified, not just the PR head.
- **Stages D–F — staging, production, post-deployment.** **On the server, not
  in CI** (ADR-088). A release is a tag on `main`, installed by
  `ops/deploy.sh` on the server: checks, a backup, the install, a smoke test,
  the way back (`ops/rollback.sh`). The rehearsal stack of the deployment
  guide, Part 9, is the staging environment. CI checks the scripts with
  ShellCheck and builds the production image, failing if the backup key's
  folder (`apps/backend/secrets/`) reaches any of its layers (`checks`), and runs the release's smoke test against the built
  API (`integration`). There is no artifact registry: the server builds its
  images and keeps the previous release's for going back. Not yet run on a
  production host (OPS-01).

## Design choices

- **Reuse the existing platform.** GitHub Actions is already in place and
  adequate. Introducing another CI system would add cost without adding control.
- **Security checks are repo-wide, not path-filtered.** `security-ci.yml` runs
  on every PR regardless of which paths changed, because a secret or a
  vulnerable lockfile can enter from anywhere.
- **Backend and Frontend CI run on every pull request, and skip inside.** Each
  workflow's first job (`Backend: what changed`, `Frontend: what changed`)
  lists the pull request's files with `git diff` and says whether its paths
  changed; the other jobs `need` it and are skipped by their `if:` when nothing
  did. A job skipped that way reports success, so its check can be required
  without blocking a documentation-only pull request, which a workflow-level
  `paths:` filter would (the workflow wouldn't report at all). It fails open:
  if the diff can't be worked out, or the job fails, everything runs. Pushes to
  `main` keep their `paths:` filter, as no check is required there. Plain `git`,
  so no third-party action is added.
- **Job names are unique across workflows** (`Backend: …`, `Frontend: …`),
  because a required check is matched by name.
- **A weekly schedule on security jobs.** A new advisory or a new CodeQL query
  should fail even when no code changed.
- **Least privilege.** Every workflow declares `permissions: contents: read`;
  CodeQL adds only `security-events: write` and `packages: read`.
- **Pinned actions.** Every `uses:` reference is a commit SHA with the tag in a
  comment, so an upstream tag move cannot change what runs.
- **Deterministic integration environment.** The integration and drift jobs use
  a real `postgres:16-alpine` service with a throwaway database and per-run
  generated secrets, matching what the production container runs on start.

## Branch protection (configuration, not code)

The workflows above become enforcing gates only when branch protection requires
them. This is a repository setting, not something a commit can guarantee.

**In force since 2026-11-27** (GATE-02, closed), read back with
`gh api repos/ntokozo-maselala/afrinov-inventory-operations/branches/main/protection`:

| Setting | Value |
|---|---|
| Pull request before merging | Required; 0 approving reviews (one maintainer: an author can't approve their own pull request); stale approvals dismissed |
| Required checks (GitHub Actions app only) | Eleven, below |
| Branch up to date before merging | Required |
| Applies to administrators | Yes |
| Force pushes, deletion | Blocked |

| Workflow | Required checks |
|---|---|
| Backend CI | `Backend: typecheck, lint, unit tests, build`, `Backend: migration drift and database integrity`, `Backend: integration tests (real Postgres)` |
| Frontend CI | `Frontend: typecheck, lint, unit tests, build`, `Frontend: browser tests (Playwright, real backend)` |
| Security CI | `Dependency security audit (production)`, `Secret scanning`, `No spreadsheets in the tree` |
| Docs CI | `Document control` |
| CodeQL | `Analyze (javascript-typescript)`, `Analyze (actions)` |

All eleven report on every pull request that targets `main`: Backend and
Frontend CI skip their jobs, as a pass, when the pull request touches none of
their paths. The six from Security CI, Docs CI and CodeQL were required first
(2026-11-27, PR #220); the five Backend and Frontend checks after PR #221 made
them report on every pull request under unique names. The `… what changed` jobs
are not required: if one fails, the jobs after it run anyway.

A `pull_request` run uses the workflow files of the pull request's merge
result, which already has `main`'s, so an older branch reports the new names
too. Only a branch that changes the workflow files itself can bring the old
definitions back, and then reports the old names (`Typecheck, lint, unit
tests, build` and so on) until `main` is merged into it. Either way a branch
behind `main` merges `main` before it can merge, as branches must be up to date.

The command that set the list, to repeat or change it (send the whole list:
it replaces what is there):

```sh
gh api -X PATCH repos/ntokozo-maselala/afrinov-inventory-operations/branches/main/protection/required_status_checks \
  --input - <<'EOF'
{ "strict": true, "checks": [
  { "context": "Dependency security audit (production)", "app_id": 15368 },
  { "context": "Secret scanning", "app_id": 15368 },
  { "context": "No spreadsheets in the tree", "app_id": 15368 },
  { "context": "Document control", "app_id": 15368 },
  { "context": "Analyze (javascript-typescript)", "app_id": 15368 },
  { "context": "Analyze (actions)", "app_id": 15368 },
  { "context": "Backend: typecheck, lint, unit tests, build", "app_id": 15368 },
  { "context": "Backend: migration drift and database integrity", "app_id": 15368 },
  { "context": "Backend: integration tests (real Postgres)", "app_id": 15368 },
  { "context": "Frontend: typecheck, lint, unit tests, build", "app_id": 15368 },
  { "context": "Frontend: browser tests (Playwright, real backend)", "app_id": 15368 }
] }
EOF
```

`15368` is the GitHub Actions app, so a check of the same name from any other
app doesn't count. A new job that should gate `main` is added to this list
(`AGENTS.md`, "Layout"). With a second
maintainer, require one approving review as well. For changes touching authentication, authorization, migrations,
or the ledger, an independent reviewer who did not author the change should be
required. A `CODEOWNERS` file is the mechanism to route those paths to the right
reviewers; it is recommended but not added here because the owning teams are not
identified in this repository.

## What the pipeline does not do

- It does not deploy. There is no deployment target configured.
- It does not publish artifacts or an SBOM. There is no registry to publish to.
- It does not run DAST. There is no running environment to scan.
- It does not enforce a coverage threshold. See `QUALITY_GATES.md` for why.
