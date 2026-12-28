// Browser workflow BP-11 (QA-06): a project's Quality Control Plan is approved
// and then signed in the system, column by column (ADR-049, ADR-061). The
// Quality Engineer drafts it (through the API: its editor isn't what is under
// test); the Workshop Manager approves it and signs column A with a remark,
// the Quality Engineer signs column B, and the client's person signs column C,
// each on the plan's own page. The server is asked what it stored after each.
import { test, expect, type Page } from '@playwright/test';
import { adminApi, apiAs, browserAs, ok, person, runId, type Api } from './workflow.js';

type Party = 'A' | 'B' | 'C';
interface SignOff { by: { id: string; name: string }; initials: string; remark?: string | null }
interface Step { id: string; number: string; description: string; signOffs?: Partial<Record<Party, SignOff>> }
interface Plan { id: string; status: string; revision: number; stages: Array<{ steps: Step[] }> }
interface ProjectPlans { approved: Plan | null; draft: Plan | null }

const STEP = 'Dye Pen Test';
/** A file the server takes as a PDF: it is typed from its first bytes. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

test('a quality plan is approved and signed in all three columns, each by its own party', async ({ browser }) => {
  test.setTimeout(150_000);
  const run = runId();
  const { api: admin, dispose } = await adminApi();
  const projectNumber = `E2E-QCP-${run}`;
  const closers: Array<() => Promise<void>> = [dispose];
  try {
    // Set-up: a project, its Quality Engineer, Workshop Manager and client's person, and a draft plan of one step
    // that asks something of all three.
    ok(await admin('POST', '/projects', { projectNumber, name: `E2E plan job ${run}`, client: 'E2E client', status: 'ACTIVE' }), 201, 'project');
    const engineer = await person(admin, run, 'Quality', ['QUALITY_ENGINEER'], { phone: '011 555 0101' });
    const manager = await person(admin, run, 'Workshop', ['WORKSHOP_MANAGER'], { phone: '011 555 0102' });
    const client = await person(admin, run, 'Client', ['CLIENT'], { phone: '011 555 0103', clientProjects: [projectNumber] });
    const quality = await apiAs(engineer.email, engineer.password);
    closers.push(quality.dispose);
    const draft = ok(await quality.api<Plan>('POST', `/projects/${projectNumber}/quality-plans`, { item: `E2E pump ${run}` }), 201, 'draft plan');
    ok(await quality.api('PATCH', `/quality-plans/${draft.id}`, {
      stages: [{ name: 'Workshop Fabrication', steps: [{ description: STEP, verificationDocument: 'NDE report', dataBook: true, workshopCheck: 'H', qualityCheck: 'H', clientCheck: 'W', remarks: null }] }],
    }), 200, 'plan steps');
    const plans = () => admin<ProjectPlans>('GET', `/projects/${projectNumber}/quality-plans`);
    const stepNow = async () => ok(await plans(), 200, 'plans').approved!.stages[0]!.steps[0]!;

    // The Workshop Manager approves the draft on its page.
    const wm = await browserAs(browser, manager);
    closers.push(() => wm.context.close());
    await wm.page.goto(`/quality/${projectNumber}`);
    await wm.page.getByRole('button', { name: 'Approve', exact: true }).click();
    const approved = wm.page.waitForResponse((r) => new URL(r.url()).pathname === `/api/v1/quality-plans/${draft.id}/approve`);
    await wm.page.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click();
    expect((await approved).status()).toBe(200);
    const inForce = ok(await plans(), 200, 'plans after approval');
    expect(inForce.draft).toBeNull();
    expect(inForce.approved).toMatchObject({ id: draft.id, status: 'APPROVED', revision: 0 });

    // The step names its verification document, so it is signed once a record of it is on the step (ADR-075):
    // the Workshop Manager files the NDE report, with its file, through the API (filing isn't what is under test).
    await expect(wm.page.getByRole('button', { name: 'Sign-off 1.1 column A' })).toBeDisabled();
    const workshop = await apiAs(manager.email, manager.password);
    closers.push(workshop.dispose);
    const stepId = inForce.approved!.stages[0]!.steps[0]!.id;
    const nde = ok(await workshop.api<{ id: string }>('POST', `/projects/${projectNumber}/quality-records`, { kind: 'DOCUMENT', section: 'OTHER', title: 'NDE report for step 1.1', stepId }), 201, 'NDE report');
    ok(await workshop.api('POST', `/quality-records/${nde.id}/files`, PDF, { 'content-type': 'application/octet-stream', 'x-file-name': 'nde-report.pdf' }), 201, 'NDE report file');
    await wm.page.reload();

    // Column A, by the Workshop Manager, with a remark of their own.
    await signColumn(wm.page, 'A', 'Weld prep checked on the floor');
    expect((await stepNow()).signOffs?.A).toMatchObject({ by: { id: manager.id }, remark: 'Weld prep checked on the floor' });

    // Column B, by the Quality Engineer, who is offered only their own column; column C, by the client's person.
    const qe = await browserAs(browser, engineer);
    closers.push(() => qe.context.close());
    await qe.page.goto(`/quality/${projectNumber}`);
    await expect(qe.page.getByRole('button', { name: 'Sign-off 1.1 column B' })).toBeVisible();
    await expect(qe.page.getByRole('button', { name: 'Sign-off 1.1 column C' })).toHaveCount(0);
    await signColumn(qe.page, 'B');
    expect((await stepNow()).signOffs?.B).toMatchObject({ by: { id: engineer.id } });

    const customer = await browserAs(browser, client);
    closers.push(() => customer.context.close());
    await customer.page.goto(`/quality/${projectNumber}`);
    await signColumn(customer.page, 'C');

    // Stored: one sign-off per column, each by its own party; and every screen shows the three.
    const step = await stepNow();
    expect(Object.keys(step.signOffs ?? {}).sort()).toEqual(['A', 'B', 'C']);
    expect(step.signOffs?.C).toMatchObject({ by: { id: client.id } });
    for (const page of [wm.page, qe.page, customer.page]) {
      await page.reload();
      await expectSigned(page, step);
    }
    await expectAudit(admin, draft.id);
  } finally {
    for (const close of closers.reverse()) await close();
  }
});

/** Signs the plan's only step in one column through its sign-off dialog. */
async function signColumn(page: Page, party: Party, remark?: string): Promise<void> {
  await page.getByRole('button', { name: `Sign-off 1.1 column ${party}` }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(`Sign-off 1.1 ${STEP}, column ${party}?`);
  if (remark) await dialog.locator('#qcp-sign-remark').fill(remark);
  const signed = page.waitForResponse((r) => /\/api\/v1\/quality-plan-steps\/[^/]+\/sign-offs$/.test(new URL(r.url()).pathname));
  await dialog.getByRole('button', { name: 'Sign-off', exact: true }).click();
  expect((await signed).status()).toBe(201);
  await expect(page.getByRole('button', { name: `Sign-off 1.1 column ${party}` })).toHaveCount(0);
}

/** The plan's table shows each signer's initials where they signed, as the server has them. */
async function expectSigned(page: Page, step: Step): Promise<void> {
  const table = page.getByRole('table', { name: 'Quality Control Plan steps' });
  for (const party of ['A', 'B', 'C'] as const) {
    const off = step.signOffs![party]!;
    // The mark in the column; a remark under the step carries the same tooltip.
    await expect(table.locator(`span[title^="${off.by.name},"]`)).toContainText(off.initials);
  }
}

/** Each signature is on the audit log as a SIGN of the plan. */
async function expectAudit(admin: Api, planId: string): Promise<void> {
  type Entry = { action: string; after?: { party?: string } };
  const entries = ok(await admin<{ items?: Entry[] } | Entry[]>('GET', `/audit?entityType=QualityPlan&entityId=${planId}&limit=50`), 200, 'audit');
  const rows = Array.isArray(entries) ? entries : entries.items ?? [];
  expect(rows.filter((e) => e.action === 'SIGN').map((e) => e.after?.party).sort()).toEqual(['A', 'B', 'C']);
}
