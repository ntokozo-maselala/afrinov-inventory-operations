import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ExcelJS from 'exceljs';
import { downloadMonthEnd, downloadMonthEndPdf, stockReportFilename } from './exportMonthEnd';
import type { MonthEndReport } from './reportTypes';

const mocks = vi.hoisted(() => ({ frontendOnly: false, get: vi.fn(), token: vi.fn(), download: vi.fn(), fetch: vi.fn(), pdf: vi.fn() }));
vi.mock('../lib/pdf', () => ({ downloadPdf: mocks.pdf }));
vi.mock('./client', async (importOriginal) => ({
  ...await importOriginal<typeof import('./client')>(),
  get FRONTEND_ONLY() { return mocks.frontendOnly; }, api: { get: mocks.get }, getToken: mocks.token,
}));
vi.mock('./exportReport', async (importOriginal) => ({
  ...await importOriginal<typeof import('./exportReport')>(), triggerDownload: mocks.download,
}));

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SEPT = { from: '2026-09-01', to: '2026-09-30' };
const report: MonthEndReport = {
  month: '2026-09', from: '2026-09-01', to: '2026-09-30', generatedAt: '2026-10-09T00:00:00Z', currency: 'USD',
  bands: { urgentBelowPercent: 20, warningBelowPercent: 40 },
  categories: [{
    category: 'PROJECT_MATERIAL', items: [
      { sku: 'PRJ-1', name: 'Pipe', location: 'Rack A', requiredStock: 10, currentStock: 12, unitCost: 2,
        value: 24, percentOfRequired: 1.2, reorderQuantity: -2, status: 'OK' },
      { sku: 'PRJ-2', name: 'Unpriced pipe', location: '', requiredStock: 0, currentStock: 0, unitCost: null,
        value: null, percentOfRequired: null, reorderQuantity: null, status: 'NOT_SET' },
    ], value: 24, urgent: 0, warning: 0, itemsInStock: 1,
    used: [{ sku: 'PRJ-1', name: 'Pipe', location: 'Rack A', used: 3, value: 6 }], usedValue: 6,
  }, { category: 'TOOLS', items: [], value: 0, urgent: 0, warning: 0, itemsInStock: 0, used: [], usedValue: 0 }],
  total: { items: 2, itemsInStock: 1, value: 24, urgent: 0, warning: 0, usedValue: 6 },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.frontendOnly = false;
  mocks.token.mockReturnValue('test-token');
  mocks.get.mockResolvedValue(report);
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe('downloadMonthEndPdf', () => {
  type Pdf = { lines: string[]; sections: Array<{ heading?: string; note?: string; rows: string[][]; totals?: string[][] }> };
  const pdf = async (r: MonthEndReport): Promise<Pdf> => {
    mocks.get.mockResolvedValue(r);
    await downloadMonthEndPdf(SEPT);
    return mocks.pdf.mock.calls[0]![0] as Pdf;
  };
  const kept: MonthEndReport = {
    ...report,
    closed: { month: '2026-09', closedAt: '2026-09-30T23:30:00.000Z', closedBy: 'Kagiso Mahlangu' },
    categories: [
      { category: 'CONSUMABLES', items: [{ sku: 'CON-021', name: 'Cutting disc', location: 'Rack B', requiredStock: 100, currentStock: 28, unitCost: 18,
        value: 504, percentOfRequired: 0.28, reorderQuantity: 72, status: 'WARNING', unit: 'each' }], value: 504, urgent: 0, warning: 1, itemsInStock: 1,
        used: [{ sku: 'CON-021', name: 'Cutting disc', location: 'Rack B', used: 20, value: 360, unit: 'each' }], usedValue: 360, unpriced: 1 },
      { category: 'TOOLS', items: [], value: 0, urgent: 0, warning: 0, itemsInStock: 0, used: [], usedValue: 0, onLoan: 2 },
    ],
    total: { ...report.total, unpriced: 1 },
  };

  // F15-1: 0.28 is 28%, not 0.3%. F15-10: quantities with their unit.
  it('prints % In Stock as a percentage, and quantities with their unit', async () => {
    const out = await pdf(kept);
    const summary = out.sections.find((s) => s.heading?.startsWith('Consumables: Stock inventory'))!;
    expect(summary.rows[0]).toEqual(expect.arrayContaining(['28%', '28 each', '100 each', '72 each']));
    const used = out.sections.find((s) => s.heading?.startsWith('Consumables: stock used'))!;
    expect(used.rows[0]).toContain('20 each');
  });

  // F15-8, F15-3, F15-4.
  it('says the figures were kept, what a value leaves out, and tools on loan', async () => {
    const out = await pdf(kept);
    expect(out.lines.join(' ')).toMatch(/Figures as kept when September 2026 was closed on .* by Kagiso Mahlangu/);
    expect(out.sections[0]!.rows[0]![3]).toMatch(/\(\+ 1 without a price\)$/);
    expect(out.sections.find((s) => s.heading?.startsWith('Tools: Stock inventory'))!.note).toBe('2 on loan at the end: counted towards Required Stock, not in Current Stock or value.');
    // The close day is South African: 23:30 UTC on 30 September is 1 October (cubic, PR #270).
    expect(out.lines.join(' ')).toContain('closed on 01 Oct 2026 by');
  });

  // F15-2: a live range names the months whose use is at kept prices.
  it('names the months of a live range valued at kept prices', async () => {
    const out = await pdf({ ...report, month: null, keptMonths: ['2026-08'] });
    expect(out.lines).toContain("Stock at today's unit prices; stock used in August 2026 at the prices kept when it was closed.");
  });
});

describe('downloadMonthEnd from the server', () => {
  it('requests Excel with authentication and downloads the returned bytes under the server filename', async () => {
    mocks.fetch.mockResolvedValue(new Response('workbook bytes', { headers: {
      'content-type': XLSX, 'content-disposition': 'attachment; filename="month-end.xlsx"',
    } }));
    await downloadMonthEnd(SEPT);
    expect(mocks.fetch).toHaveBeenCalledExactlyOnceWith('/api/v1/reports/month-end/export?from=2026-09-01&to=2026-09-30', {
      headers: { Accept: XLSX, Authorization: 'Bearer test-token' },
    });
    expect(mocks.download).toHaveBeenCalledOnce();
    const [blob, filename] = mocks.download.mock.calls[0]!;
    expect(filename).toBe('month-end.xlsx');
    expect(blob.type).toBe(XLSX);
    expect(await blob.text()).toBe('workbook bytes');
    expect(mocks.get).not.toHaveBeenCalled();
  });

  it('omits authorization when signed out and falls back to a filename with both dates', async () => {
    mocks.token.mockReturnValue(null);
    mocks.fetch.mockResolvedValue(new Response('xlsx'));
    await downloadMonthEnd({ from: '2026-09-07', to: '2026-09-13' });
    expect(mocks.fetch).toHaveBeenCalledWith(expect.any(String), { headers: { Accept: XLSX } });
    expect(mocks.download).toHaveBeenCalledWith(expect.anything(), 'afrinov-stock-report-2026-09-07-to-2026-09-13.xlsx');
  });

  it('encodes each date as a single query value', async () => {
    mocks.fetch.mockResolvedValue(new Response('xlsx'));
    await downloadMonthEnd({ from: '2026-09-01&format=pdf', to: '2026-09-30' });
    expect(mocks.fetch).toHaveBeenCalledWith('/api/v1/reports/month-end/export?from=2026-09-01%26format%3Dpdf&to=2026-09-30', expect.anything());
  });

  it('names the file by month or by both dates', () => {
    expect(stockReportFilename(report)).toBe('afrinov-stock-report-2026-09.xlsx');
    expect(stockReportFilename({ month: null, from: '2026-09-07', to: '2026-09-13' })).toBe('afrinov-stock-report-2026-09-07-to-2026-09-13.xlsx');
  });

  it.each([
    [new Response(JSON.stringify({ error: { message: 'Reports permission required' } }), { status: 403 }), 'Reports permission required'],
    [new Response('<html>Unavailable</html>', { status: 502 }), 'Request failed (502)'],
    [new Response(''), 'Download failed: the file was empty.'],
  ])('does not download an invalid response (%s)', async (response, message) => {
    mocks.fetch.mockResolvedValue(response);
    await expect(downloadMonthEnd(SEPT)).rejects.toThrow(message);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('reports network failures without downloading', async () => {
    mocks.fetch.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(downloadMonthEnd(SEPT)).rejects.toThrow('Unable to reach the server. Check your connection and try again.');
    expect(mocks.download).not.toHaveBeenCalled();
  });
});

async function readWorkbook(blob: Blob) {
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  return workbook;
}

describe('downloadMonthEnd in frontend-only mode', () => {
  beforeEach(() => { mocks.frontendOnly = true; });

  it('builds a readable workbook with overview, summary, usage and empty-category sheets', async () => {
    await downloadMonthEnd(SEPT);
    expect(mocks.get).toHaveBeenCalledExactlyOnceWith('/reports/month-end?from=2026-09-01&to=2026-09-30');
    expect(mocks.fetch).not.toHaveBeenCalled();
    const [blob, filename] = mocks.download.mock.calls[0]!;
    expect(filename).toBe('afrinov-stock-report-2026-09.xlsx');
    expect(blob.type).toBe(XLSX);
    const wb = await readWorkbook(blob);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Overview', 'Project Stock Summary', 'Project Used', 'Tools Summary', 'Tools Used']);
    const overview = wb.getWorksheet('Overview')!;
    expect(overview.getCell('A1').value).toBe('Stock report, 2026-09');
    expect(overview.getCell('D4').value).toBe('Stock value (USD)');
    expect(overview.getRow(5).values).toEqual([undefined, 'Project Material', 2, 1, 24, 0, 0, 6]);
    expect(overview.getRow(7).values).toEqual([undefined, 'Total', 2, 1, 24, 0, 0, 6]);
    const summary = wb.getWorksheet('Project Stock Summary')!;
    expect(summary.getCell('B2').value).toBe(24);
    expect(summary.getCell('B3').value).toBe('PROJECT INVENTORY — as at 2026-09-30');
    // Project material names its project, as the server's export does.
    expect(summary.getRow(5).values).toEqual([undefined, 1, 'PRJ-1', '[no project] Pipe', 'Rack A', 10, 12, 24, 1.2, 2, -2, 'OK', '']);
    expect(summary.getCell('G6').value).toBeNull();
    expect(summary.getCell('H6').value).toBeNull();
    expect(summary.getCell('J6').value).toBeNull();
    expect(summary.getCell('K6').value).toBe('NOT SET');
    expect(wb.getWorksheet('Project Used')!.getRow(6).values).toEqual([undefined, 'PRJ-1', 'Pipe', 'Rack A', 3, 6, '']);
    expect(wb.getWorksheet('Tools Used')!.getCell('B6').value).toBe('Nothing was used in this period.');
  });

  // Qodo, PR #126: the download lists what the report page lists.
  it('lists only projects with material still in the store, under the page’s heading', async () => {
    mocks.get.mockResolvedValue({
      ...report,
      projects: [
        { projectNumber: '1369', name: 'Plant upgrade', status: 'COMPLETED', items: 1, itemsInStock: 1, value: 300 },
        { projectNumber: '1500', name: 'Bridge', status: 'ACTIVE', items: 4, itemsInStock: 0, value: 0 },
      ],
    });
    await downloadMonthEnd(SEPT);
    const labels: unknown[] = [];
    (await readWorkbook(mocks.download.mock.calls[0]![0])).getWorksheet('Overview')!.eachRow((row) => labels.push(row.getCell(1).value));
    expect(labels).toContain('Project material still in the store');
    expect(labels.some((l) => String(l).startsWith('1369'))).toBe(true);
    expect(labels.some((l) => String(l).startsWith('1500'))).toBe(false);
  });

  // Cubic, PR #270: the workbook built here says what the server's says.
  it('formats % In Stock, counts each value\'s unpriced items beside it, and says tools on loan with their unit', async () => {
    mocks.get.mockResolvedValue({
      ...report,
      categories: [
        { ...report.categories[0]!, unpriced: 1, usedUnpriced: 2 },
        { category: 'TOOLS', items: [{ sku: 'TL-1', name: 'Grinder', location: 'Cage', requiredStock: 3, currentStock: 1, unitCost: 2100, value: 2100,
          percentOfRequired: 1, reorderQuantity: 0, status: 'OK', unit: 'each', onLoan: 2 }], value: 2100, urgent: 0, warning: 0, itemsInStock: 1, used: [], usedValue: 0, onLoan: 2 },
      ],
      total: { ...report.total, unpriced: 1, usedUnpriced: 2, onLoan: 2 },
    });
    await downloadMonthEnd(SEPT);
    const wb = await readWorkbook(mocks.download.mock.calls[0]![0]);
    const ov = wb.getWorksheet('Overview')!;
    expect((ov.getRow(4).values as unknown[]).slice(-2)).toEqual(['Stock without a price', 'Used without a price']);
    expect((ov.getRow(5).values as unknown[]).slice(-2)).toEqual([1, 2]);
    expect(wb.getWorksheet('Project Stock Summary')!.getCell('H5').numFmt).toBe('0%');
    // Quantities keep up to four decimals, as the server's export formats them.
    for (const cell of ['E5', 'F5', 'J5']) expect(wb.getWorksheet('Project Stock Summary')!.getCell(cell).numFmt).toBe('#,##0.####');
    expect(wb.getWorksheet('Project Used')!.getCell('D6').numFmt).toBe('#,##0.####');
    expect(String(wb.getWorksheet('Tools Summary')!.getCell('B3').value)).toContain('2 each on loan at the end: counted towards Required Stock, not in Current Stock or value.');
  });

  it('propagates report failures without starting a download', async () => {
    const error = new Error('That period has not started yet');
    mocks.get.mockRejectedValue(error);
    await expect(downloadMonthEnd({ from: '2999-01-01', to: '2999-01-31' })).rejects.toBe(error);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
  });
});
