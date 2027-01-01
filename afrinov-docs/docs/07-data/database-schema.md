<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-07-002</b></td>
<td align="center"><b><i>Database Schema</i></b><br><i>Data Architecture</i></td>
<td align="center"><sub>Last updated</sub><br><b>01/01/2027</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-07-002 updated=2027-01-01 by="Sbonakaliso Ngcobo" body=0c58d22fd1fa -->

# Database Schema

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 4e6d76f, 2026-10-09; the ADR-048 tables and pack columns at migration 20260101000075, 2026-12-01; the Project Control section (ADR-060) at migration 20260101000090, 2026-12-03; job cards (ADR-073, migrations 100 to 104) against 03c6d0a, 2026-12-11; work joining today's job cards against PR #243, 2026-12-14; only a manager gives out work (ADR-074, migration 105) against PR #244, 2026-12-14; who sees whom (ADR-074, migrations 107 and 108) against PR #249, 2026-12-14; migration 109 against PR #251, 2026-12-14; quality control (ADR-061 to ADR-072, migrations to 99) against PR #233, 2026-12-06, and ADR-075 to ADR-077 (migrations 110 to 114) against PR #237, 2026-12-09; signing an order someone changed (ADR-096, migration 128) against PR #282, 2026-12-31; quoted prices and order lines (ADR-098, migration 129) against PR #287, 2027-01-01; the order of an order's lines (migration 130) against PR #289, 2027-01-01; one delivery date per order (ADR-099) against branch `feature/po-one-delivery-date`, 2027-01-01

PostgreSQL 16, defined in `afrinov-platform/apps/backend/prisma/schema.prisma`
and created by the SQL migrations in `prisma/migrations/` (history in
`migration-strategy.md`). Table names are the `@@map` names below.
Quantities and money are `DECIMAL(18,4)`.

## Identity & access
| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `users` (User) | id, email, name, password_hash, active, phone | email unique; `active` default true; phone nullable, printed on the quality plans they sign (ADR-061), CHECK 1 to 30 characters when present |
| `client_project_access` (ClientProjectAccess) | user_id, project_number, granted by and at | ADR-061; the projects a client's person sees and signs for; key (user_id, project_number); user and project FKs cascade |
| `roles` (Role) | id, name (enum RoleName), description | name unique |
| `permissions` (Permission) | id, code (`action:resource`), description | code unique |
| `user_roles` (UserRole) | user_id, role_id | composite PK; cascade on delete |
| `role_permissions` (RolePermission) | role_id, permission_id | composite PK; cascade on delete |

`RoleName`: ADMIN, STORE_CONTROLLER, PROCUREMENT, APPROVER, TECHNICIAN, VIEWER, PROCUREMENT_MANAGER, DIRECTOR, CEO, WORKSHOP_MANAGER, SALES, QUALITY_ENGINEER, TIMEKEEPER (ADR-060, migration 88), HR (ADR-073, migration 100), SUPERVISOR (ADR-074, migration 107), CLIENT (ADR-061, migration 91).

## Master data
| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `materials` (Material) | id, sku, name, description, category, unit_of_measure, required_stock (default 0), unit_cost (nullable), active, track_use (default false, ADR-026), pack_size and pack_label (nullable, ADR-048) | sku unique; indexes on category, active; a pack is both or neither, its size above 0 and its label not blank (`materials_pack_size_positive`, `materials_pack_size_with_label`, `materials_pack_label_not_blank`) |
| `material_codes` (MaterialCode) | id, material_id, code, name_as_written, source, import_id, created_at | an item's earlier codes, from the workbook (ADR-048); unique (material_id, code); index on code; FK material (cascade); code not blank |
| `location_aliases` (LocationAlias) | id, alias, location_id, source, import_id, created_at | a spelling of a place and the location it means (ADR-048); alias unique; index on location_id; FK location (cascade); alias not blank |
| `locations` (Location) | id, name, code, type, active, address, description, contact_person, contact_phone, contact_email, notes, created_by_id, updated_by_id | name unique; code unique; indexes on type, active |
| `racks` (Rack) | id, code, name, description, location_id, project_number, capacity, status, notes | code unique; optional FKs to location and project; indexes on location_id, project_number, status |
| `suppliers` (Supplier) | id, name, contact_name, contact_email, contact_phone, notes, active | case-insensitive unique name via citext index `suppliers_name_ci_key`; plain index on name |
| `projects` (Project) | project_number (PK), name, code, status (text, default PLANNING), manager_id, client, start_date, end_date, notes, description, active | code unique; optional FK manager → users; indexes on status, active |
| `recipients` (Recipient) | id, name, type, notes, active | unique on `lower(btrim(name))` (`recipients_name_ci_key`); indexes on type, active |

