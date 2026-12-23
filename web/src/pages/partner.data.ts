/** A linha do tempo de um parceiro, montada só do que está registrado. */

export type History = {
  purchases: { day: string; heads: number; propertyName: string }[];
  shipments: {
    id: string; status: string; purpose: string; gtaNumber: string | null; propertyName: string;
    isDestination: boolean; isCarrier: boolean; day: string; heads: number;
  }[];
  returns: { day: string; heads: number; propertyName: string }[];
  slaughters: { day: string; heads: number; carcassHeads: number; carcassKg: number | null }[];
  documents: { id: string; title: string; documentClass: string; number: string | null; day: string }[];
  notes: Note[] | null;
};

export type Note = {
  id: string; kind: string; day: string; note: string; amount: number | null; dueOn: string | null;
  createdAt: string; createdByName: string | null; correctionOf: string | null; correctedBy: string | null;
  closedAt: string | null; closedByName: string | null; closingNote: string | null;
};

export const NOTE_KINDS: Record<string, string> = {
  CONVERSATION: 'Conversa', LOAN: 'Empréstimo', PARTNERSHIP: 'Parceria', SETTLEMENT: 'Acerto', OTHER: 'Outro',
};

export type Kind = 'compra' | 'venda' | 'abate' | 'envio' | 'devolucao' | 'transporte' | 'documento' | 'combinado';

export const KINDS: Record<Kind, string> = {
  compra: 'Compra', venda: 'Venda', abate: 'Abate', envio: 'Outro envio', devolucao: 'Volta de gado',
  transporte: 'Transporte', documento: 'Documento', combinado: 'Combinado',
};

export type Item = {
  id: string; kind: Kind; day: string; title: string; heads: number | null;
  /** Aberto, para onde vai ao tocar. */
  to?: string; note?: Note; status?: string;
};

/** Embarque que de fato saiu: rascunho e cancelado não contam em total nenhum. */
export const left = (status: string) => status !== 'DRAFT' && status !== 'CANCELLED';

const animals = (n: number) => n === 1 ? '1 animal' : `${n} animais`;
const PURPOSE: Record<string, [Kind, string]> = {
  VENDA: ['venda', 'Venda de'], ABATE: ['abate', 'Envio para abate de'],
};

export function timeline(history: History): Item[] {
  const items: Item[] = [];
  for (const s of history.shipments) {
    const [kind, verb]: [Kind, string] = s.isDestination ? PURPOSE[s.purpose] ?? ['envio', 'Envio de'] : ['transporte', 'Transporte de'];
    items.push({
      id: s.id, kind, day: s.day, heads: s.heads, status: s.status, to: `/embarques/${s.id}`,
      title: `${verb} ${animals(s.heads)}, saindo de ${s.propertyName}${s.gtaNumber ? `, GTA ${s.gtaNumber}` : ''}`,
    });
  }
  for (const p of history.purchases) {
    items.push({ id: `compra-${p.day}-${p.propertyName}`, kind: 'compra', day: p.day, heads: p.heads, title: `Compra de ${animals(p.heads)}, entrando em ${p.propertyName}` });
  }
  for (const r of history.returns) {
    items.push({ id: `volta-${r.day}-${r.propertyName}`, kind: 'devolucao', day: r.day, heads: r.heads, title: `${animals(r.heads)} de volta para ${r.propertyName}` });
  }
  for (const s of history.slaughters) {
    items.push({
      id: `abate-${s.day}`, kind: 'abate', day: s.day, heads: s.heads, to: '/abate?periodo=tudo',
      title: `${animals(s.heads)} abatidos${s.carcassKg === null ? ', sem carcaça informada' : `, ${s.carcassKg.toLocaleString('pt-BR')} kg de carcaça em ${s.carcassHeads}`}`,
    });
  }
  for (const d of history.documents) {
    items.push({ id: d.id, kind: 'documento', day: d.day, heads: null, to: '/documentos', title: d.number ? `${d.title}, número ${d.number}` : d.title });
  }
  // O que foi corrigido continua guardado, mas não se repete na linha do tempo.
  for (const note of history.notes ?? []) {
    if (!note.correctedBy) {
      items.push({ id: note.id, kind: 'combinado', day: note.day, heads: null, note, title: `${NOTE_KINDS[note.kind] ?? note.kind}: ${note.note}` });
    }
  }
  return items.sort((a, b) => b.day.localeCompare(a.day));
}

/** Somas do período. Envio para abate e o abate dele são cartões separados, para não contar a cabeça duas vezes. */
export function totals(items: Item[]) {
  const heads = (match: (item: Item) => boolean) => items.filter(match).reduce((sum, item) => sum + (item.heads ?? 0), 0);
  const gone = (item: Item) => item.status !== undefined && left(item.status);
  return {
    bought: heads((item) => item.kind === 'compra'),
    sold: heads((item) => item.kind === 'venda' && gone(item)),
    sentToSlaughter: heads((item) => item.kind === 'abate' && gone(item)),
    slaughtered: heads((item) => item.kind === 'abate' && item.status === undefined),
    carried: items.filter((item) => item.kind === 'transporte' && gone(item)).length,
    shipments: items.filter(gone).length,
    open: items.filter((item) => item.note && !item.note.closedAt).length,
  };
}

/** A história de um combinado: ele e tudo o que ele corrigiu, do mais novo ao mais antigo. */
export function versions(note: Note, all: Note[]): Note[] {
  const before = note.correctionOf ? all.find((item) => item.id === note.correctionOf) : undefined;
  return before ? [note, ...versions(before, all)] : [note];
}
