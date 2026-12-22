<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-005</b></td>
<td align="center"><b><i>Deployment Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-005 updated=2026-12-22 by="Ntokozo Maselala" body=e9d2cb15405c -->

# Deployment Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** working tree, 2026-10-29; the stack, the target and the deployment method against `74e1e685` (PR #256), 2026-12-22

## What the repository provides
- **Backend container:** `apps/backend/Dockerfile`, a two-stage
  `node:24-alpine` build. It compiles TypeScript, prunes dev dependencies,
  runs as an unprivileged `app` user and exposes port 4000.
- **Compose stack:** `apps/backend/docker-compose.yml` runs three services:
  `db` (`postgres:16-alpine`, named volume `afrinov_pg`, health check),
  `backend` (built from the monorepo root) and `backup` (ADR-037: nightly and
  encrypted, copied off site with rclone once `BACKUP_REMOTE` is set, else
  kept on the server only; it records its runs in `backup_runs`); a
  fourth, `test-db`, starts only with the `test` profile.
  `docker-compose.prod.yml` binds the database and the API to `127.0.0.1`
  only; production runs both files (`COMPOSE_FILE` in `.env`). On start the backend container
  runs `npx prisma migrate deploy`, then the compiled seed
  (`node dist/db/seed.js`), then `node dist/index.js`. `NODE_ENV` defaults
  to `production` in the container.
- **Frontend:** a static bundle produced by `npm run build` (Vite), served
  by nginx on the same server from `/srv/afrinov/frontend`, with `/api/v1/`
  passed to the API and HTTPS from Certbot (`12-operations/reverse-proxy.md`,
  `deployment.md` Parts 5 and 6). There is no container for it. In
  development the Vite dev server proxies `/api` to `http://localhost:4000`.

No queue or cache layer is used.

## v1 target
**Recommended, not yet made:** one Ubuntu 24.04 virtual machine in Azure
South Africa North (2 vCPU, 4 GB, for example B2s) with a second disk for
backups, running the Compose stack, PostgreSQL in its container (not a
managed database), nginx in front with TLS from Certbot, backups off site in
Azure Blob storage (`deployment.md`, Part 0). No server exists yet (OPS-01).

## Environments
`local` (developer machines, Docker Postgres), the throwaway CI database
and isolated rehearsal stacks are evidenced; `production` is planned, with
its own guide (`deployment.md`); there is no separate `staging`. See
`12-operations/environments.md`.

## Deployment method
**Implemented, rehearsed (ADR-088):** an Admin installs a tag or commit on
`main` on the server with `apps/backend/ops/deploy.sh`: checks, a backup, the
build, then the new version started (the container applies migrations
before the API starts: "migrate, seed (idempotent), start"), a smoke test
and the screens published. `ops/rollback.sh` goes back after a release that
changed the database, from that backup and the kept images; `ops/restore.sh`
puts a backup in place. There is no pipeline from GitHub to the server on
purpose: CI builds and tests but does not deploy (`12-operations/ci-cd.md`,
`13-project-management/release-process.md`). Rehearsed on isolated stacks,
not yet on a production server (OPS-01).

## Evidence
- `afrinov-platform/apps/backend/Dockerfile`
- `afrinov-platform/apps/backend/docker-compose.yml`
- `afrinov-platform/apps/frontend/vite.config.ts:19-24` — dev proxy
- `.github/workflows/backend-ci.yml`, `.github/workflows/frontend-ci.yml` — no deploy jobs
- `afrinov-platform/apps/backend/docker-compose.prod.yml`, `afrinov-platform/apps/backend/backup/`, `afrinov-platform/apps/backend/ops/`
