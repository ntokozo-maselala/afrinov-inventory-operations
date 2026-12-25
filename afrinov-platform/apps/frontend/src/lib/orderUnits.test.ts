import { describe, it, expect } from 'vitest';
import { unitTotals, unitTotalsText } from './orderUnits';

const line = (orderedQty: string, unitOfMeasure: string) => ({ orderedQty, material: { unitOfMeasure } });

describe('an order\'s quantities, unit by unit (F11-3)', () => {
  it('never adds litres and pairs together', () => {
    expect(unitTotalsText([line('35', 'l'), line('28', 'pair')])).toBe('35 l · 28 pair');
  });

  it('adds lines in the same unit, in the order the units first appear', () => {
    expect(unitTotals([line('460', 'each'), line('12.5', 'kg'), line('420', 'each')])).toEqual([{ unit: 'each', qty: '880' }, { unit: 'kg', qty: '12.5' }]);
    expect(unitTotalsText([line('460', 'each'), line('420', 'each')])).toBe('880 each');
  });

  it('adds to the fourth decimal place exactly, where floating point would not', () => {
    expect(unitTotals([line('0.1', 'l'), line('0.2', 'l')])).toEqual([{ unit: 'l', qty: '0.3' }]);
    expect(unitTotals([line('0.0001', 'kg'), line('0.0002', 'kg')])).toEqual([{ unit: 'kg', qty: '0.0003' }]);
    expect(unitTotals([line('1.2345', 'm'), line('2.0005', 'm')])).toEqual([{ unit: 'm', qty: '3.235' }]);
    // A figure past 15 significant digits keeps its last place, which Number would round away.
    expect(unitTotals([line('123456789012.3456', 'kg'), line('0.0001', 'kg')])).toEqual([{ unit: 'kg', qty: '123456789012.3457' }]);
    expect(unitTotals([line('9007199254740.9931', 'm'), line('0.0001', 'm')])).toEqual([{ unit: 'm', qty: '9007199254740.9932' }]);
    // The text is pinned, not built with the formatter: digits grouped by a
    // no-break space, a decimal comma, and every place kept (through Number
    // it would read "…740,994").
    expect(unitTotalsText([line('1234.5', 'kg')])).toBe('1\u00a0234,5 kg');
    expect(unitTotalsText([line('9007199254740.9931', 'm'), line('0.0001', 'm'), line('28', 'pair')])).toBe('9\u00a0007\u00a0199\u00a0254\u00a0740,9932 m · 28 pair');
  });

  it('marks a line with no unit', () => {
    expect(unitTotals([{ orderedQty: '3' }])).toEqual([{ unit: '—', qty: '3' }]);
  });
});
