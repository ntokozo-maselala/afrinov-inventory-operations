<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-02-010</b></td>
<td align="center"><b><i>TO-BE: Target State</i></b><br><i>Business Analysis</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-02-010 updated=2026-12-11 by="Ntokozo Maselala" body=4234add8ed4e -->

# TO-BE: Target State

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; rows added 2026-12-02 against 6bcf296; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; Project Control row 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Target process (Procure-to-Stock, simplified)
```
Stock running short of Required Stock (Urgent or Warning)
        |
        v
Purchase Order created against a Supplier
        |
        v
Supplier delivers
        |
        v
Goods Receipt posted (matched to PO where one exists)
        |
        v
InventoryTransaction (Receipt) created  --->  InventoryBalance updated
        |
        v
Stock available for Issue / Transfer
        |
        v
Stock Issue to a person, optionally against a Project
        |
        v
InventoryTransaction (Issue) created  --->  InventoryBalance updated
```

## What changes from AS-IS
| AS-IS | TO-BE | Status in platform |
|---|---|---|
| Current Stock is a hand-edited cell | InventoryBalance is derived from summed InventoryTransactions | Implemented |
| Location is free text (6+ spellings of "stores") | Location is a foreign key to a normalised Location master | Implemented |
| Supplier is free text per transaction | Supplier is a foreign key to a Supplier master | Implemented for goods receipts and POs |
| No PO exists; receipt just happens | PO created, tracked, matched at receipt (or receipt recorded as ad hoc with a reason) | PO implemented, on by default (`PROCUREMENT_ENABLED`); ad hoc (counter) receipts require a supplier and delivery/invoice number, not a reason |
| Required Stock is a silent target nobody actively watches | System actively surfaces materials running short of it | Implemented (stock status, re-order list) |
| Five parallel sheet families per category | One Material table with a `category` attribute, one transaction ledger | Implemented |
| Anyone with the file can edit anything | Role-based access: who can issue, receive, adjust, approve POs | Implemented |
| No traceability of who changed a balance and why | Every transaction has an actor, timestamp, and reference | Implemented (reference optional on some types) |
| Tools tracked via a Check In/Out column | Tools have an explicit state machine: `In Store` ↔ `Checked Out (to person)` | Implemented as loans: check-out (`LOAN`) and check-in (`LOAN_RETURN`) movements |
| Paint and flux counted in tins and bags on a counted unit; half a tin can't be recorded | An item kept in l or kg, its pack shown beside it | Implemented (ADR-048) |
| The workbook's Product IDs and place spellings forgotten after each import; assumptions made while loading lived only in a report | Earlier codes and spellings kept; every default the import took listed until a person checks it | Implemented: Data to check (ADR-048) |
| A project's quality file (QCP, NCRs, certificates, reports) kept as files in OneDrive's `05 - Quality`; the data pack assembled by hand | The plan, its records and the data pack in the system; requests for inspection raised and tracked in the system; the plan, concessions, inspection reports and the data pack index signed off on screen (the index on paper too for a client who asks); cylinder tests entered and verified on screen; the COC and a cylinder test's release signed on paper and their scans uploaded; the pack generated and approved when complete | Implemented (ADR-049 to ADR-059 and ADR-061 to ADR-072); pilot not started (`04-processes/quality-control.md`) |
| Job steps and dates tracked in ClickUp and the *03 Projects Tracking Schedule* workbook | Each project's schedules of steps in the platform, with a board of open jobs | Implemented (ADR-032); ClickUp not yet retired |
| Hours on paper timesheets; a job's cost against its quotation not followed while it runs | Each person's working day recorded by the timekeeper and approved by the Workshop Manager (a day the Workshop Manager recorded, changed or submitted by the Director, or another Workshop Manager); hours, overtime and spend against the budget per job, on screen and in a report | Implemented (ADR-060); it is not payroll |
| No daily record of what each person was given to do and did | A job card each morning from the plan; each worker sends their own timesheet, HR loads the clock times, and approved hours move the plan | Implemented (ADR-073); off until a start day is set |

## What stays conceptually the same
Category structure (fasteners, consumables, tooling/PPE, project material,
tools), the rack/location concept, the project-number reference on
transactions, issued-by/issued-to (issued-to is now a recipient that may be
a worker, machine, site or contractor — ADR-008), delivery/invoice number as
a reference field — these are proven concepts from the current system and
carry forward, just formalised.

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma:102-475`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:35-44`
- `afrinov-platform/apps/backend/src/shared/config.ts:84-86`
