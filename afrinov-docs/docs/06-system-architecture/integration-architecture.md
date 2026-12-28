<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-06-006</b></td>
<td align="center"><b><i>Integration Architecture</i></b><br><i>System Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>22/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-06-006 updated=2026-12-22 by="Ntokozo Maselala" body=fa1dd15e3bbc -->

# Integration Architecture

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; the operational connections against `74e1e685` (PR #256), 2026-12-22

## v1 — no live business integrations
The system is self-contained for the business. Suppliers are contacted outside the system
(as today); there is no accounting or ERP system to integrate with.

Three connections serve the operation of the system only, none set up yet:
there is no production server (OPS-01). The first two are settings on the
server; the third is made in Azure, not on the server. The system works
without any of them:

- **Microsoft Graph** (`sendMail`): the API emails its alerts as one shared
  mailbox of Afrinov's Microsoft 365, with an app registration allowed to
  send as that mailbox only (ADR-088, `12-operations/alerting.md`). Without
  its settings, alerts go to the log.
- **Azure Blob storage**, through rclone: once `BACKUP_REMOTE` and the
  rclone access are set, the backup service copies each encrypted backup off
  site, and can add, read and list there but not delete; without them copies
  stay on the server and the Dashboard says so (ADR-037,
  `12-operations/backup-and-recovery.md`).
- **An Azure availability test**, the other way: Azure polls the site's
  `/api/v1/health/ready` through nginx from outside and emails the Admins
  when the server or the API is down (ADR-088, `12-operations/deployment.md`
  8.6).

Two file-based exchanges exist:

- **Excel and PDF downloads.** Reports can be downloaded as `.xlsx`
  (inventory report, re-order list, stock used, month-end report) and the
  inventory report also as `.pdf`, built on the server with `exceljs` and
  `pdfkit` (see `08-api/resource-model.md`). A project's data pack is one
  PDF too, drawn with `pdfkit` and merged with its filed PDFs and images by
  `pdf-lib` (ADR-052).
- **Workbook import (one-off).** The command-line tool
  `npm run import:workbook` reads the stock workbook (`.xlsm`), checks it
  against reviewed mapping files and, with `--apply`, loads items,
  locations, projects, recipients, suppliers and opening balances. See
  `07-data/migration-strategy.md`.

## Internal integration (cross-module)
Modules call each other's services and read each other's tables directly,
inside one Prisma transaction where consistency is required. For example,
posting a goods receipt (`InventoryService.postGoodsReceipt`) inserts the
RECEIPT rows, increments the purchase-order lines' received quantities and
moves the order to PARTIALLY_RECEIVED or RECEIVED in the same transaction.

An in-process domain-event dispatcher exists (`shared/events.ts`) and
services dispatch events such as `InventoryIssued` and `GoodsReceived`,
but no handler is registered, so dispatching has no effect today
(TD-007). Asynchronous side effects are **Planned**; none exist.

## Future integration candidates
- **Finance/GL** — stock valuation export or GL posting on issue/receipt.
- **Document storage** — attach scanned delivery notes/invoices to Goods
  Receipts (today `GoodsReceipt.deliveryRef` is free text).
- **Email** — send a formatted PO to a supplier directly from the system.

None of these are built.

## Evidence
- `afrinov-platform/apps/backend/src/modules/reporting/reporting.routes.ts:66-198` — export endpoints
- `afrinov-platform/apps/backend/package.json:48,50-51` — `exceljs`, `pdf-lib`, `pdfkit`
- `afrinov-platform/apps/backend/scripts/import-workbook.ts:1-18`
- `afrinov-platform/apps/backend/src/modules/inventory/inventory.service.ts:542-624` — goods receipt posting updates the PO in the same transaction
- `afrinov-platform/apps/backend/src/shared/events.ts:20-38` — dispatcher; no `registerDomainEventHandler` call exists elsewhere in `src/`
