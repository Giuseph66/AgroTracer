/** Contas sobre o caminho do caminhão. Nada aqui grava nem apaga. */

export type Fix = {
  lat: number;
  lon: number;
  recordedAt: Date;
  receivedAt: Date;
  speedKmh: number | null;
  heading?: number | null;
};

export type Spot = { lat: number; lon: number };

/** Sem sinal há mais que isto já não é "ao vivo". */
export const LIVE_MS = 5 * 60_000;

/** Depois de tanto tempo calado, o teto de velocidade é o de uma média de estrada. */
const LONG_GAP_S = 30 * 60;

/** Buraco maior que isto não se mede em linha reta: não se sabe por onde foi. */
const UNMEASURED_M = 150_000;

/** Quantos pontos coerentes entre si bastam para acreditar num lugar novo. */
const CONFIRM = 3;

export function meters(a: Spot, b: Spot): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Caminhão não passa de 200 km/h: é erro do GPS. Salto curto é só imprecisão. */
export function jumped(a: Fix, b: Fix): boolean {
  const distance = meters(a, b);
  const seconds = (b.recordedAt.getTime() - a.recordedAt.getTime()) / 1000;
  const top = (seconds > LONG_GAP_S ? 110 : 200) / 3.6;
  return distance > 200 && distance > seconds * top;
}

/**
 * Recebe em ordem de horário e devolve os trechos possíveis: entre um trecho e
 * o seguinte há um salto que o caminhão não faz. Um ponto solto errado sai; um
 * lugar novo confirmado por três pontos seguidos passa a valer, mesmo que o
 * trecho antigo seja bem maior (celular trocado, viagem retomada longe dali).
 */
export function segments<T extends Fix>(fixes: T[]): T[][] {
  const runs: T[][] = [];
  let run: T[] = [];
  let odd: T[] = [];
  for (const fix of fixes) {
    const last = run[run.length - 1];
    if (!last || !jumped(last, fix)) {
      run.push(fix);
      odd = [];
      continue;
    }
    if (odd.length && jumped(odd[odd.length - 1], fix)) odd = [];
    odd.push(fix);
    if (odd.length >= CONFIRM) {
      runs.push(run);
      run = odd;
      odd = [];
    }
  }
  if (run.length) runs.push(run);
  // O errado era o começo.
  if (runs.length > 1 && runs[0].length < CONFIRM) runs.shift();
  // Foi "lá" por poucos minutos e voltou para onde estava: era o GPS.
  for (let i = 1; i < runs.length - 1; i++) {
    const [before, glitch, after] = [runs[i - 1], runs[i], runs[i + 1]];
    const lasted = glitch[glitch.length - 1].recordedAt.getTime() - glitch[0].recordedAt.getTime();
    if (lasted < 15 * 60_000 && !jumped(before[before.length - 1], after[0])) {
      runs.splice(i - 1, 3, [...before, ...after]);
      i--;
    }
  }
  return runs;
}

/** Todos os pontos possíveis, em ordem. O último é onde o caminhão está. */
export function plausible<T extends Fix>(fixes: T[]): T[] {
  return segments(fixes).flat();
}

/** Caminhão parado "anda" alguns metros no GPS: só soma o que passar de 30 m. */
export function distanceKm(fixes: Fix[]): number {
  let total = 0;
  let from = fixes[0];
  for (const fix of fixes) {
    const step = meters(from, fix);
    if (step < 30) continue;
    if (step <= UNMEASURED_M) total += step;
    from = fix;
  }
  return Math.round(total / 100) / 10;
}

/** Distância andada somando trecho a trecho: o salto entre eles não conta. */
export function walkedKm(runs: Fix[][]): number {
  return Math.round(runs.reduce((sum, run) => sum + distanceKm(run), 0) * 10) / 10;
}

/** Linha longa demais pesa no mapa: fica um ponto a cada tanto, com o primeiro e o último. */
export function thin<T>(list: T[], max = 2000): T[] {
  if (list.length <= max) return list;
  const step = (list.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => list[Math.round(i * step)]);
}
