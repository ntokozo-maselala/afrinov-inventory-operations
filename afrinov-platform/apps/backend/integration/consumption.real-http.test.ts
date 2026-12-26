// Real-HTTP + real-database tests for the consumption report: issues less
// returns per item, valued at unit price, by project, with reversed
// movements left out.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/shared/db.js';
import { ADMIN_EMAIL, client, issueToProject, login, requireAdminPassword, runId, startServer, workshopManager, type TestServer } from './helpers.js';

interface Item { sku: string; issued: number; returned: number; used: number; unitCost: number | null; value: number | null; unitCostMin?: number; unitCostMax?: number }
interface Line { type: string; sku: string; quantity: number; projectNumber: string | null; issuedBy: string }
interface Report {
  from: string; to: string; items: Item[];
  byProject: Array<{ projectNumber: string | null; value: number; items: number }>;
  byRecipient: Array<{ recipientId: string | null; name: string | null; type: string | null; value: number; items: number; issues: number; unpriced: number; stillOut: number }>;
  lines?: Line[];
  total: { value: number; items: number; negative: number };
}

describe('consumption report over real HTTP', () => {
  const run = runId();
  const today = new Date().toISOString().slice(0, 10);
  const project = `IT-CONS-${run}`;
  const range = `from=${today}&to=${today}`;
  let server: TestServer;
  let api: ReturnType<typeof client>;
  const sku = { disc: `IT-CONS-DISC-${run}`, pipe: `IT-CONS-PIPE-${run}` };
  let recipientId = '';

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    const disc = await api<{ id: string }>('POST', '/materials', { sku: sku.disc, name: `Disc ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost: 42.05 });
    expect((await api('POST', '/projects', { projectNumber: project, name: 'Consumption test' })).status).toBe(201);
    // Project material belongs to its project.
    const pipe = await api<{ id: string }>('POST', '/materials', { sku: sku.pipe, name: `Pipe ${run}`, category: 'PROJECT_MATERIAL', unitOfMeasure: 'm', projectNumber: project });
    const loc = await api<{ id: string }>('POST', '/locations', { name: `IT consumption rack ${run}`, type: 'RACK' });
    const rcp = await api<{ id: string }>('POST', '/recipients', { name: `IT consumption fitter ${run}`, type: 'WORKER' });
    recipientId = rcp.body.id;
    // Stores stock, and stock held for the project: a project issue takes only its own (ADR-043).
    for (const m of [disc.body.id, pipe.body.id]) {
      for (const heldForProject of [undefined, project]) {
        expect((await api('POST', '/inventory-adjustments', { materialId: m, locationId: loc.body.id, quantity: 100, reasonCode: 'OTHER', reasonNote: 'Stock for the test', heldForProject })).status).toBe(201);
      }
    }
    const manager = await workshopManager(server.port, api, run);
    const issue = async (materialId: string, quantity: number, projectNumber?: string) => {
      const line = { materialId, locationId: loc.body.id, quantity };
      const r = projectNumber
        ? await issueToProject(api, manager, { recipientId: rcp.body.id, projectNumber, lines: [line] })
        : await api<{ transactionIds: string[] }>('POST', '/inventory-issues', { recipientId: rcp.body.id, lines: [line] });
      expect(r.status).toBe(201);
      return r.body.transactionIds[0]!;
    };
    // 30 discs to the project, 5 of them back; 10 discs with no project; 2.5 m of pipe to the project.
    const first = await issue(disc.body.id, 30, project);
    expect((await api('POST', `/inventory-transactions/${first}/returns`, { quantity: 5 })).status).toBe(201);
    await issue(disc.body.id, 10);
    await issue(pipe.body.id, 2.5, project);
    // A mistaken issue, reversed: it must not count.
    const mistake = await issue(disc.body.id, 7, project);
    expect((await api('POST', `/inventory-transactions/${mistake}/reversal`, { reason: 'Wrong item' })).status).toBe(201);
  });

  afterAll(async () => {
    await server?.close();
  });

  it('nets returns off issues and leaves reversed issues out, valued at unit price', async () => {
    const res = await api<Report>('GET', `/reports/consumption?${range}`);
    expect(res.status).toBe(200);
    expect(res.body.items.find((i) => i.sku === sku.disc)).toEqual(expect.objectContaining({ issued: 40, returned: 5, used: 35, unitCost: 42.05, value: 1471.75 }));
    expect(res.body.items.find((i) => i.sku === sku.pipe)).toEqual(expect.objectContaining({ issued: 2.5, used: 2.5, unitCost: null, value: null }));
  });

  it('narrows to one project, or to issues with no project', async () => {
    const one = await api<Report>('GET', `/reports/consumption?${range}&projectNumber=${project}`);
    expect(one.body.items.map((i) => [i.sku, i.used, i.value])).toEqual([[sku.disc, 25, 1051.25], [sku.pipe, 2.5, null]]);
    // The pipe has no price: counted beside the value it isn't in (F14-3).
    expect(one.body.byProject).toEqual([{ projectNumber: project, projectName: 'Consumption test', value: 1051.25, items: 2, unpriced: 1 }]);
    expect(one.body.total.value).toBe(1051.25);

    const none = await api<Report>('GET', `/reports/consumption?${range}&projectNumber=__none__&category=CONSUMABLES`);
    expect(none.body.items.find((i) => i.sku === sku.disc)).toEqual(expect.objectContaining({ used: 10, value: 420.5 }));
    expect(none.body.items.some((i) => i.sku === sku.pipe)).toBe(false);
  });

  it('shows nothing for another period, and refuses a backwards range', async () => {
    const before = await api<Report>('GET', '/reports/consumption?from=2020-01-01&to=2020-01-31');
    expect(before.body.items.some((i) => i.sku === sku.disc)).toBe(false);
    expect((await api('GET', `/reports/consumption?from=${today}&to=2020-01-01`)).status).toBe(400);
  });

  it('downloads the same report as Excel', async () => {
    const res = await api<unknown>('GET', `/reports/consumption?${range}&projectNumber=${project}`);
    expect(res.status).toBe(200);
    const file = await fetch(`http://127.0.0.1:${server.port}/api/v1/reports/consumption/export?${range}&projectNumber=${project}`, {
      headers: { authorization: `Bearer ${await login(server.port, ADMIN_EMAIL, requireAdminPassword())}` },
    });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain(`afrinov-consumption-${project}-${today}-to-${today}.xlsx`);
  });

  it('adds up by recipient, and lists one recipient’s issues and returns newest first', async () => {
    const all = await api<Report>('GET', `/reports/consumption?${range}`);
    expect(all.body.byRecipient.find((r) => r.recipientId === recipientId)).toEqual({
      recipientId, name: `IT consumption fitter ${run}`, type: 'WORKER', value: 1471.75, items: 2, issues: 3,
      // Neither item tracks use after issue.
      usedUp: 0, broken: 0, stillOut: 0, unpriced: 1,
    });
    expect(all.body.lines).toBeUndefined();

    const one = await api<Report>('GET', `/reports/consumption?${range}&recipientId=${recipientId}`);
    expect(one.body.byRecipient).toHaveLength(1);
    // The reversed issue of 7 is not there.
    expect(one.body.lines!.map((l) => [l.type, l.sku, l.quantity, l.projectNumber])).toEqual([
      ['ISSUE', sku.pipe, 2.5, project],
      ['ISSUE', sku.disc, 10, null],
      ['RETURN', sku.disc, -5, project],
      ['ISSUE', sku.disc, 30, project],
    ]);
    expect(one.body.lines!.every((l) => l.issuedBy)).toBe(true);
  });

  it('refuses a project or recipient that does not exist, rather than showing no use (F14-10)', async () => {
    for (const q of [`projectNumber=NOPE-${run}`, 'recipientId=not-a-uuid', 'recipientId=00000000-0000-4000-8000-000000000000']) {
      expect((await api('GET', `/reports/consumption?${range}&${q}`)).status).toBe(404);
      expect((await api('GET', `/reports/consumption/export?${range}&${q}`)).status).toBe(404);
    }
  });

  it('names the download by the person and category chosen (F14-6)', async () => {
    const file = await fetch(`http://127.0.0.1:${server.port}/api/v1/reports/consumption/export?${range}&recipientId=${recipientId}&category=CONSUMABLES`, {
      headers: { authorization: `Bearer ${await login(server.port, ADMIN_EMAIL, requireAdminPassword())}` },
    });
    expect(file.status).toBe(200);
    expect(file.headers.get('content-disposition')).toContain(`afrinov-consumption-it-consumption-fitter-${run.toLowerCase()}-consumables-${today}-to-${today}.xlsx`);
  });

  // F14-2: a closed month keeps a movement reversed after it was closed; the
  // reversal counts in its own month, at the closed month's cost.
  it('keeps a closed month as it was when one of its movements is reversed later', async () => {
    const month = '2015-06';
    const item = await api<{ id: string }>('POST', '/materials', { sku: `IT-CONS-LATE-${run}`, name: `Late ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost: 10, trackUse: true });
    const loc = await api<{ id: string }>('POST', '/locations', { name: `IT consumption late rack ${run}`, type: 'RACK' });
    expect((await api('POST', '/inventory-adjustments', { materialId: item.body.id, locationId: loc.body.id, quantity: 10, reasonCode: 'OTHER', reasonNote: 'Stock for the test' })).status).toBe(201);
    const issued = await api<{ transactionIds: string[] }>('POST', '/inventory-issues', { recipientId, lines: [{ materialId: item.body.id, locationId: loc.body.id, quantity: 4 }] });
    expect(issued.status).toBe(201);
    const id = issued.body.transactionIds[0]!;
    await prisma.inventoryTransaction.update({ where: { id }, data: { postedAt: new Date(`${month}-10T08:00:00.000Z`) } });
    expect((await api('POST', '/month-closes', { month })).status).toBe(201);
    try {
      expect((await api('PATCH', `/materials/${item.body.id}`, { unitCost: 12, unitCostReason: 'Price rise' })).status).toBe(200);
      expect((await api('POST', `/inventory-transactions/${id}/reversal`, { reason: 'Wrong person, found later' })).status).toBe(201);
      const closed = await api<Report>('GET', `/reports/consumption?from=${month}-01&to=${month}-30&recipientId=${recipientId}`);
      expect(closed.body.items.find((i) => i.sku === `IT-CONS-LATE-${run}`)).toEqual(expect.objectContaining({ issued: 4, returned: 0, used: 4, unitCost: 10, value: 40 }));
      // It all came back through the reversal, so none of it is still out.
      expect(closed.body.byRecipient[0]!.stillOut).toBe(0);
      const now = await api<Report>('GET', `/reports/consumption?${range}&recipientId=${recipientId}`);
      expect(now.body.items.find((i) => i.sku === `IT-CONS-LATE-${run}`)).toEqual(expect.objectContaining({ issued: 0, returned: 4, used: -4, unitCost: 10, value: -40 }));
      expect(now.body.lines!.some((l) => l.type === 'CORRECTION' && l.quantity === -4)).toBe(true);
      // F14-4: an item only put back is not counted as used, and is named as negative.
      expect(now.body.total.negative).toBeGreaterThanOrEqual(1);
      expect(now.body.byRecipient[0]!.items).toBe(2);
      // Across both months it comes to nothing, valued at the one cost.
      const both = await api<Report>('GET', `/reports/consumption?from=${month}-01&to=${today}&recipientId=${recipientId}`);
      expect(both.body.items.find((i) => i.sku === `IT-CONS-LATE-${run}`)).toEqual(expect.objectContaining({ used: 0, value: 0 }));
    } finally {
      expect((await api('POST', `/month-closes/${month}/reopen`, { reason: 'Test over' })).status).toBe(200);
    }
  });

  // F14-1: a range across a closed month says which costs its values used.
  it('gives the lowest and highest cost when a closed month kept another', async () => {
    const month = '2015-07';
    const item = await api<{ id: string }>('POST', '/materials', { sku: `IT-CONS-PRICE-${run}`, name: `Price ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'kg', unitCost: 78 });
    const loc = await api<{ id: string }>('POST', '/locations', { name: `IT consumption price rack ${run}`, type: 'RACK' });
    expect((await api('POST', '/inventory-adjustments', { materialId: item.body.id, locationId: loc.body.id, quantity: 10, reasonCode: 'OTHER', reasonNote: 'Stock for the test' })).status).toBe(201);
    const issue = async () => (await api<{ transactionIds: string[] }>('POST', '/inventory-issues', { recipientId, lines: [{ materialId: item.body.id, locationId: loc.body.id, quantity: 2 }] })).body.transactionIds[0]!;
    const old = await issue();
    await prisma.inventoryTransaction.update({ where: { id: old }, data: { postedAt: new Date(`${month}-10T08:00:00.000Z`) } });
    expect((await api('POST', '/month-closes', { month })).status).toBe(201);
    try {
      expect((await api('PATCH', `/materials/${item.body.id}`, { unitCost: 85, unitCostReason: 'Price rise' })).status).toBe(200);
      await issue();
      const r = await api<Report>('GET', `/reports/consumption?from=${month}-01&to=${today}&recipientId=${recipientId}`);
      expect(r.body.items.find((i) => i.sku === `IT-CONS-PRICE-${run}`)).toEqual(expect.objectContaining({ used: 4, unitCost: null, unitCostMin: 78, unitCostMax: 85, value: 326 }));
      const closed = await api<Report>('GET', `/reports/consumption?from=${month}-01&to=${month}-31&recipientId=${recipientId}`);
      expect(closed.body.items.find((i) => i.sku === `IT-CONS-PRICE-${run}`)).toEqual(expect.objectContaining({ unitCost: 78, value: 156 }));
      // Without a price now, the item is unpriced across the range: no value made of the closed month alone.
      await prisma.material.update({ where: { id: item.body.id }, data: { unitCost: null } });
      const part = await api<Report>('GET', `/reports/consumption?from=${month}-01&to=${today}&recipientId=${recipientId}`);
      expect(part.body.items.find((i) => i.sku === `IT-CONS-PRICE-${run}`)).toEqual(expect.objectContaining({ used: 4, unitCost: 78, value: null }));
      expect(part.body.byRecipient[0]!.unpriced).toBeGreaterThanOrEqual(1);
    } finally {
      await prisma.material.update({ where: { id: item.body.id }, data: { unitCost: 85 } });
      expect((await api('POST', `/month-closes/${month}/reopen`, { reason: 'Test over' })).status).toBe(200);
    }
  });
});
