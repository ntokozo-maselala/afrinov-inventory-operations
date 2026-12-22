<!-- afrinov:document-control: written by `npm run docs:stamp` from docs/document-control/register.json. Do not edit by hand. -->
<table>
<tr>
<td width="104" align="center"><img src="../../../../docs/document-control/assets/afrinov-logo-header.png" alt="Afrinov" width="80"><br><sub>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;</sub></td>
<td align="center"><sub>Document ID</sub><br><b>AFRI-OMS-13-019</b></td>
<td align="center"><b><i>Afrinov OMS: Quality Control Roadmap</i></b><br><i>Roadmap</i></td>
<td align="center"><sub>Last updated</sub><br><b>15/12/2026</b><br><sub>by Sbonakaliso Ngcobo</sub></td>
</tr>
</table>
<!-- /afrinov:document-control id=AFRI-OMS-13-019 updated=2026-12-15 by="Sbonakaliso Ngcobo" body=82394952fb3c -->

# Afrinov OMS: Quality Control Roadmap

Nov 26, 2026 · Sbonakaliso Ngcobo

## Summary

Seven phases that bring each project's quality file into the platform, from the paper flow in OneDrive's `05 - Quality` folders: the Quality Control Plan (QCP), its hold-point sign-offs, the records that prove each step, and the data pack the client receives. Decisions taken on 25 Nov 2026: QCP, sign-offs, records and a generated data pack in the system; a new Quality Engineer role signs column B and the Workshop Manager column A; the client does not log in, Quality uploads the copy the client signed; the current QCP layout (AFRI-02A-1438-06-05-02-QCP.xlsx) is the template. The analysis and the full design are in the **Quality Control in Afrinov OMS** Claude doc, the dated plan in the **Quality Control roadmap** Claude doc.

