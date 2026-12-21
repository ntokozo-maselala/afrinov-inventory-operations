// Real-HTTP + real-database test for a stock write that has to wait on the
// database (QA-09, docs/quality-assurance/DEFECT_REGISTER.md). A write takes
// its balance lock before it reads (ADR-047), so while another transaction
// holds that lock it waits: a stock count with many lines, the reconciliation,
// or a database slow after a restart. Prisma gave every interactive
// transaction 5 seconds, so a write that waited longer was refused with 500
// and nothing posted. It now waits for as long as `TRANSACTION_TIMEOUT_MS`.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { lockInventoryBalances } from '../src/shared/inventory/balances.js';
import { TRANSACTION_TIMEOUT_MS } from '../src/shared/db.js';
import { ADMIN_EMAIL, client, ledgerAndBalance, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const HOLD_MS = 7_000;

describe('a stock write that waits on the database (QA-09)', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let materialId: string;
  let locationId: string;

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    locationId = (await api<{ id: string }>('POST', '/locations', { name: `IT wait rack ${run}`, type: 'RACK' })).body.id;
    materialId = (await api<{ id: string }>('POST', '/materials', { sku: `IT-WAIT-${run}`, name: `Wait bolt ${run}`, category: 'CONSUMABLES', unitOfMeasure: 'each', unitCost: 1 })).body.id;
    expect((await api('POST', '/inventory-adjustments', { materialId, locationId, quantity: 10, reasonCode: 'FOUND', reasonNote: 'Opening stock' })).status).toBe(201);
  });

  afterAll(async () => {
    await server?.close();
  });

  it('gives a transaction longer than the 5 seconds Prisma would, and less than a request may take', () => {
    expect(TRANSACTION_TIMEOUT_MS).toBeGreaterThan(HOLD_MS);
    expect(TRANSACTION_TIMEOUT_MS).toBeLessThan(30_000);
  });

  it('waits while another transaction holds its balance lock, then posts once', async () => {
    let locked!: () => void;
    const isLocked = new Promise<void>((resolve) => { locked = resolve; });
    // Another transaction holds this stock's balance lock for 7 s, as a long count would.
    const holder = prisma.$transaction(async (tx) => {
      await lockInventoryBalances([{ materialId, locationId, heldForProject: null }], tx);
      locked();
      await new Promise((settle) => setTimeout(settle, HOLD_MS));
    }, { timeout: HOLD_MS + 10_000 });
    await isLocked;

    const started = Date.now();
    const res = await api<{ error?: { code: string } }>('POST', '/inventory-adjustments', { materialId, locationId, quantity: 2, reasonCode: 'FOUND', reasonNote: 'Found behind the rack' });
    const waited = Date.now() - started;
    await holder;

    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(waited, 'it waited for the lock rather than going round it').toBeGreaterThanOrEqual(HOLD_MS - 1_000);
    const { ledger, balance } = await ledgerAndBalance(materialId, locationId);
    expect([Number(ledger), Number(balance)]).toEqual([12, 12]);
  }, 60_000);
});
