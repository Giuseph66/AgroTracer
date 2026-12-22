/** Manhãs seguidas de cocho lambido para o trato poder subir. */
export const CLEAN_MORNINGS = 3;

export type Morning = { day: string; score: number; offeredKg: number | null };
export type Suggestion = { adjustPct: number | null; offeredKg: number | null; text: string };

const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * Manhãs de nota 0 seguidas desde o último aumento. O trato não sobe mais de uma
 * vez a cada 3 dias (extensão da South Dakota State University).
 *
 * `offeredKg` é o trato que deixou a sobra: se subiu de uma manhã para outra,
 * houve aumento. Sem a quantidade não há como saber, e o aumento sugerido na
 * terceira manhã é dado como feito. `mornings`: uma por dia, da mais antiga.
 */
export function cleanDays(mornings: Morning[], today: string): number {
  let count = 0;
  let kg: number | null = null;
  let day = '';
  for (const morning of mornings) {
    const follows = day === dayBefore(morning.day);
    day = morning.day;
    if (!follows || morning.score !== 0) {
      count = 0;
      kg = null;
    }
    if (morning.score !== 0) continue;
    const known = kg !== null && morning.offeredKg !== null;
    const raised = known && morning.offeredKg! > kg!;
    count = raised || (count >= CLEAN_MORNINGS && !known) ? 1 : count + 1;
    kg = morning.offeredKg ?? kg;
  }
  return day === today || day === dayBefore(today) ? count : 0;
}

const percent = (value: number) => `${Math.abs(value).toLocaleString('pt-BR')}%`;

/**
 * O que fazer com o trato pela última leitura de hoje. Só a da manhã com nota 0
 * (`morningClean`) autoriza aumento: a da noite não pode pedir um segundo no mesmo dia.
 */
export function suggestion(
  last: { adjustPct: number | null; offeredKg: number | null },
  clean: number,
  morningClean: boolean,
): Suggestion {
  const { adjustPct, offeredKg } = last;
  const next = (pct: number) =>
    offeredKg === null ? null : Math.round(offeredKg * (1 + pct / 100) * 10) / 10;
  if (adjustPct === null) {
    return { adjustPct, offeredKg: null, text: 'Confira a leitura antes de mudar o trato' };
  }
  if (adjustPct > 0 && !(morningClean && clean >= CLEAN_MORNINGS)) {
    const why = clean >= CLEAN_MORNINGS ? 'O aumento só vale pela leitura da manhã.'
      : clean === 0 ? `Só aumente depois de ${CLEAN_MORNINGS} manhãs seguidas de cocho lambido.`
      : `Cocho lambido em ${clean} de ${CLEAN_MORNINGS} manhãs seguidas para aumentar.`;
    return { adjustPct: 0, offeredKg: next(0), text: `Manter. ${why}` };
  }
  const text = adjustPct > 0
    ? `Aumentar ${percent(adjustPct)}. Cocho lambido há ${clean} manhãs seguidas.`
    : adjustPct < 0 ? `Diminuir ${percent(adjustPct)}` : 'Manter';
  return { adjustPct, offeredKg: next(adjustPct), text };
}
