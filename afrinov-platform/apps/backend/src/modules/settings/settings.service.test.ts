// Settings service tests.
//
// Covers:
//   - default catalog is fully seeded
//   - validation rejects invalid types and out-of-range values
//   - setting one value writes an audit row
//   - setting many runs as a single transaction
//   - reset restores all defaults
//   - getValue falls back to the default when no row exists
import { describe, it, expect, beforeEach, vi } from 'vitest';

type SettingTypeLit = 'string' | 'number' | 'boolean' | 'enum';
type SettingCategoryLit = 'general' | 'inventory' | 'purchase_orders' | 'notifications' | 'users' | 'appearance' | 'security' | 'system' | 'data';

interface SettingRow {
  key: string;
  value: unknown;
  type: SettingTypeLit;
  category: SettingCategoryLit;
  description: string;
  isEditable: boolean;
  enumOptions: string[] | null;
  updatedAt: Date;
  updatedById: string | null;
}
interface AuditRow {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  createdAt: Date;
}

const db = {
  settings: new Map<string, SettingRow>(),
  audit: [] as AuditRow[],
  // Locations a setting may name, by id.
  locations: new Map<string, { active: boolean }>(),
  /** Locations held FOR SHARE, as raw queries. */
  sharedLocks: [] as string[],
  // Units of measure a setting may name, by code.
  units: new Map<string, { code: string; kind: 'COUNTED' | 'MEASURED'; active: boolean }>([
    ['each', { code: 'each', kind: 'COUNTED', active: true }],
  ]),
};

/** Settings that nothing read, retired on 11 Nov 2026 (migration 20260101000054). */
const RETIRED_UNREAD = [
  'general.systemDescription', 'general.dateFormat', 'general.timeFormat', 'general.defaultPageSize',
  'notifications.enableInAppNotifications', 'notifications.enableLowStockNotifications', 'notifications.enablePurchaseOrderNotifications',
];
let auditCounter = 0;
function nextAuditId(): string { auditCounter += 1; return `audit-${auditCounter}`; }

vi.mock('../../shared/db.js', () => ({ get prisma() { return makePrisma(); } }));

