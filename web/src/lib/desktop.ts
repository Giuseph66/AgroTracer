/**
 * Aviso do navegador com o site em outra aba. Só se a pessoa ligar, e a escolha
 * é deste navegador: a permissão também é.
 */
import { useSyncExternalStore } from 'react';

import { whenHidden } from './live';

const key = (actorId: string) => `soberano.notify.${actorId}`;
const watchers = new Set<() => void>();
let owner = '';

export const canNotify = () => 'Notification' in window;

export function wantsNotify(actorId: string): boolean {
  try {
    return canNotify() && Notification.permission === 'granted' && localStorage.getItem(key(actorId)) === '1';
  } catch {
    return false;
  }
}

/** Devolve falso quando o navegador não deixa. */
export async function setNotify(actorId: string, on: boolean): Promise<boolean> {
  if (on && (await Notification.requestPermission()) !== 'granted') return false;
  try {
    if (on) localStorage.setItem(key(actorId), '1');
    else localStorage.removeItem(key(actorId));
  } catch {
    return false;
  }
  watchers.forEach((watch) => watch());
  return true;
}

export function useNotify(actorId: string): boolean {
  owner = actorId;
  return useSyncExternalStore(
    (watch) => { watchers.add(watch); return () => { watchers.delete(watch); }; },
    () => wantsNotify(actorId),
  );
}

// Com o aviso ligado, uma aba escondida continua ouvindo (só uma: o navegador
// limita conexões); as outras largam o canal como sempre.
whenHidden(() => new Promise((resolve) => {
  if (!wantsNotify(owner) || !navigator.locks) return resolve(null);
  void navigator.locks.request('soberano-aviso', { ifAvailable: true }, (lock) => {
    if (!lock) {
      resolve(null);
      return undefined;
    }
    return new Promise<void>((release) => resolve(release));
  });
}));
