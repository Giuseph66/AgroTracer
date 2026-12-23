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
  Req,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { deviceInFarms } from '../auth/farm-scope';
import { RequirePermission } from '../auth/permission.decorator';
import { requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';

class UpdateDeviceDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  label?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'BLOCKED'])
  status?: 'ACTIVE' | 'BLOCKED';
}

@Controller('devices')
export class DevicesController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Aparelhos da organização, para quem administra (Doc 7 — Dispositivos). */
  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI']);
    const { rows } = await this.pool.query(
      `SELECT d.id, d.label, d.model, d.kind, d.status,
              d.last_sequence::int AS "lastSequence",
              d.enrolled_at AS "enrolledAt", d.last_seen_at AS "lastSeenAt",
              u.name AS "userName", u.id AS "userId"
         FROM core.device d
         LEFT JOIN core.app_user u ON u.id = d.assigned_user_id
        WHERE d.organization_id = $1 AND ${deviceInFarms('$2', '$3')}
        ORDER BY (d.status = 'ACTIVE') DESC, d.last_seen_at DESC NULLS LAST`,
      [request.user.organizationId, request.user.propertyIds, request.user.actorId],
    );
    return { data: rows };
  }

  @Patch(':id')
  @RequirePermission('devices.manage')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateDeviceDto,
    @Req() request: { user: AuthPrincipal },
  ) {
    if (body.label === undefined && body.status === undefined) {
      throw new BadRequestException('nada para alterar');
    }
    const { rows: [before] } = await this.pool.query(
      `SELECT label, status FROM core.device WHERE id = $1 AND organization_id = $2 AND kind = 'MOBILE'`,
      [id, request.user.organizationId]);
    const { rows } = await this.pool.query(
      `UPDATE core.device
          SET label = COALESCE($3, label), status = COALESCE($4, status),
              revoked_at = CASE WHEN $4 = 'BLOCKED' THEN now()
                                WHEN $4 = 'ACTIVE' THEN NULL ELSE revoked_at END
        WHERE id = $1 AND organization_id = $2 AND kind = 'MOBILE'
        RETURNING id, label, status`,
      [id, request.user.organizationId, body.label?.trim() ?? null, body.status ?? null],
    );
    if (!rows[0]) throw new NotFoundException('aparelho não encontrado');
    await audit(this.pool, request.user, 'DEVICE_UPDATED', 'DEVICE', id,
      { ...body, ...changes(before, rows[0], ['label', 'status']) });
    return { data: rows[0] };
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
