<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-12-010</b></td>
<td align="center"><b><i>Monitoring</i></b><br><i>Operations</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-12-010 updated=2026-12-22 by="Ntokozo Maselala" body=0e2a5e5c4e0b -->

# Monitoring

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** `74e1e685` (PR #256) (ADR-088), 2026-12-22 (the health checks: 4e6d76f, 2026-10-09)

**Health checks** for a monitor to poll: `GET /health` (process alive) and
`GET /health/ready` (database reachable; 503 when not), at the root and
under `/api/v1`. Azure's availability test polls `/api/v1/health/ready`
through nginx from outside (the screens answer any other address with 200) (deployment guide, 8.6). The Settings → System page shows API status
from `/api/v1/health`.

**What the API watches itself** (ADR-088), every five minutes, and emails the
Admins about (`alerting.md`): requests, server errors and the 95th percentile
of page reads in the window; stock-floor refusals; backups and restore tests;
the daily stock check. The figures are in memory for the window only: no
metrics are stored or graphed. A dashboard of them over time is not built: one
server and one store don't need it yet.

**The Dashboard** shows Admins a warning card when backups, a restore test or
the stock check need attention, or fewer than two Admins are left; `ops/evidence.sh` writes a record of the server for OPS-01.

**Smoke test:** `ops/smoke-test.sh`, run by every release and by CI against
the API itself; `--site` checks the site through nginx too, as
`ops/evidence.sh` and the go-live checklist do.

## Evidence
- `afrinov-platform/apps/backend/src/modules/health/health.routes.ts`
- `afrinov-platform/apps/backend/src/modules/alerts/request-stats.ts`
- `afrinov-platform/apps/backend/ops/smoke-test.sh`, `ops/evidence.sh`
