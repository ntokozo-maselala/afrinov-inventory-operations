/**
 * A client's person (ADR-061): their only role is CLIENT. The server keeps them to the quality plans of the projects
 * an Admin gave them (the client fence); the app shows them only Quality Control. Kept free of imports so the landing
 * resolver, the guards and the menu share one rule.
 */
export function isClientOnly(roles: readonly string[] | undefined): boolean {
  const upper = (roles ?? []).map((r) => r.toUpperCase());
  return upper.length > 0 && upper.every((r) => r === 'CLIENT');
}

/** Where a page behind view:reports sends someone who can't read it: a client's person can't reach Job cards. */
export function reportsFallback(roles: readonly string[] | undefined): { label: string; to: string } {
  return isClientOnly(roles) ? { label: 'Quality Control', to: '/quality' } : { label: 'Job cards', to: '/job-cards' };
}
