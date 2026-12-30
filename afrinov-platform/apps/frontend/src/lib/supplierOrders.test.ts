import { describe, it, expect } from 'vitest';
import { totalsByUnit, totalsText } from './supplierOrders';

const line = (orderedQty: string, receivedQty: string, unitOfMeasure: string) => ({ orderedQty, receivedQty, material: { unitOfMeasure } });

describe('supplier order totals (F21-4)', () => {
  it('totals each unit apart, never adding units together', () => {
    const lines = [line('200', '200', 'each'), line('25', '25', 'kg'), line('500', '250', 'each')];
    expect(totalsByUnit(lines, 'orderedQty')).toEqual([{ unit: 'each', total: '700' }, { unit: 'kg', total: '25' }]);
    expect(totalsText(lines, 'receivedQty')).toBe('450 each · 25 kg');
  });

  it('adds part-units exactly, where floating point would not', () => {
    // 0.1 + 0.2 + 0.0001 is 0.30010000000000003 in floating point.
    expect(totalsByUnit([line('0.1', '0', 'm'), line('0.2', '0', 'm'), line('0.0001', '0', 'm')], 'orderedQty')).toEqual([{ unit: 'm', total: '0.3001' }]);
    expect(totalsByUnit([line('9007199254740.9931', '0', 'm'), line('0.0001', '0', 'm')], 'orderedQty')).toEqual([{ unit: 'm', total: '9007199254740.9932' }]);
  });

  it('marks a missing unit as unknown, never as each', () => {
    const lines = [line('3', '1', ''), { orderedQty: '2', receivedQty: '2', material: {} }, line('4', '0', 'each')];
    expect(totalsByUnit(lines, 'orderedQty')).toEqual([{ unit: '—', total: '5' }, { unit: 'each', total: '4' }]);
  });

  it('reads nought with no lines', () => {
    expect(totalsText([], 'orderedQty')).toBe('0');
  });
});
