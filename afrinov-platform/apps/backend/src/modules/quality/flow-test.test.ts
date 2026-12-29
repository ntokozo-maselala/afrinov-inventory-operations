import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { pdfText } from '../../test-support/pdf-text.js';
import {
  FLOW_CHECKS, blankFlowSheet, deviationOf, flowCertificateNumber, flowPages, forFlowRetest, judgeFlow, maxPressureOf, pointResult, pressureDropOf, targetFlow,
  type FlowSheet,
} from './flow-test.js';
import { printFlowCertificate, printFlowTest, type FlowCertificateForm } from './flow-test-pdf.js';

const DAY = '2026-12-14';

/** A cooler that passes: 120 L/min rated, ± 5 %, a 0.5 bar drop allowed, 10 bar working pressure. */
const sheet = (over: Partial<FlowSheet> = {}): FlowSheet => ({
  ...blankFlowSheet('AFRI-1483 i', 'Water-cooled motor jacket'),
  connectionSize: 'DN25', ratedFlow: '120', flowTolerance: '5', minimumFlow: '110',
  testingPressure: '4', operatingPressure: '3', maxWorkingPressure: '10', maxPressureDrop: '0.5', ratedHeatDuty: '', testWater: 'Potable', testLocation: 'Workshop bay 2',
  instruments: {
    FLOW_METER: { idNo: 'FM-01', range: '0–200 L/min', certNo: 'CAL-1', dueDate: '2027-03-01' },
    INLET_GAUGE: { idNo: 'PG-01', range: '0–16 bar', certNo: 'CAL-2', dueDate: '2027-03-01' },
    OUTLET_GAUGE: { idNo: 'PG-02', range: '0–16 bar', certNo: 'CAL-3', dueDate: '2027-03-01' },
    PUMP: { idNo: 'P-07', range: '', certNo: '', dueDate: '' },
  },
  readings: [
    { inletPressure: '2.0', outletPressure: '1.9', measuredFlow: '61', waterTemp: '21' },
    { inletPressure: '2.6', outletPressure: '2.4', measuredFlow: '89', waterTemp: '21' },
    { inletPressure: '3.2', outletPressure: '2.8', measuredFlow: '121', waterTemp: '22' },
    { inletPressure: '3.2', outletPressure: '2.8', measuredFlow: '120', waterTemp: '22' },
  ],
  hold: { minutes: '15', start: '09:00', end: '09:15' },
  checks: Object.fromEntries(FLOW_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }])),
  ...over,
});

