/**
 * Regras da busca e dos filtros das telas, sem React, para serem testadas sozinhas.
 */
import { plain } from './text.ts';

/** O que se procura num item: junta o que existe e ignora o que falta. */
export const words = (...parts: (string | number | null | undefined | false)[]) =>
  parts.filter((part) => part !== null && part !== undefined && part !== false && part !== '').join(' ');

/** Cada palavra escrita precisa aparecer em algum lugar do texto, sem ligar para acento. */
export function hasWords(text: string, query: string): boolean {
  const all = plain(text);
  return plain(query).split(' ').filter(Boolean).every((word) => all.includes(word));
}

/** A placa acha com e sem o traço. */
export function plate(value: string | null | undefined): string {
  if (!value) return '';
  const bare = value.replace(/[^a-z0-9]/gi, '');
  return `${value} ${bare} ${bare.slice(0, 3)}-${bare.slice(3)}`;
}

/** Dia (AAAA-MM-DD) dentro do período; com período pedido, quem não tem dia fica de fora. */
export function inPeriod(day: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  if (!day) return false;
  return (!from || day >= from) && (!to || day <= to);
}

// ------------------------------------------------------------------ pastos

export const STOCKING = [
  { id: 'vazio', label: 'Sem animais' },
  { id: 'ate1', label: 'Até 1 animal por ha' },
  { id: 'de1a2', label: 'Mais de 1, até 2 por ha' },
  { id: 'mais2', label: 'Mais de 2 por ha' },
] as const;

/** Faixa de lotação pelo número; sem tamanho não dá para calcular. */
export function stockingOf(animals: number, areaHa: number | null): (typeof STOCKING)[number]['id'] | null {
  if (animals === 0) return 'vazio';
  if (!areaHa) return null;
  const perHa = animals / areaHa;
  return perHa <= 1 ? 'ate1' : perHa <= 2 ? 'de1a2' : 'mais2';
}

export type Resting = {
  id: string; name: string; animals: number; areaHa: number | null;
  /** Do rodízio: nulo ou ausente quando o sistema não sabe. */
  turn?: { occupied: boolean; since: string | null };
};

/**
 * Para onde levar o gado: o pasto vazio que descansa há mais tempo; no empate,
 * o maior. Sem a data do descanso o pasto não entra, e desocupado hoje ainda
 * não descansou.
 */
