import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { ApiError, send } from './api';
import { PROBLEMS } from './labels';
import type { Verdict } from './types';
import { uuidv7 } from './uuid';

export type Fact = {
  eventType: string;
  animalId?: string;
  subjectId?: string;
  occurredAt?: string;
  payload: Record<string, unknown>;
  correctionOf?: string;
};

/** Grava um fato. Recusa da API vira erro com explicação, nunca sucesso calado. */
export async function recordFact(fact: Fact, eventId = uuidv7()): Promise<Verdict> {
  const verdict = await send<Verdict>('POST', '/events/web', { eventId, ...fact });
  if (verdict.status !== 'ACCEPTED') {
    const known = verdict.code ? PROBLEMS[verdict.code] : undefined;
    throw new ApiError(422, known ? `${known.title}. ${known.fix}` : verdict.detail ?? 'Registro recusado.', verdict.code);
  }
  return verdict;
}

/**
 * Mutação para um ou vários fatos do mesmo formulário. Se a conexão cair no
 * meio, tentar de novo reusa os mesmos eventIds: nada é gravado duas vezes.
 */
export function useRecord(onDone?: () => void) {
  const client = useQueryClient();
  const ids = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: async (facts: Fact | Fact[]) => {
      const list = Array.isArray(facts) ? facts : [facts];
      const refused: { fact: Fact; message: string }[] = [];
      for (const fact of list) {
        // Preso ao conteúdo, não à posição: mudar a seleção entre uma tentativa
        // e outra não pode dar a um animal o id já gravado de outro.
        // O horário entra só até o dia, porque "agora" muda a cada tentativa.
        const key = JSON.stringify({ ...fact, occurredAt: fact.occurredAt?.slice(0, 10) });
        const eventId = ids.current.get(key) ?? uuidv7();
        ids.current.set(key, eventId);
        try {
          await recordFact(fact, eventId);
        } catch (error) {
          // Um evento recusado ganha id novo: o antigo guarda o veredicto da recusa.
          if (!(error instanceof ApiError) || error.status !== 422) throw error;
          ids.current.delete(key);
          if (list.length === 1) throw error;
          refused.push({ fact, message: error.message });
        }
      }
      return { total: list.length, refused };
    },
    onSuccess: () => {
      ids.current.clear();
      void client.invalidateQueries();
      onDone?.();
    },
  });
}