**Status:** Phases 1 to 5 built (ADR-049 to ADR-052) and merged to `main` on 2026-12-01 (PR #226). The process as built is [Quality Control of a Project](../../04-processes/quality-control.md). On 27 Nov 2026 the plan went to being signed on paper (ADR-056); on 1 Dec 2026 it came back into the system (ADR-061): each step is signed column by column by the Workshop Manager, the Quality Engineer and the client's person, who signs in with an account kept to their own projects, with a progress figure and the signers' initials on the print. On 12 Dec 2026 a plan may also be signed by hand, its scan uploaded by the Quality Engineer or the Workshop Manager clearing it, with the plan in the system kept as the roadmap and both in the data pack (ADR-085). On 13 Dec 2026 the Quality Engineer or the Workshop Manager invites a client's person from the plan to sign chosen column-C steps, by a link they email themselves, the platform sending no mail yet (ADR-086). Phase 6, the pilot, is with the business. Phase 0's open questions are with the business.

| Phase | What | Proposed dates | Status |
|---|---|---|---|
| 0 | Agree the design: open questions, template checked against live projects | 30 Nov – 11 Dec 2026 | Open questions with the business |
| 1 | Quality Engineer role, `view:quality` and `manage:quality`, Quality section in the menu | 7 – 15 Dec 2026 | Built |
| 2 | The QCP: template, editor, approval and revisions | 11 – 29 Jan 2027 | Built; signed in the system (ADR-061) |
| 3 | Hold points and sign-offs: rules, rejection, progress, Approvals and sign-offs | 1 – 19 Feb 2027 | Built as ADR-061: each column signed in the system by role, a client account for column C, progress. The plan alone enforces no hold point; an open Request for Inspection holds the step's Quality and client clearances until its reports close (ADR-063) |
| 4 | Records: NCR, concession, TQ and COC forms; uploads linked to steps | 22 Feb – 19 Mar 2027 | Built |
| 5 | Data pack: index, gap list, generated PDF, approval and release | 22 Mar – 9 Apr 2027 | Built |
| 6 | Pilot on two live projects alongside paper | 12 Apr – 7 May 2027 | Not started |

Go-live proposed for 10 May 2027: every new project's quality file starts in the system; projects already running finish on paper; completed projects stay in OneDrive.

## Forms and follow-ups (after phase 5, before the pilot)

Agreed on 26 Nov 2026. The data pack forms Afrinov fills on paper are printed from the system pre-filled, signed and stamped, and the scan uploaded; one print, sign and upload mechanism serves them all, built with the Index and reused after it.

| Step | What | Status |
|---|---|---|
| 5a | **Data pack index** (ADR-053): a built-in default list (AFRI-1404's index, not edited in the app since ADR-057); each project's index copied from it and edited for the job (items added, renamed, reordered, applicable or not); signed off in the system by the Quality Engineer alone (ADR-071, ADR-077; before, printed, signed by the Workshop and Quality, stamped and the scan uploaded, which a client may still ask for); a change after signing is a new revision; records filed under its items; the pack follows it, and is approved only from a signed index | Built |
| 5b | **Certificate of Conformance form**: the COC printed on its paper layout (`AFRI-02A-<job>-06-05-11`: order, certificate number, item, delivery address, drawing, quantity, Quality Representative, statement), signed and stamped, the signed copy uploaded and used in the pack in place of the drawn page. Issuing it in the system, against the approved plan, stays (ADR-054, ADR-056) | Built |
| 5c | **Dimensional Inspection Report, step 1**: Quality enters the drawing (Internal: detail drawing; External: GA drawing), the parts and their features (nominal, tolerance, instrument, instrument ID); the system prints the sheet `AFRI-02A-<job>-06-05-07-02`; the floor writes the measured sizes, disposition and NCR reference, signs (created, reviewed, approved), and the scan is uploaded under Inspection Reports; the Quality Engineer closes it with each part's disposition (ADR-054). Since ADR-059: rows A to L to start, removable; print matched to the paper; entry screen laid out as the sheet | Built |
| 5d | **Dimensional Inspection Report, step 2**: measured sizes typed in on screen, each checked against its tolerance (or marked PASS or FAIL where there is none); a reject raises an NCR with the reference filled in; signed off in the system (ADR-064). Instrument IDs are typed in, not yet linked to Tools for calibration | Built |
| 5e | **Receiving and certificates**, from the Quality Process Flow: an incoming check at Receive stock (against order and drawing, accept or reject, a reject through the supplier return, signed off by Quality and the storeman); material certificates expected, requested from the supplier through Procurement, and received against each delivery; outsourced work (painting, balancing, hardening) expecting its certificate back; both counted in the data pack's gaps | Not started |

Before and after 5b and 5c:

- **The logo:** done. The backend holds its own copy (ADR-054), on the forms, the pack cover and the index form.
- **Paper or on-screen approval, per form:** the COC is signed on paper and its signed copy uploaded; the Dimensional Inspection Report is measured and signed on screen (ADR-064); the Hydraulic Cylinder Test is entered on screen and its release signed on paper (ADR-065), now from the handwritten sheet of the floor, uploaded, with a certificate issued in the system (ADR-084); whoever clears a step may add a remark of their own (ADR-066); the pressure test takes the test picked for each item, single acting, double acting or mechanical seal, each on its own sheet (ADR-067); a Certificate of Conformance is dated, may name the part and says what it certifies, one per scope (ADR-068); a concession request is raised by the Quality Engineer (ADR-069), and a request for inspection by either the Workshop Manager or a Quality Engineer (ADR-070); the data pack index is signed off in the system by the Quality Engineer alone, with paper kept for a client who asks (ADR-071, ADR-077); the QCP (ADR-061) and the concession (ADR-062) are approved in the system, and a Request for Inspection (ADR-063) is raised in the system ahead of each inspection report. The NCR and technical query stay approved on screen.
- Other forms in AFRI-1404's folder that could follow: WPS and PQR.
- A failed pressure test is retested until it passes, every attempt kept and printed for the client (ADR-072).

## How to run phases 1 to 5

### Before release, on every database

1. Apply migrations 76 to 99 (`npx prisma migrate deploy`; there is no 78 or 79, and 88 to 90 are Project Control's). They add a role, eleven tables (twelve created; 92 drops the signed copies table 86 added), columns on records, packs and plans, three permissions (and give the Quality Engineer the existing `view:reports`), checks that keep a record's step and a pack's plan and index on their own project (87), the CLIENT role (91), the plan's sign-offs, client project access and users' telephones (92), requests for inspection (93, 94), inspection reports measured on screen (95), pressure tests (96, 97), remarks with clearances (98) and the data pack index signed in the system (99). They also grant the new permissions to existing roles and seed the default index; no existing stock, project or order record changes. Migration 82 seeds the default data pack index with AFRI-1404's items; it isn't edited in the app (ADR-057).
2. Under **Settings → Users**, give the Quality Engineers (today M. Khoza and T. Nkhuna) the **Quality Engineer** role, and the Workshop Manager the **Workshop Manager** role; add everyone's telephone. For each client who signs, add an account with the **Client** role alone and give it the client's projects.

### Rolling back

Newest first: `prisma/rollbacks/20260101000099_index_sign_offs.sql` drops the index sign-offs and send-back notes, `prisma/rollbacks/20260101000098_sign_off_remarks.sql` the clearances' remarks, `prisma/rollbacks/20260101000097_cylinder_tests.sql` the pressure tests (96 has none: the kind's name stays), `prisma/rollbacks/20260101000095_inspection_readings.sql` sends submitted inspection reports back to open, `prisma/rollbacks/20260101000094_inspection_requests.sql` drops the requests for inspection (93 has none: the kind's name stays), `prisma/rollbacks/20260101000092_quality_sign_offs.sql` drops the sign-offs, client access and telephones (91 has none: the role's name stays), then Project Control's 90 and 89 if they are being undone too (`project-control-roadmap.md`), `prisma/rollbacks/20260101000087_quality_integrity.sql` drops those checks, `prisma/rollbacks/20260101000086_quality_plan_signed_copy.sql` the plans' signed copies, `prisma/rollbacks/20260101000085_quality_plan_send_back.sql` the send-back note, `prisma/rollbacks/20260101000084_quality_forms.sql` the inspection reports, `prisma/rollbacks/20260101000082_data_pack_index.sql` the index and its template, `prisma/rollbacks/20260101000081_data_packs.sql` the data packs, `prisma/rollbacks/20260101000080_quality_records.sql` the records and their files (with them the record kinds added by 83, 93 and 96, which have no rollback of their own: run them again straight after 80 is put back), then `prisma/rollbacks/20260101000077_quality_plans.sql` the plans and the permissions (each with `npx prisma db execute --file …`; what was drafted or signed since is lost). The role's enum value stays.

## Open questions (phase 0)

- Does the Director stand in for the Quality Engineer, as for project issues, or someone else?
- Is a Witness point waived when the client does not attend, and after how much notice?
- Do projects still in progress use the 1438 template as it is, or has it changed since?
- Should a supplier's own inspection report be a record kind of its own?

## Decisions (phase 2, engineering)

- The template is code (`quality/qcp-template.ts`), not a setting: a change to it is reviewed.
- Stage 3 of the template gains "Data Pack" before "Release to Client", as AFRI-1404's plan has it; "WSP" reads WPS.
- A plan can't be approved while a step says nothing about how Workshop or Quality takes part.
- One draft and one approved plan per project; a revision stays a draft beside the plan in force until approved.
