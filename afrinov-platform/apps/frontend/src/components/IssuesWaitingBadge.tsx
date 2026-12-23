// The count beside Issues to approve in the menu, for whoever decides them (F05-4).
// The shell draws two menus (the sidebar and the mobile drawer), so one
// provider asks for the count and both read it: the summary is polled once,
// not once per menu.
import { createContext, useContext, type ReactNode } from 'react';
import { useIssuesWaiting } from '../hooks/useIssuesWaiting';
import { withBadge, type NavGroup } from '../hooks/useNavGroups';

export const ISSUE_APPROVALS_PATH = '/stock/issue-approvals';

const IssuesWaitingContext = createContext<number | null>(null);

/** Asks for the number of project issues waiting, once, for every menu inside it. */
export function IssuesWaitingProvider({ children }: { children: ReactNode }) {
  const waiting = useIssuesWaiting();
  return <IssuesWaitingContext.Provider value={waiting}>{children}</IssuesWaitingContext.Provider>;
}

/** The menu, with the number of project issues waiting on its Issues to approve entry when there are any. */
export function useMenuWithIssuesWaiting(groups: NavGroup[]): NavGroup[] {
  const waiting = useContext(IssuesWaitingContext);
  const badge = waiting && waiting > 0
    ? <span className="badge-warning shrink-0 tabular-nums" aria-label={`${waiting} waiting for your decision`}>{waiting}</span>
    : undefined;
  return withBadge(groups, ISSUE_APPROVALS_PATH, badge);
}