export function nextPaddock(paddocks: Resting[], today: string) {
  const empty = paddocks.filter((item) => item.animals === 0 && !item.turn?.occupied);
  const rested = empty.flatMap((item) => {
    const since = item.turn?.since;
    return since ? [{ ...item, days: Math.round((Date.parse(today) - Date.parse(since)) / 86_400_000) }] : [];
  }).sort((a, b) => b.days - a.days || (b.areaHa ?? 0) - (a.areaHa ?? 0) || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  const best = rested[0];
  if (!best || best.days < 1) return null;
  return {
    id: best.id, name: best.name, days: best.days, areaHa: best.areaHa,
    /** Outros vazios com data, para dizer com quem foi comparado. */
    others: rested.length - 1,
    tied: rested.slice(1).filter((item) => item.days === best.days).map((item) => item.name),
    /** No empate, só vale dizer que é o maior quando é mesmo. */
    largest: best.areaHa !== null && rested.slice(1).filter((item) => item.days === best.days)
      .every((item) => item.areaHa !== null && item.areaHa < best.areaHa!),
    /** Vazios sem registro de descanso: ficaram de fora. */
    unknown: empty.length - rested.length,
  };
}

// -------------------------------------------------------------- calendário

export type DueState = 'atrasado' | 'janela' | 'porvir' | 'emdia' | 'semdata';

/** `OK` com dia marcado ainda vai vencer; sem dia, a pessoa já está em dia. */
export function dueState(animal: { status: 'LATE' | 'SOON' | 'OK' | 'UNKNOWN'; dueOn: string | null }): DueState {
  if (animal.status === 'LATE') return 'atrasado';
  if (animal.status === 'SOON') return 'janela';
  if (animal.status === 'UNKNOWN') return 'semdata';
  return animal.dueOn ? 'porvir' : 'emdia';
}

// ------------------------------------------------------------------ exames

export type ExamState = 'esperando' | 'demorando' | 'respondido';

/** "Demorando" também está esperando: quem filtra por esperando vê os dois. */
export function examIn(state: ExamState | '', daysWaiting: number | null, longWait: number): boolean {
  if (!state) return true;
  if (state === 'respondido') return daysWaiting === null;
  return daysWaiting !== null && (state === 'esperando' || daysWaiting >= longWait);
}

// --------------------------------------------------------------- embarques

export type ShipmentLike = { status: string; late: boolean; gtaNumber: string | null; discrepancyCount: number; missingCount: number };

export function shipmentIn(situation: string, row: ShipmentLike): boolean {
  switch (situation) {
    case 'atrasado': return row.late;
    case 'sem-gta': return !row.gtaNumber;
    case 'no-prazo': return !row.late;
    case 'recebido': return row.status === 'RECEIVED';
    case 'divergencia': return row.status === 'RECEIVED_WITH_DISCREPANCY' || row.missingCount > 0 || row.discrepancyCount > 0;
    case 'cancelado': return row.status === 'CANCELLED';
    default: return true;
  }
}

// ------------------------------------------------------------- busca do alto

/** Um item achado fora da tela: para onde ir e, se preciso, o que já vai escrito na busca de lá. */
export type Found = { key: string; kind: string; label: string; path: string; busca?: string };

export type Sources = {
  paddocks?: { id: string; name: string }[];
  lots?: string[];
  people?: { id: string; name: string; phone?: string | null }[];
  partners?: { id: string; name: string; municipality?: string | null; cnpj?: string | null; phone?: string | null }[];
  shipments?: {
    shipmentId: string; status: string; dispatchedAt: string | null; originName: string;
    destinationName: string | null; gtaNumber: string | null; vehiclePlate: string | null; driverName: string | null;
  }[];
};

/**
 * Pasto, lote, embarque, pessoa e parceiro que têm o que foi escrito. Poucos de cada,
 * para a lista caber na tela: quem quer todos abre a tela e procura lá.
 */
export function findHits(query: string, from: Sources, each = 3): Found[] {
  if (!query.trim()) return [];
  const pick = <T>(rows: T[] | undefined, text: (row: T) => string, hit: (row: T) => Found) =>
    (rows ?? []).filter((row) => hasWords(text(row), query)).slice(0, each).map(hit);
  const typed = query.trim();
  return [
    ...pick(from.paddocks, (row) => words('pasto', row.name), (row) => ({
      key: `pasto-${row.id}`, kind: 'Pasto', label: row.name, path: `/pastos?pasto=${encodeURIComponent(row.id)}`,
    })),
    ...pick(from.lots, (name) => words('lote', name), (name) => ({
      key: `lote-${name}`, kind: 'Lote', label: name, path: `/lotes?lote=${encodeURIComponent(name)}`,
    })),
    // A lista de embarques mostra só pasta em preparo e o que já saiu.
    ...pick(
      from.shipments?.filter((row) => row.status === 'DRAFT' || row.dispatchedAt),
      (row) => words(row.originName, row.destinationName, row.gtaNumber, plate(row.vehiclePlate), row.driverName),
      (row) => ({
        key: `embarque-${row.shipmentId}`, kind: 'Embarque',
        label: words(row.destinationName ?? 'sem destino', row.gtaNumber && `GTA ${row.gtaNumber}`, row.vehiclePlate),
        ...(row.status === 'DRAFT'
          ? { path: `/embarques?pasta=${encodeURIComponent(row.shipmentId)}` }
          // Cai na aba dele, procurando pelo que o separa dos outros.
          : {
            path: `/embarques?aba=${row.status === 'DISPATCHED' ? 'viagem' : 'encerrados'}`,
            busca: row.gtaNumber ?? row.vehiclePlate ?? typed,
          }),
      })),
    ...pick(from.people, (row) => words(row.name, row.phone), (row) => ({
      key: `pessoa-${row.id}`, kind: 'Pessoa', label: row.name, path: '/pessoas', busca: row.name,
    })),
    ...pick(from.partners, (row) => words(row.name, row.municipality, row.cnpj, row.phone), (row) => ({
      key: `parceiro-${row.id}`, kind: 'Parceiro', label: row.name, path: `/parceiros/${encodeURIComponent(row.id)}`,
    })),
  ];
}
