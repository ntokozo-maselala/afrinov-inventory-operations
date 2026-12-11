<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-01-002</b></td>
<td align="center"><b><i>Product Charter</i></b><br><i>Product</i></td>
<td align="center"><sub>Last updated</sub><br><b>11/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-01-002 updated=2026-12-11 by="Ntokozo Maselala" body=826351b44504 -->

# Product Charter

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; "Since then" under Future direction against 6bcf296, 2026-12-02; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06; "Since then" under Future direction against 6bcf296, 2026-12-02, and Project Control against 03de161, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11

## Product name
Afrinov Inventory & Operations Platform (working name — module 1: Inventory & Procurement)

## Problem statement
Afrinov's physical stock (fasteners, consumables, tooling, PPE, project
material) is tracked in Excel workbooks with no access control, no audit
trail, duplicated structure per category, and stock balances that can drift
from reality because they are hand-maintained rather than derived from
recorded movements.

## Objectives
1. Replace the spreadsheet system with a multi-user application without
   losing any capability the business currently relies on.
2. Model inventory as one domain within a broader operations structure
   (procurement → inventory → operations → reporting), per direction from
   the business owner.
3. Make every stock movement traceable: who, what, when, why, against which
   project or supplier document.
4. Reduce the five duplicated category workflows to one consistent model.

## Scope
See `product-scope.md` for the authoritative in/out/future boundary.

## Stakeholders
See `stakeholder-map.md`.

## Constraints
- Must be usable by workshop floor staff, not only office staff — the
  existing system is used directly by people issuing/receiving stock, not
  just by an inventory clerk (52 names in the `Employees` sheet, used as
  Issued By / Issued To across categories — *Unverified*).
- Must not require re-keying historical stock from scratch; migration must
  reconcile against the existing workbook (see `07-data/migration-strategy.md`).
  *Implemented:* a one-off import with dry run, reviewed mapping files and a
  reconciliation report.
- Small team, incremental delivery — architecture should support building
  Inventory first and adding modules later, not require all modules at once.

## Assumptions
See `00-governance/assumptions-register.md`.

## Success metrics
- 100% of current spreadsheet categories represented in the new system.
  *(Five categories exist; the import loads all five, Tools from the Tools Main register.)*
- Zero un-traceable stock changes (every balance change has a transaction record).
- Time to answer "what's our current stock of X and where" reduced from
  "open the right workbook and find the row" to a direct query.
- Items running short of `Required Stock` (Urgent or Warning) actively surfaced, not manually noticed.

## Initial release
Inventory + Procurement core: Materials, Locations, Suppliers, Purchase
Orders, Goods Receipts, Stock Issues, Stock Transfers, Stock Adjustments,
Reporting. See `product-roadmap.md` for sequencing.

*Implementation status:* all of these exist in the platform; purchase
orders and goods receipts against them are on by default and can be
switched off (`PROCUREMENT_ENABLED=false`, ADR-019), in which case stock
arrives through counter receipts. The
live delivery plan is `workbook-replacement-roadmap.md` at the repository
root.

## Future direction
Operations (project/workshop consumption context), Document Management,
eventual Finance/Sales integration — added as bounded contexts, not bolted
onto Inventory.

*Since then:* the platform is called Afrinov OMS on screen, and beyond
Inventory and Procurement it has added job tracking (ADR-032), Sales pricing
(Sales RFQs and labour rates), Quality Control (ADR-049 to ADR-059 and ADR-061 to ADR-072) and
Project Control (ADR-060). Project Control takes each job's budget from the
Sales quotation the client ordered, plans a crew on each step, records each
person's timesheet with its overtime, and sets the job's planned and booked
hours and its spend against that budget. Sales, Quality and Project Control
are modules of their own; job tracking sits in the Operations context, in
`operations/` (`03-domain/bounded-contexts.md`). Job cards (ADR-073), built and
off until a start day is set in Settings → Projects (the aim is January 2027,
with the workshop), give each worker the day's work from the plan, and move the
plan as each card is approved.
