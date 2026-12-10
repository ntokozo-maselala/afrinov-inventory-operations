import { describe, expect, it } from 'vitest';
import { shownType } from './FilePreview';

describe('shownType', () => {
  it('shows only a PDF, JPEG or PNG, by the type served, else by the name', () => {
    expect(shownType('application/pdf', 'x.bin')).toBe('application/pdf');
    expect(shownType('image/png; charset=binary', 'x')).toBe('image/png');
    expect(shownType('application/octet-stream', 'Gauge.JPG')).toBe('image/jpeg');
    expect(shownType('text/html', 'page.html')).toBeNull();
    expect(shownType('', 'notes.txt')).toBeNull();
  });
});
