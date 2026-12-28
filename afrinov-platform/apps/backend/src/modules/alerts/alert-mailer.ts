// Sending an alert (ADR-088). Microsoft Graph's sendMail, signed in as the
// app (client credentials), sending as the one mailbox an application access
// policy allows. Not SMTP: Microsoft turns basic sign-in for SMTP off by
// default at the end of December 2026. Without Graph settings an alert is
// written to the log only.
import type { AlertSettings, GraphAlertSettings } from './alert-config.js';

/** Long enough for a slow answer, short enough that a tick never hangs. */
const TIMEOUT_MS = 15_000;

export interface AlertMessage {
  subject: string;
  body: string;
}

export interface AlertSender {
  /** Where messages go, for the log: never the secret. */
  readonly describe: string;
  /** Resolves when the message has been accepted; rejects with a reason safe to log. */
  send(message: AlertMessage): Promise<void>;
}

export class AlertSendError extends Error {}

type Fetch = typeof fetch;

/** Reads an error's own words from Graph or the sign-in service, never the request. */
async function reasonOf(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { code?: string; message?: string } | string; error_description?: string };
    if (typeof body.error === 'string') return `${body.error}: ${(body.error_description ?? '').split('\n')[0]}`.trim();
    if (body.error) return `${body.error.code ?? ''} ${body.error.message ?? ''}`.trim();
  } catch {
    // Not JSON: the status says enough.
  }
  return `HTTP ${res.status}`;
}

export function graphSender(settings: GraphAlertSettings, fetchImpl: Fetch = fetch, now: () => number = Date.now): AlertSender {
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    if (token && token.expiresAt - 60_000 > now()) return token.value;
    const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(settings.tenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: settings.clientId,
        client_secret: settings.clientSecret,
        scope: 'https://graph.microsoft.com/.default',
        grant_type: 'client_credentials',
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new AlertSendError(`Microsoft sign-in refused the alert app: ${await reasonOf(res)}`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new AlertSendError('Microsoft sign-in answered without a token.');
    token = { value: body.access_token, expiresAt: now() + (body.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  return {
    describe: `email from ${settings.from} to ${settings.to.join(', ')}`,
    async send(message) {
      const res = await fetchImpl(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(settings.from)}/sendMail`, {
        method: 'POST',
        headers: { authorization: `Bearer ${await accessToken()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          message: {
            subject: message.subject,
            body: { contentType: 'Text', content: message.body },
            toRecipients: settings.to.map((address) => ({ emailAddress: { address } })),
          },
          saveToSentItems: false,
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.status === 401) token = null; // Signed out early: sign in again next time.
      if (res.status !== 202) throw new AlertSendError(`Microsoft Graph did not take the alert: ${await reasonOf(res)}`);
    },
  };
}

/** The part of the server's logger this needs. */
export interface AlertLog {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
  error(fields: Record<string, unknown>, message: string): void;
}

/** No email settings: the alert is in the log and nowhere else. */
export function logSender(log: AlertLog): AlertSender {
  return {
    describe: 'the log only (no ALERT_* settings)',
    async send(message) {
      log.warn({ event: 'alert-logged', subject: message.subject, body: message.body }, 'Alert (not emailed: no ALERT_* settings)');
    },
  };
}

export function senderFor(settings: AlertSettings, log: AlertLog): AlertSender {
  return settings.mode === 'graph' ? graphSender(settings) : logSender(log);
}
