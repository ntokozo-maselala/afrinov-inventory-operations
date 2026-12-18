// @vitest-environment node
//
// RE-02: the browser suite's Vite passes /api through to the test backend, so
// Vite listening on every interface put that backend on the local network for
// the length of a run. These checks keep both servers on loopback.
//
// The addresses are written once, in origin.ts: a spec that wrote its own port
// reached the dev app on 4000 while the suite's backend ran on another port.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  API_BASE, BACKEND_HOST, BACKEND_ORIGIN, BACKEND_PORT, FRONTEND_HOST, FRONTEND_ORIGIN, FRONTEND_PORT, portFrom,
} from './origin';

const here = dirname(fileURLToPath(import.meta.url));
const setup = readFileSync(join(here, 'global-setup.ts'), 'utf8');
const viteConfig = readFileSync(join(here, '..', 'vite.config.ts'), 'utf8');

describe('where the browser suite listens', () => {
  it('is the IPv4 loopback address, named as an address so IPv4 and IPv6 cannot disagree', () => {
    // IPv4 only: an IPv6 host would need brackets in the origin, and Vite's
    // --host takes it without them.
    expect(FRONTEND_HOST).toBe('127.0.0.1');
    const origin = new URL(FRONTEND_ORIGIN);
    expect(origin.hostname).toBe(FRONTEND_HOST);
    expect(origin.port).toBe(String(FRONTEND_PORT));
    expect(origin.origin).toBe(FRONTEND_ORIGIN);
  });

  it('starts Vite with that address after --host, never a bare --host', () => {
    expect(setup).toContain("'--host', FRONTEND_HOST");
    expect(setup).not.toMatch(/'--host',\s*'--/);
  });

  it('starts the backend on loopback too, at the port in origin.ts', () => {
    expect(BACKEND_HOST).toBe('127.0.0.1');
    const origin = new URL(BACKEND_ORIGIN);
    expect(origin.hostname).toBe(BACKEND_HOST);
    expect(origin.port).toBe(String(BACKEND_PORT));
    expect(API_BASE).toBe(`${BACKEND_ORIGIN}/api/v1`);
    expect(setup).toContain('HOST: BACKEND_HOST');
    expect(setup).toContain('PORT: String(BACKEND_PORT)');
    expect(setup).toContain('assertPortFree(BACKEND_PORT');
  });

  it("sends Vite's /api to the backend the suite started", () => {
    expect(setup).toContain('API_PROXY_TARGET: BACKEND_ORIGIN');
    expect(viteConfig).toContain('process.env.API_PROXY_TARGET');
  });

  it('reads ports set in .env.test: the config loads it before origin.ts', () => {
    const config = readFileSync(join(here, '..', 'playwright.config.ts'), 'utf8');
    const loads = config.indexOf("import './e2e/test-env.js'");
    expect(loads).toBeGreaterThanOrEqual(0);
    expect(loads).toBeLessThan(config.indexOf("from './e2e/origin.js'"));
  });

  it('writes no loopback URL, 4000 or 5173 in any other file of the suite', () => {
    // Every folder, as Playwright finds specs in every folder.
    const files = readdirSync(here, { recursive: true, encoding: 'utf8' })
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && f !== 'origin.ts' && !f.endsWith('.test.ts'));
    expect(files).toContain('sign-out.spec.ts');
    for (const file of files) {
      const text = readFileSync(join(here, file), 'utf8');
      expect(text, file).not.toMatch(/https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/);
      expect(text, file).not.toMatch(/\b(4000|5173)\b/);
    }
  });
});

describe('ports from the environment', () => {
  it('takes the default when nothing is set', () => {
    expect(portFrom('E2E_BACKEND_PORT', undefined, 4000)).toBe(4000);
    expect(portFrom('E2E_BACKEND_PORT', ' ', 4000)).toBe(4000);
  });

  it('takes a port that is set', () => {
    expect(portFrom('E2E_BACKEND_PORT', '4810', 4000)).toBe(4810);
  });

  it.each(['abc', '40.5', '-1', '80', '70000', '4000x'])('refuses %s', (raw) => {
    expect(() => portFrom('E2E_BACKEND_PORT', raw, 4000)).toThrow(/E2E_BACKEND_PORT must be a whole number/);
  });
});
