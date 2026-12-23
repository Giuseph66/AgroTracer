import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { SettingsService } from '../settings/settings.service';
import { cleanDays, Morning, suggestion } from './suggestion';

type Scoped = { user: AuthPrincipal };

/** Dias em que uma leitura ainda conta como recente. */
const RECENT_DAYS = 14;

class ReadingsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;
}

type Reading = {
  id: string;
  paddockId: string;
  paddockName: string;
  score: number;
  meaning: string;
  adjustPct: number | null;
  moment: 'MORNING' | 'AFTERNOON' | 'NIGHT';
  offeredKg: number | null;
  note: string | null;
  occurredAt: Date;
  recordedBy: string;
};

/** $1 fazenda, $2 organização, $3 fuso da fazenda. Leitura corrigida não vale. */
const FROM = `
  FROM read_model.trough_reading t
  JOIN core.event e ON e.id = t.event_id AND e.organization_id = $2 AND NOT e.corrected
 WHERE t.property_id = $1`;
const DAY = '(t.occurred_at AT TIME ZONE $3)::date';
const TODAY = '(now() AT TIME ZONE $3)::date';
const NEWEST = 't.occurred_at DESC, e.recorded_at DESC';
const READING = `
  t.event_id AS id, t.paddock_id AS "paddockId", pd.name AS "paddockName",
  t.score::float8 AS score, t.meaning, t.adjust_pct::float8 AS "adjustPct", t.moment,
  t.offered_kg::float8 AS "offeredKg", t.note, t.occurred_at AS "occurredAt",
  who.name AS "recordedBy"`;
const NAMED = FROM.replace('WHERE', `
  JOIN core.paddock pd ON pd.id = t.paddock_id
  JOIN core.app_user who ON who.id = e.actor_id
 WHERE`);

/** Nota do cocho (TROUGH_READING) da fazenda em foco e o que fazer com o trato. */
@Controller('trough')
export class TroughController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  @Get('readings')
  async readings(@Query() query: ReadingsQuery, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const { rows } = await this.pool.query<Reading>(
      `SELECT ${READING} ${NAMED} AND ${DAY} > ${TODAY} - $4::int ORDER BY ${NEWEST}`,
      [user.propertyId, user.organizationId, user.timeZone, query.days ?? RECENT_DAYS]);
    return { data: rows };
  }

  @Get('today')
  async today(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const scope = [user.propertyId, user.organizationId, user.timeZone];
    const [settings, clock, paddocks, last, today, mornings] = await Promise.all([
      this.settings.get(user.organizationId),
      this.pool.query<{ today: string }>(`SELECT (now() AT TIME ZONE $1)::date::text AS today`, [user.timeZone]),
      this.pool.query<{ id: string; name: string; animals: number; lots: string[] }>(
        `SELECT p.id, p.name, count(s.animal_id)::int AS animals,
                COALESCE(array_agg(DISTINCT btrim(s.current_herd_lot))
                  FILTER (WHERE btrim(s.current_herd_lot) <> ''), '{}') AS lots
           FROM core.paddock p
           JOIN core.property farm ON farm.id = p.property_id AND farm.organization_id = $2
           LEFT JOIN read_model.animal_state s ON s.current_paddock_id = p.id
            AND s.current_property_id = p.property_id
            AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
          WHERE p.property_id = $1 AND p.active
          GROUP BY p.id
         HAVING count(s.animal_id) > 0
             OR EXISTS (SELECT 1 ${FROM} AND t.paddock_id = p.id AND ${DAY} > ${TODAY} - $4::int)
          ORDER BY p.name`,
        [...scope, RECENT_DAYS]),
      this.pool.query<Reading>(
        `SELECT DISTINCT ON (t.paddock_id) ${READING} ${NAMED} ORDER BY t.paddock_id, ${NEWEST}`,
        scope.slice(0, 2)),
      this.pool.query<Reading>(
        `SELECT DISTINCT ON (t.paddock_id, t.moment) ${READING} ${NAMED} AND ${DAY} = ${TODAY}
          ORDER BY t.paddock_id, t.moment, ${NEWEST}`,
        scope),
      // Sem janela de dias: cortar o começo mudaria a contagem de 3 em 3 a cada dia.
      this.pool.query<Morning & { paddockId: string }>(
        `SELECT "paddockId", day::text AS day, score, "offeredKg"
           FROM (SELECT m.*, max(day) FILTER (WHERE score <> 0) OVER (PARTITION BY "paddockId") AS broke
                   FROM (SELECT DISTINCT ON (t.paddock_id, ${DAY})
                                t.paddock_id AS "paddockId", ${DAY} AS day,
                                t.score::float8 AS score, t.offered_kg::float8 AS "offeredKg"
                           ${FROM} AND t.moment = 'MORNING'
                          ORDER BY t.paddock_id, ${DAY}, ${NEWEST}) m) n
          WHERE broke IS NULL OR day >= broke
          ORDER BY "paddockId", day`,
        scope),
    ]);
    const day = clock.rows[0]!.today;
    return {
      data: {
        scale: settings['trough.scale'],
        paddocks: paddocks.rows.map((paddock) => {
          const mine = (rows: { paddockId: string }[]) => rows.filter((row) => row.paddockId === paddock.id);
          const readings = mine(today.rows) as Reading[];
          const byMoment = Object.fromEntries(readings.map((reading) => [reading.moment, reading]));
          const latest = (mine(last.rows) as Reading[])[0] ?? null;
          // A da manhã, antes do primeiro trato, manda no dia; a da tarde e a da noite
          // só valem quando ela falta. Leitura de outro dia não conta.
          const basis = byMoment.MORNING ??
            readings.reduce<Reading | null>((a, b) => !a || b.occurredAt > a.occurredAt ? b : a, null);
          const clean = cleanDays(mine(mornings.rows) as (Morning & { paddockId: string })[], day);
          return {
            ...paddock,
            last: latest,
            today: byMoment,
            cleanDays: clean,
            suggestion: basis
              ? suggestion(basis, clean, basis.moment === 'MORNING' && basis.score === 0) : null,
          };
        }),
      },
    };
  }
}
