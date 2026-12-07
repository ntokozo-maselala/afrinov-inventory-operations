import { describe, expect, it } from 'vitest';
import { layOutBlocks } from './ProjectBlocks';

describe('layOutBlocks', () => {
  it('puts a step one column past the furthest it waits for, and steps side by side in rows', () => {
    const at = layOutBlocks([{ id: 'd', after: ['b', 'a'] }, { id: 'a' }, { id: 'b', after: ['a'] }, { id: 'c', after: ['a'] }]);
    expect(Object.fromEntries(at)).toEqual({ a: { col: 0, row: 0 }, b: { col: 1, row: 0 }, c: { col: 1, row: 1 }, d: { col: 2, row: 0 } });
  });
  it('survives a circle', () => {
    expect(layOutBlocks([{ id: 'a', after: ['b'] }, { id: 'b', after: ['a'] }]).size).toBe(2);
  });
});
