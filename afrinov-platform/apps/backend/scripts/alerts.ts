// Alerts on demand (ADR-088), from apps/backend on the server:
//
//   npm run alerts -- --test    send a test message to every Admin, to prove
//                                delivery (deployment guide, Part 8)
//   npm run alerts -- --check   say which alerts would be open now, from the
//                                database's backups and stock checks; sends
//                                nothing, writes nothing
//
// Reads the ALERT_* settings and DATABASE_URL from apps/backend/.env, as the
// API does. Exit 0 on success, 1 on a failure, 2 when used wrongly or when
// --test has no email settings to send with.
import { alertSettingsFrom } from '../src/modules/alerts/alert-config.js';
import { graphSender } from '../src/modules/alerts/alert-mailer.js';
import { conditionsOf } from '../src/modules/alerts/alert-rules.js';
import { takeSnapshot } from '../src/modules/alerts/alert.job.js';
import { createRequestStats } from '../src/modules/alerts/request-stats.js';
import { prisma } from '../src/shared/db.js';

async function test(): Promise<number> {
  const settings = alertSettingsFrom(process.env);
  if (settings.mode !== 'graph') {
    console.error('No ALERT_* settings in apps/backend/.env, so there is nothing to test: alerts only go to the log. See the deployment guide, Part 8.');
    return 2;
  }
  const sender = graphSender(settings);
  const now = new Date();
  await sender.send({
    subject: `[${settings.site}] Test: alerts reach you`,
    body: [
      `${settings.site}, ${now.toISOString()}`,
      '',
      'This is a test, sent by npm run alerts -- --test on the server. Nothing is wrong.',
      'If you received it, alerts from the Afrinov OMS reach you. Tell the Admin who ran it, so it can be recorded.',
    ].join('\n'),
  });
  console.log(`Test alert sent: ${sender.describe}, at ${now.toISOString()}. Ask each person to confirm they received it.`);
  return 0;
}

async function check(): Promise<number> {
  // No requests are seen from here: only the database, backups and stock check.
  const snapshot = await takeSnapshot(new Date(), createRequestStats());
  const conditions = conditionsOf(snapshot);
  if (conditions.length === 0) {
    console.log('No alert would be open: the database answers, backups and the stock check are as they should be.');
  } else {
    for (const c of conditions) console.log(`${c.severity === 'critical' ? 'PROBLEM' : 'Warning'}: ${c.title}\n  ${c.detail}`);
  }
  return 0;
}

async function main(): Promise<number> {
  const arg = process.argv[2];
  if (arg === '--test') return test();
  if (arg === '--check') return check();
  console.error('Usage: npm run alerts -- --test | --check');
  return 2;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((err: unknown) => {
    console.error((err as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
