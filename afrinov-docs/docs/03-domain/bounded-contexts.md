<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-002</b></td>
<td align="center"><b><i>Bounded Contexts</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-002 updated=2026-12-11 by="Ntokozo Maselala" body=993b628a1897 -->

# Bounded Contexts

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; Quality, Sales and job tracking added against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

```
+----------------------------+
| Procurement Context        |   backend module: procurement/
|                            |   (purchase orders and goods receipts are on
| Supplier                   |    unless PROCUREMENT_ENABLED=false)
| PurchaseOrder (+lines)     |
| GoodsReceipt (+lines)      |
+--------------+-------------+
               |
               | goods receipt posting (direct call, same transaction)
               v
+----------------------------+
| Inventory Context          |   backend module: inventory/
|                            |
| Material, Location, Rack   |
| InventoryTransaction       |
| InventoryBalance           |
| Stock count (no own table) |
+--------------+-------------+
               |
               | issue / return carry projectNumber and recipientId
               v
+----------------------------+
| Operations Context         |   backend module: operations/
|                            |
| Project (master record)    |
| ProjectSchedule,           |
| ProjectStep                |   (job tracking, ADR-032)
| Recipient ("Issued To")    |
+--------------+-------------+
               |
               | a plan, its records and data pack belong to one project
               v
+----------------------------+      +----------------------------+
| Quality Context            |      | Sales Context              |
| (module quality/, ADR-049) |      | (module sales/)            |
| QualityPlan (+steps,       |      | SalesRfq (+lines)          |
|  sign-offs)                |      | LabourRate                 |
| QualityRecord (+events,    |      | reads Procurement RFQ      |
|  files)                    |      |  quotes for a project      |
| DataPackIndex, DataPack    |      +-------------+--------------+
+----------------------------+                    |
                                                  | an approved Sales RFQ becomes
                                                  | a project's budget
                                                  v
                                    +----------------------------+
                                    | Project Control Context    |
                                    | (module project-control/,  |
                                    |  ADR-060)                  |
                                    | ProjectBudget (+labour)    |
                                    | Timesheet (+entries,       |
                                    |  events), WorkActivity     |
                                    | JobCard (+lines), ClockTime|
                                    |  ClockingPerson, Absence   |
                                    |  (ADR-073)                 |
                                    | reads steps, crews, orders |
                                    |  and the ledger            |
                                    +----------------------------+

+----------------------------+      +----------------------------+
| Identity & Access Context  |      | Reporting Context          |
| User, Role, Permission     |      | Read-only; reports and     |
| (module identity/)         |      | Excel/PDF exports          |
| AuditLogEntry (module      |      | (module reporting/), and   |
|  audit/, read endpoint)    |      | MonthClose (kept prices)   |
+----------------------------+      +----------------------------+
```

Supporting modules outside these contexts: `settings/` (typed
configuration), `migration/` (one-off workbook import, which writes item
codes, location aliases and data exceptions, ADR-048), `data-exceptions/`
(the Data to check page's API), `backups/` (reads the backup service's
runs), `health/`.

## Integration rules
- *Intended:* contexts communicate through events or public interfaces, not
  by reaching into each other's tables. *As implemented:* they call each
  other's services and read each other's tables directly (see
  `06-system-architecture/module-architecture.md`, TD-004).
- `Project` in the Operations context was planned as a **reference value**
  only. *As implemented:* it is a master record with its own CRUD API and
  page: name, code, status, manager, client, dates, notes, active flag.
  Issues and returns reference it by `projectNumber`, and an issue is
  refused for an unknown or inactive project.
- `Recipient` (ADR-008) belongs to Operations: the people and places stock
  is issued to. Recipients are not users.
- Reporting is a read-only consumer of the other contexts; it owns no write
  operations and no source-of-truth data, except a closed month's kept
  report and unit costs (ADR-041).
- Quality moves no stock. It reads the project and its users' roles, and a
  project's close reads Quality back: a project is completed only with no
  draft plan, no open NCR and every clearance on the plan in force signed
  (ADR-051, ADR-061).
- Sales prices a job from the project's Procurement RFQ quotes and the
  labour rates, and writes nothing in Procurement.
- Project Control moves no stock and writes nothing in Sales, Procurement or
  the ledger. It freezes an approved Sales RFQ as a project's budget (and a
  current budget's quotation can't then be cancelled), records working days
  against Operations' schedule steps, and reads orders and the ledger for
  spend and material quantities. Crews (`project_step_crew`) and the
  at-risk flag live on Operations' steps and schedules; a project is
  completed or cancelled only once every day with time on it is approved
  (ADR-060). A job card takes its work from Operations' steps, and approving it
  posts a working day and moves those steps' progress (ADR-073); the plan's
  links and dates stay in Operations (`schedule-plan.service.ts`).

## Deployment note
These are logical boundaries within a single modular-monolith deployment
(ADR-001), held only by module folders and code review — see
`06-system-architecture/module-architecture.md`.

## Evidence
- `afrinov-platform/apps/backend/src/server.ts:246-278`
- `afrinov-platform/apps/backend/src/modules/operations/project.routes.ts:40-85`, `afrinov-platform/apps/backend/src/modules/operations/project.service.ts:1-20`
- `afrinov-platform/apps/backend/src/modules/operations/recipient.service.ts:1-3`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:72-76,306` — project must exist and be active
- `afrinov-platform/apps/backend/src/modules/reporting/` — no create/update/delete calls, other than month close
- `afrinov-platform/apps/backend/src/modules/quality/`, `afrinov-platform/apps/backend/src/modules/sales/`, `afrinov-platform/apps/backend/src/modules/data-exceptions/`
