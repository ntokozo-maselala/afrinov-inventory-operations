// The client fence (ADR-061). A client's person (someone whose only role is
// CLIENT) signs in to sign column C of the Quality Control Plans of the
// projects an Admin gave them, and to see those plans. Many routes answer any
// signed-in user (materials, suppliers, projects, settings…), so holding no
// permission isn't enough to keep an outsider out: the authentication hook
// refuses a client's person every route not listed here. The routes listed
// check the project themselves (requireSeesProject, the sign-off service),
// except a project's own page, whose project is checked here.
import { prisma } from './db.js';

type Rule = { method: string; path: RegExp; project?: (m: RegExpMatchArray) => string | null };

/** A raw path segment decoded once, or null when its escapes are malformed (refused, never thrown). */
function decodedOnce(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

const P = '/api/v1';
const RULES: Rule[] = [
  // Who they are, renewing the sign-in, their password, signing out.
  { method: 'GET', path: new RegExp(`^${P}/auth/me$`) },
  { method: 'POST', path: new RegExp(`^${P}/auth/(refresh|password|logout)$`) },
  // Their plans: the list (only their projects), a plan, its print, a project's plans.
  { method: 'GET', path: new RegExp(`^${P}/quality-plans$`) },
  { method: 'GET', path: new RegExp(`^${P}/quality-plans/(?!waiting$|template$)[^/]+(/print)?$`) },
  { method: 'GET', path: new RegExp(`^${P}/projects/([^/]+)/quality-plans$`) },
  // ADR-085: the hand-signed scan of a plan they see; the route checks the project.
  { method: 'GET', path: new RegExp(`^${P}/quality-plan-signed-copies/[^/]+$`) },
  // The project's name and client, for the plan's page: only a project they were given.
  // The fence reads the raw path, so it decodes once, as the router does for the route (QA-02).
  { method: 'GET', path: new RegExp(`^${P}/projects/([^/]+)$`), project: (m) => decodedOnce(m[1]!) },
  // Signing column C, step by step or several at once (ADR-076, the project checked as they sign), and taking back
  // their own clearance.
  { method: 'POST', path: new RegExp(`^${P}/quality-plan-steps/[^/]+/sign-offs$`) },
  { method: 'POST', path: new RegExp(`^${P}/quality-plans/[^/]+/sign-offs$`) },
  { method: 'DELETE', path: new RegExp(`^${P}/quality-plan-steps/[^/]+/sign-offs/[ABC]$`) },
];

/** Whether a client's person may call this route; for a project's page, only one they were given. */
export async function clientMayCall(userId: string, method: string, pathname: string): Promise<boolean> {
  for (const rule of RULES) {
    if (rule.method !== method && !(method === 'HEAD' && rule.method === 'GET')) continue;
    const m = pathname.match(rule.path);
    if (!m) continue;
    if (!rule.project) return true;
    const projectNumber = rule.project(m);
    if (projectNumber === null) return false;
    return !!(await prisma.clientProjectAccess.findUnique({ where: { userId_projectNumber: { userId, projectNumber } }, select: { userId: true } }));
  }
  return false;
}
