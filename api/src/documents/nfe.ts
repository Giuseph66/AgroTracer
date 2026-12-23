import { BadRequestException } from '@nestjs/common';

/** O que se lê da nota. Sem CPF nem CNPJ de ninguém (AGENTS §3.6). */
export type Invoice = {
  kind: 'NFE';
  number: string;
  series: string;
  /** Nula quando quem emite é pessoa física: a chave traz o CPF dentro dela. */
  accessKey: string | null;
  issuedOn: string;
  totalValue: number;
  /** Nulo quando a nota não conta por cabeça (quilo, arroba). */
  headCount: number | null;
  recipientName: string | null;
  /** Traz o protocolo de autorização da SEFAZ e vale de verdade (não é teste). */
  authorized: boolean;
};

type Node = { name: string; attributes: string; children: Node[]; text: string };

/** Nota de 990 itens fica perto de 1 MB; acima disso não é nota. */
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 100_000;
const MAX_DEPTH = 40;

const bad = (message: string) => new BadRequestException(message);

export const isXml = (bytes: Buffer) =>
  /^(\xef\xbb\xbf)?\s*<(\?xml|[A-Za-z])/.test(bytes.subarray(0, 200).toString('latin1'));

/** Lê o XML da NF-e. Recusa o que não for nota inteira e bem formada. */
export function readInvoice(bytes: Buffer): Invoice {
  if (bytes.length > MAX_BYTES) throw bad('este XML é grande demais para ser de uma nota fiscal');
  const root = parse(decode(bytes));
  const nfe = root.name === 'NFe' ? root : root.name === 'nfeProc' ? child(root, 'NFe') : undefined;
  const info = child(nfe, 'infNFe');
  const id = /\bId\s*=\s*["']NFe([0-9A-Z]{44})["']/.exec(info?.attributes ?? '')?.[1];
  if (!info || !id) throw bad('este XML não é de nota fiscal eletrônica (NF-e)');

  const ide = child(info, 'ide');
  const number = value(ide, 'nNF');
  const series = value(ide, 'serie');
  const issuedOn = (value(ide, 'dhEmi') || value(ide, 'dEmi')).slice(0, 10);
  const total = value(child(child(info, 'total'), 'ICMSTot'), 'vNF');
  // A chave repete modelo, série e número: nota mexida à mão não fecha.
  if (!validKey(id) || id.slice(20, 22) !== '55' || value(ide, 'mod') !== '55' ||
      !/^\d{1,9}$/.test(number) || !/^\d{1,3}$/.test(series) ||
      Number(id.slice(22, 25)) !== Number(series) || Number(id.slice(25, 34)) !== Number(number) ||
      !isDay(issuedOn) || !/^\d{1,13}(\.\d{1,2})?$/.test(total)) {
    throw bad('os dados desta nota não conferem. Baixe o XML de novo com quem emitiu');
  }
  const protocol = child(child(root, 'protNFe'), 'infProt');
  const issuer = child(info, 'emit');
  return {
    kind: 'NFE',
    number: String(Number(number)),
    series: String(Number(series)),
    accessKey: child(issuer, 'CNPJ') ? id : null,
    issuedOn,
    totalValue: Number(total),
    headCount: heads(info.children.filter((node) => node.name === 'det').map((item) => child(item, 'prod'))),
    recipientName: value(child(info, 'dest'), 'xNome').slice(0, 120) || null,
    // 100 e 150 são "autorizado o uso"; ambiente 1 é o de verdade.
    authorized: ['100', '150'].includes(value(protocol, 'cStat')) &&
      value(protocol, 'chNFe') === id && value(ide, 'tpAmb') === '1',
  };
}

const HEAD_UNITS = /^(CAB|CABECAS?|CABS|CBC|CBS?|UN|UND|UNID|UNIDADES?|UNS)$/;

/** Soma das cabeças. Um item vendido por peso torna a conta desconhecida. */
function heads(products: (Node | undefined)[]): number | null {
  // NCM 0102: bovino vivo. Frete ou sal na mesma nota não é cabeça.
  const live = products.filter((item) => value(item, 'NCM').startsWith('0102'));
  let sum = 0;
  for (const item of live.length ? live : products) {
    const unit = value(item, 'uCom').normalize('NFD').replace(/[^A-Za-z]/g, '').toUpperCase();
    const count = Number(value(item, 'qCom'));
    if (!HEAD_UNITS.test(unit) || !Number.isInteger(count) || count <= 0) return null;
    sum += count;
  }
  return sum > 0 && sum < 100_000 ? sum : null;
}

/** Módulo 11; desde 2026 o CNPJ dentro da chave pode ter letra (código ASCII menos 48). */
export function validKey(key: string): boolean {
  if (!/^\d{6}[0-9A-Z]{12}\d{26}$/.test(key)) return false;
  let sum = 0;
  for (let i = 42, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) {
    sum += (key.charCodeAt(i) - 48) * weight;
  }
  const rest = sum % 11;
  return Number(key[43]) === (rest < 2 ? 0 : 11 - rest);
}

function decode(bytes: Buffer): string {
  const declared = /^[^>]*encoding\s*=\s*["']([\w-]+)["']/.exec(bytes.subarray(0, 200).toString('latin1'))?.[1];
  const encoding = (declared ?? 'utf-8').toLowerCase();
  if (!['utf-8', 'utf8', 'iso-8859-1', 'windows-1252', 'us-ascii'].includes(encoding)) {
    throw bad('este XML está num formato de texto desconhecido');
  }
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw bad('este XML está com o texto estragado');
  }
}

/**
 * Leitor do pedaço de XML que a NF-e usa. Não existe entidade própria nem DTD
 * na nota, e é por elas que um XML ataca quem lê: com qualquer uma, recusa.
 */
function parse(text: string): Node {
  const broken = () => bad('este XML está incompleto ou estragado');
  if (/<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST)/i.test(text)) throw bad('este XML não é de nota fiscal eletrônica (NF-e)');
  const top: Node = { name: '', attributes: '', children: [], text: '' };
  const open = [top];
  let count = 0;
  let at = 0;
  const skip = (end: string) => {
    const stop = text.indexOf(end, at);
    if (stop < 0) throw broken();
    at = stop + end.length;
  };
  while (at < text.length) {
    const next = text.indexOf('<', at);
    const current = open[open.length - 1]!;
    if (next !== at) current.text += text.slice(at, next < 0 ? undefined : next);
    if (next < 0) break;
    at = next;
    if (text.startsWith('<?', at)) skip('?>');
    else if (text.startsWith('<!--', at)) skip('-->');
    else if (text.startsWith('<![CDATA[', at)) {
      const from = at + 9;
      skip(']]>');
      current.text += text.slice(from, at - 3).replaceAll('&', '&amp;');
    } else {
      const from = at;
      skip('>');
      const tag = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)(\s[^<]*?)?(\/?)>$/s.exec(text.slice(from, at));
      if (!tag) throw broken();
      const [, closing, name, attributes = '', alone] = tag;
      if (closing) {
        if (open.length === 1 || current.name !== name) throw broken();
        open.pop();
        continue;
      }
      if (++count > MAX_NODES || open.length > MAX_DEPTH) throw broken();
      const node: Node = { name: name!, attributes, children: [], text: '' };
      current.children.push(node);
      if (!alone) open.push(node);
    }
  }
  if (open.length !== 1 || top.children.length !== 1 || top.text.replace(/\uFEFF/g, '').trim()) throw broken();
  return top.children[0]!;
}

const child = (node: Node | undefined, name: string) => node?.children.find((item) => item.name === name);

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

const value = (node: Node | undefined, name: string) => (child(node, name)?.text ?? '')
  .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, decimal, hex, named) => {
    if (named) return ENTITIES[named] ?? '';
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    return code >= 32 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  })
  .replace(/[\p{Cc}\p{Cs}]/gu, ' ').trim();

const isDay = (text: string) => /^20\d{2}-\d{2}-\d{2}$/.test(text) &&
  new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text) === true;
