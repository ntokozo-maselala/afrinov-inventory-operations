<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-014</b></td>
<td align="center"><b><i>OPS-01: from no production evidence to a host-only checklist</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-014 updated=2026-12-22 by="Ntokozo Maselala" body=4c80d47279dc -->

# OPS-01: from no production evidence to a host-only checklist

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Written against:** `main` at dcbb112e, 22 Dec 2026

OPS-01 is the one finding that still blocks a release (`docs/engineering/RISK_REGISTER.md`).
It asks for evidence from a production host: the platform installed, a restore proved,
recovery objectives agreed, alerting proved, a release procedure and its rollback tested.
There is no production server yet, so OPS-01 can't be closed from this repository. This
plan does every part that can be built and proved here, on an isolated rehearsal stack,
and leaves a short scripted checklist for the day the server exists.

## 1. What OPS-01 asks for, and who can give it

| # | Criterion (audit, `REMEDIATION_PLAN.md`) | Today | After this plan | Closed by |
|---|---|---|---|---|
| C1 | Recovery objectives agreed | Proposed only (`disaster-recovery.md`) | Decided: RPO 24 hours, RTO one working day (ADR-088) | Owner, 22 Dec 2026 |
| C2 | Alerting for availability, error rate and latency, with delivery proved | Nothing sends an alert | Alerts sent by the API by email; an Azure availability test from outside; a test message on demand | This plan, then delivery proved on the host |
| C3 | A repeatable release procedure, smoke-tested | Commands copied by hand from `deployment.md` | `ops/deploy.sh` with checks before and after, and `ops/smoke-test.sh` | This plan |
| C4 | Rollback or forward recovery, tested | Written down, not rehearsed end to end | Rehearsed on an isolated stack: a release, a lost database, a restore, the figures compared | This plan |
| C5 | A migration rehearsal on production-shaped data | Done on the local rehearsal of 2 December (87 migrations then) | Done again on the OPS-01 rehearsal (109 migrations, and a release adding one) | This plan |
| C6 | A restore from a retained backup, signed off | In CI and on copies | Same, plus the rehearsal of C4; on the host it is one command | Owner and operator, on the host |
| C7 | The platform installed on its production host | Not possible: no server | `deployment.md` Parts 1–10, with `ops/evidence.sh` to write the record | Owner and operator, on the host |

C6 and C7 stay open after this plan. They need a server.

## 2. Decisions (owner, 22 December 2026)

| Question | Decision | Why |
|---|---|---|
| Where do alerts go? | Email through Afrinov's Microsoft 365, to both Admins | The business already uses it. Sent through Microsoft Graph by an app registration that may send as one mailbox only: Microsoft turns basic sign-in for SMTP off by default at the end of December 2026, so a password-based sender would stop working within days |
| What watches the server from outside? | An Azure availability test of `/api/v1/health/ready` through nginx, emailing the same people | A watchdog on the server can't report the server itself going down. Same Azure account as the backups |
| Recovery objectives | RPO 24 hours, RTO one working day | What the nightly backup gives. A day's entries lost to a server loss are entered again from the paper slips |
| Is there a server? | Not yet | Everything is proved on a rehearsal stack here first |

## 3. The steps

One branch, `ops/ops-01-go-live`, one commit per step, one pull request. Each step leaves
the system working.

| Step | Change | Proved by |
|---|---|---|
| 1 | This plan, and ADR-088 with the decisions above | Review |
| 2 | **Alerts.** The API checks every five minutes: database unreachable, server errors, slow pages against the QA-08 read target, the stock floor refusing a movement, backups failed, late or not off site, a restore test failed or overdue, the daily stock check finding drift, failing or late. It emails when a condition opens, reminds every 24 hours while it stays open, and says when it clears. Sent through Microsoft Graph; without its settings the alert is logged only (development, tests, CI). `npm run alerts -- --test` sends a test message | Unit tests of every rule and of the open, remind and clear cycle; an integration test against a real database |
| 3 | **Release scripts.** `ops/smoke-test.sh` checks a running stack. `ops/deploy.sh` installs a tagged version: refuses an unclean checkout, runs the below-zero check, takes a backup, installs, waits for readiness, smoke-tests, builds the screens, and on failure stops with the exact way back. `ops/rollback.sh` and `ops/restore.sh` put a backup in place, keeping the database they replace. `ops/evidence.sh` writes a record of the host with no secret in it | ShellCheck in CI; the smoke test run against CI's own API |
| 4 | **Outside watch.** Written as portal steps in the deployment guide (8.6), not a script: Azure's test locations and flags couldn't be checked here, and a script that fails on go-live day is worse than clear steps | Can't be run here (no Azure account) |
| 5 | **Rehearsal.** On an isolated stack: install a version, release the current one over it with `deploy.sh`, back up, delete the database volume, restore in earnest, compare the figures, smoke-test, and watch an alert open and clear | `docs/engineering/VERIFICATION_EVIDENCE.md`, a new section |
| 6 | **Documents.** `deployment.md` (alerts in Part 8, releases through `deploy.sh` in Part 11), `alerting.md`, `monitoring.md`, `disaster-recovery.md`, `environments.md`; OPS-01 in the risk register and the readiness papers narrowed to C6 and C7; requirements for alerts and releases in the catalogue | `docs-ci.yml` |

## 4. Not in this plan

- Metrics dashboards (Grafana and the like). One server and one store: the alerts and the
  Dashboard cards are enough for now, and nothing here rules them out later.
- A deployment pipeline from GitHub to the server. It would need the server open to GitHub
  and a deploy key held by GitHub. `deploy.sh`, run on the server by its Admin, gives the
  same checks without that. Revisit with a second server or a second maintainer.
- A standby database or continuous log archiving. They would shorten the RPO below a day,
  which the owner did not ask for.

## 5. What stays for the host (C6, C7)

1. `deployment.md` Parts 1–8, with the alert settings of Part 8.
2. `npm run alerts -- --test` (deployment guide, 8.5): both Admins receive it.
3. The availability test (8.6), then stop the API for ten minutes: both receive Azure's alert.
4. The restore test of Part 8.3, signed off by the owner under Settings → Data & backup.
5. `ops/evidence.sh`, its record added to `VERIFICATION_EVIDENCE.md`.
6. Then OPS-01 closes, and the release assessment is run again.

## 6. Where it stands (22 December 2026)

Steps 1 to 6 are done and merged to `main` as PR #256 (`74e1e685`) on
22 December 2026, after two rounds of review and a second rehearsal
(`docs/engineering/VERIFICATION_EVIDENCE.md`, round 2). What remains is
section 5, on the production server. The rehearsal of
step 5 found three things, each fixed and rehearsed again: going back rebuilt
the earlier version from source and needed the network; the server's scripts
had no generated Prisma client (QA-10, in the deployment guide too); a
restore's last line gave advice the scripts had already carried out
(`docs/engineering/VERIFICATION_EVIDENCE.md`, OPS-01 rehearsal). The cost of
the outside watch is about US$13 a month at five minutes from three
locations, more than first said when the owner chose it; every 15 minutes
costs a third of that.
