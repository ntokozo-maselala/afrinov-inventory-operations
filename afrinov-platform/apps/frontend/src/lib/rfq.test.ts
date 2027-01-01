// The award's reason rule on screen compares money exactly, as the server does.
import { describe, it, expect } from 'vitest';
import { awardConcerns, cents, quoteCurrency, type RfqSupplier } from './rfq';

const quote = (id: string, net: string, extra: Partial<RfqSupplier> = {}): RfqSupplier => ({
  supplierId: id, supplier: { id, name: id.toUpperCase(), currency: 'ZAR' }, quotedAt: '2026-10-29T00:00:00.000Z', declined: false,
  totals: { subtotal: net, vat: '0.00', net, unpricedLines: 0 }, ...extra,
});

describe('cents and awardConcerns', () => {
  it('reads a money string in whole cents however large', () => {
    expect(cents('690.00')).toBe(69000n);
    expect(cents('9999999999999999.99') - cents('9999999999999999.98')).toBe(1n);
  });

  it('tells apart totals a cent apart that doubles would round together', () => {
    const rfq = { suppliers: [quote('a', '9999999999999999.99'), quote('b', '9999999999999999.98')] };
    expect(awardConcerns(rfq, 'a', '2026-10-29')).toEqual(['B quoted less for every line: ZAR 9999999999999999.98 against 9999999999999999.99']);
    expect(awardConcerns(rfq, 'b', '2026-10-29')).toEqual([]);
  });

  it('weighs a quote in the currency it was given in, against others in rand before VAT', () => {
    const inEuro = quote('b', '100.00', { currency: 'EUR', randSubtotal: '2100.00' });
    expect(quoteCurrency(inEuro)).toBe('EUR');
    const rfq = { suppliers: [quote('a', '736.00', { randSubtotal: '640.00' }), inEuro] };
    expect(awardConcerns(rfq, 'a', '2026-10-29')).toEqual([]);
    expect(awardConcerns(rfq, 'b', '2026-10-29')).toEqual(["A quoted less before VAT at today's exchange rate: ZAR 640.00 against 2100.00"]);
  });

  it('says so when a currency has no exchange rate', () => {
    const rfq = { suppliers: [quote('a', '736.00'), quote('b', '100.00', { currency: 'EUR', randSubtotal: null })] };
    for (const id of ['a', 'b']) expect(awardConcerns(rfq, id, '2026-10-29')).toEqual(['There is no exchange rate for EUR, so not every quote can be compared']);
  });

  it('names who still has until the closing date to answer', () => {
    const waiting = { ...quote('b', '0'), quotedAt: null, totals: null };
    const rfq = { closingDate: '2026-11-01T00:00:00.000Z', suppliers: [quote('a', '736.00'), waiting, { ...waiting, supplierId: 'c', declined: true }] };
    expect(awardConcerns(rfq, 'a', '2026-11-01')).toEqual(['B has until 2026-11-01 to answer']);
    expect(awardConcerns(rfq, 'a', '2026-11-02')).toEqual([]);
  });
});
