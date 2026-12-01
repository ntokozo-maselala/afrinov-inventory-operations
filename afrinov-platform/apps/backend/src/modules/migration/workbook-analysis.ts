// Checks the workbook rows before anything is imported, and says what the
// import would load: one item per Main row, with its opening quantity and the
// unit price matched from the Summary sheet. Every doubt becomes a problem in
// the dry-run report; nothing is fixed silently.
//
//  - error:  the import cannot load the row as it stands.
//  - review: the import can load it with a default, but someone should check.
import type { MaterialCategory } from '@prisma/client';
import { CATEGORY_SHEETS, type MainRow, type SummaryRow, type WorkbookRead } from './workbook-reader.js';

export type ProblemCode =
  | 'MISSING_SHEET'
  | 'MISSING_NAME'
  | 'NOT_A_NUMBER'
  | 'DUPLICATE_ROW'
  | 'DUPLICATE_ROW_MERGED'
  | 'MISSING_PRODUCT_ID'
  | 'DUPLICATE_PRODUCT_ID'
  | 'PRODUCT_ID_IN_SEVERAL_CATEGORIES'
  | 'NAME_IN_SEVERAL_CATEGORIES'
  | 'NEGATIVE_STOCK'
  | 'STOCK_MISMATCH'
  | 'REQUIRED_STOCK_BLANK'
  | 'MISSING_UNIT_PRICE'
  | 'PRICE_CONFLICT'
  | 'BLANK_LOCATION'
  | 'LOCATION_SPELLINGS'
  | 'TOOL_COUNT_BLANK'
  | 'TOOL_CHECKED_OUT'
  | 'TOOL_ON_SEVERAL_ROWS'
  // Mapping file checks (see mapping.ts).
  | 'MAPPING_SHEET_MISSING'
  | 'MAPPING_HEADER_MISSING'
  | 'MAPPING_ROW_INVALID'
  | 'UNMAPPED_ITEM'
  | 'UNMAPPED_LOCATION'
  | 'MAPPING_LOCATION_INVALID'
  | 'SKU_CONFLICT'
  | 'UNUSED_MAPPING_ROW'
  | 'SKU_JOINS_DIFFERENT_NAMES'
  | 'RACK_WITHOUT_ROOM'
  | 'MAPPING_COLUMN_MISSING'
  | 'MAPPING_ROW_SUGGESTED'
  | 'ITEM_TO_BE_PLACED'
  // Whole units (see unit-check.ts; system audit H6).
  | 'PART_UNIT'
  | 'UNLISTED_UNIT'
  | 'PACK_ON_COUNTED_UNIT'
  // Projects, recipients and suppliers (see master-data.ts).
  | 'MASTER_DATA_INVALID'
  | 'MASTER_DATA_NOT_LISTED';

