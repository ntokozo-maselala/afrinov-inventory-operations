// A search box that matches words, not letters (F13-7): each word typed must
// start a word in the text, so "rack b" finds Rack B and not "bolts" in
// Rack A. A single letter or digit must be a whole word ("b" is Rack B's, not
// the start of "bolts"); a longer word may be the start of one ("bol" finds
// bolts). Words are split on anything that isn't a letter or digit, so
// "fs-001" and "001" both find FS-001.

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when every word of `query` starts a word of `text`; an empty query matches everything. */
export function matchesWords(text: string, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = text.toLowerCase();
  return words.every((w) => {
    // Counted in code points, so a letter outside the basic plane is one letter too.
    const whole = [...w].length === 1 ? '(?![\\p{L}\\p{N}])' : '';
    return new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}${whole}`, 'u').test(hay);
  });
}
