/**
 * A client's person (ADR-061): their only role is CLIENT. The server keeps them to the quality plans of the projects
 * an Admin gave them (the client fence); the app shows them only Quality Control. Kept free of imports so the landing
 * resolver, the guards and the menu share one rule.
 */
export function isClientOnly(roles: readonly string[] | undefined): boolean {
  const upper = (roles ?? []).map((r) => r.toUpperCase());
  return upper.length > 0 && upper.every((r) => r === 'CLIENT');
}
