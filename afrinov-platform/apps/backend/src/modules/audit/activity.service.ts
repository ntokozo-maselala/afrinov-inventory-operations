// "Other activity" on the Movements page: the audit log's record of what was
// done at the shop besides stock movements (counts, catalogue and master-data
// changes, users, imports), each described in a plain sentence.
//
// Left out: stock counts (the stock-counts report has them), settings changes
// (Settings > Change history has them),
// purchase-order entries (procurement is out of scope) and entries that the
// Movements list already shows as ledger rows (stock receipts, returns and
// reversals), so nothing appears twice.
import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/db.js';
import { dayRange, pageCursor, parseCursor } from '../../shared/dates.js';

export const ACTIVITY_TYPES = [
  'Material', 'Location', 'Rack', 'Project', 'Recipient', 'Supplier', 'User', 'WorkbookImport',
] as const;

export interface ActivityFilter {
  from?: string;
  to?: string;
  /** One of ACTIVITY_TYPES; anything else selects nothing. */
  entityType?: string;
  actorId?: string;
  before?: string;
  limit?: number;
}

export interface ActivityRow {
  id: string;
  cursor: string;
  at: string;
  action: string;
  entityType: string;
  entityId: string;
  actorId: string | null;
  actorName: string;
  summary: string;
  /** Where in the app the record lives, when it has a page. */
  link: string | null;
}

type Json = Record<string, unknown>;
type Entry = { id: string; action: string; entityType: string; entityId: string; actorId: string | null; before: unknown; after: unknown; createdAt: Date };

export function activityWhere(filter: Omit<ActivityFilter, 'before' | 'limit'>): Prisma.AuditLogEntryWhereInput {
  const types: readonly string[] = ACTIVITY_TYPES;
  const where: Prisma.AuditLogEntryWhereInput = {
    entityType: filter.entityType ? (types.includes(filter.entityType) ? filter.entityType : '__none__') : { in: [...ACTIVITY_TYPES] },
  };
  const createdAt = dayRange(filter.from, filter.to);
  if (createdAt) where.createdAt = createdAt;
  if (filter.actorId) where.actorId = filter.actorId;
  return where;
}

const FIELD_LABEL: Record<string, string> = {
  name: 'name', description: 'description', unitOfMeasure: 'unit', requiredStock: 'required stock', unitCost: 'unit price',
  category: 'category', code: 'code', type: 'type', address: 'address', notes: 'notes', status: 'status', capacity: 'capacity',
  locationId: 'location', projectNumber: 'project', managerId: 'manager', startDate: 'start date', endDate: 'end date',
  contactPerson: 'contact person', contactPhone: 'contact phone', roles: 'roles',
};

/** The fields an edit changed, in words; activation and tracking use after issue are said separately. */
function changed(before: unknown, after: unknown): { fields: string[]; active?: boolean; trackUse?: boolean } {
  const b = (before ?? {}) as Json;
  const a = (after ?? {}) as Json;
  const fields: string[] = [];
  for (const key of Object.keys(FIELD_LABEL)) {
    if (key in a && JSON.stringify(a[key]) !== JSON.stringify(b[key])) fields.push(FIELD_LABEL[key]!);
  }
  const active = 'active' in a && a['active'] !== b['active'] ? Boolean(a['active']) : undefined;
  // An item's Track use after issue (ADR-026); an item saved before it existed counts as off.
  const trackUse = 'trackUse' in a && Boolean(a['trackUse']) !== Boolean(b['trackUse']) ? Boolean(a['trackUse']) : undefined;
  return { fields, active, trackUse };
}

function editSentence(noun: string, label: string, before: unknown, after: unknown): string {
  const { fields, active, trackUse } = changed(before, after);
  const parts = [
    active === undefined ? null : active ? 'reactivated it' : 'deactivated it',
    trackUse === undefined ? null : `switched ${trackUse ? 'on' : 'off'} tracking use after issue`,
    fields.length ? `changed ${fields.join(', ')}` : null,
  ].filter(Boolean);
  return `Edited ${noun} ${label}${parts.length ? `: ${parts.join('; ')}` : ''}`;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);

/** Racks are locations of type Rack now (Phase 3.2); the old Racks page is gone. */
const RACKS = '/locations?type=RACK';