Enums: `MaterialCategory` FASTENERS_SLUGS_INSULATION, TOOLING_PPE_ELECTRICAL,
PROJECT_MATERIAL, CONSUMABLES, TOOLS · `LocationType` RACK, STOREROOM,
SHOP_FLOOR_AREA, CONTAINER, OFF_SITE · `RackStatus` ACTIVE, INACTIVE, FULL ·
`RecipientType` WORKER, MACHINE, SITE, CONTRACTOR. Project status values
(PLANNING, ACTIVE, ON_HOLD, COMPLETED, CANCELLED) are checked by the database
(`projects_status_check`, migration `20260101000057_project_status_decides`;
TD-024 resolved; checked against the code at `f659e5d`, 2026-11-26).

## Procurement
| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `purchase_orders` (PurchaseOrder) | id, number, supplier_id, status, notes, created_by_id, expected_delivery_date, approved_*, delivered_*, cancelled_*, closed_*, returned_at, returned_by_id and return_reason (sent back, ADR-095), changed_by_ids (who changed its money or signed terms since it was last approved, ADR-096), shipped_*/tracking_number/carrier/shipment_notes (kept, no longer written) | number unique; indexes on status, supplier_id |
| `purchase_order_signatures` (PurchaseOrderSignature) | id, purchase_order_id, step (MANAGER, DIRECTOR), signed_by_id, signed_at, stand_in | unique on purchase_order_id and step; cascade on PO delete; `purchase_orders.exchange_rate` holds the rate locked at submission (ADR-030) |
| `purchase_order_lines` | id, purchase_order_id, line_no (1, 2, 3, … as entered; the No. on the printed order; migration 130. Orders raised before it took their RFQ's order, or else the order they were stored in, as the order they were entered in was never kept), material_id, ordered_qty, received_qty (default 0), unit_price (the supplier's list price excl. VAT, nullable), discount_percent (default 0, 4 decimals), delivery_date (nullable; no longer written: an order has one date, its expected_delivery_date, and only orders from before ADR-099 still hold one) | cascade on PO delete; unique (purchase_order_id, line_no) |
| `rfq_quote_prices` (RfqQuotePrice) | rfq_supplier_id, rfq_line_id, unit_price (the supplier's list price excl. VAT), discount_percent (default 0, 4 decimals; ADR-098, migration 129) | composite PK (rfq_supplier_id, rfq_line_id); index on rfq_line_id; CHECK discount_percent from 0 to 100; cascade on delete of the supplier asked or the RFQ line |
| `goods_receipts` (GoodsReceipt) | id, number, purchase_order_id (nullable), supplier_id, delivery_ref, status, received_by_id, received_at | number unique; indexes on status, purchase_order_id |
| `goods_receipt_lines` | id, goods_receipt_id, material_id, location_id, quantity, purchase_order_line_id (no FK), over_delivery_reason, transaction_id (the RECEIPT it posted) | cascade on receipt delete |
| `supplier_returns` (SupplierReturn, ADR-040) | id, goods_receipt_line_id, quantity, reason, supplier_reference, transaction_id (the RETURN_TO_SUPPLIER), actor_id, created_at | transaction_id unique; quantity > 0 |

`PurchaseOrderStatus`: DRAFT, PENDING_APPROVAL, APPROVED, PARTIALLY_RECEIVED,
RECEIVED, CLOSED, CANCELLED · `GoodsReceiptStatus`: DRAFT, SUBMITTED, POSTED
(DRAFT is never produced by current code).

## Sales requests for quotation
How Sales prices one piece of equipment for the client, the "Costing: Sales Rep." step of the RFQ Process Flow: the production labour, each role's hours at its selling rate, plus the material, which is one supplier's whole quote on each of the project's Procurement RFQs Sales picks (the one Procurement recommends unless Sales picks another), with the job's markup on the whole. Delivery is priced on its own. Nothing goes to a supplier. Apart from Procurement's RFQs, because buyers and the store must not see the price or the margin. `SalesRfqStatus`: DRAFT, PENDING_APPROVAL, APPROVED, CANCELLED. The Director approves a submitted one, or sends it back to DRAFT with a reason; nobody approves one they raised or submitted.

| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `sales_rfqs` (SalesRfq) | number, quote_reference, status, project_number, description, notes, quote_notes, markup_percent, delivery_price, vat_rate, client_name, client_address, contact_name, client_reference, payment_terms, validity, delivery_duration, delivery_terms, signer_phone, signer_email, issued_at, closing_date, created/submitted/approved/returned/cancelled by and at, return_reason, cancellation_reason | number unique, in one sequence per project with Procurement's RFQs; quote_reference unique, AFRI-02A-<project>-04-<n>, given on approval; vat_rate fixed on submission; quote_notes printed on the quotation under the company's Notes, one per line (notes are remarks, not printed) |
| `sales_rfq_equipment_lines` (SalesRfqEquipmentLine) | sales_rfq_id, line_no, equipment, details, quantity, markup_percent | (sales_rfq_id, line_no) unique; one row per line of the quotation, at least one per Sales RFQ; details printed under it, one per line; quantity a whole number, the line's costs being for one unit, 0 for a line priced for the client to see but not charged (printed "R -"; at least one line charged to submit); markup_percent its own markup, null to take the job's (`sales_rfqs.markup_percent`), every line needing one or the other to submit; cascade on delete |
| `sales_rfq_labour_lines` (SalesRfqLabourLine) | sales_rfq_id, equipment_line_id, line_no, labour_rate_id, role, hours, hourly_rate | (sales_rfq_id, line_no) unique, numbered through the Sales RFQ; the role and rate as they were when the line was saved; cascade on delete of the Sales RFQ or its equipment line |
| `sales_rfq_materials` (SalesRfqMaterial) | sales_rfq_id, rfq_id, equipment_line_id, supplier_id, quote_total, currency, amount | composite PK (sales_rfq_id, rfq_id): one quote per Procurement RFQ, on one equipment line; quote_total in the quote's currency and amount in rand at the Settings exchange rate, both excl. VAT, refreshed on save and fixed on submission |
| `sales_rfq_other_costs` (SalesRfqOtherCost) | sales_rfq_id, equipment_line_id, line_no, description, quantity, unit_cost | (sales_rfq_id, line_no) unique, numbered through the Sales RFQ; accommodation, LOA, travel or hire on a line, for one unit, in rand excl. VAT, before markup; cascade on delete |
| `sales_rfq_material_allowances` (SalesRfqMaterialAllowance) | sales_rfq_id, equipment_line_id, line_no, description, amount | (sales_rfq_id, line_no) unique, numbered through the Sales RFQ; material Sales estimates on a line before any supplier has quoted (AFRI-0413's anticipated spares), for one unit, in rand excl. VAT, before markup; counted as material, shown as an estimate; cascade on delete |
| `labour_rates` (LabourRate) | role, hourly_rate, active | role unique; the Manpower Rate list's selling rates, kept by the Workshop Manager; made inactive rather than deleted |

Procurement recommends a quote for costing on its RFQ: `rfqs.recommended_supplier_id`, `recommended_at`, `recommended_by_id`. It is not an award and raises no order; it changes only while the RFQ is sent, and is cleared when that supplier declines.

The migration `20260101000055_sales_rfq_costing` refuses to run while any supplier price or quotation PDF is recorded on a Sales RFQ, rather than drop it: those rows are exported and deleted first. A Sales RFQ that was sent becomes a draft.

The migration `20260101000058_sales_rfq_equipment_lines` gives every Sales RFQ one equipment line, quantity 1, named as its equipment was, and moves its labour and quotes onto it; `sales_rfqs.equipment` is then dropped. One line of quantity 1 with no other costs adds up exactly as before (`sales-costing.ts`), so no approved price moves.

The migration `20260101000062_sales_rfq_material_allowances` adds `sales_rfq_material_allowances`; nothing existing changes.

The migration `20260101000061_sales_rfq_line_markup` adds `sales_rfq_equipment_lines.markup_percent`, null on every line kept so far, so each takes the job's markup and no price moves.

The migration `20260101000060_quotation_notes` adds `sales_rfqs.quote_notes`. An equipment line of quantity 0 needs no migration: the column already takes any whole number, and the service now allows 0.

## Quality Control
A project's Quality Control Plan (ADR-049), printed as AFRI-02A-<job>-06-05-02. `QualityPlanStatus`: DRAFT, APPROVED, SUPERSEDED; `QualityCheck`: H, W, R, V, S, C (Hold, Witness, Review, Verify, Surveillance, Certificate). Drafted from the template in `quality/qcp-template.ts`, approved by the Workshop Manager or the Director (ADR-055), changed only by a new revision that supersedes the plan in force when approved. Each step's columns of the plan in force are cleared in the system, by role (`quality_plan_sign_offs`, ADR-061, superseding ADR-056's paper signing and uploaded scan).

| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `quality_plans` (QualityPlan) | project_number, revision, status, client_order_number, item, quantity, drawing_number, drawing_revision, revision_note, created_by, approved_by and at, sent_back_note, sent_back_by and at (the latest send-back of a draft, ADR-055) | (project_number, revision) unique, revision 0 up; at most one DRAFT and one APPROVED per project (partial unique indexes `quality_plans_one_draft_key`, `quality_plans_one_approved_key`); CHECKs: a draft has no approval, an approved or superseded plan has its approval time; a send-back has its note and time together; project FK restrict |
| `quality_plan_sign_offs` (QualityPlanSignOff) | step_id, party (`QualityParty`: A, B, C), signed by and at, remark (optional, 1–500 characters, ADR-066, migration 98) | ADR-061 (replaces ADR-056's `quality_plan_signed_copies`, dropped by migration 92); a step's column cleared, by role; one per step and column (unique); step FK cascade, signer FK restrict |
| `quality_records` (QualityRecord) | project_number, kind (NCR, CONCESSION, TECHNICAL_QUERY, COC, DOCUMENT, INSPECTION_REPORT (ADR-054), INSPECTION_REQUEST (ADR-063), CYLINDER_TEST (ADR-065)), number, status, title, step_id, section, document_revision, fields (JSON, by kind: a concession's supplier and description too, ADR-058; an inspection report's parts with each part's disposition and NCR reference once closed, ADR-059, and each row's reading, judgement and result with the signatures (Created, Reviewed, Approved), ADR-064; an inspection report OPEN, PENDING once submitted (migration 95), then CLOSED), created by and at | ADR-051; index_item_key the data pack index item it is filed under (ADR-053); number unique (NCR-<job>-001, CR-, TQ-, DOC-, AFRI-COC-<job>, AFRI-02A-<job>-06-05-07-01 for an inspection report, OPEN, PENDING or CLOSED; HCT-<job>-001 for a hydraulic cylinder test, its sheets per cylinder in its fields, OPEN, PENDING once submitted, CLOSED on its signed release (migration 97); RFI-<job>-001 for a request for inspection, OPEN until its report is closed, then CLOSED); inspection_request_id: the request a report was prepared from (FK restrict, only on an inspection report or a cylinder test, one of each kind not withdrawn per request by the partial unique index on (inspection_request_id, kind), migration 97; the request of the report's own project by constraint trigger, migration 94); CHECKs: each kind to its own statuses (any may be WITHDRAWN), a section only and always on a document; a concession's approvals, row by row, and any rejection are kept in its fields (`approvals`, `rejection`, ADR-062); step FK set null, and the step on a plan of the record's own project (constraint trigger, migration 87); project FK restrict |
| `quality_record_events` (QualityRecordEvent) | record_id, action, actor_id, at, note, data | each step of a record as it stood; only added; cascade on delete of the record |
| `quality_files` (QualityFile) | record_id, file_name, content_type, size, data (bytes), signed_copy (the signed scan of a COC or inspection report printed from the system, ADR-054), uploaded by and at | CHECKs: size 1 byte to 10 MB, type PDF, JPEG or PNG (read from the first bytes); cascade on delete of the record |
| `data_pack_index_template_items` (DataPackIndexTemplateItem) | position, name, fixed (INDEX, QCP), default_section, default_kinds, updated by and at | ADR-053; position unique; seeded with AFRI-1404's index |
| `data_pack_indexes` (DataPackIndex) | project_number, revision, status (DRAFT, SIGNED, SUPERSEDED), items (JSON: key, name, fixed, applicable, default section and kinds), signed file name, type, size, data, uploaded by and at | ADR-053; (project_number, revision) unique; one DRAFT and one SIGNED per project (partial unique indexes); CHECK: a draft has no signed copy; a signed or superseded index has either its uploaded signed copy (PDF, JPEG or PNG up to 10 MB) or none, when it was signed off in the system (migration 99, ADR-071); sent_back_note, sent_back_by and at, the latest send-back of a draft (note 1–1000 characters, note and time together) |
| `data_pack_index_sign_offs` (DataPackIndexSignOff) | index_id, party (QUALITY, WORKSHOP), signed by, signer_name, signer_role, remark (optional, 1–500 characters), items_hash (sha256 of the items signed), signed_at | ADR-071, migration 99; one per index and party (unique); CHECK: Quality by a Quality Engineer, the Workshop by the Workshop Manager or the Director. Since ADR-077 only QUALITY is written, and it signs the index; WORKSHOP rows are those given before (migration 113 signed the drafts Quality had signed off); index FK cascade, signer FK restrict |
| `data_packs` (DataPack) | project_number, plan_id, index_id (ADR-053), version, status (DRAFT, APPROVED, SUPERSEDED), sections (JSON index), gaps (JSON), page_count, size, data (the PDF), generated by and at, approved by and at | ADR-052; (project_number, version) unique; one APPROVED per project (partial unique index); CHECKs: version, pages and size positive, a draft has no approval and an approved or superseded pack has its time; plan FK restrict; plan and index of the pack's own project (constraint trigger, migration 87) |
| `quality_plan_steps` (QualityPlanStep) | plan_id, stage_no, stage_name, position, description, verification_document, data_book, workshop_check, quality_check, client_check, remarks | (plan_id, stage_no, position) unique, numbered from 1; the step is shown as "<stage_no>.<position>"; workshop/quality/client check = columns A, B, C of the QCP; cascade on delete |
| `quality_step_send_backs` (QualityStepSendBack) | step_id, note (1–1000 characters), sent by and at, and the column A sign-off it took back: signed by, signed_at, signed_remark | ADR-075, migration 112; a step of the plan in force sent back to the workshop by the Quality Engineer; CHECK: signed before sent; only added: a trigger refuses an update, a delete while its step exists (migration 112) and a TRUNCATE (migration 114); step FK cascade, sender and signer FK restrict |

## Project Control
ADR-060 (migrations 88, 89 and 90; 89 and 90 have tested rollbacks, 88 none, as Postgres can't remove an enum value). `TimesheetStatus`: DRAFT, SUBMITTED, RETURNED, APPROVED; `TimesheetEventKind`: RECORDED, CHANGED, SUBMITTED, RETURNED, APPROVED, REOPENED. Also added: `recipients.labour_rate_id` (a person's trade, FK restrict), `project_schedules.at_risk_reason`, `at_risk_at`, `at_risk_by_id`, and the role value `TIMEKEEPER`. The CHECK on the at-risk columns holds the reason and its time together, all or none; `at_risk_by_id` is set by the service with them, and is cleared only if that user is deleted (FK set null), so the CHECK requires it to be empty when the flag is, not present when it is set.

| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `project_budgets` (ProjectBudget) | project_number, sales_rfq_id (unique), client_order_ref, labour_cost, material_cost, other_cost, delivery_cost, revenue_ex_vat, accepted by and at, superseded by, at and reason | One current per project (partial unique index `project_budgets_one_current_key` on superseded_at IS NULL); CHECKs: amounts ≥ 0, superseded fields all or none with a reason that is not null or blank (migration 90); project and Sales RFQ FK restrict |
| `project_budget_labour` (ProjectBudgetLabour) | budget_id, labour_rate_id, role, hours, cost | (budget_id, labour_rate_id) unique; hours = Σ hours × line quantity; cascade with the budget |
| `project_step_crew` (ProjectStepCrew) | step_id, recipient_id, planned_hours | (step_id, recipient_id) unique; CHECK planned_hours > 0; cascade with the step, recipient FK restrict |
| `work_activities` (WorkActivity) | name (unique), active | Time not on a project; five seeded; name unique whatever its case (`work_activities_name_ci_key` on lower(btrim(name)), migration 90); made inactive, never deleted, and not renamed once on a recorded day |
| `timesheets` (Timesheet) | recipient_id, work_date, status, clock_in, clock_out, note, recorded/submitted/decided by and at, return_reason, rules (JSON, at approval) | (recipient_id, work_date) unique; CHECKs: clock-out after clock-in within 24 h, a submitted or approved day has its clock-out, a returned one its reason, not null or blank (migration 90) |
| `time_entries` (TimeEntry) | timesheet_id, starts_at, ends_at, minutes, step_id or activity_id, note, ordinary/weekday_overtime/saturday/sunday/holiday minutes, labour_rate_id, hourly_rate, cost | CHECKs: a step or an activity, not both; minutes = the times, whole minutes, within 24 h; the five categories add up to the minutes; money ≥ 0. Step and activity FK restrict; index (step_id, starts_at) |
| `timesheet_events` (TimesheetEvent) | timesheet_id, seq, kind, actor_id, at, from_status, to_status, reason, snapshot (JSON) | (timesheet_id, seq) unique, seq ≥ 1; only added. A draft never submitted can be discarded: its events go with it (cascade), and its last state, without rates or costs, is kept in the audit log (`TIMESHEET_DISCARD`) |
| `project_step_links` (ProjectStepLink, ADR-073, migration 101) | step_id, after_id | the step starts after the other finishes; the service refuses a circle. `project_steps` gains phase and order_id, `project_step_crew` hours_per_day and left_minutes |
| `clock_times` (ClockTime, ADR-073, migration 101) | recipient_id, work_date, clock_in, clock_out, loaded_by_id (who loaded it) | one a person a day; no clock_out counts as zero |
| `job_cards` (JobCard, ADR-073) | recipient_id, work_date, status (OPEN, SUBMITTED, RETURNED, APPROVED, CLOSED), day_minutes, day_off (migration 102), issued_at, due_at, late_reason (migration 106) | one a person a day; day_off: for work given out on a weekend or other closed day (ADR-074; before it, started by its person) |
| `day_off_work` (DayOffWork, ADR-074, migration 105) | step_id, recipient_id, work_date, minutes, set_by_id, updated_at | unique together: step, person, day; CHECK `day_off_work_minutes_check`: above 0, at most 1440; goes with its step |
| `job_card_lines` (JobCardLine, ADR-073) | card_id, position, step_id or activity_id, added (migration 102), planned_minutes, worked_minutes, outcome (FINISHED, MORE_NEEDED, NOT_STARTED), left_minutes, reason | planned work is fixed once on the card, and work planned that day is added until it is sent or passes due_at, to a day_off card only from `day_off_work`; added: put on by its person, before ADR-074; CHECK: a step or an activity, never both; at most one line per step or activity on a card |
| `absences` (Absence, ADR-073, migration 102) | recipient_id, work_date, kind (LEAVE, SICK, ABSENT), marked_by_id | one a person a day; marked by HR, so no card goes out |
| `clocking_people` (ClockingPerson, ADR-073, migration 103) | person_no, name, recipient_id, set_by_id | (person_no, name) unique; who someone in the clocking file is here, null when left out |

Migration 104 adds no table: it inserts the two lunch settings, `projects.lunchFrom` and `projects.lunchMinutes`.
Migration 106 adds `job_cards.late_reason`, optional text, and the setting `projects.jobCardCutOff`, starting at 24:00.
Migration 107 adds the role name SUPERVISOR, and migration 108 the permission `view:workload`, the role and their grants (ADR-074); neither adds a table. 107 has no rollback; 108's deletes the Supervisor role and takes it off whoever holds it, so give them another role first.
Migration 109 adds no table: it inserts the setting `projects.weekDays`, `all` or `working`, starting at `all`.

## Inventory ledger
| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `inventory_transactions` (InventoryTransaction) | id, material_id, location_id, type, quantity (signed), reference_type, reference_id, recipient_id, reason_code, reason_note, project_number, actor_id, posted_at, paired_with_id, reverses_id | `paired_with_id` unique (transfer legs); `reverses_id` unique (a row can be reversed once); FKs to material, location, actor (users), project, recipient, paired and reversed rows; indexes on (material_id, location_id, posted_at), (reference_type, reference_id), posted_at, type, recipient_id |
| `inventory_balances` (InventoryBalance) | material_id, location_id, quantity, updated_at | composite PK; index on location_id. The schema declares FKs to materials and locations but no migration creates them (TD-005) |

`InventoryTransactionType`: RECEIPT, RETURN_TO_SUPPLIER, ISSUE, TRANSFER_OUT,
TRANSFER_IN, ADJUSTMENT, RETURN, LOAN, LOAN_RETURN · `AdjustmentReasonCode`: COUNT_VARIANCE, DAMAGE, LOSS,
SCRAP, OTHER.

`consumable_outcomes` (ConsumableOutcome, ADR-026): id, issue_transaction_id,
outcome (`ConsumableOutcomeKind` USED_UP, BROKEN), quantity, note,
withdraws_id, return_transaction_id, actor_id, created_at. `withdraws_id`
unique (an outcome is withdrawn once); `return_transaction_id` is the RETURN
booked in the same counter visit, if any, which shows it on Movements; FKs to
the issue, the return, the actor and the withdrawn outcome; indexes on
issue_transaction_id, return_transaction_id and created_at. Added to only; it
holds no stock.

`month_closes` (MonthClose, ADR-041): month (YYYY-MM, primary key, CHECK on
the format), closed_at, closed_by_id, report (the stock report as it stood,
JSON). `month_close_prices` (MonthClosePrice): month, material_id, unit_cost
(null when the item had none); primary key on both; cascade on its close's
delete. A closed month's report and the value of stock used in it come from
these; reopening deletes the row.

`tool_repairs` (ToolRepair, ADR-040): id, material_id, location_id, quantity,
return_id (the damaged LOAN_RETURN), note, reported_by_id, reported_at,
resolution (REPAIRED, WRITTEN_OFF), resolution_note, resolved_by_id,
resolved_at, transaction_id (the write-off). A CHECK keeps resolution and
resolved_at together. An open row holds that quantity back from check-out; it
holds no stock.

`material_status_changes` (MaterialStatusChange, ADR-033): id, material_id,
active (the status it changed to), reason_code (`MaterialStatusReason`
OBSOLETE, SUPERSEDED, SUPPLIER_DISCONTINUED, CREATED_IN_ERROR, BACK_IN_USE,
STOCK_CAME_BACK, DEACTIVATED_IN_ERROR, OTHER), note, actor_id, created_at. FKs
to the material and the actor; indexes on (material_id, created_at) and
created_at. reason_code is null only on changes copied from the audit log. Added
to only; it holds no stock, so it is never in a ledger sum.

`receipt_confirmations` (ReceiptConfirmation, ADR-034): id, slip_id (the
issue's or tool loan's issue_id), slip_kind (`ReceiptSlipKind` ISSUE, LOAN),
method (`ReceiptMethod` PIN, SIGNATURE, PAPER, NONE, and APPROVAL for a
project slip the Workshop Manager approved, ADR-043), signer_id (the recipient
who confirmed, or who collected for a machine or site; none on APPROVAL), reason
(`ReceiptSkipReason` LEFT, CANNOT, NO_SCREEN, DISPUTED, OTHER; NONE only), note,
lines_fingerprint (SHA-256 of the slip's unreversed lines when confirmed),
captured_by_id, confirmed_at, image_removed_at. A partial unique index allows one
row that is not NONE per slip; CHECKs make a confirmation name its signer and
fingerprint and a NONE row its reason and no signer. FKs to the signer and the
user who captured it; indexes on slip_id and confirmed_at. Added to only; it holds
no stock. `receipt_images` holds a confirmation's signature or photo (content
type, size, bytes), removed on its own when its time is up.
`recipients` gained pin_hash (bcrypt, never returned), pin_set_at,
pin_failed_tries and pin_locked_at.

`issue_requests` (IssueRequest, ADR-043): id, project_number, recipient_id, note,
status (`IssueRequestStatus` PENDING, APPROVED, REJECTED, CANCELLED),
requested_by_id, requested_at, decided_by_id, decided_at, decision_note,
stand_in (the Director decided in the Workshop Manager's place), issue_id (the
slip approving posted, unique). CHECKs: decided_at is set exactly when it is no
longer PENDING, and issue_id exactly when APPROVED. FKs to the project,
recipient and both users; indexes on (status, requested_at) and (project_number,
status). `issue_request_lines`: id, request_id (cascade), line_no (unique per
request), material_id, location_id, quantity (> 0), approved_quantity (set on
approval, 0 to quantity). Every line takes stock held for the request's
project. Nothing here is a ledger row: approving posts the ISSUE.

`reference_type` values written by the code: `GoodsReceipt` (receipts),
`PurchaseOrder` (receive-all on an order), `Project` (issues with a
project), `Return` (returns; `reference_id` = the issue), `StockCount`,
`InitialStock` (stock-item onboarding), `OpeningBalance` (workbook import).
It is a polymorphic text pair, not a foreign key.

## Settings and audit
| Table (model) | Key columns | Constraints and notes |
|---|---|---|
| `data_exceptions` (DataException) | id, kind, status (default OPEN), material_id, location_id, sheet, row, product_id, item_name, detail, source, import_id, created_at, resolved_at, resolved_by_id, resolution_note | a default the import applied, kept until confirmed or fixed (ADR-048); status OPEN, CONFIRMED or FIXED (`data_exceptions_status_check`), with resolved_at exactly when not OPEN (`data_exceptions_resolved_when_closed`); indexes on status, material_id, import_id; FKs to material, location and resolver set null |
| `settings` (Setting) | key (PK), value (JSON), type, category, description, is_editable, enum_options, updated_by_id | index on category |
| `audit_log_entries` (AuditLogEntry) | id, actor_id (no FK), action, entity_type, entity_id, before, after (JSON), created_at | indexes on (entity_type, entity_id), created_at |

## Evidence
- `afrinov-platform/apps/backend/prisma/schema.prisma:19-531`
- `afrinov-platform/apps/backend/prisma/migrations/20260101000002_supplier_name_uniqueness/migration.sql:16`
- `afrinov-platform/apps/backend/prisma/migrations/20260101000005_recipients/migration.sql:24`
- `afrinov-platform/apps/backend/src/modules/operations/project.service.ts:14-20`
- `afrinov-platform/apps/backend/src/modules/inventory/stock-count.service.ts:17`, `afrinov-platform/apps/backend/src/modules/migration/opening-balance.service.ts:19`, `afrinov-platform/apps/backend/src/modules/inventory/stock-item.service.ts:117` — reference types
