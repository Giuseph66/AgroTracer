import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { ApiError, send } from '../../lib/api';
import type { ShipmentDetail } from '../../lib/types';
import { messageOf } from '../../ui/kit';

/** O que se muda na pasta. `null` limpa o campo. */
export type Change = Partial<{
  destinationPropertyId: string | null;
  destinationPartnerId: string | null;
  purpose: string | null;
  animalIds: string[];
  vehicleId: string | null;
  vehiclePlate: string | null;
  driverId: string | null;
  carrierPartnerId: string | null;
  routeNote: string | null;
  expectedArrival: string | null;
}>;

const RETRY_MS = 5000;

/**
 * Salva a pasta sozinha, uma mudança por vez e na ordem. Sem internet, guarda o
 * que falta e tenta de novo; recusa da API desfaz só o que ela recusou.
 */
export function useDraft(shipmentId: string) {
  const client = useQueryClient();
  const queue = useRef<Change>({});
  const sending = useRef<Change>({});
  const running = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [local, setLocal] = useState<Change>({});
  const [failed, setFailed] = useState('');
  const [refused, setRefused] = useState('');

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current);
    if (running.current) return running.current;
    const show = () => setLocal({ ...sending.current, ...queue.current });
    const work = async () => {
      let problem: unknown;
      while (Object.keys(queue.current).length > 0) {
        sending.current = queue.current;
        queue.current = {};
        const key = ['shipments', shipmentId];
        try {
          const { data } = await send<{ data: ShipmentDetail }>('PATCH', `/shipments/drafts/${shipmentId}`, sending.current);
          // Leitura pedida antes desta mudança não pode chegar depois e desfazer a tela.
          await client.cancelQueries({ queryKey: key });
          client.setQueryData(key, data);
          sending.current = {};
          setFailed('');
        } catch (error) {
          const final = error instanceof ApiError && error.status >= 400 && error.status < 500;
          if (!final) queue.current = { ...sending.current, ...queue.current };
          sending.current = {};
          if (final) {
            // O que veio depois na fila ainda vale: segue e só avisa no fim.
            problem = error;
            setRefused(messageOf(error));
            void client.invalidateQueries({ queryKey: key });
          } else {
            setFailed(messageOf(error));
            timer.current = setTimeout(() => void flush().catch(() => {}), RETRY_MS);
            throw error;
          }
        } finally {
          show();
        }
      }
      if (problem) throw problem;
    };
    running.current = work().finally(() => {
      running.current = null;
      void client.invalidateQueries({ queryKey: ['shipments'], exact: true });
    });
    return running.current;
  }, [client, shipmentId]);

  /** `wait`: texto digitado espera a pessoa parar. */
  const save = useCallback((change: Change, wait = 0) => {
    queue.current = { ...queue.current, ...change };
    setLocal({ ...sending.current, ...queue.current });
    setRefused('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush().catch(() => {}), wait);
  }, [flush]);

  /** Pasta descartada: o que faltava salvar não interessa mais. */
  const forget = useCallback(() => {
    clearTimeout(timer.current);
    queue.current = {};
    setLocal({});
  }, []);

  const waiting = Object.keys(local).length > 0;

  useEffect(() => {
    const again = () => void flush().catch(() => {});
    const leave = () => {
      const rest = { ...sending.current, ...queue.current };
      if (Object.keys(rest).length > 0) void send('PATCH', `/shipments/drafts/${shipmentId}`, rest, true).catch(() => {});
    };
    window.addEventListener('online', again);
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('online', again);
      window.removeEventListener('pagehide', leave);
      // Trocou de tela antes de a espera acabar: grava já.
      again();
    };
  }, [flush, shipmentId]);

  useEffect(() => {
    if (!waiting || !failed) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [failed, waiting]);

  return {
    /** Mudanças que ainda não voltaram da API, para a tela mostrar na hora. */
    local, save, flush, forget, waiting, failed: waiting ? failed : '', refused,
  };
}

export type Draft = ReturnType<typeof useDraft>;