export const PROBLEM_TEXT: Record<ProblemCode, { severity: 'error' | 'review'; title: string; resolution: string }> = {
  MISSING_SHEET: { severity: 'error', title: 'Sheet not found', resolution: 'Use the right workbook, or check the sheet was not renamed.' },
  MISSING_NAME: { severity: 'error', title: 'Row has stock but no item name', resolution: 'Name the item or clear the row in the workbook.' },
  NOT_A_NUMBER: { severity: 'error', title: 'Text where a number should be', resolution: 'Correct the cell in the workbook.' },
  DUPLICATE_ROW: { severity: 'error', title: 'Same item and location on two rows', resolution: 'The rows hold different figures, so the import can\'t tell which is right: merge them in the workbook; otherwise the stock would be counted twice.' },
  DUPLICATE_ROW_MERGED: { severity: 'review', title: 'Repeated row counted once', resolution: 'Same item, place and figures on two rows: imported once, with both Product IDs kept. Delete the repeat in the workbook when convenient.' },
  MISSING_PRODUCT_ID: { severity: 'review', title: 'No Product ID', resolution: 'A new SKU is assigned; nothing to do unless the ID is known.' },
  DUPLICATE_PRODUCT_ID: { severity: 'review', title: 'Product ID used for different items', resolution: 'Each item gets its own new SKU; the old ID is kept for reference only.' },
  PRODUCT_ID_IN_SEVERAL_CATEGORIES: { severity: 'review', title: 'Product ID used in more than one category', resolution: 'Each item gets its own new SKU; the old ID is kept for reference only.' },
  NAME_IN_SEVERAL_CATEGORIES: { severity: 'review', title: 'Same item name in more than one category', resolution: 'The store decides which category owns the item.' },
  NEGATIVE_STOCK: { severity: 'review', title: 'Negative stock', resolution: 'Imported as 0; the go-live count sets the real quantity.' },
  STOCK_MISMATCH: { severity: 'review', title: 'Current Stock is not Brought Forward + IN - OUT', resolution: 'Current Stock is used; check the row.' },
  REQUIRED_STOCK_BLANK: { severity: 'review', title: 'Required Stock blank', resolution: 'Imported as 0; the store fills in the top movers first.' },
  MISSING_UNIT_PRICE: { severity: 'review', title: 'No unit price', resolution: 'Imported with no price; the buyer supplies it.' },
  PRICE_CONFLICT: { severity: 'review', title: 'Different prices for the same item', resolution: 'The price on the row with the same Product ID and location is used; the buyer confirms.' },
  BLANK_LOCATION: { severity: 'review', title: 'No location', resolution: 'Choose the location in the mapping file.' },
  LOCATION_SPELLINGS: { severity: 'review', title: 'One location spelt several ways', resolution: 'Map every spelling to one location in the mapping file.' },
  TOOL_COUNT_BLANK: { severity: 'review', title: 'Tool with no count', resolution: 'Imported with none owned. If the row is a heading rather than a tool (e.g. "Site tool box 001"), delete it in the workbook; otherwise give it a count.' },
  TOOL_ON_SEVERAL_ROWS: { severity: 'review', title: 'Same tool on several rows', resolution: 'Imported as separate tools, one per row (several grinders of one model, say). To make them one set, merge the rows in the workbook.' },
  TOOL_CHECKED_OUT: { severity: 'review', title: 'Tool checked out in the workbook', resolution: 'Imported as owned and in store. Record who has it once tool check-out is in the platform.' },
  PART_UNIT: { severity: 'error', title: 'Part of a unit on a counted item', resolution: 'In the mapping file, give the item a measured unit (m, kg, l) if it is measured, or correct the count in the workbook to a whole number.' },
  PACK_ON_COUNTED_UNIT: { severity: 'error', title: 'Pack on an item counted in whole units', resolution: 'A pack is so much of m, l or kg (a 5 l tin). In the mapping file, give the item a measured unit, or clear its Pack size and Pack label.' },
  UNLISTED_UNIT: { severity: 'error', title: 'Unit not on the list', resolution: 'In the mapping file, choose a unit on the list (Settings → Inventory → Units), such as each, pair, box, m or kg.' },
  MAPPING_SHEET_MISSING: { severity: 'error', title: 'Mapping file sheet missing', resolution: 'Delete the mapping file and run the dry run again to get a fresh one.' },
  MAPPING_HEADER_MISSING: { severity: 'error', title: 'Mapping file column missing, renamed or repeated', resolution: 'Put the column header back exactly as the dry run wrote it, once (the earlier copy of the file shows it); until then the rows on that sheet can\'t be read reliably.' },
  MAPPING_ROW_INVALID: { severity: 'error', title: 'Mapping row incomplete or wrong', resolution: 'Correct the row in the mapping file.' },
  UNMAPPED_ITEM: { severity: 'error', title: 'Workbook row not in the mapping file', resolution: 'Add a row for it on the Items sheet, copying the grey columns exactly.' },
  UNMAPPED_LOCATION: { severity: 'error', title: 'Location with no platform location', resolution: 'On the Locations sheet, fill in its platform location and type (add the row if it is missing).' },
  MAPPING_LOCATION_INVALID: { severity: 'error', title: 'Location type or room missing or wrong', resolution: 'On the Locations sheet, choose a type from the list; for Located in, name one room or area per place that is not a rack, not the place itself and not inside another room.' },
  SKU_CONFLICT: { severity: 'error', title: 'SKU given to rows that cannot be one item', resolution: 'Give the rows different SKUs, or fix the category, unit or duplicate row.' },
  UNUSED_MAPPING_ROW: { severity: 'review', title: 'Mapping row with no workbook row', resolution: 'Delete the row from the mapping file if the workbook row was merged or removed.' },
  SKU_JOINS_DIFFERENT_NAMES: { severity: 'review', title: 'One SKU joins different names or prices', resolution: 'Check these really are the same item.' },
  MAPPING_COLUMN_MISSING: { severity: 'review', title: 'Mapping file from an earlier version', resolution: 'Add the column named in the detail to that sheet, after the last column, with that exact header; or move mapping.xlsx aside, run the dry run for a fresh one and copy your changes across.' },
  RACK_WITHOUT_ROOM: { severity: 'review', title: 'Rack with no room', resolution: 'On the Locations sheet, fill in Located in with the room the rack stands in, or set it later on the Locations page.' },
  MAPPING_ROW_SUGGESTED: { severity: 'review', title: 'Mapping row added or changed for you', resolution: 'The Check column of the mapping file says why. If it is right, clear the Check cell; if not, correct the row.' },
  ITEM_TO_BE_PLACED: { severity: 'review', title: 'Item with no location', resolution: 'Imported to "To be placed". Move it to its shelf once it is found (a transfer on the Stock page).' },
  MASTER_DATA_INVALID: { severity: 'error', title: 'Project, recipient or supplier row incomplete or wrong', resolution: 'Correct the row in master-data.xlsx, or set Import to No.' },
  MASTER_DATA_NOT_LISTED: { severity: 'review', title: 'Project or name not in master-data.xlsx', resolution: 'Add a row for it if it should be imported.' },
};

