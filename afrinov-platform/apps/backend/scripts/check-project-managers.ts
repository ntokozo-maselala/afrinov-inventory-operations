// Lists projects whose manager doesn't hold the Project Manager, Director or
// Admin role (ADR-093), in the database DATABASE_URL points at. Read-only.
//
// Not a failure: managers named before ADR-093 keep their projects. Settle
// each one: give the person the Project Manager role (Settings, Users), or
// hand the project to someone who holds it. Run it on a copy of production
// before go-live, and again after, until the list is empty.
//
//   npm run check:project-managers --workspace=@afrinov/backend
import { prisma } from '../src/shared/db.js';
import { checkProjectManagers } from '../src/modules/operations/project-manager-check.js';

async function main(): Promise<void> {
  const report = await checkProjectManagers(prisma);
  console.log(`Projects: ${report.projects}`);
  console.log(`With a manager: ${report.withManager}`);
  if (report.toSettle.length === 0) {
    console.log('\nEvery manager holds the Project Manager, Director or Admin role.');
    return;
  }
  console.log(`\nManagers to settle (${report.toSettle.length}): give them the Project Manager role, or hand the project on.`);
  for (const p of report.toSettle) {
    const roles = p.manager.roles.length ? p.manager.roles.join(', ') : 'no role';
    console.log(`- ${p.projectNumber} ${p.name} (${p.active ? p.status : `${p.status}, closed`}): ${p.manager.name} <${p.manager.email}>${p.manager.active ? '' : ', inactive'}, ${roles}`);
  }
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
