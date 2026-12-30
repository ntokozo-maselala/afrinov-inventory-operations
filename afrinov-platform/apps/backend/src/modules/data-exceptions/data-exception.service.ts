// The Data to check list (ADR-048): every default the workbook import applied
// because it could not know better, kept until someone confirms it was right
// or puts it right. Rows are only added, by the import; here their status
// changes from OPEN to CONFIRMED or FIXED, once, with who, when and a note.
// The store controller and Admin see every kind; whoever sets unit costs sees
// the price kinds alone (F22-2), passed in as the reader's scope.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { dayText, saDayOf } from '../../shared/dates.js';
import { PROBLEM_TEXT, type ProblemCode } from '../migration/workbook-analysis.js';
import { DATA_EXCEPTION_ORDER } from '../migration/data-exceptions.js';

export const DATA_EXCEPTION_STATUSES = ['OPEN', 'CONFIRMED', 'FIXED'] as const;
export type DataExceptionStatus = (typeof DATA_EXCEPTION_STATUSES)[number];
/** How an open one is closed: the default was right, or it has been put right. */
export const DATA_EXCEPTION_CLOSINGS = ['CONFIRMED', 'FIXED'] as const;

/** The kinds a reader may see and close: every kind (null), or only these. */
export type DataExceptionScope = readonly string[] | null;

const inScope = (scope: DataExceptionScope, kind: string) => scope === null || scope.includes(kind);

/**
 * The kinds to read, in the order to work through them (F22-1): the list's
 * order, then any kind an older import kept that is no longer on it, by code.
 */
function kindsInOrder(scope: DataExceptionScope, present: readonly string[]): string[] {
  const listed = DATA_EXCEPTION_ORDER.filter((k) => inScope(scope, k));
  const older = present.filter((k) => !(DATA_EXCEPTION_ORDER as readonly string[]).includes(k) && inScope(scope, k)).sort();
  return [...listed, ...older];
}

const include = {
  material: { select: { id: true, sku: true, name: true, active: true } },
  location: { select: { id: true, name: true, active: true } },
  resolvedBy: { select: { id: true, name: true } },
} satisfies Prisma.DataExceptionInclude;

type Row = Prisma.DataExceptionGetPayload<{ include: typeof include }>;

/** The words the dry run used for the kind: what was found, and what to do about it. */
function wordsFor(kind: string): { title: string; resolution: string } {
  const text = PROBLEM_TEXT[kind as ProblemCode];
  return text ? { title: text.title, resolution: text.resolution } : { title: kind, resolution: '' };
}

function view(r: Row) {
  return {
    id: r.id,
    kind: r.kind,
    ...wordsFor(r.kind),
    status: r.status as DataExceptionStatus,
    detail: r.detail,
    sheet: r.sheet,
    row: r.row,
    productId: r.productId,
    itemName: r.itemName,
    material: r.material,
    location: r.location,
    createdAt: r.createdAt,
    resolvedAt: r.resolvedAt,
    resolvedBy: r.resolvedBy,
    resolutionNote: r.resolutionNote,
  };
}

export type DataExceptionView = ReturnType<typeof view>;

export const DataExceptionService = {
  /**
   * One status (OPEN unless asked), one kind or all the reader may see,
   * grouped by kind in the order to work through them, each kind in workbook
   * order. Kind by kind, so the limit keeps the first kinds whole.
   */
  async list(filter: { status?: DataExceptionStatus; kind?: string; limit?: number }, scope: DataExceptionScope = null) {
    const status = filter.status ?? 'OPEN';
    const take = filter.limit ?? 500;
    let kinds: string[];
    if (filter.kind) kinds = inScope(scope, filter.kind) ? [filter.kind] : [];
    else {
      const present = await prisma.dataException.groupBy({ by: ['kind'], where: { status }, orderBy: { kind: 'asc' } });
      const held = new Set(present.map((p) => p.kind));
      kinds = kindsInOrder(scope, [...held]).filter((k) => held.has(k));
    }
    const rows: Row[] = [];
    for (const kind of kinds) {
      if (rows.length >= take) break;
      rows.push(...await prisma.dataException.findMany({
        where: { status, kind },
        include,
        orderBy: [{ sheet: 'asc' }, { row: 'asc' }, { id: 'asc' }],
        take: take - rows.length,
      }));
    }
    return rows.map(view);
  },

  /**
   * How many there are in each status, and of each kind in each status, of the
   * kinds the reader may see: for the page's filters and the Dashboard. Every
   * kind kept is listed, in order, even with none, so the page knows a kind
   * from a mistyped link (F22-6) and offers Kind on every view (F22-7).
   */
  async summary(scope: DataExceptionScope = null) {
    const grouped = await prisma.dataException.groupBy({ by: ['kind', 'status'], _count: { _all: true }, orderBy: [{ kind: 'asc' }, { status: 'asc' }] });
    const seen = grouped.filter((g) => inScope(scope, g.kind));
    const countOf = (kind: string | null, status: DataExceptionStatus) => seen
      .filter((g) => (kind === null || g.kind === kind) && g.status === status)
      .reduce((n, g) => n + g._count._all, 0);
    const kinds = kindsInOrder(scope, [...new Set(seen.map((g) => g.kind))]).map((kind) => ({
      kind,
      title: wordsFor(kind).title,
      open: countOf(kind, 'OPEN'),
      confirmed: countOf(kind, 'CONFIRMED'),
      fixed: countOf(kind, 'FIXED'),
    }));
    return {
      open: countOf(null, 'OPEN'),
      confirmed: countOf(null, 'CONFIRMED'),
      fixed: countOf(null, 'FIXED'),
      kinds,
      openByKind: kinds.filter((k) => k.open > 0).map((k) => ({ kind: k.kind, title: k.title, open: k.open })),
    };
  },

  /**
   * Closes an open one, once: CONFIRMED (the default was right) or FIXED (put
   * right). A second close, or one racing it, finds it closed and is refused,
   * so what the first person said stands.
   */
  async resolve(id: string, input: { status: (typeof DATA_EXCEPTION_CLOSINGS)[number]; note?: string }, actorId: string, scope: DataExceptionScope = null) {
    const note = input.note?.trim() || null;
    return prisma.$transaction(async (tx) => {
      const before = await tx.dataException.findUnique({ where: { id }, include });
      // One the reader may not see is not there, as on the list.
      if (!before || !inScope(scope, before.kind)) throw Errors.notFound('Data exception');
      const closed = await tx.dataException.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: input.status, resolvedAt: new Date(), resolvedById: actorId, resolutionNote: note },
      });
      if (closed.count === 0) {
        const current = await tx.dataException.findUniqueOrThrow({ where: { id }, include });
        const who = current.resolvedBy?.name ?? 'someone';
        // The day as the store reads it (ADR-041), written as the app writes dates (F22-5).
        const when = current.resolvedAt ? dayText(saDayOf(current.resolvedAt)) : '';
        throw Errors.invalidState(`Already ${current.status === 'FIXED' ? 'marked fixed' : 'confirmed'} by ${who}${when ? ` on ${when}` : ''}.`, { status: current.status });
      }
      const after = await tx.dataException.findUniqueOrThrow({ where: { id }, include });
      await tx.auditLogEntry.create({
        data: {
          actorId,
          action: 'UPDATE',
          entityType: 'DataException',
          entityId: id,
          before: { status: before.status } as Prisma.InputJsonValue,
          after: { status: after.status, resolutionNote: note } as Prisma.InputJsonValue,
        },
      });
      return view(after);
    });
  },
};
