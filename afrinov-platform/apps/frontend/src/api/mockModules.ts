// The in-memory mock modules serve the demo bundle (`npm run build:frontend-only`),
// `npm run dev:frontend-only` and the tests, never a production build: vite.config.ts
// refuses a production build with VITE_FRONTEND_ONLY=true, so nothing there asks
// for them. They are still loaded only through here, gated on
// __AFRINOV_PRODUCTION_BUILD__, which vite.config.ts defines as a literal: true
// only for `vite build` in production mode, the case its refusal covers. In that
// build each test below becomes a constant, the bundler drops the import, and no
// mock chunk is written (RE-03). A dev server keeps the mock whatever its mode. A
// check on FRONTEND_ONLY alone can't drop the chunk: it is read when the app runs,
// so the import stays reachable. Vitest doesn't define the constant, so its
// absence means "not a production build".

const NOT_IN_PRODUCTION = 'The in-memory mock data is not part of a production build.';

/** The mock API behind `api` and the RFQ quote files when VITE_FRONTEND_ONLY is on. */
export function loadMockApi(): Promise<typeof import('../mock/mockApi')> {
  // Written out in each loader, not called from a helper: the bundler folds an
  // expression, but keeps a call, and with it the import.
  return typeof __AFRINOV_PRODUCTION_BUILD__ !== 'undefined' && __AFRINOV_PRODUCTION_BUILD__
    ? Promise.reject(new Error(NOT_IN_PRODUCTION))
    : import('../mock/mockApi');
}

/** The mock receipt images when VITE_FRONTEND_ONLY is on. */
export function loadMockReceipts(): Promise<typeof import('../mock/mockReceipts')> {
  // Written out in each loader, not called from a helper: the bundler folds an
  // expression, but keeps a call, and with it the import.
  return typeof __AFRINOV_PRODUCTION_BUILD__ !== 'undefined' && __AFRINOV_PRODUCTION_BUILD__
    ? Promise.reject(new Error(NOT_IN_PRODUCTION))
    : import('../mock/mockReceipts');
}
