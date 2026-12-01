// Keeps the mapping file in step with the stock workbook. The workbook keeps
// changing while the mapping is reviewed: rows are inserted, Product IDs move to
// other items with them, new spellings of a place appear. Matching by Product ID
// then unhooks rows that were already decided. Rather than block on each one,
// the dry run refreshes the mapping:
//
//  - a row that still matches exactly keeps everything;
//  - a row whose Product ID moved (same category, name and place) keeps its SKU,
//    unit and serial number under the new ID;
//  - a row the mapping never saw gets the next free SKU in its category;
//  - an item counted in a whole unit that holds part of one gets m, l or kg when
//    its name gives a size (a 6000MM bar, a 5L tin), instead of blocking;
//  - a new spelling of a place is mapped like the spelling it matches, and items
//    with no location go to "To be placed".
//
// Every row it adds or changes says why in the Check column, so a person
// confirms it; nothing decided earlier is overwritten. Rows the workbook no
// longer has are left out of the new file (the earlier file is kept beside it).
import type { MaterialCategory } from '@prisma/client';
import { unitCode } from '../../shared/units.js';
import { CATEGORY_SHEETS } from './workbook-reader.js';
import { locationKey, PROBLEM_TEXT, type Analysis, type PlannedItem, type Problem } from './workbook-analysis.js';
import {
  guessLocationType, itemKey, knownPlaceOf, nameKey, numberedKeys, suggestSerial, NO_LOCATION, TO_BE_PLACED,
  type ItemMapping, type KnownPlace, type LocationMapping, type Mapping,
} from './mapping.js';
import type { KindOf } from './unit-check.js';

export interface RefreshSummary {
  /** Rows kept under a Product ID or location spelling that changed. */
  carried: number;
  /** Workbook rows the mapping didn't have, given a new SKU. */
  added: number;
  /** Items given a measured unit because they hold part of a whole one. */
  unitsChanged: number;
  /** Mapping rows the workbook no longer has. */
  removed: number;
  /** Location spellings added, and the default for items with no location. */
  locationsAdded: number;
}

export interface RefreshedMapping {
  mapping: Mapping;
  summary: RefreshSummary;
  removedRows: ItemMapping[];
}

/**
 * The measured unit an item's name points to, for an item that holds part of a
 * whole one: a length (6000MM, 6m, "300 LNG") is in m, a volume (5L, 20 litre)
 * in l, a weight (17.1Kg) in kg. Null when the name gives no size: a word alone
 * ("Cable length") says nothing about how the item is counted, so it stays with
 * a person.
 */
export function unitFromName(name: string): 'm' | 'l' | 'kg' | null {
  if (/\d\s*(?:mm|m|metres?|meters?|lng)\b/i.test(name)) return 'm';
  if (/\d\s*(?:l|lt|ltr|litres?|liters?)\b/i.test(name)) return 'l';
  if (/\d\s*kgs?\b/i.test(name)) return 'kg';
  return null;
}

/**
 * The pack an item's name describes, for one given l or kg (ADR-048): "Enamel
 * paint white-5L" is a pack of 5 l. The label is the container the name names
 * (tin, drum, bag, ...) or "pack". Lengths have none: a count of metres is
 * already in m.
 */
export function packFromName(name: string, unit: 'l' | 'kg'): { size: number; label: string } | null {
  const size = unit === 'l'
    ? /(\d+(?:[.,]\d+)?)\s*(?:l|lt|ltr|litres?|liters?)\b/i.exec(name)?.[1]
    : /(\d+(?:[.,]\d+)?)\s*kgs?\b/i.exec(name)?.[1];
  const n = size ? Number(size.replace(',', '.')) : NaN;
  if (!(n > 0)) return null;
  const container = /\b(tin|drum|bag|bucket|can|bottle|pail|tub|jar|box|sack)s?\b/i.exec(name)?.[1]?.toLowerCase();
  return { size: n, label: container ?? 'pack' };
}

const spelling = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
/** Category, name and place, ignoring the Product ID and how the place is spelt ("A-2", "a2"). */
const contentKey = (r: { category: MaterialCategory; itemName?: string; name?: string; locationAsWritten?: string | null; location?: string | null }) =>
  [r.category, nameKey(r.itemName ?? r.name ?? ''), locationKey((r.locationAsWritten !== undefined ? r.locationAsWritten : r.location) ?? '')].join('|');
const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;
const show = (n: number) => String(Number(n.toFixed(4)));
const joinChecks = (...notes: Array<string | null | undefined>) => notes.filter((x): x is string => !!x).join('; ') || null;

