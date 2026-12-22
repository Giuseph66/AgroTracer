/** Aparência de cada pessoa. O navegador guarda uma cópia para a primeira pintura; quem manda é a conta (`lib/settings.ts`). */
import { useLayoutEffect, useSyncExternalStore } from 'react';

export type Theme = 'light' | 'dark' | 'system';
export type Ink = 'padrao' | 'preto' | 'mata' | 'marrom';
export type Motion = 'normal' | 'menos';
export type Appearance = { size: number; ink: Ink; theme: Theme; motion: Motion };

export const SIZE = { min: 13, max: 22, base: 15 };
export const DEFAULTS: Appearance = { size: SIZE.base, ink: 'padrao', theme: 'light', motion: 'normal' };

// O script do index.html lê estas mesmas chaves antes da primeira pintura.
const PREFIX = 'soberano.aparencia.';
const LAST = `${PREFIX}ultimo`;

/** `known`: este navegador já conhece a escolha da pessoa. `unsent`: falta guardar na conta. */
type State = { prefs: Appearance; known: boolean; unsent: boolean; stored: boolean };

const dark = window.matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();
const memory = new Map<string, State>();
let owner = '';
let state: State = { prefs: DEFAULTS, known: false, unsent: false, stored: true };

function read(id: string): State {
  const kept = memory.get(id);
  if (kept) return kept;
  try {
    const saved = JSON.parse(localStorage.getItem(PREFIX + id) ?? 'null') as (Partial<Appearance> & { unsent?: boolean }) | null;
    const { unsent = false, ...prefs } = saved ?? {};
    return { prefs: { ...DEFAULTS, ...prefs }, known: !!saved, unsent, stored: true };
  } catch {
    return { prefs: DEFAULTS, known: false, unsent: false, stored: true };
  }
}

function show(next: State) {
  const { prefs } = next;
  const root = document.documentElement;
  root.dataset.theme = prefs.theme === 'dark' || (prefs.theme === 'system' && dark.matches) ? 'dark' : 'light';
  root.dataset.ink = prefs.ink;
  root.dataset.motion = prefs.motion;
  root.style.setProperty('--fs', String(prefs.size / SIZE.base));
  state = next;
  listeners.forEach((listener) => listener());
}

dark.addEventListener('change', () => show(state));

function keep(prefs: Appearance, unsent: boolean) {
  let stored = true;
  try {
    localStorage.setItem(PREFIX + owner, JSON.stringify({ ...prefs, unsent }));
  } catch {
    stored = false;
  }
  const next = { prefs, known: true, unsent, stored };
  memory.set(owner, next);
  show(next);
}

export function setAppearance(change: Partial<Appearance>) {
  const prefs = { ...state.prefs, ...change };
  prefs.size = Math.min(SIZE.max, Math.max(SIZE.min, prefs.size));
  keep(prefs, true);
}

/** O que veio da conta. Escolha feita aqui e ainda não enviada vale mais. */
export function adoptAppearance(saved: Partial<Appearance>) {
  if (!state.unsent) keep({ ...DEFAULTS, ...saved }, false);
}

/** Este navegador tem uma escolha que a conta ainda não conhece. */
export const uploadAppearance = () => {
  if (state.known && !state.unsent) keep(state.prefs, true);
};

export function appearanceSent(sent: Appearance) {
  if (state.prefs === sent) keep(sent, false);
}

/** Quem entrou manda na aparência; sem escolha salva, volta ao padrão. */
export function useAppearanceOwner(actorId: string) {
  useLayoutEffect(() => {
    owner = actorId;
    try {
      localStorage.setItem(LAST, actorId);
    } catch { /* sem armazenamento, vale só enquanto a aba estiver aberta */ }
    show(read(actorId));
  }, [actorId]);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const useAppearance = () => useSyncExternalStore(subscribe, () => state);
