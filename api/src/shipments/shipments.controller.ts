import { BadRequestException, Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { ApiKeyReadable } from '../auth/api-key';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, onlyDrives, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };

const shipmentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException('identificador de embarque inválido'),
});

/** Embarques que saem ou chegam na fazenda em foco. */
const SCOPE = '(s.origin_property_id = $1 OR s.destination_property_id = $1)';

/** Quem só dirige: as próprias viagens, de qualquer fazenda da organização. */
const DRIVING = `s.driver_id IN (SELECT d.id FROM core.driver d
  WHERE d.active AND d.organization_id = $2 AND d.user_id = $1)`;

const scope = (user: AuthPrincipal) => onlyDrives(user)
  ? { sql: DRIVING, id: user.actorId } : { sql: SCOPE, id: user.propertyId };

/**
 * $1 fazenda em foco, $2 organização, $3 fuso. Motorista, documento da guia e
 * coordenada da origem só saem para a organização de origem (AGENTS §3.6).
 */
const SHIPMENT = `
  SELECT s.id AS "shipmentId", s.origin_property_id AS "originPropertyId",
         s.destination_property_id AS "destinationPropertyId",
         s.destination_partner_id AS "destinationPartnerId", s.purpose, s.status,
         origin.name AS "originName",
         origin.municipality AS "originMunicipality", origin.uf AS "originUf",
         COALESCE(destination.name, partner.name) AS "destinationName",
         COALESCE(destination.municipality, partner.municipality) AS "destinationMunicipality",
         COALESCE(destination.uf, partner.uf) AS "destinationUf",
         carrier.name AS "carrierName",
         s.vehicle_id AS "vehicleId", s.vehicle_plate AS "vehiclePlate",
         CASE WHEN origin.organization_id = $2 THEN driver.name END AS "driverName",
         CASE WHEN origin.organization_id = $2 THEN driver.phone END AS "driverPhone",
         s.route_note AS "routeNote",
         s.gta_number AS "gtaNumber", s.gta_uf AS "gtaUf",
         CASE WHEN g.event_id IS NULL THEN NULL ELSE json_build_object(
           'number', g.number, 'series', g.series, 'uf', g.uf,
           'issuedOn', to_char(g.issued_on, 'YYYY-MM-DD'),
           'validUntil', to_char(g.valid_until, 'YYYY-MM-DD'),
           'animalCount', g.animal_count,
           'documentId', CASE WHEN origin.organization_id = $2 THEN g.document_id END) END AS gta,
         s.expected_arrival AS "expectedArrival", s.dispatched_at AS "dispatchedAt",
         s.received_at AS "receivedAt", s.cancelled_at AS "cancelledAt",
         s.cancel_reason AS "cancelReason",
         -- atraso conta por dia: a previsão é uma data, não uma hora
         COALESCE(s.status = 'DISPATCHED' AND (s.expected_arrival AT TIME ZONE $3)::date
           < (now() AT TIME ZONE $3)::date, false) AS late,
         (SELECT json_build_object('kind', c.kind, 'place', c.place, 'note', c.note,
                                   'occurredAt', c.occurred_at,
                                   'loadedCount', c.loaded_count, 'expectedCount', c.expected_count)
            FROM read_model.shipment_checkpoint c
           WHERE c.shipment_id = s.id ORDER BY c.occurred_at DESC LIMIT 1) AS "lastCheckpoint"
    FROM core.shipment s
    JOIN core.property origin ON origin.id = s.origin_property_id
    LEFT JOIN core.property destination ON destination.id = s.destination_property_id
    LEFT JOIN core.partner partner ON partner.id = s.destination_partner_id
    LEFT JOIN core.partner carrier ON carrier.id = s.carrier_partner_id
    LEFT JOIN core.driver driver ON driver.id = s.driver_id
    LEFT JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active`;

/**
 * Lido a mais na chegada pode ser gado de outro cliente: dele não sai brinco,
 * chip, peso nem situação.
 */
