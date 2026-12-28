import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply, type RouteOptions } from 'fastify';
import { randomBytes } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import type { StaticDocumentSpec } from '@fastify/swagger';
import { ApiError, Errors, classifyDatabaseRefusal, classifyPrismaError, toErrorEnvelope, withRequestId } from './shared/errors.js';
import {
  loadConfig,
  ConfigError,
  resolveCorsOrigin,
  isKnownInsecureSecret,
  isProcurementEnabled,
  isApiDocsEnabled,
  resolveTrustProxy,
  type AppConfig,
} from './shared/config.js';
import { prisma } from './shared/db.js';
import { accountInDb } from './shared/authorization.js';
import { clientMayCall } from './shared/client-fence.js';
import { pruneIdempotencyKeys } from './shared/idempotency.js';
import { pruneReceiptImages } from './modules/inventory/receipt-check.js';
import { pruneSignIns } from './modules/identity/sign-in-log.js';
import { startJobCards } from './modules/project-control/job-card.job.js';
import { startStockReconciliation } from './modules/inventory/stock-reconciliation.job.js';
import { startAlerts } from './modules/alerts/alert.job.js';
import { alertSettingsFrom } from './modules/alerts/alert-config.js';
import { senderFor } from './modules/alerts/alert-mailer.js';
import { isPageRead, requestStats } from './modules/alerts/request-stats.js';
import { currentIdleSeconds, nowSeconds } from './modules/identity/session.js';
import { authTimeOf, isIdleTooLong, signInPredatesPassword } from './modules/identity/session-policy.js';
import { serviceName, serviceVersion } from './shared/version.js';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    // auth_time: when the sign-in began, in seconds (ADR-035). Tokens issued before it have none.
    payload: { sub: string; email: string; name: string; roles: string[]; auth_time?: number };
    user: { sub: string; email: string; name: string; roles: string[]; iat?: number; exp?: number; auth_time?: number };
  }
}

export interface BuildServerOptions {
  skipConfigValidation?: boolean;
  /** Overrides the PROCUREMENT_ENABLED environment variable (used by tests). */
  procurementEnabled?: boolean;
  /** Overrides the API_DOCS_ENABLED environment variable (used by tests). */
  apiDocsEnabled?: boolean;
  /** Called for every route as it is registered (used by tests). */
  onRoute?: (route: RouteOptions) => void;
}

/** Error codes for Fastify's own refusals, by status; any other 4xx is BAD_REQUEST. */
const FRAMEWORK_ERROR_CODES: Record<number, string> = {
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
};