describe('a flow test of water-cooled equipment (ADR-089)', () => {
  it('passes an item within tolerance at every point, its drop and pressure within limits, held 15 minutes', () => {
    expect(judgeFlow(sheet(), DAY)).toEqual({ missing: [], failures: [] });
  });

  it('works out each point\'s target flow, deviation and pressure drop, and the highest pressure', () => {
    const s = sheet();
    expect([0, 1, 2, 3].map((i) => targetFlow(s, i))).toEqual([60, 90, 120, 120]);
    expect(deviationOf(s, 2)).toBeCloseTo(0.833, 3);
    expect(pressureDropOf(s, 2)).toBeCloseTo(0.4, 6);
    expect(maxPressureOf(s)).toBe(3.2);
    expect(pointResult(s, 0)).toBe('PASS');
  });

  it('fails a flow outside the tolerance, below the minimum, a drop over the limit and a pressure over the working pressure', () => {
    const readings = sheet().readings.map((r) => ({ ...r }));
    readings[0] = { ...readings[0]!, measuredFlow: '50' };
    readings[2] = { inletPressure: '11', outletPressure: '10.2', measuredFlow: '108', waterTemp: '22' };
    readings[3] = { ...readings[3]!, measuredFlow: '108' };
    const { failures } = judgeFlow(sheet({ readings }), DAY);
    expect(failures).toEqual([
      'test point 1: 50 L/min is -16.67 % from 60 L/min (± 5 %)',
      'test point 3: 108 L/min is -10 % from 120 L/min (± 5 %)',
      'test point 3: 108 L/min is below the minimum flow of 110 L/min',
      'test point 3: the pressure drop of 0.8 bar is over the 0.5 bar allowed',
      'test point 3: the inlet pressure of 11 bar is over the maximum working pressure of 10 bar',
      'test point 4: 108 L/min is -10 % from 120 L/min (± 5 %)',
      'test point 4: 108 L/min is below the minimum flow of 110 L/min',
    ]);
    expect(pointResult(sheet({ readings }), 2)).toBe('FAIL');
  });

  it('fails a repeat more than 2 % from the first reading at rated flow, a short hold, an instrument out of calibration and a NO', () => {
    const readings = sheet().readings.map((r) => ({ ...r }));
    readings[3] = { ...readings[3]!, measuredFlow: '117' };
    const { failures } = judgeFlow(sheet({
      readings, hold: { minutes: '10', start: '', end: '' },
      instruments: { ...sheet().instruments, OUTLET_GAUGE: { idNo: 'PG-02', range: '0–16 bar', certNo: 'CAL-3', dueDate: '2026-12-01' } },
      checks: { ...sheet().checks, NO_LEAKAGE: { ok: false, remarks: 'Weep at flange' } },
    }), DAY);
    expect(failures).toEqual([
      'the pressure gauge (outlet) was past its calibration (due 2026-12-01) on the day of the test',
      'the repeat at 100 % (117 L/min) is 3.31 % from the first (121 L/min), over the 2 % allowed',
      'rated flow was held 10 min, under the 15 min the procedure asks',
      'final check "No leakage from joints, flanges or equipment" is NO',
    ]);
  });

  it('shows a point passed only once its row is read in full, and fails the repeat point when it is too far from point 3', () => {
    const blankOutlet = sheet().readings.map((r, i) => (i === 0 ? { ...r, outletPressure: '' } : r));
    expect(pointResult(sheet({ readings: blankOutlet }), 0)).toBeNull();
    const noTemp = sheet().readings.map((r, i) => (i === 0 ? { ...r, waterTemp: '' } : r));
    expect(pointResult(sheet({ readings: noTemp }), 0)).toBeNull();
    const farRepeat = sheet().readings.map((r, i) => (i === 3 ? { ...r, measuredFlow: '117' } : r));
    expect(pointResult(sheet({ readings: farRepeat }), 3)).toBe('FAIL');
    expect(pointResult(sheet({ readings: farRepeat }), 2)).toBe('PASS');
    // Until point 3's flow is in, point 4 has nothing to be told against.
    const noFirst = sheet().readings.map((r, i) => (i === 2 ? { ...r, measuredFlow: '' } : r));
    expect(pointResult(sheet({ readings: noFirst }), 3)).toBeNull();
  });

  it('fails a first reading of no flow at rated flow, which the repeat cannot be compared with', () => {
    const none = sheet().readings.map((r, i) => (i >= 2 ? { ...r, measuredFlow: '0' } : r));
    expect(judgeFlow(sheet({ flowTolerance: '100', readings: none }), DAY).failures).toContain('there was no flow at test point 3 (100 %), so the repeat has nothing to agree with');
  });

  it('asks for the hold\'s start and end time as well as its minutes', () => {
    expect(judgeFlow(sheet({ hold: { minutes: '15', start: '', end: '' } }), DAY).missing).toEqual(['AFRI-1483 i: the time the hold started', 'AFRI-1483 i: the time the hold ended']);
  });

  it('asks for everything the sheet records, but no calibration of the pump and no minimum flow or heat duty', () => {
    expect(judgeFlow(sheet({ minimumFlow: '', ratedHeatDuty: '' }), DAY).missing).toEqual([]);
    const { missing } = judgeFlow(blankFlowSheet('X1', 'Cooler'), DAY);
    expect(missing).toContain('X1: the rated flow');
    expect(missing).toContain('X1: the pressure gauge (outlet)\'s calibration due date');
    expect(missing).toContain('X1: test point 3 (100 %)\'s outlet pressure');
    expect(missing).not.toContain('X1: the pump\'s calibration certificate');
  });

  it('keeps the datasheet figures, instruments and NCR for a retest, and clears the readings and checks', () => {
    const failed = sheet({ result: 'FAIL', failures: ['x'], ncrRef: 'NCR-1483-001', attempt: 1 });
    const again = forFlowRetest(failed);
    expect(again).toMatchObject({ ratedFlow: '120', maxPressureDrop: '0.5', instruments: failed.instruments, ncrRef: 'NCR-1483-001' });
    expect(again.readings.every((r) => r.measuredFlow === '')).toBe(true);
    expect(again.hold.minutes).toBe('');
    expect(again.result).toBeUndefined();
  });

  it('numbers its certificate AFRI-FTC-<job>-NNN', () => {
    expect(flowCertificateNumber('AFRI-1483', 2)).toBe('AFRI-FTC-1483-002');
  });

  it('prints every attempt, then the items still to test while open', () => {
    const verified = { byId: 'u', by: 'Q. Engineer', at: '2026-12-14T08:00:00Z' };
    const fields = {
      sheets: [sheet({ serialNo: 'A', result: 'PASS', attempt: 1 }), sheet({ serialNo: 'B', result: 'FAIL', attempt: 1 })],
      attempts: [{ number: 1, technician: 'T. Tester', testDate: DAY, verified, sheets: [sheet({ serialNo: 'A', result: 'PASS' }), sheet({ serialNo: 'B', result: 'FAIL' })] }],
    };
    const pages = flowPages(fields, true);
    expect(pages.map((p) => [p.sheet.serialNo, p.attempt, p.attempts])).toEqual([['A', 1, 2], ['B', 1, 2], ['B', 2, 2]]);
    expect(flowPages(fields, false)).toHaveLength(2);
  });
});

