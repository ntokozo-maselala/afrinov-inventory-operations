import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/db.js', () => ({ prisma: {} }));
const { pdfText } = await import('../../test-support/pdf-text.js');
const { checkedItems, itemOf, indexNumber, printIndex, itemsHashOf, initialAndSurname, unplacedKinds } = await import('./data-pack-index.service.js');

const base = [
  { name: 'Index', fixed: 'INDEX' as const },
  { name: 'QCP – Quality Control Plan', fixed: 'QCP' as const },
  { name: 'Drawings', defaultSection: 'DRAWING' as const },
  { name: 'Pickle and passivate' },
  { name: 'Concession Report', defaultKinds: ['CONCESSION', 'NCR'] },
];

describe('checkedItems', () => {
  it('keeps the Index and QCP items applicable, and gives each item a key', () => {
    const items = checkedItems([{ ...base[0]!, applicable: false }, ...base.slice(1)]);
    expect(items[0]).toMatchObject({ fixed: 'INDEX', applicable: true });
    expect(checkedItems([base[0]!, { ...base[1]!, applicable: false }, ...base.slice(2)])[1]).toMatchObject({ fixed: 'QCP', applicable: true });
    expect(items.every((i) => i.key.length > 0)).toBe(true);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it('refuses an index without its Index or QCP item, or with either twice', () => {
    expect(() => checkedItems(base.slice(1))).toThrow(/the Index as an item once/);
    expect(() => checkedItems([...base, { name: 'QCP again', fixed: 'QCP' }])).toThrow(/Quality Control Plan as an item once/);
  });

  it('refuses a blank item and a section or form defaulting to two items', () => {
    expect(() => checkedItems([...base, { name: '  ' }])).toThrow(/needs a description/);
    expect(() => checkedItems([...base, { name: 'GA drawings', defaultSection: 'DRAWING' }])).toThrow(/section is the default of one item/);
    expect(() => checkedItems([...base, { name: 'NCRs', defaultKinds: ['NCR'] }])).toThrow(/kind of form is the default of one item/);
  });
});

describe('itemOf', () => {
  const items = checkedItems(base);
  const pickle = items.find((i) => i.name === 'Pickle and passivate')!;

  it('puts a record under the item it was filed under, else the one its section or kind defaults to', () => {
    expect(itemOf(items, { kind: 'DOCUMENT', section: 'DRAWING', indexItemKey: null })?.name).toBe('Drawings');
    expect(itemOf(items, { kind: 'DOCUMENT', section: 'OTHER', indexItemKey: pickle.key })?.name).toBe('Pickle and passivate');
    expect(itemOf(items, { kind: 'NCR', section: null, indexItemKey: null })?.name).toBe('Concession Report');
  });

  it('leaves out a record no item takes, and never files one under the Index or QCP', () => {
    expect(itemOf(items, { kind: 'DOCUMENT', section: 'PICTURE', indexItemKey: null })).toBeNull();
    expect(itemOf(items, { kind: 'COC', section: null, indexItemKey: null })).toBeNull();
    expect(itemOf(items, { kind: 'DOCUMENT', section: 'DRAWING', indexItemKey: items[0]!.key })?.name).toBe('Drawings');
  });
});

describe('signed off in the system (ADR-071)', () => {
  it('keeps a SHA-256 of the items, the same however their keys are ordered', () => {
    const items = checkedItems(base);
    const reordered = items.map((i) => Object.fromEntries(Object.entries(i).reverse()));
    expect(itemsHashOf(items)).toMatch(/^[0-9a-f]{64}$/);
    expect(itemsHashOf(reordered)).toBe(itemsHashOf(items));
    expect(itemsHashOf(items.map((i, n) => (n === 3 ? { ...i, applicable: false } : i)))).not.toBe(itemsHashOf(items));
  });

  it('prints each signer as the paper has them, initial and surname', () => {
    expect(initialAndSurname('Peter Mahlangu')).toBe('P. Mahlangu');
    expect(initialAndSurname('  sizwe   thabo Dlamini ')).toBe('S. Dlamini');
    expect(initialAndSurname('Admin')).toBe('Admin');
  });

  it('prints Afrinov Quality\'s sign-off in the approval block, still on one page, and no Workshop row (ADR-077)', async () => {
    const pdf = await printIndex({
      number: 'AFRI-02A-1404-06-05-01', revision: 1, projectNumber: 'AFRI-1404', description: 'Hot Air Distribution Outlet Manifold', orderNumber: '4500606170', items: checkedItems(base),
      // A Workshop sign-off given under ADR-071 isn't printed.
      approvals: { WORKSHOP: { name: 'P. Mahlangu', date: '28/11/2026' }, QUALITY: { name: 'S. Dlamini', date: '27/11/2026' } },
    });
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
    const text = pdfText(pdf);
    for (const s of ['Afrinov Quality', 'S. Dlamini', '27/11/2026', 'by Afrinov Quality']) expect(text).toContain(s);
    for (const s of ['Afrinov Workshop', 'P. Mahlangu']) expect(text).not.toContain(s);
  });
});

describe('the printed index', () => {
  it('is numbered for the job and prints as a PDF', async () => {
    expect(indexNumber('AFRI-1404')).toBe('AFRI-02A-1404-06-05-01');
    const pdf = await printIndex({ number: 'AFRI-02A-1404-06-05-01', revision: 0, projectNumber: 'AFRI-1404', description: 'Hot Air Distribution Outlet Manifold', orderNumber: '4500606170', items: checkedItems(base) });
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // One page, as the paper index: the footer at the foot of the page starts no second one.
    const { PDFDocument } = await import('pdf-lib');
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(1);
  });
});

describe('unplacedKinds (ADR-082)', () => {
  it('names the kinds of form no applicable item takes', () => {
    const items = checkedItems([
      { name: 'Index', fixed: 'INDEX' }, { name: 'QCP', fixed: 'QCP' },
      { name: 'Certificates', defaultKinds: ['COC'] },
      { name: 'Queries', defaultKinds: ['NCR', 'CONCESSION', 'TECHNICAL_QUERY'], applicable: false },
      // An inspection report, a pressure test and a flow test also go with the section they fall back to.
      { name: 'Reports', defaultSection: 'INSPECTION' }, { name: 'Tests', defaultSection: 'TEST' },
    ]);
    expect(unplacedKinds(items)).toEqual(['NCR', 'CONCESSION', 'TECHNICAL_QUERY']);
    expect(unplacedKinds(items.filter((i) => i.name !== 'Tests'))).toEqual(['NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'CYLINDER_TEST', 'FLOW_TEST']);
  });

  it("names a kind whose own item is not applicable, though the section it would fall back to is", () => {
    const items = checkedItems([
      { name: 'Index', fixed: 'INDEX' }, { name: 'QCP', fixed: 'QCP' },
      { name: 'Everything else', defaultKinds: ['COC', 'NCR', 'CONCESSION', 'TECHNICAL_QUERY'] },
      { name: 'Pressure tests', defaultKinds: ['CYLINDER_TEST'], applicable: false },
      { name: 'Reports', defaultSection: 'INSPECTION', defaultKinds: ['INSPECTION_REPORT'] }, { name: 'Tests', defaultSection: 'TEST' },
    ]);
    // The pack places a pressure test under its own item, not applicable, so it is left out.
    expect(unplacedKinds(items)).toEqual(['CYLINDER_TEST']);
  });
});
