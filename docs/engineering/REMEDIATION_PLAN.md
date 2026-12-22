<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-ENG-013</b></td>
<td align="center"><b><i>Remediation plan</i></b><br><i>Engineering Assurance</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-ENG-013 updated=2026-12-22 by="Ntokozo Maselala" body=7b931e844362 -->

# Remediation plan

**Status:** DRAFT · **Owner:** Product/Engineering · **Baseline:** `71395dc`, 2026-11-27

What the production readiness review of 2026-11-27 found, what was changed on the
branch `chore/production-readiness-review`, and what is left, in order. The evidence
for each finding is in
[`production-readiness-audit.md`](../audits/system/production-readiness-audit.md);
command output is in [`VERIFICATION_EVIDENCE.md`](VERIFICATION_EVIDENCE.md).

Priorities: **P0** critical (security, data or operational threat now), **P1** high
(a serious readiness gap), **P2** medium, **P3** low, **P4** informational. Register
IDs (TD-, SEC-, GATE-, SUPPLY-) are where each finding is tracked from now on; the
PRR- IDs are this review's.

## Change register

| ID | Finding | Priority | Change | Files affected | Tests | Status |
|---|---|---|---|---|---|---|
| PRR-01 | `main` unprotected | P1 | Branch protection enabled at the owner's request: pull request, six always-run checks, up to date, admins included, no force push or deletion | Repository setting; `CI_CD_ARCHITECTURE.md` | Read back with `gh api …/branches/main/protection` | **Fixed & verified** 2026-11-27: eleven required checks, Backend and Frontend CI included after PR #221 (GATE-02) |
| PRR-02 | Eleven routes answer 500 to an unknown enum filter | P2 | `enumFilter` checks the value before Prisma; 400 VALIDATION_ERROR | `src/shared/query-filters.ts` (new); `modules/inventory/inventory.service.ts`, `material.service.ts`, `material.routes.ts`; `modules/reporting/reporting.service.ts`, `consumption.service.ts` | `query-filters.test.ts` (new, 9); `integration/query-filters.real-http.test.ts` (new, 23; 11 fail on the old code); probe 88 → 0 5xx | **Fixed & verified** (TD-029) |
| PRR-03 | Four High-rated CodeQL alerts | P2 | `cleanWebsite` trims by walking in from each end; one `mdCell` escapes `\` before `\|` | `modules/procurement/supplier-fields.ts`; `modules/migration/markdown.ts` (new), `workbook-report.ts`, `vendor-list.ts`, `reconciliation.ts` | `supplier-fields.test.ts` (new, 5: the old output for 4,096 mixes, a linear-time check); `markdown.test.ts` (new, 7) | **Fixed & verified**: CodeQL marked alerts 1, 2, 3 and 5 fixed on `main`, 2026-11-27 (SEC-08) |
| PRR-04 | Base Compose file published the database and API on every interface | P2 | Both bound to `127.0.0.1` | `apps/backend/docker-compose.yml`; `deployment.md`, `apps/backend/README.md` (one sentence each) | `docker compose config` for the file alone, with the overlay, and with the test profile | **Fixed & verified** (SEC-03, part) |
| PRR-05 | `Number(q['limit'])` on `/reports/movement-history` | P4 | None | — | Probe: no 5xx | Deferred: change with the next edit to the route |
| PRR-06 | Fixtures used categories the schema lacks | P3 | The category-filter test uses a real category and checks the refusal | `modules/reporting/reporting.service.test.ts` | That file 35 / 35 | **Partly fixed**: the other fixture values remain |
| PRR-07 | TD-020, TD-021, TD-023 needed no decision | P3 | Schema comments corrected; `task_context.md` brought up to date; `GET /audit` tested | `prisma/schema.prisma` (comments only); `task_context.md`; `modules/audit/audit.routes.test.ts` (new, 12) | Drift check empty; `audit.routes.test.ts` 12 / 12 | **Fixed & verified** |
| PRR-08 | ESLint 9 out of support | P4 | None | — | — | Accepted — blocked upstream (SUPPLY-02) |
| PRR-09 | `GET /` shows environment and version without sign-in | P4 | None | — | — | Informational |
| RE-01 | `pg` 9 would drop the queueing Prisma relies on in transactions | P3 | Held below 9, and a test fails if `pg` 9 is installed | `AGENTS.md` ("Held back"); `apps/backend/src/db/pg-hold.test.ts` (new) | `pg-hold.test.ts` passes on `pg` 8.23.1 and fails with the bound lowered to 8 | **Fixed & verified** 2026-11-30: the hold. Open: the trace check, run at the next Prisma upgrade |
| RE-02 | The browser tests' Vite listened on every interface and passed `/api` to the test backend | P3 | Vite started with `--host 127.0.0.1`; one origin for the browser, CORS and the readiness check | `apps/frontend/e2e/origin.ts` (new), `global-setup.ts`, `login.spec.ts`, `playwright.config.ts` | `e2e/origin.test.ts` (new, 3); a run prints only `Local: http://127.0.0.1:5173/`, 8 / 8 | **Fixed & verified** 2026-11-30 |
| RE-03 | Production builds carried the unused `mockApi` and `mockReceipts` chunks | P4 | Mock modules load only through `loadMockApi` / `loadMockReceipts`, gated on a constant `vite.config.ts` sets true only for a production build, which folds them to a refusal | `apps/frontend/src/api/mockModules.ts` (new), `vite.config.ts`, `src/vite-env.d.ts`, `client.ts`, `receiptImage.ts`, `rfqQuoteFile.ts` | `mockModules.test.ts` (new, 3); `vite build` writes no mock chunk, the demo build still writes both | **Fixed & verified** 2026-11-30 |
| RE-04 | The test-database wrapper triggered DEP0190 on Windows | P4 | One command line through the shell on Windows, no shell elsewhere | `apps/backend/scripts/test-database.ts` | `db:test:migrate` and `db:test:seed` on a new database: exit 0, no DEP0190 | **Fixed & verified** 2026-11-30 |
| RE-05 | No local recipe for the backup drill, secret scan and CodeQL | P4 | "Running the CI checks locally" added; out-of-date counts corrected | `docs/engineering/TESTING_GUIDE.md` | Each recipe is the one used for the readiness evidence report | **Fixed & verified** 2026-11-30 |