function makePrisma(): unknown {
  // Snapshot of all settings/audit; used to roll back on $transaction failure.
  let snapshot: { settings: Map<string, SettingRow>; audit: AuditRow[] } | null = null;
  return {
    location: {
      findUnique: async ({ where }: { where: { id: string } }) => db.locations.get(where.id) ?? null,
    },
    // The receiving location, held FOR SHARE while the setting names it (F19-2).
    $queryRaw: async (strings: TemplateStringsArray, id: string) => {
      db.sharedLocks.push(strings.join('?'));
      const l = db.locations.get(id);
      return l ? [{ active: l.active }] : [];
    },
    unitOfMeasure: {
      findUnique: async ({ where }: { where: { code: string } }) => db.units.get(where.code) ?? null,
    },
    setting: {
      findUnique: async ({ where }: { where: { key: string } }) => db.settings.get(where.key) ?? null,
      findMany: async ({ where }: { where?: { key?: { in: string[] }; category?: string } } = {}) => {
        let rows = Array.from(db.settings.values());
        if (where?.key?.in) rows = rows.filter((r) => where.key!.in.includes(r.key));
        if (where?.category) rows = rows.filter((r) => r.category === where.category);
        return rows;
      },
      deleteMany: async ({ where }: { where: { key: { notIn: string[] } } }) => {
        let count = 0;
        for (const key of Array.from(db.settings.keys())) {
          if (!where.key.notIn.includes(key)) { db.settings.delete(key); count += 1; }
        }
        return { count };
      },
      upsert: async ({ where, create }: { where: { key: string }; create: Omit<SettingRow, 'updatedAt' | 'updatedById'> }) => {
        const existing = db.settings.get(where.key);
        if (existing) return existing;
        const row: SettingRow = { ...create, updatedAt: new Date(), updatedById: null };
        db.settings.set(where.key, row);
        return row;
      },
      update: async ({ where, data }: { where: { key: string }; data: Partial<SettingRow> }) => {
        const existing = db.settings.get(where.key);
        if (!existing) throw new Error('not found');
        const next: SettingRow = { ...existing, ...data, updatedAt: new Date() };
        db.settings.set(where.key, next);
        return next;
      },
    },
    auditLogEntry: {
      create: async ({ data }: { data: Omit<AuditRow, 'id' | 'createdAt'> }) => {
        const row: AuditRow = { ...data, id: nextAuditId(), createdAt: new Date() };
        db.audit.push(row);
        return row;
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      // Take a snapshot so we can roll back on failure.
      snapshot = { settings: new Map(db.settings), audit: [...db.audit] };
      try {
        return await fn(makePrisma());
      } catch (err) {
        if (snapshot) {
          db.settings = new Map(snapshot.settings);
          db.audit = [...snapshot.audit];
        }
        throw err;
      } finally {
        snapshot = null;
      }
    },
  };
}

beforeEach(() => {
  db.settings.clear();
  db.sharedLocks.length = 0;
  db.audit.length = 0;
  auditCounter = 0;
});

describe('SettingsService', () => {
  it('prunes retired settings on repeated seeding without resetting saved catalog values', async () => {
    const { SettingsService, SETTING_CATALOG } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('general.companyName', 'Saved company', 'admin');
    const saved = { ...db.settings.get('general.companyName')! };
    const auditBefore = [...db.audit];
    const retiredKeys = ['inventory.enableNegativeStockPrevention', 'security.allowSelfRegistration', 'security.enableAuditLogging'];
    for (const key of retiredKeys) {
      db.settings.set(key, {
        key, value: true, type: 'boolean', category: key.startsWith('security.') ? 'security' : 'inventory',
        description: 'Retired', isEditable: true, enumOptions: null, updatedAt: new Date(), updatedById: null,
      });
    }
    for (const category of ['inventory', 'security'] as const) {
      const listed = await SettingsService.list({ category });
      expect(listed.length).toBeGreaterThan(0);
      expect(listed.every((row) => row.category === category && !retiredKeys.includes(row.key))).toBe(true);
    }
    for (const key of retiredKeys) {
      await expect(SettingsService.get(key)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    await SettingsService.ensureSeeded();
    await SettingsService.ensureSeeded();
    expect([...db.settings.keys()].sort()).toEqual(SETTING_CATALOG.map((def) => def.key).sort());
    expect(db.settings.get('general.companyName')).toEqual(saved);
    expect(db.audit).toEqual(auditBefore);
  });

  it('seeds every catalog key with its default', async () => {
    const { SettingsService, SETTING_CATALOG } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    expect(db.settings.size).toBe(SETTING_CATALOG.length);
    const company = db.settings.get('general.companyName');
    expect(company?.value).toBe('Afrinov');
    expect(db.settings.get('appearance.theme')?.value).toBe('light');
  });

  it('moves only the untouched legacy system default to light', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const appearance = db.settings.get('appearance.theme')!;
    db.settings.set(appearance.key, { ...appearance, value: 'system', updatedById: null });

    await SettingsService.ensureSeeded();

    expect(db.settings.get('appearance.theme')?.value).toBe('light');
  });

  it('preserves explicitly saved dark and system preferences during seeding', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const appearance = db.settings.get('appearance.theme')!;
    db.settings.set(appearance.key, { ...appearance, value: 'dark', updatedById: 'admin' });
    await SettingsService.ensureSeeded();
    expect(db.settings.get('appearance.theme')?.value).toBe('dark');

    db.settings.set(appearance.key, { ...appearance, value: 'system', updatedById: 'admin' });
    await SettingsService.ensureSeeded();
    expect(db.settings.get('appearance.theme')?.value).toBe('system');
  });

  it('deletes and hides settings that were retired from the catalog', async () => {
    const { SettingsService } = await import('./settings.service.js');
    const retired: SettingRow = {
      key: 'inventory.enableNegativeStockPrevention', value: false, type: 'boolean', category: 'inventory',
      description: 'Retired', isEditable: true, enumOptions: null, updatedAt: new Date(), updatedById: null,
    };
    db.settings.set(retired.key, retired);

    // Before the next seed the row still exists, but nothing exposes it.
    expect((await SettingsService.list()).map((s) => s.key)).not.toContain(retired.key);
    await expect(SettingsService.get(retired.key)).rejects.toThrow(/not found/);

    await SettingsService.ensureSeeded();
    expect(db.settings.has(retired.key)).toBe(false);
  });

  it('lists settings sorted by category+key', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const list = await SettingsService.list();
    // Prisma's enum sort uses the schema-defined ordinal, not alphabetical
    // string order. The catalog covers general, inventory, purchase_orders,
    // notifications, appearance, security. The first category returned is
    // 'general' (declared first in the schema).
    const cats = Array.from(new Set(list.map((l) => l.category)));
    expect(cats[0]).toBe('general');
    expect(cats).toContain('security');
    // Each returned row is in strictly non-decreasing category order.
    const ordinals = new Map<string, number>([
      ['general', 0], ['inventory', 1], ['purchase_orders', 2],
      ['notifications', 3], ['appearance', 4], ['security', 5], ['projects', 6],
    ]);
    const indices = list.map((l) => ordinals.get(l.category) ?? -1);
    for (let i = 1; i < indices.length; i++) {
      expect(indices[i]).toBeGreaterThanOrEqual(indices[i - 1]!);
    }
  });

  it('rejects a too-short company name on update', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('general.companyName', '', 'u-1')).rejects.toThrow(/at least/i);
  });

  // Project Material Through the Store Roadmap, Phase 4: where project deliveries are booked.
  it('takes an active location or blank for the project receiving location, nothing else', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const floor = '11111111-2222-4333-8444-555555555555';
    const shed = '11111111-2222-4333-8444-666666666666';
    db.locations.set(floor, { active: true });
    db.locations.set(shed, { active: false });
    expect(await SettingsService.getValue('inventory.projectReceivingLocationId')).toBe('');
    await expect(SettingsService.set('inventory.projectReceivingLocationId', 'Workshop floor', 'u-1')).rejects.toThrow(/Choose a location/);
    // Qodo, PR #146: a location that doesn't exist, or is no longer in use, is refused.
    await expect(SettingsService.set('inventory.projectReceivingLocationId', shed, 'u-1')).rejects.toThrow(/Choose an active location/);
    await expect(SettingsService.set('inventory.projectReceivingLocationId', '11111111-2222-4333-8444-777777777777', 'u-1')).rejects.toThrow(/Choose an active location/);
    await expect(SettingsService.setMany({ 'inventory.projectReceivingLocationId': shed }, 'u-1')).rejects.toThrow(/Choose an active location/);
    await expect(SettingsService.set('inventory.projectReceivingLocationId', floor, 'u-1')).resolves.toBeDefined();
    await expect(SettingsService.set('inventory.projectReceivingLocationId', '', 'u-1')).resolves.toBeDefined();
    // Held while it is named, so a delete or deactivation of it waits (F19-2).
    expect(db.sharedLocks.length).toBeGreaterThan(0);
    expect(db.sharedLocks.every((q) => q.includes('FROM locations') && q.includes('FOR SHARE'))).toBe(true);
  });

  it('rejects a non-numeric whole-number setting', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('inventory.toolOverdueDays', 'not-a-number', 'u-1')).rejects.toThrow(/number/i);
  });

  it('rejects an out-of-range whole-number setting', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('inventory.toolOverdueDays', 9999, 'u-1')).rejects.toThrow(/between/i);
  });

  // Settings that do nothing (requirements gap, 11 Nov 2026): each setting on
  // the page has an effect, or it isn't there. These had none and were retired.
  it('offers no setting that nothing reads', async () => {
    const { SETTING_CATALOG } = await import('./settings.service.js');
    const keys = SETTING_CATALOG.map((d) => d.key);
    for (const retired of RETIRED_UNREAD) expect(keys).not.toContain(retired);
    expect(SETTING_CATALOG.some((d) => d.category === 'notifications')).toBe(false);
  });

  it('says what the session timeout does, 12-hour limit included', async () => {
    const { getDefinition } = await import('./settings.service.js');
    const def = getDefinition('security.sessionTimeoutMinutes')!;
    expect(def.default).toBe(60);
    expect(def.description).toMatch(/without activity/i);
    expect(def.description).toMatch(/12 hours/);
  });

  // The unit a new material starts on: one on the list, never free text.
  describe('default unit of measure', () => {
    beforeEach(() => {
      db.units.clear();
      db.units.set('each', { code: 'each', kind: 'COUNTED', active: true });
      db.units.set('m', { code: 'm', kind: 'MEASURED', active: true });
      db.units.set('furlong', { code: 'furlong', kind: 'MEASURED', active: false });
    });

    it('defaults to each', async () => {
      const { SettingsService } = await import('./settings.service.js');
      expect(await SettingsService.getValue('inventory.defaultUnitOfMeasure')).toBe('each');
    });

    it('takes a unit on the list, stored under its listed code', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      expect((await SettingsService.set('inventory.defaultUnitOfMeasure', 'm', 'u-1')).value).toBe('m');
      // Any spelling of a listed unit is kept as its code, as on an item.
      expect((await SettingsService.set('inventory.defaultUnitOfMeasure', ' EA ', 'u-1')).value).toBe('each');
      const audit = db.audit.filter((a) => a.entityId === 'inventory.defaultUnitOfMeasure');
      expect((audit.at(-1)!.after as { value: string }).value).toBe('each');
    });

    it('refuses a unit not on the list, or no longer in use, through either write', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await expect(SettingsService.set('inventory.defaultUnitOfMeasure', 'bushel', 'u-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(SettingsService.set('inventory.defaultUnitOfMeasure', 'furlong', 'u-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(SettingsService.setMany({ 'inventory.defaultUnitOfMeasure': 'bushel' }, 'u-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(db.settings.get('inventory.defaultUnitOfMeasure')?.value).toBe('each');
    });

    it('says it is the unit a new material starts on', async () => {
      const { getDefinition } = await import('./settings.service.js');
      expect(getDefinition('inventory.defaultUnitOfMeasure')!.description).toMatch(/new material/i);
    });
  });

  it('rejects an unsupported enum value', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('general.defaultCurrency', 'AUD', 'u-1')).rejects.toThrow(/not supported/i);
  });

  it('rejects boolean written as a non-boolean string', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('inventory.enableStockAlerts', 'maybe', 'u-1')).rejects.toThrow(/true or false/i);
  });

  it('persists a valid update and writes an audit row', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const updated = await SettingsService.set('general.companyName', 'NewCo Holdings', 'u-1');
    expect(updated.value).toBe('NewCo Holdings');
    expect(updated.updatedById).toBe('u-1');
    const audit = db.audit.find((a) => a.entityId === 'general.companyName' && a.action === 'SETTING_UPDATE');
    expect(audit).toBeDefined();
    expect((audit!.before as { value: string }).value).toBe('Afrinov');
    expect((audit!.after as { value: string }).value).toBe('NewCo Holdings');
  });

  it('rejects an unknown key', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.set('does.not.exist', 'x', 'u-1')).rejects.toThrow(/not found/i);
  });

  it('setMany persists all updates in a single transaction', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const out = await SettingsService.setMany({
      'general.companyName': 'BatchCo',
      'inventory.enableStockAlerts': false,
    }, 'u-1');
    expect(out).toHaveLength(2);
    expect(db.settings.get('general.companyName')?.value).toBe('BatchCo');
    expect(db.settings.get('inventory.enableStockAlerts')?.value).toBe(false);
    expect(db.audit.filter((a) => a.action === 'SETTING_BULK_UPDATE')).toHaveLength(2);
  });

  it('setMany fails the whole transaction if any key is invalid', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await expect(SettingsService.setMany({
      'general.companyName': 'OK',
      'inventory.toolOverdueDays': -1,
    }, 'u-1')).rejects.toThrow();
    // company name must still be the seeded default because the txn rolled back
    expect(db.settings.get('general.companyName')?.value).toBe('Afrinov');
  });

  // System audit C10: one section, after a preview, never every setting at once.
  it('resetDefaults returns one section to its defaults, and only what differs', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    await SettingsService.set('general.companyName', 'Changed', 'u-1');
    await SettingsService.set('inventory.writeOffApprovalAbove', 5000, 'u-1');
    expect(await SettingsService.resetPreview('general')).toEqual([expect.objectContaining({ key: 'general.companyName', from: 'Changed', to: 'Afrinov' })]);
    await SettingsService.resetDefaults('u-1', 'general');
    expect(db.settings.get('general.companyName')?.value).toBe('Afrinov');
    // Another section is left as it is.
    expect(db.settings.get('inventory.writeOffApprovalAbove')?.value).toBe(5000);
    expect(db.audit.filter((a) => a.action === 'SETTING_RESET').map((a) => a.entityId)).toEqual(['general.companyName']);
    await expect(SettingsService.resetPreview('nothing' as never)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  // System audit C9: the two settings that remove the second person.
  it('needs a reason to switch off either two-person check, and keeps it in Activity', async () => {
    const { SettingsService, TWO_PERSON_SETTINGS, SWITCH_OFF_REASON } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    for (const key of TWO_PERSON_SETTINGS) {
      await expect(SettingsService.set(key, false, 'u-1')).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: SWITCH_OFF_REASON });
      await expect(SettingsService.setMany({ [key]: false }, 'u-1', '  ')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(db.settings.get(key)?.value).toBe(true);
      await SettingsService.set(key, false, 'u-1', 'Month-end rush, Thabo away');
      expect(db.audit.at(-1)).toMatchObject({ entityId: key, after: { value: false, reason: 'Month-end rush, Thabo away' } });
      // Switching it back on, or saving it off again, needs none.
      await SettingsService.setMany({ [key]: false }, 'u-1');
      await SettingsService.set(key, true, 'u-1');
    }
  });

  it('getValue returns the default when no row exists', async () => {
    const { SettingsService } = await import('./settings.service.js');
    expect(await SettingsService.getValue<string>('general.companyName')).toBe('Afrinov');
  });

  it('getValues returns a key->value map for the requested keys', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    const map = await SettingsService.getValues(['general.companyName', 'inventory.urgentBelowPercent', 'does.not.exist']);
    expect(map['general.companyName']).toBe('Afrinov');
    expect(map['inventory.urgentBelowPercent']).toBe(20);
    expect(map['does.not.exist']).toBeUndefined();
  });

  it('non-editable settings cannot be written', async () => {
    const { SettingsService } = await import('./settings.service.js');
    await SettingsService.ensureSeeded();
    // Force one catalog entry to be locked to exercise the editor guard.
    const { SETTING_CATALOG } = await import('./settings.service.js');
    const target = SETTING_CATALOG.find((d) => d.key === 'general.companyName')!;
    const orig = target.isEditable;
    (target as { isEditable?: boolean }).isEditable = false;
    try {
      await expect(SettingsService.set('general.companyName', 'X', 'u-1')).rejects.toThrow(/not editable/i);
    } finally {
      (target as { isEditable?: boolean }).isEditable = orig;
    }
  });

  describe('coerceAndValidate', () => {
    it('accepts boolean written as "true" string', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const result = await SettingsService.set('inventory.enableStockAlerts', 'true', 'u-1');
      expect(result.value).toBe(true);
    });

    it('accepts boolean written as "false" string', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const result = await SettingsService.set('inventory.enableStockAlerts', 'false', 'u-1');
      expect(result.value).toBe(false);
    });

    it('accepts number written as string', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const result = await SettingsService.set('inventory.toolOverdueDays', '50', 'u-1');
      expect(result.value).toBe(50);
    });

    it('coerces enum string and validates against options', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const result = await SettingsService.set('general.defaultCurrency', 'USD', 'u-1');
      expect(result.value).toBe('USD');
      expect(result.enumOptions).toEqual(expect.arrayContaining(['ZAR', 'USD', 'EUR', 'GBP']));
    });

    it('rejects invalid enum value for currency', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await expect(
        SettingsService.set('general.defaultCurrency', 'CAD', 'u-1'),
      ).rejects.toThrow(/not supported/i);
    });

    it('rejects string value for number setting', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await expect(
        SettingsService.set('security.sessionTimeoutMinutes', 'abc', 'u-1'),
      ).rejects.toThrow(/must be a number/i);
    });

    it('rejects non-boolean string for boolean setting', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await expect(
        SettingsService.set('inventory.enableStockAlerts', 'nope', 'u-1'),
      ).rejects.toThrow(/true or false/i);
    });

    it('rejects negative value for non-negative number setting', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await expect(
        SettingsService.set('inventory.urgentBelowPercent', -1, 'u-1'),
      ).rejects.toThrow(/at least 0/i);
    });
  });

  describe('list with category filter', () => {
    it('returns only settings in the given category', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const inventorySettings = await SettingsService.list({ category: 'inventory' });
      expect(inventorySettings.every((s) => s.category === 'inventory')).toBe(true);
      expect(inventorySettings.length).toBeGreaterThan(0);
    });

    it('returns all settings when no category filter', async () => {
      const { SettingsService, SETTING_CATALOG } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const all = await SettingsService.list();
      expect(all).toHaveLength(SETTING_CATALOG.length);
    });
  });

  describe('get', () => {
    it('returns a setting by key with full metadata', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      const s = await SettingsService.get('general.companyName');
      expect(s.key).toBe('general.companyName');
      expect(s.value).toBe('Afrinov');
      expect(s.type).toBe('string');
      expect(s.category).toBe('general');
      expect(s.isEditable).toBe(true);
    });

    it('throws NOT_FOUND when key does not exist in DB', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await expect(SettingsService.get('general.companyName')).rejects.toThrow(/not found/i);
    });
  });

  describe('resetDefaults', () => {
    it('writes an audit entry with reset=true marker', async () => {
      const { SettingsService } = await import('./settings.service.js');
      await SettingsService.ensureSeeded();
      await SettingsService.set('general.companyName', 'Changed', 'u-1');
      const result = await SettingsService.resetDefaults('u-1', 'general');
      expect(result.every((r) => r.value === 'Afrinov' || typeof r.value === 'boolean' || typeof r.value === 'number' || typeof r.value === 'string')).toBe(true);
      const resetAudit = db.audit.filter((a) => a.action === 'SETTING_RESET');
      expect(resetAudit.length).toBeGreaterThan(0);
    });
  });
});
