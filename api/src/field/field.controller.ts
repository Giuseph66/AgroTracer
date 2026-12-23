import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

/** Quem a turma chama: o produtor e quem administra a conta. */
const RESPONSIBLE = ['PROD', 'ADMO'];
const CALLERS = ['OPER', 'PROD', 'TECN', 'VETE', 'ADMO', 'ADMP'];

/** $1 fazenda, $2 organização. Registro corrigido não vale. */
const from = (table: string) => `
  FROM read_model.${table} t
  JOIN core.event e ON e.id = t.event_id AND e.organization_id = $2 AND NOT e.corrected
  JOIN core.app_user who ON who.id = e.actor_id`;
const PADDOCK = `JOIN core.paddock pd ON pd.id = t.paddock_id
 WHERE t.property_id = $1 ORDER BY t.occurred_at DESC LIMIT 100`;
const BASE = `t.event_id AS id, t.occurred_at AS "occurredAt", who.name AS "recordedBy"`;
const NAMED = `${BASE}, t.paddock_id AS "paddockId", pd.name AS "paddockName"`;

/** Rotina do campo na fazenda em foco: contagem, ronda, chuva, cocho abastecido e quem chamar. */
@Controller('field')
export class FieldController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('rounds')
  async rounds(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, FARM_STAFF);
    const scope = [user.propertyId, user.organizationId];
    const [counts, rounds, rain, supplies] = await Promise.all([
      this.pool.query(
        `SELECT ${NAMED}, t.counted, t.expected, t.result ${from('paddock_count')} ${PADDOCK}`, scope),
      this.pool.query(
        `SELECT ${NAMED}, t.water_ok AS "waterOk", t.trough_ok AS "troughOk", t.fence_ok AS "fenceOk"
           ${from('paddock_round')} ${PADDOCK}`, scope),
      // Um valor por dia da fazenda: o último anotado vale, e serve de correção.
      // As outras leituras do dia vêm junto, para ninguém achar que sumiram; não se somam.
      this.pool.query(
        `SELECT id, "occurredAt", "recordedBy", mm, day, earlier FROM (
           SELECT DISTINCT ON (r.day) r.*,
                  COALESCE(json_agg(json_build_object('mm', r.mm, 'recordedBy', r."recordedBy", 'recordedAt', r."recordedAt"))
                    OVER (PARTITION BY r.day ORDER BY r."recordedAt" DESC, r.id DESC
                          ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING), '[]') AS earlier
             FROM (SELECT ${BASE}, t.mm, (t.occurred_at AT TIME ZONE $3)::date::text AS day,
                          e.recorded_at AS "recordedAt"
                     ${from('rain_reading')}
                    WHERE t.property_id = $1) r
            ORDER BY r.day, r."recordedAt" DESC, r.id DESC) days
          ORDER BY day DESC LIMIT 366`, [...scope, user.timeZone]),
      this.pool.query(`SELECT ${NAMED}, t.product, t.sacks ${from('supply_placed')} ${PADDOCK}`, scope),
    ]);
    return { data: { counts: counts.rows, rounds: rounds.rows, rain: rain.rows, supplies: supplies.rows } };
  }

  /** Para "chamar o responsável": quem responde por esta fazenda e o telefone. */
  @Get('contacts')
  async contacts(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, CALLERS);
    const { rows } = await this.pool.query(
      `SELECT u.id, u.name, NULLIF(u.phone, '') AS phone,
              bool_or(r.role_code = 'PROD') AS owner
         FROM core.app_user u
         JOIN core.user_role_binding r ON r.user_id = u.id AND r.organization_id = $1
          AND r.role_code = ANY($3) AND r.valid_from <= now() AND (r.valid_to IS NULL OR r.valid_to > now())
        WHERE u.organization_id = $1 AND u.status = 'ACTIVE' AND u.id <> $4
          AND (NOT EXISTS (SELECT 1 FROM core.user_property_binding b
                            WHERE b.user_id = u.id AND b.organization_id = $1)
               OR EXISTS (SELECT 1 FROM core.user_property_binding b
                           WHERE b.user_id = u.id AND b.organization_id = $1 AND b.property_id = $2))
        GROUP BY u.id
        ORDER BY owner DESC, (NULLIF(u.phone, '') IS NULL), u.name
        LIMIT 5`,
      [user.organizationId, user.propertyId, RESPONSIBLE, user.actorId]);
    return { data: rows.map(({ owner, ...row }) => row) };
  }
}
