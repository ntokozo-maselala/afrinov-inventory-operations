import { describe, expect, it } from 'vitest';
import { layOutBlocks, linkPath } from './ProjectBlocks';

describe('linkPath', () => {
  it('runs a link past other columns under its row, where no block hides it', () => {
    expect(linkPath({ col: 0, row: 0 }, { col: 1, row: 0 })).toBe('M200 46 H228 V46 H255');
    // Blocks are 92 high and 20 apart: 102 is the middle of the gap.
    expect(linkPath({ col: 0, row: 0 }, { col: 2, row: 0 })).toBe('M200 46 H228 V102 H484 V46 H511');
  });
});

describe('layOutBlocks', () => {
  it('puts a step one column past the furthest it waits for, and steps side by side in rows', () => {
    const at = layOutBlocks([{ id: 'd', after: ['b', 'a'] }, { id: 'a' }, { id: 'b', after: ['a'] }, { id: 'c', after: ['a'] }]);
    expect(Object.fromEntries(at)).toEqual({ a: { col: 0, row: 0 }, b: { col: 1, row: 0 }, c: { col: 1, row: 1 }, d: { col: 2, row: 0 } });
  });
  it('survives a circle', () => {
    expect(layOutBlocks([{ id: 'a', after: ['b'] }, { id: 'b', after: ['a'] }]).size).toBe(2);
  });
});
