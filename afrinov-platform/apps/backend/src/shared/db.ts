// Single PrismaClient instance. Avoid creating multiple in dev (tsx watch hot reload).
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

declare global {
  var __prisma: PrismaClient | undefined;
}

// The driver adapter hands these straight to `pg`, whose defaults differ from
// Prisma's: `pg` has no connect timeout (`0` = wait forever), so a blackholed
// database would make `/health/ready` and every request hang instead of failing
// fast. These restore the Prisma defaults of a 5s connect and a 10s idle timeout.
const CONNECT_TIMEOUT_MS = 5_000;
const IDLE_TIMEOUT_MS = 10_000;
const MAX_POOL_SIZE = 10;

/**
 * How long an interactive transaction may run, unless its call sets its own
 * (QA-09). Prisma's default is 5 s, and a stock write spends some of that
 * waiting: it takes its balance lock before it reads (ADR-047), so it queues
 * behind a count or the reconciliation holding the same stock, or behind a
 * database slow after a restart. Past the limit the write was refused with
 * 500 and nothing posted. 15 s lets it finish, and is still well inside the
 * 30 s a request may take, so the person gets an answer either way.
 */
export const TRANSACTION_TIMEOUT_MS = 15_000;

function requireDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    // Fail loudly rather than silently targeting a local database: a missing or
    // misspelled variable must never point the app at the wrong server.
    throw new Error('DATABASE_URL is required but was not set.');
  }
  return url;
}

/**
 * The `pg` driver ignores Prisma's `?schema=` query parameter, so the schema has
 * to be handed to the adapter explicitly. Without it, migrations would use the
 * schema named in the URL while runtime queries fall back to `public`.
 */
export function schemaFromUrl(url: string): string | undefined {
  try {
    const schema = new URL(url).searchParams.get('schema');
    return schema && schema !== 'public' ? schema : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The adapter's schema qualifies only the queries Prisma builds. Raw SQL (the
 * row locks, `holdUnits`, the checks in scripts/) names tables unqualified,
 * so each connection also starts with that schema as its search_path, or those
 * queries would read `public`. Undefined for `public`, the server's default.
 * The name is a quoted identifier, with the spaces and backslashes a startup
 * option needs escaped.
 */
export function searchPathOption(url: string): string | undefined {
  const schema = schemaFromUrl(url);
  if (!schema) return undefined;
  const identifier = `"${schema.replace(/"/g, '""')}"`;
  return `-c search_path=${identifier.replace(/[\\\s]/g, (c) => `\\${c}`)}`;
}

function createClient(): PrismaClient {
  const connectionString = requireDatabaseUrl();
  const adapter = new PrismaPg(
    {
      connectionString,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
      idleTimeoutMillis: IDLE_TIMEOUT_MS,
      max: MAX_POOL_SIZE,
      options: searchPathOption(connectionString),
    },
    { schema: schemaFromUrl(connectionString) },
  );
  return new PrismaClient({
    adapter,
    transactionOptions: { timeout: TRANSACTION_TIMEOUT_MS },
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });
}

export const prisma: PrismaClient = globalThis.__prisma ?? createClient();

if (process.env.NODE_ENV !== 'production') {
  globalThis.__prisma = prisma;
}
