/** O que a pessoa já viu, fez ou adiou. Regra pura, sem banco, para testar. */
export const ACTIONS = ['seen', 'done', 'snooze', 'reopen'] as const;
export type Action = (typeof ACTIONS)[number];
export type Status = 'NEW' | 'SEEN' | 'DONE' | 'SNOOZED';

export type Saved = { status: Exclude<Status, 'NEW'>; items: string[]; snoozeUntil: Date | null };

/**
 * - Coisa que a pessoa não conhecia torna o aviso novo de novo.
 * - Adiado fica adiado até a data, menos quando é urgente e chegou coisa nova.
 * - O que saiu do aviso é esquecido: se o problema voltar, volta como novo.
 */
export function judge(saved: Saved | undefined, current: string[], urgent: boolean, now = new Date()) {
  if (!saved) return { status: 'NEW' as Status, keep: undefined };
  const known = new Set(saved.items);
  const keep = current.filter((item) => known.has(item));
  const changed = keep.length !== saved.items.length;
  const fresh = keep.length !== current.length;
  let status: Status = saved.status;
  if (saved.status === 'SNOOZED') {
    if (!saved.snoozeUntil || saved.snoozeUntil <= now || (urgent && fresh)) status = 'NEW';
  } else if (fresh) {
    status = 'NEW';
  }
  return { status, keep: changed ? keep : undefined };
}
