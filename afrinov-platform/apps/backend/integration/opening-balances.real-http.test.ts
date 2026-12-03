// Real-database tests for the workbook import's final step: projects,
// recipients and suppliers, items, locations and dated opening-balance
// receipts, all or nothing, and never twice.
//
// Opening balances can be imported once per database, so the happy path needs
// the fresh database the integration recipe creates; on a database that has
// already had an import, those tests are skipped.
//
// Run with: npm run test:integration
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, ledgerAndBalance, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';
import { OpeningBalanceService, OPENING_BALANCE_REFERENCE, previousImport } from '../src/modules/migration/opening-balance.service.js';
import type { MappedImport, PlannedMaterial } from '../src/modules/migration/mapping.js';
import { loadSnapshot, reconcile } from '../src/modules/migration/reconciliation.js';

describe('opening balance import against a real database', () => {
  const run = runId();
  const rackName = `IT OB rack ${run}`;
  const existingName = `IT OB Store ${run}`;
  // A rack already in the platform, in no room: the import puts it in its room.
  const looseRackName = `IT OB loose rack ${run}`;
  let looseRackId: string;
  let server: TestServer;
  let api: ReturnType<typeof client>;
  let actorId: string;
  let existingLocationId: string;
  let alreadyImported = false;

  const material = (sku: string, balances: PlannedMaterial['balances'], extra: Partial<PlannedMaterial> = {}): PlannedMaterial => ({
    sku, name: `Opening item ${sku}`, category: 'CONSUMABLES', unitOfMeasure: 'kg',
    requiredStock: 10, unitCost: 42.05, serialNumber: null, oldProductIds: ['P-001'], balances, ...extra,
  });

  const plan = (materials: PlannedMaterial[]): MappedImport => ({
    materials,
    // The existing location is named in another case: it must be reused, not
    // duplicated. The new rack stands in it (rooms come first in a plan).
    locations: [
      { name: existingName.toUpperCase(), type: 'STOREROOM' },
      { name: rackName, type: 'RACK', parent: existingName.toUpperCase() },
      { name: looseRackName, type: 'RACK', parent: existingName.toUpperCase() },
    ],
    problems: [],
  });

  const balances = (): PlannedMaterial['balances'] => [{ location: rackName, quantity: 12 }, { location: existingName.toUpperCase(), quantity: 3.5 }];

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
    actorId = (await prisma.user.findUniqueOrThrow({ where: { email: ADMIN_EMAIL } })).id;
    const loc = await api<{ id: string }>('POST', '/locations', { name: existingName, type: 'STOREROOM' });
    expect(loc.status).toBe(201);
    existingLocationId = loc.body.id;
    const loose = await api<{ id: string }>('POST', '/locations', { name: looseRackName, type: 'RACK' });
    expect(loose.status).toBe(201);
    looseRackId = loose.body.id;
    alreadyImported = (await previousImport()) !== null;
    // Already in the platform, under another case: the import leaves them alone.
    expect((await api('POST', '/projects', { projectNumber: `it-obp-old-${run}`, name: 'Existing project' })).status).toBe(201);
    expect((await api('POST', '/recipients', { name: `IT OB Fitter ${run}`, type: 'WORKER' })).status).toBe(201);
    expect((await api('POST', '/suppliers', { name: `IT OB Supplier ${run}` })).status).toBe(201);
  });

  afterAll(async () => {
    await server?.close();
  });

  it('refuses SKUs that already exist, and writes nothing, not even the projects', async () => {
    const taken = await api<{ sku: string }>('POST', '/materials', { sku: `IT-OB-TAKEN-${run}`, name: 'Taken', category: 'CONSUMABLES', unitOfMeasure: 'each' });
    expect(taken.status).toBe(200);
    await expect(OpeningBalanceService.import({
      plan: plan([material(`it-ob-taken-${run}`, balances()), material(`IT-OB-NEW-${run}`, balances())]),
      masterData: { projects: [{ projectNumber: `IT-OBP-ROLLBACK-${run}`, name: null }], recipients: [], suppliers: [] },
      openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({ code: alreadyImported ? 'INVALID_STATE' : 'CONFLICT' });
    expect(await prisma.material.findUnique({ where: { sku: `IT-OB-NEW-${run}` } })).toBeNull();
    expect(await prisma.location.findFirst({ where: { name: rackName } })).toBeNull();
    expect(await prisma.project.findUnique({ where: { projectNumber: `IT-OBP-ROLLBACK-${run}` } })).toBeNull();
  });

  it('refuses a rack inside a rack by the Locations page\'s rules, and writes nothing', async () => {
    const outer = `IT OB outer rack ${run}`;
    await expect(OpeningBalanceService.import({
      plan: { ...plan([material(`IT-OB-RR-${run}`, [{ location: rackName, quantity: 1 }])]), locations: [{ name: outer, type: 'RACK' }, { name: rackName, type: 'RACK', parent: outer }] },
      openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({ code: alreadyImported ? 'INVALID_STATE' : 'VALIDATION_ERROR' });
    expect(await prisma.location.findFirst({ where: { name: outer } })).toBeNull();
    expect(await prisma.material.findUnique({ where: { sku: `IT-OB-RR-${run}` } })).toBeNull();
  });

  it('refuses to reuse a location as a rack when the platform has it as a room, and writes nothing', async () => {
    await expect(OpeningBalanceService.import({
      plan: { ...plan([material(`IT-OB-KIND-${run}`, [{ location: existingName.toUpperCase(), quantity: 1 }])]), locations: [{ name: existingName.toUpperCase(), type: 'RACK' }] },
      openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({ code: alreadyImported ? 'INVALID_STATE' : 'CONFLICT' });
    expect((await prisma.location.findUniqueOrThrow({ where: { id: existingLocationId } })).type).toBe('STOREROOM');
    expect(await prisma.material.findUnique({ where: { sku: `IT-OB-KIND-${run}` } })).toBeNull();
  });

  it('refuses a spelling that already means another place, and writes nothing (ADR-048)', async (ctx) => {
    if (alreadyImported) ctx.skip();
    const spelt = `it ob clash ${run}`;
    await prisma.locationAlias.create({ data: { alias: spelt, locationId: looseRackId, source: 'TEST' } });
    try {
      await expect(OpeningBalanceService.import({
        plan: { ...plan([material(`IT-OB-CLASH-${run}`, [{ location: existingName.toUpperCase(), quantity: 1 }])]), aliases: [{ alias: spelt, location: existingName.toUpperCase() }] },
        openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
      })).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining(`"${spelt}" already means ${looseRackName}`) });
      expect(await prisma.material.findUnique({ where: { sku: `IT-OB-CLASH-${run}` } })).toBeNull();
    } finally {
      await prisma.locationAlias.delete({ where: { alias: spelt } });
    }
  });

  it('refuses an opening date in the future', async () => {
    await expect(OpeningBalanceService.import({
      plan: plan([material(`IT-OB-FUT-${run}`, balances())]),
      openingDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('refuses part of an item counted in each, or a unit not on the list, before writing anything', async () => {
    await expect(OpeningBalanceService.import({
      plan: plan([
        material(`IT-OB-HALF-${run}`, balances(), { unitOfMeasure: 'each' }),
        material(`IT-OB-HALF2-${run}`, balances(), { unitOfMeasure: 'pair' }),
      ]), openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      // Every one at once, not the first only (system audit H6).
      message: expect.stringMatching(new RegExp(`^2 items can't be imported on their unit: IT-OB-HALF-${run} is counted in each: .*; IT-OB-HALF2-${run} is counted in pair: `)),
    });
    await expect(OpeningBalanceService.import({
      plan: plan([material(`IT-OB-LOTS-${run}`, [{ location: rackName, quantity: 1 }], { unitOfMeasure: 'LOTS' })]), openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'test.xlsm',
    })).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(await prisma.material.count({ where: { sku: { in: [`IT-OB-HALF-${run}`, `IT-OB-HALF2-${run}`, `IT-OB-LOTS-${run}`] } } })).toBe(0);
  });

  it('creates the items and locations and posts one dated receipt per item and location', async (ctx) => {
    if (alreadyImported) ctx.skip();
    const result = await OpeningBalanceService.import({
      plan: {
        ...plan([
          material(`IT-OB-1-${run}`, balances()),
          material(`IT-OB-2-${run}`, [{ location: rackName, quantity: 0 }], { unitCost: null, oldProductIds: [] }),
          // The workbook's project sheet: lands with no project and no Required Stock.
          material(`IT-OB-PRJ-${run}`, [{ location: rackName, quantity: 0 }], { category: 'PROJECT_MATERIAL', requiredStock: 7, oldProductIds: [] }),
          // Counted in 5 l tins, kept in l (ADR-048): 1.5 tins arrive as 7.5 l, priced per l.
          material(`IT-OB-PACK-${run}`, [{ location: rackName, quantity: 7.5 }], {
            unitOfMeasure: 'l', unitCost: 18.4, packSize: 5, packLabel: 'tin', oldProductIds: ['P-150', 'P-151'],
            codes: [{ code: 'P-150', nameAsWritten: 'Enamel paint 5L' }, { code: 'P-151', nameAsWritten: 'Enamel paint 5L' }],
            sources: [{ sheet: 'Consumables Main', row: 30 }, { sheet: 'Consumables Main', row: 31 }],
          }),
        ]),
        // How the workbook spelt the room, kept so the next import knows it.
        aliases: [{ alias: `it ob store ${run}`, location: existingName.toUpperCase() }],
      },
      // Defaults the dry run applied, kept to confirm (ADR-048): on a row, on a mapping row, on a place.
      exceptions: [
        { kind: 'DUPLICATE_ROW_MERGED', sheet: 'Consumables Main', row: 31, productId: 'P-151', itemName: 'Enamel paint 5L', detail: 'Same figures as row 30: counted once' },
        { kind: 'MAPPING_ROW_SUGGESTED', sheet: 'Items (mapping)', row: 4, productId: 'P-001', itemName: `Opening item IT-OB-1-${run}`, detail: 'New row in the workbook: check the SKU and unit' },
        { kind: 'RACK_WITHOUT_ROOM', sheet: 'Locations (mapping)', row: null, productId: null, itemName: rackName, detail: `"${rackName}" has no Located in` },
        { kind: 'MISSING_UNIT_PRICE', sheet: 'Tools Main', row: null, productId: null, itemName: null, detail: 'The Tools sheet has no prices' },
      ],
      masterData: {
        projects: [{ projectNumber: `IT-OBP-NEW-${run}`, name: 'Pump overhaul' }, { projectNumber: `IT-OBP-OLD-${run}`, name: null }],
        recipients: [{ name: `IT OB Forklift ${run}`, type: 'MACHINE' }, { name: `it ob fitter ${run}`, type: 'WORKER' }],
        suppliers: [
          { name: `IT OB New Supplier ${run}`, contactName: 'Jo', contactEmail: 'jo@example.com', contactPhone: null },
          { name: `it ob supplier ${run}`, contactName: null, contactEmail: null, contactPhone: null },
        ],
      },
      openingDate: new Date('2026-10-01T00:00:00Z'), actorId, sourceFile: 'workbook.xlsm',
    });
    expect(result).toMatchObject({
      materialsCreated: 4, locationsCreated: 1, locationsReused: 2, locationsMoved: 1, balancesPosted: 3, zeroBalances: 2,
      codesRecorded: 3, aliasesRecorded: 1, exceptionsRecorded: 4,
      projects: { created: 1, existing: 1 }, recipients: { created: 1, existing: 1 }, suppliers: { created: 1, existing: 1 },
    });
    expect(await prisma.project.findUnique({ where: { projectNumber: `IT-OBP-NEW-${run}` } })).toMatchObject({ name: 'Pump overhaul', status: 'ACTIVE', active: true });
    expect(await prisma.project.findUnique({ where: { projectNumber: `it-obp-old-${run}` } })).toMatchObject({ name: 'Existing project' });
    expect(await prisma.recipient.findFirst({ where: { name: `IT OB Forklift ${run}` } })).toMatchObject({ type: 'MACHINE', active: true });
    expect(await prisma.recipient.count({ where: { name: { equals: `IT OB Fitter ${run}`, mode: 'insensitive' } } })).toBe(1);
    expect(await prisma.supplier.findFirst({ where: { name: `IT OB New Supplier ${run}` } })).toMatchObject({ contactName: 'Jo', contactEmail: 'jo@example.com' });
    expect(await prisma.supplier.count({ where: { name: { equals: `IT OB Supplier ${run}`, mode: 'insensitive' } } })).toBe(1);

    const first = await prisma.material.findUniqueOrThrow({ where: { sku: `IT-OB-1-${run}` } });
    // Its workbook code is a row of its own now, not text in the description (ADR-048).
    expect(first).toMatchObject({ category: 'CONSUMABLES', unitOfMeasure: 'kg', description: null, packSize: null, packLabel: null });
    expect(await prisma.materialCode.findMany({ where: { materialId: first.id }, select: { code: true, nameAsWritten: true, source: true, importId: true } }))
      .toEqual([{ code: 'P-001', nameAsWritten: `Opening item IT-OB-1-${run}`, source: 'WORKBOOK', importId: result.importId }]);
    expect(first.unitCost?.toString()).toBe('42.05');
    expect(first.requiredStock.toString()).toBe('10');
    expect((await prisma.material.findUniqueOrThrow({ where: { sku: `IT-OB-2-${run}` } })).unitCost).toBeNull();
    const projectItem = await prisma.material.findUniqueOrThrow({ where: { sku: `IT-OB-PRJ-${run}` } });
    expect(projectItem.projectNumber).toBeNull();
    expect(projectItem.requiredStock.toString()).toBe('0');

    const rack = await prisma.location.findFirstOrThrow({ where: { name: rackName } });
    expect(rack.type).toBe('RACK');
    expect(rack.parentId).toBe(existingLocationId);
    // The rack already there is moved into its room, and the move is audited like one on the Locations page.
    const loose = await prisma.location.findUniqueOrThrow({ where: { id: looseRackId } });
    expect(loose).toMatchObject({ parentId: existingLocationId, updatedById: actorId });
    const move = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'Location', entityId: looseRackId, action: 'UPDATE' } });
    expect(move).toMatchObject({ actorId, before: expect.objectContaining({ parentId: null }), after: expect.objectContaining({ parentId: existingLocationId }) });
    expect(await prisma.location.count({ where: { name: { equals: existingName, mode: 'insensitive' } } })).toBe(1);

    for (const [locationId, qty] of [[rack.id, '12'], [existingLocationId, '3.5']] as const) {
      const { ledger, balance } = await ledgerAndBalance(first.id, locationId);
      expect(ledger).toBe(qty);
      expect(balance).toBe(qty);
    }

    const receipts = await prisma.inventoryTransaction.findMany({ where: { materialId: first.id } });
    expect(receipts).toHaveLength(2);
    for (const r of receipts) {
      expect(r).toMatchObject({ type: 'RECEIPT', referenceType: OPENING_BALANCE_REFERENCE, referenceId: result.importId, actorId });
      expect(r.postedAt.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    }
    const audit = await prisma.auditLogEntry.findFirstOrThrow({ where: { entityType: 'WorkbookImport', entityId: result.importId } });
    expect(audit).toMatchObject({ action: 'IMPORT_OPENING_BALANCES', actorId, after: expect.objectContaining({ codesRecorded: 3, aliasesRecorded: 1, exceptionsRecorded: 4 }) });

    // The tin item: kept in l with its pack, both codes, 7.5 l on the rack (ADR-048).
    const tin = await prisma.material.findUniqueOrThrow({ where: { sku: `IT-OB-PACK-${run}` }, include: { codes: { orderBy: { code: 'asc' } } } });
    expect(tin).toMatchObject({ unitOfMeasure: 'l', packLabel: 'tin' });
    expect(tin.packSize?.toString()).toBe('5');
    expect(tin.unitCost?.toString()).toBe('18.4');
    expect(tin.codes.map((c) => [c.code, c.nameAsWritten])).toEqual([['P-150', 'Enamel paint 5L'], ['P-151', 'Enamel paint 5L']]);
    expect((await ledgerAndBalance(tin.id, rack.id)).balance).toBe('7.5');
    // The spelling means the room that was there already.
    expect(await prisma.locationAlias.findUniqueOrThrow({ where: { alias: `it ob store ${run}` } })).toMatchObject({ locationId: existingLocationId, source: 'WORKBOOK', importId: result.importId });
    // Each exception names what it is about, and waits for someone.
    const exceptions = await prisma.dataException.findMany({ where: { importId: result.importId }, orderBy: { kind: 'asc' } });
    expect(exceptions.map((e) => [e.kind, e.materialId, e.locationId, e.status, e.resolvedAt])).toEqual([
      ['DUPLICATE_ROW_MERGED', tin.id, null, 'OPEN', null],
      ['MAPPING_ROW_SUGGESTED', first.id, null, 'OPEN', null],
      ['MISSING_UNIT_PRICE', null, null, 'OPEN', null],
      ['RACK_WITHOUT_ROOM', null, rack.id, 'OPEN', null],
    ]);
    expect(exceptions[0]).toMatchObject({ sheet: 'Consumables Main', row: 31, productId: 'P-151', source: 'WORKBOOK_IMPORT' });

    // The stock shows through the API like any other receipt.
    const stock = await api<Array<{ locationId: string; quantity: string }>>('GET', `/reports/current-stock?materialId=${first.id}`);
    expect(stock.body.map((s) => [s.locationId, Number(s.quantity)]).sort()).toEqual([[existingLocationId, 3.5], [rack.id, 12]].sort());
  });

  it('reconciles with the workbook plan, before and after stock is issued', async (ctx) => {
    if (alreadyImported) ctx.skip();
    const imported = plan([
      material(`IT-OB-1-${run}`, balances()),
      material(`IT-OB-2-${run}`, [{ location: rackName, quantity: 0 }], { unitCost: null, oldProductIds: [] }),
    ]);
    const skus = imported.materials.map((m) => m.sku);
    const before = await loadSnapshot(skus);
    const r = reconcile(imported, before.items, before.importedOn);
    expect(r.differences).toEqual([]);
    expect(r.importedOn).toBe('2026-10-01');
    expect(r.categories.find((c) => c.category === 'CONSUMABLES')).toEqual({
      category: 'CONSUMABLES',
      items: { workbook: 2, platform: 2 },
      units: { workbook: 15.5, platform: 15.5 },
      value: { workbook: 651.78, platform: 651.78 },
      currentValue: 651.78,
    });

    // Stock issued after go-live changes what is on hand, not the opening balances.
    const first = await prisma.material.findUniqueOrThrow({ where: { sku: `IT-OB-1-${run}` } });
    const rack = await prisma.location.findFirstOrThrow({ where: { name: rackName } });
    const recipient = await prisma.recipient.findFirstOrThrow({ where: { name: `IT OB Forklift ${run}` } });
    const issued = await api('POST', '/inventory-issues', { recipientId: recipient.id, lines: [{ materialId: first.id, locationId: rack.id, quantity: 2 }] });
    expect(issued.status).toBe(201);
    const after = reconcile(imported, (await loadSnapshot(skus)).items);
    expect(after.differences).toEqual([]);
    const consumables = after.categories.find((c) => c.category === 'CONSUMABLES')!;
    expect(consumables.value.platform).toBe(651.78);
    expect(consumables.currentValue).toBeCloseTo(13.5 * 42.05, 1);

    // A price changed in the platform shows up.
    await prisma.material.update({ where: { id: first.id }, data: { unitCost: 50 } });
    expect(reconcile(imported, (await loadSnapshot(skus)).items).differences.map((d) => d.kind)).toEqual(['PRICE']);
  });

  it('refuses a second import, which would count the stock twice', async (ctx) => {
    if (alreadyImported) ctx.skip();
    await expect(OpeningBalanceService.import({
      plan: plan([material(`IT-OB-AGAIN-${run}`, balances())]),
      openingDate: new Date('2026-10-02T00:00:00Z'), actorId, sourceFile: 'workbook.xlsm',
    })).rejects.toMatchObject({ code: 'INVALID_STATE', message: expect.stringMatching(/already imported \(dated 2026-10-01\)/) });
    expect(await prisma.material.findUnique({ where: { sku: `IT-OB-AGAIN-${run}` } })).toBeNull();
  });
});
