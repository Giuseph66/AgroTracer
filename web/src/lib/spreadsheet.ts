/**
 * Lê a planilha que a pessoa escolheu: CSV ou `.xlsx`. O `.xlsx` é um zip de
 * XML, aberto com o que o navegador já traz. Tudo sai como texto, como se a
 * pessoa tivesse digitado, para a conferência ser uma só.
 */

import { plain } from './text.ts';

/** Linha com o número que ela tem no Excel. */
export type Line = { line: number; cells: string[] };
export type Table = { name: string; header: string[]; lines: Line[] };
/** `excel`: veio de `.xlsx`, onde uma data pode chegar como número, contado de 1900 ou de 1904. */
export type Book = { excel: boolean; since1904: boolean; tables: Table[] };

export const MAX_BYTES = 8 * 1024 * 1024;
/** Limite do que sai do zip: arquivo pequeno não pode virar memória sem fim. */
export const MAX_OPENED = 40 * 1024 * 1024;
const MAX_COLUMNS = 200;

const BROKEN = 'O arquivo está estragado ou incompleto. Abra no Excel, salve de novo e traga o arquivo novo.';
const TOO_BIG = 'O arquivo é grande demais. Deixe só a aba dos animais ou divida em arquivos menores.';
const OLD_EXCEL = 'Este é o formato antigo do Excel (.xls) ou um arquivo com senha. No Excel, tire a senha e use "Salvar como", "Pasta de Trabalho do Excel (.xlsx)".';
const OTHER_FORMAT = 'O site lê .xlsx e CSV. Abra o arquivo no seu programa e salve em um desses dois formatos.';
const OLD_BROWSER = 'Este navegador não abre .xlsx. Atualize o navegador ou salve a planilha como CSV.';

/* ------------------------------------------------------------------ CSV */

/** Excel em português salva em Windows-1252; o resto em UTF-8. */
export function decode(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function parseCsv(source: string): string[][] {
  let text = source.replace(/^\uFEFF/, '');
  let separator = /^sep=(.)\r?\n/i.exec(text)?.[1];
  if (separator) text = text.slice(text.indexOf('\n') + 1);
  else {
    const first = text.split(/\r?\n/, 1)[0]!.replace(/"[^"]*"/g, '');
    const count = (mark: string) => first.split(mark).length;
    separator = [';', ',', '\t'].reduce((best, mark) => count(mark) > count(best) ? mark : best);
  }
  const records: string[][] = [];
  let record: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === separator) { record.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      record.push(cell);
      records.push(record);
      record = [];
      cell = '';
    } else cell += char;
  }
  // Aspas que não fecham engoliriam o resto do arquivo numa célula só.
  if (quoted) throw new Error(`Há aspas abertas e não fechadas na linha ${records.length + 1}. Corrija e traga de novo.`);
  if (cell || record.length) records.push([...record, cell]);
  return records;
}

/** Primeira linha com alguma coisa são os títulos; linha vazia não conta. */
export function table(name: string, rows: Line[]): Table {
  const filled = rows.filter((row) => row.cells.some((cell) => cell?.trim()));
  const [first, ...rest] = filled;
  const header = Array.from(first?.cells.slice(0, MAX_COLUMNS) ?? [], (title) => (title ?? '').trim());
  while (header.length && !header[header.length - 1]) header.pop();
  const lines = rest
    .map((row) => ({ line: row.line, cells: Array.from(header, (_, index) => row.cells[index] ?? '') }))
    // Só o que está debaixo de algum título é dado.
    .filter((row) => row.cells.some((cell) => cell.trim()));
  return { name, header, lines };
}

/* ------------------------------------------------------------------ zip */

type Entry = { method: number; start: number; size: number; crc: number };

/** Índice do zip, pelo diretório central: o cabeçalho de cada arquivo pode vir sem tamanho. */
export function zipEntries(bytes: Uint8Array): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end >= bytes.length - 22 - 0xffff && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error(BROKEN);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error(TOO_BIG);
  const entries = new Map<string, Entry>();
  try {
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw new Error(BROKEN);
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      const local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const size = view.getUint32(at + 20, true);
      if (start + size > bytes.length) throw new Error(BROKEN);
      entries.set(name, { method: view.getUint16(at + 10, true), start, size, crc: view.getUint32(at + 16, true) });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
  } catch (error) {
    // Posição fora do arquivo estoura como RangeError.
    throw error instanceof RangeError ? new Error(BROKEN) : error;
  }
  return entries;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Descomprime contando: o tamanho que o arquivo declara não vale como limite. */