const known = (organization: string) => `(sa.discrepancy IS DISTINCT FROM 'EXCESS' OR EXISTS (
  SELECT 1 FROM read_model.animal_state k JOIN core.property kp ON kp.id = k.current_property_id
   WHERE k.animal_id = sa.animal_id AND kp.organization_id = ${organization}))`;

@Controller('shipments')
export class ShipmentsController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  @ApiKeyReadable()
  async list(@Query('status') status: string | undefined, @Req() request: Scoped) {
    const { organizationId, timeZone } = request.user;
    requireRole(request.user, [...FARM_STAFF, 'TRAN']);
    const mine = scope(request.user);
    const { rows } = await this.pool.query(
      `SELECT t.*, n.*
         FROM (${SHIPMENT} WHERE ${mine.sql} AND ($4::text IS NULL OR s.status = $4)) t
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS "animalCount",
                 count(*) FILTER (WHERE sa.received)::int AS "receivedCount",
                 count(*) FILTER (WHERE sa.discrepancy IS NOT NULL)::int AS "discrepancyCount",
                 count(*) FILTER (WHERE sa.discrepancy = 'MISSING'
                   AND st.lifecycle_status = 'IN_TRANSIT')::int AS "missingCount",
                 sum(st.last_weight_kg) AS "totalWeightKg"
            FROM core.shipment_animal sa
            LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id AND ${known('$2')}
           WHERE sa.shipment_id = t."shipmentId") n
        ORDER BY t."dispatchedAt" DESC NULLS LAST`,
      [mine.id, organizationId, timeZone, typeof status === 'string' ? status : null],
    );
    return { data: rows };
  }

  /** Precisa vir antes de `:shipmentId`. */
  @Get('stats')
  async stats(@Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    const { propertyId, organizationId, timeZone } = request.user;
    const [status, months, destinations, carriers, travel] = await Promise.all([
      this.pool.query(
        `SELECT s.status, count(*)::int AS count,
                count(*) FILTER (WHERE s.status = 'DISPATCHED'
                  AND (s.expected_arrival AT TIME ZONE $2)::date < (now() AT TIME ZONE $2)::date)::int AS late
           FROM core.shipment s WHERE ${SCOPE} GROUP BY s.status`,
        [propertyId, timeZone]),
      this.pool.query(
        `SELECT to_char(m, 'YYYY-MM') AS month, count(s.id)::int AS count
           FROM generate_series(
                  date_trunc('month', now() AT TIME ZONE $2) - interval '11 months',
                  date_trunc('month', now() AT TIME ZONE $2), interval '1 month') m
           LEFT JOIN core.shipment s ON ${SCOPE} AND s.status <> 'CANCELLED'
                 AND date_trunc('month', s.dispatched_at AT TIME ZONE $2) = m
          GROUP BY m ORDER BY m`,
        [propertyId, timeZone]),
      this.pool.query(
        `SELECT COALESCE(d.name, p.name) AS name, count(*)::int AS count
           FROM core.shipment s
           LEFT JOIN core.property d ON d.id = s.destination_property_id
           LEFT JOIN core.partner p ON p.id = s.destination_partner_id
          WHERE ${SCOPE} AND s.status <> 'CANCELLED'
          GROUP BY 1, s.destination_property_id, s.destination_partner_id
          ORDER BY count DESC, name LIMIT 10`,
        [propertyId]),
      // Transportadora é do cadastro de quem expede: só a própria.
      this.pool.query(
        `SELECT p.name, count(*)::int AS count
           FROM core.shipment s JOIN core.partner p ON p.id = s.carrier_partner_id
          WHERE ${SCOPE} AND s.status <> 'CANCELLED' AND p.organization_id = $2
          GROUP BY p.id, p.name ORDER BY count DESC, p.name LIMIT 10`,
        [propertyId, organizationId]),
      this.pool.query(
        `SELECT count(*)::int AS trips,
                (avg(extract(epoch FROM s.received_at - s.dispatched_at)) / 3600)::float8 AS hours
           FROM core.shipment s
          WHERE ${SCOPE} AND s.received_at IS NOT NULL AND s.dispatched_at IS NOT NULL`,
        [propertyId]),
    ]);
    return {
      data: {
        byStatus: status.rows.map(({ status, count }) => ({ status, count })),
        late: status.rows.reduce((sum, row) => sum + row.late, 0),
        byMonth: months.rows,
        byDestination: destinations.rows,
        byCarrier: carriers.rows,
        finishedTrips: travel.rows[0].trips,
        averageHours: travel.rows[0].hours,
      },
    };
  }

  @Get(':shipmentId')
  @ApiKeyReadable()
  async detail(@Param('shipmentId', shipmentIdPipe) shipmentId: string, @Req() request: Scoped) {
    const { organizationId, timeZone } = request.user;
    requireRole(request.user, [...FARM_STAFF, 'TRAN']);
    const mine = scope(request.user);
    const shipment = await this.pool.query(
      `${SHIPMENT} WHERE s.id = $4 AND ${mine.sql}`,
      [mine.id, organizationId, timeZone, shipmentId],
    );
    if (!shipment.rows.length) throw new NotFoundException('embarque não encontrado');
    const [points, checkpoints, animals] = await Promise.all([
      // P3: cada ponto só para a organização dona dele.
      this.pool.query(
        `SELECT CASE WHEN o.organization_id = $2 THEN o.lat::float8 END AS "originLat",
                CASE WHEN o.organization_id = $2 THEN o.lon::float8 END AS "originLon",
                CASE WHEN d.organization_id = $2 THEN d.lat::float8
                     WHEN p.organization_id = $2 THEN p.lat::float8 END AS "destinationLat",
                CASE WHEN d.organization_id = $2 THEN d.lon::float8
                     WHEN p.organization_id = $2 THEN p.lon::float8 END AS "destinationLon"
           FROM core.shipment s
           JOIN core.property o ON o.id = s.origin_property_id
           LEFT JOIN core.property d ON d.id = s.destination_property_id
           LEFT JOIN core.partner p ON p.id = s.destination_partner_id
          WHERE s.id = $1`, [shipmentId, organizationId]),
      // O lugar escrito é da viagem; a coordenada, só de quem a informou.
      this.pool.query(
        `SELECT c.event_id AS id, c.kind, c.place, c.note, c.occurred_at AS "occurredAt",
                c.loaded_count AS "loadedCount", c.expected_count AS "expectedCount",
                CASE WHEN e.organization_id = $2 THEN c.lat::float8 END AS lat,
                CASE WHEN e.organization_id = $2 THEN c.lon::float8 END AS lon
           FROM read_model.shipment_checkpoint c
           JOIN core.event e ON e.id = c.event_id
          WHERE c.shipment_id = $1 ORDER BY c.occurred_at`, [shipmentId, organizationId]),
      this.pool.query(
        `SELECT sa.animal_id AS "animalId", sa.received, sa.discrepancy,
                st.lifecycle_status AS "lifecycleStatus",
                visual.visual_tag_number AS "visualTagNumber",
                rfid.rfid_code AS "rfidCode", chip2.rfid_code AS "secondaryRfidCode"
           FROM core.shipment_animal sa
           LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id AND ${known('$2')}
           LEFT JOIN core.animal_identifier visual
             ON visual.animal_id = st.animal_id
            AND visual.active AND visual.identifier_type = 'VISUAL'
           LEFT JOIN core.animal_identifier rfid
             ON rfid.animal_id = st.animal_id
            AND rfid.active AND rfid.identifier_type = 'RFID'
           LEFT JOIN core.animal_identifier chip2
             ON chip2.animal_id = st.animal_id
            AND chip2.active AND chip2.identifier_type = 'RFID_SECONDARY'
          WHERE sa.shipment_id = $1 ORDER BY visual.visual_tag_number, sa.animal_id`,
        [shipmentId, organizationId]),
    ]);
    return { ...shipment.rows[0], ...points.rows[0], checkpoints: checkpoints.rows, animals: animals.rows };
  }
}
