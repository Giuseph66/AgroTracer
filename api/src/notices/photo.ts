import {
  BadRequestException, PayloadTooLargeException, UnsupportedMediaTypeException,
} from '@nestjs/common';

import { embedImage } from '../shipments/pdf/images';
import { Pdf } from '../shipments/pdf/writer';

/** O mesmo teto da tabela. O aplicativo manda bem menos que isto. */
export const MAX_PHOTO_BYTES = 1536 * 1024;
/** O aplicativo reduz para 1280; a folga cobre arredondamento. */
const MAX_SIDE = 1600;

const notImage = () => new UnsupportedMediaTypeException('a foto precisa ser uma imagem JPG');
const broken = () => new BadRequestException('não deu para ler a foto; tire de novo');

/**
 * Confere os bytes e devolve a foto sem metadados: nada de EXIF, XMP,
 * comentário nem anexo depois do fim, onde a posição costuma ficar (§3.6). O
 * aplicativo já tira; aqui vale para quem mandar por outro caminho.
 */
export async function cleanPhoto(bytes: unknown): Promise<Buffer> {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new BadRequestException('a foto chegou vazia; tire de novo');
  }
  if (bytes.length > MAX_PHOTO_BYTES) {
    throw new PayloadTooLargeException('a foto passa de 1,5 MB');
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw notImage();
  const photo = strip(bytes);
  try {
    const { width, height } = await embedImage(new Pdf(), 'image/jpeg', photo);
    if (width > MAX_SIDE || height > MAX_SIDE) {
      throw new BadRequestException(`a foto passa de ${MAX_SIDE} pontos de lado`);
    }
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw broken();
  }
  return photo;
}

/**
 * Copia o JPEG trecho a trecho até o fim da imagem (FF D9). Dos trechos de
 * aplicação ficam só o JFIF (E0) e o de cor da Adobe (EE).
 */
function strip(bytes: Buffer): Buffer {
  const kept: Buffer[] = [bytes.subarray(0, 2)];
  let at = 2;
  let scanned = false;
  while (at + 2 <= bytes.length) {
    if (bytes[at] !== 0xff) throw broken();
    const marker = bytes[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd9) {
      if (!scanned) throw broken();
      kept.push(bytes.subarray(at, at + 2));
      return Buffer.concat(kept);
    }
    if (at + 4 > bytes.length) throw broken();
    let end = at + 2 + bytes.readUInt16BE(at + 2);
    if (end < at + 4 || end > bytes.length) throw broken();
    if (marker === 0xda) {
      scanned = true;
      // Depois do cabeçalho vêm os pontos, até o próximo marcador de verdade.
      while (end + 1 < bytes.length
        && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && (bytes[end + 1]! < 0xd0 || bytes[end + 1]! > 0xd7))) {
        end++;
      }
    }
    const extra = marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xee);
    if (!extra) kept.push(bytes.subarray(at, end));
    at = end;
  }
  throw broken();
}
