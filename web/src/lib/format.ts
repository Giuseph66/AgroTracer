import type { Numeric } from './types';

let zone = '';
let dateFormat: Intl.DateTimeFormat;
let dateTimeFormat: Intl.DateTimeFormat;
let isoDay: Intl.DateTimeFormat;
let timeFormat: Intl.DateTimeFormat;

/** O site mostra o relógio da fazenda em foco, não o do computador. */
export function setFarmClock(timeZone: string): void {
  if (timeZone === zone) return;
  zone = timeZone;
  const day = { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' } as const;
  dateFormat = new Intl.DateTimeFormat('pt-BR', day);
  dateTimeFormat = new Intl.DateTimeFormat('pt-BR', { ...day, hour: '2-digit', minute: '2-digit' });
  isoDay = new Intl.DateTimeFormat('en-CA', { timeZone });
  timeFormat = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' });
}
setFarmClock('America/Sao_Paulo');

/** "AAAA-MM-DDTHH:MM" de um instante no relógio da fazenda, como o campo de data e hora. */
export function farmMoment(at: Date = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(at).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** O instante de uma data e hora escritas no relógio da fazenda. */
export function farmInstant(moment: string): string {
  const guess = Date.parse(`${moment}:00Z`);
  const offset = Date.parse(`${farmMoment(new Date(guess))}:00Z`) - guess;
  return new Date(guess - offset).toISOString();
}

/** Sem valor é travessão, nunca zero: zero seria um dado inventado. */
export const NONE = '—';

export function number(value: Numeric | undefined, digits = 0): string {
  if (value === null || value === undefined || value === '') return NONE;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return NONE;
  return parsed.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function kg(value: Numeric | undefined, digits = 0): string {
  const text = number(value, digits);
  return text === NONE ? NONE : `${text} kg`;
}

/** "2026-05-20" é dia puro: passar pelo fuso mudaria para o dia anterior. */
export function date(value: string | null | undefined): string {
  if (!value) return NONE;
  const plain = /^(\d{4})-(\d{2})-(\d{2})(T00:00:00(\.000)?Z)?$/.exec(value);
  if (plain) return `${plain[3]}/${plain[2]}/${plain[1]}`;
  return dateFormat.format(new Date(value));
}

export function dateTime(value: string | null | undefined): string {
  return value ? dateTimeFormat.format(new Date(value)).replace(',', ' às') : NONE;
}

/** Só a hora, no relógio da fazenda. */
export function time(value: string): string {
  return timeFormat.format(new Date(value));
}

/** Dia de hoje no fuso da fazenda, para campos de data. */
export function today(): string {
  return isoDay.format(new Date());
}

/** O dia (AAAA-MM-DD) de um instante no relógio da fazenda, para comparar com campos de data. */
export function dayOf(value: string | null | undefined): string | null {
  return value ? isoDay.format(new Date(value)) : null;
}

export function ago(value: string | null | undefined): string {
  if (!value) return 'nunca';
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000);
  if (minutes < 2) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'ontem' : `há ${days} dias`;
}

export function monthsSince(day: string): number {
  return Math.floor((Date.now() - new Date(day).getTime()) / (30.44 * 86_400_000));
}

/** Meses completos pelo calendário, do nascimento até o dia dado (padrão: hoje na fazenda). */
export function completedMonths(birthDate: string, day: string = today()): number {
  const [fromYear, fromMonth, fromDay] = birthDate.slice(0, 10).split('-').map(Number);
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  return (year! - fromYear!) * 12 + month! - fromMonth! - (dayOfMonth! < fromDay! ? 1 : 0);
}

/** Idade da vacina contra brucelose: dos 3 meses até completar 8. */
export function inBrucellosisAge(birthDate: string, day?: string): boolean {
  const months = completedMonths(birthDate, day);
  return months >= 3 && months < 8;
}

export function age(birthDate: string | null | undefined): string {
  if (!birthDate) return NONE;
  const months = monthsSince(birthDate);
  if (months < 1) return 'menos de 1 mês';
  if (months < 24) return months === 1 ? '1 mês' : `${months} meses`;
  const years = Math.floor(months / 12);
  return `${years} anos`;
}

/** Data escolhida no formulário: hoje vira "agora"; dia passado vira meio-dia. */
export function occurredAt(day: string): string {
  return day === today() ? new Date().toISOString() : new Date(`${day}T12:00:00-03:00`).toISOString();
}

export function plural(count: number, one: string, many: string): string {
  return `${number(count)} ${count === 1 ? one : many}`;
}

/** Telefone guardado só com algarismos, como se escreve. */
/** Tamanho de arquivo em KB, MB ou GB; zero é zero. */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${number(bytes / 1024 ** 3, 1)} GB`;
  if (bytes >= 1024 ** 2) return `${number(bytes / 1024 ** 2, 1)} MB`;
  return `${number(Math.ceil(bytes / 1024))} KB`;
}

export const phoneText = (value: string) => value.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3');
