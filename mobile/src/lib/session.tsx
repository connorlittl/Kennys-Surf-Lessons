/** Who is signed in. One provider at the root; screens read it with useSession. */
import React, { createContext, useContext, useEffect, useMemo, useState, useCallback } from 'react';
import { api, ApiError, forgetSession } from '@/api/client';
import type { Me } from '@/api/types';

interface SessionValue {
  user: Me | null;
  loading: boolean;
  unread: number;
  signIn: (identifier: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<Me | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await api.me();
      setUser(res.user);
      setUnread(res.unread_notifications ?? 0);
    } catch (err) {
      // A 401 means the stored token is dead; anything else (offline) should
      // not silently sign someone out mid-night.
      if (err instanceof ApiError && err.isAuth) {
        await forgetSession();
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const signIn = useCallback(async (identifier: string, password: string) => {
    const me = await api.login(identifier, password);
    setUser(me);
  }, []);

  const signOut = useCallback(async () => {
    await api.logout();
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({ user, loading, unread, signIn, signOut, refresh }),
    [user, loading, unread, signIn, signOut, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}