describe('the flow test printed (ADR-089)', () => {
  it('prints the blank sheet one page an item, with the target flows and no readings', async () => {
    const pdf = await printFlowTest({ number: 'WFT-1483-001', projectNumber: 'AFRI-1483', blank: true, pages: [
      { sheet: { ...blankFlowSheet('A', 'Cooler'), ratedFlow: '120' }, attempt: 1, attempts: 1, technician: null, testDate: null, verified: null },
      { sheet: blankFlowSheet('B', 'Cooler'), attempt: 1, attempts: 1, technician: null, testDate: null, verified: null },
    ] });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
    const text = pdfText(pdf);
    expect(text).toContain('WATER FLOW TEST REPORT SHEET');
    expect(text).toContain('Witnessed by (Client / 3rd party)');
    expect(text).toContain('to be written up by hand');
    // The target flows of a rated flow of 120 L/min are printed in; no reading is.
    for (const target of ['60', '90', '120']) expect(text).toMatch(new RegExp(`\\b${target}\\b`));
    expect(text).not.toContain('Result: ');
  });

  it('prints only the targets on a blank sheet, never a reading left on the sheet it is printed from', async () => {
    const pdf = await printFlowTest({ number: 'WFT-1483-001', projectNumber: 'AFRI-1483', blank: true, pages: [
      { sheet: sheet(), attempt: 2, attempts: 1, technician: 'T. Tester', testDate: DAY, verified: null },
    ] });
    const text = pdfText(pdf);
    expect(text).toContain('60');
    for (const reading of ['121', '0.4', 'FM-01', 'T. Tester']) expect(text).not.toContain(reading);
  });

  it('prints an entered sheet on one page, with the pressure drop worked out', async () => {
    const pdf = await printFlowTest({ number: 'WFT-1483-001', projectNumber: 'AFRI-1483', blank: false, pages: [
      { sheet: sheet({ result: 'PASS' }), attempt: 1, attempts: 1, technician: 'T. Tester', testDate: DAY, verified: { by: 'Q. Engineer', at: '2026-12-14T08:00:00Z' } },
    ] });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const text = pdfText(pdf);
    expect(text).toContain('Result: PASS');
    expect(text).toContain('Signed off in system');
    // Point 3's drop, 3.2 less 2.8 bar, and its deviation, worked out.
    expect(text).toContain('0.4');
    expect(text).toContain('+0.83');
  });

  const certificate = (n: number): FlowCertificateForm => ({
    certificateNumber: 'AFRI-FTC-1483-001', issuedAt: '2026-12-15T08:00:00Z', testNumber: 'WFT-1483-001', requestNumber: 'RFI-1483-002',
    project: { number: 'AFRI-1483', name: 'Motor jackets', client: 'Northam Platinum' }, orderNumber: '4500618738', item: 'Motor cooling jacket', drawingNumber: null,
    items: Array.from({ length: n }, (_, i) => ({
      serialNo: `AFRI-1483 ${i + 1}`, description: 'Jacket', ratedFlow: '120', flowTolerance: '5', measuredFlow: '121', deviation: 0.83, pressureDrop: 0.4,
      maxPressureDrop: '0.5', maxPressure: 3.2, maxWorkingPressure: '10', testWater: 'Potable', testDate: DAY, attempt: 1,
    })),
    attempts: 1,
  });

  it('certifies the whole test on one page, against the procedure, with three blocks to sign by hand', async () => {
    const pdf = await printFlowCertificate(certificate(3));
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const text = pdfText(pdf);
    expect(text).toContain('WATER FLOW TEST CERTIFICATE');
    expect(text).toContain('AFRI-02A-1483-07-001 Rev 0');
    for (const who of ['Tested by', 'Witnessed by', 'Approved by', 'Client / 3rd party', 'QA / QC']) expect(text).toContain(who);
    expect(text).not.toMatch(/stamp/i);
    // Every item's result against what was specified.
    for (const serial of ['AFRI-1483 1', 'AFRI-1483 2', 'AFRI-1483 3']) expect(text).toContain(serial);
    for (const figure of ['121', '+0.83', '(± 5)', '0.4', '(max 0.5)', '3.2', '(MWP 10)']) expect(text).toContain(figure);
    expect(text.match(/PASS/g)).toHaveLength(3);
  });

  it('continues over a page only when its items fill one', async () => {
    const pdf = await printFlowCertificate(certificate(16));
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1);
    expect(pdfText(pdf).match(/Witnessed by/g)).toHaveLength(1);
  });
});
