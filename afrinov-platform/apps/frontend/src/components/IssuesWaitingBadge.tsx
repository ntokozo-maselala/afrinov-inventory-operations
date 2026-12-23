// The count beside Issues to approve in the menu, for whoever decides them (F05-4).
import { useIssuesWaiting } from '../hooks/useIssuesWaiting';
import { withBadge, type NavGroup } from '../hooks/useNavGroups';

export const ISSUE_APPROVALS_PATH = '/stock/issue-approvals';

/** The menu, with the number of project issues waiting on its Issues to approve entry when there are any. */
export function useMenuWithIssuesWaiting(groups: NavGroup[]): NavGroup[] {
  const waiting = useIssuesWaiting();
  const badge = waiting && waiting > 0
    ? <span className="badge-warning shrink-0 tabular-nums" aria-label={`${waiting} waiting for your decision`}>{waiting}</span>
    : undefined;
  return withBadge(groups, ISSUE_APPROVALS_PATH, badge);
}
