/** A tela de Avisos e o sino: tipos e regras puras. Quem conta é o servidor. */
export type Status = 'NEW' | 'SEEN' | 'DONE' | 'SNOOZED';

export type Notification = {
  key: string;
  farmId: string | null;
  farmName: string | null;
  tone: 'urgent' | 'warn' | 'info';
  title: string;
  detail: string;
  count: number;
  /** Datas dos fatos, AAAA-MM-DD. */
  days: string[];
  examples: { label: string; to: string | null }[];
  to: string;
  status: Status;
  snoozeUntil: string | null;
};

export type Inbox = { items: Notification[]; farms: { id: string; name: string }[] };

export const ruleOf = (item: Pick<Notification, 'key'>) => item.key.split(':')[0]!;
export const idOf = (item: Pick<Notification, 'key' | 'farmId'>) => `${item.farmId ?? ''}|${item.key}`;

export const SUBJECTS = {
  campo: 'Avisos do campo',
  saude: 'Vacinas e exames',
  viagem: 'Viagens e guias',
  rebanho: 'Rebanho',
  cria: 'Partos',
  papel: 'Documentos e prazos',
  aparelho: 'Celulares e envios',
} as const;
export type Subject = keyof typeof SUBJECTS;

const SUBJECT_OF: Record<string, Subject> = {
  'urgent-notices': 'campo', 'field-notices': 'campo', 'late-tasks': 'campo',
  'positive-exam': 'saude', 'pending-exam': 'saude', 'late-vaccine': 'saude', 'brucellosis-proof': 'saude', quarantine: 'saude', 'withdrawal-ending': 'saude',
  'truck-phone': 'viagem', 'late-shipment': 'viagem', 'no-gta': 'viagem', 'gta-expiring': 'viagem', 'missing-arrival': 'viagem',
  calving: 'cria',
  documents: 'papel', 'driver-license': 'papel', 'vehicle-license': 'papel', rntrc: 'papel',
  conflicts: 'aparelho', 'silent-devices': 'aparelho', 'blocked-phone': 'aparelho',
};
export const subjectOf = (item: Pick<Notification, 'key'>): Subject => SUBJECT_OF[ruleOf(item)] ?? 'rebanho';

/** O que o botão diz que vai acontecer. */
const ACTIONS: Record<string, string> = {
  'late-tasks': 'Ver as tarefas', 'urgent-notices': 'Ver os avisos', 'field-notices': 'Ver os avisos', 'positive-exam': 'Ver os exames',
  'truck-phone': 'Ver a viagem', 'late-shipment': 'Ver a viagem', 'no-gta': 'Informar a guia', 'gta-expiring': 'Ver as guias',
  'missing-arrival': 'Ver os embarques', conflicts: 'Resolver os envios', 'late-vaccine': 'Vacinar', 'brucellosis-proof': 'Imprimir o comprovante',
  'pending-exam': 'Informar resultado', quarantine: 'Ver os animais', calving: 'Ver os partos',
  'withdrawal-ending': 'Ver os animais', 'silent-devices': 'Ver os celulares', 'blocked-phone': 'Ver os celulares', documents: 'Ver os documentos',
  'driver-license': 'Ver os motoristas', 'vehicle-license': 'Ver os veículos', rntrc: 'Ver os parceiros',
  'no-chip': 'Ver os animais', 'no-official': 'Ver os animais', 'no-weight': 'Ver os animais', 'sale-weight': 'Ver os animais',
};
export const actionOf = (item: Pick<Notification, 'key'>) => ACTIONS[ruleOf(item)] ?? 'Abrir';

/** O que a pessoa desligou em Ajustes. Urgente sempre aparece. */
export const isMuted = (item: Pick<Notification, 'key' | 'tone'>, muted: string[] | undefined) =>
  item.tone !== 'urgent' && !!muted?.includes(ruleOf(item));

/** Ainda pede atenção: não foi dado por feito nem adiado. */
export const isOpen = (item: Notification) => item.status === 'NEW' || item.status === 'SEEN';

/** O número do sino e do menu: novidade que pede ação. Lembrete não conta. */
export const newCount = (items: Notification[], muted?: string[]) =>
  items.filter((item) => item.status === 'NEW' && item.tone !== 'info' && !isMuted(item, muted)).length;

export const latestDay = (item: Pick<Notification, 'days'>) => item.days.reduce((max, day) => day > max ? day : max, '');

const TONES = { urgent: 0, warn: 1, info: 2 };

/** No sino: o que é novo primeiro, depois o mais urgente, depois o fato mais recente. */
export const forBell = (items: Notification[], muted?: string[]) => items
  .filter((item) => isOpen(item) && !isMuted(item, muted))
  .sort((a, b) => Number(b.status === 'NEW') - Number(a.status === 'NEW')
    || TONES[a.tone] - TONES[b.tone] || latestDay(b).localeCompare(latestDay(a)));

export const VIEWS = {
  abertos: 'Em aberto',
  novos: 'Só os novos',
  adiados: 'Adiados',
  feitos: 'Feitos',
  todos: 'Todos',
} as const;
export type View = keyof typeof VIEWS;

export type Filters = { view: View; subject: string; farm: string; from: string; to: string };

export function matches(item: Notification, { view, subject, farm, from, to }: Filters): boolean {
  const inView = view === 'todos' || (view === 'abertos' && isOpen(item)) || (view === 'novos' && item.status === 'NEW')
    || (view === 'adiados' && item.status === 'SNOOZED') || (view === 'feitos' && item.status === 'DONE');
  if (!inView || (subject && subjectOf(item) !== subject)) return false;
  // Aviso da conta inteira vale para qualquer fazenda.
  if (farm && item.farmId && item.farmId !== farm) return false;
  return !(from || to) || item.days.some((day) => (!from || day >= from) && (!to || day <= to));
}

/**
 * O que acabou de aparecer desde a última olhada, para avisar no computador.
 * `before` nulo = primeira leitura: nada é novidade.
 */
export function arrivals(before: Map<string, number> | null, items: Notification[], muted?: string[]) {
  const now = new Map(items.filter((item) => item.status === 'NEW' && item.tone !== 'info' && !isMuted(item, muted))
    .map((item) => [idOf(item), item.count]));
  const fresh = before === null ? [] : items.filter((item) => (now.get(idOf(item)) ?? 0) > (before.get(idOf(item)) ?? 0));
  return { now, fresh };
}
