// Consumption: the date range rules and the Excel file. The ledger query
// itself is covered against a real database in integration/consumption.
import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import { defaultRange, parseRange, type ConsumptionReport } from './consumption.service.js';
import { buildConsumptionXlsx, consumptionFilename } from './consumption-export.js';

describe('date range', () => {
  it('defaults to the current month', () => {
    expect(defaultRange(new Date('2026-02-14T10:00:00Z'))).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(defaultRange(new Date('2028-02-14T10:00:00Z'))).toEqual({ from: '2028-02-01', to: '2028-02-29' });
  });

  // Whole South African days (system audit G2).
  it('includes the whole last day', () => {
    const r = parseRange('2026-10-01', '2026-10-31');
    expect(r.start.toISOString()).toBe('2026-09-30T22:00:00.000Z');
    expect(r.end.toISOString()).toBe('2026-10-31T22:00:00.000Z');
    expect(() => parseRange('2026-02-30', '2026-03-01')).toThrow(/Invalid date/);
  });

  it.each([
    ['2026-10-31', '2026-10-01', /after the end date/],
    ['01/10/2026', '2026-10-31', /YYYY-MM-DD/],
    ['2026-13-01', '2026-13-02', /Invalid date/],
  ])('refuses %s to %s', (from, to, message) => {
    expect(() => parseRange(from, to)).toThrow(message);
  });
});

