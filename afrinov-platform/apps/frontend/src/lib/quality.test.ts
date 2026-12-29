import { describe, expect, it } from 'vitest';
import { forQualityLabel, partiesSignedBy, qualityRoles, raisedInLabel, signedAnotherColumn } from './quality';

const off = (id: string) => ({ by: { id, name: id }, initials: 'X', at: '2026-12-29T08:00:00.000Z' });

describe('stand-ins in Quality, as the server decides them (ADR-094)', () => {
  it('lets the Director act as the Quality Engineer and the Workshop Manager, never the client', () => {
    expect(qualityRoles(['director']).sort()).toEqual(['DIRECTOR', 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER']);
    expect(qualityRoles(['CEO'])).toEqual(['CEO']);
    expect(partiesSignedBy({ roles: ['DIRECTOR'] })).toEqual(['A', 'B']);
  });

  it('keeps a person to one column of a step', () => {
    const step = { signOffs: { A: off('u-d') } };
    expect(signedAnotherColumn(step, 'u-d', 'B')).toBe('A');
    expect(signedAnotherColumn(step, 'u-d', 'A')).toBeNull();
    expect(signedAnotherColumn(step, 'u-qe', 'B')).toBeNull();
    expect(signedAnotherColumn(step, undefined, 'B')).toBeNull();
  });

  it('labels a record raised standing in', () => {
    expect(forQualityLabel('WORKSHOP_MANAGER')).toBe('Workshop Manager, for Quality');
    expect(forQualityLabel('DIRECTOR')).toBe('Director, for Quality');
    expect(forQualityLabel('QUALITY_ENGINEER')).toBeNull();
    expect(forQualityLabel(undefined)).toBeNull();
  });

  it("names the role a record was raised in: a stand-in for Quality, or the Director on a request", () => {
    expect(raisedInLabel('CONCESSION', { raisedAs: 'WORKSHOP_MANAGER' })).toBe('Workshop Manager, for Quality');
    expect(raisedInLabel('COC', { raisedAs: 'QUALITY_ENGINEER' })).toBeNull();
    expect(raisedInLabel('INSPECTION_REQUEST', { requestedAs: 'DIRECTOR' })).toBe('Director, standing in');
    expect(raisedInLabel('INSPECTION_REQUEST', { requestedAs: 'WORKSHOP_MANAGER' })).toBeNull();
    expect(raisedInLabel('INSPECTION_REQUEST', {})).toBeNull();
  });
});
