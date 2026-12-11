<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-005</b></td>
<td align="center"><b><i>Product Scope</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-005 updated=2026-12-11 by="Ntokozo Maselala" body=a3011432b3fb -->

# Product Scope

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; in-scope list against 6bcf296, 2026-12-02 · validate with business owner before architecture sign-off; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## In scope (v1)
- **Material master** — one record per trackable item, with category
  (Fasteners/Slugs/Insulation, Tooling/PPE/Electrical, Project Material,
  Consumables, Tools), unit of measure, required-stock threshold, and for an
  item bought in tins or bags its pack size and name (ADR-048). *Built.*
- **Location master** — normalised racks, storerooms, shop-floor areas,
  containers (replacing free-text location strings).
- **Supplier master** — replacing free-text supplier names on transactions.
- **Inventory transactions** — receipts, issues, transfers, adjustments, as
  an immutable ledger.
- **Inventory balances** — current on-hand quantity per material per
  location, derived from transactions.
- **Purchase orders** — creation and tracking through to goods receipt.
  *Built; on by default, can be switched off (`PROCUREMENT_ENABLED=false`).*
- **Goods receipt** — recording delivery against a PO or ad hoc, updating stock.
- **Stock issue** — recording material/tool leaving stores to a person and,
  where applicable, a project. *Built: to a recipient (worker, machine, site
  or contractor), with returns.*
- **Tool check-out/check-in** — distinct from consumable issue, tracking
  which tool is with which person. *Built (`04-processes/tool-loans.md`).*
- **Project reference** — recording which project (`AFRI-####`) a movement
  relates to, without building full project management. *Built as a project
  master (name, status, manager, client, dates) with CRUD — more than a
  reference, still no budgeting.*
- **Job tracking** — each project's schedules of steps (Kick-off, Engineering,
  Procurement, Manufacturing and so on) with baseline, forecast and actual
  dates, the user assigned, progress, a chart and a board of open jobs,
  replacing ClickUp and the retired *03 Projects Tracking Schedule* workbook.
  *Built (ADR-032, `13-project-management/roadmaps/project-tracking-roadmap.md`,
  phases 0 to 4); moving off ClickUp (phase 5) not started.*
- **Quality control** — each project's Quality Control Plan, the records that
  prove each step (NCRs, concessions, technical queries, Certificates of
  Conformance, documents, Dimensional Inspection Reports) and the data pack
  the client receives, replacing the paper file in OneDrive's `05 - Quality`
  folders. Requests for inspection are raised and tracked in the system, and
  close with their reports; the plan, concessions, inspection reports and the
  data pack index are signed off in the system (the index on paper too for a
  client who asks); hydraulic cylinder tests are entered and verified on
  screen; the COC and a cylinder test's release are signed on paper and their
  scans uploaded. *Built (ADR-049 to ADR-059 and ADR-061 to ADR-072, `04-processes/quality-control.md`);
  the pilot on live projects has not started.*
- **Project Control** — each job measured against what Sales sold it for:
  its budget from the quotation the client ordered, crews and planned hours
  on its steps, working days recorded and approved, overtime by the owner's
  rules, hours and spend against the budget, capacity and the project
  report. *Built (ADR-060, `04-processes/project-control.md`,
  `13-project-management/roadmaps/project-control-roadmap.md`); the ClickUp
  import waits for a token or export.*
- **Job cards** — each worker's work for the day from the plan, with their own
  timesheet beside it; clock times, leave, sickness and absence from HR; hours
  for pay. *Built (ADR-073, `04-processes/project-control.md`); off until the
  start day is set in Settings → Projects.*
- **Sales pricing** — Sales RFQs that price a job for a client from the
  Procurement RFQ quotes and the labour rates, and the quotation PDF. *Built,
  with procurement on.*
- **Workbook import and its checks** — the one-off import of the stock
  workbook, keeping the item codes, place spellings and packs it learns, and
  listing every default it took on **Data to check** until a person confirms
  or fixes it (ADR-048). *Built.*
- **Reporting** — current stock, movement history, low-stock/reorder alerts,
  stock value, category summaries (replacing `*Stock Summary`/`*Stock
  Report` sheets and the Dashboard).
- **User accounts & roles** — replacing "whoever has the file" access.
- **Audit trail** — who changed what, when.

## Out of scope (v1) — explicitly deferred
- **Finance/accounting integration** (GL postings, costing methods beyond
  simple stock value).
- **Payroll / HR** — no pay is worked out and no employee file kept. HR's
  clock times are kept to check the hours a timesheet books and to give the hours
  for pay, and days of leave, sickness and absence so that no card goes to
  someone who is away (ADR-073).
- **CRM / sales order management.** Pricing a job (Sales RFQs) is in scope;
  managing clients, leads and sales orders is not.
- **Client access beyond the plan.** A client account (the Client role,
  ADR-061) signs in only to see the quality plans of the projects an Admin
  gave it and to sign their column C, with each such project's own page (its
  name and client); the client fence refuses it every other route. The plan
  shows the number, kind, status and title of the records on each step, but
  the records themselves, their files, the data pack and anything else stay
  out of scope.
- **Manufacturing execution / production scheduling** — machine loading,
  work orders and shop-floor sequencing. Job tracking (above) records a job's
  steps and dates, and job cards (ADR-073) hand out the day's work from them;
  neither loads machines or sequences the shop floor.
- **Full project management** — milestones and resource levelling (ADR-060;
  step dependencies came in with ADR-073). Project Control (in scope, above) is not payroll:
  labour is priced at the quotation's rates, and it records no supplier
  invoices.
- **Office/fixed-asset register** (`Office Device List`) — different lifecycle
  (insurance, employee assignment, depreciation) from consumable stock;
  candidate for a later Asset Management module, not v1.
- **Scrap sales tracking** (`Scrap Material` sheet) — revenue-side event, not
  inventory; candidate for Finance/Operations integration later.
- **Advanced MRP / demand forecasting** — `Required Stock` is a static
  target level in v1, not a forecast.
- **Multi-site / multi-currency.** *(A single currency is chosen in
  settings, `general.defaultCurrency`; there is no conversion.)*

## Unknown / needs business input
- Whether Tools should have full lifecycle tracking (maintenance, condition,
  calibration) beyond check-out/check-in.
- Whether PPE needs expiry or certification tracking (safety-relevant, not
  currently in the sheet).
- Whether scrap sales should eventually post as inventory write-off + revenue
  event.

## Boundary discipline
Any feature request should be checked against this table before being added
to a sprint. If it doesn't fit "in scope", it goes into `product-roadmap.md`
as a future candidate or is explicitly rejected — it does not get added
silently.

## Evidence
- `afrinov-platform/apps/backend/src/shared/config.ts:84-86`
- `afrinov-platform/apps/backend/src/modules/operations/project.service.ts:1-20`
- `afrinov-platform/apps/backend/src/modules/settings/settings.service.ts:165`
