import { describe, expect, it, vi } from 'vitest';
import { AlertSendError, graphSender, logSender } from './alert-mailer.js';
import type { GraphAlertSettings } from './alert-config.js';

const SETTINGS: GraphAlertSettings = {
  mode: 'graph',
  tenantId: '00000000-0000-4000-8000-000000000001',
  clientId: '00000000-0000-4000-8000-000000000002',
  clientSecret: 'not-a-real-secret',
  from: 'alerts@example.test',
  to: ['first@example.test', 'second@example.test'],
  site: 'Afrinov OMS',
};
const MESSAGE = { subject: '[Afrinov OMS] PROBLEM: The last backup failed', body: 'details' };

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(...answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error('no more answers');
    return next;
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

describe('graphSender', () => {
  it('signs in as the app, then sends as the one mailbox to every Admin', async () => {
    const f = fakeFetch(json(200, { access_token: 'tok-1', expires_in: 3600 }), new Response(null, { status: 202 }));
    await graphSender(SETTINGS, f.fn).send(MESSAGE);

    expect(f.calls[0]!.url).toBe(`https://login.microsoftonline.com/${SETTINGS.tenantId}/oauth2/v2.0/token`);
    const form = new URLSearchParams(String(f.calls[0]!.init.body));
    expect(Object.fromEntries(form)).toEqual({
      client_id: SETTINGS.clientId,
      client_secret: SETTINGS.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });

    expect(f.calls[1]!.url).toBe('https://graph.microsoft.com/v1.0/users/alerts%40example.test/sendMail');
    expect((f.calls[1]!.init.headers as Record<string, string>).authorization).toBe('Bearer tok-1');
    expect(JSON.parse(String(f.calls[1]!.init.body))).toEqual({
      message: {
        subject: MESSAGE.subject,
        body: { contentType: 'Text', content: 'details' },
        toRecipients: [{ emailAddress: { address: 'first@example.test' } }, { emailAddress: { address: 'second@example.test' } }],
      },
      saveToSentItems: false,
    });
  });

  it('keeps the token until a minute before it runs out', async () => {
    let now = 0;
    const f = fakeFetch(
      json(200, { access_token: 'tok-1', expires_in: 3600 }), new Response(null, { status: 202 }),
      new Response(null, { status: 202 }),
      json(200, { access_token: 'tok-2', expires_in: 3600 }), new Response(null, { status: 202 }),
    );
    const sender = graphSender(SETTINGS, f.fn, () => now);
    await sender.send(MESSAGE);
    now = 3_540_000 - 1;
    await sender.send(MESSAGE);
    now = 3_540_000;
    await sender.send(MESSAGE);
    expect(f.calls.map((c) => c.url.includes('/token'))).toEqual([true, false, false, true, false]);
  });

  it('says why sign-in was refused, without the secret', async () => {
    const f = fakeFetch(json(401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.\nTrace ID: x' }));
    const sent = graphSender(SETTINGS, f.fn).send(MESSAGE);
    await expect(sent).rejects.toBeInstanceOf(AlertSendError);
    await expect(graphSender(SETTINGS, fakeFetch(json(401, { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' })).fn).send(MESSAGE))
      .rejects.toThrow(/invalid_client: AADSTS7000215/);
    await sent.catch((err: Error) => expect(err.message).not.toContain(SETTINGS.clientSecret));
  });

  it('says why Graph would not send, and signs in again after a 401', async () => {
    const f = fakeFetch(
      json(200, { access_token: 'tok-1', expires_in: 3600 }),
      json(403, { error: { code: 'ErrorAccessDenied', message: 'Access is denied.' } }),
      json(401, { error: { code: 'InvalidAuthenticationToken', message: 'expired' } }),
      json(200, { access_token: 'tok-2', expires_in: 3600 }), new Response(null, { status: 202 }),
    );
    const sender = graphSender(SETTINGS, f.fn);
    await expect(sender.send(MESSAGE)).rejects.toThrow('Microsoft Graph did not take the alert: ErrorAccessDenied Access is denied.');
    await expect(sender.send(MESSAGE)).rejects.toThrow(/InvalidAuthenticationToken/);
    await sender.send(MESSAGE);
    expect(f.calls.filter((c) => c.url.includes('/token'))).toHaveLength(2);
  });

  it('describes where it sends without the secret', () => {
    const d = graphSender(SETTINGS, fakeFetch().fn).describe;
    expect(d).toBe('email from alerts@example.test to first@example.test, second@example.test');
  });
});

describe('logSender', () => {
  it('writes the alert to the log', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    await logSender(log).send(MESSAGE);
    expect(log.warn).toHaveBeenCalledWith({ event: 'alert-logged', subject: MESSAGE.subject, body: 'details' }, expect.any(String));
  });
});
