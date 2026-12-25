import { describe, it, expect } from 'vitest';
import { unitTotals, unitTotalsText } from './orderUnits';

const line = (orderedQty: string, unitOfMeasure: string) => ({ orderedQty, material: { unitOfMeasure } });

describe('an order\'s quantities, unit by unit (F11-3)', () => {
  it('never adds litres and pairs together', () => {
    expect(unitTotalsText([line('35', 'l'), line('28', 'pair')])).toBe('35 l · 28 pair');
  });

  it('adds lines in the same unit, in the order the units first appear', () => {
    expect(unitTotals([line('460', 'each'), line('12.5', 'kg'), line('420', 'each')])).toEqual([{ unit: 'each', qty: 880 }, { unit: 'kg', qty: 12.5 }]);
    expect(unitTotalsText([line('460', 'each'), line('420', 'each')])).toBe('880 each');
  });

  it('keeps a measured sum to four places, and marks a line with no unit', () => {
    expect(unitTotals([line('0.1', 'l'), line('0.2', 'l')])).toEqual([{ unit: 'l', qty: 0.3 }]);
    expect(unitTotals([{ orderedQty: '3' }])).toEqual([{ unit: '—', qty: 3 }]);
  });
});
