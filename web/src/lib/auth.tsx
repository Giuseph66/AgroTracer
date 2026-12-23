import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';

import { messageOf, useToast } from '../ui/kit';
import { atLeast, isOnlyOperator, rolesIn, type Area } from './areas';
import { AREA_RESOURCE, stateOf, type Resource } from './plan';
import { ApiError, get, send, session, whenSessionExpires, whenSupportEnds, whenSuspended } from './api';
import { setFarmClock } from './format';
import type { Principal } from './types';

type Auth = {
  user: Principal;
  /** Eventos que esta pessoa pode registrar, segundo a API. */
  canRecord: (eventType: string) => boolean;
  can: (permission: string) => boolean;
  /** Tem um destes papéis? Dentro de uma página, vale papel que pode mexer na área dela. */
  hasRole: (...roles: string[]) => boolean;
  sees: (area: Area) => boolean;
  /** O plano deixa criar coisa nova desta parte? Fechar o que está aberto não depende disto. */
  allows: (resource: Resource) => boolean;
  /** A parte aparece para este cliente? */
  shows: (resource: Resource) => boolean;
  writes: (area: Area) => boolean;
  chooseProperty: (id: string) => void;
  signOut: () => void;
  enterSupport: (sessionId: string) => void;
  exitSupport: () => Promise<void>;
};

const AuthContext = createContext<Auth | null>(null);

const AreaContext = createContext<Area | undefined>(undefined);

/** Área da página: papel que ali só vê não mostra botão, sem cada página cuidar disso. */
export const PageArea = AreaContext.Provider;

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  const area = useContext(AreaContext);
  if (!auth) throw new Error('useAuth fora do AuthGate');
  return useMemo(() => (area ? inArea(auth, area) : auth), [auth, area]);
}

/** Mesmo recorte que a API faz em cada rota. */
function inArea(auth: Auth, area: Area): Auth {
  const { user } = auth;
  const writing = rolesIn(user.grants, area, 'WRITE');
  const hasRole = (...roles: string[]) => roles.some((role) => writing.includes(role));
  return {
    ...auth,
    user: { ...user, roles: rolesIn(user.grants, area, 'READ') },
    hasRole,
    // A única permissão que serve a várias áreas.
    can: (permission) => auth.can(permission) &&
      (permission !== 'field.operate' || hasRole('OPER', 'PROD', 'TECN')),
  };
}

async function whoAmI() {
  const [profile, types] = await Promise.all([
    get<{ data: Principal }>('/auth/me'),
    get<{ data: string[] }>('/events/web/types'),
  ]);
  setFarmClock(profile.data.timeZone);
  return { user: profile.data, types: new Set(types.data) };
}

export function AuthGate({ login, loading, failed, suspended, newPassword, children }: {
  login: (onDone: () => void) => ReactNode;
  loading: ReactNode;
  failed: (error: unknown, retry: () => void, signOut: () => void) => ReactNode;
  suspended: (message: string, signOut: () => void) => ReactNode;
  newPassword: (onDone: () => void, signOut: () => void) => ReactNode;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [signedIn, setSignedIn] = useState(() => session.token() !== null);
  const [support, setSupport] = useState(() => session.support());
  const [blocked, setBlocked] = useState('');

  const close = useCallback(() => {
    session.close();
    client.clear();
    setSupport(null);
    setBlocked('');
    setSignedIn(false);
  }, [client]);

  const signOut = useCallback(() => {
    // Quem sai no meio do suporte não deixa o acesso aberto para trás.
    const open = session.support();
    if (open) send('POST', `/platform/support/${open}/end`).catch(() => { /* o prazo encerra sozinho */ });
    close();
    navigate('/');
  }, [close, navigate]);

  /** Troca de conta em foco: nada do que foi lido numa vale na outra. */
  const switchSupport = useCallback((id: string | null) => {
    if (id) session.enterSupport(id);
    else session.leaveSupport();
    client.clear();
    setSupport(id);
    navigate(id ? '/' : '/clientes');
  }, [client, navigate]);

  useEffect(() => whenSessionExpires(close), [close]);
  useEffect(() => whenSuspended(setBlocked), []);
  useEffect(() => whenSupportEnds(() => {
    switchSupport(null);
    toast('O acesso de suporte terminou.');
  }), [switchSupport, toast]);

  // Quem usa o site todo dia não deve cair para o login no trigésimo dia.
  useEffect(() => {
    if (!signedIn) return;
    const token = session.token();
    send<{ accessToken: string }>('POST', '/auth/refresh')
      // Se nesse meio tempo a pessoa saiu ou trocou a senha, vale o que veio depois.
      .then((result) => { if (session.token() === token) session.open(result.accessToken); })
      .catch(() => { /* a sessão atual continua valendo */ });
  }, [signedIn]);

  const me = useQuery({
    queryKey: ['me', support],
    enabled: signedIn,
    staleTime: 5 * 60_000,
    queryFn: () => whoAmI().catch((error) => {
      // Fazenda guardada que saiu do acesso: volta para a padrão em vez de travar.
      if (!(error instanceof ApiError && error.code === 'ERR-AUTH-403' && session.property())) throw error;
      session.forgetProperty();
      return whoAmI();
    }),
  });

  // Aba parada não faz pedido: no suporte, pergunta de tempos em tempos se o acesso ainda vale
  // (o prazo passa, ou o cliente fecha a porta).
  const supporting = !!me.data?.user.support;
  const { refetch } = me;
  useEffect(() => {
    if (!supporting) return;
    const timer = setInterval(() => void refetch(), 30_000);
    return () => clearInterval(timer);
  }, [supporting, refetch]);

  const auth = useMemo<Auth | null>(() => me.data ? {
    user: me.data.user,
    canRecord: (type) => me.data.types.has(type),
    can: (permission) => me.data.user.permissions.includes(permission),
    hasRole: (...roles) => roles.some((role) => me.data.user.roles.includes(role)),
    // O operador não tem a página de provas no menu: os atalhos para ela somem junto.
    sees: (area) => atLeast(me.data.user.areas[area], 'READ') && !(area === 'REPORTS' && isOnlyOperator(me.data.user.grants))
      && stateOf(me.data.user.plan, AREA_RESOURCE[area]) !== 'HIDE',
    allows: (resource) => stateOf(me.data.user.plan, resource) === 'USE',
    shows: (resource) => stateOf(me.data.user.plan, resource) !== 'HIDE',
    writes: (area) => atLeast(me.data.user.areas[area], 'WRITE'),
    chooseProperty: (id) => {
      session.setProperty(id);
      void client.resetQueries();
    },
    signOut,
    enterSupport: switchSupport,
    exitSupport: async () => {
      try {
        await send('POST', `/platform/support/${session.support()}/end`);
        switchSupport(null);
      } catch (error) {
        toast(messageOf(error));
      }
    },
  } : null, [me.data, client, signOut, switchSupport, toast]);

  if (!signedIn) return <>{login(() => setSignedIn(true))}</>;
  if (blocked) return <>{suspended(blocked, signOut)}</>;
  if (auth) {
    if (auth.user.mustChangePassword && !auth.user.support) return <>{newPassword(() => void refetch(), signOut)}</>;
    return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
  }
  if (me.error) return <>{failed(me.error, () => void refetch(), signOut)}</>;
  return <>{loading}</>;
}
