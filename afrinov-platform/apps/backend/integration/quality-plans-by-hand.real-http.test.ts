// Real-HTTP + real-database tests for a Quality Control Plan signed by hand (ADR-085): the Quality Engineer or the
// Workshop Manager chooses the method; the plan in force prints with its clearance columns blank, is signed on the
// floor, and its scan, uploaded by either of them, clears it the moment it is uploaded, for the project's completion
// and the data pack's gaps; a scan keeps it signed by hand, a revision keeps the method, and a client's person sees
// the scan of their own project only.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, clientPerson, fileEvidence, login, prisma, requireAdminPassword, runId, startServer, tinyPdf, type TestServer } from './helpers.js';
import { pdfText } from '../src/test-support/pdf-text.js';

interface Step { id: string; number: string; verificationDocument: string | null; workshopCheck: string | null }
interface Plan {
  id: string; revision: number; status: string; signing: 'SYSTEM' | 'HAND'; signedByHand: boolean;
  signedCopies: Array<{ id: string; fileName: string; contentType: string; size: number; uploadedBy: { id: string } }>;
  progress: { cleared: number; required: number };
  stages: Array<{ steps: Step[] }>;
}
interface ApiErrorBody { error: { code: string; message: string } }

describe('A quality plan signed by hand over real HTTP (ADR-085)', () => {
  const run = runId();
  const projectNumber = `AFRI-${parseInt(run, 16) + 7}`;
  const otherProject = `AFRI-${parseInt(run, 16) + 8}`;
  let server: TestServer;
  let admin: ReturnType<typeof client>;
  let quality: ReturnType<typeof client>;
  let qualityToken: string;
  let workshop: ReturnType<typeof client>;
  let workshopId: string;
  let storeman: ReturnType<typeof client>;
  let director: ReturnType<typeof client>;
  let directorId: string;

  async function user(label: string, roles: string[]): Promise<{ api: ReturnType<typeof client>; id: string; token: string }> {
    const email = `it-qcph-${label}-${run}@example.test`;
    const password = `It-${run}-qcph`;
    const made = await admin<{ id: string }>('POST', '/users', { email, name: `${label} ${run}`, password, roleNames: roles, mustChangePassword: false });
    expect(made.status).toBe(201);
    const token = await login(server.port, email, password);
    return { api: client(server.port, token), id: made.body.id, token };
  }
  const get = (token: string, path: string) => fetch(`http://127.0.0.1:${server.port}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
  const gaps = async () => (await quality<{ gaps: string[] }>('GET', `/projects/${projectNumber}/data-pack`)).body.gaps;

  beforeAll(async () => {
    server = await startServer();
    admin = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    ({ api: quality, token: qualityToken } = await user('quality', ['QUALITY_ENGINEER']));
    ({ api: workshop, id: workshopId } = await user('workshop', ['WORKSHOP_MANAGER']));
    ({ api: storeman } = await user('storeman', ['STORE_CONTROLLER']));
    ({ api: director, id: directorId } = await user('director', ['DIRECTOR']));
    for (const [n, name] of [[projectNumber, 'Hydraulic cylinder'], [otherProject, 'Other job']] as const) {
      expect((await admin('POST', '/projects', { projectNumber: n, name: `${name} ${run}`, client: 'Northam Platinum', status: 'ACTIVE' })).status).toBe(201);
    }
  });

  afterAll(async () => {
    // A plan takes its scans with it (migration 118); a scan alone is never deleted.
    await prisma.qualityPlan.deleteMany({ where: { projectNumber: { in: [projectNumber, otherProject] } } });
    await server?.close();
  });

  let plan: Plan;

  it('lets only the Quality Engineer or the Workshop Manager (the Director standing in) choose to sign by hand, on a draft', async () => {
    const draft = await quality<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: 'Hydraulic cylinder', quantity: '2' }, { 'Idempotency-Key': `qcph-${run}` });
    expect(draft.status).toBe(201);
    expect(draft.body).toMatchObject({ signing: 'SYSTEM', signedByHand: false, signedCopies: [] });
    const choose = (who: ReturnType<typeof client>, signing: string) => who<Plan & ApiErrorBody>('PUT', `/quality-plans/${draft.body.id}/signing`, { signing });
    expect((await choose(storeman, 'HAND')).status).toBe(403);
    expect((await choose(admin, 'HAND')).status).toBe(403);
    expect((await choose(quality, 'PAPER')).status).toBe(400);
    // ADR-094: the Director chooses it standing in; the Quality Engineer may choose it back.
    const byDirector = await choose(director, 'SYSTEM');
    expect(byDirector.status).toBe(200);
    expect(byDirector.body.signing).toBe('SYSTEM');
    const chosen = await choose(quality, 'HAND');
    expect(chosen.status).toBe(200);
    expect(chosen.body.signing).toBe('HAND');
    // A draft isn't signed yet: its scan waits for approval.
    expect((await quality('POST', `/quality-plans/${draft.body.id}/signed-copy`, await tinyPdf(), { 'x-file-name': 'early.pdf' })).status).toBe(409);
    const approved = await workshop<Plan>('POST', `/quality-plans/${draft.body.id}/approve`);
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'APPROVED', signing: 'HAND', signedByHand: false });
    plan = approved.body;
    const logged = await prisma.auditLogEntry.findFirst({ where: { entityId: plan.id, action: 'SET_SIGNING' } });
    expect(logged?.after).toMatchObject({ signing: 'HAND', revision: 0 });
  });

  it('holds the project and the pack until the scan is uploaded', async () => {
    // The pack names its gaps once the project has an index.
    expect((await quality('POST', `/projects/${projectNumber}/data-pack-index`, {})).status).toBe(201);
    expect(await gaps()).toEqual(expect.arrayContaining([`Quality plan Rev 0 is signed by hand: its signed scan is not uploaded yet.`]));
    const held = await admin<ApiErrorBody>('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' });
    expect(held.status).toBe(409);
    expect(held.body.error.message).toContain('signed by hand: upload its signed scan');
  });

  it('prints the plan to sign by hand with its clearances blank, beside the plan as signed in the system', async () => {
    // One step signed in the system all the same: the plan stays a roadmap and can still be signed there.
    const step = plan.stages.flatMap((s) => s.steps).find((s) => s.workshopCheck && s.verificationDocument)!;
    await fileEvidence(workshop, projectNumber, step);
    expect((await workshop('POST', `/quality-plan-steps/${step.id}/sign-offs`, { party: 'A' })).status).toBe(201);
    const full = await get(qualityToken, `/quality-plans/${plan.id}/print`);
    expect(full.status).toBe(200);
    const fullText = pdfText(Buffer.from(await full.arrayBuffer()));
    expect(fullText).toContain('Signed off in system');
    // Marked under its heading as generated and signed in the system.
    expect(fullText).toContain('System generated');
    const blank = await get(qualityToken, `/quality-plans/${plan.id}/print?blank=true`);
    expect(blank.status).toBe(200);
    expect(blank.headers.get('content-disposition')).toContain('QCP Rev 0 to sign by hand.pdf');
    const blankText = pdfText(Buffer.from(await blank.arrayBuffer()));
    expect(blankText).not.toContain('Signed off in system');
    // The blank print becomes the hand-signed original: the plain heading.
    expect(blankText).toContain('QUALITY CONTROL PLAN');
    expect(blankText).not.toContain('System generated');
    expect((await get(qualityToken, `/quality-plans/${plan.id}/print?blank=maybe`)).status).toBe(400);
  });

  it('takes the scan only from the Quality Engineer or the Workshop Manager (the Director standing in), and only while signed by hand', async () => {
    const upload = (who: ReturnType<typeof client>, bytes: Uint8Array, name = 'signed plan.pdf') =>
      who<Plan & ApiErrorBody>('POST', `/quality-plans/${plan.id}/signed-copy`, bytes, { 'x-file-name': encodeURIComponent(name) });
    expect((await upload(storeman, await tinyPdf())).status).toBe(403);
    expect((await upload(admin, await tinyPdf())).status).toBe(403);
    expect((await upload(workshop, new TextEncoder().encode('not a scan'))).status).toBe(400);
    // Signed in the system, there is no scan to take.
    expect((await quality('PUT', `/quality-plans/${plan.id}/signing`, { signing: 'SYSTEM' })).status).toBe(200);
    const refused = await upload(workshop, await tinyPdf());
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toContain('signed in the system');
    expect((await workshop('PUT', `/quality-plans/${plan.id}/signing`, { signing: 'HAND' })).status).toBe(200);

    const first = await upload(workshop, await tinyPdf(), 'QCP Rev 0 signed.pdf');
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ signing: 'HAND', signedByHand: true });
    expect(first.body.signedCopies).toEqual([expect.objectContaining({ fileName: 'QCP Rev 0 signed.pdf', contentType: 'application/pdf', uploadedBy: expect.objectContaining({ id: workshopId }) })]);
    const second = await upload(quality, await tinyPdf(), 'QCP Rev 0 signed again.pdf');
    expect(second.status).toBe(201);
    expect(second.body.signedCopies.map((c) => c.fileName)).toEqual(['QCP Rev 0 signed.pdf', 'QCP Rev 0 signed again.pdf']);
    // ADR-094: the Director uploads one standing in.
    const third = await upload(director, await tinyPdf(), 'QCP Rev 0 by the Director.pdf');
    expect(third.status).toBe(201);
    expect(third.body.signedCopies.at(-1)).toMatchObject({ fileName: 'QCP Rev 0 by the Director.pdf', uploadedBy: expect.objectContaining({ id: directorId }) });
    plan = third.body;
    const row = (await quality<Array<{ id: string; signing: string; signedByHand: boolean }>>('GET', `/quality-plans?status=APPROVED`)).body.find((r) => r.id === plan.id);
    expect(row).toMatchObject({ signing: 'HAND', signedByHand: true });

    // A scan keeps it signed by hand.
    const back = await quality<ApiErrorBody>('PUT', `/quality-plans/${plan.id}/signing`, { signing: 'SYSTEM' });
    expect(back.status).toBe(409);
    expect(back.body.error.message).toContain('stays signed by hand');
  });

  it('clears the plan for the pack the moment the scan is uploaded, with clearances still unsigned in the system', async () => {
    expect(plan.progress.cleared).toBeLessThan(plan.progress.required);
    expect((await gaps()).filter((g) => g.startsWith('Quality plan'))).toEqual([]);
  });

  it("lets a client's person download the scan of their own project only", async () => {
    const copyId = plan.signedCopies[0]!.id;
    const own = await clientPerson(server.port, admin, `${run}-hand`, [projectNumber]);
    const other = await clientPerson(server.port, admin, `${run}-hand-other`, [otherProject]);
    const res = await get(own.token, `/quality-plan-signed-copies/${copyId}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect((await get(other.token, `/quality-plan-signed-copies/${copyId}`)).status).toBe(403);
    expect((await storeman('GET', `/quality-plan-signed-copies/${copyId}`)).status).toBe(403);
    expect((await quality('GET', `/quality-plan-signed-copies/00000000-0000-0000-0000-000000000000`)).status).toBe(404);
  });

  it('keeps the scans as uploaded: no change, no delete, no TRUNCATE (migration 118)', async () => {
    const copyId = plan.signedCopies[0]!.id;
    await expect(prisma.qualityPlanHandCopy.update({ where: { id: copyId }, data: { fileName: 'other.pdf' } })).rejects.toThrow(/rows are only added/);
    await expect(prisma.qualityPlanHandCopy.delete({ where: { id: copyId } })).rejects.toThrow(/rows are only added/);
    const truncate = prisma.$transaction(async (tx) => { await tx.$executeRawUnsafe('TRUNCATE "quality_plan_hand_copies"'); });
    await expect(truncate).rejects.toThrow(/rows are only added/);
    expect(await prisma.qualityPlanHandCopy.count({ where: { id: copyId } })).toBe(1);
  });

  it('keeps the method on a revision, without the scan, and completes the project on the scan', async () => {
    const rev1 = await quality<Plan>('POST', `/quality-plans/${plan.id}/revisions`, { note: 'Seal kit changed' }, { 'Idempotency-Key': `qcph-rev-${run}` });
    expect(rev1.status).toBe(201);
    expect(rev1.body).toMatchObject({ revision: 1, signing: 'HAND', signedByHand: false, signedCopies: [] });
    expect((await quality('DELETE', `/quality-plans/${rev1.body.id}`)).status).toBe(200);
    expect((await admin('PATCH', `/projects/${projectNumber}`, { status: 'COMPLETED' })).status).toBe(200);
    // A closed project's method doesn't change.
    expect((await quality('PUT', `/quality-plans/${plan.id}/signing`, { signing: 'HAND' })).status).toBe(409);
  });
});
