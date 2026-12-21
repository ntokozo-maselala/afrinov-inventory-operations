// Where the browser suite's servers listen, and where its specs send requests:
// the one place the suite's addresses are written. global-setup.ts starts the
// servers here, Vite passes /api to BACKEND_ORIGIN, and a spec that calls the
// API directly uses API_BASE. A spec that wrote its own port could reach a
// different server from the one the suite started (sign-out.spec.ts once
// reached the dev app on 4000 while the suite ran elsewhere).
//
// Loopback only, by address (RE-02). Vite passes /api through to the test
// backend, so a Vite bound to every interface (`--host`) put that backend on
// the local network for the length of a run. One address for the browser, the
// readiness checks and CORS, so IPv4 and IPv6 can't disagree over what
// "localhost" means.
//
// The ports are 5173 and 4000 unless E2E_FRONTEND_PORT and E2E_BACKEND_PORT
// say otherwise, so the suite can run while the dev app holds those.

/** A port from the environment, else the default; anything else is refused. */
export function portFrom(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const port = Number(raw.trim());
  if (!/^\d+$/.test(raw.trim()) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be a whole number from 1024 to 65535, not "${raw}".`);
  }
  return port;
}

export const FRONTEND_HOST = '127.0.0.1';
export const FRONTEND_PORT = portFrom('E2E_FRONTEND_PORT', process.env.E2E_FRONTEND_PORT, 5173);
export const FRONTEND_ORIGIN = `http://${FRONTEND_HOST}:${FRONTEND_PORT}`;

export const BACKEND_HOST = '127.0.0.1';
export const BACKEND_PORT = portFrom('E2E_BACKEND_PORT', process.env.E2E_BACKEND_PORT, 4000);
export const BACKEND_ORIGIN = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
export const API_BASE = `${BACKEND_ORIGIN}/api/v1`;

if (FRONTEND_PORT === BACKEND_PORT) {
  throw new Error(`E2E_FRONTEND_PORT and E2E_BACKEND_PORT must differ (both are ${FRONTEND_PORT}).`);
}
