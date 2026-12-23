/**
 * Contas, chave, XML e preenchimento do rascunho de nota. Nada aqui emite nota:
 * o sistema não assina nem fala com a SEFAZ. Formato espelhado em
 * `api/src/documents/draft-data.ts`.
 */

export type Party = {
  name: string; cnpj: string; ie: string; address: string; city: string; uf: string; zip: string; phone: string;
};
export type Item = {
  code: string; description: string; ncm: string; cfop: string; cst: string; unit: string; quantity: string; price: string;
};
export type Invoice = {
  number: string; series: string; issuedOn: string; leftOn: string;
  /** 'out' saída, 'in' entrada, vazio não escolhido. */
  direction: string;
  operation: string; accessKey: string;
  issuer: Party & { ieSt: string; regime: string };
  recipient: Party & { district: string };
  items: Item[];
  totals: { icmsBase: string; icms: string; freight: string; insurance: string; discount: string; other: string; ipi: string };
  transport: {
    mode: string; carrier: string; cnpj: string; plate: string; uf: string;
    volumes: string; kind: string; grossKg: string; netKg: string;
  };
  notes: string;
};

export const MAX_ITEMS = 100;

export const emptyItem = (): Item =>
  ({ code: '', description: '', ncm: '', cfop: '', cst: '', unit: '', quantity: '', price: '' });

const party = (): Party => ({ name: '', cnpj: '', ie: '', address: '', city: '', uf: '', zip: '', phone: '' });

export const emptyInvoice = (): Invoice => ({
  number: '', series: '', issuedOn: '', leftOn: '', direction: '', operation: '', accessKey: '',
  issuer: { ...party(), ieSt: '', regime: '' },
  recipient: { ...party(), district: '' },
  items: [],
  totals: { icmsBase: '', icms: '', freight: '', insurance: '', discount: '', other: '', ipi: '' },
  transport: { mode: '', carrier: '', cnpj: '', plate: '', uf: '', volumes: '', kind: '', grossKg: '', netKg: '' },
  notes: '',
});

export const DIRECTIONS: Record<string, string> = { out: 'Saída', in: 'Entrada' };

/** Número escrito do jeito brasileiro (1.234,56) ou com ponto decimal. Vazio ou ilegível é nulo. */
export function amount(text: string): number | null {
  let plain = text.replace(/\s|R\$/g, '');
  if (plain.includes(',')) plain = plain.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(plain)) plain = plain.replace(/\./g, '');
  return /^\d{1,12}(\.\d+)?$/.test(plain) ? Number(plain) : null;
}

/** Dinheiro em centavos, para a soma não sobrar fração. */
const cents = (text: string) => {
  const value = amount(text);
  return value === null ? null : Math.round(value * 100);
};

export function itemTotal(item: Item): number | null {
  const quantity = amount(item.quantity);
  const price = amount(item.price);
  return quantity === null || price === null ? null : Math.round(quantity * price * 100);
}

const used = (item: Item) => Object.values(item).some((value) => value !== '');

/**
 * Total dos produtos e da nota, em centavos. Um item sem quantidade ou sem preço
 * deixa o total sem valor: soma pela metade pareceria o total.
 */
export function totals(invoice: Invoice): { products: number | null; invoice: number | null } {
  const items = invoice.items.filter(used);
  const each = items.map(itemTotal);
  if (!items.length || each.some((value) => value === null)) return { products: null, invoice: null };
  const products = each.reduce<number>((sum, value) => sum + value!, 0);
  const { freight, insurance, other, ipi, discount } = invoice.totals;
  // Campo de acréscimo em branco não soma; escrito e ilegível derruba o total.
  const extra = [freight, insurance, other, ipi, discount].map((text) => (text ? cents(text) : 0));
  if (extra.some((value) => value === null)) return { products, invoice: null };
  const [f, s, o, i, d] = extra as number[];
  return { products, invoice: products + f! + s! + o! + i! - d! };
}

export const money = (value: number | null) =>
  value === null ? '' : (value / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Valor digitado, com duas casas; o que não der para ler sai como foi escrito. */
export const typedMoney = (text: string) => {
  const value = cents(text);
  return value === null ? text : money(value);
};

export const plainKey = (text: string) => text.replace(/\s/g, '').toUpperCase();

/** Módulo 11 da chave; o CNPJ dentro dela pode ter letra (código ASCII menos 48). */
export function validKey(key: string): boolean {
  if (!/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key)) return false;
  let sum = 0;
  for (let i = 42, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) {
    sum += (key.charCodeAt(i) - 48) * weight;
  }
  const rest = sum % 11;
  return Number(key[43]) === (rest < 2 ? 0 : 11 - rest);
}

/** O que há de errado com a chave digitada; vazio é "não informada", e está certo. */
export function keyProblem(text: string): string {
  const key = plainKey(text);
  if (!key) return '';
  if (key.length !== 44) return `A chave tem 44 posições; aqui há ${key.length}.`;
  return validKey(key) ? '' : 'A chave não confere. Compare número por número.';
}

export const groupedKey = (key: string) => key.replace(/(.{4})/g, '$1 ').trim();