Documentation changed with the code: the two registers, this plan, the audit, the
readiness assessment, the evidence and security records, the indexes, `AGENTS.md`,
`CHANGELOG.md` and the release process.

## Traceability

| ID | Finding → evidence | Decision | Implementation | Validation | Documentation |
|---|---|---|---|---|---|
| PRR-02 | Probe: 88 × 500 on 3 parameters of 11 routes; the log shows Prisma's "Invalid value for argument" | Check at each place a string becomes an enum, not at each route: the cast is the defect, and one check there covers every route that reaches it. An empty value stays "no filter", as `pageLimit` does | `enumFilter(raw, Enum, name)` at 6 cast sites and the `/locations` route | Real-HTTP test fails 11 / 23 on the old code, passes 23 / 23; probe rerun 0 × 5xx in 11,343 calls; Postman 1,223 / 1,223 | TD-029; `AGENTS.md` (query parameters) |
| PRR-03 | CodeQL alerts 1, 2, 3, 5; timing 11 → 720 ms as the length doubles three times | Replace the regex rather than suppress the alert; one escaping helper for the three copies | Linear trim; `mdCell` | Same output as the old regex for every 4-part mix of separators and text; 200,000 separators in under 500 ms; tables read back as written | SEC-08 |
| PRR-04 | `netstat`: `0.0.0.0:5432`, `[::]:5432` on a developer machine; `docker-compose.yml:12`, `:78` | Secure by default: the production overlay (`docker-compose.prod.yml`) already used these bindings, read from the file, not seen on a host; nothing reached these ports from the network (CI uses its own services; the API uses the Compose network) | `127.0.0.1:` on both mappings | `docker compose config` shows `127.0.0.1` in all three ways the file is used | SEC-03; `deployment.md`; backend README |
| PRR-07 | Registers TD-020, TD-021, TD-023 | Fix: comment, document and test only, nothing that changes behaviour | As in the change register | Drift empty; new tests pass; every fact in `task_context.md` checked against the code | TD-020, TD-021, TD-023 marked resolved |

