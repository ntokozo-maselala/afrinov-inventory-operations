// Loads the browser suite's environment: imported first by playwright.config.ts,
// before e2e/origin.ts, so E2E_BACKEND_PORT and E2E_FRONTEND_PORT set in
// apps/backend/.env.test are in place when origin.ts reads them. (Imports run
// in order, before the body of the module importing them.)
//
// The browser suite must never inherit the backend's ordinary developer .env.
// It reads only the test file, and variables already set in the shell win.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTestEnvironmentFile } from '../../backend/scripts/test-environment.js';

const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../backend');

loadTestEnvironmentFile(resolve(backendDir, '.env.test'));
process.env.NODE_ENV = 'test';
