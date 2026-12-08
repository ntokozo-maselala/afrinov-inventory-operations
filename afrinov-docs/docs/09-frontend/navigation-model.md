<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-09-006</b></td>
<td align="center"><b><i>Navigation Model</i></b><br><i>Frontend Reference</i></td>
<td align="center"><sub>Last updated</sub><br><b>08/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-09-006 updated=2026-12-08 by="Ntokozo Maselala" body=682d34d83b49 -->

# Navigation Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** a7a7360, 2026-10-20; groups against 6bcf296, 2026-12-02; Project Control against 03de161, 2026-12-03; Job cards against PR #239, 2026-12-08

A persistent sidebar (a drawer on small screens) with up to nine groups:
Overview, Store, Reports, Operations, Sales, Production, Quality, Procurement
(unless `VITE_PROCUREMENT_ENABLED=false`) and Account — see
`information-architecture.md`. A group whose entries the user may not use is
left out, except Production: its header stays even when none of its entries
(Job cards, Capacity and Labour rates) is shown. The original intent was one top-level section per bounded context
(Procurement, Inventory, Tools, Reports, Administration); the implemented
groups follow the work instead: the counter actions, the approvals the store
waits on and Tools under Store, the reports and Movements under Reports, the
master lists and Data to check under Operations, projects, their board and
Project control under Sales, the workshop's working days, capacity and labour
rates under Production (ADR-060), and each project's Quality Control Plan, records and data pack
under Quality (ADR-049). The Quality group shows only to those who see
quality (the Quality Engineer, Workshop Manager, Director, CEO and Admin); a
project's own manager without that permission opens its plan from the
**Quality plan** button on the project's page (`/projects/:projectNumber` →
`/quality/:projectNumber`). A project's **Report** opens from its page
(`/projects/:projectNumber/report`); a project manager whose role has no
Capacity entry finds a link to it on Project control.

Each section's landing page is a list or table; drill-in goes to a detail
page (`/materials/:id`, `/suppliers/:id`, `/purchase-orders/:id`,
`/projects/:projectNumber`, `/quality/:projectNumber`) or a side drawer
(movements). Stock actions match how a storeman thinks: issuing,
receiving, returning and counting are dedicated screens under `/stock/*`;
transfers and adjustments are forms launched from the Stock page; reversals
are launched from a movement's drawer. A purchase order is raised and edited
on its own pages (`/purchase-orders/new`, `/purchase-orders/:id/edit`), and
other pages link to the new-order page with the supplier and items filled in.

Menu items for actions are shown only to roles that may take them, and
action buttons inside pages are hidden by role; an action page reached by a
typed or old link shows a "no access" message (`10-security/access-control.md`).
After sign-in the user lands on the page set by the
`general.defaultLandingPage` setting, except that a user who signs only project orders (Director, CEO), or holds only
the view-only APPROVER role, lands on the purchase orders waiting for their
approval. The Procurement Manager and Workshop Manager sign Stores orders too, so
they start on the Dashboard, whose Pending Approvals card counts both kinds.

## Evidence
- `afrinov-platform/apps/frontend/src/hooks/useNavGroups.tsx`
- `afrinov-platform/apps/frontend/src/components/Sidebar.tsx`, `afrinov-platform/apps/frontend/src/components/MobileDrawer.tsx`
- `afrinov-platform/apps/frontend/src/App.tsx`
- `afrinov-platform/apps/frontend/src/api/landingPath.ts`
