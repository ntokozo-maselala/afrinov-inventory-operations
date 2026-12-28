// What stands between a location and being deactivated (ADR-038), as the
// server lists it, with where each is dealt with and what to do (F19-9). The
// advice mirrors adviceFor in the backend's location.service.ts.
import type { Blocker } from '../components/ClearFirstDialog';

/** Where a blocker on a location is dealt with; null when it is on this page. */
export function locationBlockerAction(b: Blocker, locationId: string): { to: string; label: string } | null {
  const item = b.sku ? `&q=${encodeURIComponent(b.sku)}` : '';
  switch (b.kind) {
    case 'LOCATIONS': return { to: `/locations?room=${encodeURIComponent(locationId)}`, label: 'See them' };
    case 'STOCK': return { to: `/stock?room=${encodeURIComponent(locationId)}${item}`, label: 'See stock' };
    case 'LOAN': return { to: b.sku ? `/tools?q=${encodeURIComponent(b.sku)}` : '/tools', label: 'Check in' };
    case 'APPROVAL': return { to: '/stock/write-offs', label: 'Decide' };
    case 'SETTING': return { to: '/settings/inventory', label: 'Settings' };
    default: return null;
  }
}

const ADVICE: Array<[string, string]> = [
  ['LOCATIONS', 'move the locations inside it out or deactivate them'],
  ['STOCK', 'issue, move or write off the stock'],
  ['LOAN', 'check the tools in'],
  ['APPROVAL', 'have the adjustments approved or rejected'],
  ['SETTING', 'choose another place for project deliveries on Settings → Inventory'],
];

/** "Issue, move or write off the stock, and check the tools in, then deactivate it.": only what is there. */
export function locationAdvice(blockers: Blocker[]): string {
  const steps = ADVICE.filter(([kind]) => blockers.some((b) => b.kind === kind)).map(([, text]) => text);
  if (steps.length === 0) return '';
  const joined = steps.length > 1 ? `${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]}` : steps[0]!;
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)}, then deactivate it.`;
}
