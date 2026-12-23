import {
  Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

class NoticesQuery {
  @IsOptional()
  @IsIn(['open', 'resolved'])
  status?: 'open' | 'resolved';

  /** Quem avisou. */
  @IsOptional() @IsUUID()
  who?: string;

  @IsOptional() @Matches(DAY, { message: 'data inválida' })
  from?: string;

  @IsOptional() @Matches(DAY, { message: 'data inválida' })
  to?: string;
}

class ResolveNoticeDto {
  @IsOptional()
  @IsString()
  @MaxLength(300, { message: 'a nota vai até 300 letras' })
  note?: string;
}

class ReplyDto {
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString()
  @IsNotEmpty({ message: 'escreva a resposta' })
  @MaxLength(500, { message: 'a resposta vai até 500 letras' })
  body: string;
}

/** Quem pode ligar para quem avisou e responder: quem trabalha e cuida da fazenda. */
const TALKERS = ['OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'];

const COLUMNS = `n.event_id AS id, n.kind, n.note, n.occurred_at AS "occurredAt",
  who.id AS "reportedById", who.name AS "reportedBy", n.animal_id AS "animalId",
  visual.visual_tag_number AS "visualTagNumber",
  n.paddock_id AS "paddockId", pd.name AS "paddockName",
  CASE WHEN r.notice_id IS NULL THEN 'OPEN' ELSE 'RESOLVED' END AS status,
  r.resolved_at AS "resolvedAt", closer.name AS "resolvedBy",
  r.note AS "resolutionNote",
  (SELECT count(*)::int FROM core.notice_reply x WHERE x.notice_id = n.event_id) AS replies`;

const FROM = `FROM read_model.field_notice n
  JOIN core.event e ON e.id = n.event_id
  JOIN core.app_user who ON who.id = e.actor_id
  LEFT JOIN core.paddock pd ON pd.id = n.paddock_id
  LEFT JOIN core.animal_identifier visual ON visual.animal_id = n.animal_id
       AND visual.active AND visual.identifier_type = 'VISUAL'
  LEFT JOIN core.notice_resolution r ON r.notice_id = n.event_id
  LEFT JOIN core.app_user closer ON closer.id = r.resolved_by`;

/** Conversa do aviso, na ordem em que aconteceu. */
const TALK = `SELECT x.id, x.notice_id AS "noticeId", a.name AS author, x.author_id AS "authorId",
    x.body, x.created_at AS "createdAt"
  FROM core.notice_reply x JOIN core.app_user a ON a.id = x.author_id`;

/**
 * O que o campo avisou (FIELD_NOTICE). O aviso é fato e não muda; conversa,
 * "visto" e dar por resolvido são anotações de quem cuida, fora do evento.
 */
@Controller('notices')
export class NoticesController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Query() query: NoticesQuery, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    // Os filtros valem aqui: o limite de 200 não pode esconder o que se procura.
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS} ${FROM}
        WHERE n.property_id = $1 AND e.organization_id = $2 AND (r.notice_id IS NULL) = $3
          AND ($4::uuid IS NULL OR e.actor_id = $4)
          AND ($5::date IS NULL OR (n.occurred_at AT TIME ZONE $7)::date >= $5::date)
          AND ($6::date IS NULL OR (n.occurred_at AT TIME ZONE $7)::date <= $6::date)
        ORDER BY COALESCE(r.resolved_at, n.occurred_at) DESC
        LIMIT 200`,
      [user.propertyId, user.organizationId, query.status !== 'resolved',
        query.who ?? null, query.from ?? null, query.to ?? null, user.timeZone]);
    return { data: rows };
  }

  /** Quem já avisou algo nesta fazenda, para o filtro. */
  @Get('people')
  async people(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const { rows } = await this.pool.query(
      `SELECT DISTINCT who.id, who.name ${FROM}
        WHERE n.property_id = $1 AND e.organization_id = $2 ORDER BY who.name`,
      [user.propertyId, user.organizationId]);
    return { data: rows };
  }

  /** Os avisos que esta pessoa mandou, com o que aconteceu com cada um (aplicativo). */
  @Get('mine')
  async mine(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS},
          (SELECT min(v.seen_at) FROM core.notice_view v
            WHERE v.notice_id = n.event_id AND v.user_id <> e.actor_id) AS "seenAt"
         ${FROM}
        WHERE e.actor_id = $1 AND e.organization_id = $2 AND n.property_id = $3
        ORDER BY n.occurred_at DESC
        LIMIT 30`,
      // A fazenda em foco, como na lista de abertos: o aparelho guarda por fazenda.
      [user.actorId, user.organizationId, user.propertyId]);
    const { rows: talk } = await this.pool.query(
      `${TALK} WHERE x.notice_id = ANY($1::uuid[]) ORDER BY x.created_at`, [rows.map((row) => row.id)]);
    return { data: rows.map((row) => ({ ...row, talk: talk.filter((one) => one.noticeId === row.id) })) };
  }

  /** Um aviso aberto: quem mandou e como falar com ele, quem viu e a conversa. */
  @Get(':id')
  async one(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const notice = await this.reachable(id, user);
    // Abrir é ver. O suporte olha sem deixar marca no lugar de alguém.
    if (!user.support && notice.reportedById !== user.actorId) {
      await this.pool.query(
        'INSERT INTO core.notice_view (notice_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [id, user.actorId]);
    }
    const [talk, seen] = await Promise.all([
      this.pool.query(`${TALK} WHERE x.notice_id = $1 ORDER BY x.created_at`, [id]),
      this.pool.query(
        `SELECT a.name, v.seen_at AS "seenAt" FROM core.notice_view v
           JOIN core.app_user a ON a.id = v.user_id
          WHERE v.notice_id = $1 AND v.user_id <> $2 ORDER BY v.seen_at`, [id, notice.reportedById]),
    ]);
    const { phone, ...data } = notice;
    // Telefone só aqui, um aviso por vez, e só para quem cuida da fazenda (§3.6).
    const talks = TALKERS.some((role) => user.roles.includes(role)) && notice.reportedById !== user.actorId;
    return { data: { ...data, phone: talks ? phone : null, mayCall: talks, talk: talk.rows, seenBy: seen.rows } };
  }

  @Post(':id/replies')
  @HttpCode(201)
  async reply(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: ReplyDto, @Req() request: Scoped,
  ) {
    const { user } = request;
    refuseSupport(user, 'responder no lugar de alguém da fazenda');
    requireRole(user, TALKERS);
    await this.reachable(id, user);
    const { rows } = await this.pool.query(
      `INSERT INTO core.notice_reply (notice_id, author_id, body) VALUES ($1, $2, $3) RETURNING id`,
      [id, user.actorId, body.body]);
    return { data: rows[0] };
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

  /** O aviso, se for da organização e de fazenda que a pessoa alcança. */
  private async reachable(id: string, user: AuthPrincipal) {
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS}, who.phone, n.property_id AS "propertyId", pp.name AS "propertyName" ${FROM}
         JOIN core.property pp ON pp.id = n.property_id
        WHERE n.event_id = $1 AND e.organization_id = $2
          AND ($3::uuid[] IS NULL OR n.property_id = ANY($3::uuid[]))`,
      [id, user.organizationId, user.propertyIds]);
    if (!rows[0]) throw new NotFoundException('aviso não encontrado');
    return rows[0];
  }
}
