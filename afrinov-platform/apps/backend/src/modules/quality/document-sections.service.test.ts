import { describe, expect, it } from 'vitest';
import { codeOf, sectionKey } from './document-sections.service.js';

describe('data pack sections (ADR-079)', () => {
  it('compares names whatever their case, spacing or punctuation', () => {
    expect(sectionKey('  Hardness   Reports ')).toBe(sectionKey('hardness reports'));
    expect(sectionKey('NDE reports & procedures')).toBe(sectionKey('NDE reports, procedures'));
    expect(sectionKey('Hardness reports')).not.toBe(sectionKey('Hardness report sheets'));
    // Accents aside, letters of any script count: two names in another script aren't one name.
    expect(sectionKey('Rapports de contrôle')).toBe(sectionKey('rapports de controle'));
    expect(sectionKey('検査記録')).not.toBe(sectionKey('材料証明'));
    expect(sectionKey('検査記録')).not.toBe('');
  });

  it("makes a section's code from its name, never one already taken", () => {
    expect(codeOf('Hardness reports', new Set())).toBe('HARDNESS_REPORTS');
    expect(codeOf('Hardness reports', new Set(['HARDNESS_REPORTS']))).toBe('HARDNESS_REPORTS_2');
    expect(codeOf('3.1 certificates', new Set())).toBe('S_3_1_CERTIFICATES');
    expect(codeOf('***', new Set())).toBe('SECTION');
    expect(codeOf('x'.repeat(200), new Set())).toMatch(/^[A-Z][A-Z0-9_]{0,59}$/);
  });
});
