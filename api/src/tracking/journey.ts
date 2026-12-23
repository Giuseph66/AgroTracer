/**
 * A viagem contada a partir do que se sabe: o que alguém avisou (evento) e o
 * que o caminho do celular mostra. O que é automático se calcula na leitura e
 * nunca vira evento: evento é só o que uma pessoa registrou (AGENTS §3.1).
 */
import { Town, TOWNS } from './towns';
import { Fix, LIVE_MS, meters, Spot, thin, walkedKm } from './track';

/** Parado é ficar neste raio por este tempo. */
const STOP_M = 200;
const STOP_MS = 10 * 60_000;
/** Calado por este tempo, tendo andado: não se sabe por onde passou. */
const SILENT_MS = 10 * 60_000;
const SILENT_M = 1000;
/** Passou pela cidade / está chegando. */
const TOWN_M = 5000;
const NEAR_M = 15_000;
/** Quanto o aviso pode estar longe da parada medida e ainda ser dela. */
const MATCH_MS = 20 * 60_000;

/** O que o celular anotou de si mesmo (tabela `shipment_note`). */
export type Note = { kind: string; at: Date };

export const NOTE_KINDS = [
  'ALIVE', 'LOCATION_OFF', 'LOCATION_ON', 'PERMISSION_OFF', 'PERMISSION_ON', 'PHONE_OFF', 'PHONE_ON',
  'APP_CLOSED', 'AIRPLANE_ON', 'AIRPLANE_OFF', 'NET_OFF', 'NET_ON', 'MOCK_ON', 'MOCK_OFF',
  'TRACKING_OFF', 'LOGOUT',
];

/** O que um sinal de vida desfaz: o app está lá de novo. GPS desligado e posição falsa, não. */
const BACK_ALIVE = ['APP_CLOSED', 'TRACKING_OFF', 'LOGOUT', 'PHONE_OFF'];

/** Problema que continua valendo: o que o desfaz. Uma posição nova também desfaz, menos a falsa. */
const UNDONE: Record<string, string> = {
  LOCATION_OFF: 'LOCATION_ON', PERMISSION_OFF: 'PERMISSION_ON', PHONE_OFF: 'PHONE_ON',
  APP_CLOSED: '', TRACKING_OFF: '', LOGOUT: '', MOCK_ON: 'MOCK_OFF',
};

export function trouble(notes: Note[], last: Fix | undefined): Note | null {
  const open = notes.filter((note) => note.kind in UNDONE &&
    !notes.some((later) => later.at >= note.at &&
      (later.kind === UNDONE[note.kind] || (later.kind === 'ALIVE' && later.at > note.at && BACK_ALIVE.includes(note.kind)))) &&
    (note.kind === 'MOCK_ON' || !last || last.recordedAt.getTime() <= note.at.getTime() + 60_000));
  return open.sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;
}

export type Said = {
  id: string;
  kind: string;
  reason: string | null;
  place: string;
  note: string | null;
  occurredAt: Date;
  lat: number | null;
  lon: number | null;
  loadedCount: number | null;
  expectedCount: number | null;
  byDriver: boolean;
};

export type Item = {
  id: string;
  kind: string;
  /** `SAID`: alguém avisou. `AUTO`: saiu do caminho do celular. `PHONE`: o celular anotou. `TRIP`: registro da viagem. */
  source: 'SAID' | 'AUTO' | 'TRIP' | 'PHONE';
  at: Date;
  until?: Date;
  minutes?: number;
  ongoing?: boolean;
  town?: string | null;
  place?: string | null;
  reason?: string | null;
  note?: string | null;
  lat: number | null;
  lon: number | null;
  byDriver?: boolean;
  loadedCount?: number | null;
  expectedCount?: number | null;
};

export type Stop = { from: Date; to: Date; lat: number; lon: number; ongoing: boolean };

