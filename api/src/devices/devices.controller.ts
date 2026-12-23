import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { deviceInFarms } from '../auth/farm-scope';
import { RequirePermission } from '../auth/permission.decorator';
import { requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';
import { hasPhone, lockOrganization } from '../plans/limits';
import { releasePhones } from './release';
import { CURRENT_VERSION, deviceVersion, isOutdated } from '../platform/release';
import { ADDRESS_KEEP_DAYS } from './device-address';

const READERS = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];

class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  label?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'BLOCKED'])
  status?: 'ACTIVE' | 'BLOCKED';

  /** Recado que o telefone bloqueado mostra: com quem falar. Vazio apaga. */
  @IsOptional()
  @IsString()
  @MaxLength(160)
  blockNote?: string;
}

class ManyDevicesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsUUID(undefined, { each: true })
  ids: string[];

  @IsIn(['ACTIVE', 'BLOCKED'])
  status: 'ACTIVE' | 'BLOCKED';
}

/** Aparelho com quem usa; `$1` organização, `$2` fazendas, `$3` quem pede. */
const DEVICE = `
  SELECT d.id, d.label, d.model, d.kind, d.status,
         d.last_sequence::int AS "lastSequence",
         d.enrolled_at AS "enrolledAt", d.last_seen_at AS "lastSeenAt",
         u.name AS "userName", u.id AS "userId",
         d.revoked_at AS "blockedAt", d.block_note AS "blockNote", d.released_at AS "releasedAt",
         (SELECT b.name FROM core.app_user b WHERE b.id = d.blocked_by) AS "blockedBy",
         (SELECT count(*)::int FROM core.audit_log a
           WHERE a.device_id = d.id AND a.action = 'DEVICE_REFUSED'
             AND a.at >= d.revoked_at) AS attempts,
         ${deviceVersion('d')} AS "appVersion",
         ${CURRENT_VERSION} AS "currentVersion",
         (d.kind = 'MOBILE' AND d.status = 'ACTIVE' AND ${isOutdated(deviceVersion('d'))}) AS outdated
    FROM core.device d
    LEFT JOIN core.app_user u ON u.id = d.assigned_user_id
   WHERE d.organization_id = $1 AND ${deviceInFarms('$2', '$3')}`;

