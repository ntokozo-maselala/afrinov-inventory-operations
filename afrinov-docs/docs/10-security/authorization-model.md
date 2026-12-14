<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-10-004</b></td>
<td align="center"><b><i>Authorization Model</i></b><br><i>Security</i></td>
<td align="center"><sub>Last updated</sub><br><b>14/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-10-004 updated=2026-12-14 by="Ntokozo Maselala" body=0b2e922fdbb0 -->

# Authorization Model

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; permission count and role-based decisions against 6bcf296, 2026-12-02; Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 and 101) against PR #239, 2026-12-08; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14

Permission = (action, resource-type), written `action:resource`, e.g.
`create:purchase_order`, `approve:purchase_order`, `issue:inventory`; 53
codes are defined, among them `view:quality`, `manage:quality` and
`contribute:quality` (ADR-049, ADR-056), `manage:data_exceptions`
(ADR-048), and `view:project_budget`, `accept:project_budget`,
`record:time`, `approve:time` and `view:time` (ADR-060), and
`load:clock_times` (ADR-073), and `view:workload` (ADR-074): without it, whoever
manages an open project sees who is busy, and anyone else only themselves.

A few decisions also depend on the person, not only on a permission: a
purchase order's signers by role and value (ADR-030); a project issue
approved only by the `WORKSHOP_MANAGER` or `DIRECTOR` role (ADR-043); a
quality plan approved or sent back only by those roles (ADR-055), and a
record's next step by role (only the `QUALITY_ENGINEER` closes an NCR or
issues a COC, ADR-051); a project's own manager sees its quality plan
without `view:quality`; a working day is approved only by the
`WORKSHOP_MANAGER` or `DIRECTOR` role, never by whoever recorded, changed or
submitted it, nor the person whose day it is, and a project's own manager
sees its budget and spend without `view:project_budget`, though not the
rates and costs of a day or the overtime report's costs (ADR-060). Admin
holds every permission but approves these only by also holding the role. Roles are named bundles of permissions (see
`08-api/authorization.md`). A user's effective permissions are the union
across all assigned roles.

They are loaded once per request from the `user_roles` →
`role_permissions` → `permissions` tables and cached on the request object;
each route handler then calls `requirePermission` for the permission it
needs (not one central check per request). The role-to-permission mapping
in the database is written by the seed from `shared/permissions.ts`;
changing a role's grants needs a code change and a re-seed — there is no
role-editing endpoint (`manage:roles` was retired, ADR-042).

## Evidence
- `afrinov-platform/apps/backend/src/shared/permissions.ts:3-91`
- `afrinov-platform/apps/backend/src/shared/authorization.ts:32-50` — load and cache
- `afrinov-platform/apps/backend/src/db/seed.ts:130-145`
