import { describe, expect, it } from 'vitest';
import { AlertConfigError, alertSettingsFrom } from './alert-config.js';

// Made-up identifiers in the shape Azure gives them: no real tenant.
const FULL = {
  ALERT_GRAPH_TENANT_ID: '00000000-0000-4000-8000-000000000001',
  ALERT_GRAPH_CLIENT_ID: '00000000-0000-4000-8000-000000000002',
  ALERT_GRAPH_CLIENT_SECRET: 'not-a-real-secret',
  ALERT_FROM: 'alerts@example.test',
  ALERT_TO: 'first@example.test, second@example.test',
};

describe('alertSettingsFrom', () => {
  it('logs only when nothing is set', () => {
    expect(alertSettingsFrom({})).toEqual({ mode: 'log', site: 'Afrinov OMS' });
  });

  it('emails when everything is set', () => {
    expect(alertSettingsFrom({ ...FULL, ALERT_SITE: 'stock.example.test' })).toEqual({
      mode: 'graph',
      tenantId: FULL.ALERT_GRAPH_TENANT_ID,
      clientId: FULL.ALERT_GRAPH_CLIENT_ID,
      clientSecret: FULL.ALERT_GRAPH_CLIENT_SECRET,
      from: 'alerts@example.test',
      to: ['first@example.test', 'second@example.test'],
      site: 'stock.example.test',
    });
  });

  it('refuses some but not all, naming what is missing and never the secret', () => {
    const rest = { ...FULL, ALERT_TO: '', ALERT_FROM: ' ' };
    let message = '';
    try { alertSettingsFrom(rest); } catch (err) { message = (err as Error).message; expect(err).toBeInstanceOf(AlertConfigError); }
    expect(message).toContain('missing ALERT_FROM, ALERT_TO');
    expect(message).not.toContain(FULL.ALERT_GRAPH_CLIENT_SECRET);
  });

  it.each([
    [{ ALERT_GRAPH_TENANT_ID: 'afrinov.co.za' }, /ALERT_GRAPH_TENANT_ID/],
    [{ ALERT_GRAPH_CLIENT_ID: 'my app' }, /ALERT_GRAPH_CLIENT_ID/],
    [{ ALERT_FROM: 'a@example.test, b@example.test' }, /ALERT_FROM/],
    [{ ALERT_TO: 'first@example.test; second@example.test' }, /ALERT_TO/],
    [{ ALERT_TO: ' , ,' }, /ALERT_TO must hold at least one/],
  ])('refuses a malformed value %o', (bad, pattern) => {
    expect(() => alertSettingsFrom({ ...FULL, ...bad })).toThrow(pattern);
  });
});
