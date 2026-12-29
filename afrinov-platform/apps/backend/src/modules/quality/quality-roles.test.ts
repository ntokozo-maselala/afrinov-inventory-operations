import { describe, expect, it } from 'vitest';
import { printedAs, qualityRoles, raisedAs, raisedAsOf, standsInForQuality, standsInForWorkshop } from './quality-roles.js';

describe('who acts in Quality (ADR-094)', () => {
  it('lets the Director act as the Quality Engineer and the Workshop Manager, never the client', () => {
    expect(qualityRoles(['DIRECTOR']).sort()).toEqual(['DIRECTOR', 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER']);
    expect(qualityRoles(['DIRECTOR'])).not.toContain('CLIENT');
  });

  it('leaves everyone else with their own roles', () => {
    for (const roles of [['WORKSHOP_MANAGER'], ['QUALITY_ENGINEER'], ['CLIENT'], ['ADMIN'], ['CEO'], ['PROJECT_MANAGER']]) {
      expect(qualityRoles(roles)).toEqual(roles);
    }
  });

  it('raises a record of Quality\'s as the Quality Engineer first, else the Workshop Manager, else the Director', () => {
    expect(raisedAs(['QUALITY_ENGINEER', 'WORKSHOP_MANAGER'])).toBe('QUALITY_ENGINEER');
    expect(raisedAs(['WORKSHOP_MANAGER', 'DIRECTOR'])).toBe('WORKSHOP_MANAGER');
    expect(raisedAs(['DIRECTOR'])).toBe('DIRECTOR');
    expect(raisedAs(['ADMIN'])).toBeNull();
    expect(raisedAs(['CLIENT'])).toBeNull();
  });

  it('prints a stand-in "for Quality", and the Quality Engineer by name alone', () => {
    expect(printedAs('Thandi Mokoena', 'WORKSHOP_MANAGER')).toBe('Thandi Mokoena, Workshop Manager, for Quality');
    expect(printedAs('Sipho Dube', 'DIRECTOR')).toBe('Sipho Dube, Director, for Quality');
    expect(printedAs('Lerato Khumalo', 'QUALITY_ENGINEER')).toBe('Lerato Khumalo');
    expect(printedAs('Lerato Khumalo', undefined)).toBe('Lerato Khumalo');
    expect(raisedAsOf('anything')).toBe('QUALITY_ENGINEER');
  });

  it('counts the Director as standing in only without the role', () => {
    expect(standsInForWorkshop(['DIRECTOR'])).toBe(true);
    expect(standsInForWorkshop(['DIRECTOR', 'WORKSHOP_MANAGER'])).toBe(false);
    expect(standsInForQuality(['DIRECTOR'])).toBe(true);
    expect(standsInForQuality(['QUALITY_ENGINEER'])).toBe(false);
  });
});
