import { closesOn } from '../health/age.sql';

/**
 * Calendário sanitário da fazenda, uma linha por animal e regra: a mesma conta
 * de GET /v1/health/calendar (o teste confere as duas), só que somada no banco.
 * $1 organização, $2 fazenda, $3 fuso.
 */
export const CALENDAR = `
  WITH rule AS (
    SELECT p.*, (now() AT TIME ZONE $3)::date AS today
      FROM core.health_protocol p
     WHERE p.organization_id = $1 AND p.active AND (p.property_id IS NULL OR p.property_id = $2)
  ), dose AS (
    -- dose tomada em outra fazenda também vale
    SELECT h.animal_id, h.product_ref, max((e.occurred_at AT TIME ZONE $3)::date) AS day
      FROM read_model.animal_state s
      JOIN read_model.health_record h ON h.animal_id = s.animal_id
      JOIN core.event e ON e.id = h.event_id AND NOT e.corrected
     WHERE s.current_property_id = $2 AND h.record_type IN ('VACCINATION', 'TREATMENT')
       AND h.product_ref IN (SELECT product_code FROM rule)
     GROUP BY h.animal_id, h.product_ref
  ), ages AS (
    SELECT p.id AS protocol_id, p.name, p.today, p.repeat_days AS rd, p.min_age_months AS mi,
           p.max_age_months AS ma, a.id AS animal_id, a.birth_date AS birth, d.day AS last_on,
           ${closesOn('a.birth_date', 'p.max_age_months', 'p.product_code')} AS closes,
           CASE WHEN d.day IS NULL
                THEN GREATEST(p.today, (a.birth_date + make_interval(months => p.min_age_months))::date)
                ELSE d.day + p.repeat_days END AS due
      FROM rule p
      JOIN read_model.animal_state s
        ON s.current_property_id = $2 AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
      JOIN core.animal a ON a.id = s.animal_id AND (p.sex IS NULL OR a.sex = p.sex)
      LEFT JOIN dose d ON d.animal_id = a.id AND d.product_ref = p.product_code
  ), judged AS (
    SELECT *, CASE
             WHEN rd IS NULL AND last_on IS NOT NULL THEN 'OK'
             WHEN birth IS NULL AND (ma IS NOT NULL OR (mi IS NOT NULL AND last_on IS NULL)) THEN 'UNKNOWN'
             WHEN due >= closes THEN 'OK'
             WHEN due <= today THEN 'LATE'
             WHEN due <= today + 30 THEN 'SOON'
             ELSE 'OK' END AS status
      FROM ages WHERE closes IS NULL OR today < closes
  )`;