const REPORT: ConsumptionReport = {
  from: '2026-10-01',
  to: '2026-10-31',
  currency: 'ZAR',
  items: [
    { materialId: 'm-1', sku: 'CON-1', name: 'Grinding disc', category: 'CONSUMABLES', unitOfMeasure: 'each', issued: 30, returned: 5, used: 25, unitCost: 42.05, value: 1051.25 },
    { materialId: 'm-2', sku: 'PRJ-1', name: 'Pipe', category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', issued: 2.5, returned: 0, used: 2.5, unitCost: null, value: null },
  ],
  byProject: [{ projectNumber: 'AFRI-1325', projectName: 'Plant upgrade', value: 1051.25, items: 2, unpriced: 1 }, { projectNumber: null, projectName: null, value: 0, items: 1, unpriced: 0 }],
  byRecipient: [
    { recipientId: 'r-1', name: 'Sabelo', type: 'WORKER', value: 1051.25, items: 2, issues: 2, usedUp: 20, broken: 3, stillOut: 2, unpriced: 1 },
    { recipientId: null, name: null, type: null, value: 0, items: 1, issues: 1, usedUp: 0, broken: 0, stillOut: 0, unpriced: 0 },
  ],
  byCategory: [{ category: 'CONSUMABLES', value: 1051.25, items: 1, unpriced: 0 }, { category: 'PROJECT_MATERIAL', value: 0, items: 1, unpriced: 1 }],
  total: { value: 1051.25, items: 2, unpriced: 1, negative: 0 },
};

describe('consumption export', () => {
  async function load() {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildConsumptionXlsx(REPORT, { currency: 'ZAR', scope: 'All projects' })) as unknown as ExcelJS.Buffer);
    return wb;
  }
  const rows = (ws: ExcelJS.Worksheet) => {
    const out: unknown[][] = [];
    ws.eachRow((r) => out.push((r.values as unknown[]).slice(1)));
    return out;
  };

  it('lists items by category with issued, returned, used and value, and a total', async () => {
    const t = rows((await load()).getWorksheet('By item')!);
    expect(t[0]![0]).toBe('Stock used, 2026-10-01 to 2026-10-31');
    expect(String(t[1]![0])).toContain('All projects. Used = issued − returned');
    expect(t[2]).toEqual(['Code', 'Item', 'Unit', 'Issued', 'Returned', 'Used', 'Unit price (ZAR)', 'Value (ZAR)']);
    expect(t[3]![0]).toBe('Consumables (1)');
    expect(t[4]).toEqual(['CON-1', 'Grinding disc', 'each', 30, 5, 25, 42.05, 1051.25]);
    expect(t[5]!.slice(1)).toEqual(['Subtotal Consumables', undefined, undefined, undefined, undefined, undefined, 1051.25]);
    expect(t[6]![0]).toBe('Project Material (1)');
    // A subtotal says what it leaves out for want of a price (F14-3).
    expect(t.some((r) => r[1] === 'Subtotal Project Material (+1 without a price)' && r[7] === 0)).toBe(true);
    expect(t.some((r) => r[1] === 'Total stock used (2 items with use)' && r[7] === 1051.25)).toBe(true);
    expect(t.some((r) => r[1] === '1 item has no unit price and is not in the total.')).toBe(true);
  });

  it('has a sheet by project, with issues without a project shown as such', async () => {
    const t = rows((await load()).getWorksheet('By project')!);
    expect(t[1]).toEqual(['Project', 'Name', 'Items', 'Value (ZAR)', 'Without a price']);
    // An item used without a price is counted beside the value it isn't in (F14-3).
    expect(t[2]).toEqual(['AFRI-1325', 'Plant upgrade', 2, 1051.25, 1]);
    expect(t[3]).toEqual(['No project', '', 1, 0]);
    expect(t[4]!.slice(1)).toEqual(['Total', undefined, 1051.25, 1]);
  });

  it('has a sheet by recipient, the Consumable Box added up', async () => {
    const t = rows((await load()).getWorksheet('By recipient')!);
    expect(t[1]).toEqual(['Issued to', 'Type', 'Issues', 'Items', 'Value (ZAR)', 'Used up', 'Broken', 'Still out', 'Without a price']);
    expect(t[2]).toEqual(['Sabelo', 'Worker', 2, 2, 1051.25, 20, 3, 2, 1]);
    expect(t[3]).toEqual(['Not recorded', '', 1, 1, 0, 0, 0, 0]);
    expect(t[4]).toEqual(['Total', undefined, undefined, undefined, 1051.25, undefined, undefined, undefined, 1]);
    expect(t.at(-1)![0]).toMatch(/track use after issue, as of when this was downloaded/);
  });

  it('lists the issues and returns of one recipient when asked for one', async () => {
    expect((await load()).getWorksheet('Issues')).toBeUndefined();
    const wb = new ExcelJS.Workbook();
    const one = {
      ...REPORT,
      byRecipient: [REPORT.byRecipient[0]!],
      lines: [
        { id: 't-2', postedAt: '2026-10-03T09:30:00.000Z', type: 'RETURN' as const, sku: 'CON-1', name: 'Grinding disc', unitOfMeasure: 'each', quantity: -5, projectNumber: 'AFRI-1325', issuedBy: 'Vusi', usedUp: null, broken: null, stillOut: null },
        { id: 't-3', postedAt: '2026-10-02T23:30:00.000Z', type: 'CORRECTION' as const, sku: 'CON-1', name: 'Grinding disc', unitOfMeasure: 'each', quantity: -2, projectNumber: 'AFRI-1325', issuedBy: 'Vusi', usedUp: null, broken: null, stillOut: null },
        { id: 't-1', postedAt: '2026-10-02T08:00:00.000Z', type: 'ISSUE' as const, sku: 'CON-1', name: 'Grinding disc', unitOfMeasure: 'each', quantity: 30, projectNumber: 'AFRI-1325', issuedBy: 'Vusi', usedUp: 20, broken: 3, stillOut: 2 },
      ],
    };
    await wb.xlsx.load((await buildConsumptionXlsx(one, { currency: 'ZAR', scope: 'Issued to Sabelo' })) as unknown as ExcelJS.Buffer);
    const t = rows(wb.getWorksheet('Issues')!);
    expect(t[0]![0]).toBe('Issued to Sabelo, 2026-10-01 to 2026-10-31');
    expect(t[1]).toEqual(['Date', 'Issue/Return', 'Code', 'Item', 'Quantity', 'Unit', 'Project', 'Issued by', 'Used up', 'Broken', 'Still out']);
    expect(t[2]!.slice(1)).toEqual(['Return', 'CON-1', 'Grinding disc', -5, 'each', 'AFRI-1325', 'Vusi']);
    expect(t[3]!.slice(1, 3)).toEqual(['Correction', 'CON-1']);
    expect(t[4]!.slice(1)).toEqual(['Issue', 'CON-1', 'Grinding disc', 30, 'each', 'AFRI-1325', 'Vusi', 20, 3, 2]);
    // South African times (F14-7): 08:00 UTC is 10:00, and 23:30 UTC is 01:30 the next day.
    expect((t[4]![0] as Date).toISOString()).toBe('2026-10-02T10:00:00.000Z');
    expect((t[3]![0] as Date).toISOString()).toBe('2026-10-03T01:30:00.000Z');
  });

  it('names the file by project, person, category and period', () => {
    expect(consumptionFilename(REPORT)).toBe('afrinov-consumption-2026-10-01-to-2026-10-31.xlsx');
    expect(consumptionFilename(REPORT, 'AFRI 13/25')).toBe('afrinov-consumption-AFRI-13-25-2026-10-01-to-2026-10-31.xlsx');
    // F14-6: two people's downloads of the same period no longer share a name.
    expect(consumptionFilename(REPORT, undefined, { recipient: 'Sabelo Dube', category: 'CONSUMABLES' })).toBe('afrinov-consumption-sabelo-dube-consumables-2026-10-01-to-2026-10-31.xlsx');
    expect(consumptionFilename(REPORT, 'AFRI-1', { category: 'TOOLING_PPE_ELECTRICAL' })).toBe('afrinov-consumption-AFRI-1-tooling-ppe-electrical-2026-10-01-to-2026-10-31.xlsx');
    // A name with accents, or in another script, still names the file apart (cubic).
    expect(consumptionFilename(REPORT, undefined, { recipient: 'Zoë Ndlovu' })).toBe('afrinov-consumption-zoe-ndlovu-2026-10-01-to-2026-10-31.xlsx');
    expect(consumptionFilename(REPORT, undefined, { recipient: '王伟' })).toBe('afrinov-consumption-u738b4f1f-2026-10-01-to-2026-10-31.xlsx');
    // A long run of hyphens is cut in one pass (CodeQL: no slow regex on what a person typed).
    const started = Date.now();
    expect(consumptionFilename(REPORT, `${'-'.repeat(100_000)}P-1${'-'.repeat(100_000)}`)).toBe('afrinov-consumption-P-1-2026-10-01-to-2026-10-31.xlsx');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('shows several prices as a range, says what a closed month is valued at, and explains negative use', async () => {
    const wb = new ExcelJS.Workbook();
    const mixed: ConsumptionReport = {
      ...REPORT,
      items: [
        // 10 used in a closed month at its kept 78, 15 since at 85.
        { ...REPORT.items[0]!, unitCost: null, unitCostMin: 78, unitCostMax: 85, value: 2055 },
        { materialId: 'm-3', sku: 'FS-1', name: 'Bolt', category: 'FASTENERS_SLUGS_INSULATION', unitOfMeasure: 'each', issued: 0, returned: 20, used: -20, unitCost: 6, value: -120 },
      ],
      byProject: [{ projectNumber: null, projectName: null, value: 1935, items: 1, unpriced: 0 }],
      byRecipient: [{ recipientId: null, name: null, type: null, value: 1935, items: 1, issues: 1, usedUp: 0, broken: 0, stillOut: 0, unpriced: 0 }],
      byCategory: [{ category: 'CONSUMABLES', value: 2055, items: 1, unpriced: 0 }, { category: 'FASTENERS_SLUGS_INSULATION', value: -120, items: 0, unpriced: 0 }],
      total: { value: 1935, items: 1, unpriced: 0, negative: 1 },
    };
    await wb.xlsx.load((await buildConsumptionXlsx(mixed, { currency: 'ZAR', scope: 'All projects, category Consumables' })) as unknown as ExcelJS.Buffer);
    const t = rows(wb.getWorksheet('By item')!);
    expect(String(t[1]![0])).toContain('All projects, category Consumables.');
    expect(String(t[1]![0])).toContain('a closed month at the cost kept when it was closed');
    expect(String(t[1]![0])).toContain('A negative Used means more came back than went out');
    expect(t.find((r) => r[0] === 'CON-1')!.slice(6)).toEqual(['78.00–85.00', 2055]);
    expect(t.find((r) => r[1] === 'Subtotal Fasteners, Slugs & Insulation')![7]).toBe(-120);
    expect(t.find((r) => String(r[1]).startsWith('Total stock used'))!.slice(1)).toEqual(['Total stock used (1 item with use)', undefined, undefined, undefined, undefined, undefined, 1935]);
  });
});
