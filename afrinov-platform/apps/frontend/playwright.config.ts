// First: loads apps/backend/.env.test, so origin.ts below reads any ports set there.
import './e2e/test-env.js';
import { defineConfig, devices } from '@playwright/test';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { requireIsolatedTestDatabaseUrl } from '../backend/scripts/test-environment.js';
import { FRONTEND_ORIGIN } from './e2e/origin.js';

const here = dirname(fileURLToPath(import.meta.url));
const frontendDir = here;
const backendDir = resolve(here, '../backend');

// It accepts only a local database whose name has the explicit `_test` suffix.
requireIsolatedTestDatabaseUrl();

export { frontendDir, backendDir };

export default defineConfig({
  testDir: resolve(frontendDir, 'e2e'),
  // Browser specs only: e2e/*.test.ts are Vitest unit tests of the suite's helpers.
  testMatch: '**/*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  retries: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: FRONTEND_ORIGIN,
    headless: true,
    trace: 'on-first-retry',
    actionTimeout: 15_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  globalSetup: resolve(frontendDir, 'e2e/global-setup.ts'),
});
