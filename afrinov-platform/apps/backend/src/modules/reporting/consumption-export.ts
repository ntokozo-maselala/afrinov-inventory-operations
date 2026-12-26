// The consumption report as Excel, laid out like the workbook's Stock Report
// sheets ("Used Stock Inventory": item, quantity used, value excl. VAT), with
// the period, the project, and a sheet by project the workbook never had.
import ExcelJS from 'exceljs';
import type { ConsumptionReport } from './consumption.service.js';
import { saWallClock } from '../../shared/dates.js';

const CATEGORY_LABEL: Record<string, string> = {
  CONSUMABLES: 'Consumables',
  FASTENERS_SLUGS_INSULATION: 'Fasteners, Slugs & Insulation',
  TOOLING_PPE_ELECTRICAL: 'Tooling, PPE & Electrical',
  PROJECT_MATERIAL: 'Project Material',
  TOOLS: 'Tools',
};
const ORDER = Object.keys(CATEGORY_LABEL);
/** A category's name as people read it, for the scope line (F14-8). */
export const categoryLabel = (c: string): string => CATEGORY_LABEL[c] ?? c;
/**
 * A name made safe for a file name. Split, not trimmed with a regex: an end anchor
 * on a run of hyphens is slow on long input. Accents are dropped (Zoë is zoe), and
 * letters with no plain spelling are kept as their code points, so two names in
 * another script don't come out the same.
 */
const slug = (s: string) => {
  const plain = s.normalize('NFKD').replace(/\p{M}/gu, '');
  const ascii = plain.split(/[^A-Za-z0-9]+/).filter(Boolean).join('-');
  const other = [...plain].filter((c) => c > '\x7f' && /[\p{L}\p{N}]/u.test(c)).map((c) => c.codePointAt(0)!.toString(16)).join('').slice(0, 32);
  return [ascii, other && `u${other}`].filter(Boolean).join('-');
};
/** What a subtotal leaves out for want of a price (F14-3). */
const withoutPrice = (n?: number) => (n ? ` (+${n} without a price)` : '');
const QTY = '#,##0.####';
const MONEY = '#,##0.00';

/** The file's name says the selection: project, who it was issued to and category, then the period (F14-6). */
export function consumptionFilename(r: Pick<ConsumptionReport, 'from' | 'to'>, projectNumber?: string, more: { recipient?: string; category?: string } = {}): string {
  // The project number keeps its case; the person and category are written in lower case.
  const parts = [
    projectNumber ? slug(projectNumber) : '',
    more.recipient ? slug(more.recipient).toLowerCase() : '',
    more.category ? slug(categoryLabel(more.category)).toLowerCase() : '',
  ].filter(Boolean).map((p) => `-${p}`).join('');
  return `afrinov-consumption${parts}-${r.from}-to-${r.to}.xlsx`;
}

