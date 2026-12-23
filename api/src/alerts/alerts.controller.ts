import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Req } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, ValidateNested,
} from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { AlertsService, Found, WHOLE } from './alerts.service';
import { Action, ACTIONS, judge, Saved } from './alerts.state';

type Scoped = { user: AuthPrincipal };

class Entry {
  @IsString() @MaxLength(80)
  key: string;

  /** Ausente = aviso da conta inteira. */
  @IsOptional() @IsUUID()
  farmId?: string | null;
}

class MarkDto {
  @IsIn(ACTIONS, { message: 'ação desconhecida' })
  action: Action;

  /** Só para adiar. */
  @IsOptional() @IsIn([1, 3, 7, 30], { message: 'prazo de adiar desconhecido' })
  days?: number;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => Entry)
  entries: Entry[];
}

const place = (key: string, farmId: string | null | undefined) => `${farmId ?? WHOLE}|${key}`;

@Controller('alerts')
export class AlertsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly alerts: AlertsService,
  ) {}

  /** Avisos que esta pessoa pode receber, mesmo os que hoje não têm nada. */
  @Get('kinds')
  async kinds(@Req() { user }: Scoped) {
    return {
      data: (await this.alerts.rules(user)).map(({ key, tone, title: [, many], detail }) =>
        ({ key, tone, title: many.charAt(0).toUpperCase() + many.slice(1), detail })),
    };
  }

  /** O que precisa de atenção hoje na fazenda em foco (painel e aplicativo). */
  @Get()
  async list(@Req() { user }: Scoped) {
    return {
      data: (await this.alerts.focused(user)).map(({ key, tone, title, detail, count, rule }) =>
        ({ key, tone, title, detail, count, to: rule.to })),
    };
  }

  /** A tela de Avisos: todas as fazendas, com o que a pessoa já fez em cada um. */
  @Get('inbox')
  async inbox(@Req() { user }: Scoped) {
    const [{ farms, found }, saved] = await Promise.all([this.alerts.everywhere(user), this.saved(user)]);
    const forget: { key: string; farm: string; items: string[] }[] = [];
    const present = new Set<string>();
    const items = found.map((alert) => {
      const id = place(alert.key, alert.farm?.id);
      present.add(id);
      const mine = saved.get(id);
      const { status, keep } = judge(mine, alert.items, alert.tone === 'urgent');
      if (keep) forget.push({ key: alert.key, farm: alert.farm?.id ?? WHOLE, items: keep });
      return view(alert, status, mine);
    });
    // Aviso que acabou: esquece o que foi visto, para voltar como novo se voltar.
    const allowed = new Set((await this.alerts.rules(user)).map((rule) => rule.key));
    for (const [id, state] of saved) {
      const [farm, key] = [id.slice(0, 36), id.slice(37)];
      const evaluated = farm === WHOLE || farms.some((one) => one.id === farm);
      if (!present.has(id) && state.items.length && evaluated && allowed.has(key.split(':')[0]!)) {
        forget.push({ key, farm, items: [] });
      }
    }
    if (forget.length && !user.support) await this.forget(user, forget);
    return { data: { items, farms: farms.map(({ id, name }) => ({ id, name })) } };
  }

  @Post('inbox')
  @HttpCode(200)
  async mark(@Body() body: MarkDto, @Req() { user }: Scoped) {
    refuseSupport(user, 'marcar avisos no lugar de outra pessoa');
    if (body.action === 'snooze' && !body.days) throw new BadRequestException('diga por quantos dias adiar');
    const { found } = await this.alerts.everywhere(user);
    const wanted = new Set(body.entries.map((entry) => place(entry.key, entry.farmId)));
    const chosen = found.filter((alert) => wanted.has(place(alert.key, alert.farm?.id)));
    if (chosen.length) {
      const status = { seen: 'SEEN', done: 'DONE', snooze: 'SNOOZED', reopen: 'SEEN' }[body.action];
      await this.pool.query(
        `INSERT INTO core.alert_state
           (user_id, organization_id, property_id, alert_key, status, items, snooze_until)
         SELECT $1, $2, r.farm, r.key, $3, ARRAY(SELECT jsonb_array_elements_text(r.items)),
                CASE WHEN $4::int IS NULL THEN NULL ELSE now() + make_interval(days => $4::int) END
           FROM jsonb_to_recordset($5::jsonb) AS r(key text, farm uuid, items jsonb)
         ON CONFLICT (user_id, organization_id, property_id, alert_key) DO UPDATE
           SET status = EXCLUDED.status, items = EXCLUDED.items,
               snooze_until = EXCLUDED.snooze_until, updated_at = now()`,
        [user.actorId, user.organizationId, status, body.action === 'snooze' ? body.days : null,
          JSON.stringify(chosen.map((alert) =>
            ({ key: alert.key, farm: alert.farm?.id ?? WHOLE, items: alert.items })))]);
    }
    return { data: { marked: chosen.length } };
  }

  private async saved(user: AuthPrincipal): Promise<Map<string, Saved>> {
    const { rows } = await this.pool.query<Saved & { farm: string; key: string }>(
      `SELECT property_id AS farm, alert_key AS key, status, items, snooze_until AS "snoozeUntil"
         FROM core.alert_state WHERE user_id = $1 AND organization_id = $2`,
      [user.actorId, user.organizationId]);
    return new Map(rows.map((row) => [place(row.key, row.farm), row]));
  }

  private async forget(user: AuthPrincipal, rows: { key: string; farm: string; items: string[] }[]) {
    await this.pool.query(
      `UPDATE core.alert_state s SET items = ARRAY(SELECT jsonb_array_elements_text(r.items))
         FROM jsonb_to_recordset($3::jsonb) AS r(key text, farm uuid, items jsonb)
        WHERE s.user_id = $1 AND s.organization_id = $2 AND s.property_id = r.farm AND s.alert_key = r.key`,
      [user.actorId, user.organizationId, JSON.stringify(rows)]);
  }
}

function view(alert: Found, status: ReturnType<typeof judge>['status'], mine: Saved | undefined) {
  const { key, farm, tone, title, detail, count, days, examples, rule } = alert;
  return {
    key, farmId: farm?.id ?? null, farmName: farm?.name ?? null, tone, title, detail, count, days, examples,
    to: rule.to, status, snoozeUntil: status === 'SNOOZED' ? mine?.snoozeUntil ?? null : null,
  };
}
