// Real-HTTP + real-database tests for two kinds of input that answered 500,
// found by the system verification of December 2026
// (docs/quality-assurance/DEFECT_REGISTER.md):
//
// - QA-02: project, job-card and timesheet routes decoded a path parameter
//   the router had already decoded. A `%` in a project number made its pages
//   throw (500), and `%25` followed by two hex digits read another project.
// - QA-01: a NUL character, which PostgreSQL refuses in text, reached the
//   database from a path, a query or a body and was logged as a defect.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, clientPerson, login, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

type ErrorBody = { error: { code: string; message: string } };

describe('path and text values over real HTTP', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  /** A project number the API accepts that holds a `%`. */
  const percent = `IT 50% OFF ${run}`;
  /** One whose `%` is followed by two hex digits: decoded twice, `%41` would read `A`. */
  const hexPercent = `IT-%41-${run}`;

  beforeAll(async () => {
    server = await startServer();
    const token = await login(server.port, ADMIN_EMAIL, requireAdminPassword());
    api = client(server.port, token);
    for (const projectNumber of [percent, hexPercent, `IT-A-${run}`]) {
      const made = await api('POST', '/projects', { projectNumber, name: `Path test ${projectNumber}`, status: 'ACTIVE' });
      expect(made.status, projectNumber).toBe(201);
    }
  });

  afterAll(async () => {
    await server.close();
  });

  describe('a % in a path parameter is read once (QA-02)', () => {
    it('opens a project whose number holds a %, and its pages', async () => {
      const at = `/projects/${encodeURIComponent(percent)}`;
      const project = await api<{ projectNumber: string }>('GET', at);
      expect(project.status).toBe(200);
      expect(project.body.projectNumber).toBe(percent);
      for (const page of ['/schedules', '/closing-check', '/leftovers', '/control', '/budget', '/procurement']) {
        const res = await api('GET', `${at}${page}`);
        expect(res.status, page).toBeLessThan(500);
        expect(res.status, page).not.toBe(404);
      }
    });

    it('changes a project whose number holds a %', async () => {
      const res = await api<{ name: string }>('PATCH', `/projects/${encodeURIComponent(percent)}`, { name: `Renamed ${run}` });
      expect(res.status).toBe(200);
      expect(res.body.name).toBe(`Renamed ${run}`);
    });

    it('reads the project asked for, never the one a second decode would give', async () => {
      const res = await api<{ projectNumber: string }>('GET', `/projects/${encodeURIComponent(hexPercent)}`);
      expect(res.status).toBe(200);
      expect(res.body.projectNumber).toBe(hexPercent);
    });

    it('answers a parameter that is not a record with 404, not 500', async () => {
      for (const path of ['/projects/abc%25zz', '/projects/abc%25', '/job-cards/x%25', '/timesheets/x%25', '/projects/abc%25zz/schedules']) {
        const res = await api('GET', path);
        expect(res.status, path).toBeLessThan(500);
      }
      expect((await api('GET', '/projects/abc%25zz')).status).toBe(404);
    });

    it("lets a client's person open the project they were given when its number holds a %", async () => {
      const person = await clientPerson(server.port, api, `pct-${run}`, [percent]);
      expect((await person.api('GET', `/projects/${encodeURIComponent(percent)}`)).status).toBe(200);
      // The fence and the route read the same project: one not given stays refused.
      expect((await person.api('GET', `/projects/${encodeURIComponent(hexPercent)}`)).status).toBe(403);
      expect((await person.api('GET', `/projects/${encodeURIComponent(`IT-A-${run}`)}`)).status).toBe(403);
    });

    it("never lets a client's person read another project through a % in the number they were given", async () => {
      // Before the fix the fence checked IT-%41-… (given) while the route,
      // decoding again, read IT-A-… (not given).
      const person = await clientPerson(server.port, api, `hex-${run}`, [hexPercent]);
      const res = await person.api<{ projectNumber: string }>('GET', `/projects/${encodeURIComponent(hexPercent)}`);
      expect(res.status).toBe(200);
      expect(res.body.projectNumber).toBe(hexPercent);
    });
  });

  describe('a NUL character is refused as a mistake, not a defect (QA-01)', () => {
    it('in a path parameter', async () => {
      for (const path of ['/projects/%00', '/projects/a%00b', '/projects/a%00b/schedules']) {
        const res = await api<ErrorBody>('GET', path);
        expect(res.status, path).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
        expect(res.body.error.message).not.toMatch(/0x00|UTF8|invalid byte/i);
      }
    });

    it('in a query value', async () => {
      const res = await api<ErrorBody>('GET', '/materials?q=a%00b');
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    });

    it('in a query value matched inside JSON, which PostgreSQL refuses as 22P05', async () => {
      // Stock counts filter the audit log's JSON details by location.
      for (const value of ['%00', 'a%00b']) {
        const res = await api<ErrorBody>('GET', `/stock-counts?locationId=${value}`);
        expect(res.status, value).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('in a body, saving nothing', async () => {
      const name = `IT nul ${run}\u0000x`;
      const res = await api<ErrorBody>('POST', '/locations', { name, type: 'RACK' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      const listed = await api<{ data?: Array<{ name: string }> } | Array<{ name: string }>>('GET', '/locations');
      const rows = Array.isArray(listed.body) ? listed.body : listed.body.data ?? [];
      expect(rows.some((l) => l.name.startsWith(`IT nul ${run}`))).toBe(false);
    });
  });
});
