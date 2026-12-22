/** O que a pessoa já viu: vale o que está na conta e o que ficou neste navegador. */
import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';

import { ApiError, get, send } from '../lib/api';

type Account = { toursDone?: string[]; checklistHidden?: boolean };
type Kept = {
  toursDone: string[];
  checklistHidden?: boolean;
  /** Botão do canto escondido, só neste navegador. */
  buttonHidden?: boolean;
  /** Passos que já estavam prontos na última visita; o que é novo ganha carimbo. */
  stepsSeen?: string[];
};

const read = (id: string): Kept => {
  try {
    const saved = JSON.parse(localStorage.getItem(`soberano.ajuda.${id}`) ?? '{}') as Partial<Kept>;
    return { ...saved, toursDone: Array.isArray(saved.toursDone) ? saved.toursDone : [] };
  } catch {
    return { toursDone: [] };
  }
};

export function useHelpMemory(actorId: string, supporting: boolean) {
  const [local, setLocal] = useState(() => read(actorId));
  const account = useQuery({
    queryKey: ['help-memory', actorId],
    // Em suporte a pessoa é o administrador da plataforma: as preferências do cliente não são dela.
    enabled: !supporting,
    staleTime: Infinity,
    retry: false,
    queryFn: async (): Promise<Account & { missing?: boolean }> => {
      try {
        return (await get<{ data: Account | null }>('/me/preferences')).data ?? {};
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return { missing: true };
        throw error;
      }
    },
  });

  const keep = useCallback((change: Partial<Kept>) => {
    setLocal((current) => {
      const next = { ...current, ...change };
      if (!supporting) {
        try {
          localStorage.setItem(`soberano.ajuda.${actorId}`, JSON.stringify(next));
        } catch { /* sem armazenamento, vale só enquanto a aba estiver aberta */ }
      }
      return next;
    });
  }, [actorId, supporting]);

  const done = useMemo(() => new Set([...local.toursDone, ...account.data?.toursDone ?? []]), [local.toursDone, account.data]);
  const saves = !supporting && !!account.data && !account.data.missing;

  const save = useCallback(async (change: Account) => {
    if (saves) await send('PATCH', '/me/preferences', change).catch(() => { /* fica no navegador; a conta recebe na próxima */ });
  }, [saves]);

  return {
    done,
    /** Só com a resposta da conta se sabe se é a primeira entrada; sem ela, não se incomoda ninguém. */
    ready: !supporting && account.isSuccess,
    checklistHidden: local.checklistHidden ?? account.data?.checklistHidden ?? false,
    buttonHidden: local.buttonHidden ?? false,
    stepsSeen: local.stepsSeen,
    keep,
    finishTour: async (id: string) => {
      if (done.has(id)) return;
      const toursDone = [...done, id];
      keep({ toursDone });
      await save({ toursDone });
    },
    hideChecklist: (checklistHidden: boolean) => {
      keep({ checklistHidden });
      void save({ checklistHidden });
    },
  };
}
