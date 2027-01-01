import { describe, expect, it } from 'vitest';
import { orderDateAfter } from './order-date.js';

const d = (day: string) => new Date(`${day}T00:00:00Z`);
const mixed = { expected: d('2027-01-29'), lines: [d('2027-01-22'), null] };

describe('orderDateAfter: an order has one delivery date', () => {
  it('takes the latest of the dates sent', () => {
    expect(orderDateAfter({ expected: d('2027-01-22'), lines: [d('2027-01-29'), null] })).toEqual(d('2027-01-29'));
    expect(orderDateAfter({ expected: d('2027-02-05'), lines: [d('2027-01-29')] })).toEqual(d('2027-02-05'));
  });

  it('moves the order to a date sent alone, later or earlier', () => {
    const kept = { expected: d('2027-01-29'), lines: [null, null] };
    expect(orderDateAfter({ expected: d('2027-02-05') }, kept)).toEqual(d('2027-02-05'));
    expect(orderDateAfter({ expected: d('2027-01-22') }, kept)).toEqual(d('2027-01-22'));
    expect(orderDateAfter({ lines: [d('2027-01-15')] }, kept)).toEqual(d('2027-01-15'));
  });

  it('settles dates that differ on the latest when none is sent', () => {
    expect(orderDateAfter({}, mixed)).toEqual(d('2027-01-29'));
    expect(orderDateAfter({}, { expected: d('2027-01-10'), lines: [d('2027-01-29'), d('2027-01-22')] })).toEqual(d('2027-01-29'));
    expect(orderDateAfter({ lines: [null] }, mixed)).toEqual(d('2027-01-29'));
  });

  it('is cleared only by sending null for the expected delivery', () => {
    expect(orderDateAfter({ expected: null }, mixed)).toBeNull();
    expect(orderDateAfter({ expected: null, lines: [d('2027-01-22')] }, mixed)).toEqual(d('2027-01-22'));
    expect(orderDateAfter({})).toBeNull();
  });
});
