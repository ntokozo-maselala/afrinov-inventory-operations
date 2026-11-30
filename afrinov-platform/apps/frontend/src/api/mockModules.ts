// The in-memory mock modules serve the demo bundle (`npm run build:frontend-only`),
// `npm run dev:frontend-only` and the tests, never a production build: vite.config.ts
// refuses a production build with VITE_FRONTEND_ONLY=true, so nothing there asks
// for them. They are still loaded only through here, because Vite writes MODE into
// the bundle as a literal: in a production build each test below becomes a constant,
// the bundler drops the import, and no mock chunk is written (RE-03). A check on
// FRONTEND_ONLY alone can't do that: it is read when the app runs, so the import
// stays reachable.

const NOT_IN_PRODUCTION = 'The in-memory mock data is not part of a production build.';

/** The mock API behind `api` and the RFQ quote files when VITE_FRONTEND_ONLY is on. */
export function loadMockApi(): Promise<typeof import('../mock/mockApi')> {
  return import.meta.env.MODE === 'production'
    ? Promise.reject(new Error(NOT_IN_PRODUCTION))
    : import('../mock/mockApi');
}

/** The mock receipt images when VITE_FRONTEND_ONLY is on. */
export function loadMockReceipts(): Promise<typeof import('../mock/mockReceipts')> {
  return import.meta.env.MODE === 'production'
    ? Promise.reject(new Error(NOT_IN_PRODUCTION))
    : import('../mock/mockReceipts');
}
