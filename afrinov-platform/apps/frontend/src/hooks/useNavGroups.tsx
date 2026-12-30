import { Icon } from '../components/Icon';
import type { ReactNode } from 'react';
import { isClientOnly, usePermissions } from './usePermissions';
import { useAuth } from '../auth';
import { PROCUREMENT_ENABLED } from '../config/features';

export interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  icon: ReactNode;
  badge?: ReactNode;
  permissions?: string[];
  children?: NavItem[];
  exact?: boolean;
  /** Pages under `to` that have their own entry, so this one isn't highlighted there too. */
  excludes?: string[];
}

/** Whether a menu entry is the page being shown. */
export function isNavItemActive(item: Pick<NavItem, 'to' | 'end' | 'exact' | 'excludes'>, pathname: string): boolean {
  if (item.exact || item.end) return pathname === item.to;
  if (item.excludes?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  // Whole path segments only: /stock/issue is lit on /stock/issue/... but not on
  // /stock/issue-approvals, a page of its own (ADR-043).
  return pathname === item.to || pathname.startsWith(item.to.endsWith('/') ? item.to : `${item.to}/`);
}

/** The menu with a badge on the entry for `to`, as from `useIssuesWaiting` (F05-4); unchanged without one. */
export function withBadge(groups: NavGroup[], to: string, badge: ReactNode | undefined): NavGroup[] {
  if (badge === undefined || badge === null) return groups;
  return groups.map((g) => ({ ...g, items: g.items.map((i) => (i.to === to ? { ...i, badge } : i)) }));
}

export interface NavGroup {
  title: string;
  items: NavItem[];
  permissions?: string[];
  /** Shown as a header with no entries yet: kept although its list is empty. */
  placeholder?: boolean;
}

export function useNavGroups(): NavGroup[] {
  const { hasPermission } = usePermissions();
  // A client's person sees only the plans of their projects (ADR-061): Quality Control, nothing else.
  const clientOnly = isClientOnly(useAuth().user?.roles);

  // In the order the work happens: the store counter first, then reports,
  // then the lists the counter work draws on. Actions show only to the roles
  // the server lets do them (see PERMISSION_ROLES), and the stock lists and
  // reports only to those who may read them (reports:view): HR and Supervisor
  // don't, so they never open a page that can only say no.
  const allGroups: NavGroup[] = [
    {
      title: 'Overview',
      items: [
        { to: '/', label: 'Dashboard', end: true, icon: <Icon.Home />, permissions: ['reports:view'] },
      ],
    },
    {
      title: 'Store',
      items: [
        // `end`: Stock is not also lit on /stock/issue and the other action pages below it.
        { to: '/stock', label: 'Stock', end: true, icon: <Icon.Box />, permissions: ['reports:view'] },
        { to: '/stock/issue', label: 'Issue stock', icon: <Icon.ArrowRight />, permissions: ['inventory:issue'] },
        // With procurement on, a delivery is always against one of the store's orders.
        { to: '/stock/receive', label: 'Receive stock', icon: <Icon.ArrowDown />, permissions: PROCUREMENT_ENABLED ? ['inventory:receive', 'orders:receive'] : ['inventory:receive'] },
        { to: '/stock/return', label: 'Return stock', icon: <Icon.Arrows />, permissions: ['inventory:return'] },
        { to: '/stock/count', label: 'Count stock', icon: <Icon.Check />, permissions: ['inventory:count'] },
        // Adjustments over the write-off limit, waiting for someone other than whoever asked.
        { to: '/stock/write-offs', label: 'Write-offs to approve', icon: <Icon.Warning />, permissions: ['writeoffs:view'] },
        // Project material waiting for the Workshop Manager before it is issued (ADR-043).
        { to: '/stock/issue-approvals', label: 'Issues to approve', icon: <Icon.Check />, permissions: ['issues:view'] },
        // The storeman orders stock for the shelf; Procurement buys for projects.
        ...(PROCUREMENT_ENABLED ? [{ to: '/stock/orders', label: 'Order stock', icon: <Icon.Cart />, permissions: ['stores:view'] }] : []),
        { to: '/tools', label: 'Tools', icon: <Icon.Wrench />, permissions: ['reports:view'] },
      ],
    },
    {
      title: 'Reports',
      items: [
        { to: '/reports/stock-status', label: 'Stock status', icon: <Icon.Warning />, permissions: ['reports:view'] },
        { to: '/reports/consumption', label: 'Stock used', icon: <Icon.Cash />, permissions: ['reports:view'] },
        { to: '/reports/stock-report', label: 'Stock report', icon: <Icon.Doc />, permissions: ['reports:view'] },
        // Buyers' quotes against the orders placed: for whoever sees purchase orders, as the RFQs it links to (F16-2).
        ...(PROCUREMENT_ENABLED ? [{ to: '/reports/procurement-savings', label: 'Procurement savings', icon: <Icon.Cash />, permissions: ['orders:view'] }] : []),
        // The history of every movement, as reports with downloads; mistakes are reversed from here.
        { to: '/movements', label: 'Movements', icon: <Icon.Activity />, permissions: ['reports:view'] },
      ],
    },
    {
      // The lists the store's work draws on.
      title: 'Operations',
      items: [
        // The catalogue shows every item's stock and unit cost: for whoever sees stock (F18-2).
        { to: '/materials', label: 'Materials', icon: <Icon.Layers />, permissions: ['reports:view'] },
        { to: '/locations', label: 'Locations', icon: <Icon.Map /> },
        { to: '/recipients', label: 'Recipients', icon: <Icon.Users /> },
        { to: '/suppliers', label: 'Suppliers', icon: <Icon.Truck /> },
        // What the workbook import took a default for (ADR-048); the buyer sees the prices (F22-2).
        { to: '/data-to-check', label: 'Data to check', icon: <Icon.Check />, permissions: ['dataChecks:view'] },
      ],
    },
    {
      // The jobs the business wins and works on for its clients.
      title: 'Sales',
      items: [
        { to: '/projects', label: 'Projects', icon: <Icon.Tag />, excludes: ['/projects/board', '/projects/control'] },
        // Every open job, most at risk first, and each user's own steps (ADR-032).
        { to: '/projects/board', label: 'Project board', icon: <Icon.Chart /> },
        // Every open job's hours and, for those who may see them, budget and forecast (ADR-060).
        { to: '/projects/control', label: 'Project control', icon: <Icon.Activity /> },
        // What a job is priced at gives away its margin, so buyers and the store don't see it.
        ...(PROCUREMENT_ENABLED ? [{ to: '/sales-rfqs', label: 'Sales RFQ', icon: <Icon.Doc />, permissions: ['sales:view'] }] : []),
      ],
    },
    {
      // The workshop: its people's days, their load, and the rates their hours are priced at.
      title: 'Production',
      items: [
        // Everyone's own work for the day, from the plan (ADR-073).
        { to: '/job-cards', label: 'Job cards', icon: <Icon.Doc /> },
        { to: '/capacity', label: 'Capacity', icon: <Icon.Chart />, permissions: ['capacity:view'] },
        // The hourly selling rates Sales prices labour at; the Workshop Manager keeps them.
        ...(PROCUREMENT_ENABLED ? [{ to: '/labour-rates', label: 'Labour rates', icon: <Icon.Cash />, permissions: ['labourRates:view'] }] : []),
      ],
      placeholder: true,
    },
    {
      // Quality control of the workshop's work (ADR-049). Shown to Quality, the
      // workshop and management; a project's own manager opens its plan from the project.
      title: 'Quality',
      items: [
        { to: '/quality', label: 'Quality Control', icon: <Icon.Check />, permissions: ['quality:view'], excludes: ['/quality/waiting'] },
        // What waits on the signed-in person: plans to approve or sent back (ADR-055), and records for the Quality Engineer (ADR-051). Plans are signed on paper (ADR-056).
        { to: '/quality/waiting', label: 'Approvals', icon: <Icon.Warning />, permissions: ['quality:waiting'] },
      ],
    },
    ...(PROCUREMENT_ENABLED ? [{
      title: 'Procurement',
      // In the order the work goes: ask for prices, raise the order, then follow it.
      items: [
        // Buyers ask suppliers for prices before ordering; approvers and the store don't.
        { to: '/rfqs', label: 'RFQ', icon: <Icon.Doc />, permissions: ['procurement:manage'] },
        { to: '/purchase-orders/new', label: 'New purchase order', icon: <Icon.Plus />, permissions: ['procurement:manage'] },
        // Highlighted on an order's page too, but not on the new-order page, which has its own entry.
        { to: '/purchase-orders', label: 'Purchase orders', icon: <Icon.Cart />, permissions: ['orders:view'], excludes: ['/purchase-orders/new'] },
      ],
    }] : []),
    {
      title: 'Account',
      items: [
        { to: '/settings', label: 'Settings', icon: <Icon.Settings /> },
      ],
    },
  ];

  function filterItems(items: NavItem[]): NavItem[] {
    return items
      .filter((item) => {
        if (clientOnly && item.to !== '/quality') return false;
        if (item.permissions && item.permissions.length > 0) {
          return item.permissions.every((p) => hasPermission(p));
        }
        return true;
      })
      .map((item) => ({
        ...item,
        children: item.children ? filterItems(item.children) : undefined,
      }));
  }

  function filterGroups(groups: NavGroup[]): NavGroup[] {
    return groups
      .filter((group) => {
        if (group.permissions && group.permissions.length > 0) {
          return group.permissions.every((p) => hasPermission(p));
        }
        return true;
      })
      .map((group) => ({
        ...group,
        items: filterItems(group.items),
      }))
      // A section whose entries the user may not use is left out; a placeholder stays.
      .filter((group) => group.items.length > 0 || (group.placeholder && !clientOnly));
  }

  return filterGroups(allGroups);
}