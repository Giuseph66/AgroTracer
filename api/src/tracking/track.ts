/** Contas sobre o caminho do caminhão. Nada aqui grava nem apaga. */

export type Fix = {
  lat: number;
  lon: number;
  recordedAt: Date;
  receivedAt: Date;
  speedKmh: number | null;
};

/** Sem sinal há mais que isto já não é "ao vivo". */
export const LIVE_MS = 5 * 60_000;

export function meters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Caminhão não passa de 200 km/h: é erro do GPS. Salto curto é só imprecisão. */
function jumped(a: Fix, b: Fix): boolean {
  const distance = meters(a, b);
  return distance > 200 && distance > (b.recordedAt.getTime() - a.recordedAt.getTime()) / 1000 * (200 / 3.6);
}

/** Recebe em ordem de horário e devolve só os pontos possíveis. */
export function plausible(fixes: Fix[]): Fix[] {
  let good: Fix[] = [];
  let odd: Fix[] = [];
  for (const fix of fixes) {
    const last = good[good.length - 1];
    if (!last || !jumped(last, fix)) {
      good.push(fix);
      odd = [];
      continue;
    }
    if (odd.length && jumped(odd[odd.length - 1], fix)) odd = [];
    odd.push(fix);
    // O errado era o começo: os pontos seguintes concordam entre si e não com ele.
    if (odd.length >= 3 && good.length < odd.length) {
      good = odd;
      odd = [];
    }
  }
  return good;
}

/** Caminhão parado "anda" alguns metros no GPS: só soma o que passar de 30 m. */
export function distanceKm(fixes: Fix[]): number {
  let total = 0;
  let from = fixes[0];
  for (const fix of fixes) {
    const step = meters(from, fix);
    if (step < 30) continue;
    total += step;
    from = fix;
  }
  return Math.round(total / 100) / 10;
}

/** Linha longa demais pesa no mapa: fica um ponto a cada tanto, com o primeiro e o último. */
export function thin<T>(list: T[], max = 2000): T[] {
  if (list.length <= max) return list;
  const step = (list.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => list[Math.round(i * step)]);
}
