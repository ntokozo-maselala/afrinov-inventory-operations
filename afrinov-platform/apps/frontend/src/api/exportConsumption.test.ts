// F14-6: a Stock used download is named by what it holds, as the server names its own.
import { describe, it, expect } from 'vitest';
import { consumptionFileName } from './exportConsumption';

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
