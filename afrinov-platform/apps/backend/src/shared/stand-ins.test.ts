import { describe, expect, it } from 'vitest';
import { DUTIES, actingAs, holdersOf, mayDo, type Duty } from './stand-ins.js';

const duty: Duty = { usual: 'WORKSHOP_MANAGER', standIns: ['DIRECTOR', 'CEO'] };

describe('stand-ins (ADR-090)', () => {
  it('lets the usual role do the duty, not standing in', () => {
    expect(actingAs(duty, ['WORKSHOP_MANAGER'])).toEqual({ standIn: false });
  });

  it('lets a stand-in do it, marked as standing in', () => {
    expect(actingAs(duty, ['DIRECTOR'])).toEqual({ standIn: true });
    expect(actingAs(duty, ['CEO', 'VIEWER'])).toEqual({ standIn: true });
  });

  it('counts someone who holds the usual role as the usual person, whatever else they hold', () => {
    expect(actingAs(duty, ['DIRECTOR', 'WORKSHOP_MANAGER'])).toEqual({ standIn: false });
  });

  it('refuses anyone else, Admin included', () => {
    expect(actingAs(duty, ['ADMIN'])).toBeNull();
    expect(actingAs(duty, [])).toBeNull();
    expect(mayDo(duty, ['ADMIN'])).toBe(false);
    expect(mayDo(duty, ['CEO'])).toBe(true);
  });

  it('lists the usual role first', () => {
    expect(holdersOf(duty)).toEqual(['WORKSHOP_MANAGER', 'DIRECTOR', 'CEO']);
  });

  it('keeps who covers whom as it was before the rule was shared', () => {
    expect(holdersOf(DUTIES.approveProjectIssue)).toEqual(['WORKSHOP_MANAGER', 'DIRECTOR']);
    expect(holdersOf(DUTIES.approveTime)).toEqual(['WORKSHOP_MANAGER', 'DIRECTOR']);
    expect(holdersOf(DUTIES.signProjectOrder)).toEqual(['PROCUREMENT_MANAGER', 'CEO', 'WORKSHOP_MANAGER']);
    expect(holdersOf(DUTIES.countersignProjectOrder)).toEqual(['DIRECTOR', 'CEO', 'WORKSHOP_MANAGER']);
    expect(holdersOf(DUTIES.signStoresOrder)).toEqual(['PROCUREMENT_MANAGER', 'WORKSHOP_MANAGER']);
  });
});