export async function buildServer(opts: BuildServerOptions = {}): Promise<FastifyInstance> {
  const config = opts.skipConfigValidation ? loadConfigUnsafe() : loadConfigOrThrow();

  const app = Fastify({
    logger: {
      level: config.logLevel,
      transport: config.nodeEnv === 'development' ? { target: 'pino-pretty' } : undefined,
    },
    bodyLimit: 1_000_000,
    requestTimeout: 30_000,
    // The reverse proxy in front, when there is one (system audit F4), so the
    // sign-in limit and the logs see each person's address, not the proxy's.
    trustProxy: resolveTrustProxy(process.env.TRUST_PROXY),
    pluginTimeout: config.nodeEnv === 'test' ? 60_000 : 10_000,
  });

  if (opts.onRoute) app.addHook('onRoute', opts.onRoute);

  // Per-request correlation ID so logs can be traced through async boundaries.
  //
  // HTTP request/response logging (timestamp, requestId, method, url,
  // statusCode, responseTime) is provided by Fastify's built-in pino request
  // logger, which is enabled above via the `logger` option. It emits an
  // "incoming request" line on arrival and a "request completed" line on
  // completion, carrying the request id for correlation. No additional
  // per-request hook is required, and none is added so logs are not duplicated.
  app.addHook('onRequest', async (req) => {
    req.id = req.id || crypto.randomUUID();
  });

  // CORS is allow-list based in every environment. `CORS_ORIGIN` (comma
  // separated) is the explicit list; development with no list falls back to the
  // local dev-server origins. Reflecting the request origin together with
  // `credentials: true` would let any website make credentialed cross-origin
  // calls to this API, so it is only reachable via the explicit
  // CORS_ALLOW_ANY=true opt-in. See resolveCorsOrigin() in shared/config.ts.
  const corsOrigin = resolveCorsOrigin(
    config.nodeEnv,
    process.env.CORS_ORIGIN,
    process.env.CORS_ALLOW_ANY,
  );
  await app.register(cors, { origin: corsOrigin, credentials: true });

  // Security headers (Strict-Transport-Security, X-Content-Type-Options,
  // Referrer-Policy, CSP framing policy). CORP/COOP/COEP are disabled so the
  // CORS-controlled API responses are not blocked for the SPA frontend; a
  // response CSP does not gate cross-origin fetch (the requesting page's CSP
  // governs connect-src), and downloads are served as attachments.
  await app.register(helmet, {
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        objectSrc: ["'none'"],
      },
    },
  });

  await app.register(jwt, {
    secret: config.jwtSecret,
    sign: { algorithm: 'HS256', expiresIn: '12h' },
    verify: { algorithms: ['HS256'] },
  });

  // Rate limiting: strict on authentication endpoints (brute-force/credential-
  // stuffing protection), generous on everything else (flood protection). Limits
  // are env-overridable (RATE_LIMIT_AUTH / RATE_LIMIT_GLOBAL) so operators can
  // tune, and generous in the test environment so legitimate flows are not 429'd.
  const isTest = config.nodeEnv === 'test';
  const envAuth = Number(process.env.RATE_LIMIT_AUTH);
  const envGlobal = Number(process.env.RATE_LIMIT_GLOBAL);
  const authLimit = envAuth > 0 ? envAuth : isTest ? 1000 : 5;
  const globalLimit = envGlobal > 0 ? envGlobal : isTest ? 10000 : 1000;
  // Changing a password checks the current one, so it is a guess as a sign-in is; so does accepting a
  // client's invite with an account already (ADR-086).
  const STRICT_AUTH_PATHS = new Set(['/api/v1/auth/login', '/api/v1/auth/password', '/api/v1/client-invites/accept']);
  await app.register(rateLimit, {
    // `req.url` is the raw request target and includes the query string, so an
    // exact-match test would let `/api/v1/auth/login?x=1` fall through to the
    // far more permissive global budget. Compare on the path only.
    max: (req) => (STRICT_AUTH_PATHS.has(pathnameOf(req.url)) ? authLimit : globalLimit),
    timeWindow: '1 minute',
    // The limiter keeps one counter per key, so auth requests get a key of
    // their own. With a shared key, ordinary API calls from an IP counted
    // against the 5-per-minute login budget, and a few page loads from a
    // shared office IP locked everyone there out of logging in.
    keyGenerator: (req) => (STRICT_AUTH_PATHS.has(pathnameOf(req.url)) ? `auth:${req.ip}` : req.ip),
    addHeaders: { 'x-ratelimit-remaining': true, 'x-ratelimit-reset': true, 'retry-after': true },
    // @fastify/rate-limit *throws* whatever this returns, and a thrown plain
    // object is not an Error, so it used to fall through the error handler to a
    // generic 500 INTERNAL_ERROR. Throttling was still enforced, but clients
    // and monitoring saw a server fault instead of a 429 and kept retrying.
    // Returning an ApiError keeps the documented error contract intact.
    errorResponseBuilder: () => Errors.rateLimited(),
  });

  app.decorate('authenticate', async (req: FastifyRequest, reply: FastifyReply) => {
    // Only the token verification itself may be answered with 401. A failure of
    // the database lookup below is an availability fault, not a bad credential;
    // it must not be reported as an authentication failure, or a database
    // outage is silently disguised as a wave of invalid tokens (and the
    // incident is invisible in the logs).
    let payload: { sub: string; email: string; name: string; roles: string[]; iat?: number };
    try {
      await req.jwtVerify();
      payload = req.user as typeof payload;
    } catch {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated(), req.id));
    }

    if (!payload?.sub) {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated(), req.id));
    }

    // Idle sign-out (ADR-035). The token's expiry holds the idle time it was
    // issued with; this holds the one in force now, so shortening the setting
    // closes idle sessions at once rather than when their tokens run out. The
    // setting read never throws and is cached, so it adds no query per request.
    if (isIdleTooLong({ now: nowSeconds(), issuedAt: payload.iat, idleSeconds: await currentIdleSeconds() })) {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated('Signed out after a time without activity'), req.id));
    }

    // DB-authoritative account status: revocation is immediate rather than
    // waiting out the remaining token lifetime. The lookup is memoised per
    // request, so the authorization layer reuses this result instead of
    // repeating the identical primary-key query. A lookup error propagates to
    // the error handler (500) — access is never granted on an unknown state.
    const account = await accountInDb(payload.sub, req);
    if (!account.active) {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated('Account unavailable'), req.id));
    }
    // A new password ends every sign-in that began before it (ADR-036).
    if (signInPredatesPassword(authTimeOf(payload as { iat?: unknown; auth_time?: unknown }), account.passwordChangedAt)) {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated('Your password was changed. Sign in again.'), req.id));
    }
    // A sign-in that was signed out stays out, copies of its token included (system audit F7).
    if (signInPredatesPassword(authTimeOf(payload as { iat?: unknown; auth_time?: unknown }), account.signedOutBefore)) {
      return reply.code(401).send(toErrorEnvelope(Errors.unauthenticated('You signed out. Sign in again.'), req.id));
    }
    // With an Admin's temporary password, choosing a new one is all a person can do.
    if (account.mustChangePassword && !PASSWORD_CHANGE_PATHS.has(pathnameOf(req.url))) {
      return reply.code(403).send(toErrorEnvelope(Errors.forbidden('Choose a new password before carrying on.'), req.id));
    }
    // A client's person reaches only their plans (ADR-061): every other route is refused here, whatever it checks.
    if (account.clientOnly && !(await clientMayCall(payload.sub, req.method, pathnameOf(req.url)))) {
      return reply.code(403).send(toErrorEnvelope(Errors.forbidden('A client account sees only the quality plans of its projects.'), req.id));
    }
    (req as unknown as { user: typeof payload & { id: string; active: boolean; mustChangePassword: boolean } }).user = {
      ...payload,
      id: payload.sub,
      active: account.active,
      mustChangePassword: account.mustChangePassword,
    };
  });

  // Every answered request goes into the alert window (ADR-088): how many,
  // how many failed with a server error, and how fast page reads were.
  app.addHook('onResponse', async (req, reply) => {
    requestStats.record(reply.statusCode, reply.elapsedTime, isPageRead(req.method, req.url, reply.getHeader('content-type')));
  });

  // Every response carries the correlation id back to the caller, so a user
  // reporting a problem ("it said something went wrong") can be matched to the
  // server log line for that exact request. The header is set on the reply
  // before the body is written, so it is present on success and error alike.
  //
  // Some route handlers send their error envelope directly (a validation or
  // permission refusal) rather than throwing it to the central handler, so the
  // body would otherwise carry no reference. Rather than depend on every call
  // site remembering, the id is added here at the single response boundary:
  // an error body without a requestId gets the current one.
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('x-request-id', req.id);
    if (reply.statusCode >= 400 && typeof payload === 'string') {
      return withRequestId(payload, req.id);
    }
    return payload;
  });

  // Unmatched routes answer with the same error envelope as every other
  // failure. Fastify's built-in 404 returns a raw `{ message, error,
  // statusCode }` body, which does not carry a stable `code` the client can
  // classify; the frontend would fall back to "unknown error" for a mistyped or
  // retired URL. This is not a server fault and must not be logged as one.
  app.setNotFoundHandler((req, reply) => {
    req.log.info({ requestId: req.id, method: req.method, url: req.url }, 'Route not found');
    return reply.code(404).send(toErrorEnvelope(Errors.notFound('Route'), req.id));
  });

  app.setErrorHandler((err, req, reply) => {
    const requestId = req.id;
    if (err instanceof ApiError) {
      req.log.warn(
        { requestId, code: err.code, message: err.message, statusCode: err.statusCode },
        'ApiError',
      );
      return reply.code(err.statusCode).send(toErrorEnvelope(err, requestId));
    }
    // Fastify's own refusals of a malformed request (an empty JSON body, bad
    // JSON, an unsupported content type) are the caller's mistake, not ours.
    // Only Fastify's (FST_ERR_*): another error's message is not shown.
    const { statusCode: status, code } = err as { statusCode?: unknown; code?: unknown };
    if (err instanceof Error && typeof code === 'string' && code.startsWith('FST_ERR_')
      && typeof status === 'number' && status >= 400 && status < 500) {
      req.log.warn({ requestId, code, message: err.message, statusCode: status }, 'Bad request');
      return reply.code(status).send(toErrorEnvelope(
        new ApiError(status, FRAMEWORK_ERROR_CODES[status] ?? 'BAD_REQUEST', err.message),
        requestId,
      ));
    }
    // The database itself refused: the stock floor (a path skipped its own
    // check, so a defect to follow up) or a deadlock or write conflict (rolled
    // back, safe to try again). The person reads a domain error; the log keeps
    // error severity, with an event to alert on (ADR-047).
    const refusal = classifyDatabaseRefusal(err);
    if (refusal) {
      if (refusal.event === 'stock-floor-refused') requestStats.stockFloorRefused();
      app.log.error(
        { requestId, event: refusal.event, code: refusal.error.code, statusCode: refusal.error.statusCode, err },
        refusal.event === 'stock-floor-refused'
          ? 'Stock floor constraint refused a movement: a path skipped its balance check'
          : 'Transaction rolled back by a deadlock or write conflict',
      );
      return reply.code(refusal.error.statusCode).send(toErrorEnvelope(refusal.error, requestId));
    }
    // A recognisable database fault (unreachable, unique clash, missing row) is
    // classified into the documented contract with a safe message; its raw
    // driver text — which can carry the connection string, schema and SQL — is
    // never returned. Anything else is an unexpected defect: logged in full,
    // answered generically.
    const classified = classifyPrismaError(err);
    if (classified) {
      req.log.warn(
        { requestId, code: classified.code, statusCode: classified.statusCode, err },
        'Database error',
      );
      return reply.code(classified.statusCode).send(toErrorEnvelope(classified, requestId));
    }
    if (err instanceof Error) {
      app.log.error({ err, requestId }, 'Unhandled error');
      return reply.code(500).send(toErrorEnvelope(err, requestId));
    }
    app.log.error({ requestId }, 'Non-Error thrown in handler');
    return reply.code(500).send(toErrorEnvelope(err, requestId));
  });

  // Service/API identification: answers whether this backend process is running.
  app.get('/', async () => ({
    status: 'ok',
    service: serviceName,
    message: 'Afrinov backend is running',
    environment: config.nodeEnv,
    version: serviceVersion,
  }));

  // Liveness: answers whether the process is alive.
  app.get('/health', async () => ({ status: 'ok', time: new Date().toISOString() }));

  // Readiness: verifies the database connection pool has a live connection.
  app.get('/health/ready', async (req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return reply.send({ status: 'ready', database: 'connected', time: new Date().toISOString() });
    } catch (err) {
      app.log.error({ err }, 'Readiness check failed');
      return reply.code(503).send({ status: 'not_ready', database: 'error', time: new Date().toISOString() });
    }
  });

  const procurementEnabled = opts.procurementEnabled ?? isProcurementEnabled();

  // API docs: Swagger UI at /api/docs, the OpenAPI document at /api/docs/json.
  if (opts.apiDocsEnabled ?? isApiDocsEnabled(config.nodeEnv)) {
    const { default: swagger } = await import('@fastify/swagger');
    const { default: swaggerUi } = await import('@fastify/swagger-ui');
    const { buildOpenApiDocument } = await import('./openapi/document.js');
    // zod-to-openapi and @fastify/swagger describe the same OpenAPI 3 document
    // with different type packages.
    const document = buildOpenApiDocument({ procurementEnabled }) as unknown as StaticDocumentSpec['document'];
    await app.register(swagger, { mode: 'static', specification: { document } });
    await app.register(swaggerUi, {
      routePrefix: '/api/docs',
      // The plugin's own CSP for its pages replaces the API-wide
      // `default-src 'none'`, which would block the UI's scripts and styles.
      // `upgrade-insecure-requests` is dropped so the page still loads when the
      // API is served over plain HTTP.
      staticCSP: true,
      transformStaticCSP: (header) => header.replace(/\s*upgrade-insecure-requests;?/, ''),
    });
  }

  await app.register(async (instance) => {
    const { authRoutes } = await import('./modules/identity/auth.routes.js');
    const { userRoutes } = await import('./modules/identity/user.routes.js');
    const { materialRoutes, locationRoutes } = await import('./modules/inventory/material.routes.js');
    const { stockItemRoutes } = await import('./modules/inventory/stock-item.routes.js');
    const { inventoryRoutes } = await import('./modules/inventory/inventory.routes.js');
    const { toolRoutes } = await import('./modules/inventory/tool.routes.js');
    const { receiptRoutes } = await import('./modules/inventory/receipt.routes.js');
    const { supplierRoutes, procurementRoutes } = await import('./modules/procurement/procurement.routes.js');
    const { rfqRoutes } = await import('./modules/procurement/rfq.routes.js');
    const { salesRfqRoutes } = await import('./modules/sales/sales-rfq.routes.js');
    const { projectRoutes } = await import('./modules/operations/project.routes.js');
    const { recipientRoutes } = await import('./modules/operations/recipient.routes.js');
    const { reportingRoutes } = await import('./modules/reporting/reporting.routes.js');
    const { settingsRoutes } = await import('./modules/settings/settings.routes.js');
    const { auditRoutes } = await import('./modules/audit/audit.routes.js');
    const { healthRoutes } = await import('./modules/health/health.routes.js');
    const { backupRoutes } = await import('./modules/backups/backup.routes.js');
    const { stockReconciliationRoutes } = await import('./modules/inventory/stock-reconciliation.routes.js');
    const { dataExceptionRoutes } = await import('./modules/data-exceptions/data-exception.routes.js');
    const { qualityRoutes } = await import('./modules/quality/quality.routes.js');
    const { projectControlRoutes } = await import('./modules/project-control/project-control.routes.js');
    const { jobCardRoutes } = await import('./modules/project-control/job-card.routes.js');

    await authRoutes(instance);
    await userRoutes(instance);
    await materialRoutes(instance);
    await locationRoutes(instance);
    await stockItemRoutes(instance);
    await inventoryRoutes(instance, { procurementEnabled });
    await toolRoutes(instance);
    await receiptRoutes(instance);
    await supplierRoutes(instance);
    if (procurementEnabled) {
      await procurementRoutes(instance);
      await rfqRoutes(instance);
      await salesRfqRoutes(instance);
    }
    await projectRoutes(instance, { procurementEnabled });
    await projectControlRoutes(instance, { procurementEnabled });
    await jobCardRoutes(instance);
    await recipientRoutes(instance);
    await qualityRoutes(instance);
    await reportingRoutes(instance, { procurementEnabled });
    await settingsRoutes(instance);
    await backupRoutes(instance);
    await stockReconciliationRoutes(instance);
    await dataExceptionRoutes(instance);
    await auditRoutes(instance);
    await healthRoutes(instance);
  }, { prefix: '/api/v1' });

  return app;
}