@Controller('devices')
export class DevicesController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Aparelhos da organização, para quem administra (Doc 7 — Dispositivos). */
  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, READERS);
    const { rows } = await this.pool.query(
      `${DEVICE} ORDER BY (d.status = 'ACTIVE') DESC, d.last_seen_at DESC NULLS LAST`,
      [request.user.organizationId, request.user.propertyIds, request.user.actorId],
    );
    return { data: rows };
  }

  /** Quem usa e já usou, o que mandou, o que foi recusado e as entradas. */
  @Get(':id')
  async detail(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: { user: AuthPrincipal }) {
    const { user } = request;
    requireRole(user, READERS);
    const { rows: [device] } = await this.pool.query(
      `${DEVICE} AND d.id = $4 AND d.kind = 'MOBILE'`,
      [user.organizationId, user.propertyIds, user.actorId, id]);
    if (!device) throw new NotFoundException('aparelho não encontrado');

    // Entradas com senha estão no livro; as com código, no próprio código usado.
    const entries = `
      SELECT actor_id AS who, at, 'password' AS how FROM core.audit_log
       WHERE device_id = $1 AND action = 'DEVICE_ENTERED' AND organization_id = $2
      UNION ALL
      SELECT user_id, used_at, 'code' FROM core.pairing_code
       WHERE used_device_id = $1 AND used_at IS NOT NULL AND organization_id = $2`;
    const args = [id, user.organizationId];
    const [counts, users, recent, refused] = await Promise.all([
      this.pool.query(
        `SELECT (SELECT count(*)::int FROM core.event WHERE device_id = $1 AND organization_id = $2) AS sent,
                (SELECT count(*)::int FROM core.ingestion_verdict v
                   JOIN core.device d ON d.id = v.device_id
                  WHERE v.device_id = $1 AND d.organization_id = $2 AND v.status <> 'ACCEPTED') AS refused`, args),
      this.pool.query(
        `SELECT u.name, min(seen.at) AS "firstAt", max(seen.at) AS "lastAt"
           FROM (SELECT who, at FROM (${entries}) entry
                 UNION ALL
                 SELECT actor_id, occurred_at FROM core.event WHERE device_id = $1 AND organization_id = $2) seen
           JOIN core.app_user u ON u.id = seen.who
          GROUP BY u.id, u.name ORDER BY max(seen.at) DESC`, args),
      this.pool.query(
        `SELECT u.name, entry.at, entry.how FROM (${entries}) entry
           LEFT JOIN core.app_user u ON u.id = entry.who
          ORDER BY entry.at DESC LIMIT 10`, args),
      this.pool.query(
        `SELECT v.decided_at AS at, v.code, c.conflict_type AS type, c.detail->>'eventType' AS "eventType"
           FROM core.ingestion_verdict v
           JOIN core.device d ON d.id = v.device_id
           LEFT JOIN core.sync_conflict c ON c.id = v.conflict_id
          WHERE v.device_id = $1 AND d.organization_id = $2 AND v.status <> 'ACCEPTED'
          ORDER BY v.decided_at DESC LIMIT 10`, args),
    ]);

    // O endereço de rede é de quem administra; o suporte da plataforma não vê.
    const administers = !user.support && user.permissions.includes('devices.manage');
    const addresses = administers ? (await this.pool.query(
      `SELECT host(ip) AS ip, first_seen_at AS "firstAt", last_seen_at AS "lastAt"
         FROM core.device_address
        WHERE device_id = $1 AND organization_id = $2
          AND last_seen_at >= now() - make_interval(days => $3)
        ORDER BY last_seen_at DESC LIMIT 20`, [...args, ADDRESS_KEEP_DAYS])).rows : null;

    const attempts = await this.pool.query(
      `SELECT u.name, a.at, CASE WHEN $3 THEN host(a.ip) END AS ip
         FROM core.audit_log a LEFT JOIN core.app_user u ON u.id = a.actor_id
        WHERE a.device_id = $1 AND a.organization_id = $2 AND a.action = 'DEVICE_REFUSED'
        ORDER BY a.at DESC LIMIT 20`, [...args, administers]);

    return {
      data: {
        ...device,
        refusedEntries: attempts.rows,
        ...counts.rows[0],
        users: users.rows,
        entries: recent.rows,
        refusals: refused.rows,
        addresses,
        addressDays: ADDRESS_KEEP_DAYS,
      },
    };
  }

  /** Bloqueia ou libera vários; cada um com a mesma regra e a mesma anotação. */
  @Post('status')
  @RequirePermission('devices.manage')
  async many(@Body() body: ManyDevicesDto, @Req() request: { user: AuthPrincipal }) {
    const done: string[] = [];
    const failed: string[] = [];
    for (const id of new Set(body.ids)) {
      try {
        await this.change(id, { status: body.status }, request.user);
        done.push(id);
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
        failed.push(id);
      }
    }
    return { data: { done, failed } };
  }

  @Patch(':id')
  @RequirePermission('devices.manage')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateDeviceDto,
    @Req() request: { user: AuthPrincipal },
  ) {
    if (body.label === undefined && body.status === undefined && body.blockNote === undefined) {
      throw new BadRequestException('nada para alterar');
    }
    return { data: await this.change(id, body, request.user) };
  }

  private async change(id: string, body: UpdateDeviceDto, user: AuthPrincipal) {
    const { rows: [before] } = await this.pool.query(
      `SELECT label, status, block_note AS "blockNote" FROM core.device WHERE id = $1 AND organization_id = $2 AND kind = 'MOBILE'`,
      [id, user.organizationId]);
    const { rows } = await this.pool.query(
      `UPDATE core.device
          SET label = COALESCE($3, label), status = COALESCE($4, status),
              revoked_at = CASE WHEN $4 = 'BLOCKED' THEN now()
                                WHEN $4 = 'ACTIVE' THEN NULL ELSE revoked_at END,
              blocked_by = CASE WHEN $4 = 'BLOCKED' THEN $5::uuid
                                WHEN $4 = 'ACTIVE' THEN NULL ELSE blocked_by END,
              block_note = CASE WHEN $6::text IS NULL THEN block_note ELSE NULLIF($6, '') END
        WHERE id = $1 AND organization_id = $2 AND kind = 'MOBILE'
        RETURNING id, label, status, block_note AS "blockNote"`,
      [id, user.organizationId, body.label?.trim() ?? null, body.status ?? null,
        user.actorId, body.blockNote?.trim() ?? null],
    );
    if (!rows[0]) throw new NotFoundException('aparelho não encontrado');
    // Bloquear vale para o telefone: as outras instalações dele vão junto.
    if (body.status) {
      await this.pool.query(
        `UPDATE core.device o SET status = d.status, revoked_at = d.revoked_at,
                blocked_by = d.blocked_by, block_note = d.block_note
           FROM core.device d
          WHERE d.id = $1 AND o.id <> d.id AND o.organization_id = d.organization_id
            AND o.hardware_id = d.hardware_id`, [id]);
    }
    await audit(this.pool, user, 'DEVICE_UPDATED', 'DEVICE', id,
      { ...body, ...changes(before, rows[0], ['label', 'status', 'blockNote']) });
    return rows[0];
  }

  /** Desliga o celular da conta e devolve a vaga do plano, sem suspender ninguém. */
  @Post(':id/release')
  @RequirePermission('devices.manage')
  async release(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: { user: AuthPrincipal }) {
    const { user } = request;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockOrganization(client, user.organizationId);
      const released = await releasePhones(client, user.organizationId, { deviceId: id });
      const mine = released.find((row) => row.id === id);
      if (!mine) throw new NotFoundException('aparelho não encontrado ou já desligado');
      await audit(client, user, 'DEVICE_RELEASED', 'DEVICE', id, { name: mine.name });
      const seatFreed = !!mine.owner && !(await hasPhone(client, mine.owner));
      await client.query('COMMIT');
      return { data: { id, seatFreed } };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Estado de sincronização do dispositivo.
   *
   * `lastSequence` é o que impede um aparelho reinstalado (ou um app recém
   * aberto) de recomeçar a numeração do zero e colidir com eventos que já
   * subiram — o servidor é quem sabe onde a contagem parou (Doc 8 §3).
   */
  @Get(':id/sync-state')
  async syncState(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Req() request: { user: AuthPrincipal },
  ) {
    const { rows } = await this.pool.query(
      `SELECT id, status, last_sequence
         FROM core.device WHERE id = $1 AND organization_id = $2`,
      [request.user.deviceId ?? id, request.user.organizationId],
    );
    const device = rows[0];
    if (!device) throw new NotFoundException();

    return {
      deviceId: device.id,
      status: device.status,
      lastSequence: Number(device.last_sequence),
    };
  }
}
