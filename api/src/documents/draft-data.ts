import { BadRequestException } from '@nestjs/common';

import { validKey } from './nfe';

/**
 * O rascunho é o que a pessoa escreveu, campo a campo, em texto: vazio quer
 * dizer "não sei", e nada é completado por conta. O número é o limite de letras.
 * Espelho de `web/src/lib/invoice.ts`.
 */
const PARTY = { name: 120, cnpj: 18, ie: 20, address: 200, city: 80, uf: 2, zip: 9, phone: 20 };
const SHAPE = {
  number: 9, series: 3, issuedOn: 10, leftOn: 10, direction: 3, operation: 60, // com folga para a chave colada em grupos de quatro; quem decide é o dígito
  accessKey: 60,
  issuer: { ...PARTY, ieSt: 20, regime: 40 },
  recipient: { ...PARTY, district: 80 },
  items: [{ code: 20, description: 120, ncm: 10, cfop: 5, cst: 4, unit: 6, quantity: 16, price: 16 }],
  totals: { icmsBase: 16, icms: 16, freight: 16, insurance: 16, discount: 16, other: 16, ipi: 16 },
  transport: { mode: 40, carrier: 120, cnpj: 18, plate: 8, uf: 2, volumes: 10, kind: 40, grossKg: 12, netKg: 12 },
  notes: 2000,
};
export const MAX_ITEMS = 100;

export type DraftData = {
  number: string; series: string; issuedOn: string; leftOn: string; direction: string; operation: string;
  accessKey: string; notes: string;
  issuer: Record<keyof typeof SHAPE['issuer'], string>;
  recipient: Record<keyof typeof SHAPE['recipient'], string>;
  items: Record<keyof typeof SHAPE['items'][0], string>[];
  totals: Record<keyof typeof SHAPE['totals'], string>;
  transport: Record<keyof typeof SHAPE['transport'], string>;
};

const bad = (message: string) => new BadRequestException(message);

/** O nome de cada campo na tela, para a recusa dizer onde está o problema. */
const LABELS: Record<string, string> = {
  number: 'número', series: 'série', issuedOn: 'data de emissão', leftOn: 'data de saída', direction: 'tipo de operação',
  operation: 'natureza da operação', accessKey: 'chave de acesso', name: 'nome', cnpj: 'CNPJ', ie: 'inscrição estadual',
  ieSt: 'IE do substituto', regime: 'regime tributário', address: 'endereço', district: 'bairro', city: 'município',
  uf: 'UF', zip: 'CEP', phone: 'telefone', code: 'código', description: 'descrição', ncm: 'NCM', cfop: 'CFOP', cst: 'CST',
  unit: 'unidade', quantity: 'quantidade', price: 'valor unitário', icmsBase: 'base do ICMS', icms: 'valor do ICMS',
  freight: 'frete', insurance: 'seguro', discount: 'desconto', other: 'outras despesas', ipi: 'IPI', mode: 'frete por conta',
  carrier: 'transportador', plate: 'placa', volumes: 'quantidade de volumes', kind: 'espécie', grossKg: 'peso bruto',
  netKg: 'peso líquido', notes: 'informações complementares',
};

/** Corta no limite do campo o que vem do cadastro. */
export const fit = (field: keyof typeof PARTY | 'district', value: unknown) =>
  String(value ?? '').slice(0, field === 'district' ? 80 : PARTY[field]);

function walk(value: unknown, shape: unknown, name: string): unknown {
  if (typeof shape === 'number') {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw bad(`o campo ${LABELS[name] ?? name} veio em formato errado`);
    // O Postgres recusa o caractere nulo; quebra de linha só serve nas observações.
    const text = value.replace(name === 'notes' ? /[^\P{Cc}\n]|\p{Cs}/gu : /[\p{Cc}\p{Cs}]/gu, '').trim();
    if (text.length > shape) throw bad(`o campo ${LABELS[name] ?? name} passa de ${shape} letras`);
    return text;
  }
  if (Array.isArray(shape)) {
    const list = value ?? [];
    if (!Array.isArray(list)) throw bad('a lista de itens veio em formato errado');
    if (list.length > MAX_ITEMS) throw bad(`a nota passa de ${MAX_ITEMS} itens`);
    return list.map((item) => walk(item, shape[0], 'item'));
  }
  const given = (value ?? {}) as Record<string, unknown>;
  if (typeof given !== 'object' || Array.isArray(given)) throw bad(`o campo ${LABELS[name] ?? name} veio em formato errado`);
  const known = shape as Record<string, unknown>;
  if (Object.keys(given).some((key) => !Object.hasOwn(known, key))) throw bad('o rascunho tem um campo desconhecido');
  return Object.fromEntries(Object.entries(known).map(([key, inner]) => [key, walk(given[key], inner, key)]));
}

/** Confere e limpa o que veio. O sistema não guarda CPF (AGENTS §3.6). */
export function cleanDraft(value: unknown): DraftData {
  const data = walk(value, SHAPE, 'rascunho') as DraftData;
  for (const holder of [data.issuer, data.recipient, data.transport]) {
    const cnpj = holder.cnpj.replace(/[.\/\s-]/g, '').toUpperCase();
    if (cnpj && !/^[0-9A-Z]{12}\d{2}$/.test(cnpj)) {
      throw bad('o CNPJ precisa de 14 posições. O sistema não guarda CPF: deixe o campo vazio');
    }
    holder.cnpj = cnpj;
  }
  const key = data.accessKey.replace(/\s/g, '').toUpperCase();
  data.accessKey = key;
  if (!key) return data;
  if (!validKey(key)) throw bad('a chave de acesso não confere. São 44 posições; confira os números ou deixe vazio');
  // Quem emite como pessoa física leva o CPF dentro da chave, com três zeros na frente.
  if (key.slice(6, 9) === '000' && key.slice(6, 20) !== data.issuer.cnpj) {
    throw bad('esta chave leva o CPF de quem emite, e o sistema não guarda CPF. Deixe o campo vazio');
  }
  return data;
}
