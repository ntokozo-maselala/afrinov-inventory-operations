// Where records go in a data pack index (ADR-053, ADR-082), as the server reads it
// (itemOf and unplacedKinds in data-pack-index.service.ts), so the index editor
// shows, as items change, what is filed under each and what would be left out.

export interface PlacingItem { key?: string | null; fixed: string | null; applicable?: boolean; defaultSection: string | null; defaultKinds: string[] }
export interface PlacingRecord { id: string; number: string; title: string; kind: string; status: string; section: string | null; indexItemKey?: string | null; /** How many files it has, as listed. */ files?: number }

/** The forms an item takes by kind, in the order the editor offers them. */
export const FORM_KINDS = [
  { value: 'NCR', label: 'NCRs' }, { value: 'CONCESSION', label: 'Concessions' },
  { value: 'TECHNICAL_QUERY', label: 'Technical queries' }, { value: 'COC', label: 'COCs' },
  { value: 'INSPECTION_REPORT', label: 'Inspection reports' }, { value: 'CYLINDER_TEST', label: 'Pressure tests' }, { value: 'FLOW_TEST', label: 'Flow tests' },
] as const;
export const KIND_LABEL: Record<string, string> = Object.fromEntries(FORM_KINDS.map((k) => [k.value, k.label]));

/** In the pack unless withdrawn, rejected, a concession still waiting, or a request for inspection (a working record). */
export const inPack = (r: Pick<PlacingRecord, 'kind' | 'status'>) =>
  r.kind !== 'INSPECTION_REQUEST' && r.status !== 'WITHDRAWN' && r.status !== 'REJECTED' && !(r.kind === 'CONCESSION' && r.status !== 'APPROVED');

/** The item a record goes under: the one it was filed under, else the one its section or kind defaults to. */
export function itemOf<T extends PlacingItem>(items: T[], r: Pick<PlacingRecord, 'kind' | 'section' | 'indexItemKey'>): T | null {
  if (r.indexItemKey) {
    const chosen = items.find((i) => i.key === r.indexItemKey && !i.fixed);
    if (chosen) return chosen;
  }
  if (r.kind === 'DOCUMENT') return items.find((i) => !i.fixed && i.defaultSection === r.section) ?? null;
  const byKind = items.find((i) => !i.fixed && i.defaultKinds.includes(r.kind));
  if (!byKind && r.kind === 'INSPECTION_REPORT') return items.find((i) => !i.fixed && i.defaultSection === 'INSPECTION') ?? null;
  if (!byKind && (r.kind === 'CYLINDER_TEST' || r.kind === 'FLOW_TEST')) return items.find((i) => !i.fixed && i.defaultSection === 'TEST') ?? null;
  return byKind ?? null;
}

/** The records in the pack under each item, by its place in the list; an item not applicable holds none. */
export function placeRecords<T extends PlacingItem>(items: T[], records: PlacingRecord[]): Map<T, PlacingRecord[]> {
  const placed = new Map<T, PlacingRecord[]>(items.map((i) => [i, []]));
  for (const r of records.filter(inPack)) {
    const item = itemOf(items, r);
    if (item && item.applicable !== false) placed.get(item)!.push(r);
  }
  return placed;
}

/** The kinds of form no applicable item takes: a record of one would be left out of the pack. */
export function unplacedKinds(items: PlacingItem[]): string[] {
  // Read as placeRecords places them: a kind whose own item is not applicable is left out, whatever else would take it.
  return FORM_KINDS.map((k) => k.value).filter((k) => {
    const item = itemOf(items, { kind: k, section: null, indexItemKey: null });
    return !item || item.applicable === false;
  });
}

/** "COCs and Pressure tests": the kinds named in a sentence. */
export const kindsInWords = (kinds: string[]) => {
  const names = kinds.map((k) => KIND_LABEL[k] ?? k);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
};
