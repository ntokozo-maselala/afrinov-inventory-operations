// Which of the dry run's review problems the import keeps as data exceptions
// (ADR-048): each is a default the import applied because it could not know
// better, so someone should confirm it or put it right once the platform is
// in use. Blocking problems never reach the import, and notes that change
// nothing (a mapping file from an earlier version, a mapping row no longer
// used) are not kept. "Required Stock blank" is left out too: Stock status
// already shows every item with no re-order level as Not set.
import type { ProblemCode, Problem } from './workbook-analysis.js';
import { PROBLEM_TEXT } from './workbook-analysis.js';
import type { PlannedAlias, PlannedMaterial } from './mapping.js';

/**
 * The kinds kept, in the order to work through them (F22-1): stock first, then
 * prices, then names and places. The page, its Kind filter and the Dashboard
 * read this order; never sort the kinds by their codes.
 */
export const DATA_EXCEPTION_ORDER: readonly ProblemCode[] = [
  'NEGATIVE_STOCK',
  'STOCK_MISMATCH',
  'DUPLICATE_ROW_MERGED',
  'ITEM_TO_BE_PLACED',
  'TOOL_COUNT_BLANK',
  'TOOL_CHECKED_OUT',
  'MISSING_UNIT_PRICE',
  'PRICE_CONFLICT',
  'SKU_JOINS_DIFFERENT_NAMES',
  'NAME_IN_SEVERAL_CATEGORIES',
  'MASTER_DATA_NOT_LISTED',
  'RACK_WITHOUT_ROOM',
  'MAPPING_ROW_SUGGESTED',
];

export const DATA_EXCEPTION_KINDS: ReadonlySet<ProblemCode> = new Set<ProblemCode>(DATA_EXCEPTION_ORDER);

/**
 * The kinds that are a price to settle (F22-2). Whoever sets unit costs
 * (edit:unit_cost) reads and closes these, beside the store controller and
 * Admin, who hold manage:data_exceptions and see every kind.
 */
export const PRICE_KINDS: readonly ProblemCode[] = ['MISSING_UNIT_PRICE', 'PRICE_CONFLICT'];

/** A data exception to record, with whatever the problem says about where it is. */
export interface PlannedException {
  kind: ProblemCode;
  sheet: string | null;
  row: number | null;
  productId: string | null;
  itemName: string | null;
  detail: string;
}

/** The problems to keep, each once. */
export function exceptionsFrom(problems: readonly Problem[]): PlannedException[] {
  const seen = new Set<string>();
  const out: PlannedException[] = [];
  for (const p of problems) {
    if (!DATA_EXCEPTION_KINDS.has(p.code) || PROBLEM_TEXT[p.code].severity !== 'review') continue;
    const e: PlannedException = {
      kind: p.code, sheet: p.sheet ?? null, row: p.row ?? null, productId: p.productId ?? null, itemName: p.name ?? null, detail: p.detail,
    };
    const key = JSON.stringify(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * The item an exception is about, by SKU: the workbook row it came from, or
 * for a note on the mapping file, the old Product ID and name on that row.
 */
export function materialOf(e: PlannedException, materials: readonly PlannedMaterial[]): string | null {
  if (e.sheet && e.row !== null) {
    const hit = materials.find((m) => m.sources?.some((s) => s.sheet === e.sheet && s.row === e.row));
    if (hit) return hit.sku;
  }
  // A note about an SKU the mapping gave (SKU_JOINS_DIFFERENT_NAMES) names it in productId.
  if (e.productId) {
    const bySku = materials.find((m) => m.sku.toUpperCase() === e.productId!.toUpperCase());
    if (bySku) return bySku.sku;
  }
  if (e.productId && e.itemName) {
    const key = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
    // Without codes, an item's old Product IDs under its own name (as the import records them).
    const codesOf = (m: PlannedMaterial) => m.codes ?? m.oldProductIds.map((code) => ({ code, nameAsWritten: m.name }));
    const hit = materials.find((m) => codesOf(m).some((c) => c.code === e.productId && key(c.nameAsWritten) === key(e.itemName!)));
    if (hit) return hit.sku;
  }
  return null;
}

/** The location a note on the Locations sheet is about, by its platform name. */
export function locationOf(e: PlannedException, locationNames: ReadonlySet<string>, aliases: readonly PlannedAlias[]): string | null {
  if (!e.sheet?.startsWith('Locations') || !e.itemName) return null;
  if (locationNames.has(e.itemName)) return e.itemName;
  return aliases.find((a) => a.alias === e.itemName)?.location ?? null;
}
