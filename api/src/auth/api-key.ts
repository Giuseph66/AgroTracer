import { SetMetadata } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';

export const API_KEY_PREFIX = 'sob_';
export const API_KEY_READABLE = 'apiKeyReadable';

/** Rota que outro sistema do cliente pode ler com chave de integração. */
export const ApiKeyReadable = () => SetMetadata(API_KEY_READABLE, true);

export const newApiKey = () => API_KEY_PREFIX + randomBytes(32).toString('base64url');

/** Chave tem 256 bits de acaso: hash simples basta, não há o que adivinhar. */
export const hashApiKey = (key: string) => createHash('sha256').update(key).digest('hex');