// Lightweight config load for tests that don't want strict env validation.
function loadConfigOrThrow() {
  return loadConfig();
}

// What someone signed in with a temporary password may still call (ADR-036):
// who they are, renewing the sign-in, choosing their own password, and signing out.
const PASSWORD_CHANGE_PATHS = new Set(['/api/v1/auth/me', '/api/v1/auth/refresh', '/api/v1/auth/password', '/api/v1/auth/logout']);

// Strip the query string (and any fragment) from a raw request target so
// route-identity comparisons are not defeated by `?`-suffixes.
function pathnameOf(url: string): string {
  const q = url.indexOf('?');
  const h = url.indexOf('#');
  let end = url.length;
  if (q !== -1) end = q;
  if (h !== -1 && h < end) end = h;
  return url.slice(0, end);
}

// Generated once per process so that a server instance can still verify tokens
// it issued itself, while never matching a value that exists in this
// repository or in any other deployment.
let ephemeralJwtSecret: string | undefined;

function ephemeralJwtSecretValue(): string {
  if (!ephemeralJwtSecret) {
    ephemeralJwtSecret = randomBytes(32).toString('base64url');
  }
  return ephemeralJwtSecret;
}

function loadConfigUnsafe(): AppConfig {
  // Used only by tests and local diagnostic tooling (skipConfigValidation).
  // Production bootstrap MUST go through loadConfig(), which rejects insecure
  // secrets; never construct an insecure config in a production process.
  //
  // The allow-list is explicit rather than "anything except production",
  // because loadConfig() treats an UNSET NODE_ENV as production (fail-closed).
  // A deny-list here would treat the same unset value as safe and re-open the
  // exact bypass this guard exists to close.
  const rawNodeEnv = process.env.NODE_ENV;
  if (rawNodeEnv !== 'test' && rawNodeEnv !== 'development') {
    throw new ConfigError(
      'skipConfigValidation is permitted only when NODE_ENV is "test" or "development". ' +
        'Production processes must boot through loadConfig().',
    );
  }
  const nodeEnv: AppConfig['nodeEnv'] = rawNodeEnv;
  // Never fall back to a literal secret: a value committed to this repository
  // is a public value. An unset JWT_SECRET in a test/dev process gets a random
  // per-process key instead.
  const configuredSecret = process.env.JWT_SECRET;
  const jwtSecret =
    configuredSecret && !isKnownInsecureSecret(configuredSecret)
      ? configuredSecret
      : ephemeralJwtSecretValue();

  return {
    nodeEnv,
    port: Number(process.env.PORT ?? 4000),
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl: process.env.DATABASE_URL ?? '',
    jwtSecret,
    logLevel: process.env.LOG_LEVEL ?? 'info',
  };
}

