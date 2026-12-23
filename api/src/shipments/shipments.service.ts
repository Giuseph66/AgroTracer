import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { newestOf } from '../auth/farm-scope';
import { FARM_STAFF, onlyDrives, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { Settings, SettingsService } from '../settings/settings.service';
import { BLOCKED, departed, Facts, facts, FolderRow, GONE, SHARED, Step, stepsOf } from './folder';

/** Embarques que saíram ou vão chegar na fazenda em foco. */
export const TRAVELLED = `((s.origin_property_id = $1 OR s.destination_property_id = $1) AND ${departed()})`;

/** Quem expede vê também as pastas que ainda não saíram. */
const OWN = `(s.origin_property_id = $1 OR ${TRAVELLED})`;

/** Quem só dirige: as próprias viagens, de qualquer fazenda da organização. */
const DRIVING = `(s.driver_id IN (SELECT d.id FROM core.driver d
  WHERE d.active AND d.organization_id = $2 AND d.user_id = $1) AND ${departed()})`;

/** `outside`: outro sistema lendo com chave de integração. */
const scope = (user: AuthPrincipal, outside: boolean) => onlyDrives(user)
  ? { sql: DRIVING, id: user.actorId } : { sql: outside ? TRAVELLED : OWN, id: user.propertyId };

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
         CASE WHEN origin.organization_id = $2 THEN s.carrier_partner_id END AS "carrierPartnerId",
         s.vehicle_id AS "vehicleId", s.vehicle_plate AS "vehiclePlate",
         CASE WHEN origin.organization_id = $2 THEN s.driver_id END AS "driverId",
         CASE WHEN origin.organization_id = $2 THEN driver.name END AS "driverName",
         CASE WHEN origin.organization_id = $2 THEN driver.phone END AS "driverPhone",
         s.route_note AS "routeNote",
         s.gta_number AS "gtaNumber", s.gta_uf AS "gtaUf",
         CASE WHEN g.event_id IS NULL THEN NULL ELSE json_build_object(
           'number', g.number, 'series', g.series, 'uf', g.uf,
           'issuedOn', to_char(g.issued_on, 'YYYY-MM-DD'),
           'validUntil', to_char(g.valid_until, 'YYYY-MM-DD'),
           'animalCount', g.animal_count,
           'documentId', CASE WHEN origin.organization_id = $2 THEN ${newestOf('g.document_id')} END) END AS gta,
         s.expected_arrival AS "expectedArrival", s.dispatched_at AS "dispatchedAt",
         s.received_at AS "receivedAt", s.cancelled_at AS "cancelledAt",
         s.cancel_reason AS "cancelReason", s.created_at AS "createdAt", s.updated_at AS "updatedAt",
         CASE WHEN origin.organization_id = $2 THEN ${facts('$3')} END AS facts,
         -- atraso conta por dia: a previsão é uma data, não uma hora
         COALESCE(s.status = 'DISPATCHED' AND (s.expected_arrival AT TIME ZONE $3)::date
           < (now() AT TIME ZONE $3)::date, false) AS late,
         (SELECT json_build_object('kind', c.kind, 'place', c.place, 'note', c.note, 'reason', c.reason,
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

/** Só na pasta em preparo: quem subiu na última conferência e quem não pode ir. */
const PREPARING = `
                CASE WHEN s.status = 'DRAFT' THEN (
                  SELECT p.canonical_json->'animalIds' @> to_jsonb(sa.animal_id::text)
                    FROM read_model.shipment_checkpoint c JOIN core.event_payload p ON p.event_id = c.event_id
                   WHERE c.shipment_id = s.id AND c.kind = 'LOADED'
                   ORDER BY c.occurred_at DESC, c.event_id DESC LIMIT 1) END AS loaded,
                CASE WHEN s.status <> 'DRAFT' THEN NULL WHEN ${GONE} THEN 'GONE'
                     WHEN ${BLOCKED} THEN CASE WHEN st.quarantined THEN 'QUARANTINE' ELSE 'WITHDRAWAL' END
                END AS problem,
                s.status = 'DRAFT' AND ${SHARED} AS "inOtherFolder"`;

/** O que o papel do motorista usa do detalhe; o resto só passa para a tela. */
export type ShipmentDetail = FolderRow & {
  shipmentId: string;
  originPropertyId: string;
  originName: string;
  originMunicipality: string | null;
  originUf: string | null;
  destinationName: string | null;
  destinationMunicipality: string | null;
  destinationUf: string | null;
  carrierName: string | null;
  driverName: string | null;
  driverPhone: string | null;
  routeNote: string | null;
  gta: { series: string; validUntil: string | null; animalCount: number | null; documentId: string | null } | null;
  expectedArrival: Date | null;
  steps: Step[];
  animals: {
    animalId: string; discrepancy: string | null; sex: string | null; lastWeightKg: number | null;
    visualTagNumber: string | null; rfidCode: string | null; secondaryRfidCode: string | null;
  }[];
};

@Injectable()
export class ShipmentsService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
  ) {}

  /** As etapas são da organização de origem; os outros recebem a lista vazia. */
  private present(row: FolderRow & { facts: Facts | null }, settings: Settings) {
    const { facts, ...shipment } = row;
    return { ...shipment, steps: facts ? stepsOf(row, facts, settings) : [] };
  }

  async list(user: AuthPrincipal, outside: boolean, status?: string) {
    const { organizationId, timeZone } = user;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const mine = scope(user, outside);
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
             AND (t."dispatchedAt" IS NOT NULL OR st.current_property_id = t."originPropertyId")
           WHERE sa.shipment_id = t."shipmentId") n
        ORDER BY t."dispatchedAt" DESC NULLS LAST, t."createdAt" DESC`,
      [mine.id, organizationId, timeZone, status ?? null],
    );
    const settings = await this.settings.get(organizationId);
    return rows.map((row) => this.present(row, settings));
  }

  async detail(user: AuthPrincipal, shipmentId: string, outside = false): Promise<ShipmentDetail> {
    const { organizationId, timeZone } = user;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const mine = scope(user, outside);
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
        `SELECT c.event_id AS id, c.kind, c.place, c.note, c.reason, c.occurred_at AS "occurredAt",
                EXISTS (SELECT 1 FROM core.shipment s JOIN core.driver d ON d.id = s.driver_id
                         WHERE s.id = c.shipment_id AND d.user_id = e.actor_id) AS "byDriver",
                c.loaded_count AS "loadedCount", c.expected_count AS "expectedCount",
                CASE WHEN e.organization_id = $2 THEN c.lat::float8 END AS lat,
                CASE WHEN e.organization_id = $2 THEN c.lon::float8 END AS lon
           FROM read_model.shipment_checkpoint c
           JOIN core.event e ON e.id = c.event_id
          WHERE c.shipment_id = $1 ORDER BY c.occurred_at`, [shipmentId, organizationId]),
      this.pool.query(
        `SELECT sa.animal_id AS "animalId", sa.received, sa.discrepancy, ${PREPARING},
                st.lifecycle_status AS "lifecycleStatus",
                st.last_weight_kg::float8 AS "lastWeightKg", animal.sex,
                visual.visual_tag_number AS "visualTagNumber",
                rfid.rfid_code AS "rfidCode", chip2.rfid_code AS "secondaryRfidCode"
           FROM core.shipment_animal sa
           JOIN core.shipment s ON s.id = sa.shipment_id
           LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id AND ${known('$2')}
            -- vendido enquanto estava na pasta: os dados dele já são do dono novo
            AND (${departed()} OR st.current_property_id = s.origin_property_id)
           LEFT JOIN core.animal animal ON animal.id = st.animal_id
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
    return {
      ...this.present(shipment.rows[0], await this.settings.get(organizationId)),
      ...points.rows[0], checkpoints: checkpoints.rows, animals: animals.rows,
    };
  }
}
