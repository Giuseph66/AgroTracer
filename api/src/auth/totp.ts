import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Código de 6 números que muda a cada 30 s (RFC 6238), sem biblioteca. */
const STEP_SECONDS = 30;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret(): string {
  return [...randomBytes(32)].map((byte) => ALPHABET[byte & 31]).join('');
}

export function totpUri(secret: string, account: string): string {
  return `otpauth://totp/${encodeURIComponent(`Soberano:${account}`)}?secret=${secret}&issuer=Soberano`;
}

export function totpCode(secret: string, step: number): string {
  let bits = '';
  for (const letter of secret) bits += ALPHABET.indexOf(letter).toString(2).padStart(5, '0');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[19] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/**
 * Intervalo em que o código vale, ou `undefined`. Aceita um passo para cada
 * lado (relógio torto) e nunca um intervalo já usado.
 */
export function totpStep(
  secret: string, code: string, after: number | null, now = Date.now(),
): number | undefined {
  const current = Math.floor(now / 1000 / STEP_SECONDS);
  return [current - 1, current, current + 1].find((step) =>
    step > (after ?? -1) &&
    code.length === 6 && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code)));
}
