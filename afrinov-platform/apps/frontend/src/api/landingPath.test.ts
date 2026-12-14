import { describe, it, expect, vi, afterEach } from 'vitest';
import { landingPathFor } from './landingPath';

const features = vi.hoisted(() => ({ procurement: true }));
vi.mock('../config/features', () => ({
  get PROCUREMENT_ENABLED() { return features.procurement; },
}));

describe('landingPathFor', () => {
  afterEach(() => { features.procurement = true; });

  it('maps known landing pages to their routes', () => {
    expect(landingPathFor('dashboard')).toBe('/');
    expect(landingPathFor('inventory')).toBe('/stock');
    expect(landingPathFor('purchase-orders')).toBe('/purchase-orders');
  });

  it('falls back to the dashboard for unknown values', () => {
    expect(landingPathFor('nope')).toBe('/');
  });

  it('maps the counter pages', () => {
    expect(landingPathFor('issue-stock')).toBe('/stock/issue');
    expect(landingPathFor('receive-stock')).toBe('/stock/receive');
  });

  it('by role, sends a technician to Issue stock and everyone else to the Dashboard', () => {
    expect(landingPathFor('by-role', ['TECHNICIAN'])).toBe('/stock/issue');
    expect(landingPathFor('by-role', ['technician'])).toBe('/stock/issue');
    for (const roles of [['STORE_CONTROLLER'], ['ADMIN'], ['TECHNICIAN', 'STORE_CONTROLLER'], ['VIEWER'], []]) {
      expect(landingPathFor('by-role', roles)).toBe('/');
    }
  });

  // ADR-073: a timekeeper captures the workshop's job cards.
  it('by role, sends a timekeeper or HR to Job cards, unless they hold another role too', () => {
    expect(landingPathFor('by-role', ['TIMEKEEPER'])).toBe('/job-cards');
    expect(landingPathFor('by-role', ['TIMEKEEPER', 'HR'])).toBe('/job-cards');
    expect(landingPathFor('by-role', ['SUPERVISOR'])).toBe('/job-cards');
    expect(landingPathFor('by-role', ['SUPERVISOR', 'STORE_CONTROLLER'])).toBe('/');
    expect(landingPathFor('by-role', ['SUPERVISOR', 'TECHNICIAN'])).toBe('/');
    expect(landingPathFor('by-role', ['TIMEKEEPER', 'STORE_CONTROLLER'])).toBe('/');
    expect(landingPathFor('dashboard', ['TIMEKEEPER'])).toBe('/');
  });

  it('by role, sends someone who only approves to the orders waiting for them', () => {
    expect(landingPathFor('by-role', ['APPROVER'])).toBe('/purchase-orders?status=mine');
    expect(landingPathFor('by-role', ['APPROVER', 'STORE_CONTROLLER'])).toBe('/');
    expect(landingPathFor('by-role', ['DIRECTOR'])).toBe('/purchase-orders?status=mine');
    expect(landingPathFor('by-role', ['CEO'])).toBe('/purchase-orders?status=mine');
    // These sign Stores orders too, so start where both kinds are counted.
    expect(landingPathFor('by-role', ['PROCUREMENT_MANAGER'])).toBe('/');
    expect(landingPathFor('by-role', ['WORKSHOP_MANAGER'])).toBe('/');
    expect(landingPathFor('by-role', ['CEO', 'WORKSHOP_MANAGER'])).toBe('/');
    expect(landingPathFor('by-role', ['PROCUREMENT_MANAGER', 'PROCUREMENT'])).toBe('/');
    features.procurement = false;
    expect(landingPathFor('by-role', ['APPROVER'])).toBe('/');
  });

  it('falls back to the dashboard for purchase orders when procurement is disabled', () => {
    features.procurement = false;
    expect(landingPathFor('purchase-orders')).toBe('/');
  });
});
