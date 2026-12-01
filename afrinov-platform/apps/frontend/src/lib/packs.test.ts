import { describe, it, expect } from 'vitest';
import { describePack, inPacks, packPlural } from './packs';
import { formatNumber } from './format';

// ADR-048: stock stays in the unit; the pack is shown beside it.
describe('packs', () => {
  it('says what a quantity makes in packs', () => {
    // Numbers as the app writes them everywhere (formatNumber).
    expect(inPacks(7.5, '5', 'tin')).toBe(`${formatNumber(1.5)} tins`);
    expect(inPacks(5, 5, 'tin')).toBe('1 tin');
    expect(inPacks(75, '25', 'box')).toBe('3 boxes');
    expect(inPacks(10, '3', 'drum')).toBe(`${formatNumber(3.33)} drums`);
  });

  it('says nothing for an item with no pack', () => {
    expect(inPacks(7.5, null, null)).toBeNull();
    expect(inPacks(7.5, '0', 'tin')).toBeNull();
    expect(inPacks(7.5, '5', '')).toBeNull();
    expect(describePack('l', null, null)).toBeNull();
  });

  it('describes the pack in words, and makes a plural', () => {
    expect(describePack('l', '5.0000', 'tin')).toBe('a tin of 5 l');
    expect(packPlural('bag', 2)).toBe('bags');
    expect(packPlural('box', 2)).toBe('boxes');
    expect(packPlural('tin', 1)).toBe('tin');
  });
});
