<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-001</b></td>
<td align="center"><b><i>Architecture Overview</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-001 updated=2026-12-22 by="Ntokozo Maselala" body=9c980a88d15a -->

# Architecture Overview

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; module list against 6bcf296, 2026-12-02; `alerts` against `74e1e685` (PR #256), 2026-12-22; project-control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Style
**Modular monolith.** One deployable backend (a Fastify 5 API in
`afrinov-platform/apps/backend`) and one React single-page frontend
(`afrinov-platform/apps/frontend`), in one npm-workspaces repository. The
backend is organised into modules under `src/modules/` that broadly follow
the bounded contexts in `03-domain/bounded-contexts.md`: `identity`,
`inventory`, `procurement`, `sales`, `operations` (projects, their
schedules, and recipients), `quality` (ADR-049), `project-control`
(budgets, crews' time, overtime and the figures, ADR-060; job cards,
ADR-073) and `reporting`, plus
`settings`, `audit`, `backups`, `alerts` (ADR-088), `data-exceptions` (Data to check, ADR-048),
`health` and `migration` (the workbook import). This is the right choice at Afrinov's scale (per
ADR-001): it avoids the operational overhead of microservices.

The module boundaries are a folder convention only. Nothing in the build or
lint configuration enforces them, and several modules import each other or
read each other's tables (see `module-architecture.md`, and TD-004 in
`13-project-management/technical-debt.md`).

## Layers within each module
```
HTTP layer       *.routes.ts    — Zod request validation, permission check, calls a service
        |
Service layer    *.service.ts   — business rules and the database transaction (Prisma $transaction)
        |
Prisma Client    shared/db.ts   — one PrismaClient for the whole process, PostgreSQL 16
```
There is no separate domain layer and no repository layer: services
contain the business rules and call the Prisma client directly. A few route
files also query Prisma directly (`audit.routes.ts`, `health.routes.ts`).

## Cross-cutting
Shared code lives in `src/shared/` and is used by every module:
configuration and its validation (`config.ts`), the Prisma client
(`db.ts`), the error model (`errors.ts`), role permissions
(`permissions.ts`) and the per-request permission check
(`authorization.ts`), an in-process domain-event dispatcher (`events.ts`),
decimal helpers, and the inventory balance and stock-status helpers
(`shared/inventory/`). Authentication is a Fastify decorator
(`app.authenticate`) registered in `server.ts`; each route opts in with a
`preHandler`. Audit entries are written by each service, not by shared
middleware — see `10-security/audit-and-accountability.md`.

## Why not microservices (yet)
No team-scaling or independent-deployment pressure exists today; splitting
now would add distributed-systems complexity (network calls, eventual
consistency, service discovery) to solve a problem Afrinov doesn't have.
*Unverified:* whether a future split (e.g. Reporting as its own service) is
possible without redesign — today the reporting module reads inventory and
material tables directly, so it would need read interfaces first.

## Evidence
- `afrinov-platform/package.json:6-9` — npm workspaces `apps/*`
- `afrinov-platform/apps/backend/src/server.ts:45-281` — Fastify bootstrap and route registration under `/api/v1`
- `afrinov-platform/apps/backend/src/modules/` — module folders
- `afrinov-platform/apps/backend/src/shared/db.ts:9-13` — single PrismaClient
- `afrinov-platform/apps/backend/src/modules/audit/audit.routes.ts:31` — route querying Prisma directly
- `afrinov-platform/apps/backend/.eslintrc.cjs` — no import-boundary rules
