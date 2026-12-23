import { BadRequestException, Body, Controller, Get, Inject, Patch, Post, Req } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, Matches, Max, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

/** Ausente não muda; nulo é erro, para nunca guardar preferência vazia. */
const Given = () => ValidateIf((_, value) => value !== undefined);
const KEY = /^[a-z0-9][a-z0-9._:-]{0,59}$/i;

class AppearanceDto {
  @IsInt({ message: 'tamanho de letra inválido' }) @Min(13) @Max(22)
  size: number;

  @IsIn(['padrao', 'preto', 'mata', 'marrom'], { message: 'cor de letra desconhecida' })
  ink: string;

  @IsIn(['light', 'dark', 'system'], { message: 'tema desconhecido' })
  theme: string;
}

class PanelDto {
  @IsArray() @ArrayMaxSize(40) @Matches(KEY, { each: true, message: 'quadro desconhecido' })
  order: string[];

  @IsArray() @ArrayMaxSize(40) @Matches(KEY, { each: true, message: 'quadro desconhecido' })
  hidden: string[];
}

class PreferencesDto {
  @Given() @IsObject() @ValidateNested() @Type(() => AppearanceDto)
  appearance?: AppearanceDto;

  @Given() @IsIn(['normal', 'menos'], { message: 'opção de animação desconhecida' })
  motion?: string;

  /** Só caminho de dentro do site: nunca um endereço de fora. */
  @Given() @Matches(/^\/([a-z0-9-]{1,40})?$/, { message: 'página desconhecida' })
  startPage?: string;

  @Given() @IsArray() @ArrayMaxSize(60) @Matches(KEY, { each: true, message: 'aviso desconhecido' })
  mutedAlerts?: string[];

  @Given() @IsArray() @ArrayMaxSize(100) @Matches(KEY, { each: true, message: 'passeio desconhecido' })
  toursDone?: string[];

  /** Quadros do painel: a ordem e os desligados. */
  @Given() @IsObject() @ValidateNested() @Type(() => PanelDto)
  panel?: PanelDto;

  @Given() @IsBoolean()
  checklistHidden?: boolean;
}

class TermsDto {
  @Matches(/^\d{4}-\d{2}-\d{2}(\.\d{1,2})?$/, { message: 'versão do termo desconhecida' })
  version: string;

  /** Hora do toque em "Li e entendi", que pode ter sido sem internet. */
  @IsISO8601({}, { message: 'hora inválida' })
  acceptedAt: string;
}

/** O que é só da pessoa. Em suporte, `actorId` continua sendo o administrador. */
@Controller('me')
export class MeController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('terms')
  async terms(@Req() { user }: Scoped) {
    const { rows } = await this.pool.query(
      `SELECT version, accepted_at AS "acceptedAt" FROM core.terms_acceptance
        WHERE user_id = $1 ORDER BY version DESC LIMIT 1`, [user.actorId]);
    return { data: rows[0] ?? null };
  }

  /** Repetir não muda nada: vale o primeiro toque daquela versão. */
  @Post('terms')
  async acceptTerms(@Body() body: TermsDto, @Req() { user }: Scoped) {
    // Quem presta suporte não aceita no lugar de ninguém.
    refuseSupport(user, 'aceitar o termo por alguém');
    await this.pool.query(
      `INSERT INTO core.terms_acceptance (user_id, version, accepted_at)
       VALUES ($1, $2, LEAST($3::timestamptz, now())) ON CONFLICT DO NOTHING`,
      [user.actorId, body.version, body.acceptedAt]);
    return this.terms({ user });
  }

  @Get('preferences')
  async preferences(@Req() { user }: Scoped) {
    const { rows } = await this.pool.query(
      'SELECT value FROM core.user_preference WHERE user_id = $1', [user.actorId]);
    return { data: rows[0]?.value ?? {} };
  }

  /** Junta por chave: duas telas gravando coisas diferentes não se apagam. */
  @Patch('preferences')
  async update(@Body() body: PreferencesDto, @Req() { user }: Scoped) {
    const change = Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined));
    if (Object.keys(change).length === 0) throw new BadRequestException('nada para mudar');
    const { rows } = await this.pool.query(
      `INSERT INTO core.user_preference (user_id, value) VALUES ($1, $2::jsonb)
       ON CONFLICT (user_id) DO UPDATE
         SET value = core.user_preference.value || EXCLUDED.value, updated_at = now()
       RETURNING value`,
      [user.actorId, JSON.stringify(change)]);
    return { data: rows[0].value };
  }

  /** Resumo da página de perfil: desde quando, celulares e registros de 30 dias. */
  @Get('summary')
  async summary(@Req() { user }: Scoped) {
    const mine = [user.organizationId, user.actorId];
    const [account, phones, types, days] = await Promise.all([
      this.pool.query(
        `SELECT u.created_at AS since,
                (SELECT max(l.at) FROM core.audit_log l
                  WHERE l.actor_id = u.id AND l.action = 'PASSWORD_CHANGED') AS "passwordChangedAt"
           FROM core.app_user u WHERE u.id = $1`, [user.actorId]),
      this.pool.query(
        `SELECT id, COALESCE(label, model) AS name, last_seen_at AS "lastSeenAt"
           FROM core.device
          WHERE organization_id = $1 AND assigned_user_id = $2 AND kind = 'MOBILE' AND status = 'ACTIVE'
            AND released_at IS NULL
          ORDER BY last_seen_at DESC NULLS LAST`, mine),
      this.pool.query(
        `SELECT event_type AS type, count(*)::int AS count
           FROM core.event
          WHERE organization_id = $1 AND actor_id = $2
            AND (occurred_at AT TIME ZONE $3)::date > (now() AT TIME ZONE $3)::date - 30
          GROUP BY event_type ORDER BY count DESC, event_type`, [...mine, user.timeZone]),
      this.pool.query(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, count(e.id)::int AS count
           FROM generate_series((now() AT TIME ZONE $3)::date - 29,
                                (now() AT TIME ZONE $3)::date, interval '1 day') day
           LEFT JOIN core.event e ON e.organization_id = $1 AND e.actor_id = $2
            AND (e.occurred_at AT TIME ZONE $3)::date = day::date
          GROUP BY day ORDER BY day`, [...mine, user.timeZone]),
    ]);
    return { data: { ...account.rows[0], phones: phones.rows, types: types.rows, days: days.rows } };
  }
}