## Behaviour that changed

One, intended: a list or report asked for with a `?category=` or `?type=` value its
enum does not have now answers **400 VALIDATION_ERROR**, naming the filter asked for
("category must be one of …", "type must be one of …"), instead of **500
INTERNAL_ERROR**. A Movements report (`?report=`) sets the type itself and still
ignores `?type=`, unknown values included. Every value the enum has, and an empty value, list
exactly as before. The frontend sends only enum values (`Locations.tsx`,
`Consumption.tsx`, `exportReorderList.ts`, `Materials.tsx`), so no screen changes.

The developer stack started from `docker-compose.yml` now answers on this machine
only. Containers already running keep their old ports until they are recreated.

## Outstanding work, in order

### P0

None open. SEC-07 would have been P0 had the committed password still been in
use. On 2026-12-21 no local database accepted it, and the owner confirmed no
other use (below).

### P1 — before a production release

| Item | Why | Done when | Needs |
|---|---|---|---|
| ~~**SEC-07** rotate the bootstrap password from history~~ **Done** 2026-12-21 | It is readable by anyone in the public repository | No local database accepts it; the owner confirmed it was never used elsewhere and the app never installed elsewhere; recorded in `EXCEPTIONS.md` (EX-01) | — |
| **OPS-01** production evidence | No production host, restore or alerting has been shown. *Since 2026-12-22: RPO/RTO agreed, alerting, releases and recovery built and rehearsed (ADR-088)* | `deployment.md` Parts 1–10 done on the real host, 8.5 and 8.6 included; a restore test signed off; `ops/evidence.sh` recorded | Owner and operator; a host |

Done since the review: the branch merged (PR #220), and GATE-02 / PRR-01 closed:
`main` requires eleven checks, Backend and Frontend CI included (PR #221, then the
setting). RE-01 to RE-05, from the
[readiness evidence report](READINESS_EVIDENCE_REPORT.md) of 2026-11-30, are done
(PR #225; the change register above), except RE-01's trace check, which waits
for the next Prisma upgrade.

### P2 — soon after, each a decision first

| Item | Recommendation | Why it needs approval |
|---|---|---|
| SEC-03 rest: the API connects as the database owner | A runtime role without DDL or ownership, migrations as the owner | Changes the deployment and the database's roles |
| TD-006: ledger and audit rows are immutable by convention only | `REVOKE UPDATE, DELETE` from the runtime role once it exists; a trigger as the alternative | A migration and an operational change; follows SEC-03 |
| TD-014: reads need sign-in only; unit costs readable by every role | Decide which roles read costs, then gate those reads | Changes what people see |
| TD-012: the inventory report's currency comes from `REPORT_CURRENCY`, the rest from the setting | Read `general.defaultCurrency` everywhere, retire the variable | Changes a report's output |
| SEC-06: bearer token in `localStorage`; host CSP undefined | Set a strict CSP on the static host first (cheap, no code); review token storage after | Host owner; token storage is an authentication change |
| SEC-05: rate-limit counters per process | Set `TRUST_PROXY` at deployment (`reverse-proxy.md`); a shared store only with more than one process | Deployment setting |

### P3 / P4 — when the area is next touched

- TD-027: one posting function for every stock path (deferred by the owner,
  2026-11-23).
- TD-004 module boundaries, TD-007 unused domain events, TD-011 unused columns and
  enum value, TD-015 role-name checks in the frontend, ARCH-02 idempotency on the
  remaining writes.
- PRR-05 (`pageLimit` on movement history), PRR-06 (the remaining fixture values),
  PRR-08 (ESLint 10 when it can be had), the in-range dependency patches.

## Not attempted

- No change to authentication, authorisation, business rules, API contracts other
  than PRR-02's refusal, or the database schema.
- No dependency was added, removed or upgraded.
- Nothing was deployed, and no production system or data was touched.
- One repository setting was changed, at the owner's request after the review:
  branch protection on `main` (PRR-01, GATE-02; eleven required checks). No other
  setting was changed.
