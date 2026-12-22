<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-13-008</b></td>
<td align="center"><b><i>Release Process</i></b><br><i>Project Management</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-13-008 updated=2026-12-22 by="Ntokozo Maselala" body=5b346cb6eb13 -->

# Release Process

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** `74e1e685` (PR #256) (ADR-088), 2026-12-22 (earlier `71395dc`, 2026-11-27; 4e6d76f, 2026-10-09)

A release is a tag on `main`, installed on the server by `ops/deploy.sh`
(ADR-088). Nothing has been released yet: there is no tag and no production
server (OPS-01). There is no deploy job: the server installs from the
repository, run by its Admin, so GitHub needs no way in to the server. The
server needs outbound HTTPS to GitHub for `git fetch`; the repository is
public, so no credentials. The
[`CHANGELOG.md`](../../../CHANGELOG.md) at the repository root has an
*Unreleased* section.

Go-live itself is planned in `workbook-replacement-roadmap.md` (repository
root, "Cutover and go-live").

## A release, step by step

1. A commit on `main` with every CI workflow green.
2. `docs/engineering/PRODUCTION_READINESS_ASSESSMENT.md` current for that commit,
   and nothing it lists as blocking left open.
3. The *Unreleased* entries in `CHANGELOG.md` moved under the version and date.
4. An annotated tag on that commit (`git tag -a vX.Y.Z`, pushed), so the
   server installs a name rather than a hash.
5. A version that changes inventory transaction or balance logic is tried on
   the rehearsal stack first (`deployment.md`, Part 9), and installed outside
   working hours: the shop floor depends on the system.
6. On the server, `ops/deploy.sh vX.Y.Z` (`deployment.md`, Part 11): it
   checks, takes a backup, lists the database changes, installs, smoke-tests
   and keeps the version it replaced. Then a sign-in, Stock and Movements.
7. If it goes wrong: `ops/deploy.sh <the version before>` when the release
   changed no database, else `ops/rollback.sh`, which restores the backup of
   step 6 and starts the version before from its kept images.

## Evidence
- `.github/workflows/` — CI only; `backend-ci.yml` runs ShellCheck over `ops/` and the release smoke test
- `afrinov-platform/apps/backend/ops/` — `deploy.sh`, `rollback.sh`, `restore.sh`, `smoke-test.sh`, `evidence.sh`
- `git tag` — no tags at 4e6d76f; none at `71395dc` (2026-11-27)
- `afrinov-docs/docs/12-operations/deployment.md` — install, upgrade and recovery steps