/** The SKUs to give new rows: after the highest number in use for each category's prefix. */
function skuMaker(taken: Set<string>) {
  const prefixOf = new Map(CATEGORY_SHEETS.map((c) => [c.category, c.skuPrefix]));
  const last = new Map<MaterialCategory, number>();
  const highest = (prefix: string) => {
    const pattern = new RegExp(`^${prefix}-(\\d+)$`);
    return Math.max(0, ...[...taken].map((s) => Number(pattern.exec(s)?.[1] ?? 0)));
  };
  return (category: MaterialCategory): string => {
    const prefix = prefixOf.get(category)!;
    let n = last.get(category) ?? highest(prefix);
    let sku: string;
    do { n += 1; sku = `${prefix}-${String(n).padStart(4, '0')}`; } while (taken.has(sku));
    last.set(category, n);
    taken.add(sku);
    return sku;
  };
}

/**
 * Why the mapping must not be refreshed now, or null when it may be: a mapping
 * row that couldn't be read would be lost, and while the workbook is missing a
 * sheet or an item name, the reviewed rows for them would be left out as gone.
 */
export function refreshBlockedBy(analysis: Analysis, mappingProblems: readonly Problem[], mapping?: Mapping): string | null {
  if (mappingProblems.some((p) => PROBLEM_TEXT[p.code].severity === 'error')) return 'the mapping file has a row, column or sheet it can\'t read';
  if (analysis.problems.some((p) => p.code === 'MISSING_SHEET' || p.code === 'MISSING_NAME')) return 'the workbook is missing a sheet or an item name';
  // Every reviewed row would be replaced by a suggestion. A fresh mapping is had
  // on purpose, by moving the file aside.
  if (mapping && mapping.items.length === 0 && analysis.items.length > 0) return 'the mapping file has no item rows (move it aside to get a fresh one)';
  return null;
}

/**
 * The mapping brought up to date with the workbook, or null when nothing needs
 * changing. `kindOf` gives a unit's kind, as the import checks it.
 */
