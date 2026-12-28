import { describe, it, expect } from 'vitest';
import { referenceText } from './movementReference';
import { formatDateTime } from './format';
import { allReversed } from './slips';
import { describeReceipt } from './receipts';
import { saWallClock } from './dates';

const base = { type: 'ADJUSTMENT', referenceType: null, receiptNumber: null, deliveryRef: null, returnOf: null } as const;

describe('referenceText (F17-2)', () => {
  it('says what kind of record a movement belongs to in words, never its type name', () => {
    expect(referenceText({ ...base, referenceType: 'StockCount' })).toBe('Stock count');
    expect(referenceText({ ...base, referenceType: 'ToolLoan' })).toBe('Tool loan');
    expect(referenceText({ ...base, referenceType: 'Return' })).toBe('Return');
  });
  it('leaves it blank where another column already says it, or the kind is unknown', () => {
    expect(referenceText({ ...base, referenceType: 'Project' })).toBe('');
    expect(referenceText({ ...base, referenceType: 'SomethingNew' })).toBe('');
    expect(referenceText(base)).toBe('');
  });
  it('names a receipt by its number and delivery note, and a return by the issue it came from', () => {
    expect(referenceText({ ...base, type: 'RECEIPT', receiptNumber: 'GR-0007', deliveryRef: 'DN-1' })).toBe('GR-0007 · DN-1');
    const at = '2026-10-01T08:00:00.000Z';
    expect(referenceText({ ...base, type: 'RETURN', returnOf: { postedAt: at } } as never)).toBe(`Return of the issue of ${formatDateTime(at)}`);
  });
});

describe('a slip with every line reversed (F17-6)', () => {
  it('has nothing to confirm, unless it was confirmed before', () => {
    const slip = { lines: [{ reversedById: 'r-1' }, { reversedById: 'r-2' }] } as never;
    expect(allReversed(slip)).toBe(true);
    expect(allReversed({ lines: [{ reversedById: 'r-1' }, { reversedById: null }] } as never)).toBe(false);
    expect(allReversed({ lines: [] } as never)).toBe(false);
    expect(describeReceipt(null, 'Sabelo', true)).toMatchObject({ badge: 'Reversed', tone: 'neutral' });
    expect(describeReceipt(null, 'Sabelo', false).badge).toBe('Not confirmed');
  });
});

describe('saWallClock (F17-4)', () => {
  it('moves a time two hours on, so a spreadsheet that reads UTC fields shows South African time', () => {
    expect(saWallClock('2026-10-01T22:30:00.000Z').toISOString()).toBe('2026-10-02T00:30:00.000Z');
  });
});
