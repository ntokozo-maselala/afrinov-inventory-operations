import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTestEnvironmentFile, requireIsolatedTestDatabaseUrl } from './test-environment.js';

const backendDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const action = process.argv[2];

if (action !== 'migrate' && action !== 'seed') {
  throw new Error('Choose the guarded test database action: migrate or seed.');
}

loadTestEnvironmentFile(resolve(backendDirectory, '.env.test'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = requireIsolatedTestDatabaseUrl();

if (action === 'seed' && !process.env.SEED_ADMIN_PASSWORD?.trim()) {
  throw new Error('SEED_ADMIN_PASSWORD is required to seed the isolated test database.');
}
// The integration suites read the demo catalogue, so a test database has it
// unless the shell says otherwise (the seed refuses it only in production).
if (action === 'seed') process.env.SEED_DEMO_DATA ??= 'true';

const args = action === 'migrate'
  ? ['prisma', 'migrate', 'deploy', '--schema', 'prisma/schema.prisma']
  : ['tsx', 'src/db/seed.ts'];
const options = { cwd: backendDirectory, env: process.env, stdio: 'inherit' } as const;
// On Windows npx is a .cmd file, which runs only through a shell. There it gets
// one command line: Node 24 deprecates arguments beside `shell: true` (DEP0190),
// as the shell would join them unescaped anyway. Every word is fixed above,
// never outside input (RE-04). Elsewhere npx runs directly, with no shell.
const result = process.platform === 'win32'
  ? spawnSync(['npx.cmd', ...args].join(' '), { ...options, shell: true })
  : spawnSync('npx', args, options);

if (result.error) {
  const code = (result.error as NodeJS.ErrnoException).code ?? 'unknown';
  throw new Error(
    `Unable to run the guarded test database ${action} command (${code}).`,
    { cause: result.error },
  );
}
process.exitCode = result.status ?? 1;
