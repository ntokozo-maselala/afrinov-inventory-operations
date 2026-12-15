<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-03-003</b></td>
<td align="center"><b><i>Business Transaction Catalogue</i></b><br><i>Domain Model</i></td>
<td align="center"><sub>Last updated</sub><br><b>15/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-03-003 updated=2026-12-15 by="Sbonakaliso Ngcobo" body=8b6e3fcdd0fd -->

# Business Transaction Catalogue

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; rows changed or added on 2026-12-02 against 6bcf296; Project Control on 2026-12-03 against 03de161; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09

Each transaction lists the API operation that implements it, or **Planned**
when no code path exists. Purchase-order and goods-receipt operations are
registered unless `PROCUREMENT_ENABLED=false`.

## Procurement
| Transaction | API |
|---|---|
| Create supplier | `POST /suppliers` |
| Update supplier | `PATCH /suppliers/:id` |
| Deactivate supplier (no new orders, and not asked on a new RFQ; orders already placed carry on, and a quote on an RFQ already sent can still be recorded, ADR-038) | `PATCH /suppliers/:id` (`active: false`) |
| Raise, send, record quotes for and award a request for quotation | `POST /rfqs`, `POST /rfqs/:id/send`, `PUT /rfqs/:id/suppliers/:supplierId/quote`, `PUT /rfqs/:id/recommended-quote`, `POST /rfqs/:id/award` |
| Create purchase order | `POST /purchase-orders` |
| Edit purchase order (prices, VAT, details, notes, dates) | `PATCH /purchase-orders/:id` |
| Submit purchase order | `POST /purchase-orders/:id/submit` |
| Approve purchase order (by role and value, ADR-030) | `POST /purchase-orders/:id/approve` |
| Receive everything outstanding | Retired (ADR-039): book the delivery on Receive stock |
| Record and post a goods receipt | `POST /goods-receipts`, `POST /goods-receipts/:id/post` |
| Close purchase order | `POST /purchase-orders/:id/close` |
| Cancel purchase order | `POST /purchase-orders/:id/cancel` |

## Inventory
| Transaction | API |
|---|---|
| Create material | `POST /materials` |
| Create material with opening stock | Retired (ADR-039): add the item, then receive it |
| Update material (name, description, unit, required stock, unit cost with a reason, pack size and label) | `PATCH /materials/:id` |
| Deactivate or reactivate material, with a reason (ADR-033) | `PATCH /materials/:id/status`; `GET /materials/:id/deactivation-check` lists what must be cleared first |
| Create / update location | `POST /locations`, `PATCH /locations/:id` |
| Activate / deactivate location | `PATCH /locations/:id/status` |
| Delete unused location | `DELETE /locations/:id` |
| Merge locations | **Planned** (no endpoint; the import maps spellings instead, and keeps them as location aliases, ADR-048) |
| Create / update / archive rack | A rack is a location of type Rack: the location transactions above |
| Receive stock at the counter (no PO) | `POST /stock-receipts` |
| Issue stock (to a recipient, optional project, several items) | `POST /inventory-issues` |
| Return unused stock from an issue | `POST /inventory-transactions/:id/returns` |
| Take back at the counter: back on the shelf and, for items that track use, used up and broken (no stock moves for those), one booking | `POST /inventory-returns` |
| Mark part of one issue used up or broken (API only) | `POST /inventory-transactions/:id/outcomes` |
| Withdraw a used up or broken mark | `POST /consumable-outcomes/:id/withdrawal` |
| Transfer stock (location to location) | `POST /inventory-transfers` |
| Adjust stock (reason: count variance, damage, loss, scrap, other) | `POST /inventory-adjustments` |
| Count stock at a location | `POST /stock-counts` |
| Reverse a movement | `POST /inventory-transactions/:id/reversal` |
| Check out tool / Check in tool | `POST /tools/check-out`, `POST /tools/check-in` |
| Change a tool loan's due date (later or earlier; listed on Movements) | `POST /tools/loans/:id/due-date` |
| Approve, reject, send back, resubmit or withdraw a write-off over the limit (ADR-028, ADR-044) | `POST /adjustment-requests/:id/approve`, `…/reject`, `…/request-changes`, `…/resubmit` |
| Ask for, approve, reject or cancel a project issue (ADR-043) | `POST /issue-requests`, `POST /issue-requests/:id/approve`, `…/reject`, `…/cancel` |
| Confirm a slip by counter PIN, signature or photo (ADR-034) | `POST /slips/:slipId/confirmation` |
| Mark a tool held for repair repaired, or write it off (ADR-040, ADR-045) | `POST /tools/repairs/:id/repaired`, `POST /tools/repairs/:id/write-off` |
| Move a closed project's leftovers to Stores | `POST /projects/:projectNumber/leftovers/move`, `POST /materials/no-project/leftovers/move` |
| Confirm or mark fixed a default the workbook import took (ADR-048) | `PATCH /data-exceptions/:id` |