export async function inflate(bytes: Uint8Array, entry: Entry, limit: number): Promise<Uint8Array> {
  const data = bytes.slice(entry.start, entry.start + entry.size);
  let out = data;
  if (entry.method === 8) {
    let stream: DecompressionStream;
    try {
      stream = new DecompressionStream('deflate-raw');
    } catch {
      throw new Error(OLD_BROWSER);
    }
    const reader = new Blob([data]).stream().pipeThrough(stream).getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new Error(BROKEN); });
      if (done) break;
      total += value.length;
      if (total > limit) {
        await reader.cancel();
        throw new Error(TOO_BIG);
      }
      chunks.push(value);
    }
    out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  } else if (entry.method !== 0) {
    throw new Error(BROKEN);
  }
  if (out.length > limit) throw new Error(TOO_BIG);
  if (crc32(out) !== entry.crc) throw new Error(BROKEN);
  return out;
}

/* ----------------------------------------------------------------- xlsx */

/** Formatos de data que o Excel traz de fábrica. */
const DATE_FORMATS = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 57, 58]);

/** O formato criado pela pessoa é de data? Texto entre aspas e cores não contam. */
export const isDateFormat = (code: string) => /[dy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

/** Dia que o Excel guarda como número; vazio quando não é um dia que exista. */
export function serialDay(serial: number, since1904: boolean): string {
  const days = Math.floor(serial);
  // Antes de março de 1900 o Excel conta um dia que não existiu.
  if (!(days >= (since1904 ? 0 : 61) && days < 2_958_466)) return '';
  const at = new Date(Date.UTC(since1904 ? 1904 : 1899, since1904 ? 0 : 11, since1904 ? 1 : 30) + days * 86_400_000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(at.getUTCDate())}/${two(at.getUTCMonth() + 1)}/${at.getUTCFullYear()}`;
}

/**
 * Número como a pessoa o vê. `format` é o formato da célula: data vira
 * dia/mês/ano e "000000" devolve os zeros da frente. Sem isso, nada se adivinha.
 */
export function numberText(raw: string, format: { id: number; code: string }, since1904: boolean): string {
  const value = Number(raw);
  if (!raw.trim() || !Number.isFinite(value)) return raw;
  if (DATE_FORMATS.has(format.id) || isDateFormat(format.code)) {
    const day = serialDay(value, since1904);
    if (day) return day;
  }
  // 15 algarismos é o que o Excel guarda; o resto é sobra da conta.
  const text = String(Number(value.toPrecision(15)));
  return /^0+$/.test(format.code) && Number.isInteger(value) && value >= 0 ? text.padStart(format.code.length, '0') : text;
}

/** "BC12" → 54 (a primeira coluna é 0); -1 sem letras. */
export function column(reference: string): number {
  let index = 0;
  for (const letter of /^[A-Z]*/.exec(reference.toUpperCase())![0]) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

const all = (node: Document | Element, name: string) => Array.from(node.getElementsByTagNameNS('*', name));

function xml(bytes: Uint8Array): Document {
  const text = decode(bytes);
  // Planilha não traz DOCTYPE; com ele, um arquivo minúsculo se multiplica.
  if (/<!DOCTYPE/i.test(text)) throw new Error(BROKEN);
  const document = new DOMParser().parseFromString(text, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error(BROKEN);
  return document;
}

/** Texto de uma célula ou da lista comum, sem a leitura fonética do japonês. */
const richText = (node: Element) => all(node, 't')
  .filter((part) => part.parentElement?.localName !== 'rPh')
  .map((part) => part.textContent ?? '')
  .join('');

/** Endereço de um arquivo do zip citado por outro, a partir de `xl/`. */
function resolve(target: string): string {
  const parts: string[] = [];
  for (const part of (target.startsWith('/') ? target.slice(1) : `xl/${target}`).split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

async function readXlsx(bytes: Uint8Array): Promise<{ since1904: boolean; tables: Table[] }> {
  const entries = zipEntries(bytes);
  let budget = MAX_OPENED;
  const open = async (path: string): Promise<Document | null> => {
    const entry = entries.get(path);
    if (!entry) return null;
    const content = await inflate(bytes, entry, budget);
    budget -= content.length;
    return xml(content);
  };

  const workbook = await open('xl/workbook.xml');
  const relations = await open('xl/_rels/workbook.xml.rels');
  // .ods e .xlsb também são zip, mas por dentro são outra coisa.
  if (!workbook && (entries.has('content.xml') || entries.has('xl/workbook.bin'))) throw new Error(OTHER_FORMAT);
  if (!workbook || !relations) throw new Error(entries.size ? OTHER_FORMAT : BROKEN);

  const targets = new Map(all(relations, 'Relationship')
    .map((item) => [item.getAttribute('Id'), { path: resolve(item.getAttribute('Target') ?? ''), type: item.getAttribute('Type') ?? '' }]));
  const since1904 = all(workbook, 'workbookPr').some((item) => ['1', 'true'].includes(item.getAttribute('date1904') ?? ''));
  const shared = await open('xl/sharedStrings.xml');
  const strings = shared ? all(shared, 'si').map(richText) : [];
  const styles = await open('xl/styles.xml');
  const codes = new Map(styles ? all(styles, 'numFmt').map((item) => [Number(item.getAttribute('numFmtId')), item.getAttribute('formatCode') ?? '']) : []);
  const cellStyles = styles ? all(styles, 'cellXfs')[0] : undefined;
  const formats = cellStyles ? all(cellStyles, 'xf').map((item) => {
    const id = Number(item.getAttribute('numFmtId') ?? 0);
    return { id, code: codes.get(id) ?? '' };
  }) : [];

  const value = (cell: Element): string => {
    const type = cell.getAttribute('t') ?? 'n';
    if (type === 'inlineStr') return richText(cell);
    const raw = all(cell, 'v')[0]?.textContent;
    // Fórmula que nunca foi calculada não pode passar como vazio.
    if (!raw && type === 'n' && all(cell, 'f').length) return '(fórmula sem resultado)';
    if (raw === undefined || raw === null) return '';
    if (type === 's') return strings[Number(raw)] ?? '';
    if (type === 'b') return raw === '1' ? 'VERDADEIRO' : 'FALSO';
    if (type === 'd') return raw.slice(0, 10);
    if (type !== 'n') return raw;
    return numberText(raw, formats[Number(cell.getAttribute('s') ?? 0)] ?? { id: 0, code: '' }, since1904);
  };

  const tables: Table[] = [];
  for (const sheet of all(workbook, 'sheet')) {
    if ((sheet.getAttribute('state') ?? 'visible') !== 'visible') continue;
    const id = Array.from(sheet.attributes).find((item) => item.localName === 'id' && item.prefix)?.value;
    const target = targets.get(id ?? null);
    // Aba só de gráfico não tem células.
    if (!target?.type.endsWith('/worksheet')) continue;
    const document = await open(target.path);
    if (!document) throw new Error(BROKEN);
    let line = 0;
    const rows = all(document, 'row').map((row): Line => {
      line = Number(row.getAttribute('r')) || line + 1;
      const cells: string[] = [];
      let at = -1;
      for (const cell of all(row, 'c')) {
        const named = column(cell.getAttribute('r') ?? '');
        at = named >= 0 ? named : at + 1;
        if (at < MAX_COLUMNS) cells[at] = value(cell);
      }
      return { line, cells };
    });
    tables.push(table(sheet.getAttribute('name') ?? '', rows));
  }
  return { since1904, tables };
}

/** Abre o arquivo. Só volta aba com pelo menos uma linha abaixo dos títulos. */
export async function readBook(file: Blob): Promise<Book> {
  if (file.size === 0) throw new Error('Este arquivo está vazio. Escolha outro.');
  if (file.size > MAX_BYTES) throw new Error(TOO_BIG);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error(OLD_EXCEL);
  const excel = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let tables: Table[];
  let since1904 = false;
  if (excel) ({ tables, since1904 } = await readXlsx(bytes));
  else {
    const text = decode(bytes);
    // Foto, PDF e afins têm byte zero; texto não.
    if (text.includes('\u0000') || text.startsWith('%PDF')) throw new Error(OTHER_FORMAT);
    tables = [table('', parseCsv(text).map((cells, index) => ({ line: index + 1, cells })))];
  }
  const filled = tables.filter((item) => item.lines.length > 0);
  if (filled.length === 0) throw new Error('A planilha não tem linhas de animais abaixo dos títulos.');
  return { excel, since1904, tables: filled };
}

/**
 * O vendedor escrito na planilha só vale quando o nome bate com um único
 * parceiro ativo (sem contar acento, maiúscula e espaço). Nome parecido não
 * serve: gravaria a compra em nome de outro.
 */
export function matchSeller(name: string, partners: { id: string; name: string }[]): { id: string } | { problem: string } {
  const wanted = plain(name);
  const found = partners.filter((partner) => plain(partner.name) === wanted);
  if (found.length === 1) return { id: found[0]!.id };
  return {
    problem: found.length
      ? `Há mais de um parceiro chamado "${name}". Mude o nome de um deles em Parceiros`
      : `Vendedor "${name}" não está nos parceiros. Cadastre em Parceiros ou escreva o nome como está lá`,
  };
}
