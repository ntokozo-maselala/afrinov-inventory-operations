<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-09-004</b></td>
<td align="center"><b><i>Information Architecture</i></b><br><i>Frontend Reference</i></td>
<td align="center"><sub>Last updated</sub><br><b>30/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-09-004 updated=2026-12-30 by="Ntokozo Maselala" body=d4abd7fab5c0 -->

# Information Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** a7a7360, 2026-10-20; menu against 6bcf296, 2026-12-02; Project Control against 03de161, 2026-12-03; Job cards against PR #239, 2026-12-08; who sees what on Job cards against PR #249, 2026-12-14; the week ahead (ADR-074) against PR #250, 2026-12-14; date ranges (ADR-074, migration 109) against PR #251, 2026-12-14; Data to check for the buyer against PR #279, 2026-12-30

The sidebar groups, as implemented:

```
Overview
 `- Dashboard                     /

Store
 |- Stock                         /stock
 |- Issue stock                   /stock/issue            (inventory:issue)
 |- Receive stock                 /stock/receive          (inventory:receive; with procurement on, orders:receive too)
 |- Return stock                  /stock/return           (inventory:return)
 |- Count stock                   /stock/count            (inventory:count)
 |- Write-offs to approve         /stock/write-offs       (writeoffs:view)
 |- Issues to approve             /stock/issue-approvals  (issues:view)
 |- Order stock                   /stock/orders           (stores:view: the store controller, and the Procurement
 |                                                          and Workshop Managers who sign; unless VITE_PROCUREMENT_ENABLED=false)
 `- Tools                         /tools

Reports
 |- Stock status                  /reports/stock-status
 |- Stock used                    /reports/consumption
 |- Stock report                  /reports/stock-report
 |- Procurement savings           /reports/procurement-savings (orders:view; unless VITE_PROCUREMENT_ENABLED=false)
 `- Movements                     /movements

Operations
 |- Materials                     /materials
 |- Locations                     /locations
 |- Recipients                    /recipients
 |- Suppliers                     /suppliers
 `- Data to check                 /data-to-check          (dataChecks:view, ADR-048)

Sales
 |- Projects                      /projects
 |- Project board                 /projects/board
 |- Project control               /projects/control       (ADR-060; money only as the server sends it)
 `- Sales RFQ                     /sales-rfqs             (sales:view; unless VITE_PROCUREMENT_ENABLED=false)

Production                        (shown even with no entries)
 |- Job cards                     /job-cards              (everyone but clients, ADR-073; the start page by role of someone only Timekeeper, HR or Supervisor; /timesheets leads here)
 |- Capacity                      /capacity               (capacity:view; a project's manager finds it on Project control)
 `- Labour rates                  /labour-rates           (labourRates:view; unless VITE_PROCUREMENT_ENABLED=false)

Quality
 |- Quality Control               /quality                (quality:view, ADR-049)
 `- Approvals                     /quality/waiting        (quality:waiting)

Procurement                       (unless VITE_PROCUREMENT_ENABLED=false)
 |- RFQ                           /rfqs                   (procurement:manage)
 |- New purchase order            /purchase-orders/new    (procurement:manage)
 `- Purchase orders               /purchase-orders        (orders:view; project orders only, ADR-021)

Account
 `- Settings                      /settings  (General, Notifications, Inventory, Purchase orders*,
                                              Projects, Appearance, Users, Security, System, Data, History)
```
\* Purchase-order settings only when procurement is on.

Items marked with a permission are shown only to roles that hold it; the
rest are shown to every signed-in user. Transfers and adjustments are
actions launched from a row on the Stock page (`StockActionForm`); reversals
and returns of a single movement are launched from its detail drawer on
Movements (`TransactionDrawer`). Neither has its own page. A purchase order's
page and its edit page are reached from the Purchase orders list. A project's
page (`/projects/:projectNumber`, with its schedules) is reached from Projects
or the Project board, and its **Quality plan** button opens
`/quality/:projectNumber`, also for the project's own manager, who has no
Quality menu (ADR-049). The Quality plan page holds the plan, its Records and
its Data pack in tabs; a new record (`/quality/:projectNumber/records/new`)
and the index being edited (`/quality/:projectNumber/data-pack/index/edit`)
have pages of their own.

**Planned** (from the original design, not built): Documents, and
supplier/location merge tooling.

This replaces the flat page list from the first prototype with navigation
grouped by business area. *Unverified:* that this grouping is the one the
business owner asked for.

## Evidence
- `afrinov-platform/apps/frontend/src/hooks/useNavGroups.tsx`
- `afrinov-platform/apps/frontend/src/App.tsx`
- `afrinov-platform/apps/frontend/src/components/StockActionForm.tsx`, `afrinov-platform/apps/frontend/src/components/TransactionDrawer.tsx`
