/**
 * Tempo real: o servidor diz "mudou isto" e o site busca de novo pela API de
 * sempre. Caiu o canal, volta a consultar de tempos em tempos (web/PAGES.md).
 */
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';

import { ApiError, session, stream } from './api';
import { useAuth } from './auth';
import { readMessages, retryDelay } from './sse';

export type Topic = 'avisos' | 'viagem' | 'posicao' | 'pendencias' | 'aparelhos' | 'alertas' | 'meu' | 'plano' | 'ajuda' | 'tarefas';

/** O que cada assunto deixa velho. Tela com chave própria usa `useLive`. */
const STALE: Record<Topic, QueryKey[]> = {
  avisos: [['notices'], ['alerts'], ['dashboard']],
  viagem: [['shipments'], ['tracking-trips'], ['journey'], ['alerts'], ['dashboard']],
  posicao: [['tracking-trips'], ['journey']],
  pendencias: [['conflicts'], ['alerts'], ['dashboard']],
  aparelhos: [['devices'], ['alerts'], ['dashboard']],
  alertas: [['alerts'], ['dashboard'], ['field']],
  meu: [['alerts']],
  ajuda: [['platform', 'help']],
  tarefas: [['tasks'], ['alerts'], ['dashboard']],
  // O plano muda o que aparece em quase toda tela.
  plano: [[]],
};

const POLL_MS = 30_000;
/** Sem nem a batida do servidor por este tempo, o canal morreu calado. */
const SILENT_MS = 45_000;
/** Aba escondida há este tempo larga o canal. */
const SLEEP_MS = 30_000;
/** Muita mudança junta vira uma busca só, no máximo uma por segundo. */
const GATHER_MS = 200;
const APART_MS = 1000;

let isLive = false;
const watchers = new Set<() => void>();
function setLive(next: boolean) {
  if (next === isLive) return;
  isLive = next;
  watchers.forEach((watch) => watch());
}
/**
 * Verdadeiro com o canal de pé. Tela cujo texto também muda só com o passar do
 * tempo ainda consulta, mais devagar.
 */
export const useLiveOn = () => useSyncExternalStore(
  (watch) => { watchers.add(watch); return () => { watchers.delete(watch); }; },
  () => isLive,
);

type Handler = (topic: Topic, id?: string) => void;
const handlers = new Set<Handler>();

/** Quem precisa continuar ouvindo com a aba escondida (aviso do navegador). */
let stayAwake: () => Promise<(() => void) | null> = async () => null;
export function whenHidden(keep: typeof stayAwake) {
  stayAwake = keep;
}

/**
 * Para a tela que tem consulta própria: `useLive('viagem', [['minha-chave']])`,
 * ou uma função, que recebe o id do que mudou.
 */
export function useLive(topic: Topic | Topic[], then: QueryKey[] | ((id?: string) => void)) {
  const client = useQueryClient();
  const latest = useRef({ topic, then });
  latest.current = { topic, then };
  useEffect(() => {
    const handler: Handler = (changed, id) => {
      const { topic: wanted, then: action } = latest.current;
      if (![wanted].flat().includes(changed)) return;
      if (typeof action === 'function') action(id);
      else for (const queryKey of action) void client.invalidateQueries({ queryKey });
    };
    handlers.add(handler);
    return () => { handlers.delete(handler); };
  }, [client]);
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const client = useQueryClient();
  const scope = `${user.actorId}:${user.support?.id ?? ''}`;

  useEffect(() => {
    let alive = true;
    let connected = false;
    let controller: AbortController | null = null;
    let wake = () => {};
    let asleep = false;
    let sleeper = 0;
    let release: (() => void) | null = null;

    // Junta o que mudou e busca de uma vez.
    const waiting = new Map<string, QueryKey>();
    let timer = 0;
    let flushed = 0;
    const stale = (keys: QueryKey[]) => {
      for (const key of keys) waiting.set(JSON.stringify(key), key);
      if (timer) return;
      timer = window.setTimeout(() => {
        timer = 0;
        flushed = Date.now();
        for (const queryKey of waiting.values()) void client.invalidateQueries({ queryKey });
        waiting.clear();
      }, Math.max(GATHER_MS, flushed + APART_MS - Date.now()));
    };
    const everything = () => stale(Object.values(STALE).flat());

    const listen = async () => {
      let watchdog = 0;
      const current = new AbortController();
      controller = current;
      const alive_ = () => {
        clearTimeout(watchdog);
        watchdog = window.setTimeout(() => current.abort(), SILENT_MS);
      };
      try {
        alive_();
        const reader = (await stream('/live', current.signal)).body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          alive_();
          const read = readMessages(buffer + decoder.decode(value, { stream: true }));
          buffer = read.rest;
          for (const { event, data } of read.messages) {
            if (event === 'ready') {
              connected = true;
              setLive(true);
              // Pode ter mudado coisa enquanto o canal estava fora.
              everything();
              continue;
            }
            const { t, i } = JSON.parse(data) as { t: Topic; i?: string };
            stale(STALE[t] ?? []);
            for (const handler of handlers) handler(t, i);
          }
        }
      } finally {
        clearTimeout(watchdog);
      }
    };

    const run = async () => {
      let attempt = 0;
      while (alive && session.token()) {
        if (asleep) {
          await new Promise<void>((resolve) => { wake = resolve; });
          attempt = 0;
          continue;
        }
        try {
          await listen();
        } catch (error) {
          // Papel sem o canal: fica só a consulta de tempos em tempos.
          if (error instanceof ApiError && error.status === 403) return;
        }
        if (connected) attempt = 0;
        connected = false;
        setLive(false);
        if (!alive || asleep) continue;
        await new Promise<void>((resolve) => {
          const later = window.setTimeout(resolve, retryDelay(attempt++));
          wake = () => { clearTimeout(later); resolve(); };
        });
      }
    };

    const visibility = () => {
      if (document.visibilityState === 'hidden') {
        sleeper = window.setTimeout(async () => {
          release = await stayAwake();
          if (release || document.visibilityState !== 'hidden') return;
          asleep = true;
          controller?.abort();
        }, SLEEP_MS);
        return;
      }
      clearTimeout(sleeper);
      release?.();
      release = null;
      if (!asleep) return;
      asleep = false;
      everything();
      wake();
    };
    /** Saiu ou entrou com outra conta em outra aba: o canal velho não serve. */
    const storage = (event: StorageEvent) => {
      if (event.key === 'soberano.token' || event.key === null) controller?.abort();
    };
    const online = () => wake();
    const poll = window.setInterval(() => {
      if (!connected && document.visibilityState === 'visible') everything();
    }, POLL_MS);

    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('storage', storage);
    window.addEventListener('online', online);
    void run();
    return () => {
      alive = false;
      setLive(false);
      clearTimeout(timer);
      clearTimeout(sleeper);
      clearInterval(poll);
      release?.();
      controller?.abort();
      wake();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('storage', storage);
      window.removeEventListener('online', online);
    };
  }, [client, scope]);

  return <>{children}</>;
}
