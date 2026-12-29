import { describe, it, expect } from 'vitest';
import { rowsFor, whyNot, whyNotReject } from './concession-approvals.js';

const QE = ['QUALITY_ENGINEER'];
const WM = ['WORKSHOP_MANAGER'];
const given = (rows: Record<string, string>) => ({ approvals: Object.fromEntries(Object.entries(rows).map(([row, byId]) => [row, { byId, by: byId, at: '2026-12-02T08:00:00.000Z' }])) });
const concession = (rows: Record<string, string> = {}, status = 'PENDING') => ({ createdById: 'u-raiser', status, fields: given(rows) });

describe('approving a concession on screen (ADR-062)', () => {
  it('lets a Quality Engineer give Quality or Engineering, and the raiser the requester row', () => {
    expect(rowsFor(concession(), 'u-qe1', QE)).toEqual(['QUALITY', 'ENGINEERING']);
    expect(rowsFor(concession(), 'u-raiser', WM)).toEqual(['REQUESTER']);
    expect(rowsFor(concession(), 'u-other', WM)).toEqual([]);
  });

  it('keeps Engineering to a second Quality Engineer', () => {
    expect(whyNot('ENGINEERING', concession({ QUALITY: 'u-qe1' }), 'u-qe1', QE)).toContain('second Quality Engineer');
    expect(whyNot('ENGINEERING', concession({ QUALITY: 'u-qe1' }), 'u-qe2', QE)).toBeNull();
    expect(whyNot('QUALITY', concession({ ENGINEERING: 'u-qe2' }), 'u-qe2', QE)).toContain('second Quality Engineer');
  });

  it('releases only by the Workshop Manager, once the other three are given', () => {
    expect(whyNot('RELEASE', concession({ QUALITY: 'a', ENGINEERING: 'b' }), 'u-wm', WM)).toContain('once Quality, Engineering and the requester');
    expect(whyNot('RELEASE', concession({ QUALITY: 'a', ENGINEERING: 'b', REQUESTER: 'u-raiser' }), 'u-wm', WM)).toBeNull();
    expect(whyNot('RELEASE', concession({ QUALITY: 'a', ENGINEERING: 'b', REQUESTER: 'u-raiser' }), 'u-qe', QE)).toContain('Workshop Manager');
  });

  it('gives each row once, and nothing once decided', () => {
    expect(whyNot('QUALITY', concession({ QUALITY: 'u-qe1' }), 'u-qe2', QE)).toContain('already');
    expect(rowsFor(concession({}, 'APPROVED'), 'u-qe1', QE)).toEqual([]);
  });

  it('is rejected by Quality, Engineering or the release, never by the requester', () => {
    expect(whyNotReject('QUALITY', concession(), 'u-other', QE)).toBeNull();
    expect(whyNotReject('RELEASE', concession(), 'u-other', WM)).toBeNull();
    expect(whyNotReject('RELEASE', concession(), 'u-other', QE)).toContain('Workshop Manager');
    expect(whyNotReject('REQUESTER', concession(), 'u-other', WM)).toContain('withdraws');
    expect(whyNotReject('QUALITY', concession({ QUALITY: 'u-qe1' }), 'u-other', QE)).toContain('already');
  });
});

describe('nobody releases what they raised or approved (ADR-094)', () => {
  const ready = { QUALITY: 'u-qe1', ENGINEERING: 'u-qe2', REQUESTER: 'u-raiser' };
  const DIRECTOR = ['DIRECTOR', 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER'];

  it('sends one the Workshop Manager raised to the Director for release', () => {
    expect(whyNot('RELEASE', concession(ready), 'u-raiser', WM)).toContain('You raised it');
    expect(whyNot('RELEASE', concession(ready), 'u-director', DIRECTOR)).toBeNull();
  });

  it('keeps the release from whoever gave Quality or Engineering', () => {
    expect(whyNot('RELEASE', concession(ready), 'u-qe1', DIRECTOR)).toContain('You approved it for Quality or Engineering');
  });

  it('lets the Director give one of Quality and Engineering, never both', () => {
    expect(whyNot('QUALITY', concession(), 'u-director', DIRECTOR)).toBeNull();
    expect(whyNot('ENGINEERING', concession({ QUALITY: 'u-director' }), 'u-director', DIRECTOR)).toContain('second Quality Engineer');
  });

  it('has the raiser withdraw it rather than reject it at release', () => {
    expect(whyNotReject('RELEASE', concession(), 'u-raiser', WM)).toContain('withdraw');
  });
});
