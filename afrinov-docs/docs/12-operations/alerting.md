<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-12-001</b></td>
<td align="center"><b><i>Alerting</i></b><br><i>Operations</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-12-001 updated=2026-12-22 by="Ntokozo Maselala" body=461a925617a0 -->

# Alerting

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** `74e1e685` (PR #256) (ADR-088), 2026-12-22 (the business alerts: 4e6d76f, 2026-10-09)

**Operational alerts** go to the two Admins by email (ADR-088). Two sources,
so that one failing doesn't silence both:

- **The API's own checks**, every five minutes (`modules/alerts`): the
  database unreachable; five or more server errors in five minutes; page reads
  slower than the QA-08 target (95 in 100 within 500 ms, judged from 50 reads
  up); the stock floor refusing a movement (a defect, ADR-047); the last
  backup failed, late, missing or not copied off site; the restore test failed
  or due (ADR-037); the daily stock check finding drift, failing or late. An
  alert is sent when the condition opens, again every 24 hours while it stays
  open, and once when it clears; a send that fails is tried at the next check.
  Mail goes through Microsoft Graph as one shared mailbox (deployment guide,
  8.5). Without the `ALERT_*` settings an alert is written to the log only
  (event `alert-logged`); some but not all of them stops the API at start.
  Every change is also logged (`alert`, `alert-sent`, `alert-not-sent`).
- **Azure's availability test** of `/api/v1/health/ready` through nginx, from outside, every five
  minutes from three locations (deployment guide, 8.6): the server or the API
  down, which the API can't report itself.

`npm run alerts -- --test` sends a test message: it shows Microsoft Graph took
it, and each Admin confirms it arrived. `npm run alerts -- --check` says
what the database, backups, restore tests and stock check would open now,
without sending; server errors, slow pages and stock-floor refusals are
counted inside the running API only.

Rehearsed 2026-12-22 on an isolated stack: the database stopped, the alert
opened 43 seconds later, and cleared at the next check after it came back
(`docs/engineering/VERIFICATION_EVIDENCE.md`), in log mode. The rehearsal
sent no email: delivery through Microsoft Graph, and the Azure test, are
still to be shown on the production server (OPS-01).

**Business alerts** (material below Required Stock) surface inside the
product to the Store Controller/Procurement role: the Stock status page, the
dashboard's Urgent/Warning tiles and the re-order list download, controlled by
`inventory.enableStockAlerts`. Nothing emails them (ADR-035). The two
audiences don't share a channel.

## Evidence
- `afrinov-platform/apps/backend/src/modules/alerts/` — the rules, the state, the mailer and the job
- `afrinov-platform/apps/backend/scripts/alerts.ts` — `--test` and `--check`
- `afrinov-platform/apps/backend/integration/alerts.real-http.test.ts`
- `afrinov-platform/apps/frontend/src/pages/Dashboard.tsx` — the business alerts' tiles
