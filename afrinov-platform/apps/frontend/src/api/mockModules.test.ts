import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMockApi, loadMockReceipts } from './mockModules';

// RE-03: the mock modules load everywhere but a production build, where
// vite.config.ts defines __AFRINOV_PRODUCTION_BUILD__ as true and the bundler
// drops them. Vitest doesn't define it, so stubbing the global shows the answer
// each kind of bundle gives.
describe('mock modules', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads the mock API and receipts when the constant is absent, as under Vitest', async () => {
    expect(typeof (await loadMockApi()).createMockApi).toBe('function');
    expect(typeof (await loadMockReceipts()).mockGetReceiptImage).toBe('function');
  });

  it('loads both in any bundle that is not a production build: the demo build, a dev server in any mode', async () => {
    vi.stubGlobal('__AFRINOV_PRODUCTION_BUILD__', false);
    expect(typeof (await loadMockApi()).createMockApi).toBe('function');
    expect(typeof (await loadMockReceipts()).mockGetReceiptImage).toBe('function');
  });

  it('refuses both in a production build, so nothing can reach mock data there', async () => {
    vi.stubGlobal('__AFRINOV_PRODUCTION_BUILD__', true);
    await expect(loadMockApi()).rejects.toThrow('not part of a production build');
    await expect(loadMockReceipts()).rejects.toThrow('not part of a production build');
  });
});
