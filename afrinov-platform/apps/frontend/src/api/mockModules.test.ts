import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadMockApi, loadMockReceipts } from './mockModules';

// RE-03: the mock modules load in every mode but production, where the build
// folds MODE to a literal and drops them. Here MODE is read when the app runs,
// so stubbing it shows the same answer the folded build gives.
describe('mock modules', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('loads the mock API and receipts outside production, as the demo bundle and the tests need', async () => {
    vi.stubEnv('MODE', 'demo');
    expect(typeof (await loadMockApi()).createMockApi).toBe('function');
    expect(typeof (await loadMockReceipts()).mockGetReceiptImage).toBe('function');
  });

  it('refuses both in a production build, so nothing can reach mock data there', async () => {
    vi.stubEnv('MODE', 'production');
    await expect(loadMockApi()).rejects.toThrow('not part of a production build');
    await expect(loadMockReceipts()).rejects.toThrow('not part of a production build');
  });
});
