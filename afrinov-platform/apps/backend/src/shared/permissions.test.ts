// Unit tests for the authorization permission map — ensures every role maps
// only to codes that exist in the PermissionCode enum (no typos).

import { describe, it, expect } from 'vitest';
import { ALL_PERMISSION_CODES, DIRECTOR_LEAVES, PermissionCode, RolePermissions } from '../shared/permissions.js';

// The Director holds all but DIRECTOR_LEAVES (ADR-092), tested on its own below; the lists of holders leave them out.
describe('RolePermissions', () => {
  it('allows only admins and store controllers to reverse inventory transactions', () => {
    const authorized = Object.entries(RolePermissions)
      .filter(([, permissions]) => permissions.includes(PermissionCode.ReverseInventoryTransaction))
      .map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(authorized).toEqual(['ADMIN', 'STORE_CONTROLLER']);
    expect(ALL_PERMISSION_CODES).not.toContain('update:inventory_transaction');
  });

  it('leaves the Data to check list to admins and store controllers (ADR-048)', () => {
    const authorized = Object.entries(RolePermissions)
      .filter(([, permissions]) => permissions.includes(PermissionCode.ManageDataExceptions))
      .map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(authorized).toEqual(['ADMIN', 'STORE_CONTROLLER']);
  });

  it('lets store controllers add and edit suppliers, as well as Procurement (ADR-018), but not Sales, who never asks them', () => {
    for (const code of [PermissionCode.CreateSupplier, PermissionCode.EditSupplier]) {
      const roles = Object.entries(RolePermissions).filter(([, p]) => p.includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
      expect(roles).toEqual(['ADMIN', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'STORE_CONTROLLER']);
    }
  });

  it('shows Sales prices only to Sales, the managers who oversee margin, and admins', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.ViewSalesRfq)).toEqual(['ADMIN', 'CEO', 'PROCUREMENT_MANAGER', 'SALES']);
    expect(holders(PermissionCode.ManageSalesRfq)).toEqual(['ADMIN', 'SALES']);
    expect(RolePermissions.SALES).not.toContain(PermissionCode.ViewPurchaseOrder);
  });

  it('leaves approving a Sales price to the Director, and the labour rates to the Workshop Manager', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.ApproveSalesRfq)).toEqual(['ADMIN']);
    expect(holders(PermissionCode.ManageLabourRates)).toEqual(['ADMIN', 'WORKSHOP_MANAGER']);
  });

  it('lets procurement add catalogue items from an order line, while editing them stays with the store', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.CreateMaterial)).toEqual(['ADMIN', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'STORE_CONTROLLER']);
    expect(holders(PermissionCode.EditMaterial)).toEqual(['ADMIN', 'STORE_CONTROLLER']);
  });

  it('splits ordering: the store controller orders Stores stock, Procurement buys for projects, and the Procurement Manager does both', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.OrderStoresStock)).toEqual(['ADMIN', 'PROCUREMENT_MANAGER', 'STORE_CONTROLLER']);
    for (const code of [PermissionCode.CreatePurchaseOrder, PermissionCode.SubmitPurchaseOrder, PermissionCode.CancelPurchaseOrder, PermissionCode.ClosePurchaseOrder]) {
      expect(holders(code)).toEqual(['ADMIN', 'PROCUREMENT', 'PROCUREMENT_MANAGER']);
    }
  });

  it("keeps project orders and RFQs from the store controller, who sees the store's own", () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.ViewPurchaseOrder)).toEqual(['ADMIN', 'APPROVER', 'CEO', 'PROCUREMENT', 'PROCUREMENT_MANAGER', 'PROJECT_MANAGER', 'WORKSHOP_MANAGER']);
  });

  it('leaves Quality Control Plans to the Quality Engineer, seen by the workshop and management (ADR-049)', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.ManageQuality)).toEqual(['ADMIN', 'QUALITY_ENGINEER']);
    expect(holders(PermissionCode.ViewQuality)).toEqual(['ADMIN', 'CEO', 'PROJECT_MANAGER', 'QUALITY_ENGINEER', 'WORKSHOP_MANAGER']);
    // Column A of the plan in force (ADR-050).
    expect(holders(PermissionCode.ContributeQuality)).toEqual(['ADMIN', 'WORKSHOP_MANAGER']);
    // Engineering's part of concessions and technical queries (ADR-051).
  });

  it('shows who is busy to the workshop and management, not HR, and gives a Supervisor nothing but sight (ADR-074)', () => {
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).filter((role) => role !== 'DIRECTOR').sort();
    expect(holders(PermissionCode.ViewWorkload)).toEqual(['ADMIN', 'CEO', 'PROJECT_MANAGER', 'SUPERVISOR', 'TIMEKEEPER', 'WORKSHOP_MANAGER']);
    expect(holders(PermissionCode.ViewTime)).toEqual(['ADMIN', 'CEO', 'HR', 'SUPERVISOR', 'TIMEKEEPER', 'WORKSHOP_MANAGER']);
    expect(RolePermissions.SUPERVISOR).toEqual([PermissionCode.ViewTime, PermissionCode.ViewWorkload]);
  });

  it("gives the Procurement Manager all of Procurement and sight of deliveries, but not the store's booking in (migration 122)", () => {
    const pm = RolePermissions.PROCUREMENT_MANAGER!;
    // Everything the buyer holds, but booking stock in.
    expect(RolePermissions.PROCUREMENT!.filter((c) => !pm.includes(c))).toEqual([PermissionCode.ReceiveInventory]);
    expect(pm).toEqual(expect.arrayContaining([PermissionCode.OrderStoresStock, PermissionCode.ViewGoodsReceipt, PermissionCode.ApprovePurchaseOrder, PermissionCode.ApproveStoresOrder]));
    for (const code of [PermissionCode.ReceiveInventory, PermissionCode.ReceivePurchaseOrder, PermissionCode.EditMaterial, PermissionCode.ManageSalesRfq]) expect(pm).not.toContain(code);
    // Exactly this, so nothing outside Procurement slips in.
    expect([...pm].sort()).toEqual([
      'approve:purchase_order', 'approve:stores_order', 'cancel:purchase_order', 'close:purchase_order', 'create:material',
      'create:purchase_order', 'create:supplier', 'edit:supplier', 'edit:unit_cost', 'manage:projects', 'order:stores_stock',
      'submit:purchase_order', 'view:goods_receipt', 'view:purchase_order', 'view:reports', 'view:sales_rfq',
    ]);
  });

  it("gives the Director every permission but Admin's own (ADR-092), Quality's work included (ADR-094)", () => {
    const missing = ALL_PERMISSION_CODES.filter((c) => !RolePermissions.DIRECTOR!.includes(c)).sort();
    expect(missing).toEqual([...DIRECTOR_LEAVES].sort());
    expect(missing).toEqual(['manage:settings', 'manage:users', 'view:audit_log']);
    // Every code the Director held before stays.
    for (const code of [PermissionCode.ApprovePurchaseOrder, PermissionCode.ApproveProjectIssue, PermissionCode.ApproveSalesRfq, PermissionCode.ApproveTime, PermissionCode.ViewQuality, PermissionCode.AcceptProjectBudget]) {
      expect(RolePermissions.DIRECTOR).toContain(code);
    }
  });

  it('gives the Project Manager sight across projects and no approval, and the Workshop Manager any schedule but no money or closing (ADR-093)', () => {
    expect(RolePermissions.PROJECT_MANAGER).toEqual([PermissionCode.ManageProjects, PermissionCode.ViewWorkload, PermissionCode.ViewPurchaseOrder, PermissionCode.ViewQuality, PermissionCode.ViewReports]);
    expect(RolePermissions.PROJECT_MANAGER!.filter((c) => c.startsWith('approve:') || c.startsWith('accept:'))).toEqual([]);
    const holders = (code: string) => Object.entries(RolePermissions).filter(([, p]) => (p as string[]).includes(code)).map(([role]) => role).sort();
    expect(holders(PermissionCode.ManageProjectSchedule)).toEqual(['ADMIN', 'DIRECTOR', 'WORKSHOP_MANAGER']);
    expect(RolePermissions.WORKSHOP_MANAGER).not.toEqual(expect.arrayContaining([PermissionCode.CloseProject]));
    expect(RolePermissions.WORKSHOP_MANAGER).not.toEqual(expect.arrayContaining([PermissionCode.ViewProjectBudget]));
  });

  it('only references known permission codes', () => {
    const valid = new Set<string>(ALL_PERMISSION_CODES);
    for (const [role, perms] of Object.entries(RolePermissions)) {
      for (const p of perms) {
        expect(valid.has(p), `${role} references unknown permission ${p}`).toBe(true);
      }
    }
  });

  it('ADMIN has every permission', () => {
    const adminPerms = new Set(RolePermissions.ADMIN!);
    for (const code of ALL_PERMISSION_CODES) {
      expect(adminPerms.has(code), `ADMIN missing ${code}`).toBe(true);
    }
  });

  it('every known role has at least one permission, but a client account, kept out by the client fence (ADR-061)', () => {
    // The client role is there, with nothing: taking it out would fail here, not pass unvisited.
    expect(RolePermissions.CLIENT).toEqual([]);
    for (const [role, perms] of Object.entries(RolePermissions)) {
      if (role === 'CLIENT') expect(perms).toEqual([]);
      else expect(perms.length, `${role} has no permissions`).toBeGreaterThan(0);
    }
  });

  it('VIEWER is read-only', () => {
    const writes = RolePermissions.VIEWER!.filter((p) => !p.startsWith('view:'));
    expect(writes, `VIEWER has write permissions: ${writes.join(', ')}`).toEqual([]);
  });

  it('PermissionCode values are unique', () => {
    const values = Object.values(PermissionCode);
    expect(new Set(values).size).toBe(values.length);
  });
});