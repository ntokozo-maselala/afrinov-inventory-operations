import { describe, it, expect } from 'vitest';
import { matchesWords } from './wordSearch';

describe('matchesWords', () => {
  const bolts = 'FS-001 Hex bolts M16 x 60 Rack A';
  const nuts = 'FS-002 Hex nuts M16 Rack A Rack B';
  it('matches every word at the start of a word', () => {
    expect(matchesWords(nuts, 'rack b')).toBe(true);
    expect(matchesWords(bolts, 'rack b')).toBe(false);
    expect(matchesWords(bolts, 'bol')).toBe(true);
    expect(matchesWords(bolts, 'olts')).toBe(false);
  });
  it('takes a single letter or digit as a whole word only', () => {
    expect(matchesWords(bolts, 'b')).toBe(false);
    expect(matchesWords(bolts, 'x')).toBe(true);
    expect(matchesWords(bolts, '6')).toBe(false);
  });
  it('finds codes by any part between hyphens', () => {
    expect(matchesWords(bolts, 'fs-001')).toBe(true);
    expect(matchesWords(bolts, '001')).toBe(true);
    expect(matchesWords(bolts, 'm16 hex')).toBe(true);
  });
  it('matches everything when nothing is typed, and treats symbols as text', () => {
    expect(matchesWords(bolts, '  ')).toBe(true);
    expect(matchesWords('Wire 1,2 mm (spool)', '(spool')).toBe(true);
    expect(matchesWords(bolts, '.*')).toBe(false);
  });
});
