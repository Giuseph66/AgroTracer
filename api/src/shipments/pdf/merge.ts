import { NotPrintable } from './images';
import { Pdf } from './writer';

/**
 * Junta as páginas de um PDF anexado. Só aceita o caso simples e conferível:
 * tabela de objetos comum, sem senha, sem objetos comprimidos e sem conteúdo
 * que mora fora da página (formulário, carimbo, camada). Na dúvida recusa, e o
 * arquivo entra na capa para ser impresso à parte: papel faltando um pedaço é
 * pior que papel à parte.
 */
const MAX_PAGES = 60;
const MAX_OBJECTS = 20_000;
const MAX_DEPTH = 60;

class Ref {
  constructor(readonly id: number, readonly generation: number) {}
}
/** Nome, número, texto e palavra-chave seguem como estavam escritos. */
class Raw {
  constructor(readonly text: string) {}
}
class Stream {
  constructor(readonly dictionary: Dictionary, readonly bytes: Buffer) {}
}
type Dictionary = Map<string, Value>;
type Value = Raw | Ref | Stream | Dictionary | Value[];

const strange = () => new NotPrintable('este PDF está num formato que não dá para juntar');
const isRaw = (value: Value | undefined, text: string) => value instanceof Raw && value.text === text;

export function addPdf(pdf: Pdf, bytes: Buffer) {
  const source = new Source(bytes);
  const pages = source.pages();
  const copied = new Map<number, number>();
  const queue: { from: number; to: number }[] = [];

  const write = (value: Value, depth = 0): string => {
    if (depth > MAX_DEPTH) throw strange();
    if (value instanceof Raw) return value.text;
    if (value instanceof Ref) {
      let to = copied.get(value.id);
      if (!to) {
        if (copied.size >= MAX_OBJECTS) throw strange();
        to = pdf.reserve();
        copied.set(value.id, to);
        queue.push({ from: value.id, to });
      }
      return `${to} 0 R`;
    }
    if (Array.isArray(value)) return `[${value.map((item) => write(item, depth + 1)).join(' ')}]`;
    if (value instanceof Stream) throw strange();
    return `<< ${entries(value, depth)} >>`;
  };
  const entries = (dictionary: Dictionary, depth: number, skip: string[] = []) => [...dictionary]
    .filter(([key]) => !skip.includes(key))
    .map(([key, value]) => `/${key} ${write(value, depth + 1)}`).join('\n');

  // A página só entra no fim: recusa no meio não deixa meia guia.
  const ready = pages.map((page) => {
    const id = pdf.reserve();
    const kept = [...page].filter(([key]) =>
      ['MediaBox', 'CropBox', 'Rotate', 'Resources', 'Contents', 'UserUnit', 'Group'].includes(key));
    pdf.set(id, `<< /Type /Page /Parent ${pdf.parent}\n${entries(new Map(kept), 0)} >>`);
    return id;
  });
  // A fila cresce enquanto é lida: cada objeto traz os que ele cita.
  for (const next of queue) {
    const value = source.object(next.from);
    // Página citada por outro objeto traria o arquivo inteiro atrás dela.
    if (value instanceof Map && (isRaw(value.get('Type'), '/Page') || isRaw(value.get('Type'), '/Pages') ||
        isRaw(value.get('Type'), '/Catalog'))) pdf.set(next.to, 'null');
    else if (value instanceof Stream) {
      if (value.dictionary.has('F') || value.dictionary.has('OC')) throw strange();
      pdf.set(next.to, { dictionary: entries(value.dictionary, 0, ['Length', 'StructParent', 'StructParents', 'Metadata']), bytes: value.bytes });
    } else pdf.set(next.to, write(value));
  }
  for (const id of ready) pdf.addReadyPage(id);
}

class Source {
  private readonly text: string;
  private readonly offsets = new Map<number, { at: number; generation: number } | null>();
  private readonly cache = new Map<number, Value>();
  private readonly trailer: Dictionary = new Map();

  constructor(private readonly bytes: Buffer) {
    this.text = bytes.toString('latin1');
    this.readTables();
    if (this.trailer.has('Encrypt')) throw new NotPrintable('este PDF tem senha');
  }

