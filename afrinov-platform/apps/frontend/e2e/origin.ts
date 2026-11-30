// Where the browser suite's servers listen: loopback only, by address (RE-02).
// Vite passes /api through to the test backend, so a Vite bound to every
// interface (`--host`) put that backend on the local network for the length of
// a run. One address for the browser, the readiness checks and CORS, so IPv4 and
// IPv6 can't disagree over what "localhost" means.
export const FRONTEND_HOST = '127.0.0.1';
export const FRONTEND_PORT = 5173;
export const FRONTEND_ORIGIN = `http://${FRONTEND_HOST}:${FRONTEND_PORT}`;
