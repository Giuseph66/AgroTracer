/** O que a API conta de uma viagem na estrada, e como isso se diz. */
import { useEffect, useState } from 'react';

import { dateTime, number, time } from '../../lib/format';
import { CHECKPOINTS, label, reasonText } from '../../lib/labels';
import type { Shipment, ShipmentDetail } from '../../lib/types';

export type Where = { lat: number; lon: number; recordedAt: string; speedKmh: number | null; heading: number | null; town: string | null };

type Road = {
  last: Where | null;
  live: boolean;
  stoppedSince: string | null;
  walkedKm: number;
  /** Em linha reta. */
  leftKm: number | null;
  etaAt: string | null;
  /** Celular ligado, mas sem GPS desde o último ponto. */
  noGpsSince: string | null;
  trouble: { kind: string; at: string } | null;
};

export type Item = {
  id: string;
  kind: string;
  source: 'SAID' | 'AUTO' | 'PHONE' | 'TRIP';
  at: string;
  until?: string;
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

export type Journey = Road & {
  shipment: ShipmentDetail;
  /** Falso: quem acompanha o caminho é a organização de origem. */
  watch: boolean;
  farmId: string;
  driverAccess: 'NONE' | 'NO_ACCESS' | 'ACCESS' | null;
  enabled: boolean;
  items: Item[];
  lines: { dashed: boolean; fake?: boolean; points: [number, number][] }[];
  generatedAt: string;
};

export type OpenTrip = Shipment & Road & {
  watch: boolean;
  driverAccess: 'NONE' | 'NO_ACCESS' | 'ACCESS' | null;
  notice: { kind: string; place: string; reason: string | null; note: string | null; occurredAt: string } | null;
};

export type OpenTrips = { enabled: boolean; trips: OpenTrip[]; generatedAt: string };

/** As consultas das viagens, num lugar só: o canal de tempo real liga por aqui. */
export const tripKeys = {
  open: ['tracking-trips'] as const,
  one: (shipmentId: string | undefined) => ['journey', shipmentId] as const,
};

/** Sem o canal de tempo real, a tela pergunta de novo neste intervalo. */
export const TRIP_POLL_MS = 10_000;
/** Com o canal, só o que muda com o relógio (parado, sem sinal) pede consulta. */
export const TRIP_CLOCK_MS = 60_000;

/** Relógio do servidor, andando de um em um segundo entre uma leitura e outra. */
export function useServerNow(generatedAt: string | undefined, readAt: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return generatedAt ? Date.parse(generatedAt) + Math.max(0, now - readAt) : now;
}

export function span(minutes: number): string {
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  const rest = Math.round(minutes % 60);
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

export function since(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 90) return `há ${seconds} s`;
  if (seconds < 48 * 3600) return `há ${span(seconds / 60)}`;
  return `em ${dateTime(iso)}`;
}

export const km = (value: number) => `${number(value, value < 10 ? 1 : 0)} km`;

/** Em que pé está o caminhão, em uma frase. */
export function situation(road: Road & { watch: boolean; driverAccess: string | null }, enabled: boolean, now: number, offline: boolean) {
  const say = (kind: 'live' | 'stop' | 'old' | 'none', text: string) => ({ kind, text });
  if (!road.watch) return say('none', 'Quem acompanha o caminho é a fazenda de origem.');
  const last = road.last;
  if (!last) {
    if (!enabled) return say('none', 'O rastreio está desligado nos Ajustes.');
    if (road.driverAccess === 'NONE') return say('none', 'Viagem sem motorista escolhido.');
    if (road.driverAccess === 'NO_ACCESS') return say('none', 'Motorista sem acesso ao aplicativo.');
    return say('none', 'O celular do motorista ainda não mandou a posição.');
  }
  if (road.trouble) return say('old', `${PHONE[road.trouble.kind]}, ${since(road.trouble.at, now)}`);
  if (!road.live || offline) return say('old', `Sem posição ${since(last.recordedAt, now)}`);
  if (road.noGpsSince) return say('stop', `Celular ligado, sem GPS ${since(road.noGpsSince, now)}`);
  if (road.stoppedSince) return say('stop', `Parado ${since(road.stoppedSince, now)}`);
  const speed = last.speedKmh !== null && last.speedKmh >= 3 ? `Andando a ${number(last.speedKmh)} km/h` : 'Ao vivo';
  return say('live', speed);
}

/** O que o celular anotou, sem acusar ninguém: diz o que aconteceu, não quem fez. */
export const PHONE: Record<string, string> = {
  LOCATION_OFF: 'Localização do celular desligada',
  LOCATION_ON: 'Localização ligada de novo',
  PERMISSION_OFF: 'Permissão de localização retirada',
  PERMISSION_ON: 'Permissão de localização devolvida',
  PHONE_OFF: 'Celular desligado ou reiniciado',
  PHONE_ON: 'Celular ligado de novo',
  APP_CLOSED: 'O aplicativo foi fechado no celular',
  AIRPLANE_ON: 'Modo avião ligado',
  AIRPLANE_OFF: 'Modo avião desligado',
  NET_OFF: 'Celular ficou sem internet',
  NET_ON: 'Internet voltou',
  MOCK_ON: 'Posição falsa no celular',
  MOCK_OFF: 'Posição voltou a ser a do GPS',
  TRACKING_OFF: 'Rastreio desligado no celular',
  LOGOUT: 'O motorista saiu da conta',
};

/** O título de uma linha da história. */
export function itemTitle(item: Item): string {
  const reason = reasonText(item.kind, item.reason);
  switch (item.kind) {
    case 'DEPARTED': return `Saiu de ${item.place}`;
    case 'ARRIVED': return `Chegou em ${item.place}`;
    case 'CANCELLED': return 'Viagem cancelada';
    case 'LOADED': return 'Caminhão carregado';
    case 'GTA': return `Guia (GTA) informada: ${item.place}`;
    case 'DOCUMENT': return 'Documento anexado';
    case 'PASSED': return item.source === 'AUTO' ? `Passou por ${item.place}` : `Passou por aqui: ${item.place}`;
    case 'NEAR': return item.source === 'AUTO' ? `Está chegando em ${item.place}` : `Está chegando: ${item.place}`;
    case 'RESUMED': return 'Voltou a andar';
    case 'NO_SIGNAL': return 'Sem posição: não se sabe por onde passou';
    case 'NO_GPS': return 'Celular ligado, sem GPS';
    case 'STOPPED': {
      const what = item.ongoing ? 'Está parado' : 'Parou';
      return reason ? `${what}: ${reason.toLowerCase()}` : what;
    }
    case 'PROBLEM': return reason ? `Deu problema: ${reason.toLowerCase()}` : 'Deu problema';
    default: return PHONE[item.kind] ?? label(CHECKPOINTS, item.kind);
  }
}

export const itemSource = (item: Item) =>
  item.source === 'AUTO' ? 'automático' : item.source === 'PHONE' ? 'o celular registrou' : item.source === 'TRIP' ? 'registro da viagem' : item.byDriver ? 'o motorista avisou' : 'aviso anotado';

export const itemWhen = (item: Item) =>
  item.until && !item.ongoing ? `${dateTime(item.at)} até ${time(item.until)}` : dateTime(item.at);
