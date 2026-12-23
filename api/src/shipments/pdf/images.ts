import { promisify } from 'node:util';
import { deflate, inflate } from 'node:zlib';

import { A4, Pdf } from './writer';

const [pack, unpack] = [promisify(deflate), promisify(inflate)];

/** Motivo dito a quem imprime; o arquivo entra na capa como "imprima à parte". */
export class NotPrintable extends Error {}

/** Foto de celular passa de 12 milhões de pontos; acima disto é arquivo para derrubar servidor. */
const MAX_PIXELS = 60_000_000;
/** Com transparência, a imagem é aberta na memória do servidor. */
const MAX_CLEAR_PIXELS = 12_000_000;
const MARGIN = 28;

type Picture = {
  width: number; height: number;
  /** Como a foto foi tirada (EXIF, 1 a 8). */
  orientation: number;
  dictionary: string;
  bytes: Buffer;
};

/** Guarda a imagem no PDF, sem pôr em página; o tamanho vem já em pé. */
export async function embedImage(pdf: Pdf, mime: string, bytes: Buffer) {
  const picture = mime === 'image/jpeg' ? jpeg(bytes) : mime === 'image/png' ? await png(bytes) : undefined;
  if (!picture) throw new NotPrintable('este tipo de foto não entra no PDF');
  const id = pdf.add({
    dictionary: `/Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} ${picture.dictionary}`,
    bytes: picture.bytes,
  });
  const turned = picture.orientation > 4;
  const [width, height] = turned ? [picture.height, picture.width] : [picture.width, picture.height];
  return { id, width, height, turn: TURN[picture.orientation] ?? TURN[1]! };
}

/** Uma foto por página, no maior tamanho que cabe, em pé ou deitada como ela é. */
export async function addImage(pdf: Pdf, mime: string, bytes: Buffer) {
  const { id, width: w, height: h, turn } = await embedImage(pdf, mime, bytes);
  const size = w > h ? { width: A4.height, height: A4.width } : A4;
  const scale = Math.min((size.width - 2 * MARGIN) / w, (size.height - 2 * MARGIN) / h);
  const [dw, dh] = [w * scale, h * scale];
  const place = [dw, 0, 0, dh, (size.width - dw) / 2, (size.height - dh) / 2].map((n) => n.toFixed(3)).join(' ');
  pdf.addPage(`q ${place} cm ${turn} cm /I Do Q`, `/XObject << /I ${id} 0 R >>`, size);
}

/** Do quadrado da foto gravada para o quadrado da foto em pé. */
const TURN: Record<number, string> = {
  1: '1 0 0 1 0 0', 2: '-1 0 0 1 1 0', 3: '-1 0 0 -1 1 1', 4: '1 0 0 -1 0 1',
  5: '0 -1 -1 0 1 1', 6: '0 -1 1 0 0 1', 7: '0 1 1 0 0 0', 8: '0 1 -1 0 1 0',
};

const checkSize = (width: number, height: number) => {
  if (!width || !height) throw new NotPrintable('a foto está estragada');
  if (width * height > MAX_PIXELS) throw new NotPrintable('a foto é grande demais');
};

/** O JPEG vai inteiro, sem recomprimir; só se lê o tamanho, as cores e a posição. */
function jpeg(bytes: Buffer): Picture {
  let orientation = 1;
  let adobe = false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) break;
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue; }
    const length = bytes.readUInt16BE(at + 2);
    const part = bytes.subarray(at + 4, at + 2 + length);
    if (length < 2 || at + 2 + length > bytes.length) break;
    if (marker === 0xe1 && part.subarray(0, 6).toString('latin1') === 'Exif\0\0') orientation = exif(part.subarray(6));
    if (marker === 0xee && part.subarray(0, 5).toString('latin1') === 'Adobe') adobe = true;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      // C0 a C2 são os que o PDF aceita; os outros não saem de câmera nem de scanner.
      if (marker > 0xc2 || part.length < 6 || part[0] !== 8) break;
      const [height, width, components] = [part.readUInt16BE(1), part.readUInt16BE(3), part[5]!];
      const space = { 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK' }[components];
      if (!space) break;
      checkSize(width, height);
      return {
        width, height, orientation, bytes,
        dictionary: `/ColorSpace ${space} /BitsPerComponent 8 /Filter /DCTDecode${
          // O Photoshop grava CMYK ao contrário.
          components === 4 && adobe ? ' /Decode [1 0 1 0 1 0 1 0]' : ''}`,
      };
    }
    at += 2 + length;
  }
  throw new NotPrintable('a foto está estragada ou num formato fora do comum');
}

