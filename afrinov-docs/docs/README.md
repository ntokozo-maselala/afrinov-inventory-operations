<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-GEN-002</b></td>
<td align="center"><b><i>Afrinov Inventory &amp; Operations Platform — Documentation</i></b><br><i>Index</i></td>
<td align="center"><sub>Last updated</sub><br><b>06/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-GEN-002 updated=2026-12-06 by="Sbonakaliso Ngcobo" body=0e45cee390ad -->

# Afrinov Inventory & Operations Platform — Documentation

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06

This is the full documentation set for moving Afrinov from a family of
`.xlsm` spreadsheets to a proper multi-user inventory & operations system,
per the direction to treat inventory as one piece of a larger business
system (studying SAP as a reference model) rather than a standalone app.

Repository-wide navigation and audit records start at
[`docs/README.md`](../../docs/README.md). This page remains the detailed index
for the product, business, domain, and technical reference set below.

**Start here, in order:**

1. `00-governance/documentation-guide.md` — how this tree is organised.
2. `01-product/product-vision.md` and `product-scope.md` — why, and the
   boundary of what's being built.
3. `02-business-analysis/current-state-as-is.md` and `gap-analysis.md` —
   what's actually in the existing spreadsheets, and what's wrong with it.
4. `03-domain/bounded-contexts.md` — the "piece of the puzzle" architecture.
5. `05-sap-study/sap-lessons-for-afrinov.md` and `sap-not-to-copy.md` — what
   was learned from SAP and, just as importantly, what was deliberately
   rejected.
6. `00-governance/decision-log.md` — the key architecture decisions (ADR-001
   through ADR-060; ADR-009 to ADR-017 were inferred from the code and await
   confirmation) and why they were made. The latest: what the platform keeps
   of the stock workbook and Data to check (ADR-048), Quality Control
   (ADR-049 to ADR-059 and ADR-061 to ADR-072) and Project Control (ADR-060).
7. `00-governance/assumptions-register.md` — everything that still needs
   confirmation from the business owner before this goes further.

**Grounding:** every document that references specific data (sheet names,
column names, row counts, example values like `AFRI-1325`, `Hydroscand`,
rack codes like `D-1`) was written by directly inspecting
`07__July_2026_Report.xlsm` — not invented. That workbook is not in the
repository; whether it matches the workbook the import reads is assumption
A-10. Where something is inferred rather than confirmed, it's flagged in
`00-governance/assumptions-register.md`.

**Code:** the last full reconciliation recorded for documents in `06`–`12`
was at commit 4e6d76f on 2026-10-09. Those documents cite their evidence, but
that date is a verification baseline, not confirmation against the current
checkout. Intent documents (`01`, `02`, `05`) carry implementation-status
notes. The main delivery plan remains in `workbook-replacement-roadmap.md` at
the repository root; specialist implementation roadmaps are in
`13-project-management/roadmaps/`.

**Next action:** review Milestone 0 (`01-product/product-roadmap.md`) with
the business owner — see `14-validation/stakeholder-review.md` for what
that review should cover. *Unverified:* whether that review has happened;
implementation has continued (Phases 0–3 and 5 of the root roadmap, then job
tracking, Sales RFQs, Quality Control and Project Control).

## Folder index
| Folder | Contents |
|---|---|
| `00-governance` | Documentation guide, decision log, assumptions, glossary, change log |
| `01-product` | Vision, charter, scope, principles, stakeholders, personas, journeys, capability map, roadmap |
| `02-business-analysis` | Business context, process model, AS-IS/TO-BE, rules, requirements, traceability, gap analysis |
| `03-domain` | Domain overview, bounded contexts, domain model, entity catalog, aggregates, events, state machines, transactions |
| `04-processes` | Procure-to-stock, receiving, issuing, transfer, adjustment, tool loans, supplier mgmt, PO lifecycle, reporting, quality control of a project, project control |
| `05-sap-study` | Study plan, terminology, processes, inventory/procurement/document/org models, lessons, what NOT to copy |
| `06-system-architecture` | System context, architecture overview & principles, module/component/integration/data/security/observability/deployment architecture |
| `07-data` | Database schema, migration strategy (schema migrations and workbook import, incl. reconciliation), audit model |
| `08-api` | Principles, architecture, conventions, resource model, error model, auth, versioning |
| `09-frontend` | Frontend architecture, information architecture, navigation, page inventory, interaction model, design system, accessibility |
| `10-security` | Requirements, threat model, access control, authn/authz model, audit & accountability, secrets, security testing |
| `11-testing` | Strategy, pyramid, unit/integration/API/contract/E2E/acceptance/performance testing, traceability |
| `12-operations` | Environments, deployment, CI/CD, monitoring, logging, alerting, backup/DR, incident management, error handling |
| `13-project-management` | Developer onboarding (run, test, deploy), workflow, branching, coding standards, PR guidelines, DoR/DoD, release process, tech debt, specialist implementation roadmaps (materials sections, procurement, RFQs, stores ordering, project material, project tracking, project control, quality control) |
| `14-validation` | Prototype validation, stakeholder review, UAT plan, acceptance criteria, readiness checklist, production readiness |