let shuttingDown = false;

export async function start(): Promise<void> {
  const config = loadConfig();

  const app = await buildServer();
  const port = config.port;
  const host = config.host;

  // ── Startup observability ────────────────────────────────────────────────
  // Emit a clear, ordered startup trace so it is always possible to tell
  // whether the process bootstrapped and bound its socket. Never fabricate
  // success: the database probe result is logged only after the probe runs.
  app.log.info('Backend starting');
  app.log.info(`Environment: ${config.nodeEnv}`);
  app.log.info('Authentication mode: local-password');
  app.log.info(`Node version: ${process.version}`);
  app.log.info(`Process ID: ${process.pid}`);
  app.log.info('Configuration loaded');

  // Best-effort database connectivity probe. This is non-blocking: the HTTP
  // server must still start so that /health reports process liveness; /health/ready
  // independently reflects database availability. We only log the outcome here.
  app.log.info('Database initialization started');
  try {
    await prisma.$queryRaw`SELECT 1`;
    app.log.info('Database connection established');
  } catch (err) {
    app.log.error({ err: (err as Error).message }, 'Database connection failed');
  }

  // Sweep expired idempotency keys, and receipt images past their keep period,
  // once at startup and then hourly, so neither grows without bound (a key is
  // only useful for the retry window). Best-effort: a failure to prune must
  // never stop the server.
  const pruneKeys = async () => {
    try {
      const removed = await pruneIdempotencyKeys();
      if (removed > 0) app.log.info({ removed }, 'Pruned expired idempotency keys');
    } catch (err) {
      app.log.warn({ err: (err as Error).message }, 'Idempotency key pruning failed');
    }
    // Signatures and slip photos past inventory.receiptImageKeepMonths (ADR-034): the record stays.
    try {
      const removed = await pruneReceiptImages();
      if (removed > 0) app.log.info({ removed }, 'Removed receipt images past their keep period');
    } catch (err) {
      app.log.warn({ err: (err as Error).message }, 'Receipt image removal failed');
    }
    // The sign-in log past its 12 months (system audit F3).
    try {
      const removed = await pruneSignIns();
      if (removed > 0) app.log.info({ removed }, 'Removed sign-in log rows past 12 months');
    } catch (err) {
      app.log.warn({ err: (err as Error).message }, 'Sign-in log pruning failed');
    }
  };
  void pruneKeys();
  const pruneTimer = setInterval(() => void pruneKeys(), 60 * 60 * 1000);
  pruneTimer.unref();

  // The daily stock reconciliation (ADR-047): ticks now and hourly, checks once
  // a day that every balance equals its ledger, and logs `ledger-drift` at
  // error level when one doesn't. Never stops the server.
  startStockReconciliation(app.log);

  // Job cards (ADR-073): issued each working morning, closed at their cut-off.
  startJobCards(app.log);

  // Alerts (ADR-088): every five minutes, email the Admins what the API sees
  // wrong, or log it when no ALERT_* settings are given.
  const alertSettings = alertSettingsFrom(process.env);
  startAlerts({ site: alertSettings.site, sender: senderFor(alertSettings, app.log), log: app.log });

  // Graceful shutdown: stop accepting connections, drain in-flight requests,
  // close the database pool, then exit.
  const gracefulShutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info(`Received ${signal}, shutting down gracefully…`);
    try {
      await app.close();
      await prisma.$disconnect();
      app.log.info('Graceful shutdown complete.');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));

  app.log.info('HTTP server starting');
  try {
    await app.listen({ port, host });
    app.log.info('HTTP server listening');
    app.log.info(`Host: ${host} (reachable at http://localhost:${port})`);
    app.log.info(`Port: ${port}`);
    app.log.info(`Base URL: http://localhost:${port}`);
    app.log.info(`Health endpoint: http://localhost:${port}/health`);
    app.log.info(`Readiness endpoint: http://localhost:${port}/health/ready`);
    app.log.info('Backend startup complete');
  } catch (err) {
    app.log.error({ err }, 'Failed to start server');
    await prisma.$disconnect();
    process.exit(1);
  }
}
