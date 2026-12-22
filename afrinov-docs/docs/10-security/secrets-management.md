<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-10-005</b></td>
<td align="center"><b><i>Secrets Management</i></b><br><i>Security</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-10-005 updated=2026-12-22 by="Ntokozo Maselala" body=fe23916ed5ed -->

# Secrets Management

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; the backup and alert secrets against `74e1e685` (PR #256), and the build context's exclusion of `secrets/` against PR #257, 2026-12-22

None is committed. The API's secrets are read from environment variables
(`apps/backend/.env` on a server); the backup service's two are files in
`apps/backend/secrets/`, mounted into its container only. In the
repository:

| Secret | Variable | Handling in code |
|---|---|---|
| Database connection string | `DATABASE_URL` | Required at start-up. In `docker-compose.yml` it is assembled from `POSTGRES_USER`, `POSTGRES_PASSWORD` and `POSTGRES_DB`, and `POSTGRES_PASSWORD` must be supplied |
| JWT signing key | `JWT_SECRET` | Required. With `NODE_ENV=production` (the default when unset) the server refuses to start with an empty value or any value from a built-in list of known placeholders, including the ones in the committed example files |
| Alert mail app secret | `ALERT_GRAPH_CLIENT_SECRET` | Optional, with the other four email settings (all or none, checked at start, ADR-088). Used only to ask Microsoft for a token to send mail as one mailbox; never logged. Expires after two years: a new one is made a month before (`deployment.md`, Part 11) |
| Backup key | `secrets/backup_key` (a file, not a variable) | The passphrase every backup is encrypted with (ADR-037); readable by the backup service only (uid 70, mode 400). Both Admins keep it in a password manager and the owner a sealed paper copy: losing every copy loses every backup |
| Off-site store access | `secrets/rclone.conf` | Written by `backup/azure-setup.sh`: a key that can add, read and list backups, not delete them, for a year; renewed with `azure-setup.sh renew` |
| First admin password | `SEED_ADMIN_PASSWORD` | Read by the seed only when it first creates `admin@afrinov.local`; mandatory in production; in development an unset value makes the seed generate a random password it does not print |

`.env` files and `apps/backend/secrets/` are git-ignored (only `.env.example` and `.env.test.example`
are tracked) and excluded from the Docker build context (`.dockerignore`:
`**/.env`, `**/secrets` and backup copies), so no image carries them; before
2026-12-22 `secrets/` was not excluded and would have been copied into the
backend image, though no production server had been set up.
`ops/evidence.sh` reports whether the alert and off-site settings in `.env`
are given, never their values; it doesn't look at the files in `secrets/`. CI generates a
fresh random `JWT_SECRET` and admin password per run and masks them.

*Unverified / Planned:* a secrets manager for production, a rotation
procedure beyond the two that expire on a schedule above (rotate on suspected compromise or when an admin leaves), and
confirmation that secrets are never logged — the start-up log prints
environment, port and URLs but not configuration values.

## Evidence
- `afrinov-platform/apps/backend/src/shared/config.ts:28-77`
- `afrinov-platform/apps/backend/src/db/seed.ts:154-176`
- `afrinov-platform/apps/backend/docker-compose.yml` — `DATABASE_URL`, `JWT_SECRET`, `SEED_ADMIN_PASSWORD`
- `afrinov-platform/.gitignore`, `afrinov-platform/.dockerignore`
- `.github/workflows/backend-ci.yml:90-98`
- `afrinov-platform/apps/backend/src/server.ts:360-406` — start-up log lines
