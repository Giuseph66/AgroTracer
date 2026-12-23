import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { PG_POOL } from '../database/database.module';
import { Facts, stepsFor } from './steps';

/** Primeiros passos: calculados do que já existe, nunca marcados à mão. */
@Controller('onboarding')
export class OnboardingController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    const { user } = request;
    const { rows } = await this.pool.query<Facts>(FACTS, [user.organizationId, user.propertyIds, user.actorId]);
    const steps = stepsFor(user, rows[0]);
    // O opcional não segura a lista: quem não trata no cocho também termina.
    const needed = steps.filter((step) => !step.optional);
    return { data: { done: needed.filter((step) => step.done).length, total: needed.length, steps } };
  }
}

// $1 organização, $2 fazendas marcadas (nulo = todas), $3 a pessoa.
const FACTS = `
WITH farm AS MATERIALIZED (
  SELECT id, lat IS NOT NULL OR geom IS NOT NULL AS placed
    FROM core.property
   WHERE organization_id = $1 AND active AND ($2::uuid[] IS NULL OR id = ANY($2::uuid[]))
), herd AS MATERIALIZED (
  SELECT animal_id FROM read_model.animal_state
   WHERE current_property_id IN (SELECT id FROM farm)
     AND lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')
), mine AS MATERIALIZED (
  SELECT event_type, count(*)::int AS total
    FROM core.event WHERE organization_id = $1 AND actor_id = $3
     AND event_type IN ('WEIGHING','FIELD_NOTICE','TROUGH_READING','VACCINATION','TREATMENT','EXAM','SHIPMENT_CHECKPOINT')
   GROUP BY event_type
), me AS (
  SELECT phone IS NOT NULL AS phone, totp_enabled_at IS NOT NULL AS two_step
    FROM core.app_user WHERE id = $3
)
SELECT
  (SELECT municipality IS NOT NULL AND uf IS NOT NULL AND phone IS NOT NULL
     FROM core.organization WHERE id = $1) AS organization,
  (SELECT count(*)::int FROM farm) AS farms,
  EXISTS (SELECT 1 FROM farm WHERE placed) AS "farmPlaced",
  (SELECT count(*)::int FROM core.paddock WHERE active AND property_id IN (SELECT id FROM farm)) AS paddocks,
  (SELECT count(*)::int FROM core.app_user WHERE organization_id = $1 AND status = 'ACTIVE') AS people,
  (SELECT count(*)::int FROM core.device
    WHERE organization_id = $1 AND kind = 'MOBILE' AND status = 'ACTIVE') AS phones,
  (SELECT count(*)::int FROM herd) AS animals,
  (SELECT count(DISTINCT i.animal_id)::int FROM core.animal_identifier i JOIN herd USING (animal_id)
    WHERE i.active AND i.rfid_code IS NOT NULL) AS chips,
  (SELECT count(*)::int FROM read_model.weight_record w JOIN herd USING (animal_id) WHERE w.valid) AS weighings,
  (SELECT count(*)::int FROM core.health_protocol
    WHERE organization_id = $1 AND active
      AND (property_id IS NULL OR property_id IN (SELECT id FROM farm))) AS protocols,
  (SELECT count(*)::int FROM core.vet_product WHERE organization_id = $1 AND active) AS products,
  (SELECT count(*)::int FROM core.vehicle WHERE organization_id = $1 AND active) AS vehicles,
  (SELECT count(*)::int FROM core.driver WHERE organization_id = $1 AND active) AS drivers,
  (SELECT count(*)::int FROM core.shipment
    WHERE status NOT IN ('DRAFT', 'CANCELLED') AND origin_property_id IN (SELECT id FROM farm)) AS shipments,
  (SELECT count(*)::int FROM read_model.trough_reading WHERE property_id IN (SELECT id FROM farm)) AS "troughReadings",
  (SELECT count(*)::int FROM core.organization_setting WHERE organization_id = $1) AS settings,
  (SELECT count(*)::int FROM core.shipment
    WHERE received_at IS NOT NULL AND destination_property_id IN (SELECT id FROM farm)) AS received,
  (SELECT count(*)::int FROM core.event
    WHERE organization_id = $1 AND event_type = 'SLAUGHTER' AND property_id IN (SELECT id FROM farm)) AS slaughters,
  (SELECT count(*)::int FROM read_model.cut_lot
    WHERE organization_id = $1 AND property_id IN (SELECT id FROM farm)) AS "cutLots",
  (SELECT phone FROM me) AS "myPhone",
  (SELECT two_step FROM me) AS "myTwoStep",
  EXISTS (SELECT 1 FROM core.device
           WHERE assigned_user_id = $3 AND kind = 'MOBILE' AND status = 'ACTIVE' AND released_at IS NULL) AS "myDevice",
  coalesce((SELECT total FROM mine WHERE event_type = 'WEIGHING'), 0) AS "myWeighings",
  coalesce((SELECT total FROM mine WHERE event_type = 'FIELD_NOTICE'), 0) AS "myNotices",
  coalesce((SELECT total FROM mine WHERE event_type = 'TROUGH_READING'), 0) AS "myTroughReadings",
  coalesce((SELECT sum(total)::int FROM mine WHERE event_type IN ('VACCINATION', 'TREATMENT')), 0) AS "myHealth",
  coalesce((SELECT total FROM mine WHERE event_type = 'EXAM'), 0) AS "myExams",
  coalesce((SELECT total FROM mine WHERE event_type = 'SHIPMENT_CHECKPOINT'), 0) AS "myCheckpoints",
  EXISTS (SELECT 1 FROM core.shipment_position p JOIN core.shipment s ON s.id = p.shipment_id
            JOIN core.driver d ON d.id = s.driver_id
           WHERE p.user_id = $3 AND d.user_id = $3) AS "myPositions",
  -- A plataforma vê contagem de cliente, nunca o conteúdo (Doc 7 §6).
  p.clients, p."clientsAtWork", p.team,
  ARRAY(SELECT jsonb_array_elements_text(value->'toursDone') FROM core.user_preference
         WHERE user_id = $3 AND jsonb_typeof(value->'toursDone') = 'array') AS tours
FROM (
  SELECT count(*) FILTER (WHERE o.org_type <> 'FOUNDATION')::int AS clients,
         count(*) FILTER (WHERE o.org_type <> 'FOUNDATION'
           AND EXISTS (SELECT 1 FROM core.event e WHERE e.organization_id = o.id))::int AS "clientsAtWork",
         (SELECT count(DISTINCT b.user_id)::int FROM core.user_role_binding b
            JOIN core.app_user u ON u.id = b.user_id
           WHERE b.organization_id = $1 AND b.role_code = 'ADMP' AND b.valid_to IS NULL AND u.status = 'ACTIVE') AS team
    FROM core.organization o
   WHERE (SELECT org_type FROM core.organization WHERE id = $1) = 'FOUNDATION'
) p`;
