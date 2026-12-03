<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-04-010</b></td>
<td align="center"><b><i>Process: Quality Control of a Project</i></b><br><i>Business Process</i></td>
<td align="center"><sub>Last updated</sub><br><b>03/12/2026</b><br><sub>by Ntokozo Maselala</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-04-010 updated=2026-12-03 by="Ntokozo Maselala" body=7812fcdaad21 -->

# Process: Quality Control of a Project

**Status:** IN REVIEW · **Owner:** Product/Engineering · **Last verified against code:** 6bcf296, 2026-12-02; the client-order fallback to the budget against 03de161 (PR #235), 2026-12-03

Each project's quality file, kept in the platform instead of OneDrive's
`05 - Quality` folders: the Quality Control Plan (QCP) that says what is
checked at each step of the job, the records that prove each step, and the
data pack the client receives at the end. The forms that are signed are
printed from the system, signed and stamped on paper, and their scans
uploaded. Nothing here moves stock. Decisions: ADR-049 to ADR-059; the plan
and its status: the
[Quality Control Roadmap](../13-project-management/roadmaps/quality-control-roadmap.md).

## Who takes part

| Role | What they do |
|---|---|
| Quality Engineer (`QUALITY_ENGINEER`: `view:quality`, `manage:quality`) | Drafts and revises plans; uploads the signed plan; raises every kind of record and issues the COC; closes NCRs, inspection reports and technical queries, records a concession's outcome; drafts, prints and signs the data pack index; generates and approves the data pack |
| Workshop Manager (`view:quality`, `contribute:quality`) | Drafts and edits plans too; approves a plan or sends it back; raises records (not the COC) and records an NCR's corrective action |
| Director | Sees quality (`view:quality`); approves or sends back a plan, standing in for the Workshop Manager |
| CEO | Sees quality (`view:quality`) |
| The project's manager | Sees the project's plan, records and pack from the project page, without `view:quality` |
| Admin | Holds `manage:quality` and `contribute:quality`; approves a plan only by also holding the Workshop Manager or Director role (ADR-055) |
| Workshop supervisor, client | Sign the printed plan on paper (columns A and C); they don't sign in |

## Inputs
A project (`AFRI-####`) with its client order, the item to be made and its
drawing. A COC needs an approved plan.

## Steps

### 1. The plan
1. **Draft** (`POST /projects/:projectNumber/quality-plans`, **New plan** on
   Quality Control, or **Draft from template** on a project's Quality plan
   page): the Quality Engineer or
   the Workshop Manager gives the item, quantity, client order and drawing
   (left blank, the client order is taken from the project's current budget,
   where Sales typed it when the client ordered, ADR-060, D11);
   the plan is drafted from the current template (`quality/qcp-template.ts`,
   from AFRI-02A-1438) and opens in Edit.
2. **Edit the draft** (`PATCH /quality-plans/:id`): the header, the stages and
   their steps, each step's verification document, whether it goes in the
   data book, and how the Workshop (A), Quality (B) and the client (C) take
   part: H (Hold), W (Witness), R (Review), V (Verify), S (Surveillance) or
   C (Certificate). A draft may be discarded (`DELETE /quality-plans/:id`).
3. **Approve or send back** (`POST /quality-plans/:id/approve`, `/send-back`
   with a note): the Workshop Manager, or the Director standing in. A plan
   can't be approved while a step says nothing about how Workshop or Quality
   takes part. A note sent back shows on the draft until it changes. Plans to
   approve, and plans sent back, are on **Quality → Approvals**.
4. **Print and sign on paper** (`GET /quality-plans/:id/print`): the plan in
   force prints in Afrinov's paper layout and is signed step by step, by the
   Workshop supervisor (A), the Quality Engineer (B) and the client (C), as the
   work goes. The system keeps no sign-offs and no hold points (ADR-056).
5. **Upload the signed copy** (`POST /quality-plans/:id/signed-copy`): once
   every step is signed and the plan stamped, the Quality Engineer uploads the
   scan (PDF, JPEG or PNG, up to 10 MB); a wrong scan is replaced.
6. **Revise** (`POST /quality-plans/:id/revisions`, with a reason): an approved
   plan is never edited. A revision is a draft beside the plan in force, and
   supersedes it once approved; the records follow their steps (same stage and
   description, in order).

### 2. The records
1. **Raise** (`POST /projects/:projectNumber/quality-records`, New record):
   the Quality Engineer or the Workshop Manager chooses the kind, fills its
   paper form's fields, the QCP step it concerns and the index item it is
   filed under, and adds files. Numbers run per project and kind
   (NCR-1438-001, CR-, TQ-, DOC-; AFRI-COC-1438; an inspection report
   AFRI-02A-1438-06-05-07-01).
2. **Move it on** (`POST /quality-records/:id/actions`):
   - **NCR** (FORM-NCR-001): OPEN; the corrective action recorded by Quality
     or the workshop (CORRECTED); CLOSED by the Quality Engineer only when the
     action is effective and the originator satisfied, otherwise back to OPEN.
   - **Concession** (FORM-AFRI-QAS-003): PENDING; printed, signed on paper by
     two Quality Engineers, the signed copy uploaded, then recorded APPROVED or
     REJECTED by the Quality Engineer from that copy (ADR-058).
   - **Technical query** (FORM-AFRI-PRJ-009): answered and closed by the
     Quality Engineer.
   - **Certificate of Conformance**: ISSUED by the Quality Engineer against
     the approved plan, printed on its paper layout, signed, stamped and its
     scan uploaded (ADR-054).
   - **Document**: FILED, with its section (drawing, material certificate,
     welding, NDE, inspection, stress relief, test, client signed, picture,
     other) and revision.
   - **Dimensional Inspection Report**: Quality enters the drawing, the parts
     (rows A to L to start, removable) and the features to measure; the sheet
     prints for the floor, is measured and signed on paper, its scan uploaded,
     and the Quality Engineer closes it with each part's disposition and NCR
     number (ADR-059).
   - Any record may be **withdrawn** with a reason: by whoever raised it while
     it is open, by the Quality Engineer at any time.
3. **Files** (`POST /quality-records/:id/files`, `/signed-copy`): PDF, JPEG or
   PNG up to 10 MB, recognised by their first bytes; a record's files are
   kept once it is closed. A concession or inspection report isn't edited once
   its signed copy is in.

Records waiting for a decision are on **Quality → Approvals** for the Quality
Engineer.

### 3. The data pack index
1. **Draft** (`POST /projects/:projectNumber/data-pack-index`): copied from
   the built-in default (AFRI-1404's items, migration 82; not edited in the
   app, ADR-057).
2. **Edit for the job** (`PATCH /data-pack-indexes/:id`, its own page): items
   added, renamed, reordered, marked applicable or not, and what each takes by
   default (a document section or a form kind).
3. **Print, sign and upload** (`GET /data-pack-indexes/:id/print`,
   `POST /data-pack-indexes/:id/signed-copy`): printed on Afrinov's index form
   (`AFRI-02A-<job>-06-05-01`), signed by the Workshop and Quality, stamped; the
   uploaded scan signs it and is the pack's index page. A change after signing
   is a revision (`POST /data-pack-indexes/:id/revisions`).
4. **File records under it** (`PATCH /quality-records/:id/index-item`): a
   record goes under the item it names, else the item whose default section
   or kind matches.

### 4. The data pack
1. **See the gaps** (`GET /projects/:projectNumber/data-pack`, the Data pack
   tab): an unsigned index or plan, an applicable item with nothing filed, a
   document with no file, a COC, concession or inspection report without its
   signed copy, an open inspection report, NCR or concession, a data book step
   with no record, a record filed under an item no longer applicable.
2. **Generate** (`POST /projects/:projectNumber/data-packs`): the Quality
   Engineer builds a version as one PDF: cover, the signed index, the signed
   plan (or the plan as printed while unsigned, a gap), a divider per item and
   its records (drawn pages, signed copies in place of drawn forms, filed PDFs
   and images merged), every page numbered. It may be generated with gaps, as
   a draft to check.
3. **Approve** (`POST /data-packs/:id/approve`): only the latest version,
   with no gaps then or now, built from the signed index and the plan still in
   force, with nothing changed since. Anyone who sees the plan downloads a
   version (`GET /data-packs/:id/pdf`).

### 5. Completing the project
A project is completed only with no plan still a draft, no NCR open and, once
a plan is approved, its signed copy uploaded (ADR-051, ADR-056), besides the
stock and order checks of ADR-038.

## Outputs
`quality_plans` and their steps, `quality_plan_signed_copies`,
`quality_records` with their `quality_record_events` (only added) and
`quality_files`, `data_pack_indexes`, `data_packs`; every change in the audit
log. No movement in the ledger.

## Controls
- A plan is approved only by the Workshop Manager or the Director, and an
  approved plan never changes except by an approved revision.
- One DRAFT and one APPROVED plan per project (partial unique indexes). Every
  change to a plan takes the project's row `FOR UPDATE` first.
- A record's step, and a pack's plan and index, belong to its own project,
  held by constraint triggers (migration 87).
- Each record kind's statuses are held by a CHECK; its form's fields are
  checked by kind in the service.
- A file's type is read from its first bytes, not from what the browser says.

## Evidence
- `afrinov-platform/apps/backend/src/modules/quality/quality.routes.ts`
- `afrinov-platform/apps/backend/src/modules/quality/quality-plan.service.ts`, `qcp-template.ts`, `qcp-pdf.ts`
- `afrinov-platform/apps/backend/src/modules/quality/quality-record.service.ts`, `forms-pdf.ts`
- `afrinov-platform/apps/backend/src/modules/quality/data-pack-index.service.ts`, `data-pack.service.ts`, `data-pack-pdf.ts`
- `afrinov-platform/apps/backend/prisma/migrations/20260101000076_quality_engineer_role/` to `20260101000087_quality_integrity/` (no 78 or 79)
- `afrinov-platform/apps/frontend/src/pages/Quality.tsx`, `QualityRecords.tsx`, `DataPack.tsx`, `DataPackIndex.tsx`
- `afrinov-platform/apps/backend/integration/quality-plans.real-http.test.ts`, `quality-records.real-http.test.ts`, `quality-forms.real-http.test.ts`, `data-pack-index.real-http.test.ts`, `data-packs.real-http.test.ts`
