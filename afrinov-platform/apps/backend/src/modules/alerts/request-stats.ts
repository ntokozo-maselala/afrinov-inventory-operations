// The requests of the current five-minute window, for the alert rules
// (ADR-088): how many, how many failed with a server error, how fast page
// reads were, and how often the stock floor refused a movement. The server's
// hooks record into it; each alert tick takes the window and starts a new one.
// In memory and bounded: a busy window keeps at most MAX_READS timings.
import { percentile } from '../../shared/performance-targets.js';
import type { RequestFigures } from './alert-rules.js';

const MAX_READS = 20_000;

export interface RequestStats {
  /** One answered request. A read is a GET answered with JSON: a page's data, not an export or a probe. */
  record(statusCode: number, ms: number, read: boolean): void;
  stockFloorRefused(): void;
  /** The figures since the last take, and a fresh window. */
  take(): RequestFigures;
}

export function createRequestStats(random: () => number = Math.random): RequestStats {
  let requests = 0;
  let serverErrors = 0;
  let refusals = 0;
  let readMs: number[] = [];
  let reads = 0;
  return {
    record(statusCode, ms, read) {
      requests += 1;
      if (statusCode >= 500) serverErrors += 1;
      if (read && statusCode < 400) {
        reads += 1;
        // Past the cap, keep a fair sample (reservoir sampling): the nth read
        // replaces a random kept one with chance MAX_READS / n, so every read
        // of the window is as likely to be kept as any other.
        if (readMs.length < MAX_READS) readMs.push(ms);
        else {
          const index = Math.floor(random() * reads);
          if (index < MAX_READS) readMs[index] = ms;
        }
      }
    },
    stockFloorRefused() { refusals += 1; },
    take() {
      const figures: RequestFigures = {
        requests, serverErrors, reads, readP95Ms: percentile(readMs, 95), stockFloorRefusals: refusals,
      };
      requests = 0; serverErrors = 0; refusals = 0; reads = 0; readMs = [];
      return figures;
    },
  };
}

/** The server's one window. */
export const requestStats = createRequestStats();

/** Whether a request counts as a page read: a GET, not a probe, answered with JSON. */
export function isPageRead(method: string, url: string, contentType: unknown): boolean {
  if (method !== 'GET') return false;
  const path = url.split('?')[0] ?? '';
  // `/` names the service (the smoke test reads it): a probe, not a page.
  if (path === '/' || path === '/health' || path === '/health/ready' || path.startsWith('/api/v1/health')) return false;
  return typeof contentType === 'string' && contentType.startsWith('application/json');
}