/** A plain sentence for an entry, and where its record lives. `names` resolves ids the entry only refers to. */
export function describeActivity(e: Entry, names: Map<string, string>): { summary: string; link: string | null } {
  const a = (e.after ?? {}) as Json;
  const b = (e.before ?? {}) as Json;
  const known = (id: string) => names.get(id);
  switch (e.entityType) {
    case 'Material': {
      const label = [str(a['sku']) ?? str(b['sku']), str(a['name']) ?? str(b['name'])].filter(Boolean).join(' ') || 'an item';
      const link = `/materials/${e.entityId}`;
      if (e.action === 'CREATE') return { summary: `Added item ${label}`, link };
      if (e.action === 'UPDATE') return { summary: editSentence('item', label, e.before, e.after), link };
      if (e.action === 'ACTIVATE') return { summary: `Reactivated item ${label}`, link };
      if (e.action === 'DEACTIVATE') return { summary: `Deactivated item ${label}`, link };
      break;
    }
    case 'Location': {
      const label = str(a['name']) ?? str(b['name']) ?? known(e.entityId) ?? 'a location';
      if (e.action === 'CREATE') return { summary: `Added location ${label}`, link: '/locations' };
      if (e.action === 'UPDATE') return { summary: editSentence('location', label, e.before, e.after), link: '/locations' };
      if (e.action === 'ACTIVATE') return { summary: `Activated location ${label}`, link: '/locations' };
      if (e.action === 'DEACTIVATE') return { summary: `Deactivated location ${label}`, link: '/locations' };
      if (e.action === 'DELETE') return { summary: `Deleted location ${label}`, link: null };
      break;
    }
    case 'Rack': {
      const label = [str(a['code']) ?? str(b['code']), str(a['name']) ?? str(b['name'])].filter(Boolean).join(' ') || known(e.entityId) || 'a rack';
      if (e.action === 'CREATE') return { summary: `Added rack ${label}`, link: RACKS };
      if (e.action === 'UPDATE') return { summary: editSentence('rack', label, e.before, e.after), link: RACKS };
      if (e.action === 'ARCHIVE') return { summary: `Archived rack ${label}`, link: RACKS };
      // Racks to locations (Phase 3.1): the entry carries the rack's whole record, so it names itself.
      if (e.action === 'MOVE_TO_LOCATION') return { summary: `Rack ${label} became location ${str(a['locationName']) ?? 'a location'}`, link: '/locations' };
      if (e.action === 'DISCARD') return { summary: `Discarded rack ${label}`, link: null };
      break;
    }
    case 'Project': {
      const label = [e.entityId, str(a['name']) ?? str(b['name'])].filter(Boolean).join(' ');
      if (e.action === 'CREATE') return { summary: `Added project ${label}`, link: '/projects' };
      if (e.action === 'UPDATE') return { summary: editSentence('project', label, e.before, e.after), link: '/projects' };
      if (e.action === 'ARCHIVE') return { summary: `Cancelled project ${label}`, link: '/projects' };
      // A closed project reopened, with its reason (F23-5).
      if (e.action === 'REOPEN') return { summary: `Reopened project ${label}${str(a['reason']) ? `: ${a['reason']}` : ''}`, link: '/projects' };
      break;
    }
    case 'Recipient': {
      const label = str(a['name']) ?? str(b['name']) ?? 'a recipient';
      const type = str(a['type'])?.toLowerCase();
      if (e.action === 'CREATE') return { summary: `Added recipient ${label}${type ? ` (${type})` : ''}`, link: '/recipients' };
      if (e.action === 'UPDATE') return { summary: editSentence('recipient', label, e.before, e.after), link: '/recipients' };
      // Counter PINs (ADR-034). The PIN itself is never in the log.
      if (e.action === 'PIN_SET') return { summary: `Set a counter PIN for ${label}`, link: '/recipients' };
      if (e.action === 'PIN_RESET') return { summary: `Reset ${label}'s counter PIN${str(a['reason']) ? `: ${a['reason']}` : ''}`, link: '/recipients' };
      if (e.action === 'PIN_UNLOCK') return { summary: `Unlocked ${label}'s counter PIN`, link: '/recipients' };
      if (e.action === 'PIN_LOCKED') return { summary: `${label}'s counter PIN locked after ${Number(a['pinFailedTries'] ?? 0)} wrong tries`, link: '/recipients' };
      break;
    }
    case 'Supplier':
      if (e.action === 'CREATE') return { summary: `Added supplier ${str(a['name']) ?? ''}`.trim(), link: `/suppliers/${e.entityId}` };
      break;
    case 'User': {
      const label = str(a['name']) ?? str(b['name']) ?? 'a user';
      const roles = Array.isArray(a['roles']) ? (a['roles'] as string[]).map((r) => r.toLowerCase().replace(/_/g, ' ')).join(', ') : '';
      if (e.action === 'CREATE') return { summary: `Added user ${label}${str(a['email']) ? ` (${a['email']})` : ''}${roles ? ` as ${roles}` : ''}`, link: null };
      if (e.action === 'UPDATE') return { summary: editSentence('user', label, e.before, e.after), link: null };
      break;
    }
    case 'WorkbookImport':
      return {
        summary: `Imported opening balances${str(a['sourceFile']) ? ` from ${a['sourceFile']}` : ''}: ${Number(a['materials'] ?? 0)} items, ${Number(a['balances'] ?? 0)} balances${str(a['openingDate']) ? ` as at ${a['openingDate']}` : ''}`,
        link: null,
      };
  }
  // An action this list has no sentence for yet still shows, in plain terms.
  return { summary: `${e.action.charAt(0)}${e.action.slice(1).toLowerCase().replace(/_/g, ' ')} ${e.entityType} ${e.entityId}`, link: null };
}