## Operations
| Transaction | API |
|---|---|
| Create / update / archive project | `POST /projects`, `PATCH /projects/:projectNumber`, `DELETE /projects/:projectNumber` |
| Create / update (incl. deactivate) recipient | `POST /recipients`, `PATCH /recipients/:id` |
| Set a worker's or contractor's trade (ADR-060) | `PUT /recipients/:id/trade` |
| Set, reset or unlock a recipient's counter PIN (ADR-034) | `PUT /recipients/:id/pin`, `POST /recipients/:id/pin/reset`, `POST /recipients/:id/pin/unlock` |
| Plan, start, update and re-plan a project's schedule of steps (ADR-032) | `POST /projects/:projectNumber/schedules`, `PATCH /project-schedules/:id`, `POST /project-schedules/:id/steps`, `…/replan`, `…/next-month`, `PATCH /project-steps/:id` |

## Sales

| Transaction | API |
|---|---|
| Price a job for a client, submit, approve or send back, cancel | `POST /sales-rfqs`, `PATCH /sales-rfqs/:id`, `POST /sales-rfqs/:id/submit`, `…/approve`, `…/send-back`, `…/cancel` |
| Keep the labour rates | `POST /labour-rates`, `PATCH /labour-rates/:id` |

## Quality

| Transaction | API |
|---|---|
| Draft a Quality Control Plan from the template, edit it, discard a draft | `POST /projects/:projectNumber/quality-plans`, `PATCH /quality-plans/:id`, `DELETE /quality-plans/:id` |
| Approve a plan, or send it back with a note (Workshop Manager, Director) | `POST /quality-plans/:id/approve`, `POST /quality-plans/:id/send-back` |
| Revise an approved plan, with a reason | `POST /quality-plans/:id/revisions` |
| Sign a step's column of the plan in force, or several steps at once (ADR-076), take a clearance back, send a step back to the workshop (ADR-075); print the plan | `POST /quality-plan-steps/:id/sign-offs`, `POST /quality-plans/:id/sign-offs`, `DELETE /quality-plan-steps/:id/sign-offs/:party`, `POST /quality-plan-steps/:id/send-back`, `GET /quality-plans/:id/print` |
| Raise a record (NCR, concession, technical query, COC, document, request for inspection, inspection report, hydraulic cylinder test), edit it, file it under an index item (all but a request for inspection, which isn't in the data pack) | `POST /projects/:projectNumber/quality-records`, `PATCH /quality-records/:id`, `PATCH /quality-records/:id/index-item` |
| Move a record on (correct, close, approve, reject, answer, withdraw; measure, submit, review, approve and send back an inspection report; measure, submit and send back a cylinder test, with retests) | `POST /quality-records/:id/actions` |
| Add or remove a record's file; upload a COC's signed copy or a cylinder test's signed release | `POST /quality-records/:id/files`, `DELETE /quality-files/:id`, `POST /quality-records/:id/signed-copy` |
| Draft, edit, print and revise the data pack index; sign it off in the system (the Quality Engineer alone, ADR-077), or upload a copy signed on paper | `POST /projects/:projectNumber/data-pack-index`, `PATCH /data-pack-indexes/:id`, `GET /data-pack-indexes/:id/print`, `POST /data-pack-indexes/:id/sign-offs`, `POST /data-pack-indexes/:id/signed-copy`, `POST /data-pack-indexes/:id/revisions` |
| Generate a data pack version, approve it | `POST /projects/:projectNumber/data-packs`, `POST /data-packs/:id/approve` |

## Project Control

| Transaction | API |
|---|---|
| Accept an approved Sales RFQ as the project's budget (a revised one supersedes it, with a reason), only while purchasing is on (`PROCUREMENT_ENABLED`), as Sales RFQs are; correct the client's order number | `POST /sales-rfqs/:id/accept-budget`, `PATCH /projects/:projectNumber/budget` |
| Plan a step's crew and hours (the project's manager, or `manage:project_schedule`: Admin) | `PUT /project-steps/:id/crew` |
| Mark a schedule at risk, or clear it | `PUT /project-schedules/:id/at-risk` |
| Record a working day, change it, discard a draft never submitted | `POST /timesheets`, `PUT /timesheets/:id`, `DELETE /timesheets/:id` |
| Submit a day recorded without a job card; approve it, send it back, or reopen an approved one, with a reason | `POST /timesheets/:id/submit`, `…/approve`, `…/return`, `…/reopen` |
| Keep the workshop activities | `POST /work-activities`, `PATCH /work-activities/:id` |
| Fill in and send one's own job card, or take it back (ADR-073) | `PUT /job-cards/:id`, `POST /job-cards/:id/take-back` |
| Give out a step's weekend or closed-day work (the project's manager, or `manage:project_schedule`: Admin; ADR-074) | `PUT /project-steps/:id/day-off-work` |
| Approve a job card's timesheet, send it back, or reopen one approved or closed, with a reason | `POST /job-cards/:id/approve`, `…/return`, `…/reopen` |
| Load a day's clock times; say who someone in the clocking file is; mark leave, sickness or absence (HR) | `PUT /clock-times/:date`, `PUT /clocking-people`, `PUT /absences` |
| Give a finished step more hours (rework) | `POST /project-steps/:id/rework` |

