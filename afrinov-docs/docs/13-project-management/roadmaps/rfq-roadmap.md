<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-13-015</b></td>
<td align="center"><b><i>Afrinov Inventory Platform: Request for Quotation (RFQ) Roadmap</i></b><br><i>Roadmap</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/01/2027</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-13-015 updated=2027-01-01 by="Sbonakaliso Ngcobo" body=71387b1c3ae5 -->

# Afrinov Inventory Platform: Request for Quotation (RFQ) Roadmap

Oct 28, 2026 · Sbonakaliso Ngcobo

## Summary

Six phases that add requests for quotation to Procurement, aligned with the **RFQ sheet of the AFRI-02A-1094-02-01 Manhours and Material** workbook. Today a buyer fills in that sheet, sends it to suppliers, collects their prices in the "02-Recieved Quotation" folder, compares them by hand and then types the winning prices into a purchase order. In the app, an RFQ is raised from the materials list, sent to several suppliers as a PDF, their quotes are recorded and compared side by side, and the winner becomes a draft purchase order with the quoted prices.

**Status:** All six phases are merged (PRs #104, #105, #107, #112, #113 and #115). Phase 6's last step, the date from which RFQs are raised in the app only, is the business's to set. Since the [Stores Ordering Roadmap](stores-ordering-roadmap.md) (ADR-020), an RFQ is for one project and its material only: Stores stock is ordered by the store at known prices, and RFQ-0001 style numbers are no longer issued.

| Phase | What | Size | Status |
|---|---|---|---|
| 1 | RFQ record and numbering | M | Merged (#104) |
| 2 | Raise, edit and send an RFQ | M | Merged (#105) |
| 3 | The RFQ document for suppliers | M | Merged (#107) |
| 4 | Record the quotes that come back | M to L | Merged (#112) |
| 5 | Compare quotes and award to a purchase order | M | Merged (#113) |
| 6 | Roll out | S | Built; cut-over date open |

Sizes used below: **S** is about a day, **M** is 2 to 4 days, **L** is a week or more.

## How to run this

### Before release, on every database

1. Apply the migrations in order. The RFQ ones are `20260101000025` (RFQ tables), `20260101000026` (RFQ settings), `20260101000028` (quotation files), `20260101000029` (quote currency) and `20260101000129` (a discount on each quoted price, ADR-098). Between them runs `20260101000027_inventory_balance_foreign_keys` from the dependency upgrades: it refuses to run while any stock balance points at an item or location that no longer exists, and the deploy then stops until those rows are fixed. Run its orphan check first, as `docs/engineering/DATABASE_ASSURANCE.md` (DATA-03) describes, and follow the recovery there if it refuses.
2. Under **Settings → Purchase orders → Printed on the request for quotation**, set **Quotes returned to**, so each RFQ tells suppliers where to send their quotation. It is left off the PDF until set. Check the **RFQ instructions** wording too.
3. Tell buyers the date from which RFQs are raised in the app, and stop saving new RFQ sheets from the workbook.

### Order of work

Each phase needs the one before it. Phase 3 (the PDF) can start once Phase 2 has a saved RFQ to print, alongside Phase 4.

### How it works, start to finish

1. A buyer raises an RFQ: optionally for a project, with the lines (items and quantities) and remarks. It stays a **Draft** while it is being put together.
2. The buyer picks the suppliers to ask and **sends** it. The RFQ becomes **Sent**, gets its issue date, and a closing date four days later (changeable).
3. The buyer downloads one PDF per supplier and emails it to them, as with purchase orders today.
4. Suppliers reply with their quotation, usually on their own letterhead. The buyer opens the RFQ, chooses **Record quote** for that supplier, types in the unit prices, quote reference and validity, and attaches the supplier's PDF. A supplier who won't quote is marked **Declined**.
5. The comparison shows every supplier's prices side by side, with the lowest per line and overall.
6. The buyer **awards** the RFQ to one supplier. A draft purchase order is created with that supplier, the RFQ's project, lines and the quoted prices, and the RFQ becomes **Awarded**. The order then goes through approval as any other.

An RFQ can be **cancelled** while it is a Draft or Sent, with a reason.

### Decisions

| Decision | Choice | Decided | Phase |
|---|---|---|---|
| How much the RFQ does | The full cycle: raise, send to several suppliers, record quotes, compare, award to a draft purchase order | 28 Oct 2026 | All |
| How the award works | One supplier wins the whole RFQ and it becomes one purchase order | 28 Oct 2026 | 5 |
| How prices come back | The supplier replies with their own quotation; the buyer types the prices into the RFQ and attaches the supplier's PDF | 28 Oct 2026 | 4 |
| A link for suppliers to enter their own prices | Later, not in this roadmap (see [Later](#later)) | 28 Oct 2026 | — |
| Who may do what | The purchase order permissions: `create:purchase_order` raises, sends, records and awards; `view:purchase_order` opens RFQs | Proposed | 1 |
| RFQ number | For a project numbered `AFRI-<digits>`, the workbook's document style `AFRI-02A-<digits>-02-<nn>` (e.g. `AFRI-02A-1325-02-01`); for a project numbered otherwise, `RFQ-<project>-<nn>`, so no two projects share a sequence; without a project, `RFQ-0001` onwards | 28 Oct 2026 | 1 |
| Labour (manhours) lines and the Manpower Rate sheet | Left out: they price Afrinov's own work to the client, not what suppliers quote on | **Open** | — |
| Units on a line | The item's unit of measure, as on purchase orders, not a separate list | Proposed | 2 |
| Closing date | Four days after it is sent, as the workbook sets it, and changeable per RFQ | Proposed | 2 |

### Rule of thumb

Copy what the RFQ sheet means, not how it works. Its formulas have faults (see [Workbook faults not to copy](#workbook-faults-not-to-copy)). Wording that belongs to Afrinov, such as the instructions printed for suppliers, goes in Settings, not in code.

## Phase 1: RFQ record and numbering

**Merged** (PR #104). Size M. Backend, with a migration, and the mock API. 11 new backend unit tests, 9 real-HTTP tests and 7 frontend mock tests. Qodo's 7 findings on the first push are fixed: project number forms that shared a sequence, quantities finer than the 4 decimal places kept, a project archived while an RFQ was raised, the first Activity entry, the mock's validation and response shape, and a description left with the old project's name.

- [x] **1.1 The tables.** `Rfq` (number, status, project, description, remarks, penalties apply, issued and closing dates, who created, sent, awarded or cancelled it and when, the cancellation reason, and the purchase order it became). `RfqLine` (line number, item, quantity). `RfqSupplier` (the suppliers asked, each with their quote reference, date received, valid until, lead time, notes and whether they declined). `RfqQuotePrice` (one unit price per supplier per line). Status is `DRAFT`, `SENT`, `AWARDED` or `CANCELLED`. The migration only adds tables.
  Files: `backend/prisma/schema.prisma`, `migrations/20260101000025_rfqs`
- [x] **1.2 Numbering.** As decided above, under an advisory lock as purchase orders are, so two RFQs never share a number. A draft moved to another project, or off one, takes that one's next number: nobody outside has seen a draft's number.
  Files: `procurement/rfq.service.ts`
- [x] **1.3 Routes.** `GET /rfqs` (filter by status and project), `GET /rfqs/:id` (with lines, suppliers, quotes and totals), `POST /rfqs`, `PATCH /rfqs/:id` (a draft only), `GET /rfqs/:id/history`. Each change is written to the audit log, for the RFQ's Activity. Routes are gated by `PROCUREMENT_ENABLED`, as purchase orders are.
  Files: `procurement/rfq.routes.ts`, `server.ts`, `openapi/document.ts`
- [x] **1.4 Frontend-only mode.** The same routes in `mock/mockApi.ts`, ahead of the purchase order handlers, whose `/cancel` and `/submit` suffix matches would otherwise catch RFQ paths.

**Done when:**
- An RFQ with lines can be saved and read back through the API, with its number and an Activity entry.

## Phase 2: Raise, edit and send an RFQ

**Merged** (PR #105). Size M. Frontend and backend. 4 new backend unit tests, 7 real-HTTP tests, 12 page tests and 5 frontend mock tests. Qodo's findings on the first push are fixed: an item or supplier deactivated while an RFQ is sent, inactive items offered on the form, a deactivated supplier blocking another being added, closing dates on days that don't exist, the Send dialog's today in the browser's calendar rather than South Africa's, and the mock's sender.

- [x] **2.1 The RFQ list.** Procurement → **RFQ** (the page is titled Requests for quotation): number, project, description, suppliers asked, quotes in, closing date and status. Buyers land on Draft and Sent. Shows **Closed** beside a Sent RFQ past its closing date. Only buyers (and Admin) see it in the menu.
  Files: `pages/Rfqs.tsx`, `hooks/useNavGroups.tsx`, `App.tsx`
- [x] **2.2 The RFQ form.** Laid out like the RFQ sheet: project and description at the top, then the lines (item, description, units, quantity), then remarks. Lines are picked from the materials list, with **+ New item** as on the purchase order form; project material only for its own project. The suppliers to ask are picked from active suppliers. Only its button saves it, not Enter in a field, and a link or a closed tab asks before what was typed is lost (the browser's Back button doesn't).
  Files: `pages/RfqForm.tsx`
- [x] **2.3 Send.** `POST /rfqs/:id/send`: needs at least one line and one supplier, and checks them again as it goes out; issued today in South African time, closing four days later unless the buyer picks another date. A sent RFQ's lines are fixed: from its page, only its closing date moves and suppliers who were missed are added. Nobody already asked is taken off.
  Files: `procurement/rfq.service.ts`, `pages/RfqDetail.tsx`
- [x] **2.4 Cancel.** `POST /rfqs/:id/cancel` with a reason, from Draft or Sent.

**Done when:**
- A buyer can raise an RFQ for a project, pick three suppliers and send it, and see it in the list as Sent with its closing date.

## Phase 3: The RFQ document for suppliers

**Merged** (PR #107). Size M. Frontend, with a settings migration. 11 document tests and 1 page test. Qodo's findings on the first push are fixed: a long supplier name is cut short in the footer, the penalties read as applying to the order placed (there is no order yet), and the two detail blocks are one table, so a long address keeps them side by side.

**Where it shows:** an RFQ → each supplier → **Download PDF**.

- [x] **3.1 Lay it out like the RFQ sheet.** A4 portrait: the logo, **REQUEST FOR QUOTATION**, the RFQ number; who it is to (the supplier's name, vendor code, contact, phone, email and address) beside the RFQ (number, description, project, issued and closing dates, the Afrinov contact, currency and penalties); the lines with Item, Description, Units and Qty filled in and **Unit price** and **Subtotal** left blank; Total, VAT and Net value rows left blank; then the instructions and Remarks. Built in the browser like the purchase order PDF, so it works in frontend-only mode.
  Files: `lib/rfqDocument.ts`, with the page stamp and footer now shared from `lib/poDocument.ts` (`finishPages`)
- [x] **3.2 Instructions in Settings.** `purchaseOrders.rfqInstructions` (**RFQ instructions**) under Settings → Purchase orders → Printed on the request for quotation, starting with the sheet's wording: "Fill in the UNIT PRICE and SUBTOTAL for each line as per the headings below, and save as PDF. All files to be returned as PDF, quoting the RFQ number." Plus `purchaseOrders.rfqQuoteEmail` (**Quotes returned to**), blank to start and left off the PDF until set; when set, the PDF says "Quotations to be returned to … by <closing date>, quoting <RFQ number>." A migration inserts the rows.
  Files: `settings.service.ts`, `migrations/20260101000026_rfq_settings`, `pages/SettingsSections.tsx`
- [x] **3.3 One copy per supplier.** A **PDF** button beside each supplier asked, named `<RFQ number> - <supplier>.pdf`, so the buyer attaches the right copy to each email. A draft prints stamped "DRAFT - NOT FOR ISSUE" and a cancelled RFQ "CANCELLED", as orders do.

**Done when:**
- Placed side by side, the PDF and the workbook's RFQ sheet carry the same fields, and a supplier can tell what to quote and which number to quote against.

## Phase 4: Record the quotes that come back

**Merged** (PR #112), on top of the dependency upgrades in PRs #108 to #110. Size M to L. Backend and frontend, with a migration. 8 real-HTTP tests, 9 page tests, 5 mock tests, 2 upload tests and a price-precision test. Qodo's findings on the first push are fixed: a quotation is always kept and downloaded as a .pdf (with nosniff), so a file disguised as a PDF can't open as a web page; who is uploading is checked before the 10 MB body is read; prices too fine to keep at 4 decimal places are refused; a quote can't be valid only until before it came in; corrections and declines keep the whole quote they replace in the Activity; the price boxes step by 0.0001; and the mock refuses what the server refuses. Found on the way: suppliers saved together shared a time, so they could be listed in any order; each is now a millisecond after the one before, keeping the order they were asked.

**Where it shows:** a sent RFQ → each supplier → **Record quote** (or **Edit quote**).

- [x] **4.1 Record a quote.** `PUT /rfqs/:id/suppliers/:supplierId/quote`: a unit price per line (a line can be left unpriced when the supplier doesn't offer it), quote reference, date received (today unless given, never later), valid until, lead time and notes. Prices are kept to 4 decimal places, excluding VAT, in the supplier's currency. A line can have a discount, 0 to 100% and up to 4 decimal places (27.7778%), taken off its price (ADR-098). Can be corrected while the RFQ is sent, and again once its order is cancelled (ADR-097); each change goes in the Activity (recorded, corrected). **Declined** (`POST …/decline`) records a supplier who won't quote, with their reason, and sets aside a quote recorded before; a later quote replaces the decline. The dialog shows each line's subtotal and the total, VAT and net value as they are typed, and what the discounts take off.
  Files: `procurement/rfq.service.ts`, `pages/RfqDetail.tsx` (a Record quote dialog with the lines, as the RFQ sheet)
- [x] **4.2 Attach the supplier's PDF.** `RfqQuoteFile` (file name, size, uploaded by and when, and the file itself, in the database), one per supplier asked, a new one replacing it. `PUT …/quote-file` takes the PDF itself as the body (`application/pdf`, its name in `X-File-Name`), up to 10 MB against the API's 1 MB, and refuses anything that doesn't start like a PDF; the screen checks size and type before sending. `GET` downloads it as attached, for anyone who can open the RFQ; `DELETE` takes it off. The RFQ's detail carries each file's name and size, never its contents.
  Files: `schema.prisma`, `migrations/20260101000028_rfq_quote_files` (000027 was taken by the dependency upgrades), `procurement/rfq.routes.ts`, `api/rfqQuoteFile.ts`, `components/RfqQuoteDialog.tsx`
- [x] **4.3 Totals.** Each quote's subtotal per line, total, VAT and net value, worked out by `po-pricing.ts` so they round as orders do. VAT from the supplier's currency, as on orders.

**Done when:**
- Every supplier asked shows Awaiting quote, Quoted (with its total) or Declined, and a quoted supplier's PDF opens from the RFQ.

## Phase 5: Compare quotes and award to a purchase order

**Merged** (PR #113). Size M. Backend and frontend, with a small migration (`20260101000029_rfq_quote_currency`). 6 real-HTTP tests, 3 unit tests, 7 page tests, 3 mock tests and 3 helper tests. Qodo's findings on the first push are fixed: each quote keeps the currency it was given in, and an award is refused when the supplier now trades in another; the award's order checks read through its transaction with the supplier, project and items held; totals are compared as exact decimals (in whole cents on screen), so two large totals a cent apart can't look equal; the comparison shows the server's line subtotals, rounded as the order rounds them, and unit prices to 4 decimal places.

**Where it shows:** an RFQ with quotes → **Compare quotes** → **Award** under a supplier.

- [x] **5.1 Comparison.** On the RFQ, a table with a row per line and a column per quoting supplier: unit price and subtotal, the lowest per line marked (among quotes in the same currency), and each supplier's total, VAT and net value at the foot, the lowest complete quote marked (all after line discounts, each shown beside its price, ADR-098), with lines not offered, lead time and validity ("Ran out" once past). The lowest prices are marked within each currency; when the currencies differ, a row gives each quote in rand before VAT at today's exchange rates, as the award compares them (ADR-097).
  Files: `pages/RfqDetail.tsx`, `lib/rfqCompare.ts`
- [x] **5.2 Award.** `POST /rfqs/:id/award` with the chosen supplier. In one transaction: the RFQ is locked, checked still Sent (or awarded with its order since cancelled, ADR-097), a draft purchase order is created (supplier, project, penalties, "As per your quotation … for <RFQ number>", the lead time they quoted and the RFQ's remarks, lines at the quoted prices and discounts; a line not offered goes on without a price) and the RFQ becomes Awarded with a link to the order. Two awards at once raise one order. The order's Activity starts "Purchase order raised from <RFQ number>". A reason is required, and kept in the Activity, when the supplier didn't price every line, their quote has run out, a complete quote is cheaper (by net value within a currency, in rand before VAT across currencies), a complete quote in another currency can't be compared for want of an exchange rate, or a supplier still has until the closing date to answer (`awardConcerns`, the same rule on the server, the screen and the mock).
  Files: `procurement/rfq.service.ts`, `procurement.service.ts` (`create` takes an optional transaction, as `postGoodsReceipt` does)
- [x] **5.3 Links both ways.** The order shows "From RFQ …" in its summary; the RFQ shows the order and its status.
  Files: `pages/PurchaseOrderDetail.tsx`, `pages/RfqDetail.tsx`

**Done when:**
- A buyer can award an RFQ in one click and lands on a draft order with the winning prices, ready to submit for approval.

## Phase 6: Roll out

Size S. Tests and docs.

**Built** on `feature/rfq-rollout`, all but the cut-over date. 5 real-HTTP tests and 3 page tests.

- [x] **6.1 Check roles end to end.** Over real HTTP, signed in as a user of each role: Procurement raises, sends, records, awards and cancels; Approver and Store controller open RFQs, their Activity and quotations but get 403 on every change (raise, edit, send, record, decline, attach or take off a quotation, award, cancel); Technician and Viewer get 403 on RFQs altogether. On screen, Approver and Store controller see no New RFQ, Send, Edit or Cancel, and New RFQ shows them "no access". Only buyers and Admin see RFQ in the menu (sidebar test, Phase 2).
  Files: `backend/integration/rfqs.real-http.test.ts`, `pages/Rfqs.test.tsx`
- [x] **6.2 Real-HTTP journey.** With approval switched on, a buyer raises an RFQ, sends it, records two quotes and awards one; the order is submitted and waits for approval like any other, the RFQ's Activity reads raised, sent, quoted, quoted, awarded, and the order's starts from the RFQ, all under the buyer's name. Two awards at once raising one order is tested in Phase 5.
- [x] **6.3 Docs.** The product roadmap's Milestone 3, `workbook-replacement-roadmap.md`, `task_context.md` (the RFQ state machine), `docs/README.md` (this roadmap among the specialist plans), and this roadmap's status and release steps.
- [ ] **6.4 Cut over.** The business sets the date from which RFQs are raised in the app only, and tells buyers (see Before release).

**Done when:**
- No new RFQs are raised from the workbook.

## Field map

Each field on the workbook's RFQ sheet and where the app holds it.

| RFQ sheet field | In the app | Phase |
|---|---|---|
| **Header** | | |
| Afrinov logo (rows 1 to 8) | Printed on the PDF | 3 |
| RFQ No (from the file name) | `Rfq.number` | 1 |
| Description (from the file name) | `Rfq.description`, starting from the project's name | 2 |
| Issued (`=TODAY()`) | `issuedAt`, set when sent | 2 |
| Closing (Issued + 4) | `closingDate`, issued + 4 days, changeable | 2 |
| Penalties apply / none (list in L2:L3) | `penaltiesApply`, carried to the order | 1, 5 |
| **Lines** | | |
| Item | Line number | 1 |
| Description | The item's code and name | 2 |
| Units (HRS, LOTS, PC, DAYS, ADD) | The item's unit of measure | 2 |
| Qty | `RfqLine.quantity` | 1 |
| Unit price | Blank on the PDF; `RfqQuotePrice.unitPrice` per supplier | 3, 4 |
| Subtotal | Blank on the PDF; worked out per quote | 3, 4 |
| **Totals** | | |
| Total amount, VAT, Net value | Blank on the PDF; worked out per quote | 3, 4 |
| **Foot** | | |
| Instructions ("Fill … and save as PDF", "All files to be returned as PDF") | `purchaseOrders.rfqInstructions` setting, and where quotes go from `purchaseOrders.rfqQuoteEmail` | 3 |
| Remarks | `Rfq.notes` | 2 |
| **Not carried over** | | |
| Labour lines priced from the Manpower Rate sheet | Out of scope (decision open) | — |
| Selling price at 1.4 × total (G50, outside the print area) | Out of scope: Afrinov's pricing to the client | — |

## Workbook faults not to copy

Found in the RFQ sheet's formulas:

- **The RFQ number is cut short.** `B9` takes the first 10 characters of the file name, so `AFRI-02A-1094-02-01 …` prints as `AFRI-02A-1`, which leaves out the enquiry number.
- **Dates move.** Issued is `=TODAY()` and Closing is Issued + 4, so reopening an old RFQ changes both dates.
- **"Total amount of purchase order" on a request for quotation.** The label was copied from the order template.
- **Supplier prices typed into Afrinov's sheet.** The copy kept in "02-Recieved Quotation" holds one set of prices (`E15:E24`), so a second supplier's quote overwrites the first. The app keeps a quote per supplier.
- **Missing subtotals.** `F25:F28` have no formula, so prices typed on those rows are left out of the total.
- **The last labour row looks up the wrong column.** `E49` looks for column 4 in a two-column range, and `IFERROR` turns the error into 0.

## Later

- **A link for suppliers.** Each supplier gets a private one-time link and enters their prices in the app, so nothing is retyped. Needs the app reachable from the internet and secure links for people who aren't users.
- **Splitting the award by line**, with one purchase order per winning supplier.
- **Emailing the RFQ from the app**, once mail is set up on the server.
- **Labour and estimating**, if the Manhours part of the workbook is brought into the app.

## Before each pull request

- Update `mock/mockApi.ts` for any new or changed endpoint, so `npm run dev:frontend-only` keeps working.
- Add new endpoints to `openapi/document.ts`, and keep `openapi.test.ts` green.
- Migrations only add: tables and columns (with their indexes, keys and constraints) or settings rows. Nothing existing is changed or dropped.
- From `afrinov-platform/`, run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. For backend changes, also run `npm run test:integration`.
- Check the field map above and mark what the phase closed.

File references are relative to `afrinov-platform/apps/`.
