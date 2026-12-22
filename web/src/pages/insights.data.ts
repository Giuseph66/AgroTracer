import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { get } from '../lib/api';

export type WeightInsight = {
  months: { month: string; weighed: number; average: number | null; compared: number; gain: number | null }[];
  gain: number | null;
  compared: number;
  lots: { lot: string | null; animals: number; gain: number }[];
  total: number;
  weighed: number;
  bandKg: number;
  bands: { from: number; count: number }[];
  target: number | null;
  ready: number | null;
  lastOn: string | null;
};

/** Bloco nulo = a pessoa não vê aquela área. */
export type Insights = {
  from: string;
  today: string;
  months: string[];
  herd: {
    opening: number;
    closing: number;
    months: {
      month: string; born: number; bought: number; registered: number; arrived: number;
      died: number; slaughtered: number; left: number; balance: number;
    }[];
    deathCauses: { cause: string; count: number }[];
  } | null;
  ages: { total: number; unknown: number; phases: { id: string; F: number; M: number }[] } | null;
  weight: WeightInsight | null;
  vaccines: {
    animals: number; late: number; unknown: number;
    rules: { id: string; name: string; ok: number; soon: number; late: number; unknown: number }[];
  } | null;
  reproduction: {
    females: number;
    situations: Record<'PREGNANT' | 'SERVED' | 'OPEN' | 'CALVED' | 'NONE', number>;
    overdue: number; withoutDate: number; later: number;
    calvings: { month: string; count: number }[];
  } | null;
  paddocks: {
    withoutPaddock: number;
    paddocks: { id: string; name: string; areaHa: number; animals: number; weighed: number; perHa: number | null; unitsPerHa: number | null }[];
  } | null;
  trough: {
    days: string[];
    paddocks: { id: string; name: string; readings: { day: string; score: number; meaning: string; moment: string }[] }[];
    lastOn: string | null;
  } | null;
  trips: {
    trips: number; animals: number; finished: number; averageHours: number | null; lastOn: string | null;
    months: { month: string; out: number; in: number; animals: number; averageHours: number | null }[];
  } | null;
  people: { id: string; name: string; count: number; lastOn: string }[] | null;
};

/** Trocar o período mantém os gráficos de antes na tela até chegarem os novos. */
export const useInsights = (days: number) => useQuery({
  queryKey: ['insights', days],
  queryFn: async () => (await get<{ data: Insights }>(`/insights?days=${days}`)).data,
  placeholderData: keepPreviousData,
});

export const useWeightInsight = (enabled: boolean) => useQuery({
  queryKey: ['insights', 'weight'],
  queryFn: async () => (await get<{ data: Pick<Insights, 'months' | 'weight'> }>('/insights?days=180&only=weight')).data,
  enabled,
});

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const LONG = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const index = (month: string) => Number(month.slice(5, 7)) - 1;

export const monthShort = (month: string) => MONTHS[index(month)]!;
export const monthLong = (month: string) => `${LONG[index(month)]} de ${month.slice(0, 4)}`;
