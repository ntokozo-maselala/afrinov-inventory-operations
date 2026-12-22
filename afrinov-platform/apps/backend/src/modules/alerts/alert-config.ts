// Where alerts go (ADR-088): by email through Microsoft Graph, when all five
// ALERT_GRAPH_* / ALERT_* settings are given, else to the log only. Some but
// not all is a mistake that would silently send nothing, so it is refused at
// start (loadConfig). The secret is never logged or returned.

export interface GraphAlertSettings {
  mode: 'graph';
  tenantId: string;
  clientId: string;
  clientSecret: string;
  /** The mailbox the app may send as (an application access policy limits it to this one). */
  from: string;
  to: string[];
  /** Names the system in each subject, so two installs can't be confused. */
  site: string;
}

export type AlertSettings = GraphAlertSettings | { mode: 'log'; site: string };

export class AlertConfigError extends Error {}

const GRAPH_KEYS = ['ALERT_GRAPH_TENANT_ID', 'ALERT_GRAPH_CLIENT_ID', 'ALERT_GRAPH_CLIENT_SECRET', 'ALERT_FROM', 'ALERT_TO'] as const;
const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function alertSettingsFrom(env: NodeJS.ProcessEnv): AlertSettings {
  const site = (env.ALERT_SITE ?? '').trim() || 'Afrinov OMS';
  const values = Object.fromEntries(GRAPH_KEYS.map((k) => [k, (env[k] ?? '').trim()])) as Record<(typeof GRAPH_KEYS)[number], string>;
  const given = GRAPH_KEYS.filter((k) => values[k] !== '');
  if (given.length === 0) return { mode: 'log', site };
  const missing = GRAPH_KEYS.filter((k) => values[k] === '');
  if (missing.length > 0) {
    throw new AlertConfigError(`Alerts by email need all of ${GRAPH_KEYS.join(', ')}; missing ${missing.join(', ')}. Set them all, or none to log alerts only.`);
  }
  for (const k of ['ALERT_GRAPH_TENANT_ID', 'ALERT_GRAPH_CLIENT_ID'] as const) {
    if (!GUID.test(values[k])) throw new AlertConfigError(`${k} must be the ID Azure shows for it (a GUID).`);
  }
  if (!EMAIL.test(values.ALERT_FROM)) throw new AlertConfigError('ALERT_FROM must be one email address.');
  const to = values.ALERT_TO.split(',').map((s) => s.trim()).filter(Boolean);
  if (to.length === 0) throw new AlertConfigError('ALERT_TO must hold at least one email address. Separate addresses with commas.');
  const bad = to.find((a) => !EMAIL.test(a));
  if (bad !== undefined) throw new AlertConfigError(`ALERT_TO has "${bad}", which is not an email address. Separate addresses with commas.`);
  return {
    mode: 'graph',
    tenantId: values.ALERT_GRAPH_TENANT_ID,
    clientId: values.ALERT_GRAPH_CLIENT_ID,
    clientSecret: values.ALERT_GRAPH_CLIENT_SECRET,
    from: values.ALERT_FROM,
    to,
    site,
  };
}