/** Workbook problems a mapping file settles: new SKUs replace the old IDs, and spellings are mapped. */
export const RESOLVED_BY_MAPPING: ReadonlySet<ProblemCode> = new Set<ProblemCode>([
  'MISSING_PRODUCT_ID', 'DUPLICATE_PRODUCT_ID', 'PRODUCT_ID_IN_SEVERAL_CATEGORIES', 'BLANK_LOCATION', 'LOCATION_SPELLINGS',
]);

export interface Problem {
  code: ProblemCode;
  category?: MaterialCategory;
  sheet?: string;
  row?: number;
  productId?: string | null;
  name?: string | null;
  detail: string;
}

export interface PlannedItem {
  category: MaterialCategory;
  sheet: string;
  row: number;
  oldProductId: string | null;
  name: string;
  location: string | null;
  /** Opening quantity: Current Stock, never below zero. */
  quantity: number;
  requiredStock: number;
  unitPrice: number | null;
  /** Product IDs of identical repeated rows counted once with this one (see DUPLICATE_ROW_MERGED). */
  mergedProductIds?: string[];
  /** Those repeated rows, on the same sheet. */
  mergedRows?: number[];
}

export interface CategoryTotals {
  category: MaterialCategory;
  rows: number;
  quantity: number;
  /** Rand value excl. VAT of the planned items: quantity x unit price. */
  value: number;
  /** The total the workbook's Summary sheet shows at the top. */
  workbookTotal: number | null;
  /** The Summary sheet's Stock Value column added up over every item row. */
  workbookRowsTotal: number | null;
}

export interface LocationSpelling { key: string; spellings: Array<{ text: string; rows: number }> }

export interface Analysis {
  items: PlannedItem[];
  problems: Problem[];
  categories: CategoryTotals[];
  /** Every location as written, grouped where only case, spaces or punctuation differ. */
  locations: LocationSpelling[];
  /** Rows with a Product ID filled in ahead of time but no item and no stock. */
  unusedRows: number;
}

