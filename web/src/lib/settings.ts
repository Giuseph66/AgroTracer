/** Ajustes da organização e preferências da pessoa. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { get, send } from './api';
import {
  adoptAppearance, appearanceSent, uploadAppearance, useAppearance, useAppearanceOwner, type Appearance, type Motion,
} from './appearance';
import { useAuth } from './auth';

export type TroughGrade = { score: number; label: string; adjustPct: number | null };

export type Settings = {
  'alerts.documentDays': number;
  'alerts.gtaDays': number;
  'alerts.noWeightDays': number;
  'alerts.calvingDays': number;
  'alerts.withdrawalDays': number;
  'alerts.silentDeviceDays': number;
  'alerts.examDays': number;
  'alerts.weaningMonths': number;
  'herd.targetWeightKg': number | null;
  'shipment.requireGta': 'WARN' | 'BLOCK';
  'shipment.requireInvoice': 'OFF' | 'WARN' | 'BLOCK';
  'shipment.requireLoaded': 'WARN' | 'BLOCK';
  'tracking.enabled': boolean;
  'tracking.intervalSeconds': number;
  'trough.scale': TroughGrade[];
};

/** Quem pode mudar é decisão da API: a tela só obedece `canEdit`. */
export type SettingsAnswer = { values: Settings; defaults: Settings; canEdit: boolean };

export const useSettings = () => useQuery({
  queryKey: ['settings'],
  staleTime: 5 * 60_000,
  queryFn: async () => (await get<{ data: SettingsAnswer }>('/settings')).data,
});

type Term = Extract<keyof Settings, `alerts.${string}`>;
/** Prazo (em dias, salvo o desmame, em meses) escolhido pela organização; `standard` só enquanto a resposta não chega. */
export const useTerm = (key: Term, standard: number): number => useSettings().data?.values[key] ?? standard;

export type Preferences = {
  appearance?: Pick<Appearance, 'size' | 'ink' | 'theme'>;
  motion?: Motion;
  startPage?: string;
  mutedAlerts?: string[];
  toursDone?: string[];
  checklistHidden?: boolean;
  panel?: { order: string[]; hidden: string[] };
};

const PREFERENCES = ['preferences'];

export function usePreferences() {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: PREFERENCES,
    staleTime: 60_000,
    queryFn: async () => (await get<{ data: Preferences }>('/me/preferences')).data,
  });
  /** Aparece na hora; se a conta recusar, volta ao que estava guardado. */
  const save = useMutation({
    mutationFn: async (change: Preferences) => (await send<{ data: Preferences }>('PATCH', '/me/preferences', change)).data,
    onMutate: async (change) => {
      // Leitura pedida antes da mudança não pode chegar depois e desfazê-la.
      await client.cancelQueries({ queryKey: PREFERENCES });
      client.setQueryData<Preferences>(PREFERENCES, (current) => current && { ...current, ...change });
    },
    onSuccess: (data) => client.setQueryData(PREFERENCES, data),
    onError: () => client.invalidateQueries({ queryKey: PREFERENCES }),
  });
  return { ...query, save };
}

/**
 * Liga a aparência à conta. Devolve falso enquanto este navegador não souber
 * como a pessoa gosta da tela: abrir antes faria a tela trocar de cor.
 */
export function useAccountAppearance(actorId: string): boolean {
  useAppearanceOwner(actorId);
  const { prefs, unsent, known } = useAppearance();
  const { data, error, save } = usePreferences();
  const { mutate } = save;

  useEffect(() => {
    if (!data) return;
    if (data.appearance || data.motion) adoptAppearance({ ...data.appearance, ...(data.motion && { motion: data.motion }) });
    else uploadAppearance();
  }, [data]);

  // Arrastar o tamanho da letra muda várias vezes por segundo: vai só a última.
  useEffect(() => {
    if (!unsent) return;
    const timer = setTimeout(() => {
      const { size, ink, theme, motion } = prefs;
      mutate({ appearance: { size, ink, theme }, motion }, { onSuccess: () => appearanceSent(prefs) });
    }, 500);
    return () => clearTimeout(timer);
  }, [prefs, unsent, mutate]);

  return known || !!data || !!error;
}

const ARRIVED = 'soberano.chegou';

/** Entrou de novo: a página escolhida para o começo volta a valer. */
export function forgetArrival() {
  try {
    sessionStorage.removeItem(ARRIVED);
  } catch { /* sem armazenamento, abre no painel */ }
}

/**
 * Página em que o site abre. Vale uma vez por entrada: depois dela o Painel
 * continua sendo o Painel. `undefined` = ainda não se sabe; nulo = nenhuma.
 */
export function useStartPage(paths: string[]): string | null | undefined {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const { data, error } = usePreferences();
  const [arriving, setArriving] = useState(() => {
    try {
      return sessionStorage.getItem(ARRIVED) !== user.actorId;
    } catch {
      return false;
    }
  });
  const wanted = data?.startPage;
  const start = !arriving || user.support || pathname !== '/' ? null
    : data ? (wanted && wanted !== '/' && paths.includes(wanted) ? wanted : null)
      : error ? null : undefined;

  useEffect(() => {
    if (!arriving || start === undefined) return;
    setArriving(false);
    try {
      sessionStorage.setItem(ARRIVED, user.actorId);
    } catch { /* idem */ }
  }, [arriving, start, user.actorId]);
  return start;
}