function exif(tiff: Buffer): number {
  if (tiff.length < 14) return 1;
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => at + 2 <= tiff.length ? little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at) : 0;
  const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0, count = u16(start); i < count && i < 200; i++) {
    const entry = start + 2 + i * 12;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

async function png(bytes: Buffer): Promise<Picture> {
  const broken = () => new NotPrintable('a imagem está estragada');
  let header: Buffer | undefined;
  let palette: Buffer | undefined;
  let clear: Buffer | undefined;
  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(at);
    const kind = bytes.toString('latin1', at + 4, at + 8);
    if (at + 12 + length > bytes.length) throw broken();
    const part = bytes.subarray(at + 8, at + 8 + length);
    if (kind === 'IHDR') header = part;
    else if (kind === 'PLTE') palette = part;
    else if (kind === 'tRNS') clear = part;
    else if (kind === 'IDAT') data.push(part);
    else if (kind === 'IEND') break;
    at += 12 + length;
  }
  if (!header || header.length < 13 || !data.length) throw broken();
  const [width, height] = [header.readUInt32BE(0), header.readUInt32BE(4)];
  const [depth, color, , , interlaced] = header.subarray(8);
  checkSize(width, height);
  if (interlaced) throw new NotPrintable('a imagem foi gravada em camadas (PNG entrelaçado)');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color!];
  if (!channels || (color === 3 && (!palette || palette.length % 3))) throw broken();
  const idat = Buffer.concat(data);

  // Sem transparência, os dados do PNG servem ao PDF como estão.
  if (color! < 4 && !clear) {
    const space = color === 3
      ? `[/Indexed /DeviceRGB ${palette!.length / 3 - 1} <${palette!.toString('hex')}>]`
      : color === 2 ? '/DeviceRGB' : '/DeviceGray';
    return {
      width, height, orientation: 1, bytes: idat,
      dictionary: `/ColorSpace ${space} /BitsPerComponent ${depth} /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${channels} /BitsPerComponent ${depth} /Columns ${width} >>`,
    };
  }
  if (depth !== 8) throw new NotPrintable('a imagem tem transparência num formato fora do comum');
  if (width * height > MAX_CLEAR_PIXELS) throw new NotPrintable('a imagem é grande demais');

  const stride = width * channels;
  let raw: Buffer;
  try {
    raw = await unpack(idat, { maxOutputLength: (stride + 1) * height + 1 });
  } catch {
    throw broken();
  }
  if (raw.length < (stride + 1) * height) throw broken();
  const paper = Buffer.alloc(width * height * 3);
  let above: Buffer = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const from = y * (stride + 1);
    const line = raw.subarray(from + 1, from + 1 + stride);
    unfilter(raw[from]!, line, above, channels);
    above = line;
    for (let x = 0; x < width; x++) {
      const at = x * channels;
      const value = line[at]!;
      const [r, g, b, a] = color === 6 ? [value, line[at + 1]!, line[at + 2]!, line[at + 3]!]
        : color === 4 ? [value, value, value, line[at + 1]!]
          : color === 3 ? [palette![value * 3] ?? 0, palette![value * 3 + 1] ?? 0, palette![value * 3 + 2] ?? 0, clear![value] ?? 255]
            : color === 2 ? [value, line[at + 1]!, line[at + 2]!, transparent(clear!, value, line[at + 1]!, line[at + 2]!)]
              : [value, value, value, transparent(clear!, value)];
      const to = (y * width + x) * 3;
      // O papel é branco: a parte transparente some nele.
      paper[to] = 255 - (255 - r!) * a! / 255;
      paper[to + 1] = 255 - (255 - g!) * a! / 255;
      paper[to + 2] = 255 - (255 - b!) * a! / 255;
    }
  }
  return {
    width, height, orientation: 1, bytes: await pack(paper),
    dictionary: '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode',
  };
}

const transparent = (clear: Buffer, ...color: number[]) =>
  color.every((value, i) => clear[i * 2 + 1] === value) ? 0 : 255;

function unfilter(kind: number, line: Buffer, above: Buffer, step: number) {
  for (let i = 0; i < line.length; i++) {
    const left = i >= step ? line[i - step]! : 0;
    const up = above[i]!;
    const corner = i >= step ? above[i - step]! : 0;
    let guess = 0;
    if (kind === 1) guess = left;
    else if (kind === 2) guess = up;
    else if (kind === 3) guess = (left + up) >> 1;
    else if (kind === 4) {
      const p = left + up - corner;
      const [a, b, c] = [Math.abs(p - left), Math.abs(p - up), Math.abs(p - corner)];
      guess = a <= b && a <= c ? left : b <= c ? up : corner;
    } else if (kind !== 0) throw new NotPrintable('a imagem está estragada');
    line[i] = line[i]! + guess;
  }
}