export const ActivityService = {
  async list(filter: ActivityFilter): Promise<ActivityRow[]> {
    const base = activityWhere(filter);
    let where = base;
    if (filter.before) {
      const { at, id } = parseCursor(filter.before);
      where = { AND: [base, { OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id } }] }] };
    }
    const entries = await prisma.auditLogEntry.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: Math.min(filter.limit ?? 100, 500),
    });

    // Names the sentences need but the entries only refer to by id.
    const userIds = new Set(entries.map((e) => e.actorId).filter((id): id is string => !!id));
    const locationIds = new Set<string>();
    const rackIds = new Set<string>();
    for (const e of entries) {
      if (e.entityType === 'Location' && (e.action === 'ACTIVATE' || e.action === 'DEACTIVATE')) locationIds.add(e.entityId);
      if (e.entityType === 'Rack' && e.action === 'ARCHIVE') rackIds.add(e.entityId);
    }
    // An "Archived rack" entry records only its status. Its name comes from the
    // rack's own entries in the audit log (when it was added or changed, or
    // the record racks to locations wrote), not the Rack table, which goes:
    // only the latest such entry per rack, read in one query.
    const [users, locations, rackEntries] = await Promise.all([
      userIds.size ? prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: { id: true, name: true } }) : [],
      locationIds.size ? prisma.location.findMany({ where: { id: { in: [...locationIds] } }, select: { id: true, name: true } }) : [],
      rackIds.size
        ? prisma.$queryRaw<Array<{ entityId: string; before: unknown; after: unknown }>>`
          SELECT DISTINCT ON (entity_id) entity_id AS "entityId", before, after
          FROM audit_log_entries
          WHERE entity_type = 'Rack' AND entity_id = ANY(${[...rackIds]}) AND action <> 'ARCHIVE'
          ORDER BY entity_id, created_at DESC, id DESC`
        : [],
    ]);
    const names = new Map<string, string>(locations.map((l) => [l.id, l.name] as [string, string]));
    for (const r of rackEntries) {
      const a = (r.after ?? {}) as Json;
      const b = (r.before ?? {}) as Json;
      const label = [str(a['code']) ?? str(b['code']), str(a['name']) ?? str(b['name'])].filter(Boolean).join(' ');
      if (label) names.set(r.entityId, label);
    }
    const userName = new Map(users.map((u) => [u.id, u.name]));

    return entries.map((e) => ({
      id: e.id,
      cursor: pageCursor(e.createdAt, e.id),
      at: e.createdAt.toISOString(),
      action: e.action,
      entityType: e.entityType,
      entityId: e.entityId,
      actorId: e.actorId,
      actorName: e.actorId ? userName.get(e.actorId) ?? 'Unknown user' : 'System',
      ...describeActivity(e, names),
    }));
  },

  /** Everyone with an entry in the activity list, for the "by" filter. Names only. */
  async actors(): Promise<Array<{ id: string; name: string }>> {
    const ids = await prisma.auditLogEntry.findMany({
      where: { entityType: { in: [...ACTIVITY_TYPES] }, actorId: { not: null } },
      distinct: ['actorId'],
      select: { actorId: true },
    });
    const users = await prisma.user.findMany({ where: { id: { in: ids.map((r) => r.actorId!) } }, select: { id: true, name: true } });
    return users.sort((a, b) => a.name.localeCompare(b.name));
  },
};