export function refreshMapping(analysis: Analysis, mapping: Mapping, kindOf: KindOf, known?: ReadonlyMap<string, KnownPlace>): RefreshedMapping | null {
  const summary: RefreshSummary = { carried: 0, added: 0, unitsChanged: 0, removed: 0, locationsAdded: 0 };

  // 1. Exact matches, as applyMapping makes them, before anything is reused. A
  // row repeated in the mapping itself is kept as it is, so the dry run still
  // reports it ("Same row as mapping row N") rather than the refresh dropping it.
  const exact = new Map<string, ItemMapping>();
  const repeated: ItemMapping[] = [];
  const mappingKey = numberedKeys<ItemMapping>(itemKey);
  for (const m of mapping.items) {
    const k = mappingKey(m);
    if (exact.has(k)) repeated.push(m);
    else exact.set(k, m);
  }
  const used = new Set<ItemMapping>(repeated);
  const matched = new Map<PlannedItem, ItemMapping>();
  const workbookKey = numberedKeys<PlannedItem>(itemKey);
  for (const item of analysis.items) {
    const m = exact.get(workbookKey(item));
    if (m && !used.has(m)) { matched.set(item, m); used.add(m); }
  }

  // 2. What's left, by category, name and place without the Product ID: the rows whose ID moved.
  const byContent = new Map<string, ItemMapping[]>();
  for (const m of mapping.items) if (!used.has(m)) byContent.set(contentKey(m), [...(byContent.get(contentKey(m)) ?? []), m]);
  const nextSku = skuMaker(new Set(mapping.items.map((m) => m.sku?.toUpperCase()).filter((s): s is string => !!s)));

  const items: ItemMapping[] = [];
  const unitChanges = new Map<string, { from: string; to: string; pack: { size: number; label: string } | null }>();
  for (const item of analysis.items) {
    let base: ItemMapping;
    const notes: string[] = [];
    const exactRow = matched.get(item);
    const carried = exactRow ? undefined : byContent.get(contentKey(item))?.shift();
    if (exactRow) {
      base = exactRow;
    } else if (carried) {
      used.add(carried);
      // Written as the workbook has it now, so the next run matches it exactly.
      base = { ...carried, oldProductId: item.oldProductId, itemName: item.name, locationAsWritten: item.location };
      if ((carried.oldProductId ?? '') !== (item.oldProductId ?? '')) {
        notes.push(`Product ID changed from ${carried.oldProductId ?? 'none'} to ${item.oldProductId ?? 'none'}: SKU kept`);
      }
      if (spelling(carried.locationAsWritten) !== spelling(item.location)) {
        notes.push(`Location now written "${item.location ?? NO_LOCATION}" (was "${carried.locationAsWritten ?? NO_LOCATION}"): SKU kept`);
      }
      summary.carried++;
    } else {
      base = {
        category: item.category,
        oldProductId: item.oldProductId,
        itemName: item.name,
        locationAsWritten: item.location,
        sku: nextSku(item.category),
        unitOfMeasure: 'each',
        serialNumber: item.category === 'TOOLS' ? suggestSerial(item.name, item.quantity) : null,
        check: null,
      };
      notes.push('New row in the workbook: check the SKU and unit');
      summary.added++;
    }

    // 3. Part of a whole unit, where the name gives the measure.
    let unit = base.unitOfMeasure;
    let pack: { size: number; label: string } | null = null;
    if (unit && kindOf(unitCode(unit)) === 'COUNTED' && !base.packSize && (!whole(item.quantity) || !whole(item.requiredStock))) {
      const suggested = unitFromName(item.name);
      if (suggested && kindOf(suggested) === 'MEASURED') {
        // The figure that holds the part: the stock, or else the Required Stock.
        const partOf = whole(item.quantity) ? item.requiredStock : item.quantity;
        const part = whole(item.quantity) ? `required stock ${show(partOf)}` : show(partOf);
        // A volume or weight in the name is the pack the workbook counts (a 5 l tin); a length is not.
        pack = suggested === 'm' ? null : packFromName(item.name, suggested);
        notes.push(pack
          ? `Unit set to ${suggested}, one ${pack.label} being ${show(pack.size)} ${suggested}: ${part} ${pack.label}s become ${show(partOf * pack.size)} ${suggested}`
          : `Unit set to ${suggested}: ${part} is part of one ${unitCode(unit)}, and the name gives a size`);
        if (base.sku) unitChanges.set(base.sku.toUpperCase(), { from: unitCode(unit), to: suggested, pack });
        unit = suggested;
        summary.unitsChanged++;
      }
    }
    items.push({
      ...base, unitOfMeasure: unit, row: undefined, check: joinChecks(base.check, ...notes),
      ...(pack ? { packSize: pack.size, packLabel: pack.label } : {}),
    });
  }
  for (const m of repeated) items.push({ ...m, row: undefined });
  // One item kept in two places has one unit and one pack: change its other rows with it.
  for (const r of items) {
    const change = r.sku ? unitChanges.get(r.sku.toUpperCase()) : undefined;
    if (change && r.unitOfMeasure && unitCode(r.unitOfMeasure) === change.from) {
      r.unitOfMeasure = change.to;
      if (change.pack) Object.assign(r, { packSize: change.pack.size, packLabel: change.pack.label });
      r.check = joinChecks(r.check, `Unit set to ${change.to}${change.pack ? ` in ${change.pack.label}s of ${show(change.pack.size)}` : ''} with the item's other row`);
    }
  }
  const removedRows = mapping.items.filter((m) => !used.has(m));
  summary.removed = removedRows.length;

  // 4. Locations: new spellings, and a place for items with none.
  const locations: LocationMapping[] = mapping.locations.map((l) => ({ ...l, row: undefined }));
  const bySpelling = new Map(locations.map((l) => [spelling(l.asWritten ?? NO_LOCATION), l]));
  for (const group of analysis.locations) {
    // A spelling the platform already knows (location_aliases, ADR-048), anywhere in the group, means that place.
    const knownInGroup = group.spellings.map((g) => knownPlaceOf(known, g.text)).find((k) => k);
    for (const s of group.spellings) {
      if (bySpelling.has(spelling(s.text))) continue;
      const knownPlace = knownPlaceOf(known, s.text) ?? knownInGroup;
      // Otherwise a mapped spelling of the same place, even when the workbook no longer uses it ("A-2" now "A2").
      const sibling = locations.find((l) => l.asWritten && l.platformName && locationKey(l.asWritten) === group.key);
      const added: LocationMapping = knownPlace
        ? { asWritten: s.text, platformName: knownPlace.platformName, type: knownPlace.type, locatedIn: knownPlace.locatedIn, check: `A spelling the platform knows: it means "${knownPlace.platformName}"` }
        : sibling
          ? { asWritten: s.text, platformName: sibling.platformName, type: sibling.type, locatedIn: sibling.locatedIn, check: `New spelling of "${sibling.asWritten}": mapped the same way` }
          : { asWritten: s.text, platformName: spelling(s.text), type: guessLocationType(s.text), locatedIn: null, check: 'New location in the workbook: check its name, type and room' };
      locations.push(added);
      bySpelling.set(spelling(s.text), added);
      summary.locationsAdded++;
    }
  }
  if (analysis.items.some((i) => !i.location)) {
    const blank = bySpelling.get(NO_LOCATION);
    const note = `Items with no location go to "${TO_BE_PLACED}" until they are put on a shelf`;
    if (!blank) {
      locations.push({ asWritten: null, platformName: TO_BE_PLACED, type: 'STOREROOM', locatedIn: null, check: note });
      summary.locationsAdded++;
    } else if (!blank.platformName || (locationKey(blank.platformName) === locationKey(TO_BE_PLACED) && !blank.type)) {
      blank.platformName = blank.platformName || TO_BE_PLACED;
      blank.type = blank.type || 'STOREROOM';
      blank.check = joinChecks(blank.check, note);
      summary.locationsAdded++;
    }
  }

  const changed = summary.carried + summary.added + summary.unitsChanged + summary.removed + summary.locationsAdded;
  return changed === 0 ? null : { mapping: { items, locations }, summary, removedRows };
}
