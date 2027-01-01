// RFQ numbers follow the Manhours and Material workbook's document numbers:
// AFRI-02A-<project>-02-<nn> for a project, RFQ-<nnnn> without one.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/db.js', () => ({ prisma: {} }));

const { nextRfqNumber, rfqNumberPrefix, todayInSouthAfrica, addDays, awardConcerns, quoteInRand, orderFellThrough } = await import('./rfq.service.js');

describe('RFQ dates', () => {
  it("takes today in South Africa, two hours ahead of the server's UTC clock", () => {
    expect(todayInSouthAfrica(new Date('2026-10-28T21:59:00Z'))).toBe('2026-10-28');
    expect(todayInSouthAfrica(new Date('2026-10-28T22:30:00Z'))).toBe('2026-10-29');
  });

  it('counts days across month and year ends', () => {
    expect(addDays('2026-10-28', 4)).toBe('2026-11-01');
    expect(addDays('2026-12-30', 4)).toBe('2027-01-03');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('RFQ numbers', () => {
  it('takes the digits of an AFRI-<digits> project, as the workbook files are named', () => {
    expect(rfqNumberPrefix('AFRI-1325')).toBe('AFRI-02A-1325-02-');
    expect(rfqNumberPrefix('AFRI-1094')).toBe('AFRI-02A-1094-02-');
  });

  it('keeps any other project number whole, so two projects never share a sequence', () => {
    expect(rfqNumberPrefix('1325')).toBe('RFQ-1325-');
    expect(rfqNumberPrefix('afri-1325')).toBe('RFQ-afri-1325-');
    expect(rfqNumberPrefix('P-77')).toBe('RFQ-P-77-');
    expect(nextRfqNumber('1325', ['AFRI-02A-1325-02-04'])).toBe('RFQ-1325-01');
    expect(nextRfqNumber('AFRI-1325', ['RFQ-1325-04'])).toBe('AFRI-02A-1325-02-01');
    // Project 0001's RFQs are not RFQs without a project.
    expect(nextRfqNumber(null, ['RFQ-0001-07'])).toBe('RFQ-0001');
  });

  it('starts each project at 01 and goes one past the highest issued', () => {
    expect(nextRfqNumber('AFRI-1325', [])).toBe('AFRI-02A-1325-02-01');
    expect(nextRfqNumber('AFRI-1325', ['AFRI-02A-1325-02-01', 'AFRI-02A-1325-02-03'])).toBe('AFRI-02A-1325-02-04');
  });

  it("counts only the project's own numbers", () => {
    expect(nextRfqNumber('AFRI-1325', ['AFRI-02A-1402-02-07', 'RFQ-0009'])).toBe('AFRI-02A-1325-02-01');
    // A project whose number starts like another's is not counted with it.
    expect(nextRfqNumber('AFRI-13', ['AFRI-02A-1325-02-05'])).toBe('AFRI-02A-13-02-01');
  });

  it('numbers RFQs without a project RFQ-0001 onwards', () => {
    expect(nextRfqNumber(null, [])).toBe('RFQ-0001');
    expect(nextRfqNumber(undefined, ['RFQ-0001', 'RFQ-0012', 'RFQ-draft'])).toBe('RFQ-0013');
  });

  it('runs past 99 on a busy project rather than repeating a number', () => {
    expect(nextRfqNumber('AFRI-1325', ['AFRI-02A-1325-02-99'])).toBe('AFRI-02A-1325-02-100');
  });
});

describe('awardConcerns', () => {
  const quote = (supplierId: string, net: string | null, extra: Record<string, unknown> = {}) => ({
    supplierId, name: supplierId.toUpperCase(), currency: 'ZAR', quoted: net !== null, answered: net !== null, net, rand: net, unpricedLines: 0, validUntil: null, ...extra,
  });
  const quotes = [quote('a', '736.00'), quote('b', '690.00'), quote('c', '600.00', { unpricedLines: 1 }), quote('d', '500.00', { currency: 'EUR', rand: '600.00' }), quote('e', null)];

  it('needs no reason for the lowest complete quote', () => {
    expect(awardConcerns(quotes.filter((q) => q.supplierId !== 'd'), 'b', '2026-10-29')).toEqual([]);
    // Nor for the lowest in rand, though its own currency's figure can't be compared as it stands.
    expect(awardConcerns(quotes, 'd', '2026-10-29')).toEqual([]);
  });

  it('asks why for a dearer quote, one with lines not priced, or one that has run out', () => {
    const rand = quotes.filter((q) => q.currency === 'ZAR');
    expect(awardConcerns(rand, 'a', '2026-10-29')).toEqual(['B quoted less for every line: ZAR 690.00 against 736.00']);
    expect(awardConcerns(quotes, 'c', '2026-10-29')).toEqual(["C didn't price 1 line: the order has it without a price"]);
    expect(awardConcerns([quote('b', '690.00', { validUntil: '2026-10-01' })], 'b', '2026-10-29')).toEqual(["B's quote ran out on 2026-10-01"]);
  });

  it('tells apart totals a cent apart however large, which doubles would round together', () => {
    const big = [quote('a', '9999999999999999.99'), quote('b', '9999999999999999.98')];
    expect(Number('9999999999999999.99')).toBe(Number('9999999999999999.98'));
    expect(awardConcerns(big, 'a', '2026-10-29')).toEqual(['B quoted less for every line: ZAR 9999999999999999.98 against 9999999999999999.99']);
  });
});

// Reasons the walkthrough of 31 December 2026 found missing (ADR-097).
describe('awardConcerns across currencies and before everyone answered', () => {
  const quote = (supplierId: string, net: string | null, extra: Record<string, unknown> = {}) => ({
    supplierId, name: supplierId.toUpperCase(), currency: 'ZAR', quoted: net !== null, answered: net !== null, net, rand: net, unpricedLines: 0, validUntil: null, ...extra,
  });
  const steel = quote('steel', '2875.00', { rand: '2500.00' });
  const dollars = quote('dollars', '2200.00', { currency: 'USD', rand: '40040.00' });

  it('asks why for a quote dearer in rand before VAT, whichever currency it is in', () => {
    expect(awardConcerns([steel, dollars], 'dollars', '2026-12-31')).toEqual(["STEEL quoted less before VAT at today's exchange rate: ZAR 2500.00 against 40040.00"]);
    expect(awardConcerns([steel, dollars], 'steel', '2026-12-31')).toEqual([]);
    // Before VAT: this dollar quote is above the rand one's net, but below what it charges before VAT.
    expect(awardConcerns([steel, quote('d', '130.00', { currency: 'USD', rand: '2400.00' })], 'steel', '2026-12-31'))
      .toEqual(["D quoted less before VAT at today's exchange rate: ZAR 2400.00 against 2500.00"]);
  });

  it('leaves out an incomplete quote in another currency, and names only the cheapest', () => {
    const others = [quote('p', '1.00', { currency: 'USD', rand: '18.00', unpricedLines: 1 }), quote('q', '20.00', { currency: 'USD', rand: '364.00' }), quote('r', '10.00', { currency: 'EUR', rand: '200.00' })];
    expect(awardConcerns([steel, ...others], 'steel', '2026-12-31')).toEqual(["R quoted less before VAT at today's exchange rate: ZAR 200.00 against 2500.00"]);
  });

  it('says so when a currency has no exchange rate, rather than passing it over', () => {
    const noRate = quote('d', '10.00', { currency: 'USD', rand: null });
    const says = ['There is no exchange rate for USD, so not every quote can be compared'];
    expect(awardConcerns([steel, noRate], 'steel', '2026-12-31')).toEqual(says);
    expect(awardConcerns([steel, noRate], 'd', '2026-12-31')).toEqual(says);
    // On its own there is nothing to compare it with.
    expect(awardConcerns([noRate], 'd', '2026-12-31')).toEqual([]);
  });

  it('names who still has until the closing date, that day included, and nobody after it', () => {
    const quotes = [steel, quote('late', null), quote('no', null, { answered: true })];
    expect(awardConcerns(quotes, 'steel', '2026-12-31', '2027-01-04')).toEqual(['LATE has until 2027-01-04 to answer']);
    expect(awardConcerns([...quotes, quote('later', null)], 'steel', '2027-01-04', '2027-01-04')).toEqual(['LATE, LATER have until 2027-01-04 to answer']);
    expect(awardConcerns(quotes, 'steel', '2027-01-05', '2027-01-04')).toEqual([]);
  });

  it('works a quote out in rand to the cent, and leaves it blank without a rate', () => {
    expect(quoteInRand('10.05', 'USD', { USD: 18.25 })).toBe('183.41');
    expect(quoteInRand('10.05', 'ZAR', {})).toBe('10.05');
    expect(quoteInRand('10.05', 'EUR', { EUR: 0 })).toBeNull();
    expect(quoteInRand('10.05', 'GBP', { GBP: NaN })).toBeNull();
  });

  it('takes only an awarded RFQ whose order was cancelled as open again', () => {
    expect(orderFellThrough({ status: 'AWARDED', purchaseOrder: { status: 'CANCELLED' } })).toBe(true);
    expect(orderFellThrough({ status: 'AWARDED', purchaseOrder: { status: 'DRAFT' } })).toBe(false);
    expect(orderFellThrough({ status: 'CANCELLED', purchaseOrder: null })).toBe(false);
  });
});
