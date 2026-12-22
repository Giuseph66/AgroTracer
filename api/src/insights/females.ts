import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { GESTATION_DAYS, situationOf } from '../reproduction/reproduction.controller';

export type Female = { situation: 'NONE' | 'SERVED' | 'PREGNANT' | 'OPEN' | 'CALVED'; due: string | null };

/** Fêmeas da fazenda em foco, com a situação decidida pela regra da página de Reprodução. */
export async function females(pool: Pool, user: AuthPrincipal): Promise<Female[]> {
  const { rows } = await pool.query(
    `SELECT COALESCE(h.history, '[]') AS history
       FROM read_model.animal_state s
       JOIN core.animal a ON a.id = s.animal_id AND a.sex = 'F'
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object(
                  'type', r.event_type, 'result', r.result, 'expectedCalving', r.expected_calving,
                  'day', (r.occurred_at AT TIME ZONE $2)::date,
                  'dueByService', (r.occurred_at AT TIME ZONE $2)::date + ${GESTATION_DAYS})
                ORDER BY r.occurred_at DESC, e.received_at DESC, e.id DESC) AS history
           FROM read_model.reproduction_record r JOIN core.event e ON e.id = r.event_id
          WHERE r.animal_id = s.animal_id
       ) h ON true
      WHERE s.current_property_id = $1 AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')`,
    [user.propertyId, user.timeZone]);
  return rows.map(({ history }) => {
    const { situation, expectedCalving, suggestedCalving } = situationOf(history);
    return { situation: situation as Female['situation'], due: expectedCalving ?? suggestedCalving };
  });
}
