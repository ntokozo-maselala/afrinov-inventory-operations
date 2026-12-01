// What the platform keeps of the stock workbook (ADR-048), against a real
// database: an item's pack and the rules on it, through the API and in the
// database's own checks; the data exceptions' statuses; and the migration's
// rollback, run inside a transaction that is then undone. The import that
// fills these tables is tested in opening-balances.real-http.test.ts.
//
// Run with: npm run test:integration
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ADMIN_EMAIL, client, login, prisma, requireAdminPassword, runId, startServer, type TestServer } from './helpers.js';

const MIGRATION = resolve(process.cwd(), 'prisma/migrations/20260101000075_workbook_memory/migration.sql');
const ROLLBACK = resolve(process.cwd(), 'prisma/rollbacks/20260101000075_workbook_memory.sql');

/** Thrown to undo a transaction after looking inside it. */
class LookedOnly extends Error {}

describe('the workbook\'s memory against a real database', () => {
  const run = runId();
  let server: TestServer;
  let api: ReturnType<typeof client>;

  beforeAll(async () => {
    server = await startServer();
    api = client(server.port, await login(server.port, ADMIN_EMAIL, requireAdminPassword()));
  });

  afterAll(async () => {
    await server?.close();
  });

  describe('an item counted in packs', () => {
    it('keeps a pack on an item in a measured unit, and clears it with null', async () => {
      const created = await api<{ id: string; packSize: unknown; packLabel: string | null }>('POST', '/materials', {
        sku: `IT-PACK-${run}`, name: 'Enamel paint white 5L', category: 'CONSUMABLES', unitOfMeasure: 'l', packSize: 5, packLabel: 'tin',
      });
      expect(created.status).toBe(200);
      expect(Number(created.body.packSize)).toBe(5);
      expect(created.body.packLabel).toBe('tin');

      const changed = await api<{ packSize: unknown; packLabel: string | null }>('PATCH', `/materials/${created.body.id}`, { packSize: 20, packLabel: 'drum' });
      expect(changed.status).toBe(200);
      expect([Number(changed.body.packSize), changed.body.packLabel]).toEqual([20, 'drum']);

      const cleared = await api<{ packSize: unknown; packLabel: string | null }>('PATCH', `/materials/${created.body.id}`, { packSize: null, packLabel: null });
      expect(cleared.status).toBe(200);
      expect([cleared.body.packSize, cleared.body.packLabel]).toEqual([null, null]);
    });

    it('refuses a pack on a counted unit, half a pack, and a move to a counted unit that would strand it', async () => {
      const onEach = await api('POST', '/materials', { sku: `IT-PACK-EACH-${run}`, name: 'Bolt', category: 'CONSUMABLES', unitOfMeasure: 'each', packSize: 10, packLabel: 'box' });
      expect(onEach.status).toBe(400);
      const sizeOnly = await api('POST', '/materials', { sku: `IT-PACK-HALF-${run}`, name: 'Paint', category: 'CONSUMABLES', unitOfMeasure: 'l', packSize: 5 });
      expect(sizeOnly.status).toBe(400);
      expect(await prisma.material.count({ where: { sku: { in: [`IT-PACK-EACH-${run}`, `IT-PACK-HALF-${run}`] } } })).toBe(0);

      const paint = await api<{ id: string }>('POST', '/materials', { sku: `IT-PACK-MOVE-${run}`, name: 'Thinners 25L', category: 'CONSUMABLES', unitOfMeasure: 'l', packSize: 25, packLabel: 'drum' });
      expect(paint.status).toBe(200);
      expect((await api('PATCH', `/materials/${paint.body.id}`, { unitOfMeasure: 'each' })).status).toBe(400);
      // Moving to a counted unit and clearing the pack in one go is fine.
      expect((await api('PATCH', `/materials/${paint.body.id}`, { unitOfMeasure: 'each', packSize: null, packLabel: null })).status).toBe(200);
    });

    it('never lets two edits at once leave a pack on a counted unit', async () => {
      const item = await api<{ id: string }>('POST', '/materials', { sku: `IT-PACK-RACE-${run}`, name: 'Primer 5L', category: 'CONSUMABLES', unitOfMeasure: 'l' });
      expect(item.status).toBe(200);
      const id = item.body.id;
      // Hold the item's row while both edits start: each passes its own checks
      // on the old unit, then waits for the row.
      let started: Array<Promise<{ status: number }>> = [];
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM materials WHERE id = ${id} FOR UPDATE`;
        started = [
          api('PATCH', `/materials/${id}`, { unitOfMeasure: 'each' }),
          api('PATCH', `/materials/${id}`, { packSize: 5, packLabel: 'tin' }),
        ];
        const deadline = Date.now() + 15_000;
        for (;;) {
          const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>`
            SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
          if ((row?.waiting ?? 0) >= 2) break;
          if (Date.now() > deadline) throw new Error('the two edits never both waited for the row');
          await new Promise((r) => setTimeout(r, 50));
        }
      }, { timeout: 30_000 });
      const answers = (await Promise.all(started)).map((r) => r.status).sort();
      expect(answers).toEqual([200, 400]);
      const final = await prisma.material.findUniqueOrThrow({ where: { id }, include: { unit: true } });
      expect(final.packSize === null || final.unit.kind === 'MEASURED').toBe(true);
    });

    it('has the database refuse a pack of nothing, or a size without its label, whatever writes it', async () => {
      const item = await api<{ id: string }>('POST', '/materials', { sku: `IT-PACK-DB-${run}`, name: 'Oil 5L', category: 'CONSUMABLES', unitOfMeasure: 'l' });
      expect(item.status).toBe(200);
      await expect(prisma.$executeRaw`UPDATE materials SET pack_size = 0, pack_label = 'tin' WHERE id = ${item.body.id}`).rejects.toThrow(/materials_pack_size_positive/);
      await expect(prisma.$executeRaw`UPDATE materials SET pack_size = 5 WHERE id = ${item.body.id}`).rejects.toThrow(/materials_pack_size_with_label/);
      await expect(prisma.$executeRaw`UPDATE materials SET pack_size = 5, pack_label = '  ' WHERE id = ${item.body.id}`).rejects.toThrow(/materials_pack_label_not_blank/);
    });
  });

  describe('data exceptions', () => {
    it('keep one of three statuses, with a time exactly when no longer open', async () => {
      const open = await prisma.dataException.create({ data: { kind: 'NEGATIVE_STOCK', detail: `IT check ${run}`, source: 'TEST' } });
      expect(open).toMatchObject({ status: 'OPEN', resolvedAt: null });
      await expect(prisma.dataException.update({ where: { id: open.id }, data: { status: 'CONFIRMED' } })).rejects.toThrow(/data_exceptions_resolved_when_closed/);
      await expect(prisma.dataException.update({ where: { id: open.id }, data: { status: 'IGNORED', resolvedAt: new Date() } })).rejects.toThrow(/data_exceptions_status_check/);
      const fixed = await prisma.dataException.update({ where: { id: open.id }, data: { status: 'FIXED', resolvedAt: new Date(), resolutionNote: 'Counted again' } });
      expect(fixed.status).toBe('FIXED');
      await prisma.dataException.delete({ where: { id: open.id } });
    });
  });

  it('rollback script removes the tables and columns, and the migration puts them back (inside a transaction that is undone)', async () => {
    const shape = async (db: Pick<typeof prisma, '$queryRaw'>) => {
      const [row] = await db.$queryRaw<Array<{ tables: number; columns: number }>>`
        SELECT (SELECT count(*)::int FROM pg_tables WHERE tablename IN ('material_codes', 'location_aliases', 'data_exceptions')) AS tables,
               (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'materials' AND column_name IN ('pack_size', 'pack_label')) AS columns`;
      return row!;
    };
    const attempt = prisma.$transaction(async (tx) => {
      for (const statement of readFileSync(ROLLBACK, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim())) {
        await tx.$executeRawUnsafe(statement);
      }
      expect(await shape(tx)).toEqual({ tables: 0, columns: 0 });
      // Safe to run twice.
      for (const statement of readFileSync(ROLLBACK, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim())) {
        await tx.$executeRawUnsafe(statement);
      }
      for (const statement of readFileSync(MIGRATION, 'utf8').split(/;\s*$/m).map((s) => s.trim()).filter((s) => s.replace(/--.*$/gm, '').trim())) {
        await tx.$executeRawUnsafe(statement);
      }
      expect(await shape(tx)).toEqual({ tables: 3, columns: 2 });
      throw new LookedOnly();
    });
    await expect(attempt).rejects.toBeInstanceOf(LookedOnly);
    expect(await shape(prisma)).toEqual({ tables: 3, columns: 2 });
  });
});
