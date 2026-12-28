// What stands between a location and being deactivated (ADR-038), as the
// server lists it, with where each is dealt with and what to do (F19-9). The
// advice is the server's (adviceFor in the backend's location.service.ts), so
// the two can't say different things.
import type { Blocker, ClearCheck } from '../components/ClearFirstDialog';

/** Where a blocker on a location is dealt with; null when it is on this page. */
export function locationBlockerAction(b: Blocker, locationId: string): { to: string; label: string } | null {
  const item = b.sku ? `&q=${encodeURIComponent(b.sku)}` : '';
  switch (b.kind) {
    case 'LOCATIONS': return { to: `/locations?room=${encodeURIComponent(locationId)}`, label: 'See them' };
    case 'STOCK':
      // The Stock list shows the store's own stock only: stock held for a
      // project, or of a Projects item, is found on the item's page.
      if (b.storesStock === false && b.materialId) return { to: `/materials/${encodeURIComponent(b.materialId)}`, label: 'See item' };
      return { to: `/stock?room=${encodeURIComponent(locationId)}${item}`, label: 'See stock' };
    case 'LOAN': return { to: b.sku ? `/tools?q=${encodeURIComponent(b.sku)}` : '/tools', label: 'Check in' };
    case 'APPROVAL': return { to: '/stock/write-offs', label: 'Decide' };
    case 'SETTING': return { to: '/settings/inventory', label: 'Settings' };
    default: return null;
  }
}

/** "Issue, move or write off the stock and check the tools in, then deactivate it.": the server's advice. */
export function locationAdvice(check: ClearCheck): string {
  const advice = check.advice?.trim();
  return advice ? `${advice}, then deactivate it.` : '';
}
