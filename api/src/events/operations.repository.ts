import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { v5 as uuidv5 } from 'uuid';

import { MovementRace } from './events.repository';
import { Area, writesAt } from '../auth/access';
import { farmZone } from '../auth/farm-zone';
import { PG_POOL } from '../database/database.module';
import { EventEnvelopeDto, EventType } from './event.dto';
import { conditionOf, num, shipmentOf, str, strings } from './operation-rules';
import { departed, INVOICE, Loading, loading } from '../shipments/folder';

const CARCASS_NAMESPACE = '6f0f3c1e-5a52-4d0f-9a5e-2f6f3a9d7c11';

/** Consultas das regras e projeções dos fatos da operação (Doc 22). */
@Injectable()
export class OperationsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  private async exists(sql: string, params: unknown[]): Promise<boolean> {
    return ((await this.pool.query(sql, params)).rowCount ?? 0) > 0;
  }

  private async one<T>(sql: string, params: unknown[]): Promise<T | undefined> {
    return (await this.pool.query(sql, params)).rows[0] as T | undefined;
  }

  /** Só devolve animal que está em fazenda da organização. */
  animal(id: string, organizationId: string) {
    return this.one<{ sex: string; official_animal_id: string | null }>(
      `SELECT a.sex, a.official_animal_id
         FROM core.animal a
         JOIN read_model.animal_state s ON s.animal_id = a.id
         JOIN core.property p ON p.id = s.current_property_id
        WHERE a.id = $1 AND p.organization_id = $2`,
      [id, organizationId]);
  }

  state(id: string) {
    return this.one<{
      lifecycle_status: string; quarantined: boolean;
      withdrawal_until: Date | null; current_property_id: string | null;
    }>(
      `SELECT lifecycle_status, quarantined, withdrawal_until, current_property_id
         FROM read_model.animal_state WHERE animal_id = $1`, [id]);
  }

  /** Lida na fazenda e registra embarque, no dia do fato ou agora. */
  worksInField(actorId: string, organizationId: string, at: string) {
    return this.exists(
      `SELECT 1 FROM core.user_role_binding b CROSS JOIN (VALUES ($3::timestamptz), (now())) t(at)
        WHERE b.user_id = $1 AND b.organization_id = $2 AND b.role_code IN ('OPER', 'PROD', 'TECN')
          AND b.valid_from <= t.at AND (b.valid_to IS NULL OR b.valid_to > t.at)
          AND ${writesAt("'SHIPMENTS'", 't.at')}`,
      [actorId, organizationId, at]);
  }

  /** É a pessoa que dirige esta viagem, pelo cadastro de motoristas. */
  drives(shipmentId: string | undefined, actorId: string, organizationId: string) {
    return this.exists(
      `SELECT 1 FROM core.shipment s JOIN core.driver d ON d.id = s.driver_id
        WHERE s.id = $1 AND d.user_id = $2 AND d.organization_id = $3 AND d.active`,
      [shipmentId ?? null, actorId, organizationId]);
  }

  async productTarget(code: string) {
    return (await this.one<{ target: string | null }>(
      'SELECT target FROM core.vet_product WHERE code = $1', [code]))?.target;
  }

  paddockOf(id: string | undefined, propertyId: string) {
    return this.exists(
      'SELECT 1 FROM core.paddock WHERE id = $1 AND property_id = $2', [id ?? null, propertyId]);
  }

  officialTaken(number: string) {
    return this.exists('SELECT 1 FROM core.animal WHERE official_animal_id = $1', [number]);
  }

  hasReproduction(id: string) {
    return this.exists(
      `SELECT 1 FROM core.animal WHERE dam_id = $1
        UNION ALL SELECT 1 FROM read_model.reproduction_record WHERE animal_id = $1
        UNION ALL SELECT 1 FROM read_model.heat_observation WHERE animal_id = $1 LIMIT 1`, [id]);
  }

  weaned(id: string) {
    return this.exists('SELECT 1 FROM read_model.weaning WHERE animal_id = $1', [id]);
  }

  pendingExam(id: string, animalId: string, type: string) {
    return this.exists(
      `SELECT 1 FROM read_model.health_record h
        WHERE h.event_id = $1 AND h.animal_id = $2 AND h.exam_type = $3 AND h.exam_result = 'PENDING'
          AND NOT EXISTS (SELECT 1 FROM read_model.health_record r WHERE r.result_of = h.event_id)`,
      [id, animalId, type]);
  }

  shipment(id: string) {
    return this.one<{
      status: string; departed: boolean; origin_property_id: string;
      destination_property_id: string | null; destination_partner_id: string | null;
    }>(
      `SELECT status, dispatched_at IS NOT NULL AS departed, origin_property_id, destination_property_id, destination_partner_id
         FROM core.shipment WHERE id::text = $1`, [id]);
  }

  allInShipment(id: string, animalIds: string[]) {
    return this.exists(
      `SELECT 1 WHERE NOT EXISTS (
         SELECT 1 FROM unnest($2::text[]) up(id) WHERE NOT EXISTS (
           SELECT 1 FROM core.shipment_animal sa WHERE sa.shipment_id = $1 AND sa.animal_id::text = up.id))`,
      [id, animalIds]);
  }

  /** O que a pasta já tem, contado para os animais que o registro diz que saem. */
  async folder(id: string, animalIds: string[], at: string) {
    const row = (await this.one<{
      uf: string; guide: boolean; until: string | null; invoice: boolean; loading: Loading | null;
    }>(
      `SELECT p.uf, g.event_id IS NOT NULL AS guide, to_char(g.valid_until, 'YYYY-MM-DD') AS until,
              ${INVOICE} IS NOT NULL AS invoice, ${loading('$2::uuid[]')} AS loading
         FROM core.shipment s JOIN core.property p ON p.id = s.origin_property_id
         LEFT JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active
        WHERE s.id = $1`, [id, animalIds]))!;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: farmZone(row.uf) }).format(new Date(at));
    return { gta: row.guide && (!row.until || row.until >= day), invoice: row.invoice, loading: row.loading };
  }

  shipmentVisible(id: string, organizationId: string) {
    return this.exists(
      `SELECT 1 FROM core.shipment s
         JOIN core.property p ON p.id = s.origin_property_id
           OR (p.id = s.destination_property_id AND ${departed()})
        WHERE s.id = $1 AND p.organization_id = $2`, [id, organizationId]);
  }

  propertyActive(id: string) {
    // Cliente suspenso não teria quem recebesse.
    return this.exists(
      `SELECT 1 FROM core.property p JOIN core.organization o ON o.id = p.organization_id
        WHERE p.id = $1 AND p.active AND o.status = 'ACTIVE'`, [id]);
  }

  propertyOwned(id: string, organizationId: string) {
    return this.exists(
      'SELECT 1 FROM core.property WHERE id = $1 AND organization_id = $2', [id, organizationId]);
  }

  registryActive(table: 'partner' | 'vehicle' | 'driver', id: string, organizationId: string) {
    // Motorista juntado a outro vale pelo que ficou: o celular pode estar com a lista velha.
    const current = table === 'driver'
      ? `SELECT 1 FROM core.driver d JOIN core.driver k ON k.id = COALESCE(d.merged_into, d.id)
          WHERE d.id = $1 AND d.organization_id = $2 AND k.active`
      : `SELECT 1 FROM core.${table} WHERE id = $1 AND organization_id = $2 AND active`;
    return this.exists(current, [id, organizationId]);
  }

  document(id: string, organizationId: string) {
    return this.one<{ sha256: string }>(
      'SELECT sha256 FROM core.document WHERE id = $1 AND organization_id = $2', [id, organizationId]);
  }

  async gtaOwner(uf: string, series: string, number: string) {
    return (await this.one<{ shipment_id: string }>(
      `SELECT shipment_id FROM read_model.gta_record
        WHERE active AND uf = $1 AND series = $2 AND number = $3`, [uf, series, number]))?.shipment_id;
  }

  /** O animal saiu da organização para um parceiro de fora do sistema? */
  leftToPartner(animalId: string, organizationId: string) {
    return this.exists(
      `SELECT 1 FROM core.shipment_animal sa
         JOIN core.shipment s ON s.id = sa.shipment_id
         JOIN core.property p ON p.id = s.origin_property_id
         JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
        WHERE sa.animal_id = $1 AND sa.received AND s.destination_partner_id IS NOT NULL
          AND p.organization_id = $2 AND st.lifecycle_status = 'CLOSED'`, [animalId, organizationId]);
  }

  actorHasRole(actorId: string, organizationId: string, role: string, at: string, area: Area) {
    return this.exists(
      `SELECT 1 FROM core.user_role_binding b
        WHERE b.user_id = $1 AND b.organization_id = $2 AND b.role_code = $3
          AND (b.valid_to IS NULL OR b.valid_to > $4::timestamptz)
          AND ${writesAt('$5::text', 'GREATEST($4::timestamptz, b.valid_from)')}`,
      [actorId, organizationId, role, at, area]);
  }

  async carcassOf(animalId: string) {
    return (await this.one<{ id: string }>(
      'SELECT id FROM read_model.carcass WHERE animal_id = $1', [animalId]))?.id;
  }

  async carcassesOwned(ids: string[], organizationId: string) {
    const row = await this.one<{ n: number }>(
      `SELECT count(*)::int AS n FROM read_model.carcass
        WHERE id = ANY($1::uuid[]) AND organization_id = $2`, [ids, organizationId]);
    return row?.n ?? 0;
  }

  /**
   * Peso que entrou e que já saiu no grupo ligado a estas carcaças. Carcaça
   * dividida entre lotes puxa os outros lotes, senão o mesmo peso sairia duas vezes.
   */
  async massBalance(ids: string[]): Promise<{ input: number; output: number }> {
    const row = await this.one<{ input: number; output: number }>(
      `WITH RECURSIVE linked(id) AS (
         SELECT unnest($1::uuid[])
         UNION
         SELECT other.carcass_id FROM linked l
           JOIN read_model.cut_lot_carcass mine ON mine.carcass_id = l.id
           JOIN read_model.cut_lot_carcass other ON other.cut_lot_id = mine.cut_lot_id
       )
       SELECT COALESCE((SELECT sum(carcass_weight_kg) FROM read_model.carcass
                         WHERE id IN (SELECT id FROM linked)), 0)::float AS input,
              COALESCE((SELECT sum(output_weight_kg) FROM read_model.cut_lot
                         WHERE id IN (SELECT cut_lot_id FROM read_model.cut_lot_carcass
                                       WHERE carcass_id IN (SELECT id FROM linked))), 0)::float AS output`,
      [ids]);
    return row ?? { input: 0, output: 0 };
  }

  // ------------------------------------------------------------- projeções

  async apply(client: PoolClient, e: EventEnvelopeDto): Promise<void> {
    const p = e.payload;
    switch (e.eventType) {
      case EventType.CORRECT_REGISTRATION: {
        const next = p['correctedFields'] as Record<string, unknown>;
        await client.query('SELECT core.correct_animal($1,$2,$3,$4,$5)', [
          e.animalId, str(next['sex']) ?? null, str(next['breedCode']) ?? null,
          str(next['birthDate']) ?? null, str(next['officialAnimalId']) ?? null]);
        return;
      }

      case EventType.LINK_IDENTIFIER:
        if (str(p['officialNumber'])) {
          await client.query('SELECT core.correct_animal($1, NULL, NULL, NULL, $2)',
            [e.animalId, p['officialNumber']]);
        }
        return;

      case EventType.FIELD_NOTICE:
        await client.query(
          `INSERT INTO read_model.field_notice
             (event_id, property_id, kind, animal_id, paddock_id, note, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [e.eventId, e.propertyId, p['kind'], e.animalId ?? null, str(p['paddockId']) ?? null,
            str(p['note'])?.trim() || null, e.occurredAt]);
        return;

      case EventType.PADDOCK_COUNT:
        await client.query(
          `INSERT INTO read_model.paddock_count
             (event_id, property_id, paddock_id, counted, expected, result, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [e.eventId, e.propertyId, p['paddockId'], num(p['counted']), num(p['expected']) ?? null,
            p['result'], e.occurredAt]);
        return;

      case EventType.PADDOCK_ROUND:
        await client.query(
          `INSERT INTO read_model.paddock_round
             (event_id, property_id, paddock_id, water_ok, trough_ok, fence_ok, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [e.eventId, e.propertyId, p['paddockId'], p['water'] === 'GOOD', p['trough'] === 'GOOD',
            p['fence'] === 'GOOD', e.occurredAt]);
        return;

      case EventType.RAIN_READING:
        await client.query(
          `INSERT INTO read_model.rain_reading (event_id, property_id, mm, occurred_at)
           VALUES ($1,$2,$3,$4)`,
          [e.eventId, e.propertyId, num(p['mm']), e.occurredAt]);
        return;

      case EventType.HEAT_OBSERVED:
        await client.query(
          `INSERT INTO read_model.heat_observation (event_id, animal_id, sign, occurred_at)
           VALUES ($1,$2,$3,$4)`,
          [e.eventId, e.animalId, str(p['sign']) ?? null, e.occurredAt]);
        return;

      case EventType.WEANING:
        await client.query(
          `INSERT INTO read_model.weaning (event_id, animal_id, occurred_at) VALUES ($1,$2,$3)`,
          [e.eventId, e.animalId, e.occurredAt]);
        return;

      case EventType.SUPPLY_PLACED:
        await client.query(
          `INSERT INTO read_model.supply_placed
             (event_id, property_id, paddock_id, product, sacks, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [e.eventId, e.propertyId, p['paddockId'], p['product'], num(p['sacks']), e.occurredAt]);
        return;

      case EventType.TROUGH_READING:
        await client.query(
          `INSERT INTO read_model.trough_reading
             (event_id, property_id, paddock_id, score, meaning, adjust_pct, moment,
              offered_kg, note, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [e.eventId, e.propertyId, p['paddockId'], num(p['score']), str(p['meaning'])!.trim(),
            num(p['adjustPct']) ?? null, p['moment'], num(p['offeredKg']) ?? null,
            str(p['note'])?.trim() || null, e.occurredAt]);
        return;

      case EventType.BREEDING:
      case EventType.INSEMINATION:
      case EventType.PREGNANCY_CHECK:
      case EventType.CALVING:
        await client.query(
          `INSERT INTO read_model.reproduction_record
             (event_id, animal_id, event_type, sire_ref, result, expected_calving, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7)`,
          [e.eventId, e.animalId, e.eventType,
            str(p['sireAnimalId']) ?? str(p['sireRef']) ?? str(p['semenRef']) ?? null,
            str(p['result']) ?? null, str(p['expectedCalving']) ?? null, e.occurredAt]);
        return;

      case EventType.EXAM:
      case EventType.DIAGNOSIS:
        await client.query(
          `UPDATE read_model.health_record
              SET exam_type = $2, exam_result = $3, condition = $4, result_of = $5
            WHERE event_id = $1`,
          [e.eventId, str(p['examType']) ?? null, str(p['result']) ?? null,
            conditionOf(e) ?? null, str(p['resultOf']) ?? null]);
        return;

      case EventType.DIET_CHANGE:
        await client.query(
          `UPDATE read_model.animal_state SET current_diet = $2, updated_at = now()
            WHERE animal_id = $1`, [e.animalId, str(p['diet'])]);
        return;

      case EventType.BODY_SCORE:
        await client.query(
          `UPDATE read_model.animal_state
              SET body_score = $2, body_score_at = $3, updated_at = now()
            WHERE animal_id = $1 AND (body_score_at IS NULL OR body_score_at <= $3)`,
          [e.animalId, num(p['score']), e.occurredAt]);
        return;

      case EventType.SHIPMENT_CANCELLED: {
        const id = shipmentOf(e);
        const cancelled = await client.query(
          `UPDATE core.shipment SET status = 'CANCELLED', cancelled_at = $2, cancel_reason = $3
            WHERE id = $1 AND status = 'DISPATCHED'`, [id, e.occurredAt, str(p['reason'])]);
        if (!cancelled.rowCount) throw new MovementRace();
        await client.query(
          `UPDATE read_model.animal_state s
              SET lifecycle_status = CASE WHEN s.quarantined THEN 'QUARANTINED' ELSE 'ACTIVE' END,
                  updated_at = now()
             FROM core.shipment_animal sa
            WHERE sa.shipment_id = $1 AND sa.animal_id = s.animal_id
              AND s.lifecycle_status = 'IN_TRANSIT' AND s.current_property_id = $2`,
          [id, e.propertyId]);
        // A guia volta a valer para o embarque que substituir este.
        await client.query(
          'UPDATE read_model.gta_record SET active = false WHERE shipment_id = $1', [id]);
        return;
      }

      case EventType.SHIPMENT_CHECKPOINT:
        await client.query(
          `INSERT INTO read_model.shipment_checkpoint
             (event_id, shipment_id, kind, place, note, lat, lon, occurred_at,
              loaded_count, expected_count, reason)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [e.eventId, shipmentOf(e), str(p['kind']), str(p['place'])!.trim(), str(p['note']) ?? null,
            num(p['lat']) ?? null, num(p['lon']) ?? null, e.occurredAt,
            ...(p['kind'] === 'LOADED' ? [num(p['loadedCount']), num(p['expectedCount'])] : [null, null]),
            str(p['reason']) ?? null]);
        return;

      case EventType.SHIPMENT_DISPATCHED:
        await client.query(
          // O destino é sempre o do registro; o resto que ele não disse fica o da pasta.
          `UPDATE core.shipment s
              SET destination_partner_id = $2, carrier_partner_id = COALESCE($3, s.carrier_partner_id),
                  driver_id = COALESCE((SELECT COALESCE(d.merged_into, d.id) FROM core.driver d WHERE d.id = $5),
                                       s.driver_id), route_note = COALESCE($6, s.route_note),
                  vehicle_id = CASE WHEN $7::text IS NULL THEN COALESCE($4, s.vehicle_id) ELSE $4 END,
                  vehicle_plate = COALESCE($7, (SELECT plate FROM core.vehicle WHERE id = $4), s.vehicle_plate)
            WHERE s.id = $1`,
          [shipmentOf(e), str(p['destinationPartnerId']) ?? null, str(p['carrierPartnerId']) ?? null,
            str(p['vehicleId']) ?? null, str(p['driverId']) ?? null, str(p['routeNote']) ?? null,
            str(p['vehiclePlate']) ?? null]);
        // A guia da pasta tem validade e arquivo que o registro da saída não repete.
        if (str(p['gtaNumber']) && str(p['gtaUf']) && !(await this.completeGta(client, e))) {
          await this.applyGta(client, e);
        }
        return;

      case EventType.GTA_REGISTERED:
        await this.applyGta(client, e);
        return;

      case EventType.DOCUMENT_ATTACHED:
        await client.query(
          `INSERT INTO read_model.document_link
             (event_id, document_id, subject_type, subject_id, occurred_at)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (document_id, subject_type, subject_id) DO NOTHING`,
          [e.eventId, p['documentId'], p['subjectType'], p['subjectId'], e.occurredAt]);
        return;

      case EventType.CARCASS_CREATED:
        await client.query(
          `INSERT INTO read_model.carcass
             (id, event_id, animal_id, organization_id, carcass_weight_kg,
              typification, inspection_code, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          // Id tirado do evento: refazer a projeção dá a mesma carcaça (R42).
          [uuidv5(e.eventId, CARCASS_NAMESPACE), e.eventId, e.animalId, e.organizationId,
            num(p['carcassWeightKg']), str(p['typification']) ?? null,
            str(p['inspectionCode']) ?? null, e.occurredAt]);
        return;

      case EventType.CUT_LOT_CREATED: {
        const id = uuidv5(e.eventId, CARCASS_NAMESPACE);
        await client.query(
          `INSERT INTO read_model.cut_lot
             (id, event_id, organization_id, property_id, cut_name, output_weight_kg,
              packaging_date, expiry_date, public_code, occurred_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, e.eventId, e.organizationId, e.propertyId ?? null, str(p['cutName'])!.trim(),
            num(p['outputWeightKg']), p['packagingDate'], str(p['expiryDate']) ?? null,
            publicCode(e.eventId), e.occurredAt]);
        await client.query(
          `INSERT INTO read_model.cut_lot_carcass (cut_lot_id, carcass_id)
           SELECT DISTINCT $1::uuid, unnest($2::uuid[])`, [id, strings(p['carcassIds'])]);
        return;
      }

      default:
    }
  }

  /** A mesma guia que a pasta já tinha: só acrescenta o que faltava nela. */
  private async completeGta(client: PoolClient, e: EventEnvelopeDto) {
    const p = e.payload;
    const { rowCount } = await client.query(
      `UPDATE read_model.gta_record
          SET issued_on = COALESCE($5, issued_on), valid_until = COALESCE($6, valid_until),
              animal_count = COALESCE($7, animal_count), document_id = COALESCE($8, document_id)
        WHERE shipment_id = $1 AND active AND number = $2 AND uf = $3 AND series = COALESCE($4, series)`,
      [shipmentOf(e), p['gtaNumber'], p['gtaUf'], str(p['gtaSeries']) ?? null, str(p['issuedOn']) ?? null,
        str(p['validUntil']) ?? null, num(p['animalCount']) ?? null, str(p['documentId']) ?? null]);
    return !!rowCount;
  }

  private async applyGta(client: PoolClient, e: EventEnvelopeDto) {
    const id = shipmentOf(e);
    await client.query(
      'UPDATE read_model.gta_record SET active = false WHERE shipment_id = $1 AND active', [id]);
    await client.query(
      `INSERT INTO read_model.gta_record
         (event_id, shipment_id, number, series, uf, issued_on, valid_until,
          animal_count, document_id, occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [e.eventId, id, str(e.payload['gtaNumber']), str(e.payload['gtaSeries']) ?? '',
        str(e.payload['gtaUf']), str(e.payload['issuedOn']) ?? null,
        str(e.payload['validUntil']) ?? null, num(e.payload['animalCount']) ?? null,
        str(e.payload['documentId']) ?? null, e.occurredAt]);
  }
}

/**
 * Código do QR (R39). Vem do hash do eventId, que nunca é público: não dá para
 * adivinhar o próximo, e refazer a projeção devolve o mesmo código impresso.
 */
export function publicCode(eventId: string): string {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  return [...createHash('sha256').update(`cut-lot:${eventId}`).digest()]
    .slice(0, 16).map((byte) => alphabet[byte % 32]).join('');
}
