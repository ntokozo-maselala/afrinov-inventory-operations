// Migration 122 (Role Access and Permissions, Phase 2): the Procurement
// Manager holds the buyer's permissions, raises Stores orders and sees
// deliveries, but doesn't book stock in. Its rollback takes those back and the
// migration gives them again, each safe to run twice; tried inside a
// transaction that is undone, so the database is left as it was.
//
// What the Procurement Manager may then do is tested in
// procurement.real-http.test.ts ("Stores and project orders").
//
// Run with: npm run test:integration

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/shared/db.js';
import { RolePermissions } from '../src/shared/permissions.js';

class LookedOnly extends Error {}

const GIVEN = [
  'cancel:purchase_order', 'close:purchase_order', 'create:material', 'create:purchase_order', 'create:supplier', 'edit:supplier',
  'edit:unit_cost', 'manage:projects', 'order:stores_stock', 'submit:purchase_order', 'view:goods_receipt',
];

describe('The Procurement Manager buys, migration 122', () => {
  it('rolls back and goes on again, and matches the role map', async () => {
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      const held = async () => (await tx.rolePermission.findMany({
        where: { role: { name: 'PROCUREMENT_MANAGER' } }, select: { permission: { select: { code: true } } },
      })).map((r) => r.permission.code).sort();
      // The database holds what permissions.ts says, and never receive:inventory.
      expect(await held()).toEqual([...RolePermissions.PROCUREMENT_MANAGER!].sort());
      expect(await held()).not.toContain('receive:inventory');
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000122_procurement_manager_buys.sql')) await tx.$executeRawUnsafe(s);
      expect(await held()).toEqual(['approve:purchase_order', 'approve:stores_order', 'view:purchase_order', 'view:reports', 'view:sales_rfq']);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000122_procurement_manager_buys/migration.sql')) await tx.$executeRawUnsafe(s);
      expect((await held()).filter((c) => GIVEN.includes(c))).toEqual(GIVEN);
      expect(await held()).toEqual([...RolePermissions.PROCUREMENT_MANAGER!].sort());
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
