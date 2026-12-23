import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { refuseSupport } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

const Trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() || undefined : value);
/** O dia de hoje para quem lê: o prazo vale até o fim do dia em Brasília. */
export const TODAY = `(now() AT TIME ZONE 'America/Sao_Paulo')::date`;
/** 31/02 passa no formato e não é data; o banco responderia com erro. */
export function assertDay(day: string, message: string) {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException(message);
  }
}
/** O Postgres recusa o caractere nulo; quebra de linha vale no texto. */
export const NoNull = () => Matches(/^[^\u0000]*$/, { message: 'há um caractere inválido no texto' });
const LIVE = `a.withdrawn_at IS NULL AND (a.ends_on IS NULL OR a.ends_on >= ${TODAY})`;

class AnnouncementDto {
  @Trim() @NoNull() @IsString({ message: 'escreva o título' })
  @MinLength(2, { message: 'escreva o título' })
  @MaxLength(80, { message: 'o título passa de 80 letras' })
  title: string;

  @Trim() @NoNull() @IsString({ message: 'escreva o comunicado' })
  @MinLength(2, { message: 'escreva o comunicado' })
  @MaxLength(500, { message: 'o comunicado passa de 500 letras' })
  body: string;

  @Trim() @IsOptional()
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, { message: 'data inválida' })
  endsOn?: string;
}

@Controller('platform/announcements')
@RequirePermission('platform.manage')
export class PlatformAnnouncementsController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list() {
    const { rows } = await this.pool.query(
      `SELECT a.id, a.title, a.body, to_char(a.ends_on, 'YYYY-MM-DD') AS "endsOn",
              a.created_at AS "createdAt", u.name AS "createdBy", a.withdrawn_at AS "withdrawnAt",
              (${LIVE}) AS live,
              (SELECT count(*)::int FROM core.announcement_dismissal d WHERE d.announcement_id = a.id) AS closed
         FROM core.announcement a JOIN core.app_user u ON u.id = a.created_by
        ORDER BY a.created_at DESC LIMIT 100`);
    return { data: rows };
  }

  @Post()
  async publish(@Body() body: AnnouncementDto, @Req() request: Scoped) {
    if (body.endsOn) assertDay(body.endsOn, 'data inválida');
    const id = uuidv7();
    await this.pool.query(
      'INSERT INTO core.announcement (id, title, body, ends_on, created_by) VALUES ($1, $2, $3, $4, $5)',
      [id, body.title, body.body, body.endsOn ?? null, request.user.actorId]);
    await audit(this.pool, request.user, 'ANNOUNCEMENT_PUBLISHED', 'ANNOUNCEMENT', id, { name: body.title });
    return { data: { id } };
  }

  /** Tira do ar; o texto fica guardado. */
  @Post(':id/withdraw')
  @HttpCode(200)
  async withdraw(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    const { rows } = await this.pool.query(
      `UPDATE core.announcement SET withdrawn_at = now(), withdrawn_by = $2
        WHERE id = $1 AND withdrawn_at IS NULL RETURNING title`, [id, request.user.actorId]);
    if (!rows[0]) throw new NotFoundException('comunicado não encontrado ou já tirado do ar');
    await audit(this.pool, request.user, 'ANNOUNCEMENT_WITHDRAWN', 'ANNOUNCEMENT', id, { name: rows[0].title });
    return { data: { id } };
  }
}

/** O que cada pessoa ainda não fechou. Serve ao site e, com a sessão dele, ao aplicativo. */
@Controller('announcements')
export class AnnouncementsController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async pending(@Req() request: Scoped) {
    const { user } = request;
    // Comunicado é para o cliente: nem a plataforma nem o suporte o recebem.
    if (user.support || user.organizationType === 'FOUNDATION') return { data: [] };
    const { rows } = await this.pool.query(
      `SELECT a.id, a.title, a.body, a.created_at AS "createdAt"
         FROM core.announcement a
        WHERE ${LIVE} AND NOT EXISTS (
          SELECT 1 FROM core.announcement_dismissal d WHERE d.announcement_id = a.id AND d.user_id = $1)
        ORDER BY a.created_at DESC LIMIT 5`, [user.actorId]);
    return { data: rows };
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  async dismiss(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    refuseSupport(request.user, 'fechar comunicado no lugar de alguém');
    const { rowCount } = await this.pool.query(
      'SELECT 1 FROM core.announcement WHERE id = $1', [id]);
    if (!rowCount) throw new NotFoundException('comunicado não encontrado');
    await this.pool.query(
      `INSERT INTO core.announcement_dismissal (announcement_id, user_id) VALUES ($1, $2)
       ON CONFLICT DO NOTHING`, [id, request.user.actorId]);
    return { data: { dismissed: true } };
  }
}
