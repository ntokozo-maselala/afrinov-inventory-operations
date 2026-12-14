// The project report as a file (ADR-060, P5): the same tables in Excel and PDF,
// and nothing the server left out.
import { describe, expect, it } from 'vitest';
import { cellText, reportFile, reportFileName } from './projectReportExport';
import type { ControlFigures } from './projectControl';

const base: ControlFigures = {
  project: { projectNumber: 'AFRI-1325', name: 'HPU refurbishment', client: 'Northam', status: 'ACTIVE', manager: { id: 'u', name: 'Thandi' }, closed: false },
  asOf: '2026-12-02T22:30:00.000Z',
  schedule: { openSchedules: 1, progress: 60, forecastEnd: '2026-12-15', daysLate: 4, daysPastDue: null },
  schedules: [{ id: 's', name: 'Main', status: 'ACTIVE', dueDate: '2026-12-15', atRisk: { reason: 'Cylinders late', since: '' }, totals: { progress: 60, daysLate: 4 } }],
  budget: null,
  hours: {
    allowed: '96.00', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00',
    byTrade: [{ labourRateId: 'ga', role: 'General Assistants', allowed: '96.00', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00', remaining: '56.00', overAllowance: true, allowanceUsed: false }],
  },
  steps: [{ stepId: 'x', scheduleId: 's', scheduleName: 'Main', name: 'Welding', done: false, planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00',
    crewCount: 1, crew: [{ recipientId: 'r', name: 'Sipho', onCrew: true, trade: 'General Assistants', planned: '102.00', booked: '40.00', pending: '0.00', forecast: '102.00', left: '62.00' }] }],
  spend: null,
  margin: null,
  materials: { items: [], byRecipient: [] },
  quality: null,
  signals: [{ kind: 'OVER_ALLOWANCE', severity: 'warning', text: 'General Assistants is forecast at 102.00 h against 96.00 h allowed.' }],
  gaps: ['Other costs are shown at budget.'],
};

describe('the project report as a file', () => {
  it('leaves out spend, margin and quality when the server left them out, and says why', () => {
    const r = reportFile(base);
    expect(r.sections.map((s) => s.heading)).toEqual(['Schedules', 'What needs attention', 'Hours by trade', 'Hours by step and person', 'Material for this project']);
    expect(r.lines.some((l) => /left out of this copy/.test(l))).toBe(true);
    expect(r.sections[2]!.rows[0]).toEqual(['General Assistants (over allowance)', 96, 102, 40, 0, 102, 56]);
    expect(r.notes).toEqual(['Other costs are shown at budget.']);
  });

  it("gives a step's hours with how many people, where the server left a name out", () => {
    const rows = (over: object) => reportFile({ ...base, steps: [{ ...base.steps[0]!, ...over }] }).sections[3]!.rows;
    expect(rows({})).toEqual([['Welding (Main)', 'Sipho', 'General Assistants', 102, 40, 0, 102]]);
    expect(rows({ crewCount: 3, crew: [] })).toEqual([['Welding (Main)', '3 people', '', 102, 40, 0, 102]]);
    // Their own row stays, and the others' hours are what is left of the step's.
    expect(rows({ crewCount: 3, planned: '150.00', booked: '50.50', forecast: '160.00' })).toEqual([
      ['Welding (Main)', 'Sipho', 'General Assistants', 102, 40, 0, 102],
      ['Welding (Main)', 'and 2 people more', '', 48, 10.5, 0, 58],
    ]);
    expect(rows({ crewCount: 0, crew: [] })).toEqual([]);
  });

  it('adds spend and margin for those the server sent them to', () => {
    const r = reportFile({
      ...base,
      spend: {
        budget: { labourCost: '100.00', materialCost: '200.00', otherCost: '30.00', deliveryCost: '20.00', cost: '350.00' },
        labour: { booked: '40.00', pending: '0.00', forecast: '110.00' },
        material: { received: '150.00', committed: '60.00', spent: '210.00', notPlaced: [], notPlacedValue: '0.00', unpricedLines: 0, unconvertedLines: 0 },
        other: { atBudget: '50.00', tracked: false },
        forecastCost: '370.00', variance: '20.00',
      },
      margin: { revenueExVat: '500.00', quoted: '150.00', quotedPercent: '30.0', forecast: '130.00', forecastPercent: '26.0' },
    });
    const spend = r.sections.find((s) => s.heading === 'Budget against spend')!;
    expect(spend.rows).toEqual([['Labour', 100, 40, 110], ['Material', 200, 150, 210], ['Other costs and delivery', 50, null, 50]]);
    expect(spend.totals).toEqual([['Total', 350, null, 370]]);
    expect(r.sections.some((s) => s.heading === 'Margin at quoted rates')).toBe(true);
    expect(r.lines.some((l) => /left out of this copy/.test(l))).toBe(false);
  });

  it('prints money, hours and quantities plainly, and names the file by the South African day', () => {
    expect(cellText(2250, 'money')).toMatch(/^R 2.250,00$/);
    expect(cellText(11.5, 'hours')).toBe('11,5 h');
    expect(cellText(null, 'money')).toBe('');
    // 22:30 UTC on 2 Dec is 00:30 on 3 Dec in South Africa.
    expect(reportFileName(base)).toBe('afrinov-project-AFRI-1325-2026-12-03');
  });
});
