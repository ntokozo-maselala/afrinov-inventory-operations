import { describe, it, expect } from 'vitest';
import { referenceText } from './movementReference';

import { allReversed } from './slips';
import { describeReceipt } from './receipts';
import { saWallClock } from './dates';

const base = { type: 'ADJUSTMENT', referenceType: null, receiptNumber: null, supplierName: null, deliveryRef: null, returnOf: null } as const;

describe('referenceText (F17-2)', () => {
  it('says what kind of record a movement belongs to in words, never its type name', () => {
    expect(referenceText({ ...base, referenceType: 'StockCount' })).toBe('Stock count');
    expect(referenceText({ ...base, referenceType: 'ToolLoan' })).toBe('Tool loan');
    expect(referenceText({ ...base, referenceType: 'Return' })).toBe('Return');
  });
  it('leaves it blank where another column already says it, and puts a kind it has no words for in words all the same', () => {
    expect(referenceText({ ...base, referenceType: 'Project' })).toBe('');
    expect(referenceText({ ...base, referenceType: 'SupplierReturn' })).toBe('Supplier return');
    expect(referenceText(base)).toBe('');
  });
  it('says what the Excel says: a receipt by number, supplier and delivery note, a return by the issue it came from, in South African time', () => {
    expect(referenceText({ ...base, type: 'RECEIPT', receiptNumber: 'GR-0007', supplierName: 'Hydroscand', deliveryRef: 'DN-1' })).toBe('GR-0007 · Hydroscand · DN-1');
    // 22:30 UTC is 00:30 the next day in South Africa, wherever the browser is.
    const returnOf = { id: 'tx-1', postedAt: '2026-09-30T22:30:00.000Z', issueId: 'iss-1', locationName: 'Rack A' };
    expect(referenceText({ ...base, type: 'RETURN', returnOf })).toBe('Return on the issue of 01 Oct 2026, 00:30 from Rack A');
    expect(referenceText({ ...base, type: 'USED_UP', returnOf })).toBe('Mark on the issue of 01 Oct 2026, 00:30 from Rack A');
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
    // Confirmed before every line was reversed: the confirmation stands.
    const pin = { method: 'PIN', signerId: 'r-1', signerName: 'Sabelo', collectedFor: false, reason: null, note: null, confirmedAt: '2026-10-01T08:00:00.000Z', capturedByName: 'Vusi', hasImage: false, imageRemoved: false, changed: true } as const;
    expect(describeReceipt(pin, 'Sabelo', true).badge).not.toBe('Reversed');
    expect(describeReceipt(pin, 'Sabelo', true).badge).toBe(describeReceipt(pin, 'Sabelo', false).badge);
  });
});

describe('saWallClock (F17-4)', () => {
  it('moves a time two hours on, so a spreadsheet that reads UTC fields shows South African time', () => {
    expect(saWallClock('2026-10-01T22:30:00.000Z').toISOString()).toBe('2026-10-02T00:30:00.000Z');
  });
});
