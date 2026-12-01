// The Data to check list (ADR-048): every default the workbook import applied
// because it could not know better, kept until someone confirms it was right
// or puts it right. Rows are only added, by the import; here their status
// changes from OPEN to CONFIRMED or FIXED, once, with who, when and a note.
import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { Errors } from '../../shared/errors.js';
import { saDayOf } from '../../shared/dates.js';
import { PROBLEM_TEXT, type ProblemCode } from '../migration/workbook-analysis.js';

export const DATA_EXCEPTION_STATUSES = ['OPEN', 'CONFIRMED', 'FIXED'] as const;
export type DataExceptionStatus = (typeof DATA_EXCEPTION_STATUSES)[number];
/** How an open one is closed: the default was right, or it has been put right. */
export const DATA_EXCEPTION_CLOSINGS = ['CONFIRMED', 'FIXED'] as const;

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
  /** One status (OPEN unless asked), one kind or all, grouped by kind and in workbook order. */
  async list(filter: { status?: DataExceptionStatus; kind?: string; limit?: number }) {
    const rows = await prisma.dataException.findMany({
      where: { status: filter.status ?? 'OPEN', ...(filter.kind ? { kind: filter.kind } : {}) },
      include,
      orderBy: [{ kind: 'asc' }, { sheet: 'asc' }, { row: 'asc' }, { id: 'asc' }],
      take: filter.limit ?? 500,
    });
    return rows.map(view);
  },

  /** How many there are in each status, and the open ones by kind: for the page's filters and the Dashboard. */
  async summary() {
    const byStatus = await prisma.dataException.groupBy({ by: ['status'], _count: { _all: true } });
    const openByKind = await prisma.dataException.groupBy({ by: ['kind'], where: { status: 'OPEN' }, _count: { _all: true }, orderBy: { kind: 'asc' } });
    const count = (s: DataExceptionStatus) => byStatus.find((b) => b.status === s)?._count._all ?? 0;
    return {
      open: count('OPEN'),
      confirmed: count('CONFIRMED'),
      fixed: count('FIXED'),
      openByKind: openByKind.map((k) => ({ kind: k.kind, title: wordsFor(k.kind).title, open: k._count._all })),
    };
  },

  /**
   * Closes an open one, once: CONFIRMED (the default was right) or FIXED (put
   * right). A second close, or one racing it, finds it closed and is refused,
   * so what the first person said stands.
   */
  async resolve(id: string, input: { status: (typeof DATA_EXCEPTION_CLOSINGS)[number]; note?: string }, actorId: string) {
    const note = input.note?.trim() || null;
    return prisma.$transaction(async (tx) => {
      const before = await tx.dataException.findUnique({ where: { id }, include });
      if (!before) throw Errors.notFound('Data exception');
      const closed = await tx.dataException.updateMany({
        where: { id, status: 'OPEN' },
        data: { status: input.status, resolvedAt: new Date(), resolvedById: actorId, resolutionNote: note },
      });
      if (closed.count === 0) {
        const current = await tx.dataException.findUniqueOrThrow({ where: { id }, include });
        const who = current.resolvedBy?.name ?? 'someone';
        // The day as the store reads it (ADR-041), not the UTC one.
        const when = current.resolvedAt ? saDayOf(current.resolvedAt) : '';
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
