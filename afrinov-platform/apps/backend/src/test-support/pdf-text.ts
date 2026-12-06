// The text a pdfkit print shows, for tests that check what a form says and not only that it rendered. pdfkit writes
// standard-font (Helvetica) text as hex strings in TJ arrays inside Flate-compressed content streams; this inflates
// each stream and joins each array's strings, one line per text-showing operator. Good enough to find a name or a
// phrase; not a general PDF parser (no embedded fonts, no layout).
import { inflateSync } from 'node:zlib';

export function pdfText(pdf: Uint8Array | Buffer): string {
  const raw = Buffer.from(pdf);
  const out: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf('stream', at, 'latin1');
    if (start < 0) break;
    const bodyStart = start + (raw[start + 6] === 0x0d ? 8 : 7);
    const end = raw.indexOf('endstream', bodyStart, 'latin1');
    if (end < 0) break;
    at = end + 9;
    let body: Buffer;
    try { body = inflateSync(raw.subarray(bodyStart, end)); } catch { continue; }
    const content = body.toString('latin1');
    for (const m of content.matchAll(/\[((?:<[0-9a-fA-F]*>|\([^)]*\)|[-\d.\s])*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj|\(([^)]*)\)\s*Tj/g)) {
      const parts = m[1] !== undefined ? [...m[1].matchAll(/<([0-9a-fA-F]*)>|\(([^)]*)\)/g)].map((p) => (p[1] !== undefined ? hex(p[1]) : p[2]!)) : [m[2] !== undefined ? hex(m[2]) : m[3]!];
      out.push(parts.join(''));
    }
  }
  return out.join('\n');
}

const hex = (h: string) => Buffer.from(h, 'hex').toString('latin1');