export async function buildConsumptionXlsx(r: ConsumptionReport, meta: { currency: string; scope: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Afrinov IMS';

  // ── By item ───────────────────────────────────────────────────────────
  const ws = wb.addWorksheet('By item', { views: [{ state: 'frozen', ySplit: 4 }] });
  ws.columns = [
    { key: 'sku', width: 16 }, { key: 'name', width: 44 }, { key: 'unit', width: 8 },
    { key: 'issued', width: 11 }, { key: 'returned', width: 11 }, { key: 'used', width: 11 },
    { key: 'price', width: 14 }, { key: 'value', width: 16 },
  ];
  ws.getCell('A1').value = `Stock used, ${r.from} to ${r.to}`;
  ws.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FFE3001B' } };
  ws.getCell('A2').value = `${meta.scope}. Used = issued − returned; reversed issues and returns are left out. `
    + `Value = used × unit cost, excl. VAT, ${meta.currency}; a closed month at the cost kept when it was closed.`
    + (r.total.negative > 0 ? ' A negative Used means more came back than went out in the period: returned from issues before it.' : '');
  ws.getCell('A2').font = { italic: true, color: { argb: 'FF555555' } };
  const header = ws.getRow(4);
  header.values = ['Code', 'Item', 'Unit', 'Issued', 'Returned', 'Used', `Unit price (${meta.currency})`, `Value (${meta.currency})`];
  header.font = { bold: true };
  header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } }; });

  const categories = [...new Set(r.items.map((i) => i.category))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  for (const category of categories) {
    const group = r.items.filter((i) => i.category === category);
    ws.addRow([`${CATEGORY_LABEL[category] ?? category} (${group.length})`]).font = { bold: true, size: 12 };
    for (const i of group) {
      // Several costs when a closed month kept another one (F14-1).
      const price = i.unitCostMin !== undefined && i.unitCostMax !== undefined ? `${i.unitCostMin.toFixed(2)}–${i.unitCostMax.toFixed(2)}` : i.unitCost;
      const row = ws.addRow({ sku: i.sku, name: i.name, unit: i.unitOfMeasure, issued: i.issued, returned: i.returned, used: i.used, price, value: i.value });
      for (const k of ['issued', 'returned', 'used']) row.getCell(k).numFmt = QTY;
      row.getCell('price').numFmt = MONEY;
      row.getCell('value').numFmt = MONEY;
    }
    const cat = r.byCategory.find((c) => c.category === category);
    const sub = ws.addRow({ name: `Subtotal ${CATEGORY_LABEL[category] ?? category}${withoutPrice(cat?.unpriced)}`, value: cat?.value ?? 0 });
    sub.font = { bold: true };
    sub.getCell('value').numFmt = MONEY;
    ws.addRow([]);
  }
  if (r.items.length === 0) {
    ws.addRow(['Nothing was issued in this period.']);
  } else {
    const total = ws.addRow({ name: `Total stock used (${r.total.items} item${r.total.items === 1 ? '' : 's'} with use)`, value: r.total.value });
    total.font = { bold: true, size: 12 };
    total.getCell('value').numFmt = MONEY;
    if (r.total.unpriced > 0) ws.addRow({ name: `${r.total.unpriced} item${r.total.unpriced === 1 ? ' has' : 's have'} no unit price and ${r.total.unpriced === 1 ? 'is' : 'are'} not in the total.` });
  }

  // ── By project ────────────────────────────────────────────────────────
  const wp = wb.addWorksheet('By project');
  wp.columns = [{ key: 'project', width: 18 }, { key: 'name', width: 40 }, { key: 'items', width: 10 }, { key: 'value', width: 16 }, { key: 'unpriced', width: 18 }];
  wp.getCell('A1').value = `Stock used by project, ${r.from} to ${r.to}`;
  wp.getCell('A1').font = { bold: true, size: 14 };
  const ph = wp.getRow(3);
  ph.values = ['Project', 'Name', 'Items', `Value (${meta.currency})`, 'Without a price'];
  ph.font = { bold: true };
  for (const p of r.byProject) {
    const row = wp.addRow({ project: p.projectNumber ?? 'No project', name: p.projectName ?? '', items: p.items, value: p.value, unpriced: p.unpriced || null });
    row.getCell('value').numFmt = MONEY;
  }
  const pt = wp.addRow({ name: 'Total', value: r.total.value, unpriced: r.total.unpriced || null });
  pt.font = { bold: true };
  pt.getCell('value').numFmt = MONEY;

  // ── By recipient (the workbook's Consumable Box, added up) ────────────
  const wr = wb.addWorksheet('By recipient');
  wr.columns = [
    { key: 'name', width: 30 }, { key: 'type', width: 12 }, { key: 'issues', width: 10 }, { key: 'items', width: 10 }, { key: 'value', width: 16 },
    { key: 'usedUp', width: 10 }, { key: 'broken', width: 10 }, { key: 'stillOut', width: 10 }, { key: 'unpriced', width: 18 },
  ];
  wr.getCell('A1').value = `Stock issued by recipient, ${r.from} to ${r.to}`;
  wr.getCell('A1').font = { bold: true, size: 14 };
  const rh = wr.getRow(3);
  rh.values = ['Issued to', 'Type', 'Issues', 'Items', `Value (${meta.currency})`, 'Used up', 'Broken', 'Still out', 'Without a price'];
  rh.font = { bold: true };
  for (const x of r.byRecipient) {
    const row = wr.addRow({
      name: x.name ?? 'Not recorded', type: x.type ? x.type.charAt(0) + x.type.slice(1).toLowerCase() : '', issues: x.issues, items: x.items, value: x.value,
      usedUp: x.usedUp, broken: x.broken, stillOut: x.stillOut, unpriced: x.unpriced || null,
    });
    row.getCell('value').numFmt = MONEY;
    for (const k of ['usedUp', 'broken', 'stillOut']) row.getCell(k).numFmt = QTY;
  }
  const rt = wr.addRow({ name: 'Total', value: r.total.value, unpriced: r.total.unpriced || null });
  rt.font = { bold: true };
  rt.getCell('value').numFmt = MONEY;
  wr.addRow([]);
  wr.addRow(['Used up, broken and still out count items that track use after issue, as of when this was downloaded.']).font = { italic: true, color: { argb: 'FF555555' } };

  // ── One recipient's issues and returns ─────────────────────────────────
  if (r.lines) {
    const wl = wb.addWorksheet('Issues');
    wl.columns = [
      { key: 'date', width: 18 }, { key: 'kind', width: 9 }, { key: 'sku', width: 16 }, { key: 'name', width: 40 }, { key: 'qty', width: 10 }, { key: 'unit', width: 8 },
      { key: 'project', width: 14 }, { key: 'by', width: 20 }, { key: 'usedUp', width: 10 }, { key: 'broken', width: 10 }, { key: 'stillOut', width: 10 },
    ];
    wl.getCell('A1').value = `Issued to ${r.byRecipient[0]?.name ?? 'the recipient'}, ${r.from} to ${r.to}`;
    wl.getCell('A1').font = { bold: true, size: 14 };
    const lh = wl.getRow(3);
    lh.values = ['Date', 'Issue/Return', 'Code', 'Item', 'Quantity', 'Unit', 'Project', 'Issued by', 'Used up', 'Broken', 'Still out'];
    lh.font = { bold: true };
    for (const l of r.lines) {
      const row = wl.addRow({
        date: saWallClock(new Date(l.postedAt)), kind: l.type === 'ISSUE' ? 'Issue' : l.type === 'RETURN' ? 'Return' : 'Correction', sku: l.sku, name: l.name, qty: l.quantity, unit: l.unitOfMeasure,
        project: l.projectNumber ?? '', by: l.issuedBy, usedUp: l.usedUp, broken: l.broken, stillOut: l.stillOut,
      });
      row.getCell('date').numFmt = 'yyyy-mm-dd hh:mm';
      for (const k of ['qty', 'usedUp', 'broken', 'stillOut']) row.getCell(k).numFmt = QTY;
    }
  }

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
