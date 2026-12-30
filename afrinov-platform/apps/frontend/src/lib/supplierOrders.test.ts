import { describe, it, expect } from 'vitest';
import { totalsByUnit, totalsText } from './supplierOrders';

const line = (orderedQty: string, receivedQty: string, unitOfMeasure: string) => ({ orderedQty, receivedQty, material: { unitOfMeasure } });

describe('supplier order totals (F21-4)', () => {
  it('totals each unit apart, never adding units together', () => {
    const lines = [line('200', '200', 'each'), line('25', '25', 'kg'), line('500', '250', 'each')];
    expect(totalsByUnit(lines, 'orderedQty')).toEqual([{ unit: 'each', total: '700' }, { unit: 'kg', total: '25' }]);
    expect(totalsText(lines, 'receivedQty')).toBe('450 each · 25 kg');
  });

  it('adds part-units exactly', () => {
    const lines = [line('0.1', '0', 'm'), line('0.2', '0', 'm'), line('1234.5678', '0', 'm')];
    expect(totalsByUnit(lines, 'orderedQty')).toEqual([{ unit: 'm', total: '1234.8678' }]);
  });

  it('reads nought with no lines', () => {
    expect(totalsText([], 'orderedQty')).toBe('0');
  });
});
