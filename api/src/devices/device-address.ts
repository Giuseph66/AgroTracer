import { CallHandler, ExecutionContext, Inject, Injectable, NestInterceptor, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { PG_POOL } from '../database/database.module';

/** Por quantos dias um endereço que deixou de ser usado fica guardado (Doc 13 §2). */
export const ADDRESS_KEEP_DAYS = 90;
/** De quanto em quanto tempo se anota de novo o mesmo endereço. */
const AGAIN_MS = 10 * 60_000;

/**
 * Endereço de rede de cada aparelho. É dado pessoal: vai só para
 * `core.device_address`, que tem prazo; nunca para o livro de auditoria, para os
 * eventos ou para o log.
 *
 * `request.ip` é o de quem conectou. Atrás de um proxy nosso, `main.ts` só lê o
 * `X-Forwarded-For` quando `TRUST_PROXY_HOPS` diz quantos saltos são nossos.
 */
@Injectable()
export class DeviceAddressInterceptor implements NestInterceptor, OnModuleInit, OnModuleDestroy {
  private readonly noted = new Map<string, number>();
  private timer?: NodeJS.Timeout;

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  onModuleInit() {
    void this.purge();
    this.timer = setInterval(() => void this.purge(), 24 * 60 * 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  intercept(context: ExecutionContext, next: CallHandler) {
    const { user, ip } = context.switchToHttp().getRequest<{ user?: AuthPrincipal; ip?: string }>();
    if (user?.deviceId && ip) void this.note(user.deviceId, ip.replace(/^::ffff:/, ''));
    return next.handle();
  }

  private async note(deviceId: string, ip: string) {
    const key = `${deviceId}|${ip}`;
    const now = Date.now();
    if (now - (this.noted.get(key) ?? 0) < AGAIN_MS) return;
    if (this.noted.size > 10_000) this.noted.clear();
    this.noted.set(key, now);
    try {
      await this.pool.query(
        `INSERT INTO core.device_address (device_id, organization_id, ip)
         SELECT id, organization_id, $2::inet FROM core.device WHERE id = $1 AND kind = 'MOBILE'
         ON CONFLICT (device_id, ip) DO UPDATE SET last_seen_at = now()`,
        [deviceId, ip]);
    } catch {
      // Sem o endereço no log: a mensagem do banco traria o valor.
      this.noted.delete(key);
      console.warn('não foi possível anotar o endereço de um aparelho');
    }
  }

  private async purge() {
    try {
      await this.pool.query(
        'DELETE FROM core.device_address WHERE last_seen_at < now() - make_interval(days => $1)',
        [ADDRESS_KEEP_DAYS]);
    } catch {
      console.warn('não foi possível limpar os endereços antigos de aparelhos');
    }
  }
}
