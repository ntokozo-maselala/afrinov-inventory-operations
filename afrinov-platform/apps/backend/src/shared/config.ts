// Centralized environment configuration and validation.
//
// Startup validation fails fast on missing required variables so misconfiguration
// is caught before the server accepts traffic instead of failing on the first
// request. Production-insecure defaults (e.g. a guessable JWT secret) are flagged.
//
// Required env vars:
//   DATABASE_URL  – Prisma connection string (always required; the app cannot
//                   function without a database).
//   JWT_SECRET    – Secret used to sign JWT tokens. Must be non-empty. In
//                   production a known-insecure default is rejected.
import { AlertConfigError, alertSettingsFrom } from '../modules/alerts/alert-config.js';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  host: string;
  databaseUrl: string;
  jwtSecret: string;
  logLevel: string;
}

// Secrets that are publicly known because they are committed to this
// repository. They must never sign a production token.
//
// The entries include values that appear in the committed `.env.example` /
// `.env.test.example` files. Anyone with repository access can read them, so
// accepting one in production would hand out forgeable authentication tokens
// for the lifetime of the deployment.
const INSECURE_SECRETS = new Set([
  '',
  'insecure-dev-secret-change-me',
  'change-me-in-production',
  'change-me-in-production-please',
  'test-secret-do-not-use-in-prod',
  'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
  'REPLACE_WITH_RANDOM_SECRET_generate_one_above',
]);

export function isKnownInsecureSecret(secret: string): boolean {
  return INSECURE_SECRETS.has(secret);
}

export function loadConfig(): AppConfig {
  const rawNodeEnv = process.env.NODE_ENV ?? 'production';
  if (rawNodeEnv !== 'development' && rawNodeEnv !== 'test' && rawNodeEnv !== 'production') {
    throw new ConfigError('NODE_ENV must be one of: development, test, production.');
  }
  const nodeEnv = rawNodeEnv;

  const databaseUrl = process.env.DATABASE_URL ?? '';
  const jwtSecret = process.env.JWT_SECRET ?? '';

  if (!databaseUrl) {
    throw new ConfigError('DATABASE_URL is required but was not set.');
  }

  if (!jwtSecret || INSECURE_SECRETS.has(jwtSecret)) {
    if (nodeEnv === 'production') {
      throw new ConfigError(
        'JWT_SECRET must be set to a strong, random value in production. ' +
        'The default / placeholder secret is not permitted.',
      );
    }
    if (!jwtSecret) {
      throw new ConfigError('JWT_SECRET is required but was not set.');
    }
  }

  if (nodeEnv === 'production' && Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new ConfigError('JWT_SECRET must be at least 32 bytes in production.');
  }

  // SEC-04: an any-origin CORS policy with credentials lets every website make
  // signed-in calls to this API from a visitor's browser. It is for a throwaway
  // demo box only, so production refuses to start with it rather than run with
  // it: the allowed origins belong in CORS_ORIGIN.
  if (nodeEnv === 'production' && process.env.CORS_ALLOW_ANY === 'true') {
    throw new ConfigError(
      'CORS_ALLOW_ANY=true is not permitted in production. ' +
      'List the allowed origins in CORS_ORIGIN instead.',
    );
  }

  // Alerts by email need all their settings or none (ADR-088): some but not
  // all would send nothing without saying so.
  try {
    alertSettingsFrom(process.env);
  } catch (err) {
    if (err instanceof AlertConfigError) throw new ConfigError(err.message);
    throw err;
  }

  const port = Number(process.env.PORT ?? 4000);
  if (!Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new ConfigError(`PORT must be a valid port number (got "${process.env.PORT}").`);
  }

  return {
    nodeEnv,
    port,
    host: process.env.HOST ?? '0.0.0.0',
    databaseUrl,
    jwtSecret,
    logLevel: process.env.LOG_LEVEL ?? 'info',
  };
}

/**
 * Whether the procurement module (purchase orders and goods receipts) is
 * enabled. On unless `PROCUREMENT_ENABLED=false`; when off, its API routes are
 * not registered and respond 404. Supplier routes are unaffected.
 */
export function isProcurementEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.PROCUREMENT_ENABLED ?? '').toLowerCase() !== 'false';
}

/**
 * Whether to serve the API docs at /api/docs. `API_DOCS_ENABLED=true|false`
 * decides when set; otherwise they are on everywhere except production, where
 * publishing the full API surface should be a deliberate choice.
 */
export function isApiDocsEnabled(nodeEnv: AppConfig['nodeEnv'], env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = String(env.API_DOCS_ENABLED ?? '').toLowerCase();
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return nodeEnv !== 'production';
}

// Origins the local Vite dev server and common SPA dev hosts are served from.
// These are the only origins permitted when CORS_ORIGIN is not configured
// during development. Reflection of arbitrary origins is never the default.
const DEV_ALLOWED_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

export type CorsOriginSetting = string[] | boolean;

/**
 * Resolve the `@fastify/cors` origin policy.
 *
 * - `CORS_ORIGIN` is an explicit allow-list and always wins, in every
 *   environment. An operator who lists origins gets exactly those origins.
 * - Development with no `CORS_ORIGIN` falls back to the local dev-server
 *   allow-list. It does NOT reflect the request origin: reflecting arbitrary
 *   origins together with `credentials: true` hands any website on the
 *   internet a credentialed cross-origin channel to this API.
 * - Anything else (production/test with no `CORS_ORIGIN`) disables CORS
 *   entirely, which is fail-closed.
 * - `CORS_ALLOW_ANY=true` is an explicit, opt-in escape hatch for a throwaway
 *   demo box, outside production only. loadConfig() refuses it in production
 *   (SEC-04); here it is ignored there too, so the two can't disagree.
 */
export function resolveCorsOrigin(
  nodeEnv: 'development' | 'test' | 'production',
  rawCorsOrigin: string | undefined,
  allowAny: string | undefined,
): CorsOriginSetting {
  if (allowAny === 'true' && nodeEnv !== 'production') return true;

  const configured = rawCorsOrigin
    ?.split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0);

  if (configured && configured.length > 0) return configured;
  if (nodeEnv === 'development') return DEV_ALLOWED_ORIGINS;
  return false;
}

export type TrustProxySetting = false | string[];

const CIDR = /^[0-9a-fA-F:.]+(\/\d{1,3})?$/;

/**
 * Which proxy's X-Forwarded-For to believe (system audit F4). Behind a reverse
 * proxy every request arrives from the proxy, so without this the sign-in
 * limit counts everyone as one address. `TRUST_PROXY` is the proxy's address
 * or addresses, comma separated, CIDR allowed. Unset trusts nobody. "true"
 * and hop counts are refused: either would believe a header any sender can
 * write, letting them choose the address the limit counts.
 */
export function resolveTrustProxy(raw: string | undefined): TrustProxySetting {
  const value = raw?.trim() ?? '';
  if (!value || value.toLowerCase() === 'false') return false;
  if (value.toLowerCase() === 'true' || /^\d+$/.test(value)) {
    throw new ConfigError(`TRUST_PROXY=${value} would believe any sender. Set it to the proxy's address, for example 10.0.0.5 or 172.18.0.0/16.`);
  }
  const list = value.split(',').map((v) => v.trim()).filter(Boolean);
  const bad = list.find((v) => !CIDR.test(v));
  if (bad) throw new ConfigError(`TRUST_PROXY has "${bad}", which is not an address or a CIDR range.`);
  return list;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}
