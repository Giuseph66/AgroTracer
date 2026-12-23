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
