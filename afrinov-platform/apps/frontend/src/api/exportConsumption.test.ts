// F14-6: a Stock used download is named by what it holds, as the server names its own.
import { describe, it, expect, vi } from 'vitest';

const { mockGet, mockPdf } = vi.hoisted(() => ({ mockGet: vi.fn(), mockPdf: vi.fn() }));
vi.mock('./client', () => ({ api: { get: mockGet }, FRONTEND_ONLY: false, getToken: () => null }));
vi.mock('../lib/pdf', () => ({ downloadPdf: mockPdf }));

const { consumptionFileName, downloadConsumptionPdf } = await import('./exportConsumption');

describe('consumptionFileName', () => {
  it('names the period alone when nothing narrows it', () => {
    expect(consumptionFileName('from=2026-11-01&to=2026-12-26', undefined, 'xlsx')).toBe('afrinov-consumption-2026-11-01-to-2026-12-26.xlsx');
  });

  it('adds the project, the person and the category', () => {
    expect(consumptionFileName('from=2026-11-01&to=2026-12-26&recipientId=r-1&category=CONSUMABLES', 'Sipho Mokoena', 'pdf'))
      .toBe('afrinov-consumption-sipho-mokoena-consumables-2026-11-01-to-2026-12-26.pdf');
    expect(consumptionFileName('from=2026-12-01&to=2026-12-26&projectNumber=AFRI 13/25&category=TOOLING_PPE_ELECTRICAL', undefined, 'xlsx'))
      .toBe('afrinov-consumption-AFRI-13-25-tooling-ppe-electrical-2026-12-01-to-2026-12-26.xlsx');
    expect(consumptionFileName('from=2026-12-01&to=2026-12-26&projectNumber=__none__', undefined, 'xlsx'))
      .toBe('afrinov-consumption-no-project-2026-12-01-to-2026-12-26.xlsx');
  });

  it('gives two people\u2019s downloads of one period different names', () => {
    const q = 'from=2026-11-01&to=2026-12-26&recipientId=x';
    expect(consumptionFileName(q, 'Sipho', 'xlsx')).not.toBe(consumptionFileName(q, 'Bongani', 'xlsx'));
    // Accents are dropped; a name in another script keeps its letters as code points.
    expect(consumptionFileName(q, 'Zoë Ndlovu', 'xlsx')).toBe('afrinov-consumption-zoe-ndlovu-2026-11-01-to-2026-12-26.xlsx');
    expect(consumptionFileName(q, '王伟', 'xlsx')).toBe('afrinov-consumption-u738b4f1f-2026-11-01-to-2026-12-26.xlsx');
    expect(consumptionFileName(q, '李伟', 'xlsx')).not.toBe(consumptionFileName(q, '王伟', 'xlsx'));
  });
});

// F14-3: every total and subtotal in the PDF says what it leaves out for want of a price.
describe('the Stock used PDF', () => {
  it('counts the items without a price beside each total and subtotal', async () => {
    mockGet.mockResolvedValue({
      from: '2026-12-01', to: '2026-12-26', currency: 'ZAR',
      items: [
        { materialId: 'm-1', sku: 'CON-1', name: 'Disc', category: 'CONSUMABLES', unitOfMeasure: 'each', issued: 4, returned: 0, used: 4, unitCost: 10, value: 40 },
        { materialId: 'm-2', sku: 'CON-2', name: 'Marker', category: 'CONSUMABLES', unitOfMeasure: 'each', issued: 6, returned: 0, used: 6, unitCost: null, value: null },
      ],
      byProject: [{ projectNumber: null, projectName: null, value: 40, items: 2, unpriced: 1 }],
      byRecipient: [{ recipientId: null, name: null, type: null, value: 40, items: 2, issues: 2, unpriced: 1 }],
      byCategory: [{ category: 'CONSUMABLES', value: 40, items: 2, unpriced: 1 }],
      total: { value: 40, items: 2, unpriced: 1, negative: 0 },
    });
    await downloadConsumptionPdf('from=2026-12-01&to=2026-12-26', []);
    const sections = mockPdf.mock.calls[0]![0].sections as Array<{ heading: string; totals?: string[][] }>;
    const lastCell = (heading: string) => sections.find((s) => s.heading.startsWith(heading))!.totals![0]!.filter(Boolean).at(-1)!;
    for (const heading of ['By category', 'By project', 'By who it was issued to', 'Consumables: by item']) {
      expect(lastCell(heading)).toMatch(/\(\+1 without a price\)$/);
    }
  });
});