## Reporting
| Transaction | API |
|---|---|
| Current-stock report (by category/location/material) | `GET /reports/current-stock` |
| Movement-history report | `GET /reports/movement-history` |
| Stock-value report | `GET /reports/stock-value` |
| Stock status / re-order list | `GET /reports/stock-status`, `GET /reports/reorder-list/export` |
| Low-stock report | `GET /reports/low-stock` |
| Project-consumption report | `GET /reports/project-consumption/:projectNumber` |
| Stock used (by project, recipient, category, date range) | `GET /reports/consumption`, `GET /reports/consumption/export` |
| Month-end report | `GET /reports/month-end`, `GET /reports/month-end/export` |
| Inventory report | `GET /reports/inventory`, `GET /reports/inventory/export` |
| Close a month, keeping its report and prices; reopen it with a reason (ADR-041) | `POST /month-closes`, `POST /month-closes/:month/reopen` |

## Identity & Access
| Transaction | API |
|---|---|
| Create user (with roles) | `POST /users` |
| Assign roles / deactivate user (two Admins kept, ADR-036) | `PATCH /users/:id` |
| Change one's own password; sign out on the server | `POST /auth/password`, `POST /auth/logout` |

All paths are under `/api/v1`. Mapping to acceptance scenarios is in
`11-testing/test-traceability.md`.

## Evidence
- `afrinov-platform/apps/backend/src/modules/procurement/procurement.routes.ts:78-224`
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts:27-161`
- `afrinov-platform/apps/backend/src/modules/inventory/material.routes.ts` — the location routes, which serve racks (Rack locations)
- `afrinov-platform/apps/backend/src/modules/inventory/stock-item.routes.ts:37-58`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.routes.ts:70-170`
- `afrinov-platform/apps/backend/src/modules/operations/project.routes.ts:40-85`, `afrinov-platform/apps/backend/src/modules/operations/recipient.routes.ts:32-71`
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:26-198`
- `afrinov-platform/apps/backend/src/modules/identity/user.routes.ts:24-69`
