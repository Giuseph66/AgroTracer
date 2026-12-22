/** Aparência escolhida por pessoa, guardada só neste navegador. */
import { useLayoutEffect, useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type Ink = 'padrao' | 'preto' | 'mata' | 'marrom';
export type Appearance = { size: number; ink: Ink; theme: Theme };

export const SIZE = { min: 13, max: 22, base: 15 };
export const DEFAULTS: Appearance = { size: SIZE.base, ink: 'padrao', theme: 'light' };

// O script do index.html lê estas mesmas chaves antes da primeira pintura.
const PREFIX = 'soberano.aparencia.';
const LAST = `${PREFIX}ultimo`;

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
const memory = new Map<string, Appearance>();
let owner = '';
let state = { prefs: DEFAULTS, stored: true };

function read(id: string): Appearance {
  const kept = memory.get(id);
  if (kept) return kept;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') as Partial<Appearance> | null;
    return { ...DEFAULTS, ...saved };
  } catch {
    return DEFAULTS;
  }
}

function show(prefs: Appearance, stored: boolean) {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme === 'dark' || (prefs.theme === 'system' && dark.matches) ? 'dark' : 'light';
  root.dataset.ink = prefs.ink;
  root.style.setProperty('--fs', String(prefs.size / SIZE.base));
  state = { prefs, stored };
  listeners.forEach((listener) => listener());
}

dark.addEventListener('change', () => show(state.prefs, state.stored));

export function setAppearance(change: Partial<Appearance>) {
  const prefs = { ...state.prefs, ...change };
  prefs.size = Math.min(SIZE.max, Math.max(SIZE.min, prefs.size));
  memory.set(owner, prefs);
  let stored = true;
  try {
    localStorage.setItem(PREFIX + owner, JSON.stringify(prefs));
  } catch {
    stored = false;
  }
  show(prefs, stored);
}

/** Quem entrou manda na aparência; sem escolha salva, volta ao padrão. */
export function useAppearanceOwner(actorId: string) {
  useLayoutEffect(() => {
    owner = actorId;
    try {
      localStorage.setItem(LAST, actorId);
    } catch { /* sem armazenamento, vale só enquanto a aba estiver aberta */ }
    show(read(actorId), state.stored);
  }, [actorId]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useAppearance = () => useSyncExternalStore(subscribe, () => state);