export const CATEGORY_LABEL: Record<MaterialCategory, string> = {
  CONSUMABLES: 'Consumables',
  FASTENERS_SLUGS_INSULATION: 'Fasteners, Slugs & Insulation',
  TOOLING_PPE_ELECTRICAL: 'Tooling, PPE & Electrical',
  PROJECT_MATERIAL: 'Project Material',
  TOOLS: 'Tools',
};
const labels = (cs: Iterable<MaterialCategory>) => [...cs].map((c) => CATEGORY_LABEL[c]).join(', ');

const nameKey = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** Ignores case, spaces and punctuation: "Stores (b1)" and "stores(B1)" are one location. */
export const locationKey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const round2 = (n: number) => Math.round(n * 100) / 100;

function where(r: MainRow | SummaryRow): Pick<Problem, 'category' | 'sheet' | 'row' | 'productId' | 'name'> {
  return { category: r.category, sheet: r.sheet, row: r.row, productId: r.productId, name: r.name };
}

function matchPrice(row: MainRow, summaries: SummaryRow[], problems: Problem[]): number | null {
  if (!row.name) return null;
  const sameName = summaries.filter((s) => s.category === row.category && s.name && nameKey(s.name) === nameKey(row.name!));
  const priced = sameName.filter((s) => s.unitPrice.value !== null);
  if (priced.length === 0) return null;
  const prices = [...new Set(priced.map((s) => s.unitPrice.value!))];
  // Best match first: same Product ID and location, then same Product ID, then name alone.
  const best = priced.find((s) => s.productId === row.productId && s.location === row.location)
    ?? priced.find((s) => s.productId === row.productId)
    ?? priced[0]!;
  if (prices.length > 1) {
    problems.push({ code: 'PRICE_CONFLICT', ...where(row), detail: `Prices found: ${prices.map((p) => `R${p}`).join(', ')}; using R${best.unitPrice.value}` });
  }
  return best.unitPrice.value;
}

