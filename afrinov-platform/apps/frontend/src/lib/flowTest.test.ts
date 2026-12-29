// ADR-089: the screen judges a flow test as the server does (flow-test.ts).
import { describe, it, expect } from 'vitest';
import { FLOW_CHECKS, blankFlowSheet, deviationOf, flowSheetOf, judgeFlow, pointResult, pressureDropOf, targetFlow, type FlowSheet } from './flowTest';

const DAY = '2026-12-14';
const passing = (): FlowSheet => ({
  ...blankFlowSheet('AFRI-1483 i', 'Motor cooling jacket'),
  connectionSize: 'DN25', ratedFlow: '120', flowTolerance: '5', testingPressure: '4', operatingPressure: '3', maxWorkingPressure: '10', maxPressureDrop: '0.5', testWater: 'Potable', testLocation: 'Bay 2',
  instruments: {
    FLOW_METER: { idNo: 'FM-01', range: '0–200', certNo: 'C1', dueDate: '2027-03-01' },
    INLET_GAUGE: { idNo: 'PG-01', range: '0–16', certNo: 'C2', dueDate: '2027-03-01' },
    OUTLET_GAUGE: { idNo: 'PG-02', range: '0–16', certNo: 'C3', dueDate: '2027-03-01' },
    PUMP: { idNo: 'P-07', range: '', certNo: '', dueDate: '' },
  },
  readings: [['2.0', '1.9', '61'], ['2.6', '2.4', '89'], ['3.2', '2.8', '121'], ['3.2', '2.8', '120']].map(([a, b, c]) => ({ inletPressure: a!, outletPressure: b!, measuredFlow: c!, waterTemp: '21' })),
  hold: { minutes: '15', start: '09:00', end: '09:15' },
  checks: Object.fromEntries(FLOW_CHECKS.map(([k]) => [k, { ok: true, remarks: '' }])),
});

describe('a flow test on screen', () => {
  it('passes an item with everything entered and within its limits', () => {
    expect(judgeFlow(passing(), DAY)).toEqual({ missing: [], failures: [] });
  });

  it('works out the targets, the pressure drop and the deviation as the sheet does', () => {
    const s = passing();
    expect(targetFlow(s, 0)).toBe(60);
    expect(pressureDropOf(s, 2)).toBeCloseTo(0.4, 6);
    expect(deviationOf(s, 1)).toBeCloseTo(-1.11, 2);
    expect(pointResult(s, 2)).toBe('PASS');
  });

  it('fails a pressure drop over the maximum at rated flow, and a repeat too far from the first', () => {
    const s = passing();
    s.readings[2] = { ...s.readings[2]!, outletPressure: '2.5' };
    s.readings[3] = { ...s.readings[3]!, outletPressure: '2.5', measuredFlow: '117' };
    expect(judgeFlow(s, DAY).failures).toEqual([
      'test point 3: the pressure drop of 0.7 bar is over the 0.5 bar allowed',
      'test point 4: the pressure drop of 0.7 bar is over the 0.5 bar allowed',
      'the repeat at 100 % (117 L/min) is 3.31 % from the first (121 L/min), over the 2 % allowed',
    ]);
  });

  it('fails a flow below the minimum and a pressure over the working pressure at rated flow', () => {
    const s = passing();
    s.minimumFlow = '125';
    s.readings[2] = { ...s.readings[2]!, inletPressure: '10.5', outletPressure: '10.1' };
    expect(judgeFlow(s, DAY).failures).toEqual([
      'test point 3: 121 L/min is below the minimum flow of 125 L/min',
      'test point 3: the inlet pressure of 10.5 bar is over the maximum working pressure of 10 bar',
      'test point 4: 120 L/min is below the minimum flow of 125 L/min',
    ]);
  });

  it('fails a gauge past its calibration on the day, a short hold and a NO, and asks for the hold times', () => {
    const s = passing();
    s.instruments = { ...s.instruments, INLET_GAUGE: { ...s.instruments.INLET_GAUGE!, dueDate: '2026-12-01' } };
    s.hold = { minutes: '10', start: '', end: '' };
    s.checks = { ...s.checks, NO_LEAKAGE: { ok: false, remarks: '' } };
    const { missing, failures } = judgeFlow(s, DAY);
    expect(failures).toEqual([
      'the pressure gauge (inlet) was past its calibration (due 2026-12-01) on the day of the test',
      'rated flow was held 10 min, under the 15 min the procedure asks',
      'final check "No leakage from joints, flanges or equipment" is NO',
    ]);
    expect(missing).toEqual(['AFRI-1483 i: the time the hold started', 'AFRI-1483 i: the time the hold ended']);
  });

  it('tells a point only once its row is read in full, and fails the repeat point when it is too far off', () => {
    const s = passing();
    s.readings[0] = { ...s.readings[0]!, outletPressure: '' };
    expect(pointResult(s, 0)).toBeNull();
    s.readings[3] = { ...s.readings[3]!, measuredFlow: '117' };
    expect(pointResult(s, 3)).toBe('FAIL');
    expect(pointResult(s, 2)).toBe('PASS');
    // Until point 3's flow is in, point 4 has nothing to be told against.
    s.readings[2] = { ...s.readings[2]!, measuredFlow: '' };
    expect(pointResult(s, 3)).toBeNull();
  });

  it('makes a stored sheet whole for the screen', () => {
    const s = flowSheetOf({ serialNo: 'X', description: 'Cooler', ratedFlow: '50', readings: [{ inletPressure: '1', outletPressure: '', measuredFlow: '', waterTemp: '' }] });
    expect(s.readings).toHaveLength(4);
    expect(s.readings[0]!.inletPressure).toBe('1');
    expect(s.instruments.PUMP).toEqual({ idNo: '', range: '', certNo: '', dueDate: '' });
    expect(s.flowTolerance).toBe('5');
  });
});
