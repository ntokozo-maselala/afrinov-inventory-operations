// How many project issues wait for a decision, for the menu (F05-4). A request
// sent from Issue stock waits on Issues to approve; without this, the Workshop
// Manager or the Director learnt of it only by opening that page or the
// Dashboard. Asked again every minute, when the window comes back into view,
// and at once when a request is decided, cancelled or sent from this window.
// A poll is not the person's own input, so it never keeps a sign-in alive
// (SessionKeeper renews only on input, ADR-035).
import { useEffect, useRef } from 'react';
import { useApi } from './useApi';
import { useAuth } from '../auth';

/** Who decides a project issue: the Workshop Manager, or the Director standing in (ADR-043). Admin alone doesn't. */
export const ISSUE_DECIDING_ROLES = ['WORKSHOP_MANAGER', 'DIRECTOR'];

export const ISSUES_WAITING_POLL_MS = 60_000;

/** Sent when this window approves, rejects, cancels or asks for a project issue, so the menu count is asked again at once (F10-4). */
export const ISSUES_CHANGED_EVENT = 'afrinov:issues-changed';

/** Tell the menu count that the requests waiting changed here. */
export function announceIssuesChanged(): void {
  window.dispatchEvent(new Event(ISSUES_CHANGED_EVENT));
}

/** Whether these roles decide project issues. */
export function decidesIssues(roles: readonly string[] | undefined): boolean {
  return (roles ?? []).some((r) => ISSUE_DECIDING_ROLES.includes(r.toUpperCase()));
}

/** The number of requests waiting, for someone who decides them; null for anyone else, or before it loads. */
export function useIssuesWaiting(): number | null {
  const decides = decidesIssues(useAuth().user?.roles);
  const { data, error, reload } = useApi<{ waiting: number }>(decides ? '/issue-requests/summary' : null);
  // useApi hands out a new reload each render: the timer reads the latest through a ref, so it isn't reset.
  const latest = useRef(reload);
  useEffect(() => { latest.current = reload; });
  useEffect(() => {
    if (!decides) return;
    const timer = setInterval(() => latest.current(), ISSUES_WAITING_POLL_MS);
    const onShow = () => { if (document.visibilityState === 'visible') latest.current(); };
    const onChange = () => latest.current();
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener(ISSUES_CHANGED_EVENT, onChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener(ISSUES_CHANGED_EVENT, onChange);
    };
  }, [decides]);
  // A failed refresh shows no count rather than an old one as if it were current.
  return decides && data && !error ? data.waiting : null;
}