export function analyseWorkbook(read: WorkbookRead): Analysis {
  const problems: Problem[] = [];
  const items: PlannedItem[] = [];
  // Each item's stock figures as the workbook holds them, to tell an identical
  // repeated row (counted once) from two rows that disagree (blocking).
  const figuresOf = new Map<PlannedItem, string>();
  let unusedRows = 0;

  for (const sheet of read.missingSheets) problems.push({ code: 'MISSING_SHEET', sheet, detail: `"${sheet}" is not in the workbook` });

  let unpricedTools = 0;
  for (const row of read.mainRows) {
    // The Tools register has no Product IDs or prices, and counts what is owned.
    const tool = row.category === 'TOOLS';
    if (!row.name) {
      const hasStock = [row.broughtForward, row.currentStock, row.in, row.out]
        .some((n) => (n.value !== null && n.value !== 0) || n.raw !== undefined);
      if (hasStock) problems.push({ code: 'MISSING_NAME', ...where(row), detail: `Current Stock ${row.currentStock.value ?? row.currentStock.raw ?? 'blank'}` });
      else unusedRows++;
      continue;
    }
    if (!row.productId && !tool) problems.push({ code: 'MISSING_PRODUCT_ID', ...where(row), detail: 'New SKU assigned' });
    if (!row.location) problems.push({ code: 'BLANK_LOCATION', ...where(row), detail: 'No location on the row' });

    const bad = (['broughtForward', 'currentStock', 'in', 'out', 'requiredStock'] as const)
      .filter((k) => row[k].raw !== undefined)
      .map((k) => `${k} "${row[k].raw}"`);
    if (bad.length > 0) problems.push({ code: 'NOT_A_NUMBER', ...where(row), detail: bad.join(', ') });

    const computed = row.broughtForward.value === null ? null
      : row.broughtForward.value + (row.in.value ?? 0) - (row.out.value ?? 0);
    const current = row.currentStock.value ?? computed ?? 0;
    if (row.currentStock.value !== null && computed !== null && Math.abs(row.currentStock.value - computed) > 1e-9) {
      problems.push({ code: 'STOCK_MISMATCH', ...where(row), detail: `Current Stock ${row.currentStock.value}, Brought Forward + IN - OUT = ${computed}` });
    }
    if (current < 0) problems.push({ code: 'NEGATIVE_STOCK', ...where(row), detail: `Current Stock ${current}` });
    if (row.requiredStock.value === null && row.requiredStock.raw === undefined) {
      problems.push(tool
        ? { code: 'TOOL_COUNT_BLANK', ...where(row), detail: 'No Required Tools; imported with none owned' }
        : { code: 'REQUIRED_STOCK_BLANK', ...where(row), detail: 'Imported as 0' });
    }
    // Tools Issued counts check-outs against Required Tools but forgets check-ins; out now is OUT - IN.
    const outNow = (row.out.value ?? 0) - (row.in.value ?? 0);
    if (tool && outNow > 0) problems.push({ code: 'TOOL_CHECKED_OUT', ...where(row), detail: `${outNow} checked out (OUT ${row.out.value ?? 0}, IN ${row.in.value ?? 0})` });

    const unitPrice = tool ? null : matchPrice(row, read.summaryRows, problems);
    if (tool) unpricedTools++;
    else if (unitPrice === null) problems.push({ code: 'MISSING_UNIT_PRICE', ...where(row), detail: 'No price on the Summary sheet for this item' });

    const item: PlannedItem = {
      category: row.category,
      sheet: row.sheet,
      row: row.row,
      oldProductId: row.productId,
      name: row.name,
      location: row.location,
      quantity: Math.max(0, current),
      requiredStock: row.requiredStock.value ?? 0,
      unitPrice,
    };
    items.push(item);
    // The row's stock and Required Stock. A price is not compared: two prices for
    // one item are a review everywhere else in the import (the first is used and
    // both are named), so they are here too, in the merge's own note.
    figuresOf.set(item, [row.broughtForward, row.currentStock, row.in, row.out, row.requiredStock].map((c) => c.value ?? c.raw ?? '').join('|'));
  }

  if (unpricedTools > 0) {
    problems.push({ code: 'MISSING_UNIT_PRICE', category: 'TOOLS', sheet: 'Tools Main', detail: `The Tools sheet has no prices: ${unpricedTools} tools are imported without one` });
  }

  // Same item and location twice in a category. Stock would be counted twice;
  // the Tools register, though, often lists each tool of one model on its own row.
  // A repeat with exactly the same figures is the same stock entered twice (the
  // workbook's IN and OUT add up issues by item name, so both rows show the same
  // movements): it is counted once, keeping its Product ID. Rows that disagree
  // still block, as nothing here can tell which one is right.
  const seenRow = new Map<string, PlannedItem>();
  const merged = new Set<PlannedItem>();
  for (const item of items) {
    const key = `${item.category}|${nameKey(item.name)}|${locationKey(item.location ?? '')}`;
    const first = seenRow.get(key);
    if (!first) {
      seenRow.set(key, item);
    } else if (item.category !== 'TOOLS' && figuresOf.get(item) === figuresOf.get(first)) {
      merged.add(item);
      first.mergedRows = [...(first.mergedRows ?? []), item.row];
      if (item.oldProductId && item.oldProductId !== first.oldProductId && !first.mergedProductIds?.includes(item.oldProductId)) {
        first.mergedProductIds = [...(first.mergedProductIds ?? []), item.oldProductId];
      }
      const ids = [...new Set([first.oldProductId, item.oldProductId].filter((x): x is string => !!x))];
      let prices = '';
      if (item.unitPrice !== null && item.unitPrice !== first.unitPrice) {
        if (first.unitPrice === null) {
          first.unitPrice = item.unitPrice;
          prices = `; row ${first.row} has no price, so this row's R${item.unitPrice} is used`;
        } else {
          prices = `; its price R${item.unitPrice} differs from R${first.unitPrice} on row ${first.row}, which is used: the buyer confirms`;
        }
      }
      problems.push({
        code: 'DUPLICATE_ROW_MERGED', category: item.category, sheet: item.sheet, row: item.row, productId: item.oldProductId, name: item.name,
        detail: `Same figures as row ${first.row}: counted once${ids.length > 1 ? `, Product IDs ${ids.join(' and ')} kept` : ''}${prices}`,
      });
    } else {
      problems.push({ code: item.category === 'TOOLS' ? 'TOOL_ON_SEVERAL_ROWS' : 'DUPLICATE_ROW', category: item.category, sheet: item.sheet, row: item.row, productId: item.oldProductId, name: item.name, detail: `Also on row ${first.row}` });
    }
  }
  if (merged.size > 0) {
    items.splice(0, items.length, ...items.filter((i) => !merged.has(i)));
    // The repeat's own notes (no price, Required Stock blank) are the first row's again.
    const mergedRows = new Set([...merged].map((i) => `${i.sheet}|${i.row}`));
    problems.splice(0, problems.length, ...problems.filter((p) => p.code === 'DUPLICATE_ROW_MERGED' || !mergedRows.has(`${p.sheet}|${p.row}`)));
  }

  // One Product ID used for different items in a category, or across categories.
  // A merged repeat's ID still counts, so a conflict it carries isn't hidden.
  const byId = new Map<string, PlannedItem[]>();
  for (const item of items) {
    for (const id of new Set([item.oldProductId, ...(item.mergedProductIds ?? [])])) {
      if (id) byId.set(id, [...(byId.get(id) ?? []), item]);
    }
  }
  for (const [id, group] of byId) {
    const categories = new Set(group.map((i) => i.category));
    for (const category of categories) {
      const inCategory = group.filter((i) => i.category === category);
      if (new Set(inCategory.map((i) => nameKey(i.name))).size > 1) {
        for (const i of inCategory) {
          problems.push({ code: 'DUPLICATE_PRODUCT_ID', category, sheet: i.sheet, row: i.row, productId: id, name: i.name, detail: `${id} is used for ${inCategory.length} rows` });
        }
      }
    }
    if (categories.size > 1) {
      problems.push({ code: 'PRODUCT_ID_IN_SEVERAL_CATEGORIES', productId: id, detail: `${id} appears in ${labels(categories)}` });
    }
  }

  // The same item name in more than one category.
  const byName = new Map<string, PlannedItem[]>();
  for (const item of items) byName.set(nameKey(item.name), [...(byName.get(nameKey(item.name)) ?? []), item]);
  for (const group of byName.values()) {
    const categories = [...new Set(group.map((i) => i.category))];
    if (categories.length > 1) {
      problems.push({ code: 'NAME_IN_SEVERAL_CATEGORIES', name: group[0]!.name, detail: `In ${labels(categories)}` });
    }
  }

  // Location spellings.
  const spellings = new Map<string, Map<string, number>>();
  for (const item of items) {
    if (!item.location) continue;
    const key = locationKey(item.location);
    const m = spellings.get(key) ?? new Map<string, number>();
    m.set(item.location, (m.get(item.location) ?? 0) + 1);
    spellings.set(key, m);
  }
  const locations: LocationSpelling[] = [...spellings]
    .map(([key, m]) => ({ key, spellings: [...m].map(([text, rows]) => ({ text, rows })).sort((a, b) => b.rows - a.rows) }))
    .sort((a, b) => a.key.localeCompare(b.key));
  for (const loc of locations) {
    if (loc.spellings.length > 1) {
      problems.push({ code: 'LOCATION_SPELLINGS', detail: loc.spellings.map((s) => `"${s.text}" (${s.rows})`).join(', ') });
    }
  }

  const categories: CategoryTotals[] = CATEGORY_SHEETS.map(({ category }) => {
    const mine = items.filter((i) => i.category === category);
    return {
      category,
      rows: mine.length,
      quantity: round2(mine.reduce((a, i) => a + i.quantity, 0)),
      value: round2(mine.reduce((a, i) => a + i.quantity * (i.unitPrice ?? 0), 0)),
      workbookTotal: read.summaryTotals[category] === undefined ? null : round2(read.summaryTotals[category]!),
      workbookRowsTotal: read.summaryRowTotals[category] === undefined ? null : round2(read.summaryRowTotals[category]!),
    };
  });

  return { items, problems, categories, locations, unusedRows };
}
