import { Controller, Get, Inject, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { newestOf } from '../auth/farm-scope';
import { onlyDrives, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { departed } from '../shipments/folder';

const READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP', 'TRAN', 'FRIG'];

const TRIP = `
  s.id AS "shipmentId", s.status, s.origin_property_id AS "originPropertyId",
  o.name AS "originName", COALESCE(d.name, p.name) AS "destinationName",
  s.dispatched_at AS "dispatchedAt",
  -- animal lido a mais na chegada não estava na guia
  (SELECT count(*)::int FROM core.shipment_animal sa
    WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS') AS "shipmentAnimals"`;

const FROM_TRIP = `
  JOIN core.property o ON o.id = s.origin_property_id
  LEFT JOIN core.property d ON d.id = s.destination_property_id
  LEFT JOIN core.partner p ON p.id = s.destination_partner_id`;

/** Fazendas da pessoa e, para quem só dirige, as próprias viagens. */
const reach = (farms: string, driver: string) => `
  (${farms}::uuid[] IS NULL OR s.origin_property_id = ANY(${farms}::uuid[]))
  AND (${driver}::uuid IS NULL OR (${departed()} AND s.driver_id IN (
    SELECT id FROM core.driver WHERE active AND user_id = ${driver})))`;

/** Controle das guias que saíram desta organização. A guia é emitida no órgão do estado. */
@Controller('gta')
export class GtaController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(@Req() request: { user: AuthPrincipal }) {
    requireRole(request.user, READERS);
    const { organizationId, timeZone, propertyIds } = request.user;
    const driver = onlyDrives(request.user) ? request.user.actorId : null;
    const [guides, missing] = await Promise.all([
      this.pool.query(
        `SELECT g.event_id AS id, g.number, g.series, g.uf,
                to_char(g.issued_on, 'YYYY-MM-DD') AS "issuedOn",
                to_char(g.valid_until, 'YYYY-MM-DD') AS "validUntil",
                g.animal_count AS "animalCount", ${newestOf('g.document_id')} AS "documentId", ${TRIP},
                -- vencimento só importa enquanto a viagem está aberta
                CASE
                  WHEN NOT g.active AND s.status = 'CANCELLED' THEN 'CANCELLED'
                  WHEN NOT g.active THEN 'REPLACED'
                  WHEN s.status = 'DRAFT' THEN 'PREPARING'
                  WHEN s.status <> 'DISPATCHED' THEN 'DONE'
                  WHEN g.valid_until IS NULL THEN 'NO_DATE'
                  WHEN g.valid_until < (now() AT TIME ZONE $2)::date THEN 'EXPIRED'
                  WHEN g.valid_until <= (now() AT TIME ZONE $2)::date + 2 THEN 'EXPIRING'
                  ELSE 'VALID'
                END AS situation
           FROM read_model.gta_record g
           JOIN core.shipment s ON s.id = g.shipment_id
           ${FROM_TRIP}
          WHERE o.organization_id = $1 AND ${reach('$3', '$4')}
          ORDER BY g.active DESC, g.occurred_at DESC`,
        [organizationId, timeZone, propertyIds, driver]),
      this.pool.query(
        `SELECT ${TRIP}
           FROM core.shipment s
           ${FROM_TRIP}
          WHERE o.organization_id = $1 AND s.status = 'DISPATCHED' AND ${reach('$2', '$3')}
            AND NOT EXISTS (SELECT 1 FROM read_model.gta_record g
                             WHERE g.shipment_id = s.id AND g.active)
          ORDER BY s.dispatched_at`,
        [organizationId, propertyIds, driver]),
    ]);
    return { data: { guides: guides.rows, missing: missing.rows } };
  }
}
