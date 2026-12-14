<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-008</b></td>
<td align="center"><b><i>Task Context</i></b><br><i>General</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-008 updated=2026-12-14 by="Ntokozo Maselala" body=92929b6448f4 -->

# Task Context

Orientation for anyone, human or AI assistant, starting work in this
repository.

Rewritten 2026-10-08, at the end of Phase 0; brought up to date on
2026-11-27 (TD-021), and on 2026-12-02 for the workbook memory, Data to check
and Quality Control. Where this file and the code disagree, trust the code
and update this file.

## What this is

A platform to replace Afrinov's stock workbook
(`AFRI-03A-08-IAM-02 - Stock Inventory1.xlsm`), which tracks consumables,
tooling/PPE/electrical, fasteners and project material through IN/OUT logs.
The workbook itself is git-ignored and never committed.

`workbook-replacement-roadmap.md` holds the plan. Every checklist item of
Phases 0 to 3 (controls, daily store workflows, data migration, reporting)
and Phase 5 (tools) is ticked there; the roadmap's opening gap table, which
marks receiving, Issued To and the import "Missing", describes the start, not
now. Phase 4 (pilot and go-live: production environment, accounts,
training, parallel run, cutover) is open. What stands between the code and a
production release is in
`docs/engineering/PRODUCTION_READINESS_ASSESSMENT.md`.

Beyond the workbook, the platform also holds job tracking (each project's
schedules of steps, ADR-032), Sales RFQs that price a job for a client, and
Quality Control: each project's Quality Control Plan, its records and the data
pack the client receives (ADR-049 to ADR-059,
`afrinov-docs/docs/04-processes/quality-control.md`). Quality is built and
waits for its pilot. Project Control measures each job against what it was
sold for: its budget from the quotation the client ordered, crews, working
days recorded by a timekeeper and approved by the Workshop Manager, overtime,
and hours and spend against the budget (ADR-060,
`afrinov-docs/docs/04-processes/project-control.md`). It is built; it is not
payroll. Job cards (ADR-073, the same process document) are built too: from
the day set in `projects.jobCardsFrom` (blank is off), each active worker
and contractor with a trade, unless marked away, gets a card from the plan every
working morning and sends their own timesheet beside it, which replaces the timekeeper recording days.

## Repository layout

| Path | What it is |
| --- | --- |
| `afrinov-platform/` | npm workspaces monorepo; install dependencies and run scripts here |
| `afrinov-platform/apps/backend/` | REST API: Fastify 5, Prisma 7, PostgreSQL 16, Zod 4, Vitest 5 |
| `afrinov-platform/apps/frontend/` | React 19 + Vite 8 + Tailwind 4 SPA, Vitest and Playwright |
| `afrinov-docs/docs/` | Product, domain, processes, architecture, API, security, testing and operations references |
| `.github/workflows/` | CI: `backend-ci.yml`, `frontend-ci.yml`, `security-ci.yml`, `codeql.yml`, `docs-ci.yml` |
| `docs/engineering/` | How the repository is verified and released: gates, security controls, risks, readiness |
| `workbook-replacement-roadmap.md` | The plan, phase by phase, with what is done |
| `afrinov-docs/docs/00-governance/decision-log.md` | Architecture decisions, ADR-001 onwards (the root `decision-log.md` points there) |
| `gap-analysis.md`, `sap-lessons-for-afrinov.md` | Early analysis of the workbook and of SAP (pointers to `afrinov-docs/docs/`) |
| `docs/archive/` | Earlier audits and reports, kept for history; several are out of date |

## Running it locally

Follow `afrinov-platform/apps/backend/README.md` ("Running it locally"): it
covers Docker Postgres, `.env`, migrations and seeding the admin account.
Then, from `afrinov-platform/`, in two terminals:

```sh
npm run dev:backend    # API on http://localhost:4000 (docs at /api/docs)
npm run dev:frontend   # app on http://localhost:5173
```

`npm run dev:frontend-only`, run in `apps/frontend/`, starts the frontend on
mock data with no backend.

Use Node 24: CI, the backend Docker image and the test tools all run on it.

## Checking a change

From `afrinov-platform/`: `npm run lint`, `npm run typecheck`, `npm test` and
`npm run build` cover both apps. The backend integration tests
(`npm run test:integration` in `apps/backend/`) need a real PostgreSQL
database; CI runs them on every backend pull request.

## Key facts

- **Stock is a ledger.** Every change is an inventory transaction and balances
  are recalculated from it (ADR-002). Posted transactions are never edited;
  mistakes are corrected with a reversal that points at the original
  (ADR-005, `POST /inventory-transactions/:id/reversal`).
- **Stock can never go below zero.** This is a fixed rule, not a setting.
- **Recipients ("Issued To")** are the people and places stock is issued to:
  workers, machines, client sites and contractors (ADR-008). They are not
  users; manage them on the Recipients page.
- **Accounts are created by an administrator.** There is no self-registration
  (ADR-006).
