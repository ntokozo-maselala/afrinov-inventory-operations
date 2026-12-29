import { describe, it, expect, vi } from 'vitest';

const given = new Set(['u-1|AFRI-1404', 'u-1|QA 50% OFF']);
vi.mock('./db.js', () => ({
  prisma: {
    clientProjectAccess: {
      findUnique: async ({ where }: { where: { userId_projectNumber: { userId: string; projectNumber: string } } }) =>
        (given.has(`${where.userId_projectNumber.userId}|${where.userId_projectNumber.projectNumber}`) ? { userId: where.userId_projectNumber.userId } : null),
    },
  },
}));
const { clientMayCall } = await import('./client-fence.js');

describe('the client fence (ADR-061)', () => {
  it('lets a client account reach its plans, their print and signing column C', async () => {
    for (const [method, path] of [
      ['GET', '/api/v1/auth/me'], ['POST', '/api/v1/auth/logout'], ['GET', '/api/v1/quality-plans'],
      ['GET', '/api/v1/quality-plans/p-1'], ['GET', '/api/v1/quality-plans/p-1/print'], ['GET', '/api/v1/quality-plan-signed-copies/c-1'], ['GET', '/api/v1/projects/AFRI-1404/quality-plans'],
      ['POST', '/api/v1/quality-plan-steps/s-1/sign-offs'], ['DELETE', '/api/v1/quality-plan-steps/s-1/sign-offs/C'],
      // ADR-076: several steps of column C signed at once.
      ['POST', '/api/v1/quality-plans/p-1/sign-offs'],
    ] as const) expect(await clientMayCall('u-1', method, path), `${method} ${path}`).toBe(true);
  });

  it('opens a project page only for a project the account was given', async () => {
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/AFRI-1404')).toBe(true);
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/AFRI-1402')).toBe(false);
    expect(await clientMayCall('u-2', 'GET', '/api/v1/projects/AFRI-1404')).toBe(false);
  });

  it('decodes the raw path once, as the router does, and refuses a malformed escape (QA-02)', async () => {
    // The route reads the parameter the router decoded once; the fence must check the same project.
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/QA%2050%25%20OFF')).toBe(true);
    // Decoded twice this would read AFRI-1404; once, it is AFRI-%31404, which was not given.
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/AFRI-%2531404')).toBe(false);
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/AFRI%ZZ')).toBe(false);
    expect(await clientMayCall('u-1', 'GET', '/api/v1/projects/AFRI%')).toBe(false);
  });

  it('refuses everything else, the routes any signed-in person may read among them', async () => {
    for (const [method, path] of [
      ['GET', '/api/v1/materials'], ['GET', '/api/v1/suppliers'], ['GET', '/api/v1/projects'], ['GET', '/api/v1/settings'],
      ['GET', '/api/v1/quality-plans/waiting'], ['GET', '/api/v1/quality-plans/template'], ['POST', '/api/v1/quality-plans/p-1/approve'],
      ['PATCH', '/api/v1/quality-plans/p-1'], ['GET', '/api/v1/projects/AFRI-1404/quality-records'], ['GET', '/api/v1/projects/AFRI-1404/data-pack'],
      ['POST', '/api/v1/auth/me'], ['DELETE', '/api/v1/quality-plan-steps/s-1/sign-offs/X'],
      // Sending a step back is the Quality Engineer's (ADR-075), and the bulk sign takes no sub-path.
      ['POST', '/api/v1/quality-plan-steps/s-1/send-back'], ['PUT', '/api/v1/quality-plans/p-1/signing'], ['POST', '/api/v1/quality-plans/p-1/signed-copy'], ['POST', '/api/v1/quality-plans/p-1/sign-offs/C'], ['GET', '/api/v1/quality-plans/p-1/sign-offs'],
    ] as const) expect(await clientMayCall('u-1', method, path), `${method} ${path}`).toBe(false);
  });
});
