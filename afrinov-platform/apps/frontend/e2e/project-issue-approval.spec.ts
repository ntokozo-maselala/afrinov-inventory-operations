// Browser workflow BP-03 (QA-06): project material leaves the store only on
// the Workshop Manager's approval (ADR-043). The store controller asks for 5
// at the counter; nothing moves. The Workshop Manager approves 4 on Issues to
// approve; the issue posts, held stock goes down by 4, and the approval
// stands as the slip's confirmation. Each step is read back from the server.
import { test, expect } from '@playwright/test';
import { adminApi, browserAs, ok, onHand, person, runId, search } from './workflow.js';

interface Request {
  id: string; status: string; projectNumber: string; note?: string | null; decisionNote?: string | null;
  recipient: { id: string }; requestedBy: { id: string }; decidedBy?: { id: string } | null;
  lines: Array<{ id: string; quantity: string; approvedQuantity: string | null; material: { id: string } }>;
}
interface Slip { projectNumber: string | null; lines: Array<{ quantity: string }>; receipt?: { method: string } | null }

test('a project issue waits for the Workshop Manager, who approves less than was asked', async ({ browser }) => {
  test.setTimeout(150_000);
  const run = runId();
  const { api: admin, dispose } = await adminApi();
  const projectNumber = `E2E-PIA-${run}`;
  const sku = `E2E-PL-${run}`;
  const welder = `E2E welder ${run}`;
  try {
    // Set-up: a project holding 20 plates, a welder, a store controller and a Workshop Manager.
    ok(await admin('POST', '/projects', { projectNumber, name: `E2E approval job ${run}`, status: 'ACTIVE' }), 201, 'project');
    const locationId = ok(await admin<{ id: string }>('POST', '/locations', { name: `E2E project rack ${run}`, type: 'RACK' }), 201, 'location').id;
    const materialId = ok(await admin<{ id: string }>('POST', '/materials', { sku, name: `E2E plate ${run}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'each', unitCost: 10 }), 200, 'material').id;
    ok(await admin('POST', '/inventory-adjustments', { materialId, locationId, quantity: 20, reasonCode: 'FOUND', reasonNote: 'Opening stock', heldForProject: projectNumber }), 201, 'project stock');
    const recipientId = ok(await admin<{ id: string }>('POST', '/recipients', { name: welder, type: 'WORKER' }), 201, 'welder').id;
    const storeman = await person(admin, run, 'Store', ['STORE_CONTROLLER']);
    const manager = await person(admin, run, 'Workshop', ['WORKSHOP_MANAGER']);
    const held = () => onHand(admin, materialId, locationId, projectNumber);
    expect(await held()).toBe(20);

    // The counter asks for 5 for the project.
    const counter = await browserAs(browser, storeman);
    const page = counter.page;
    await page.goto('/stock/issue');
    await page.locator('#issue-recipient').selectOption({ label: welder });
    await page.locator('#issue-project').selectOption(projectNumber);
    await search(page, page.locator('[id^="issue-item-"]').first(), sku);
    await page.locator('[id^="issue-qty-"]').first().fill('5');
    const asked = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/issue-requests' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Send for approval' }).click();
    expect((await asked).status()).toBe(202);
    await expect(page.getByText(`Sent for approval: 1 item for ${projectNumber}, to ${welder}`)).toBeVisible();

    // Stored as a request of 5, waiting; nothing has left the store.
    const waiting = ok(await admin<Request[]>('GET', '/issue-requests?status=PENDING&limit=200'), 200, 'waiting requests').filter((r) => r.projectNumber === projectNumber);
    expect(waiting).toHaveLength(1);
    const request = waiting[0]!;
    expect(request).toMatchObject({ status: 'PENDING', recipient: { id: recipientId }, requestedBy: { id: storeman.id } });
    expect(request.lines.map((l) => [l.material.id, Number(l.quantity)])).toEqual([[materialId, 5]]);
    expect(await held()).toBe(20);
    await counter.context.close();

    // The Workshop Manager approves 4 of the 5.
    const approver = await browserAs(browser, manager);
    const wm = approver.page;
    await wm.goto('/stock/issue-approvals');
    const row = wm.getByRole('row').filter({ hasText: projectNumber });
    await expect(row).toContainText(`To ${welder}`);
    await expect(row).toContainText('20 each held for the project now');
    await row.getByRole('button', { name: 'Approve' }).click();
    const dialog = wm.getByRole('dialog');
    await expect(dialog.getByText(`It issues to ${welder} for ${projectNumber}, booked to ${storeman.name}.`)).toBeVisible();
    await dialog.locator('[id^="ir-qty-"]').fill('4');
    await dialog.locator('#ir-approve-note').fill('Four now, one when the first are used');
    const approved = wm.waitForResponse((r) => /\/api\/v1\/issue-requests\/[^/]+\/approve$/.test(new URL(r.url()).pathname));
    await dialog.getByRole('button', { name: 'Approve and issue' }).click();
    expect((await approved).status()).toBe(201);
    await expect(wm.getByRole('row').filter({ hasText: projectNumber })).toHaveCount(0);

    // Stored: approved at 4, by the Workshop Manager, with the note; 4 issued to the project, confirmed by the approval.
    const decided = ok(await admin<Request[]>('GET', '/issue-requests?status=APPROVED&limit=200'), 200, 'approved requests').find((r) => r.id === request.id);
    expect(decided).toMatchObject({ status: 'APPROVED', decidedBy: { id: manager.id }, decisionNote: 'Four now, one when the first are used' });
    expect(decided!.lines.map((l) => [Number(l.quantity), Number(l.approvedQuantity)])).toEqual([[5, 4]]);
    expect(await held()).toBe(16);
    const slips = ok(await admin<Slip[]>('GET', `/inventory-issues?materialId=${materialId}&limit=50`), 200, 'slips');
    expect(slips).toHaveLength(1);
    expect(slips[0]!.projectNumber).toBe(projectNumber);
    expect(slips[0]!.lines.map((l) => Math.abs(Number(l.quantity)))).toEqual([4]);
    expect(slips[0]!.receipt).toMatchObject({ method: 'APPROVAL' });

    // And the screen's Approved list shows the server's decision.
    await wm.locator('#ir-status').selectOption('APPROVED');
    const done = wm.getByRole('row').filter({ hasText: projectNumber });
    await expect(done).toContainText('(approved 4 each)');
    await expect(done).toContainText(manager.name);
    await approver.context.close();
  } finally {
    await dispose();
  }
});
