// Shared error model — matches 08-api/error-model.md contract.
//
// Every non-2xx response uses one envelope:
//   { "error": { "code", "message", "details"?, "requestId" } }
// `code` is the stable machine-readable identifier the frontend maps to
// approved user-facing copy; `message` is a human-readable string that is
// already safe to show (never a raw driver/ORM/exception message). The
// requestId ties a client-visible error to the server log line for the same
// request.
import { STOCK_FLOOR_CONSTRAINT, STOCK_FLOOR_MESSAGE } from './inventory/stock-floor.js';

export class ApiError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
    /** Correlates this response with the server log line for the request. */
    requestId?: string;
  };
}

export const Errors = {
  unauthenticated: (msg = 'Authentication required') =>
    new ApiError(401, 'UNAUTHENTICATED', msg),
  forbidden: (msg = 'Forbidden') => new ApiError(403, 'FORBIDDEN', msg),
  notFound: (resource: string) =>
    new ApiError(404, 'NOT_FOUND', `${resource} not found`),
  conflict: (msg: string, details?: Record<string, unknown>) =>
    new ApiError(409, 'CONFLICT', msg, details),
  validation: (msg: string, details?: Record<string, unknown>) =>
    new ApiError(400, 'VALIDATION_ERROR', msg, details),
  badRequest: (msg = 'The request could not be understood.') =>
    new ApiError(400, 'BAD_REQUEST', msg),
  insufficientBalance: (msg: string, details?: Record<string, unknown>) =>
    new ApiError(422, 'INSUFFICIENT_BALANCE', msg, details),
  invalidState: (msg: string, details?: Record<string, unknown>) =>
    new ApiError(409, 'INVALID_STATE', msg, details),
  // Proof of receipt (ADR-034). Each has its own code, so the counter screen
  // can say what to do next: try again, sign instead, or ask for an unlock.
  pinMismatch: (triesLeft: number) =>
    new ApiError(422, 'PIN_MISMATCH', `That PIN doesn't match. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`, { triesLeft }),
  pinLocked: (name: string) =>
    new ApiError(423, 'PIN_LOCKED', `${name}'s PIN is locked after too many wrong tries. They can sign instead, or a store controller can unlock it.`),
  pinNotSet: (name: string) =>
    new ApiError(422, 'PIN_NOT_SET', `${name} has no PIN yet. They can sign instead.`),
  weakPin: () =>
    new ApiError(422, 'WEAK_PIN', 'That PIN is too easy to guess. Choose one that is not a run like 1234, the same digit repeated, or a pair repeated like 1212.'),
  alreadyConfirmed: () =>
    new ApiError(409, 'ALREADY_CONFIRMED', 'This slip has already been confirmed.'),
  signerNotRecipient: (name: string) =>
    new ApiError(422, 'SIGNER_NOT_RECIPIENT', `Only ${name} can confirm this slip.`),
  // Throttling must be reported as 429, not as a server fault. Clients and
  // alerting need to distinguish "you are being rate limited" from "the server
  // is broken", otherwise they retry and defeat the control.
  rateLimited: (msg = 'Rate limit exceeded; please retry later.') =>
    new ApiError(429, 'TOO_MANY_REQUESTS', msg),
  // A dependency the request needs (the database, most often) is unreachable.
  // This is an availability fault, not a client mistake and not a programming
  // defect: it is reported as 503 so monitoring can alert on it and clients can
  // treat it as retryable, rather than as a generic 500.
  serviceUnavailable: (msg = 'The service is temporarily unavailable. Please try again shortly.') =>
    new ApiError(503, 'SERVICE_UNAVAILABLE', msg),
};

/** Prisma error codes that mean "the database is unreachable or timed out". */
const DB_UNAVAILABLE_CODES = new Set([
  'P1000', // authentication failed
  'P1001', // can't reach database server
  'P1002', // database server reached but timed out
  'P1003', // database does not exist
  'P1008', // operations timed out
  'P1010', // user was denied access
  'P1017', // server has closed the connection
]);

/**
 * SQLSTATEs for a NUL character the database can't hold: 22021 in text, and
 * 22P05 when it is matched inside JSON ("\u0000 cannot be converted to text").
 */
const INVALID_TEXT_SQLSTATES = new Set(['22021', '22P05']);

/**
 * Translate a thrown Prisma error into the stable application error contract,
 * or return null when the error is not a recognisable Prisma failure (so the
 * caller falls through to the generic internal-error response).
 *
 * The raw driver message is never used: it can contain the connection string,
 * the schema or table names, and SQL fragments. Only the class of failure is
 * carried out, and only via a safe, fixed message.
 */
