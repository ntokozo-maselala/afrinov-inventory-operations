// Migration 121 (ADR-090): time decisions keep whether the decider stood in
// for the Workshop Manager. Its rollback drops the three columns and the
// migration puts them back, each safe to run twice; tried inside a transaction
// that is undone, so the database is left as it was.
//
// Who stands in is tested where it is decided: project-control and
// job-cards.real-http.test.ts.
//
// Run with: npm run test:integration

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/shared/db.js';

class LookedOnly extends Error {}

const COLUMNS = [['timesheets', 'decided_stand_in'], ['timesheet_events', 'stand_in'], ['job_cards', 'decided_stand_in']] as const;

describe('Stand-ins on time decisions, migration 121', () => {
  it('rolls back and goes on again', async () => {
    const sql = (file: string) => readFileSync(resolve(process.cwd(), file), 'utf8').split(/;\s*$/m).filter((x) => x.replace(/--.*$/gm, '').trim());
    await expect(prisma.$transaction(async (tx) => {
      const present = async () => {
        const rows = await tx.$queryRaw<Array<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>>`
          SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
          WHERE table_schema = current_schema() AND (table_name, column_name) IN (('timesheets', 'decided_stand_in'), ('timesheet_events', 'stand_in'), ('job_cards', 'decided_stand_in'))`;
        return rows.map((r) => `${r.table_name}.${r.column_name} ${r.data_type} ${r.is_nullable}`).sort();
      };
      const all = COLUMNS.map(([t, c]) => `${t}.${c} boolean YES`).sort();
      expect(await present()).toEqual(all);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/rollbacks/20260101000121_time_stand_ins.sql')) await tx.$executeRawUnsafe(s);
      expect(await present()).toEqual([]);
      for (let twice = 0; twice < 2; twice++) for (const s of sql('prisma/migrations/20260101000121_time_stand_ins/migration.sql')) await tx.$executeRawUnsafe(s);
      expect(await present()).toEqual(all);
      throw new LookedOnly();
    }, { timeout: 30_000 })).rejects.toBeInstanceOf(LookedOnly);
  });
});
