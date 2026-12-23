import { Body, Controller, Get, Inject, Put, Req } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

/**
 * Versão como quatro números, para comparar parte por parte (1.10 vem depois de
 * 1.9, e 1.0 é a mesma que 1.0.0). O que vem depois de + ou - não conta. Texto
 * que não é versão vira nulo: não se sabe, então ninguém está atrás.
 */
export const versionKey = (value: string) => `(CASE WHEN ${value} ~ '^\\d{1,6}(\\.\\d{1,6}){0,3}([+-].*)?$'
  THEN (string_to_array(split_part(split_part(${value}, '+', 1), '-', 1), '.') || '{0,0,0}'::text[])[1:4]::int[] END)`;

/** A que a plataforma marcou por último; nula enquanto não marcar. */
export const CURRENT_VERSION = '(SELECT version FROM core.app_release ORDER BY seq DESC LIMIT 1)';

/** A versão do aparelho é a do último registro que ele enviou. */
export const deviceVersion = (device: string) => `(SELECT e.app_version FROM core.event e
  WHERE e.device_id = ${device}.id ORDER BY e.occurred_at DESC LIMIT 1)`;

export const isOutdated = (version: string) =>
  `COALESCE(${versionKey(version)} < ${versionKey(CURRENT_VERSION)}, false)`;

class ReleaseDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @Matches(/^\d{1,4}(\.\d{1,4}){0,3}$/, { message: 'escreva a versão só com números e pontos, como 1.4.0' })
  version: string;
}

@Controller('platform/release')
@RequirePermission('platform.manage')
export class ReleaseController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** A versão atual e quantos celulares de clientes estão em cada uma. */
  @Get()
  async read() {
    const [current, versions] = await Promise.all([
      this.pool.query(
        `SELECT r.version, r.set_at AS "setAt", u.name AS "setBy"
           FROM core.app_release r JOIN core.app_user u ON u.id = r.set_by
          ORDER BY r.seq DESC LIMIT 1`),
      this.pool.query(
        `SELECT version, count(*)::int AS phones, ${isOutdated('version')} AS outdated
           FROM (SELECT ${deviceVersion('d')} AS version
                   FROM core.device d JOIN core.organization o ON o.id = d.organization_id
                  WHERE d.kind = 'MOBILE' AND d.status = 'ACTIVE' AND o.org_type <> 'FOUNDATION') phones
          GROUP BY version ORDER BY ${versionKey('version')} DESC NULLS LAST, version`),
    ]);
    return { data: { current: current.rows[0] ?? null, versions: versions.rows } };
  }

  @Put()
  async set(@Body() body: ReleaseDto, @Req() request: { user: AuthPrincipal }) {
    await this.pool.query(
      'INSERT INTO core.app_release (version, set_by) VALUES ($1, $2)', [body.version, request.user.actorId]);
    await audit(this.pool, request.user, 'RELEASE_MARKED', 'ORGANIZATION', request.user.organizationId,
      { version: body.version });
    return this.read();
  }
}
