import { useEffect, useRef } from 'react';

/**
 * While a form has unsaved changes, asks before they are lost: the browser's own prompt when the tab is closed or
 * reloaded, and `onAttempt(to)` instead of following a link inside the app (a breadcrumb, the sidebar), so the page
 * can show its discard dialog and go on to `to` if the person confirms. The app's router has no navigation blocker,
 * so links are caught as they are clicked; a link opened in a new tab or window is left alone.
 */
export function useLeaveGuard(dirty: boolean, onAttempt: (to: string) => void) {
  const attempt = useRef(onAttempt);
  useEffect(() => { attempt.current = onAttempt; }, [onAttempt]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    // In the capture phase, before the router's own click handler sees it.
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // A link within this page (the "Skip to main content" link, an anchor) leaves nothing behind.
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      attempt.current(`${url.pathname}${url.search}${url.hash}`);
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', click, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', click, true);
    };
  }, [dirty]);
}
