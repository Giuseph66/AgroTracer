import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { slaughterDay } from './day';

/** Mesmos papéis da tela Abate. */
const READERS = ['PROD', 'TECN', 'VETE', 'FRIG', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

const ANIMAL = `a.id AS "animalId", v.visual_tag_number AS "visualTagNumber", a.sex,
  a.breed_code AS "breedCode"`;
const VISUAL = `LEFT JOIN core.animal_identifier v
  ON v.animal_id = a.id AND v.active AND v.identifier_type = 'VISUAL'`;
const BLOCKED = `st.quarantined, COALESCE(st.withdrawal_until > now(), false) AS "inWithdrawal"`;

type Carcass = { id: string; visualTagNumber: string | null; weightKg: number };
type Lot = { carcassIds: string[]; outputWeightKg: number };

@Controller('slaughter')
export class SlaughterController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async overview(@Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, READERS);
    const { organizationId, propertyId, propertyIds, timeZone, roles } = request.user;
    const [waiting, atPlant, slaughtered, carcasses, lots] = await Promise.all([
      // Entregue a um parceiro de fora do sistema e ainda sem abate informado.
      this.pool.query(
        `SELECT DISTINCT ON (a.id) ${ANIMAL}, pt.name AS "partnerName", sh.purpose,
                to_char(COALESCE(sh.received_at, sh.dispatched_at) AT TIME ZONE $3, 'YYYY-MM-DD') AS "arrivedOn",
                false AS "atPlant", ${BLOCKED}
           FROM core.shipment_animal sa
           JOIN core.shipment sh ON sh.id = sa.shipment_id
           JOIN core.property p ON p.id = sh.origin_property_id
           JOIN core.partner pt ON pt.id = sh.destination_partner_id
           JOIN core.animal a ON a.id = sa.animal_id
           JOIN read_model.animal_state st ON st.animal_id = a.id
           ${VISUAL}
          WHERE sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS' AND p.organization_id = $1 AND p.id = $2
            AND st.lifecycle_status = 'CLOSED'
          ORDER BY a.id, sh.received_at DESC`,
        [organizationId, propertyId, timeZone]),
      // Quem opera a planta abate o gado que chegou nela.
      roles.includes('FRIG') ? this.pool.query(
        `SELECT DISTINCT ON (a.id) ${ANIMAL}, NULL AS "partnerName", sh.purpose,
                to_char(sh.received_at AT TIME ZONE $3, 'YYYY-MM-DD') AS "arrivedOn",
                true AS "atPlant", ${BLOCKED}
           FROM core.shipment_animal sa
           JOIN core.shipment sh ON sh.id = sa.shipment_id
           JOIN core.animal a ON a.id = sa.animal_id
           JOIN read_model.animal_state st ON st.animal_id = a.id
           JOIN core.property p ON p.id = st.current_property_id
           ${VISUAL}
          WHERE sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS' AND sh.destination_property_id = p.id
            AND p.organization_id = $1 AND p.id = $2
            AND st.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
          ORDER BY a.id, sh.received_at DESC`,
        [organizationId, propertyId, timeZone]) : { rows: [] },
      // Cada número é o do dia do abate: peso, lote e destino de depois não contam.
      this.pool.query(
        `SELECT ${ANIMAL}, k."slaughterDate",
                w.weight_kg::float AS "lastWeightKg",
                to_char(w.occurred_at AT TIME ZONE $2, 'YYYY-MM-DD') AS "lastWeightOn",
                c.id AS "carcassId", c.carcass_weight_kg::float AS "carcassWeightKg", c.typification,
                cp.canonical_json->>'condemnedKg' AS "condemnedKg",
                cp.canonical_json->>'condemnationReason' AS "condemnationReason",
                k.inspection AS "inspectionCode", sent.name AS "plantName",
                COALESCE(changed.lot, born.lot) AS "herdLot"
           FROM (
             SELECT e.*, ${slaughterDay('e', 'pl', '$2')} AS "slaughterDate",
                    pl.canonical_json->>'inspectionCode' AS inspection
               FROM core.event e
               LEFT JOIN core.event_payload pl ON pl.event_id = e.id
              WHERE e.event_type = 'SLAUGHTER' AND e.organization_id = $1
                AND ($3::uuid[] IS NULL OR e.property_id = ANY($3::uuid[]))) k
           JOIN core.animal a ON a.id = k.animal_id
           JOIN read_model.animal_state st ON st.animal_id = a.id
           LEFT JOIN read_model.carcass c ON c.animal_id = a.id AND c.organization_id = k.organization_id
           LEFT JOIN core.event_payload cp ON cp.event_id = c.event_id
           LEFT JOIN LATERAL (
             SELECT r.weight_kg, r.occurred_at FROM read_model.weight_record r
              WHERE r.animal_id = a.id AND r.valid
                AND (r.occurred_at AT TIME ZONE $2)::date <= k."slaughterDate"::date
              ORDER BY r.occurred_at DESC LIMIT 1) w ON true
           LEFT JOIN LATERAL (
             SELECT COALESCE(pt.name, dp.name) AS name
               FROM core.shipment_animal sa
               JOIN core.shipment sh ON sh.id = sa.shipment_id
               LEFT JOIN core.partner pt ON pt.id = sh.destination_partner_id
               LEFT JOIN core.property dp ON dp.id = sh.destination_property_id
              WHERE sa.animal_id = a.id AND sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
                AND (sh.received_at AT TIME ZONE $2)::date <= k."slaughterDate"::date
              ORDER BY sh.received_at DESC LIMIT 1) sent ON true
           LEFT JOIN LATERAL (
             SELECT COALESCE(lp.canonical_json->>'toLot', lp.canonical_json->>'lot') AS lot
               FROM core.event le
               JOIN core.event_payload lp ON lp.event_id = le.id
              WHERE le.animal_id = a.id AND le.event_type = 'LOT_CHANGE' AND le.organization_id = k.organization_id
                AND (le.occurred_at AT TIME ZONE $2)::date <= k."slaughterDate"::date
              ORDER BY le.occurred_at DESC LIMIT 1) changed ON true
           -- o lote do cadastro só se foi esta organização que cadastrou: o de quem vendeu não é dela
           LEFT JOIN LATERAL (
             SELECT rp.canonical_json->>'herdLot' AS lot
               FROM core.event re
               JOIN core.event_payload rp ON rp.event_id = re.id
              WHERE re.animal_id = a.id AND re.event_type = 'REGISTER_ANIMAL' AND re.organization_id = k.organization_id
              LIMIT 1) born ON true
           ${VISUAL}
          WHERE st.lifecycle_status = 'SLAUGHTERED'
          ORDER BY k."slaughterDate" DESC, v.visual_tag_number`,
        [organizationId, timeZone, propertyIds]),
      this.pool.query<Carcass>(
        `SELECT c.id, v.visual_tag_number AS "visualTagNumber", c.carcass_weight_kg::float AS "weightKg"
           FROM read_model.carcass c
           JOIN core.event e ON e.id = c.event_id
           JOIN core.animal a ON a.id = c.animal_id
           ${VISUAL}
          WHERE c.organization_id = $1 AND ($2::uuid[] IS NULL OR e.property_id = ANY($2::uuid[]))
          ORDER BY c.occurred_at DESC, v.visual_tag_number`,
        [organizationId, propertyIds]),
      this.pool.query<Lot>(
        `SELECT l.public_code AS "publicCode", e.subject_id AS "lotId", l.cut_name AS "cutName",
                l.output_weight_kg::float AS "outputWeightKg",
                to_char(l.packaging_date, 'YYYY-MM-DD') AS "packagingDate",
                to_char(l.expiry_date, 'YYYY-MM-DD') AS "expiryDate",
                COALESCE(p.name, o.trade_name) AS "plantName",
                array_agg(cc.carcass_id) AS "carcassIds"
           FROM read_model.cut_lot l
           JOIN core.event e ON e.id = l.event_id
           JOIN core.organization o ON o.id = l.organization_id
           LEFT JOIN core.property p ON p.id = l.property_id
           JOIN read_model.cut_lot_carcass cc ON cc.cut_lot_id = l.id
          WHERE l.organization_id = $1 AND ($2::uuid[] IS NULL OR l.property_id = ANY($2::uuid[]))
          GROUP BY l.id, e.subject_id, p.name, o.trade_name
          ORDER BY l.occurred_at DESC`,
        [organizationId, propertyIds]),
    ]);
    return {
      data: {
        waiting: [...waiting.rows, ...atPlant.rows],
        slaughtered: slaughtered.rows.map((row) => ({
          ...row, condemnedKg: row.condemnedKg === null ? null : Number(row.condemnedKg),
        })),
        carcasses: withBalance(carcasses.rows, lots.rows),
        cutLots: lots.rows,
      },
    };
  }
}

/**
 * O balanço de peso (R34) vale para o grupo: carcaças que dividem um lote
 * somam juntas. É a mesma conta que recusa o lote na gravação.
 */
function withBalance(carcasses: Carcass[], lots: Lot[]) {
  const parent = new Map(carcasses.map((carcass) => [carcass.id, carcass.id]));
  const root = (id: string): string => {
    const up = parent.get(id) ?? id;
    return up === id ? id : root(up);
  };
  for (const lot of lots) {
    for (const id of lot.carcassIds.slice(1)) parent.set(root(id), root(lot.carcassIds[0]!));
  }
  const input = new Map<string, number>();
  const output = new Map<string, number>();
  for (const carcass of carcasses) {
    input.set(root(carcass.id), (input.get(root(carcass.id)) ?? 0) + carcass.weightKg);
  }
  for (const lot of lots) {
    const group = root(lot.carcassIds[0]!);
    output.set(group, (output.get(group) ?? 0) + lot.outputWeightKg);
  }
  return carcasses.map((carcass) => {
    const group = root(carcass.id);
    return { ...carcass, group, groupInputKg: input.get(group)!, groupOutputKg: output.get(group) ?? 0 };
  });
}
