import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

const LAB_SECRET = 'traceagro-dev-secret-change-me';

/** Assina sessão e código de entrada. O valor de laboratório é público. */
export function appSecret(): string {
  return process.env.AUTH_JWT_SECRET || LAB_SECRET;
}

/** Publicado com o segredo do repositório, qualquer um forjaria uma sessão. */
export function assertProductionSecret() {
  if (process.env.NODE_ENV !== 'production') return;
  const secret = appSecret();
  if (secret === LAB_SECRET || secret.length < 32) {
    throw new Error('defina AUTH_JWT_SECRET com 32 caracteres ou mais antes de publicar');
  }
  // Linha vazia no .env vale como ausente; uma chave curta, não.
  if (process.env.DATA_SECRET && process.env.DATA_SECRET.length < 32) {
    throw new Error('DATA_SECRET precisa ter 32 caracteres ou mais, ou ficar vazio');
  }
}

const dataKey = () =>
  Buffer.from(hkdfSync('sha256', process.env.DATA_SECRET || appSecret(), '', 'soberano:data', 32));

/** AES-256-GCM: iv, etiqueta e texto cifrado, em base64url. */
export function seal(text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey(), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString('base64url')).join('.');
}

export function unseal(sealed: string): string {
  const [iv, tag, body] = sealed.split('.').map((part) => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', dataKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}