/** Nome de lugar para um ponto; nulo longe de qualquer cidade da lista. */
export function townAt(spot: Spot): string | null {
  let best: Town | undefined;
  let far = Infinity;
  for (const town of TOWNS) {
    const distance = meters(spot, town);
    if (distance < far) [best, far] = [town, distance];
  }
  if (!best || far > 40_000) return null;
  return far <= TOWN_M ? `em ${best.name}` : `a ${Math.round(far / 1000)} km de ${best.name}`;
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

/** Sede do município, para destino sem ponto marcado. */
export function seatOf(municipality: string | null, uf: string | null): Spot | null {
  if (!municipality || !uf) return null;
  return TOWNS.find((town) => town.uf === uf && plain(town.name) === plain(municipality)) ?? null;
}

export function findStops(fixes: Fix[], now: number): Stop[] {
  const stops: Stop[] = [];
  for (let i = 0; i < fixes.length;) {
    let j = i + 1;
    // Um buraco corta a parada: quem sumiu e voltou ao mesmo lugar não estava "parado".
    while (j < fixes.length && meters(fixes[i], fixes[j]) < STOP_M && since(fixes[j - 1], fixes[j]) <= SILENT_MS) j++;
    const [from, to] = [fixes[i].recordedAt, fixes[j - 1].recordedAt];
    if (to.getTime() - from.getTime() >= STOP_MS) {
      stops.push({
        from, to, lat: fixes[i].lat, lon: fixes[i].lon,
        ongoing: j === fixes.length && now - to.getTime() < LIVE_MS,
      });
      i = j;
    } else {
      i++;
    }
  }
  return stops;
}

const since = (a: Fix, b: Fix) => b.recordedAt.getTime() - a.recordedAt.getTime();

/** O celular deu sinal de vida o tempo todo entre os dois pontos. */
function covered(a: Fix, b: Fix, alive: number[]) {
  let at = a.recordedAt.getTime();
  for (const time of alive) {
    if (time <= at || time >= b.recordedAt.getTime()) continue;
    if (time - at > SILENT_MS) return false;
    at = time;
  }
  return b.recordedAt.getTime() - at <= SILENT_MS;
}

/** Buraco: tempo demais sem ponto, tendo andado ou sem nenhum sinal de vida. */
const gap = (a: Fix, b: Fix, alive: number[]) =>
  since(a, b) > SILENT_MS && (meters(a, b) > SILENT_M || !covered(a, b, alive));

type Line = { dashed: boolean; fake?: boolean; points: [number, number][] };

/**
 * Linha cheia onde houve ponto; tracejada onde não há nenhum (só se sabe o
 * começo e o fim). Posição falsa sai marcada, e não como caminho normal.
 */
export function lines(runs: Fix[][], alive: number[] = [], faked: (fix: Fix) => boolean = () => false): Line[] {
  const out: Line[] = [];
  let solid: Fix[] = [];
  let fake = false;
  let previous: Fix | undefined;
  const at = (fix: Fix): [number, number] => [fix.lat, fix.lon];
  const close = () => {
    if (solid.length > 1) out.push({ dashed: false, ...(fake && { fake }), points: thin(solid, 1500).map(at) });
    solid = [];
  };
  for (const run of runs) {
    for (const [i, fix] of run.entries()) {
      if (previous && (i === 0 || gap(previous, fix, alive))) {
        close();
        out.push({ dashed: true, points: [at(previous), at(fix)] });
      } else if (faked(fix) !== fake && previous) {
        solid.push(fix);
        close();
      }
      fake = faked(fix);
      solid.push(fix);
      previous = fix;
    }
  }
  close();
  return out;
}

/** Para onde o caminhão vai: o do GPS andando; senão, o último trecho percorrido. */
export function headingOf(fixes: Fix[]): number | null {
  const last = fixes[fixes.length - 1];
  if (!last) return null;
  if (last.heading != null && (last.speedKmh ?? 0) >= 5) return Math.round(last.heading);
  for (let i = fixes.length - 2; i >= 0; i--) {
    const from = fixes[i];
    if (meters(from, last) < 150) continue;
    const rad = Math.PI / 180;
    const y = Math.sin((last.lon - from.lon) * rad) * Math.cos(last.lat * rad);
    const x = Math.cos(from.lat * rad) * Math.sin(last.lat * rad) -
      Math.sin(from.lat * rad) * Math.cos(last.lat * rad) * Math.cos((last.lon - from.lon) * rad);
    return Math.round((Math.atan2(y, x) / rad + 360) % 360);
  }
  return null;
}

export type TripFacts = {
  originName: string;
  originSpot: Spot | null;
  destinationName: string | null;
  destinationSpot: Spot | null;
  dispatchedAt: Date | null;
  receivedAt: Date | null;
  cancelledAt: Date | null;
};

/** Onde estava na hora do aviso, se o aviso não trouxe o ponto. */
function fixAt(fixes: Fix[], at: Date): Fix | null {
  let best: Fix | null = null;
  let gap = 10 * 60_000;
  for (const fix of fixes) {
    const off = Math.abs(fix.recordedAt.getTime() - at.getTime());
    if (off <= gap) [best, gap] = [fix, off];
  }
  return best;
}

export function journey(runs: Fix[][], said: Said[], trip: TripFacts, now = Date.now(), notes: Note[] = []) {
  const fixes = runs.flat();
  const last = fixes[fixes.length - 1];
  const open = !trip.receivedAt && !trip.cancelledAt;
  const stops = findStops(fixes, open ? now : Infinity);
  const items: Item[] = [];
  const spot = (at: Spot | null | undefined) => ({ lat: at?.lat ?? null, lon: at?.lon ?? null });
  const where = (at: Spot | null) => at ? townAt(at) : null;
  const inOrder = [...notes].sort((a, b) => a.at.getTime() - b.at.getTime());
  const alive = inOrder.filter((note) => note.kind === 'ALIVE').map((note) => note.at.getTime());
  const faked = (fix: Fix) => {
    let on = false;
    for (const note of inOrder) {
      if (note.at > fix.recordedAt) break;
      if (note.kind === 'MOCK_ON') on = true;
      if (note.kind === 'MOCK_OFF') on = false;
    }
    return on;
  };
  for (const [i, note] of inOrder.entries()) {
    if (note.kind === 'ALIVE') continue;
    const own = fixAt(fixes, note.at);
    items.push({ id: `phone-${i}`, kind: note.kind, source: 'PHONE', at: note.at, town: where(own), ...spot(own) });
  }

  if (trip.dispatchedAt) {
    items.push({ id: 'left', kind: 'DEPARTED', source: 'TRIP', at: trip.dispatchedAt, place: trip.originName, ...spot(trip.originSpot ?? fixes[0]) });
  }
  if (trip.receivedAt) {
    items.push({ id: 'arrived', kind: 'ARRIVED', source: 'TRIP', at: trip.receivedAt, place: trip.destinationName, ...spot(trip.destinationSpot) });
  }
  if (trip.cancelledAt) items.push({ id: 'cancelled', kind: 'CANCELLED', source: 'TRIP', at: trip.cancelledAt, lat: null, lon: null });

  const claimed = new Set<Stop>();
  for (const notice of said) {
    const own = notice.lat !== null && notice.lon !== null
      ? { lat: notice.lat, lon: notice.lon } : fixAt(fixes, notice.occurredAt);
    const item: Item = {
      id: notice.id, kind: notice.kind, source: 'SAID', at: notice.occurredAt, place: notice.place,
      reason: notice.reason, note: notice.note, byDriver: notice.byDriver,
      loadedCount: notice.loadedCount, expectedCount: notice.expectedCount,
      town: where(own), ...spot(own),
    };
    // "Parei" dito e parada medida são a mesma coisa: uma linha, com tempo e motivo.
    if (notice.kind === 'STOPPED') {
      const t = notice.occurredAt.getTime();
      const stop = stops.find((s) => !claimed.has(s) && t >= s.from.getTime() - MATCH_MS && t <= s.to.getTime() + MATCH_MS);
      if (stop) {
        claimed.add(stop);
        Object.assign(item, stopSpan(stop, now), spot(stop), { town: where(stop) });
      }
    }
    items.push(item);
  }

  for (const [i, stop] of stops.entries()) {
    if (!claimed.has(stop)) {
      items.push({ id: `stop-${i}`, kind: 'STOPPED', source: 'AUTO', ...stopSpan(stop, now), town: where(stop), ...spot(stop) });
    }
    const resumed = said.some((n) => n.kind === 'RESUMED' && Math.abs(n.occurredAt.getTime() - stop.to.getTime()) < MATCH_MS);
    const moved = last && last.recordedAt > stop.to;
    if (moved && !resumed) {
      items.push({ id: `resume-${i}`, kind: 'RESUMED', source: 'AUTO', at: stop.to, town: where(stop), ...spot(stop) });
    }
  }

  // Cidades no caminho, menos a da saída e a da chegada.
  const ends = [trip.originSpot, trip.destinationSpot].filter((s): s is Spot => !!s);
  for (const town of TOWNS) {
    if (ends.some((end) => meters(end, town) < 10_000)) continue;
    const near = fixes.find((fix) => meters(fix, town) <= TOWN_M);
    if (near) {
      items.push({ id: `passed-${town.name}`, kind: 'PASSED', source: 'AUTO', at: near.recordedAt, place: town.name, lat: near.lat, lon: near.lon });
    }
  }

  const goal = trip.destinationSpot;
  if (goal) {
    const near = fixes.find((fix) => meters(fix, goal) <= NEAR_M);
    if (near) items.push({ id: 'near', kind: 'NEAR', source: 'AUTO', at: near.recordedAt, place: trip.destinationName, lat: near.lat, lon: near.lon });
  }

  for (let i = 1; i < fixes.length; i++) {
    const [a, b] = [fixes[i - 1], fixes[i]];
    const hole = gap(a, b, alive);
    if (hole || since(a, b) > SILENT_MS) {
      items.push({
        id: `silent-${i}`, kind: hole ? 'NO_SIGNAL' : 'NO_GPS', source: 'AUTO', at: a.recordedAt, until: b.recordedAt,
        minutes: Math.round((b.recordedAt.getTime() - a.recordedAt.getTime()) / 60_000), town: where(a), lat: a.lat, lon: a.lon,
      });
    }
  }
  items.sort((a, b) => a.at.getTime() - b.at.getTime());

  const walked = walkedKm(runs);
  const leftKm = open && goal && last ? Math.round(meters(last, goal) / 100) / 10 : null;
  const heard = alive[alive.length - 1];
  const fresh = !!last && now - last.recordedAt.getTime() < LIVE_MS;
  const breathing = heard !== undefined && now - heard < LIVE_MS;
  const live = open && !!last && (fresh || breathing);
  const stopped = stops.find((s) => s.ongoing);
  return {
    items,
    lines: lines(runs, alive, faked),
    /** Ligado, mas sem GPS desde o último ponto. */
    noGpsSince: open && !fresh && breathing && last ? last.recordedAt : null,
    trouble: open ? trouble(inOrder, last) : null,
    last: last ? {
      lat: last.lat, lon: last.lon, recordedAt: last.recordedAt, speedKmh: last.speedKmh,
      heading: headingOf(fixes), town: townAt(last),
    } : null,
    live,
    stoppedSince: stopped?.from ?? null,
    walkedKm: walked,
    /** Em linha reta: por estrada é sempre mais. */
    leftKm,
    etaAt: live && fresh && leftKm !== null ? eta(fixes, stops, walked, leftKm, now) : null,
  };
}

function stopSpan(stop: Stop, now: number) {
  const until = stop.ongoing ? new Date(now) : stop.to;
  return { at: stop.from, until, minutes: Math.round((until.getTime() - stop.from.getTime()) / 60_000), ongoing: stop.ongoing };
}

/** Pelo ritmo andando até aqui, com a folga da estrada sobre a linha reta. Estimativa. */
function eta(fixes: Fix[], stops: Stop[], walked: number, left: number, now: number): Date | null {
  const still = stops.reduce((sum, s) => sum + s.to.getTime() - s.from.getTime(), 0);
  const hours = (fixes[fixes.length - 1].recordedAt.getTime() - fixes[0].recordedAt.getTime() - still) / 3_600_000;
  if (walked < 10 || hours <= 0) return null;
  const speed = walked / hours;
  return speed < 20 || speed > 110 ? null : new Date(now + (left * 1.25 / speed) * 3_600_000);
}
