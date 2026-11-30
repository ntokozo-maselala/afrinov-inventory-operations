// @vitest-environment node
//
// RE-02: the browser suite's Vite passes /api through to the test backend, so
// Vite listening on every interface put that backend on the local network for
// the length of a run. These checks keep both servers on loopback.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FRONTEND_HOST, FRONTEND_ORIGIN, FRONTEND_PORT } from './origin';

const here = dirname(fileURLToPath(import.meta.url));
const setup = readFileSync(join(here, 'global-setup.ts'), 'utf8');

describe('where the browser suite listens', () => {
  it('is a loopback address, named as an address so IPv4 and IPv6 cannot disagree', () => {
    expect(['127.0.0.1', '::1']).toContain(FRONTEND_HOST);
    expect(FRONTEND_ORIGIN).toBe(`http://${FRONTEND_HOST}:${FRONTEND_PORT}`);
  });

  it('starts Vite with that address after --host, never a bare --host', () => {
    expect(setup).toContain("'--host', FRONTEND_HOST");
    expect(setup).not.toMatch(/'--host',\s*'--/);
  });

  it('starts the backend on loopback too', () => {
    expect(setup).toContain("HOST: '127.0.0.1'");
  });
});