  pages(): Dictionary[] {
    const catalog = this.dictionary(this.trailer.get('Root'));
    // Camada pode estar escondida de quem só olha a página.
    if (catalog.has('OCProperties')) throw strange();
    const found: Dictionary[] = [];
    const seen = new Set<number>();
    const walk = (value: Value | undefined, inherited: Dictionary, depth: number) => {
      if (value instanceof Ref) {
        if (seen.has(value.id)) throw strange();
        seen.add(value.id);
      }
      const node = this.dictionary(value);
      if (depth > MAX_DEPTH) throw strange();
      const own: Dictionary = new Map(inherited);
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) {
        if (node.has(key)) own.set(key, node.get(key)!);
      }
      const kids = this.resolve(node.get('Kids'));
      if (Array.isArray(kids)) {
        for (const kid of kids) walk(kid, own, depth + 1);
        return;
      }
      if (!isRaw(this.resolve(node.get('Type')), '/Page') || !own.has('MediaBox')) throw strange();
      this.refuseLoose(node.get('Annots'));
      const contents = this.resolve(node.get('Contents'));
      const drawn = Array.isArray(contents) ? contents.map((part) => this.resolve(part)) : [contents];
      if (!drawn.length || !drawn.every((part) => part instanceof Stream)) throw strange();
      if (found.length >= MAX_PAGES) throw new NotPrintable(`este PDF passa de ${MAX_PAGES} páginas`);
      found.push(new Map([...node, ...own]));
    };
    walk(catalog.get('Pages'), new Map(), 0);
    const count = this.resolve(this.dictionary(catalog.get('Pages')).get('Count'));
    if (!found.length || !isRaw(count, String(found.length))) throw strange();
    return found;
  }

  /** Assinatura, carimbo e campo preenchido são desenhados por cima da página; endereço de site, não. */
  private refuseLoose(annotations: Value | undefined) {
    const list = this.resolve(annotations);
    if (list === undefined || isRaw(list, 'null')) return;
    if (!Array.isArray(list)) throw strange();
    for (const item of list) {
      if (!isRaw(this.resolve(this.dictionary(item).get('Subtype')), '/Link')) {
        throw new NotPrintable('este PDF tem assinatura, carimbo ou campo preenchido por cima da página');
      }
    }
  }

  object(id: number): Value {
    const cached = this.cache.get(id);
    if (cached) return cached;
    const entry = this.offsets.get(id);
    // A norma manda ler como nulo; aqui seria uma folha em branco que ninguém percebe.
    if (!entry) throw strange();
    const reader = new Reader(this.text, entry.at);
    if (reader.number() !== id || reader.number() !== entry.generation || reader.word() !== 'obj') throw strange();
    let value = reader.value();
    if (reader.startsStream()) {
      if (!(value instanceof Map)) throw strange();
      value = new Stream(value, this.streamBytes(value, reader.at));
    } else if (reader.word() !== 'endobj') throw strange();
    this.cache.set(id, value);
    return value;
  }

  private streamBytes(dictionary: Dictionary, from: number): Buffer {
    const length = this.resolve(dictionary.get('Length'));
    const size = length instanceof Raw && /^\d+$/.test(length.text) ? Number(length.text) : NaN;
    // Tamanho errado cortaria o conteúdo sem ninguém notar.
    if (!(from + size <= this.bytes.length) || !/^\s{0,2}endstream/.test(this.text.slice(from + size, from + size + 14))) throw strange();
    return this.bytes.subarray(from, from + size);
  }

  resolve(value: Value | undefined): Value | undefined {
    for (let hops = 0; value instanceof Ref; hops++) {
      if (hops > 10) throw strange();
      value = this.object(value.id);
    }
    return value;
  }

  private dictionary(value: Value | undefined): Dictionary {
    const found = this.resolve(value);
    if (!(found instanceof Map)) throw strange();
    return found;
  }

  /** Da tabela mais nova para a mais velha: a primeira que fala do objeto é a que vale. */
  private readTables() {
    const last = this.text.lastIndexOf('startxref');
    let at: number | undefined = last < 0 ? NaN : new Reader(this.text, last + 9).number();
    for (const seen = new Set<number>(); at !== undefined;) {
      if (!(at >= 0 && at < this.text.length) || seen.has(at) || seen.size > 50) throw strange();
      seen.add(at);
      const reader: Reader = new Reader(this.text, at);
      if (reader.word() !== 'xref') throw strange();
      for (let word = reader.word(); word !== 'trailer'; word = reader.word()) {
        const [first, count] = [Number(word), reader.number()];
        if (!Number.isInteger(first) || first < 0 || count > MAX_OBJECTS * 5) throw strange();
        for (let i = 0; i < count; i++) {
          const [offset, generation, kind] = [reader.number(), reader.number(), reader.word()];
          if (kind !== 'n' && kind !== 'f') throw strange();
          if (!this.offsets.has(first + i)) this.offsets.set(first + i, kind === 'n' ? { at: offset, generation } : null);
        }
      }
      const trailer: Value = reader.value();
      if (!(trailer instanceof Map) || trailer.has('XRefStm')) throw strange();
      for (const [key, value] of trailer) if (!this.trailer.has(key)) this.trailer.set(key, value);
      const previous: Value | undefined = trailer.get('Prev');
      at = previous instanceof Raw ? Number(previous.text) : undefined;
    }
  }
}

