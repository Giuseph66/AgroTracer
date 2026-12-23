import type { FieldNotice } from './types';

/** Bicho ou água: não espera. */
export const URGENT_KINDS = ['SICK', 'FOUND_DEAD', 'MISSING', 'NO_WATER'];

export const isUrgent = (notice: FieldNotice) => URGENT_KINDS.includes(notice.kind);

/** Em aberto: urgente primeiro, depois o mais novo. */
export const byUrgency = (a: FieldNotice, b: FieldNotice) =>
  Number(isUrgent(b)) - Number(isUrgent(a)) || Date.parse(b.occurredAt) - Date.parse(a.occurredAt);

/** Resolvidos: o que acabou de ser resolvido primeiro. */
export const byResolution = (a: FieldNotice, b: FieldNotice) =>
  Date.parse(b.resolvedAt ?? b.occurredAt) - Date.parse(a.resolvedAt ?? a.occurredAt);

/** O que dizer quando o aviso veio sem animal e sem pasto. */
export function unknownSubject(kind: string): string {
  if (kind === 'NO_WATER' || kind === 'BROKEN_FENCE') return 'Não soube dizer qual pasto';
  return kind === 'OTHER' ? 'Não soube dizer qual' : 'Não soube dizer qual animal';
}

/** Número para ligar e para o WhatsApp, com o país; nulo quando não dá para saber. */
export function phoneNumber(phone: string | null | undefined): string | null {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length === 10 || digits.length === 11) return `55${digits}`;
  return (digits.length === 12 || digits.length === 13) && digits.startsWith('55') ? digits : null;
}

/** Abre a conversa com o texto pronto; quem envia é a pessoa. */
export const whatsappLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
