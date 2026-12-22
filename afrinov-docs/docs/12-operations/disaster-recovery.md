<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-12-005</b></td>
<td align="center"><b><i>Disaster Recovery</i></b><br><i>Operations</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-12-005 updated=2026-12-22 by="Ntokozo Maselala" body=ae1dc0d149cb -->

# Disaster Recovery

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** the objectives and steps against `74e1e685` (PR #256) (ADR-088), 2026-12-22; the workbook recovery note against 4e6d76f, 2026-10-09

**Objectives, agreed by the owner on 22 December 2026 (ADR-088):**

| | Target | How |
|---|---|---|
| **RPO**, work that may be lost | 24 hours | The nightly backup at 18:30, encrypted and copied off site (ADR-037). Entries made since are entered again from the paper slips |
| **RTO**, time the system may be down | One working day | A lost database: `ops/restore.sh latest`, minutes. A lost server: a new one through deployment guide Parts 1 to 6 and 8, then the same command |

A shorter RPO would need continuous log archiving off site; it was not asked for.

**The steps:**

- The database is lost or damaged: `backup-and-recovery.md`, "Restoring in earnest".
- A release went wrong: deployment guide, Part 11, "Going back" (`ops/rollback.sh`).
- The server is lost: deployment guide, Part 11, "When something goes wrong".

**Rehearsed** on 2026-12-22, on an isolated stack: a release with a
migration, its rollback from the backup taken before it, and the database
volume deleted then restored from a simulated off-site copy (a folder inside
the rehearsal's own backup volume, not Azure or any storage apart from the
server), each matching the backup's figures (`docs/engineering/VERIFICATION_EVIDENCE.md`). Not yet on
the production server (OPS-01).

Recovery from the workbook is possible only up to the go-live date (opening
balances are imported once; see `07-data/migration-strategy.md`).

## Evidence
- `afrinov-platform/apps/backend/ops/restore.sh`, `ops/rollback.sh`, `ops/lib.sh` (`restore_into_place`)
- `afrinov-platform/apps/backend/backup/`
- `afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts:1-9`
