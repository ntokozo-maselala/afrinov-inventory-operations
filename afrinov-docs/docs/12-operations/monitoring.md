<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-12-010</b></td>
<td align="center"><b><i>Monitoring</i></b><br><i>Operations</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-12-010 updated=2026-12-22 by="Ntokozo Maselala" body=ac93688abfb3 -->

# Monitoring

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** OPS-01 branch (ADR-088), 2026-12-22

**Health checks** for a monitor to poll: `GET /health` (process alive) and
`GET /health/ready` (database reachable; 503 when not), at the root and
under `/api/v1`. Azure's availability test polls `/health/ready` from
outside (deployment guide, 8.6). The Settings → System page shows API status
from `/api/v1/health`.

**What the API watches itself** (ADR-088), every five minutes, and emails the
Admins about (`alerting.md`): requests, server errors and the 95th percentile
of page reads in the window; stock-floor refusals; backups and restore tests;
the daily stock check. The figures are in memory for the window only: no
metrics are stored or graphed. A dashboard of them over time is not built: one
server and one store don't need it yet.

**The Dashboard** shows Admins the backups, restore tests, stock check and
Admins cards; `ops/evidence.sh` writes a record of the server for OPS-01.

**Smoke test:** `ops/smoke-test.sh` (with `--site`, through nginx), run by
every release and by CI against the built API.

## Evidence
- `afrinov-platform/apps/backend/src/modules/health/health.routes.ts`
- `afrinov-platform/apps/backend/src/modules/alerts/request-stats.ts`
- `afrinov-platform/apps/backend/ops/smoke-test.sh`, `ops/evidence.sh`