/** Lê os valores do PDF na ordem em que estão escritos. */
class Reader {
  constructor(private readonly text: string, public at: number) {}

  private skip() {
    for (;;) {
      const char = this.text[this.at];
      if (char === '%') while (this.at < this.text.length && !'\r\n'.includes(this.text[this.at]!)) this.at++;
      else if (char !== undefined && '\0\t\n\f\r '.includes(char)) this.at++;
      else return;
    }
  }

  private take(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.text)?.[0];
    if (found !== undefined) this.at += found.length;
    return found;
  }

  word(): string {
    this.skip();
    return this.take(/[^\0\t\n\f\r ()<>[\]{}/%]+/y) ?? '';
  }

  number(): number {
    const word = this.word();
    if (!/^\d{1,10}$/.test(word)) throw strange();
    return Number(word);
  }

  startsStream(): boolean {
    this.skip();
    return this.take(/stream(\r\n|\n)/y) !== undefined;
  }

  value(depth = 0): Value {
    if (depth > MAX_DEPTH) throw strange();
    this.skip();
    const char = this.text[this.at];
    if (char === '/') return new Raw(this.take(/\/[^\0\t\n\f\r ()<>[\]{}/%]*/y)!);
    if (char === '(') return new Raw(this.literal());
    if (this.text.startsWith('<<', this.at)) {
      this.at += 2;
      const dictionary: Dictionary = new Map();
      for (;;) {
        this.skip();
        if (this.text.startsWith('>>', this.at)) { this.at += 2; return dictionary; }
        const key = this.take(/\/[^\0\t\n\f\r ()<>[\]{}/%]+/y);
        if (!key) throw strange();
        dictionary.set(key.slice(1), this.value(depth + 1));
      }
    }
    if (char === '<') {
      const hex = this.take(/<[\da-fA-F\s\0]*>/y);
      if (!hex) throw strange();
      return new Raw(hex);
    }
    if (char === '[') {
      this.at++;
      const list: Value[] = [];
      for (;;) {
        this.skip();
        if (this.text[this.at] === ']') { this.at++; return list; }
        list.push(this.value(depth + 1));
      }
    }
    const ref = this.take(/\d{1,10}[\0\t\n\f\r ]+\d{1,5}[\0\t\n\f\r ]+R(?![^\0\t\n\f\r ()<>[\]{}/%])/y);
    if (ref) {
      const [id, generation] = ref.split(/[\0\s]+/).map(Number);
      return new Ref(id!, generation!);
    }
    const word = this.word();
    if (!/^([+-]?(\d+\.?\d*|\.\d+)|true|false|null)$/.test(word)) throw strange();
    return new Raw(word);
  }

  private literal(): string {
    const from = this.at;
    for (let open = 0; this.at < this.text.length; this.at++) {
      const char = this.text[this.at];
      if (char === '\\') this.at++;
      else if (char === '(') open++;
      else if (char === ')' && --open === 0) return this.text.slice(from, ++this.at);
    }
    throw strange();
  }
}
