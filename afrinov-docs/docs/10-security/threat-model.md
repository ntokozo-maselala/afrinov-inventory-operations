<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-10-008</b></td>
<td align="center"><b><i>Threat Model</i></b><br><i>Security</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-10-008 updated=2026-12-22 by="Ntokozo Maselala" body=062a5ad8007d -->

# Threat Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; upload and quality read rows against 6bcf296, 2026-12-02; the job cost row against 03de161, 2026-12-03, and its labour rate audit guard against bddf4d8 (PR #235), 2026-12-03; the row on hours in another person's name against 03c6d0a, 2026-12-11; the `view:reports` grant (every role but HR, Supervisor and Client) against PR #259, 2026-12-22

| Threat | Relevant because | Mitigation (intended) | Status in code |
|---|---|---|---|
| Unauthorized stock modification | Direct DB/API tampering with a balance | ADR-002: no direct balance writes; DB grants restrict `inventory_transactions` to INSERT-only | API: no endpoint sets a balance or edits a ledger row. DB grants: **Planned** — no GRANT/REVOKE in migrations (TD-006) |
| Privilege escalation | A Technician performing Approver-only actions | Server-side role checks on every mutating endpoint | Met (`requirePermission` on every mutating route) |
| Account compromise | Shared shop-floor terminals, weak passwords | Password policy, session timeout, audit trail | Partial: minimum password length 8 on user creation; login rate limit; no lockout; idle sign-out enforced by the server, a sign-in ends after 12 hours (ADR-035) |
| Broken access control | Endpoint forgetting an authorization check | Shared middleware applied by default (deny-by-default) | Not as intended: checks are per-route calls; several reads need only authentication (TD-014) |
| Audit log tampering | Someone covering their tracks after a bad edit | Append-only table, no UPDATE/DELETE grant on `audit_log_entries` | No API path edits it; no DB grant restriction (TD-006) |
| Injection (SQL etc.) | Any user-input field | Parameterised queries/ORM throughout | Met: Prisma queries; the few raw queries use tagged templates (parameterised) |
| Sensitive data exposure | Stock value, supplier pricing could be commercially sensitive | Role-gated reporting | Partial: reports need `view:reports`, which every role but HR, Supervisor and Client holds (VIEWER included); material unit costs are readable by any signed-in user via `/materials` |
| Malicious or oversized uploads | Quality takes scans and files (and RFQs take quote PDFs) from signed-in users, and serves them back to others | Type checked from content, size capped, served as a download | Met for Quality: PDF, JPEG or PNG only, recognised from the first bytes rather than the declared type; 10 MB cap enforced before the body is read, and who is sending checked first; stored in the database, never on disk or executed; served with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`. The RFQ quote upload is checked less: only that the file starts with `%PDF-` (`putQuoteFile` in `rfq.service.ts`). Files are not scanned for malware |
| Reading another project's quality file | Quality records can carry client drawings and reports | Per-project read check | Met: `view:quality` or being the project's manager, decided before a file is read |
| A job's cost, rates and margin seen by the wrong people | Budgets, labour rates and margin are commercially sensitive, and a page that hides them still receives them | Cut on the server | Met: `controlViewer` leaves spend, costs and margin out of a project's figures for anyone without `view:project_budget` who isn't the project's manager, and margin out without `view:sales_rfq` too; a day's history shows rates and costs, and the overtime report costs, only with `view:project_budget` (no manager exception); `GET /audit` hides budget entries without `view:project_budget` and labour rate entries from anyone who may not read the rates (ADR-060) |
| Hours booked in another person's name | Hours lead to pay and to a job's cost | Own sign-in only; a second person decides | Met: only its own person, by their linked account, fills in or sends a card; the Workshop Manager or the Director decides, never anyone who filled it in or sent it; hours for pay come from HR's clock times; what is done to a card is in the audit log, and to the working day it posts in `timesheet_events` (ADR-073) |
| Cross-site requests from other origins | Browser-based SPA with bearer token | — | CORS allow-list; credentialed wildcard only with explicit `CORS_ALLOW_ANY=true`, outside production (production refuses to start with it, SEC-04) |

## Evidence
- `afrinov-platform/apps/backend/prisma/migrations/` — no GRANT, REVOKE or TRIGGER
- `afrinov-platform/apps/backend/src/modules/identity/user.routes.ts:7-12` — password minimum 8
- `afrinov-platform/apps/backend/src/server.ts:78-83,114-138`
- `afrinov-platform/apps/backend/src/shared/config.ts:126-141`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-receipt.service.ts:70` — tagged-template raw query
- `afrinov-platform/apps/backend/src/shared/permissions.ts:42-91`
- `afrinov-platform/apps/backend/src/modules/project-control/job-card.service.ts` (`needOwn`, `checkDecider`), `job-card.routes.ts`
- `afrinov-platform/apps/backend/src/modules/quality/quality.routes.ts` — upload scope, size limit, per-project read check, download headers; `quality-record.service.ts` (`sniffType`)
