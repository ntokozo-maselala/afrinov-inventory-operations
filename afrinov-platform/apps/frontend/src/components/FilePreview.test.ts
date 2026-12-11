import { describe, expect, it, vi } from 'vitest';
import { printPdf, shownType } from './FilePreview';

describe('shownType', () => {
  it('shows only a PDF, JPEG or PNG, by the type served, else by the name', () => {
    expect(shownType('application/pdf', 'x.bin')).toBe('application/pdf');
    expect(shownType('image/png; charset=binary', 'x')).toBe('image/png');
    expect(shownType('application/octet-stream', 'Gauge.JPG')).toBe('image/jpeg');
    expect(shownType('text/html', 'page.html')).toBeNull();
    expect(shownType('', 'notes.txt')).toBeNull();
  });
});

describe('printPdf', () => {
  it('prints the frame, and opens the PDF in a tab of its own when the browser won\'t let the frame print', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const print = vi.fn();
    printPdf({ contentWindow: { print } } as unknown as HTMLIFrameElement, 'blob:x');
    expect(print).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    const refused = vi.fn(() => { throw new DOMException('Blocked a frame', 'SecurityError'); });
    printPdf({ contentWindow: { print: refused } } as unknown as HTMLIFrameElement, 'blob:x');
    expect(open).toHaveBeenCalledWith('blob:x', '_blank', 'noopener');
    open.mockRestore();
  });
});
