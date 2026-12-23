/**
 * Quando um lote chega no peso de venda, pelo ganho já medido. Só entram os
 * animais com peso e ganho medidos; cada um conta a partir do próprio peso, e a
 * data é a do dia em que a média deles alcança o alvo.
 */
import { date, plural } from './format.ts';

const DAY = 86_400_000;
/** Projeção além disto não ajuda a decidir nada. */
const FAR_DAYS = 730;

type Weighed = {
  lastWeightKg: string | number | null;
  lastWeightAt: string | null;
  gmdKgDay: string | number | null;
};

export type Forecast = { measured: number; total: number; date: string | null } & (
  { state: 'NO_GAIN' | 'NOT_GAINING' | 'READY' | 'FAR' | 'CHECK' | 'DATE' });

export function saleForecast(animals: Weighed[], target: number, today: string): Forecast {
  const measured = animals.flatMap((animal) => {
    if (animal.lastWeightKg === null || !animal.lastWeightAt || animal.gmdKgDay === null) return [];
    return [{ kg: Number(animal.lastWeightKg), day: Date.parse(animal.lastWeightAt.slice(0, 10)) / DAY, gain: Number(animal.gmdKgDay) }];
  });
  const base = { measured: measured.length, total: animals.length, date: null };
  // Todos pesados e a média já no alvo: não precisa de ganho para saber.
  const weights = animals.flatMap((animal) => animal.lastWeightKg === null ? [] : [Number(animal.lastWeightKg)]);
  if (weights.length > 0 && weights.length === animals.length
    && weights.reduce((sum, kg) => sum + kg, 0) / weights.length >= target) return { ...base, state: 'READY' };
  if (measured.length === 0) return { ...base, state: 'NO_GAIN' };
  const mean = (value: (item: typeof measured[number]) => number) =>
    measured.reduce((sum, item) => sum + value(item), 0) / measured.length;
  if (mean((item) => item.kg) >= target) return { ...base, state: 'READY' };
  const gain = mean((item) => item.gain);
  if (gain <= 0) return { ...base, state: 'NOT_GAINING' };
  // peso médio no dia t = média(peso − ganho × dia da pesagem) + ganho médio × t
  const day = Math.ceil((target - mean((item) => item.kg - item.gain * item.day)) / gain);
  const now = Date.parse(today) / DAY;
  if (day - now > FAR_DAYS) return { ...base, state: 'FAR' };
  const when = new Date(day * DAY).toISOString().slice(0, 10);
  return { ...base, date: when, state: day <= now ? 'CHECK' : 'DATE' };
}

/** A resposta em uma linha, e em quantos animais ela se apoia. */
export function saleText({ state, date: when, measured, total }: Forecast): { main: string; basis: string } {
  const main = {
    NO_GAIN: 'Falta pesar',
    NOT_GAINING: 'Sem ganho de peso',
    READY: 'Já está no peso',
    FAR: 'Mais de 2 anos',
    CHECK: 'Pese para confirmar',
    DATE: date(when),
  }[state];
  const basis = state === 'NO_GAIN'
    ? 'Cada animal precisa de dois pesos em dias diferentes.'
    : state === 'READY' && measured < total ? 'Pela média do último peso de cada animal.'
    : `${state === 'CHECK' ? `Pela conta, chegou em ${date(when)}. ` : ''}Pela média de ${measured} de ${plural(total, 'animal', 'animais')} com ganho medido.`;
  return { main, basis };
}
