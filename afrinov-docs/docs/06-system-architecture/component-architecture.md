<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-003</b></td>
<td align="center"><b><i>Component Architecture (Inventory module example)</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-003 updated=2026-12-14 by="Ntokozo Maselala" body=e4b9b7bde148 -->

# Component Architecture (Inventory module example)

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; file list against 6bcf296, 2026-12-02; project-control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; who is busy, the week ahead and date ranges (ADR-074) against PR #251, 2026-12-14

The inventory module as it exists in
`afrinov-platform/apps/backend/src/modules/inventory/` (tests omitted):

```
inventory/
├── material.routes.ts        # /materials and /locations routes (both live in this file)
├── material.service.ts       # material master create/update/list (units, packs, unit cost), with audit entries
├── material-status.ts, item-status-check.ts   # deactivating an item only when clear (ADR-033)
├── material-section.ts, catalogue.service.ts  # Stores, Tools, Projects; how the catalogue adds up (ADR-031)
├── location.service.ts       # location create/update/status/delete (racks are locations)
├── stock-item.routes.ts      # POST /stock-items (retired, ADR-039)
├── inventory.routes.ts       # ledger reads and stock movements (issue, transfer, adjust,
│                             #   stock count, counter receipt, return, reversal), adjustment and issue requests
├── inventory.service.ts      # issue, return, transfer, adjust, reverse, post goods receipt
├── issue-request.service.ts  # project issues on the Workshop Manager's approval (ADR-043)
├── write-off-approval.service.ts, write-off-requests.ts, write-off-limit.ts  # write-offs over the limit (ADR-028, ADR-044)
├── receipt.routes.ts, receipt-confirmation.service.ts, receipt-check.ts     # slips confirmed by the person collecting (ADR-034)
├── consumable-outcome.service.ts, consumable-outcomes.ts                    # used up or broken (ADR-026)
├── stock-receipt.service.ts  # receiving at the counter without a purchase order
├── stock-count.service.ts    # FULL or SPOT counts of one stock; differences posted as COUNT_VARIANCE adjustments
├── tool.routes.ts, tool-loan.service.ts, tool-loan-terms.ts, tool-loan-dates.ts, tool-repair.service.ts
├── project-leftovers.service.ts  # a closed project's leftovers moved to Stores
├── stock-reconciliation.ts, .job.ts, .routes.ts  # the daily check that balances match the ledger (ADR-047)
├── issued-stock-check.ts, movements-export.ts
└── balances.ts               # recomputeBalancesFor() — used by the seed
```

Shared inventory helpers used by this and other modules live in
`src/shared/inventory/`:

```
shared/inventory/
├── balances.ts       # recomputeBalance(), getCurrentBalance() inside a Prisma transaction
└── stock-status.ts   # URGENT / WARNING / OK / NOT_SET classification and the setting-driven bands
```

Each service method that moves stock runs one Prisma transaction: it
validates the referenced material, location, recipient or project, locks
every balance it touches before reading them (ADR-047), checks the
no-negative-stock rule and whole units (`checkWholeUnits`), inserts
`inventory_transactions` rows, recomputes the affected balance rows, and in
some cases writes an audit entry and dispatches in-process domain events.

Tool check-out and check-in live in the inventory module
(`tool.routes.ts`, `tool-loan.service.ts`; see `04-processes/tool-loans.md`). There are no separate
`application/`, `domain/` or `persistence/` folders: rules live in the
service files.

The `quality/` module follows the same shape: `quality.routes.ts`, one
service per aggregate (`quality-plan.service.ts`, `quality-record.service.ts`,
`data-pack-index.service.ts`, `data-pack.service.ts`), the template
(`qcp-template.ts`), and the PDFs it draws (`qcp-pdf.ts`, `forms-pdf.ts`,
`data-pack-pdf.ts`, with pdfkit, merging filed PDFs and images with
`pdf-lib`; the logo in `afrinov-logo.ts`).

The `project-control/` module (ADR-060) has `project-control.routes.ts`, a
service per aggregate (`budget.service.ts`, `timesheet.service.ts`,
`work-activity.service.ts`), `control.service.ts` (every figure: a
project's hours, spend, margin, material and signals; the overview;
`CapacityService` and `OvertimeService`), and `time-rules.ts` (the
overtime rules read from the `projects.*` settings, splitting each minute in
South African time and pricing it). Crews and the at-risk flag are in
`operations/project-schedule.service.ts`; the report's Excel and PDF are made
in the browser (`lib/projectReportExport.ts`). Job cards (ADR-073) add
`job-card.routes.ts`, `job-card.service.ts` (the cards, clock times and
absences), `job-card.rules.ts` (hours, lunch and the cut-off, with no database),
`job-card.reports.ts` (why a schedule under way is late), `workload.service.ts`
and `workload-scope.ts` (who is busy, and whose rows a person sees),
`plan-ahead.ts` and `plan-ahead.rules.ts` (the work the plan gives, for a
morning's cards and the days to come),
`day-figures.ts` (one small row for each person and day, which
`workload.service.ts` and the next add up), `timesheet-report.ts` (the period's timesheets and hours for pay),
`job-card-pdf.ts` (the printed cards) and `job-card.job.ts` (the five-minute
tick); the plan's links and dates are in `operations/schedule-plan.service.ts`.

## Evidence
- `afrinov-platform/apps/backend/src/modules/inventory/` — file list
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts:27-161` — material and location routes
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:70-170`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:289-364` — issue as an example of the transaction pattern
- `afrinov-platform/apps/backend/src/shared/inventory/balances.ts:6-32`
- `afrinov-platform/apps/backend/src/shared/inventory/stock-status.ts:32-54`
