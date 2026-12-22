import {
  Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Patch,
  Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { hashApiKey, newApiKey } from '../auth/api-key';
import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

class SupportAccessDto {
  @IsBoolean({ message: 'informe se o suporte pode entrar' })
  allowed: boolean;
}

class ApiKeyDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'dê um nome para a chave' })
  @MinLength(2, { message: 'dê um nome para a chave' })
  @MaxLength(60, { message: 'nome longo demais' })
  name: string;
}

/** Quem de fora alcança os dados: suporte da plataforma e outros sistemas. */
@Controller('organization')
export class AccessController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('support')
  async support(@Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO', 'AUDI']);
    const id = request.user.organizationId;
    const [organization, sessions] = await Promise.all([
      this.pool.query(
        `SELECT support_allowed AS allowed FROM core.organization WHERE id = $1`, [id]),
      this.pool.query(
        `SELECT s.id, a.name AS "adminName", s.reason, s.started_at AS "startedAt",
                COALESCE(s.ended_at, s.expires_at) AS "endsAt",
                (s.ended_at IS NULL AND s.expires_at > now()) AS open,
                (SELECT count(*)::int FROM core.audit_log l
                  WHERE l.organization_id = $1 AND l.detail->>'support' = s.id::text
                    AND l.action NOT LIKE 'SUPPORT\\_%') AS changes
           FROM core.support_session s
           JOIN core.app_user a ON a.id = s.admin_id
          WHERE s.organization_id = $1 ORDER BY s.started_at DESC LIMIT 50`, [id]),
    ]);
    return { data: { allowed: organization.rows[0].allowed, sessions: sessions.rows } };
  }

  /** Fechar derruba na hora quem estiver dentro. */
  @Patch('support')
  async setSupport(@Body() body: SupportAccessDto, @Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO']);
    refuseSupport(request.user, 'mudar a permissão do próprio acesso');
    const id = request.user.organizationId;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE core.organization SET support_allowed = $2 WHERE id = $1', [id, body.allowed]);
      if (!body.allowed) {
        await client.query(
          `UPDATE core.support_session SET ended_at = now()
            WHERE organization_id = $1 AND ended_at IS NULL AND expires_at > now()`, [id]);
      }
      await audit(client, request.user,
        body.allowed ? 'SUPPORT_ALLOWED' : 'SUPPORT_BLOCKED', 'ORGANIZATION', id);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { data: { allowed: body.allowed } };
  }

  @Get('api-keys')
  async keys(@Req() request: Scoped) {
    requireRole(request.user, ['ADMO']);
    const { rows } = await this.pool.query(
      `SELECT k.id, k.name, k.prefix, u.name AS "createdBy", k.created_at AS "createdAt",
              k.last_used_at AS "lastUsedAt", k.revoked_at AS "revokedAt"
         FROM core.api_key k JOIN core.app_user u ON u.id = k.created_by
        WHERE k.organization_id = $1
        ORDER BY (k.revoked_at IS NULL) DESC, k.created_at DESC`, [request.user.organizationId]);
    return { data: rows };
  }

  /** A chave aparece uma vez; aqui fica só o hash. */
  @Post('api-keys')
  async createKey(@Body() body: ApiKeyDto, @Req() request: Scoped) {
    requireRole(request.user, ['ADMO']);
    refuseSupport(request.user, 'criar chave de integração');
    const id = uuidv7();
    const key = newApiKey();
    await this.pool.query(
      `INSERT INTO core.api_key (id, organization_id, name, prefix, key_hash, created_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, request.user.organizationId, body.name, key.slice(0, 10), hashApiKey(key),
        request.user.actorId]);
    await audit(this.pool, request.user, 'API_KEY_CREATED', 'API_KEY', id, { name: body.name });
    return { data: { id, name: body.name, key } };
  }

  @Post('api-keys/:id/revoke')
  @HttpCode(200)
  async revokeKey(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    requireRole(request.user, ['ADMO']);
    const { rows } = await this.pool.query(
      `UPDATE core.api_key SET revoked_at = now()
        WHERE id = $1 AND organization_id = $2 AND revoked_at IS NULL RETURNING name`,
      [id, request.user.organizationId]);
    if (!rows[0]) throw new NotFoundException('chave não encontrada ou já cancelada');
    await audit(this.pool, request.user, 'API_KEY_REVOKED', 'API_KEY', id, { name: rows[0].name });
    return { data: { id } };
  }
}
