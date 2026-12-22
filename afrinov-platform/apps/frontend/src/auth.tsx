// Authentication provider & hook.
//
// This module is the single React entry point for auth state. It owns:
//   - the AuthUser state (single source of truth),
//   - the initial-session restore from `sessionStorage` (or the backend
//     `/auth/me` endpoint when a JWT is present),
//   - the `login` and `logout` actions consumed by the UI.
//
// The provider is mounted at the root of the app in `main.tsx` so that
// route guards, the AppShell header, the sidebar, and the auth pages all
// read the same `user` value. Nothing else in the app touches
// `sessionStorage`, `localStorage`, or the auth service directly.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, FRONTEND_ONLY, getToken, isApiError, setToken, SESSION_EXPIRED_EVENT, type SessionExpiredDetail } from './api/client';
import { acceptClientInvite as serviceAcceptInvite, changePassword as serviceChangePassword, login as serviceLogin, type AuthUser } from './api/authService';

export type { AuthUser } from './api/authService';
export { landingPathFor } from './api/landingPath';

// `sessionStorage` is used for the demo session so a full browser-tab
// refresh keeps the user signed-in (per the prototype requirement) but
// closing the tab clears the session — matching the behaviour the rest
// of the mock layer already exhibits. This key is intentionally namespaced
// and is the only session key the frontend reads.
const SESSION_KEY = 'afrinov.session';

interface PersistedSession {
  user: AuthUser;
  /** Where sign-in sent this person, kept so a reload doesn't send them to the Dashboard instead. */
  landingPath?: string | null;
}

export function readPersistedSession(): PersistedSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedSession;
    if (!parsed?.user?.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Keeps the session; the landing path stays as it was unless one is given. */
export function writePersistedSession(user: AuthUser, landingPath: string | null = readPersistedSession()?.landingPath ?? null): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ user, landingPath }));
  } catch {
    /* sessionStorage unavailable (private mode, quota); fall back to in-memory only */
  }
}

export function clearPersistedSession(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  /** Set when the session ended because the server rejected the token, so the
   * sign-in page can explain why the user is suddenly signed out. */
  sessionExpired: boolean;
  login: (email: string, password: string) => Promise<{ user: AuthUser; landingPath: string }>;
  /** Accepts a client's invite and signs in as that client (ADR-086), landing where given. */
  acceptClientInvite: (token: string, name: string | null, password: string, landingPath: string) => Promise<{ user: AuthUser; landingPath: string }>;
  /**
   * Where the last sign-in should land (by role or the Settings choice). The
   * sign-in page and the guard that moves a signed-in user off it both go here,
   * so whichever runs last can't send the user somewhere else.
   */
  landingPath?: string | null;
  logout: () => void;
  /** Change your own password; the session carries on with the new token (ADR-036). */
  changePassword: (currentPassword: string, newPassword: string) => Promise<AuthUser>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  // Restore synchronously from `sessionStorage` so the very first render
  // already has a non-null `user` when the user refreshes the browser
  // mid-session. This avoids a "logged out" flash between the first
  // render and the post-mount effect, and removes any need for a
  // `setTimeout`-style race fix on protected routes.
  const [user, setUser] = useState<AuthUser | null>(() => readPersistedSession()?.user ?? null);
  // A tab opened from a link starts with the token (localStorage) but not the session (sessionStorage, per tab):
  // it waits for the token to be checked rather than showing the sign-in page and losing the address.
  const [loading, setLoading] = useState<boolean>(() => !FRONTEND_ONLY && !!getToken() && !readPersistedSession()?.user);
  const [sessionExpired, setSessionExpired] = useState<boolean>(false);
  const [landingPath, setLandingPath] = useState<string | null>(() => readPersistedSession()?.landingPath ?? null);

  // A 401 from any request means the token that request carried is no longer
  // accepted. The API client announces it once, with the rejected token; here
  // it is turned into a single, consistent transition to signed-out. The token
  // is checked first so that a late 401 from a request made before a new
  // sign-in cannot clear the session that sign-in just created, and a failed
  // sign-in (which carries no token) cannot present itself as an expiry.
  useEffect(() => {
    if (FRONTEND_ONLY) return;
    const onExpired = (event: Event) => {
      const rejected = (event as CustomEvent<SessionExpiredDetail>).detail?.token;
      if (!rejected || rejected !== getToken()) return;
      setToken(null);
      clearPersistedSession();
      setUser(null);
      setSessionExpired(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, []);

  // On mount, revalidate the session against the backend when a JWT is
  // present. If the token is stale, drop it and revert to logged-out.
  // In `FRONTEND_ONLY` mode the persisted session is the only source of
  // truth — there is no backend to call.
  useEffect(() => {
    let isMounted = true;
    const validateSession = async () => {
      if (FRONTEND_ONLY) {
        if (isMounted) setLoading(false);
        return;
      }
      const token = getToken();
      if (!token) {
        if (isMounted) setLoading(false);
        return;
      }
      if (isMounted) setLoading(true);
      api
        .get<AuthUser>('/auth/me')
        .then((u) => {
          if (isMounted) {
            setUser(u);
            writePersistedSession(u);
          }
        })
        .catch((e: unknown) => {
          if (!isMounted) return;
          // A rejected token (or a disabled account) means the session really
          // is over: drop it and say so. A network fault or a backend outage
          // says nothing about the token, so keep the persisted session and let
          // the individual screens report the degraded service. Signing a user
          // out because the server was briefly unreachable loses their work.
          const rejected = isApiError(e) && (e.code === 'UNAUTHENTICATED' || e.code === 'FORBIDDEN');
          if (rejected) {
            setToken(null);
            clearPersistedSession();
            setUser(null);
            if (e.code === 'UNAUTHENTICATED') setSessionExpired(true);
          }
        })
        .finally(() => {
          if (isMounted) setLoading(false);
        });
    };
    validateSession();
    return () => { isMounted = false; };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await serviceLogin(email, password);
    setLandingPath(result.landingPath);
    setUser(result.user);
    writePersistedSession(result.user, result.landingPath);
    setSessionExpired(false);
    return result;
  }, []);

  const acceptClientInvite = useCallback(async (token: string, name: string | null, password: string, path: string) => {
    const result = await serviceAcceptInvite(token, name, password, path);
    setLandingPath(result.landingPath);
    setUser(result.user);
    writePersistedSession(result.user, result.landingPath);
    setSessionExpired(false);
    return result;
  }, []);

  const logout = useCallback(() => {
    // On the sign-in log (system audit F3), and the server ends the sign-in so
    // a copy of the token stops working (F7). Best-effort and never retried:
    // the request takes the token before it is forgotten, and signing out never
    // waits for the server.
    if (!FRONTEND_ONLY && getToken()) void api.post('/auth/logout').catch(() => undefined);
    setToken(null);
    clearPersistedSession();
    setUser(null);
    setSessionExpired(false);
  }, []);

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const next = await serviceChangePassword(currentPassword, newPassword);
    setUser(next);
    writePersistedSession(next);
    return next;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading, sessionExpired, landingPath, login, acceptClientInvite, logout, changePassword }),
    [user, loading, sessionExpired, landingPath, login, acceptClientInvite, logout, changePassword],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    // The provider is mounted at the app root; if a component reaches
    // here without it, the bug is in the tree, not in the auth module.
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;
}