- **Roles:** `ADMIN`, `STORE_CONTROLLER`, `PROCUREMENT`, `APPROVER` (view only),
  `TECHNICIAN`, `VIEWER`, `SALES` (sales RFQs), `QUALITY_ENGINEER` (each
  project's quality file, ADR-049), `TIMEKEEPER` (records working days
  until job cards start, ADR-060), `HR` (loads clock times, ADR-073), `SUPERVISOR` (sees everyone's job cards,
  timesheets and who is busy, changes nothing, ADR-074), `CLIENT`
  (a client's person, ADR-061), and those who sign orders:
  `PROCUREMENT_MANAGER`, `DIRECTOR`, `CEO`, `WORKSHOP_MANAGER` (ADR-030); the
  Workshop Manager, with the Director standing in, also approves project
  issues (ADR-043), quality plans (ADR-055) and working days (ADR-060).
  Server permissions are in
  `apps/backend/src/shared/permissions.ts`. In the UI, `useHasRole()` lets
  ADMIN pass any check.
- **Purchase orders** go DRAFT → PENDING_APPROVAL → APPROVED →
  PARTIALLY_RECEIVED → RECEIVED → CLOSED, or CANCELLED (ADR-007). Procurement
  is on by default; `PROCUREMENT_ENABLED=false` (backend) and
  `VITE_PROCUREMENT_ENABLED=false` (frontend) switch it off (ADR-019).
- **Stores and Projects are kept apart** (ADR-020, ADR-021). An order with a
  project is Procurement's: raised on New purchase order, seen with
  `view:purchase_order`, signed by role and value (ADR-030); its delivery is received by
  the store into stock held for its project (ADR-027), through a receiving
  view with no prices. An order without a project is a
  Stores order: raised, seen and received into stock by the store controller
  with `order:stores_stock`, in Store → Order stock, and signed there by the
  Procurement Manager or Workshop Manager (ADR-030). Each side's orders are not found to the other. The
  server enforces it (`kindsSeen`, `requireForOrder` in
  `procurement.routes.ts`); the screens follow `lib/orderKind.ts`.
- **Stock carries its project** (ADR-027). Each movement says whose stock it
  is (`held_for_project`, null for Stores stock), and balances are per item,
  location and project. A project's own stock is issued only to that project;
  Stores measures (status, re-order, alerts) count Stores stock only. Leftovers
  from before keep their project on the item. See
  `afrinov-docs/docs/13-project-management/roadmaps/project-material-through-the-store-roadmap.md`.
- **Requests for quotation** go DRAFT → SENT → AWARDED, or CANCELLED from
  DRAFT or SENT (`rfq.service.ts`). Quotes are recorded while SENT; the
  award raises a draft purchase order in the same transaction. They are for
  one project and its material only, use the purchase order permissions and
  sit behind the same procurement switch.
- **The workbook import keeps what it learns** (ADR-048): item codes
  (`material_codes`), place spellings (`location_aliases`), packs on items
  (a 5 l tin kept in l), and every default it applied as a data exception,
  worked through on **Data to check** by the store controller.
- **Quality Control** (`modules/quality/`) moves no stock. A plan is drafted
  from `qcp-template.ts`, approved by the Workshop Manager, printed, signed on
  paper and its scan uploaded; records go through `QualityRecordService`; the
  data pack is generated, never uploaded. Files (PDF, JPEG, PNG up to 10 MB)
  are kept in the database. `AGENTS.md` lists the rules a change must keep.
- **Project Control** (`modules/project-control/`) moves no stock. A budget
  is frozen from an approved Sales RFQ; a working day goes DRAFT → SUBMITTED →
  APPROVED (or RETURNED), decided only by the Workshop Manager or the
  Director and never by whoever recorded, changed or submitted it, nor the
  person whose day it is; overtime is split minute by minute in
  `time-rules.ts` from the `projects.*` settings; every figure is defined
  in `control.service.ts` (the budget's own in `budget.service.ts`), and
  rand is cut on the server (`controlViewer`).
- **Job cards** (`job-card.*.ts` in the same module, ADR-073) are issued and
  closed by `tickJobCards`, every five minutes. A card goes OPEN → SUBMITTED →
  APPROVED, or RETURNED, or CLOSED at zero at its cut-off; only its own person
  fills it in and sends it. Approving one posts the working day and moves the
  plan. Hours for pay come from the clock times; lunch and overtime times are
  settings, and an approved day keeps the ones it was approved with.
- **Settings** come from `SETTING_CATALOG` in `settings.service.ts`. A key is
  added only with the code that reads it; one nothing reads is retired with a
  migration that deletes its row (ADR-035).
- **Production builds** of the frontend fail if `VITE_FRONTEND_ONLY` or
  `VITE_DEMO_AUTH_ENABLED` is true.
- **Tests:** unit tests mock the database with in-memory fakes; integration
  tests in `apps/backend/integration/` use a real database.

## Known follow-ups

The four follow-ups listed here before (the balance foreign keys, Node 20,
the GitHub Actions versions, `npm audit` findings) are all resolved
(TD-005, TD-018; `npm audit` reports none). What is open now is kept in the
registers, not here:

- `afrinov-docs/docs/13-project-management/technical-debt.md` (TD-) and
  `docs/engineering/RISK_REGISTER.md` (SEC-, OPS-, GATE-, …) — the current
  list, the release gate among them.
- `docs/audits/current-defects-report.md` — a dated extract of those
  registers; each entry that names code was checked against it at the report's
  baseline (entries waiting on a decision or a deployment can't be). Edition 4
  is at `a69749d`, after the readiness review and its follow-ups (PRs #220 to
  #222).
- `docs/engineering/PRODUCTION_READINESS_ASSESSMENT.md` — the latest
  readiness verdict and what it waits on.

Fix an `npm audit` finding with a scoped override or an in-range bump, never
`npm audit fix --force`, which upgrades across major versions.