/** Só a chave que confere aparece na prévia, no impresso e no XML. */
export const shownKey = (invoice: Invoice) => {
  const key = plainKey(invoice.accessKey);
  return validKey(key) ? key : '';
};

/**
 * Preenche pelo embarque sem apagar o que a pessoa escreveu: só entra onde está
 * vazio ou onde está o que o embarque anterior tinha posto.
 */
export function fillFrom(current: Invoice, next: Invoice, previous: Invoice = emptyInvoice()): Invoice {
  const merge = (now: unknown, fresh: unknown, old: unknown): unknown => {
    if (typeof fresh === 'string') return now === '' || now === old ? fresh : now;
    if (Array.isArray(fresh)) {
      const list = now as Item[];
      const untouched = !list.some(used) || JSON.stringify(list) === JSON.stringify(old);
      return untouched ? fresh : list;
    }
    return Object.fromEntries(Object.keys(fresh as object).map((key) => [key, merge(
      (now as Record<string, unknown>)[key], (fresh as Record<string, unknown>)[key],
      (old as Record<string, unknown>)[key])]));
  };
  return merge(current, next, previous) as Invoice;
}

const escape = (text: string) => text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`)
  // O que o XML 1.0 não aceita.
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '');

type Tree = [string, string | Tree[]];

/** Campo vazio não vira etiqueta vazia: some. */
function render([name, content]: Tree, depth: number): string {
  const pad = '  '.repeat(depth);
  if (typeof content === 'string') return content ? `${pad}<${name}>${escape(content)}</${name}>` : '';
  const inner = content.map((child) => render(child, depth + 1)).filter(Boolean);
  return inner.length ? `${pad}<${name}>\n${inner.join('\n')}\n${pad}</${name}>` : '';
}

const decimal = (text: string, digits = 2) => {
  const value = amount(text);
  return value === null ? '' : value.toFixed(digits);
};
const fromCents = (value: number | null) => (value === null ? '' : (value / 100).toFixed(2));

/**
 * Resumo do rascunho. De propósito NÃO é o XML da NF-e: a raiz é outra e não há
 * `infNFe`, assinatura nem protocolo, para ninguém o guardar como se fosse nota.
 */
export function summaryXml(invoice: Invoice): string {
  const { issuer, recipient, transport, totals: taxes } = invoice;
  const sum = totals(invoice);
  const address = (who: Party, district = ''): Tree[] => [
    ['xLgr', who.address], ['xBairro', district], ['xMun', who.city], ['UF', who.uf], ['CEP', who.zip], ['fone', who.phone],
  ];
  const body: Tree[] = [
    ['aviso', 'SEM VALIDADE FISCAL'],
    ['ide', [
      ['tpAmb', '2'], ['nNF', invoice.number], ['serie', invoice.series], ['dEmi', invoice.issuedOn],
      ['dSaiEnt', invoice.leftOn], ['tpNF', invoice.direction === 'out' ? '1' : invoice.direction === 'in' ? '0' : ''],
      ['natOp', invoice.operation], ['chaveDigitada', shownKey(invoice)],
    ]],
    ['emit', [['CNPJ', issuer.cnpj], ['xNome', issuer.name], ['IE', issuer.ie], ['IEST', issuer.ieSt],
      ['regime', issuer.regime], ['ender', address(issuer)]]],
    ['dest', [['CNPJ', recipient.cnpj], ['xNome', recipient.name], ['IE', recipient.ie],
      ['ender', address(recipient, recipient.district)]]],
    ...invoice.items.filter(used).map((item): Tree => ['det', [
      ['cProd', item.code], ['xProd', item.description], ['NCM', item.ncm], ['CFOP', item.cfop], ['CST', item.cst],
      ['uCom', item.unit], ['qCom', decimal(item.quantity, 4)], ['vUnCom', decimal(item.price, 4)],
      ['vProd', fromCents(itemTotal(item))],
    ]]),
    ['total', [
      ['vBC', decimal(taxes.icmsBase)], ['vICMS', decimal(taxes.icms)], ['vProd', fromCents(sum.products)],
      ['vFrete', decimal(taxes.freight)], ['vSeg', decimal(taxes.insurance)], ['vDesc', decimal(taxes.discount)],
      ['vIPI', decimal(taxes.ipi)], ['vOutro', decimal(taxes.other)], ['vNF', fromCents(sum.invoice)],
    ]],
    ['transp', [['modFrete', transport.mode], ['xNome', transport.carrier], ['CNPJ', transport.cnpj],
      ['placa', transport.plate], ['UF', transport.uf], ['qVol', transport.volumes], ['esp', transport.kind],
      ['pesoL', decimal(transport.netKg, 3)], ['pesoB', decimal(transport.grossKg, 3)]]],
    ['infCpl', invoice.notes],
  ];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!-- SEM VALIDADE FISCAL. Rascunho em ambiente de homologação (tpAmb 2). -->',
    '<!-- Não é uma NF-e: não foi assinado nem enviado à SEFAZ. -->',
    render(['rascunhoSemValidadeFiscal', body], 0),
    '',
  ].join('\n');
}
