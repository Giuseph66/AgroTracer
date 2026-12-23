/**
 * Sites que podem chamar a API pelo navegador, separados por vírgula em
 * CORS_ORIGINS. Vazio: em produção nenhum de fora; no laboratório, todos.
 */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] | boolean {
  const list = (env.CORS_ORIGINS ?? '').split(',').map((one) => one.trim().replace(/\/+$/, '')).filter(Boolean);
  if (list.includes('*')) throw new Error('CORS_ORIGINS não aceita "*": liste os endereços dos sites');
  if (list.length) return list;
  return env.NODE_ENV !== 'production';
}
