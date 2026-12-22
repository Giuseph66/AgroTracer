import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { get, send, session, whenSessionExpires } from './api';
import { setFarmClock } from './format';
import type { Principal } from './types';

type Auth = {
  user: Principal;
  /** Eventos que esta pessoa pode registrar, segundo a API. */
  canRecord: (eventType: string) => boolean;
  can: (permission: string) => boolean;
  hasRole: (...roles: string[]) => boolean;
  chooseProperty: (id: string) => void;
  signOut: () => void;
};

const AuthContext = createContext<Auth | null>(null);

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth fora do AuthGate');
  return auth;
}

export function AuthGate({ login, loading, failed, children }: {
  login: (onDone: () => void) => ReactNode;
  loading: ReactNode;
  failed: (error: unknown, retry: () => void, signOut: () => void) => ReactNode;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const [signedIn, setSignedIn] = useState(() => session.token() !== null);

  const signOut = useCallback(() => {
    session.close();
    client.clear();
    setSignedIn(false);
  }, [client]);

  useEffect(() => whenSessionExpires(signOut), [signOut]);

  // Quem usa o site todo dia não deve cair para o login no trigésimo dia.
  useEffect(() => {
    if (!signedIn) return;
    send<{ accessToken: string }>('POST', '/auth/refresh')
      .then((result) => session.open(result.accessToken))
      .catch(() => { /* a sessão atual continua valendo */ });
  }, [signedIn]);

  const me = useQuery({
    queryKey: ['me'],
    enabled: signedIn,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const [profile, types] = await Promise.all([
        get<{ data: Principal }>('/auth/me'),
        get<{ data: string[] }>('/events/web/types'),
      ]);
      setFarmClock(profile.data.timeZone);
      return { user: profile.data, types: new Set(types.data) };
    },
  });

  const auth = useMemo<Auth | null>(() => me.data ? {
    user: me.data.user,
    canRecord: (type) => me.data.types.has(type),
    can: (permission) => me.data.user.permissions.includes(permission),
    hasRole: (...roles) => roles.some((role) => me.data.user.roles.includes(role)),
    chooseProperty: (id) => {
      session.setProperty(id);
      void client.resetQueries();
    },
    signOut,
  } : null, [me.data, client, signOut]);

  if (!signedIn) return <>{login(() => setSignedIn(true))}</>;
  if (auth) return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
  if (me.error) return <>{failed(me.error, () => void me.refetch(), signOut)}</>;
  return <>{loading}</>;
}
