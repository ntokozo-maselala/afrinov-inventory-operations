// The Quality Control Plan template (ADR-049): the current layout,
// AFRI-02A-1438-06-05-02-QCP.xlsx, used on projects since about AFRI-1194.
// Stages 1 and 2 are the same on every job; stage 3 is rewritten for each item
// once the plan is drafted. Column A is the Afrinov Workshop, B the Afrinov
// Quality Engineer, C the Client (left blank: the client's points are agreed
// per order). Kept in code, not a table: a change to it is a reviewed change.
//
// Two departures from the workbook: "WSP" reads WPS, and stage 3 gains "Data
// Pack" before "Release to Client", as AFRI-1404's plan has it, since the
// data pack's approval clears that step.
import type { QualityCheck } from '@prisma/client';

export interface TemplateStep {
  description: string;
  verificationDocument?: string;
  dataBook?: boolean;
  workshopCheck: QualityCheck | null;
  qualityCheck: QualityCheck | null;
  clientCheck?: QualityCheck | null;
  remarks?: string;
}

export interface TemplateStage {
  name: string;
  steps: TemplateStep[];
}

export const QCP_TEMPLATE_NAME = 'AFRI-02A-1438-06-05-02-QCP';

export const QCP_TEMPLATE: TemplateStage[] = [
  {
    name: 'Document Review',
    steps: [
      { description: 'Acknowledgement of Order', workshopCheck: 'S', qualityCheck: 'R' },
      { description: 'Approval of Drawings', verificationDocument: 'Drawing', dataBook: true, workshopCheck: 'R', qualityCheck: 'H' },
      { description: 'Approval of Specifications', workshopCheck: 'R', qualityCheck: 'H' },
      { description: 'QCP Approval', workshopCheck: 'H', qualityCheck: 'H' },
      { description: 'Approved WPS, PQR and Welder Qualification', dataBook: true, workshopCheck: 'H', qualityCheck: 'H' },
    ],
  },
  {
    name: 'Material Control',
    steps: [
      { description: 'Material Procurement', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Receiving Inspection', verificationDocument: 'Comparing Order to Delivery', workshopCheck: 'H', qualityCheck: 'H' },
      {
        description: 'Traceability', verificationDocument: 'Material Certificates', dataBook: true, workshopCheck: 'S', qualityCheck: 'H',
        remarks: 'Material ID to be conducted (hard stamps and heat number transfer)',
      },
      { description: 'Ensure Proper Storage', workshopCheck: 'S', qualityCheck: 'S' },
    ],
  },
  {
    name: 'Workshop Fabrication',
    steps: [
      { description: 'Cutting of Individual Parts', workshopCheck: 'H', qualityCheck: 'H' },
      { description: 'Machining', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Machining Inspection', workshopCheck: 'S', qualityCheck: 'H' },
      { description: 'Edge Preparation and Chamfering', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Fit Up and Alignment', workshopCheck: 'S', qualityCheck: 'S' },
      { description: 'Fit Up Inspection', workshopCheck: 'H', qualityCheck: 'H' },
      { description: 'Tack Welding', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Welding', workshopCheck: 'S', qualityCheck: 'S' },
      { description: 'Grinding and Cleaning', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Inspection', workshopCheck: 'S', qualityCheck: 'H' },
      { description: 'Dye Penetrant Test', dataBook: true, workshopCheck: 'H', qualityCheck: 'H' },
      { description: 'Stress Relief (Heat Treatment)', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Assembly and Trial Assembly', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Sand Blasting', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Cleaning and Painting', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Quality Checks', workshopCheck: 'V', qualityCheck: 'H' },
      { description: 'Packaging', workshopCheck: 'S', qualityCheck: 'V' },
      { description: 'Data Pack', workshopCheck: 'H', qualityCheck: 'H' },
      { description: 'Release to Client', workshopCheck: 'S', qualityCheck: 'V' },
    ],
  },
];

/** The QCP's document number: AFRI-02A-<job>-06-05-02 (06 Project Operations, 05 Quality, 02 the plan). */
export function qcpNumber(projectNumber: string): string {
  return `AFRI-02A-${projectNumber.replace(/^AFRI-/i, '')}-06-05-02`;
}

/**
 * The paper header's "QCP No": the plan's number within its job, AFRI-001 for the first (jobs 1404 and 1438 both
 * show AFRI-001). A job has one plan, and its revisions keep the number, so today it is always AFRI-001; if a job
 * ever has several plans, they are numbered here.
 */
export function qcpNo(_projectNumber: string): string {
  return 'AFRI-001';
}
