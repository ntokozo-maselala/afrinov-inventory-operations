// Browser workflow BP-02 (QA-06): the store controller issues Stores stock at
// the counter, and the worker collecting it confirms the slip with their PIN
// on the same screen (ADR-034). Then the server is asked what it stored: the
// slip, its line, the receipt, and the stock left; and the screen is checked
// to show the server's new figure.
import { test, expect } from '@playwright/test';
import { adminApi, browserAs, ok, onHand, person, runId, search } from './workflow.js';

interface Slip {
  id: string; recipientId?: string | null; recipientName: string | null; projectNumber: string | null; issuedByName: string;
  lines: Array<{ materialId: string; locationId: string; quantity: string }>;
  receipt?: { method: string; signerName: string | null } | null;
}

test('a store controller issues stock and the worker confirms it with their PIN', async ({ browser }) => {
  test.setTimeout(120_000);
  const run = runId();
  const { api: admin, dispose } = await adminApi();
  const sku = `E2E-IS-${run}`;
  const worker = `E2E Sipho ${run}`;
  try {
    // Set-up: an item with 50 in Stores, a worker with a PIN, and a store controller.
    const locationId = ok(await admin<{ id: string }>('POST', '/locations', { name: `E2E rack ${run}`, type: 'RACK' }), 201, 'location').id;
    const materialId = ok(await admin<{ id: string }>('POST', '/materials', { sku, name: `E2E disc ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost: 5 }), 200, 'material').id;
    ok(await admin('POST', '/inventory-adjustments', { materialId, locationId, quantity: 50, reasonCode: 'FOUND', reasonNote: 'Opening stock' }), 201, 'opening stock');
    expect(await onHand(admin, materialId, locationId)).toBe(50);
    const recipientId = ok(await admin<{ id: string }>('POST', '/recipients', { name: worker, type: 'WORKER' }), 201, 'worker').id;
    ok(await admin('PUT', `/recipients/${recipientId}/pin`, { pin: '2580' }), 200, 'PIN');
    const storeman = await person(admin, run, 'Store', ['STORE_CONTROLLER']);

    // At the counter: the issue, through the screen.
    const { page, context } = await browserAs(browser, storeman);
    await page.goto('/stock/issue');
    await page.locator('#issue-recipient').selectOption({ label: worker });
    const item = page.locator('[id^="issue-item-"]').first();
    await search(page, item, sku);
    await page.locator('[id^="issue-qty-"]').first().fill('3');
    const posted = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/inventory-issues' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'Issue stock', exact: true }).click();
    expect((await posted).status()).toBe(201);

    // The screen turns to the worker, who checks the slip and enters their PIN.
    const panel = page.getByRole('dialog');
    await expect(panel.getByText(`${worker}, check what you’re taking`)).toBeVisible();
    await expect(panel.getByLabel('On this slip')).toContainText(sku);
    await expect(panel.getByLabel('On this slip')).toContainText('3 each');
    for (const digit of '2580') await panel.getByRole('group', { name: `${worker}, enter your PIN` }).getByRole('button', { name: digit, exact: true }).click();
    const confirmed = page.waitForResponse((r) => /\/api\/v1\/slips\/[^/]+\/confirmation$/.test(new URL(r.url()).pathname));
    await panel.getByRole('button', { name: 'Confirm', exact: true }).click();
    expect((await confirmed).status()).toBe(201);
    await expect(panel.getByText('Thank you, E2E')).toBeVisible();
    await panel.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText(`Issued 1 item to ${worker}`)).toBeVisible();

    // What the server stored: one slip, to the worker, of 3, confirmed by PIN.
    const slips = ok(await admin<Slip[]>('GET', `/inventory-issues?materialId=${materialId}&limit=50`), 200, 'slips');
    expect(slips).toHaveLength(1);
    const slip = slips[0]!;
    expect(slip).toMatchObject({ recipientId, recipientName: worker, projectNumber: null, issuedByName: storeman.name });
    expect(slip.lines.map((l) => [l.materialId, l.locationId, Math.abs(Number(l.quantity))])).toEqual([[materialId, locationId, 3]]);
    expect(slip.receipt).toMatchObject({ method: 'PIN', signerName: worker });
    expect(await onHand(admin, materialId, locationId)).toBe(47);

    // And the screen shows the server's figure for what is left.
    await item.click();
    await item.fill(sku);
    await expect(page.getByRole('option', { name: new RegExp(sku) })).toContainText('47 each on hand');
    await context.close();
  } finally {
    await dispose();
  }
});

