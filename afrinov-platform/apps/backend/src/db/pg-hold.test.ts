// RE-01: hold `pg` below 9 while Prisma needs `pg` 8's queueing.
//
// Prisma 7's query engine runs parts of one query side by side on an
// interactive transaction's single connection (`interpretNode` over
// `Array.map`, through `@prisma/adapter-pg`). `pg` 8 queues those calls and
// warns that this is deprecated; `pg` 9 removes the queueing, so every such
// transaction would fail. This test stops `pg` 9 arriving unnoticed, by an
// override or a Prisma upgrade. When it fails, run
// `NODE_OPTIONS=--trace-deprecation npm run test:integration` on the new
// versions: if the warning has gone, raise the bound here and in AGENTS.md
// ("Held back").
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The `pg` that `@prisma/adapter-pg` loads, resolved from where the adapter is
 * installed. Neither package exports its `package.json`, so this resolves the
 * entry point and walks up to the package's own manifest.
 */
function installedPgVersion(): string {
  const adapterEntry = createRequire(import.meta.url).resolve('@prisma/adapter-pg');
  let dir = dirname(createRequire(adapterEntry).resolve('pg'));
  for (;;) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version: string };
      if (pkg.name === 'pg') return pkg.version;
    }
    const parent = dirname(dir);
    if (parent === dir) throw new Error('Could not find the pg package that @prisma/adapter-pg loads.');
    dir = parent;
  }
}

describe('pg held below 9 (RE-01)', () => {
  it('is the pg the Prisma adapter loads, at a major version that still queues overlapping queries', () => {
    const version = installedPgVersion();
    const major = Number(version.split('.')[0]);
    expect(major, `pg ${version} is installed; see AGENTS.md, "Held back", before allowing pg 9`).toBeLessThan(9);
  });
});
