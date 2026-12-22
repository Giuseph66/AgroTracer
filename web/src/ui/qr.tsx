/**
 * QR Code (ISO 18004) em SVG, sem dependência: modo byte, correção M,
 * versões 1 a 10 (até 213 bytes, de sobra para o endereço de um lote).
 */

/** Por versão: bytes de correção por bloco e, por grupo, [blocos, bytes de dado]. */
const BLOCKS: [number, ...[number, number][]][] = [
  [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]],
  [16, [4, 27]], [18, [4, 31]], [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const MASKS: ((row: number, col: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => (r * c) % 2 + (r * c) % 3 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) % 2 === 0,
  (r, c) => ((r + c) % 2 + (r * c) % 3) % 2 === 0,
];

// Aritmética no corpo GF(256) do Reed-Solomon.
function multiply(a: number, b: number): number {
  let result = 0;
  for (let i = 7; i >= 0; i--) {
    result = (result << 1) ^ ((result >>> 7) * 0x11d);
    result ^= ((b >>> i) & 1) * a;
  }
  return result;
}

function errorBytes(data: number[], length: number): number[] {
  // Polinômio gerador, sem o coeficiente mais alto.
  const generator = new Array<number>(length).fill(0);
  generator[length - 1] = 1;
  let root = 1;
  for (let i = 0; i < length; i++) {
    for (let j = 0; j < length; j++) {
      generator[j] = multiply(generator[j]!, root) ^ (generator[j + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  const rest = new Array<number>(length).fill(0);
  for (const byte of data) {
    const factor = byte ^ rest.shift()!;
    rest.push(0);
    for (let i = 0; i < length; i++) rest[i]! ^= multiply(generator[i]!, factor);
  }
  return rest;
}

/** Dados e correção intercalados, na ordem em que entram no desenho. */
function codewords(text: string): { version: number; bytes: number[] } {
  const input = [...new TextEncoder().encode(text)];
  const capacity = (version: number) => BLOCKS[version - 1]!.slice(1)
    .reduce<number>((sum, group) => sum + (group as number[])[0]! * (group as number[])[1]!, 0);
  const countBits = (version: number) => (version < 10 ? 8 : 16);
  const version = BLOCKS.findIndex((_, i) => 4 + countBits(i + 1) + input.length * 8 <= capacity(i + 1) * 8) + 1;
  if (!version) throw new Error('texto grande demais para o QR');

  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(input.length, countBits(version));
  for (const byte of input) push(byte, 8);
  const room = capacity(version) * 8;
  push(0, Math.min(4, room - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) push(pad, 8);
  const data = Array.from({ length: room / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2));

  const [errorLength, ...groups] = BLOCKS[version - 1]!;
  const blocks: number[][] = [];
  let offset = 0;
  for (const [count, size] of groups) {
    for (let i = 0; i < count; i++) blocks.push(data.slice(offset, (offset += size)));
  }
  const corrections = blocks.map((block) => errorBytes(block, errorLength));
  const bytes: number[] = [];
  const longest = Math.max(...blocks.map((block) => block.length));
  for (let i = 0; i < longest; i++) {
    for (const block of blocks) if (i < block.length) bytes.push(block[i]!);
  }
  for (let i = 0; i < errorLength; i++) for (const block of corrections) bytes.push(block[i]!);
  return { version, bytes };
}

/** Resto BCH usado nas informações de formato e de versão. */
function bch(value: number, generator: number, degree: number): number {
  let rest = value;
  for (let i = 0; i < degree; i++) rest = (rest << 1) ^ ((rest >>> (degree - 1)) * generator);
  return (value << degree) | rest;
}

/** Matriz do QR: `true` é módulo escuro. `forceMask` serve à conferência. */
export function qrMatrix(text: string, forceMask?: number): boolean[][] {
  const { version, bytes } = codewords(text);
  const size = 17 + version * 4;
  const dark = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (row: number, col: number, value: boolean) => {
    dark[row]![col] = value;
    fixed[row]![col] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Os três olhos, com a margem branca em volta.
  for (const [row, col] of [[3, 3], [3, size - 4], [size - 4, 3]] as const) {
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const distance = Math.max(Math.abs(x), Math.abs(y));
        if (dark[row + y]?.[col + x] !== undefined) set(row + y, col + x, distance !== 2 && distance !== 4);
      }
    }
  }
  const centers = ALIGN[version - 1]!;
  const last = centers.length - 1;
  centers.forEach((row, i) => centers.forEach((col, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) set(row + y, col + x, Math.max(Math.abs(x), Math.abs(y)) !== 1);
    }
  }));
  if (version >= 7) {
    const info = bch(version, 0x1f25, 12);
    for (let i = 0; i < 18; i++) {
      const value = ((info >>> i) & 1) === 1;
      set(Math.floor(i / 3), size - 11 + (i % 3), value);
      set(size - 11 + (i % 3), Math.floor(i / 3), value);
    }
  }

  const format = (mask: number) => {
    // Os dois bits de nível são 00 para a correção M.
    const info = bch(mask, 0x537, 10) ^ 0x5412;
    const bit = (i: number) => ((info >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(i, 8, bit(i));
    set(7, 8, bit(6));
    set(8, 8, bit(7));
    set(8, 7, bit(8));
    for (let i = 9; i < 15; i++) set(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) set(8, size - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) set(size - 15 + i, 8, bit(i));
    set(size - 8, 8, true);
  };
  format(0);

  // Dados em zigue-zague, de baixo para cima, duas colunas por vez.
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const row = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      for (const col of [right, right - 1]) {
        if (fixed[row]![col]) continue;
        dark[row]![col] = (((bytes[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1) === 1;
        index++;
      }
    }
  }

  const flip = (mask: number) => {
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (!fixed[row]![col] && MASKS[mask]!(row, col)) dark[row]![col] = !dark[row]![col];
      }
    }
  };
  let best = forceMask ?? 0;
  if (forceMask === undefined) {
    let lowest = Infinity;
    for (let mask = 0; mask < MASKS.length; mask++) {
      flip(mask);
      format(mask);
      const score = penalty(dark);
      if (score < lowest) {
        lowest = score;
        best = mask;
      }
      flip(mask);
    }
  }
  flip(best);
  format(best);
  return dark;
}

/** Quanto o desenho atrapalha a leitura (regras de máscara da norma). */
function penalty(dark: boolean[][]): number {
  const size = dark.length;
  const columns = dark.map((_, col) => dark.map((row) => row[col]!));
  let score = 0;
  for (const line of [...dark, ...columns]) {
    const text = line.map(Number).join('');
    for (const run of text.match(/0{5,}|1{5,}/g) ?? []) score += run.length - 2;
    score += 40 * (text.match(/(?=10111010000|00001011101)/g)?.length ?? 0);
  }
  for (let row = 1; row < size; row++) {
    for (let col = 1; col < size; col++) {
      const value = dark[row]![col];
      if (dark[row - 1]![col] === value && dark[row]![col - 1] === value && dark[row - 1]![col - 1] === value) score += 3;
    }
  }
  const total = dark.flat().filter(Boolean).length;
  return score + 10 * Math.floor(Math.abs((total * 20) / (size * size) - 10));
}

/** Sempre preto no branco, com a margem de 4 módulos, em qualquer tema. */
export function QrCode({ value, label, size = 200 }: { value: string; label: string; size?: number }) {
  const matrix = qrMatrix(value);
  const path = matrix.flatMap((row, y) => row.map((on, x) => (on ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  const side = matrix.length + 8;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${side} ${side}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={side} height={side} fill="white" />
      <path d={path} fill="black" />
    </svg>
  );
}
