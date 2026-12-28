<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-008</b></td>
<td align="center"><b><i>Observability Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-008 updated=2026-12-22 by="Ntokozo Maselala" body=e0b5f575ffdf -->

# Observability Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; metrics, alerting and the outside check against `74e1e685` (PR #256) (ADR-088), 2026-12-22

## Logging
**Implemented:** Fastify's built-in pino logger writes one "incoming
request" and one "request completed" line per request (method, URL, status
code, response time) carrying a request id. Business-rule errors
(`ApiError`) are logged at `warn` with their code; unexpected errors at
`error`. Output is JSON, pretty-printed only when `NODE_ENV=development`.
The log level comes from `LOG_LEVEL` (default `info`). Start-up writes an
ordered trace (environment, Node version, database probe result, listening
address).

**Planned:** a structured log entry per domain event (`InventoryIssued`,
`GoodsReceived`, …) with actor, entity id and outcome. Domain events are
dispatched but nothing consumes or logs them (TD-007). Who changed stock
is answerable from the ledger (`inventory_transactions.actor_id`) and, for
some actions, the audit log — not from the logs.

## Metrics
**Implemented, in memory only (ADR-088):** for each five-minute window the
API counts requests, server errors (5xx), the 95th percentile of page reads
(GETs answered with JSON, probes left out; a fair sample of at most 20,000)
and refusals by the stock floor (`modules/alerts/request-stats.ts`). The
alert job takes the window and starts a new one. Nothing is stored or
graphed. **Planned:** stored metrics over time (latency per endpoint,
below-threshold materials, receipts without a purchase order); not needed
for one server and one store yet.

## Health checks
**Implemented:** `GET /health` (process alive) and `GET /health/ready`
(runs `SELECT 1`; 503 when the database is unreachable), served both at the
root and under `/api/v1`.

## Tracing
Not implemented and not required at v1 scale (single deployable).

## Alerting
**Implemented (ADR-088):** every five minutes `modules/alerts` judges the
window and what the database says (unreachable database, server errors,
slow pages against the QA-08 target, stock-floor refusals, backups, restore
tests, the daily stock check) and emails the `ALERT_TO` addresses through
Microsoft Graph when a condition opens, every 24 hours while it stays open,
and when it clears. With none of the five email settings it logs the
alert instead; with some but not all of them the API refuses to start. An Azure
availability test watches `/api/v1/health/ready` through nginx from
outside, for the server or the API being down. Set up on a production server
only (OPS-01); see `12-operations/alerting.md`. Business alerts (items below Required Stock) are shown inside the product
on the Stock status page and dashboard.

## Evidence
- `afrinov-platform/apps/backend/src/server.ts:48-70` — logger configuration and request id
- `afrinov-platform/apps/backend/src/server.ts:180-199` — error logging
- `afrinov-platform/apps/backend/src/server.ts:349-412` — start-up trace
- `afrinov-platform/apps/backend/src/server.ts:211-222`, `afrinov-platform/apps/backend/src/modules/health/health.routes.ts:17-33` — health checks
- `afrinov-platform/apps/backend/src/shared/events.ts:20-38` — dispatcher with no registered handlers
- `afrinov-platform/apps/backend/src/modules/alerts/` — the request window, the rules, the alert state and the mailer (ADR-088)
