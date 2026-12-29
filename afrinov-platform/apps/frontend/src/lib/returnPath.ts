/**
 * Where to go back to after signing in: the page the person was sent away from, with its query and hash, so a
 * link such as `/quality/AFRI-1404?tab=records&record=…` still opens what it named. Null when there is none, or
 * it was the sign-in page itself.
 */
export function returnPath(state: unknown): string | null {
  const from = (state as { from?: { pathname?: string; search?: string; hash?: string } } | null)?.from;
  if (!from?.pathname || from.pathname === '/login') return null;
  return `${from.pathname}${from.search ?? ''}${from.hash ?? ''}`;
}
