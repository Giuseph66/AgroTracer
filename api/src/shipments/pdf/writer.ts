/**
 * Escritor de PDF do tamanho do que a pasta precisa: texto em Helvetica, linhas,
 * retângulos e páginas vindas de outros arquivos. Medidas em pontos, A4.
 */
export const A4 = { width: 595, height: 842 };

/** Conteúdo de objeto: texto do PDF ou corrente de bytes já comprimida. */
export type Body = string | { dictionary: string; bytes: Buffer };

export class Pdf {
  private readonly objects: (Body | undefined)[] = [];
  private readonly pages: number[] = [];
  readonly root = this.reserve();
  private readonly tree = this.reserve();
  private readonly regular = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  private readonly bold = this.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');

  reserve(): number {
    this.objects.push(undefined);
    return this.objects.length;
  }

  set(id: number, body: Body) {
    this.objects[id - 1] = body;
  }

  add(body: Body): number {
    const id = this.reserve();
    this.set(id, body);
    return id;
  }

  /** Passa as últimas `count` páginas para a frente: a capa só se escreve depois dos anexos. */
  bringForward(count: number) {
    this.pages.unshift(...this.pages.splice(-count));
  }

  /** Desfaz o que um arquivo recusado no meio deixou. */
  async attempt(work: () => void | Promise<void>) {
    const before = this.objects.length;
    try {
      await work();
    } catch (error) {
      this.objects.length = before;
      throw error;
    }
  }

  get pageCount() {
    return this.pages.length;
  }

  /** `resources` é o miolo do dicionário, além das fontes. */
  addPage(content: string, resources = '', size = A4) {
    const bytes = Buffer.from(content, 'latin1');
    const stream = this.add({ dictionary: '', bytes });
    this.addReadyPage(this.add(`<< /Type /Page /Parent ${this.parent} /MediaBox [0 0 ${size.width} ${size.height}]
/Resources << /Font << /R ${this.regular} 0 R /B ${this.bold} 0 R >> ${resources} >> /Contents ${stream} 0 R >>`));
  }

  /** Página montada por quem chama, que aponta para `parent`. */
  addReadyPage(id: number) {
    this.pages.push(id);
  }

  get parent() {
    return `${this.tree} 0 R`;
  }

  build(title: string): Buffer {
    this.set(this.root, `<< /Type /Catalog /Pages ${this.parent} >>`);
    this.set(this.tree, `<< /Type /Pages /Kids [${this.pages.map((id) => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    const info = this.add(`<< /Title (${escape(title)}) /Producer (Soberano) >>`);
    const chunks: Buffer[] = [];
    let size = 0;
    const write = (part: string | Buffer) => {
      const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part;
      chunks.push(bytes);
      size += bytes.length;
    };
    // Os quatro bytes altos dizem a quem transporta o arquivo que ele é binário.
    write('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n');
    const offsets = this.objects.map((body, index) => {
      const at = size;
      write(`${index + 1} 0 obj\n`);
      if (body === undefined) write('null');
      else if (typeof body === 'string') write(body);
      else {
        write(`<< ${body.dictionary} /Length ${body.bytes.length} >>\nstream\n`);
        write(body.bytes);
        write('\nendstream');
      }
      write('\nendobj\n');
      return at;
    });
    const table = size;
    write(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
    write(offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join(''));
    write(`trailer\n<< /Size ${offsets.length + 1} /Root ${this.root} 0 R /Info ${info} 0 R >>\nstartxref\n${table}\n%%EOF\n`);
    return Buffer.concat(chunks);
  }
}

/** Sinais que o WinAnsi tem fora do Latin-1, e os que ele não tem. */
const SIGNS: Record<string, string> = {
  '€': '\x80', '…': '\x85', '‘': '\x91', '’': '\x92', '“': '\x93', '”': '\x94', '•': '\x95', '–': '\x96', '—': '\x97',
  '→': '>', '\t': ' ', '\n': ' ',
};

export const encode = (text: string) => [...text.normalize('NFC')]
  .map((char) => SIGNS[char] ?? (/[\x20-\x7e\xa0-\xff]/.test(char) ? char : '?')).join('');

const escape = (text: string) => encode(text).replace(/[\\()]/g, '\\$&');

// Larguras da Helvetica (AFM), em milésimos do corpo, do espaço ao til.
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export function widthOf(text: string, size: number, bold = false): number {
  let sum = 0;
  for (const char of text.normalize('NFD')) {
    // Acento solto não ocupa lugar; a negrita é até 8% mais larga.
    if (!/\p{M}/u.test(char)) sum += WIDTHS[char.charCodeAt(0) - 32] ?? 600;
  }
  return sum * size / 1000 * (bold ? 1.08 : 1);
}

/** Quebra entre palavras; palavra maior que a linha é partida. */
export function wrap(text: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    if (line && widthOf(`${line} ${word}`, size, bold) > width) {
      lines.push(line);
      line = '';
    }
    while (widthOf(word, size, bold) > width) {
      let cut = [...word].length;
      const letters = [...word];
      while (cut > 1 && widthOf(letters.slice(0, cut).join(''), size, bold) > width) cut--;
      lines.push(letters.slice(0, cut).join(''));
      word = letters.slice(cut).join('');
    }
    line = line ? `${line} ${word}` : word;
  }
  return line || !lines.length ? [...lines, line] : lines;
}

/** Desenho de uma página, de cima para baixo: `y` é a distância do topo. */
export class Canvas {
  private readonly parts: string[] = [];

  text(x: number, y: number, text: string, size = 10, style: { bold?: boolean; gray?: number } = {}) {
    this.parts.push(`BT ${style.gray ?? 0} g /${style.bold ? 'B' : 'R'} ${size} Tf ${x} ${A4.height - y} Td (${escape(text)}) Tj ET`);
  }

  line(x1: number, y1: number, x2: number, y2 = y1, width = 0.6, gray = 0.6) {
    this.parts.push(`${gray} G ${width} w ${x1} ${A4.height - y1} m ${x2} ${A4.height - y2} l S`);
  }

  box(x: number, y: number, width: number, height: number, color: [number, number, number]) {
    this.parts.push(`${color.join(' ')} rg ${x} ${A4.height - y - height} ${width} ${height} re f`);
  }

  frame(x: number, y: number, width: number, height: number) {
    this.parts.push(`0 G 0.8 w ${x} ${A4.height - y - height} ${width} ${height} re S`);
  }

  /** `turn` põe em pé a foto gravada deitada; a imagem vai nos recursos da página como `/name`. */
  image(name: string, x: number, y: number, width: number, height: number, turn: string) {
    this.parts.push(`q ${width.toFixed(3)} 0 0 ${height.toFixed(3)} ${x.toFixed(3)} ${(A4.height - y - height).toFixed(3)} cm ${turn} cm /${name} Do Q`);
  }

  toString() {
    return this.parts.join('\n');
  }
}