export function classifyPrismaError(err: unknown): ApiError | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^P\d{4}$/.test(code)) return null;
  if (DB_UNAVAILABLE_CODES.has(code)) {
    return Errors.serviceUnavailable();
  }
  // PostgreSQL refuses a NUL character (SQLSTATE 22021, or 22P05 inside JSON).
  // It can only have come in with the request, in a path, query or body, so it
  // is the person's mistake, not a defect (QA-01). A model query reports it as
  // P2039 and a raw one as P2010, so the driver's code decides, not the P-code.
  const sqlState = driverCause(err)?.originalCode;
  if (typeof sqlState === 'string' && INVALID_TEXT_SQLSTATES.has(sqlState)) {
    return Errors.validation('One of the values provided is not valid.');
  }
  switch (code) {
    case 'P2002': // unique constraint violated
      return Errors.conflict('That value is already in use. Please check for a duplicate and try again.');
    case 'P2003': // foreign key constraint violated
      return Errors.conflict('A related record is missing or is still referenced, so this change cannot be saved.');
    case 'P2025': // an operation depended on a record that does not exist
      return Errors.notFound('Record');
    case 'P2000': // value too long for the column
      return Errors.validation('One of the values provided is too long.');
    case 'P2005':
    case 'P2006':
    case 'P2007':
    case 'P2011':
    case 'P2012':
    case 'P2013':
    case 'P2019':
      return Errors.validation('One of the values provided is not valid.');
    default:
      // A Prisma code we do not recognise is not a classified operational
      // fault. Returning null lets the caller fall through to the generic
      // internal-error path, where it is logged at error severity as an
      // unexpected defect — transaction failures (P2028, P2034) and raw-query
      // errors (P2010) must not be downgraded to database warnings.
      return null;
  }
}

/** The log event for a database refusal: each is a distinct line to alert on. */
export type DatabaseRefusalEvent = 'stock-floor-refused' | 'transaction-conflict';

export interface DatabaseRefusal {
  error: ApiError;
  event: DatabaseRefusalEvent;
}

/**
 * The driver's own account of a Prisma failure. With the pg driver adapter,
 * Prisma 7 carries it as `meta.driverAdapterError.cause`: the SQLSTATE in
 * `originalCode` and a `kind` such as `TransactionWriteConflict`.
 */
function driverCause(err: unknown): { originalCode?: unknown; originalMessage?: unknown; kind?: unknown } | null {
  const cause = (err as { meta?: { driverAdapterError?: { cause?: unknown } } } | null)?.meta?.driverAdapterError?.cause;
  return typeof cause === 'object' && cause !== null ? cause as Record<string, unknown> : null;
}

/**
 * Two refusals by the database itself that have a known meaning for the
 * person, unlike other unmapped failures (ADR-047):
 *
 * - The stock floor constraint refused a balance below zero. The service
 *   should have refused first, so this is also a defect to follow up; the
 *   person reads the same "not enough stock" a service refusal gives.
 * - A deadlock or write conflict (SQLSTATE 40P01 or 40001). PostgreSQL rolled
 *   the whole transaction back, so the outcome is known and nothing was
 *   saved: try again, with the same idempotency key. A deadlock taking the
 *   balance lock comes through `$executeRaw` as P2010, one in a model query
 *   as P2034, so the driver's `kind` decides, not the P-code.
 *
 * Kept apart from `classifyPrismaError`, whose unmapped codes are defects
 * logged at error level: these are still logged at error level by the
 * central handler, each under its own event. Returns null for anything else.
 */
export function classifyDatabaseRefusal(err: unknown): DatabaseRefusal | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'string' || !/^P\d{4}$/.test(code)) return null;
  const cause = driverCause(err);
  if (!cause) return null;
  if (cause.originalCode === '23514' && typeof cause.originalMessage === 'string'
    && cause.originalMessage.includes(`"${STOCK_FLOOR_CONSTRAINT}"`)) {
    return { event: 'stock-floor-refused', error: Errors.insufficientBalance(STOCK_FLOOR_MESSAGE) };
  }
  if ((code === 'P2034' || code === 'P2010') && cause.kind === 'TransactionWriteConflict') {
    return {
      event: 'transaction-conflict',
      error: Errors.conflict('Someone else changed the same records at the same moment, so nothing was saved. Try again.'),
    };
  }
  return null;
}

/**
 * Add a requestId to an already-serialised error body that lacks one, leaving
 * anything that is not a recognised envelope untouched. Used at the response
 * boundary so a directly-sent route error still carries a reference the user
 * can quote, without every call site having to pass the id.
 */
export function withRequestId(payload: string, requestId: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return payload;
  }
  const envelope = (parsed as { error?: unknown } | null)?.error;
  if (typeof envelope !== 'object' || envelope === null) return payload;
  if (typeof (envelope as { requestId?: unknown }).requestId === 'string') return payload;
  return JSON.stringify({
    error: { ...(envelope as Record<string, unknown>), requestId },
  });
}

/**
 * Build the client-visible envelope for any thrown value. `ApiError`s pass
 * their own code and message through; a recognisable database fault is
 * classified; anything else is a generic internal error whose real detail is
 * kept in the server log, never in the response.
 */
export function toErrorEnvelope(err: unknown, requestId?: string): ErrorEnvelope {
  if (err instanceof ApiError) {
    return {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details !== undefined ? { details: err.details } : {}),
        ...(requestId ? { requestId } : {}),
      },
    };
  }
  const classified = classifyDatabaseRefusal(err)?.error ?? classifyPrismaError(err);
  if (classified) {
    return {
      error: {
        code: classified.code,
        message: classified.message,
        ...(requestId ? { requestId } : {}),
      },
    };
  }
  return {
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
      ...(requestId ? { requestId } : {}),
    },
  };
}
