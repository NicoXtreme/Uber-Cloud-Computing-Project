import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { ApiError, registerAuthHooks } from '@/api/client';
import { getUser, login as loginRequest, refreshTokens } from '@/api/auth';
import { decodeJwtPayload } from '@/session/jwt';
import {
  clearStoredSession,
  getStoredSession,
  setStoredSession,
  type Session,
  type SessionRole,
} from '@/session/storage';
import { SessionContext, type LoginArgs, type SessionContextValue } from '@/session/useSession';

const REFRESH_WINDOW_MS = 30_000;

function narrowRole(role: string): SessionRole {
  if (role === 'rider' || role === 'driver') return role;
  throw new Error(`Rol de sesión no soportado: ${role}`);
}

function sessionFromTokens(
  tokens: { accessToken: string; refreshToken: string },
  profile: { email: string; displayName: string },
): Session {
  const payload = decodeJwtPayload(tokens.accessToken);
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    sub: payload.sub,
    role: narrowRole(payload.role),
    email: profile.email,
    displayName: profile.displayName,
    expiresAt: payload.exp * 1000,
  };
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);
  const refreshPromise = useRef<Promise<Session | null> | null>(null);

  const persist = useCallback((next: Session | null) => {
    setSession(next);
    if (next) setStoredSession(next);
    else clearStoredSession();
  }, []);

  const refresh = useCallback(async (): Promise<Session | null> => {
    if (refreshPromise.current) return refreshPromise.current;
    const current = getStoredSession();
    if (!current) return null;
    const task = (async () => {
      try {
        const tokens = await refreshTokens(current.refreshToken);
        const payload = decodeJwtPayload(tokens.accessToken);
        const next: Session = {
          ...current,
          accessToken: tokens.accessToken,
          refreshToken: tokens.refreshToken,
          role: narrowRole(payload.role),
          expiresAt: payload.exp * 1000,
          sub: payload.sub,
        };
        persist(next);
        return next;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          persist(null);
          toast.error('Tu sesión expiró. Vuelve a iniciar sesión.', { id: 'session-expired' });
        }
        return null;
      } finally {
        refreshPromise.current = null;
      }
    })();
    refreshPromise.current = task;
    return task;
  }, [persist]);

  const login = useCallback(
    async ({ email, password, otp }: LoginArgs): Promise<Session> => {
      const tokens = await loginRequest({ email, password, otp });
      const payload = decodeJwtPayload(tokens.accessToken);
      const profile = await getUser(payload.sub, tokens.accessToken);
      const next = sessionFromTokens(tokens, {
        email: profile.email,
        displayName: profile.displayName,
      });
      persist(next);
      return next;
    },
    [persist],
  );

  const logout = useCallback(() => {
    persist(null);
  }, [persist]);

  useEffect(() => {
    registerAuthHooks({
      getAccessToken: () => getStoredSession()?.accessToken ?? null,
      refreshAccessToken: async () => (await refresh())?.accessToken ?? null,
      onAuthFailure: () => {
        // why: refresh() already clears & toasts on 401/403; only clear if token is expired.
        const current = getStoredSession();
        if (current && current.expiresAt <= Date.now()) {
          persist(null);
          toast.error('Tu sesión expiró. Vuelve a iniciar sesión.', { id: 'session-expired' });
        }
      },
    });
    return () => registerAuthHooks(null);
  }, [refresh, persist]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = getStoredSession();
      if (!stored) {
        if (!cancelled) setBooting(false);
        return;
      }
      if (stored.expiresAt - Date.now() < REFRESH_WINDOW_MS) {
        const next = await refresh();
        if (cancelled) return;
        if (!next) {
          if (stored.expiresAt <= Date.now()) persist(null);
          else setSession(stored);
          setBooting(false);
          return;
        }
      } else {
        if (!cancelled) setSession(stored);
      }
      if (!cancelled) setBooting(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, persist]);

  const value = useMemo<SessionContextValue>(
    () => ({ session, booting, login, logout, refresh }),
    [session, booting, login, logout, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
