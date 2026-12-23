import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';

const READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];
const SERVICES = ['BREEDING', 'INSEMINATION'];
/** Gestação média da vaca, para sugerir a previsão de parto. */
export const GESTATION_DAYS = 283;

type Row = {
  eventId: string;
  animalId: string;
  type: string;
  result: string | null;
  expectedCalving: string | null;
  day: string;
  dueByService: string;
  sire: string | null;
};

@Controller('reproduction')
export class ReproductionController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Fêmeas da fazenda em foco, com a situação tirada só do que foi registrado. */
  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, READERS);
    const { organizationId, propertyId, timeZone } = request.user;
    const females = await this.pool.query(
      `SELECT a.id AS "animalId", v.visual_tag_number AS "visualTagNumber",
              a.breed_code AS "breedCode", to_char(a.birth_date, 'YYYY-MM-DD') AS "birthDate"
         FROM core.animal a
         JOIN read_model.animal_state s ON s.animal_id = a.id
         JOIN core.property p ON p.id = s.current_property_id
         LEFT JOIN core.animal_identifier v
           ON v.animal_id = a.id AND v.active AND v.identifier_type = 'VISUAL'
        WHERE p.id = $1 AND p.organization_id = $2 AND a.sex = 'F'
          AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
        ORDER BY v.visual_tag_number`,
      [propertyId, organizationId]);
    // sire_ref é o id do touro da fazenda ou um texto livre (touro de fora, sêmen).
    const records = await this.pool.query<Row>(
      `SELECT r.event_id AS "eventId", r.animal_id AS "animalId", r.event_type AS type, r.result,
              to_char(r.expected_calving, 'YYYY-MM-DD') AS "expectedCalving",
              to_char(r.occurred_at AT TIME ZONE $2, 'YYYY-MM-DD') AS day,
              to_char((r.occurred_at AT TIME ZONE $2)::date + ${GESTATION_DAYS}, 'YYYY-MM-DD') AS "dueByService",
              CASE WHEN bull.id IS NULL AND r.sire_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}$' THEN 'touro de outra fazenda'
                   WHEN bull.id IS NULL THEN r.sire_ref
                   ELSE COALESCE(tag.visual_tag_number, 'sem brinco') END AS sire
         FROM read_model.reproduction_record r
         JOIN core.event e ON e.id = r.event_id
         LEFT JOIN core.animal bull ON bull.id::text = r.sire_ref AND EXISTS (
           SELECT 1 FROM core.event o WHERE o.animal_id = bull.id AND o.organization_id = $3
           UNION ALL
           SELECT 1 FROM read_model.animal_state bs JOIN core.property bp ON bp.id = bs.current_property_id
            WHERE bs.animal_id = bull.id AND bp.organization_id = $3)
         LEFT JOIN core.animal_identifier tag
           ON tag.animal_id = bull.id AND tag.active AND tag.identifier_type = 'VISUAL'
        WHERE r.animal_id = ANY($1::uuid[])
        ORDER BY r.occurred_at DESC, e.received_at DESC, e.id DESC`,
      [females.rows.map((row) => row.animalId), timeZone, organizationId]);

    // Cio fica à parte: não muda a situação nem a previsão de parto.
    const seen = await this.pool.query(
      `SELECT h.animal_id AS "animalId", h.event_id AS "eventId", h.occurred_at AS "occurredAt",
              h.sign, who.name AS "recordedBy"
         FROM read_model.heat_observation h
         JOIN core.event e ON e.id = h.event_id AND e.organization_id = $2 AND NOT e.corrected
         JOIN core.app_user who ON who.id = e.actor_id
        WHERE h.animal_id = ANY($1::uuid[])
        ORDER BY h.occurred_at DESC, e.id DESC`,
      [females.rows.map((row) => row.animalId), organizationId]);
    const heats = new Map<string, object[]>();
    for (const { animalId, ...heat } of seen.rows) {
      heats.set(animalId, [...heats.get(animalId) ?? [], heat]);
    }

    const history = new Map<string, Row[]>();
    for (const row of records.rows) {
      history.set(row.animalId, [...history.get(row.animalId) ?? [], row]);
    }
    return {
      data: females.rows.map((female) => {
        const list = history.get(female.animalId) ?? [];
        return { ...female, ...situationOf(list), history: list.map(publicRow),
          heats: heats.get(female.animalId) ?? [] };
      }),
    };
  }
}

const publicRow = ({ eventId, type, day, result, expectedCalving, sire }: Row) =>
  ({ eventId, type, day, result, expectedCalving, sire });

/** `history` vem do mais novo para o mais antigo. */
export function situationOf(history: Pick<Row, 'type' | 'result' | 'expectedCalving' | 'day' | 'dueByService'>[]) {
  // Toque sem certeza não muda o que já se sabia.
  const last = history.find((row) => row.result !== 'UNCERTAIN');
  const calving = history.findIndex((row) => row.type === 'CALVING');
  const service = (calving < 0 ? history : history.slice(0, calving))
    .find((row) => SERVICES.includes(row.type));
  const situation = !last ? 'NONE'
    : last.type === 'CALVING' ? 'CALVED'
      : SERVICES.includes(last.type) ? 'SERVED'
        : last.result === 'PREGNANT' ? 'PREGNANT' : 'OPEN';
  // Um segundo toque sem data não apaga a previsão já confirmada nesta prenhez.
  const end = history.findIndex((row) => row.type !== 'PREGNANCY_CHECK' || row.result === 'OPEN');
  const expectedCalving = situation === 'PREGNANT'
    ? (end < 0 ? history : history.slice(0, end))
      .find((row) => row.result === 'PREGNANT' && row.expectedCalving)?.expectedCalving ?? null
    : null;
  return {
    situation,
    since: last?.day ?? null,
    expectedCalving,
    suggestedCalving: !expectedCalving && (situation === 'SERVED' || situation === 'PREGNANT')
      ? service?.dueByService ?? null : null,
    serviceDay: service?.day ?? null,
  };
}
