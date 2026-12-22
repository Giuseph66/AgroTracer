import {
  Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req,
} from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

class NoticesQuery {
  @IsOptional()
  @IsIn(['open', 'resolved'])
  status?: 'open' | 'resolved';
}

class ResolveNoticeDto {
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'a nota vai até 300 letras' })
  note?: string;
}

/**
 * O que o campo avisou (FIELD_NOTICE). O aviso é fato e não muda; dar por
 * resolvido é anotação de quem cuida, fora do evento.
 */
@Controller('notices')
export class NoticesController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Query() query: NoticesQuery, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    const { rows } = await this.pool.query(
      `SELECT n.event_id AS id, n.kind, n.note, n.occurred_at AS "occurredAt",
              who.name AS "reportedBy", n.animal_id AS "animalId",
              visual.visual_tag_number AS "visualTagNumber",
              n.paddock_id AS "paddockId", pd.name AS "paddockName",
              CASE WHEN r.notice_id IS NULL THEN 'OPEN' ELSE 'RESOLVED' END AS status,
              r.resolved_at AS "resolvedAt", closer.name AS "resolvedBy",
              r.note AS "resolutionNote"
         FROM read_model.field_notice n
         JOIN core.event e ON e.id = n.event_id
         JOIN core.app_user who ON who.id = e.actor_id
         LEFT JOIN core.paddock pd ON pd.id = n.paddock_id
         LEFT JOIN core.animal_identifier visual ON visual.animal_id = n.animal_id
              AND visual.active AND visual.identifier_type = 'VISUAL'
         LEFT JOIN core.notice_resolution r ON r.notice_id = n.event_id
         LEFT JOIN core.app_user closer ON closer.id = r.resolved_by
        WHERE n.property_id = $1 AND e.organization_id = $2 AND (r.notice_id IS NULL) = $3
        ORDER BY COALESCE(r.resolved_at, n.occurred_at) DESC
        LIMIT 200`,
      [request.user.propertyId, request.user.organizationId, query.status !== 'resolved']);
    return { data: rows };
  }

  @Post(':id/resolve')
  @HttpCode(200)
  async resolve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ResolveNoticeDto,
    @Req() request: Scoped,
  ) {
    const { user } = request;
    refuseSupport(user, 'dar um aviso por resolvido');
    requireRole(user, ['PROD', 'TECN', 'VETE', 'ADMO']);
    const note = body.note?.trim() || null;
    const { rows } = await this.pool.query(
      `INSERT INTO core.notice_resolution (notice_id, resolved_by, note)
       SELECT n.event_id, $2, $3
         FROM read_model.field_notice n JOIN core.event e ON e.id = n.event_id
        WHERE n.event_id = $1 AND e.organization_id = $4
          AND ($5::uuid[] IS NULL OR n.property_id = ANY($5::uuid[]))
       ON CONFLICT (notice_id) DO NOTHING
       RETURNING notice_id AS id,
         (SELECT kind FROM read_model.field_notice WHERE event_id = notice_id) AS kind`,
      [id, user.actorId, note, user.organizationId, user.propertyIds]);
    if (!rows[0]) throw new NotFoundException('aviso não encontrado ou já resolvido');
    await audit(this.pool, user, 'FIELD_NOTICE_RESOLVED', 'FIELD_NOTICE', id, { kind: rows[0].kind, note });
    return { data: { id } };
  }
}
