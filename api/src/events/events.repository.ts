import { Inject, Injectable } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { conflictInFarms, sameContent } from '../auth/farm-scope';
import { Area, writesAt } from '../auth/access';
import { closes, conflictsHidden, hiddenFor, PlanView } from '../plans/plan';
import { PG_POOL } from '../database/database.module';
import { EventEnvelopeDto, EventVerdict } from './event.dto';
import { KEEP_DAYS } from '../tracking/tracking.service';

export type DeviceRow = {
  id: string;
  status: string;
  public_key: string | null;
  organization_id: string;
  last_sequence: string;
};

export type StoredVerdict = EventVerdict & { conflictId?: string };

/** Outra correção do mesmo evento venceu a corrida. */
export class CorrectionRace extends Error {}

/** Embarque, chegada ou cancelamento perdeu a corrida para outro registro. */
export class MovementRace extends Error {}

/** Fazenda em que a pessoa registra, e quando. Sem datas = sempre. */
export type RecordingFarm = { id: string; from: Date | null; to: Date | null };

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class EventsRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  withTransaction<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    return this.pool.connect().then(async (client) => {
      try {
        await client.query('BEGIN');
        const out = await fn(client);
        await client.query('COMMIT');
        return out;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    });
  }

  async findDevice(deviceId: string): Promise<DeviceRow | undefined> {
    const { rows } = await this.pool.query<DeviceRow>(
      `SELECT id, status, public_key, organization_id, last_sequence
         FROM core.device WHERE id = $1`,
      [deviceId],
    );
    return rows[0];
  }

  /** R23: veredicto já emitido para este eventId, se houver. */
  async findVerdict(eventId: string): Promise<StoredVerdict | undefined> {
    const { rows } = await this.pool.query(
      `SELECT event_id, status, code, detail, conflict_id
         FROM core.ingestion_verdict WHERE event_id = $1`,
      [eventId],
    );
    const r = rows[0];
    if (!r) return undefined;
    return {
      eventId: r.event_id,
      status: r.status,
      code: r.code ?? undefined,
      detail: r.detail ?? undefined,
      conflictId: r.conflict_id ?? undefined,
    };
  }

  /** R22: dono atual de um (deviceId, deviceSequence). */
  async findEventIdBySequence(
    deviceId: string,
    sequence: number,
  ): Promise<string | undefined> {
    const { rows } = await this.pool.query(
      `SELECT event_id FROM core.ingestion_verdict
        WHERE device_id = $1 AND device_sequence = $2 AND status = 'ACCEPTED'`,
      [deviceId, sequence],
    );
    return rows[0]?.event_id;
  }

  async saveVerdict(
    client: PoolClient,
    e: EventEnvelopeDto,
    v: StoredVerdict,
  ): Promise<void> {
    await client.query(
      `INSERT INTO core.ingestion_verdict
         (event_id, status, code, detail, device_id, device_sequence, conflict_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        e.eventId,
        v.status,
        v.code ?? null,
        v.detail ?? null,
        e.deviceId,
        e.deviceSequence,
        v.conflictId ?? null,
      ],
    );
  }

  /**
   * Fato novo só sobre animal que está em propriedade da organização (Doc 7) e,
   * para quem tem fazendas marcadas, numa delas.
   */
  async animalWritable(
    animalId: string, organizationId: string, farms: string[] | undefined,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM core.animal a
         LEFT JOIN read_model.animal_state s ON s.animal_id = a.id
         LEFT JOIN core.property p ON p.id = s.current_property_id
        WHERE a.id = $1 AND (p.id IS NULL OR (p.organization_id = $2
              AND ($3::text[] IS NULL OR p.id::text = ANY($3::text[]))))`,
      [animalId, organizationId, farms ?? null],
    );
    return (rowCount ?? 0) > 0;
  }

  async animalExists(animalId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM core.animal WHERE id = $1`,
      [animalId],
    );
    return rowCount === 1;
  }

  /**
   * A fazenda está desativada, e já estava em `at`? Sem `at` (site), basta
   * estar agora. A hora da desativação é a do diário.
   */
  async farmClosed(propertyId: string, at: string | null): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT $2::timestamptz IS NULL OR $2::timestamptz >= COALESCE((
                SELECT max(a.at) FROM core.audit_log a
                 WHERE a.organization_id = p.organization_id AND a.action = 'PROPERTY_UPDATED'
                   AND a.target_id = p.id::text AND a.detail->>'active' = 'false'), '-infinity') AS closed
         FROM core.property p WHERE p.id::text = $1 AND NOT p.active`,
      [propertyId, at]);
    return rows[0]?.closed === true;
  }

  /** O registro termina algo que já estava em andamento? */
  finishes(e: EventEnvelopeDto): Promise<boolean> {
    return closes(this.pool, e.organizationId, e.eventType, e.payload, e.subjectId);
  }

  /** Animal que esta propriedade esperava e não chegou no embarque (R16). */
  async missingOnArrival(animalId: string, propertyId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM core.shipment_animal sa
         JOIN core.shipment s ON s.id = sa.shipment_id
         JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
        WHERE sa.animal_id = $1 AND sa.discrepancy = 'MISSING'
          -- parceiro não lança entrada: o que não chegou volta para a origem
          AND (s.destination_property_id = $2
               OR (s.destination_partner_id IS NOT NULL AND s.origin_property_id = $2))
          AND st.lifecycle_status = 'IN_TRANSIT'
          -- ainda é de quem o embarcou, e nesta viagem: revendido, não volta
          AND st.current_property_id = s.origin_property_id
          AND NOT EXISTS (
            SELECT 1 FROM core.shipment_animal la JOIN core.shipment l ON l.id = la.shipment_id
             WHERE la.animal_id = sa.animal_id AND la.discrepancy IS DISTINCT FROM 'EXCESS'
               AND l.status <> 'CANCELLED' AND l.dispatched_at > s.dispatched_at)
        LIMIT 1`,
      [animalId, propertyId],
    );
    return (rowCount ?? 0) > 0;
  }

  /** O animal está num embarque que ainda não chegou? */
  async inOpenShipment(animalId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM core.shipment_animal sa
         JOIN core.shipment s ON s.id = sa.shipment_id
        WHERE sa.animal_id = $1 AND s.status = 'DISPATCHED' LIMIT 1`,
      [animalId],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Estado derivado do animal, para as regras R13/R14/R18. */
  async animalState(animalId: string): Promise<
    | {
        lifecycle_status: string;
        quarantined: boolean;
        withdrawal_until: Date | null;
        last_weight_kg: string | null;
        last_weight_at: Date | null;
        current_property_id: string | null;
      }
    | undefined
  > {
    const { rows } = await this.pool.query(
      `SELECT lifecycle_status, quarantined, withdrawal_until,
              last_weight_kg, last_weight_at, current_property_id
         FROM read_model.animal_state WHERE animal_id = $1`,
      [animalId],
    );
    return rows[0];
  }

  async animalHoldingOfficial(officialId: string): Promise<string | undefined> {
    const { rows } = await this.pool.query(
      `SELECT id FROM core.animal WHERE official_animal_id = $1`,
      [officialId],
    );
    return rows[0]?.id;
  }

  /** R3: animal que detém este RFID ativo, se houver. */
  async animalHoldingRfid(
    rfid: string,
  ): Promise<{ id: string; organizationId: string | null } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT i.animal_id AS id, p.organization_id AS "organizationId"
         FROM core.animal_identifier i
         LEFT JOIN read_model.animal_state s ON s.animal_id = i.animal_id
         LEFT JOIN core.property p ON p.id = s.current_property_id
        WHERE i.rfid_code = $1 AND i.active AND i.identifier_type IN ('RFID', 'RFID_SECONDARY')`,
      [rfid],
    );
    return rows[0];
  }

  async vetProduct(code: string, organizationId: string): Promise<{
    code: string;
    withdrawal_slaughter_days: number;
    active: boolean;
  } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT code, withdrawal_slaughter_days, active
         FROM core.vet_product
        WHERE code = $1 AND (organization_id IS NULL OR organization_id = $2)`,
      [code, organizationId],
    );
    return rows[0];
  }

  async paddock(id: string): Promise<{ id: string; property_id: string } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT id, property_id FROM core.paddock WHERE id = $1 AND active`,
      [id],
    );
    return rows[0];
  }

  async shipmentState(shipmentId: string): Promise<{
    id: string;
    status: string;
    departed: boolean;
    origin_property_id: string;
    destination_property_id: string | null;
    destination_partner_id: string | null;
    animal_ids: string[];
  } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT s.id, s.status, s.dispatched_at IS NOT NULL AS departed,
              s.origin_property_id, s.destination_property_id, s.destination_partner_id,
              COALESCE(array_agg(sa.animal_id) FILTER (WHERE sa.animal_id IS NOT NULL), '{}') AS animal_ids
         FROM core.shipment s
         LEFT JOIN core.shipment_animal sa ON sa.shipment_id = s.id
        WHERE s.id = $1
        GROUP BY s.id`,
      [shipmentId],
    );
    return rows[0];
  }

  async actorHasRole(
    actorId: string,
    organizationId: string,
    roles: string[],
    occurredAt: string,
    /** Onde o fato se registra: papel próprio pode só deixar ver. */
    area: Area,
  ): Promise<boolean> {
    const { rows } = await this.pool.query(
      `SELECT 1
         FROM core.user_role_binding b
        WHERE b.user_id = $1
          AND b.organization_id = $2
          AND b.role_code = ANY($3::text[])
          AND b.valid_from <= $4::timestamptz
          AND (b.valid_to IS NULL OR b.valid_to > $4::timestamptz)
          AND ${writesAt('$5::text', '$4::timestamptz')}
        LIMIT 1`,
      [actorId, organizationId, roles, occurredAt, area],
    );
    return rows.length > 0;
  }

  async identifier(id: string, animalId: string): Promise<{ id: string } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT id FROM core.animal_identifier
        WHERE id = $1 AND animal_id = $2 AND active`,
      [id, animalId],
    );
    return rows[0];
  }

  async markOutsidePlan(client: PoolClient, e: EventEnvelopeDto, resource: string): Promise<void> {
    await client.query(
      `INSERT INTO core.plan_outside (event_id, organization_id, resource) VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`, [e.eventId, e.organizationId, resource]);
  }

  async insertEvent(
    client: PoolClient,
    e: EventEnvelopeDto,
    opts: { clockSkewMs?: number; timeSuspect: boolean },
  ): Promise<void> {
    await client.query(
      `INSERT INTO core.event
         (id, schema_version, event_type, subject_type, animal_id, subject_id,
          occurred_at, recorded_at, organization_id, actor_id, device_id,
          device_sequence, app_version, property_id, payload_hash, signature,
          source_system, correction_of, sync_status, clock_skew_ms, time_suspect)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,
               'PENDING_BLOCKCHAIN',$19,$20)`,
      [
        e.eventId,
        e.schemaVersion,
        e.eventType,
        e.subjectType,
        e.animalId ?? (e.eventType === 'REGISTER_ANIMAL' ? e.subjectId : null),
        e.subjectId,
        e.occurredAt,
        e.recordedAt,
        e.organizationId,
        e.actorId,
        e.deviceId,
        e.deviceSequence,
        e.appVersion,
        e.propertyId ?? null,
        e.payloadHash,
        e.signature,
        e.sourceSystem,
        e.correctionOf ?? null,
        opts.clockSkewMs ?? null,
        opts.timeSuspect,
      ],
    );

    await client.query(
      `INSERT INTO core.event_payload (event_id, schema_version, canonical_json)
       VALUES ($1,$2,$3)`,
      [e.eventId, e.schemaVersion, JSON.stringify(e.payload)],
    );

    // Toda escrita aceita nasce com âncora pendente (Doc 8 §5).
    await client.query(
      `INSERT INTO core.blockchain_anchor
         (id, subject_type, subject_id, payload_hash, channel, chaincode_fn, status)
       VALUES (gen_random_uuid(), 'EVENT', $1, $2, 'traceagro-main', $3, 'PENDING')`,
      [e.eventId, e.payloadHash, chaincodeFnFor(e.eventType)],
    );

    await client.query(
      `UPDATE core.device SET last_sequence = GREATEST(last_sequence, $2)
        WHERE id = $1`,
      [e.deviceId, e.deviceSequence],
    );
  }

  async insertAnimal(client: PoolClient, e: EventEnvelopeDto): Promise<void> {
    const birthType = str(e.payload['birthType']) ?? 'IMPORTED_RECORD';
    const sex = str(e.payload['sex']);
    if (!sex) throw new Error('REGISTER_ANIMAL sem sexo');
    const birthDate = str(e.payload['birthDate']) ?? null;
    const animalId = e.animalId ?? e.subjectId;

    await client.query(
      `INSERT INTO core.animal
         (id, official_animal_id, species_code, breed_code, sex, birth_date,
          birth_type, dam_id, sire_ref)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        animalId,
        str(e.payload['officialAnimalId']) ?? null,
        str(e.payload['speciesCode']) ?? 'BOVINE',
        str(e.payload['breedCode']) ?? null,
        sex,
        birthDate,
        birthType,
        str(e.payload['damId']) ?? null,
        str(e.payload['sireRef']) ?? null,
      ],
    );

    await client.query(
      `INSERT INTO read_model.animal_state
         (animal_id, current_property_id, current_herd_lot, event_count, updated_at)
       VALUES ($1,$2,$3,1,now())`,
      [animalId, e.propertyId ?? null, str(e.payload['herdLot']) ?? null],
    );

    const identifiers = Array.isArray(e.payload['initialIdentifiers'])
      ? (e.payload['initialIdentifiers'] as unknown[])
      : [];
    for (const raw of identifiers) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const type = str(item['type']);
      if (!type) continue;
      await client.query(
        `INSERT INTO core.animal_identifier
           (id, animal_id, identifier_type, rfid_code, visual_tag_number,
            official_number, active, linked_at, link_event_id)
         VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,true,$6,$7)`,
        [
          animalId,
          type,
          str(item['rfidCode']) ?? null,
          str(item['visualTagNumber']) ?? null,
          str(item['officialNumber']) ?? null,
          e.occurredAt,
          e.eventId,
        ],
      );
    }
  }

  async insertConflict(
    client: PoolClient,
    e: EventEnvelopeDto,
    conflictType: string,
    detail: Record<string, unknown>,
    syncJobId?: string,
  ): Promise<string> {
    const { rows } = await client.query(
      `INSERT INTO core.sync_conflict
         (id, sync_job_id, event_id, conflict_type, detail)
       VALUES (gen_random_uuid(), $1, $2, $3, $4)
       RETURNING id`,
      [syncJobId ?? null, e.eventId, conflictType, JSON.stringify(detail)],
    );
    return rows[0].id;
  }

  /**
   * Pendências com quem, quando e de qual aparelho. Registro antigo não guardava
   * pessoa nem hora: vem vazio, e o dono do aparelho não vira autor.
   */
  async conflicts(
    user: AuthPrincipal, status: 'open' | 'resolved' | 'all', id?: string,
  ): Promise<Record<string, unknown>[]> {
    const { rows } = await this.pool.query(
      // Posição de aviso de viagem recusado também não fica à vista depois do prazo.
      `SELECT c.id, c.event_id, c.conflict_type,
              CASE WHEN c.detail->>'eventType' = 'SHIPMENT_CHECKPOINT'
                    AND c.created_at < now() - make_interval(days => ${KEEP_DAYS})
                   THEN c.detail #- '{payload,lat}' #- '{payload,lon}' ELSE c.detail END AS detail,
              c.created_at, v.code,
              c.resolution_status AS status, c.resolved_at AS "resolvedAt",
              c.resolution_note AS note, r.name AS "resolvedByName",
              d.id AS "deviceId", d.label AS "deviceLabel", d.model AS "deviceModel", d.kind AS "deviceKind",
              a.name AS "actorName", p.name AS "propertyName", tag.visual_tag_number AS "visualTagNumber",
              ${sameContent('c')} AS "sameKey"
         FROM core.sync_conflict c
         JOIN core.ingestion_verdict v ON v.event_id = c.event_id
         JOIN core.device d ON d.id = v.device_id
         LEFT JOIN core.app_user a ON a.id::text = c.detail->>'actorId' AND a.organization_id = d.organization_id
         LEFT JOIN core.app_user r ON r.id = c.resolved_by AND r.organization_id = d.organization_id
         LEFT JOIN core.property p ON p.id::text = c.detail->>'propertyId' AND p.organization_id = d.organization_id
         -- o brinco só de animal que esta organização já registrou
         LEFT JOIN core.animal_identifier tag
           ON tag.animal_id::text = c.detail->>'animalId' AND tag.active AND tag.identifier_type = 'VISUAL'
          AND EXISTS (SELECT 1 FROM core.event o
                       WHERE o.animal_id = tag.animal_id AND o.organization_id = d.organization_id
                         AND ($2::uuid[] IS NULL OR o.property_id = ANY($2::uuid[])))
        WHERE d.organization_id = $1
          AND ${conflictInFarms('$2', '$3')}
          -- o conteúdo recusado também é da área que a pessoa não vê
          AND NOT COALESCE(c.detail->>'eventType' = ANY($4::text[]), false)
          AND ($5 = 'all' OR (c.resolution_status = 'OPEN') = ($5 = 'open'))
          AND ($6::uuid IS NULL OR c.id = $6)
        ORDER BY c.created_at DESC
        LIMIT 2000`,
      [user.organizationId, user.propertyIds, user.actorId, conflictsHidden(user), status, id ?? null],
    );
    // De área que a administração não vê sai o mínimo: nada do que foi anotado.
    const hidden = hiddenFor(user);
    return rows.map((row) => {
      const detail = row.detail as Record<string, unknown>;
      if (!hidden.includes(String(detail.eventType))) return row;
      return {
        ...row,
        restricted: true,
        visualTagNumber: null,
        sameKey: row.id,
        detail: { eventType: detail.eventType, occurredAt: detail.occurredAt },
      };
    });
  }

  /** Como está hoje o que o registro recusado citou, só do que a pessoa alcança. */
  async conflictSystem(user: AuthPrincipal, detail: Record<string, any>) {
    const payload = (detail.payload ?? {}) as Record<string, any>;
    const animalId = typeof detail.animalId === 'string' ? detail.animalId : null;
    const mine = animalId && UUID_TEXT.test(animalId) &&
      await this.animalInOrganization(animalId, user.organizationId, user.propertyIds);
    const animal = mine ? (await this.pool.query(
      `SELECT v.visual_tag_number AS "visualTagNumber", s.lifecycle_status AS status,
              p.name AS "propertyName", k.name AS "paddockName", s.current_herd_lot AS "herdLot",
              s.last_weight_kg::float AS "lastWeightKg", s.last_weight_at AS "lastWeightAt",
              s.quarantined, s.withdrawal_until AS "withdrawalUntil"
         FROM read_model.animal_state s
         LEFT JOIN core.property p ON p.id = s.current_property_id AND p.organization_id = $2
         LEFT JOIN core.paddock k ON k.id = s.current_paddock_id AND k.property_id = p.id
         LEFT JOIN core.animal_identifier v
           ON v.animal_id = s.animal_id AND v.active AND v.identifier_type = 'VISUAL'
        WHERE s.animal_id = $1`, [animalId, user.organizationId])).rows[0] ?? null : null;

    // Quem está usando agora o número que o registro tentou usar.
    const chips = [payload, payload.newIdentifier, ...(Array.isArray(payload.initialIdentifiers) ? payload.initialIdentifiers : [])]
      .flatMap((item: any) => [item?.rfidCode, item?.secondaryRfidCode])
      .filter((value): value is string => typeof value === 'string' && value.length > 0);
    const official = payload.officialNumber ?? payload.officialAnimalId;
    let holder: { animalId: string | null; visualTagNumber: string | null } | null = null;
    if (chips.length || typeof official === 'string') {
      const found = (await this.pool.query<{ id: string }>(
        `SELECT a.id FROM core.animal a
           LEFT JOIN core.animal_identifier i ON i.animal_id = a.id AND i.active
          WHERE (i.rfid_code = ANY($1::text[]) OR a.official_animal_id = $2)
            AND a.id::text IS DISTINCT FROM $3 LIMIT 1`,
        [chips, typeof official === 'string' ? official : null, animalId])).rows[0];
      if (found) {
        const own = await this.animalInOrganization(found.id, user.organizationId, user.propertyIds);
        holder = {
          animalId: own ? found.id : null,
          visualTagNumber: own ? (await this.pool.query(
            `SELECT visual_tag_number AS n FROM core.animal_identifier
              WHERE animal_id = $1 AND active AND identifier_type = 'VISUAL'`, [found.id])).rows[0]?.n ?? null : null,
        };
      }
    }

    const shipmentId = payload.shipmentId;
    const shipment = typeof shipmentId === 'string' && UUID_TEXT.test(shipmentId) ? (await this.pool.query(
      `SELECT s.id, s.status, s.dispatched_at AS "dispatchedAt", s.received_at AS "receivedAt"
         FROM core.shipment s JOIN core.property p ON p.id = s.origin_property_id
        WHERE s.id = $1 AND p.organization_id = $2
          AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[]) OR s.destination_property_id = ANY($3::uuid[]))`,
      [shipmentId, user.organizationId, user.propertyIds])).rows[0] ?? null : null;

    return { animal, holder, shipment };
  }

  /**
   * Sem fazenda marcada, todas da organização. Com marca, também as que já
   * saíram do acesso, com a data: a fila offline pode trazer registro de quando
   * valia (R28), e só de quando valia.
   */
  async recordingProperties(
    user: { actorId: string; organizationId: string; propertyIds: string[] | null },
  ): Promise<RecordingFarm[]> {
    const { rows } = await this.pool.query(
      user.propertyIds === null
        ? `SELECT id, NULL AS "from", NULL AS "to" FROM core.property
            WHERE organization_id = $2 AND $1::uuid IS NOT NULL`
        : `SELECT b.property_id AS id, b.valid_from AS "from", b.valid_to AS "to"
             FROM core.user_property_binding b
            WHERE b.user_id = $1 AND b.organization_id = $2`,
      [user.actorId, user.organizationId],
    );
    return rows;
  }

  /** Animal hoje em propriedade da organização, ou com evento dela na história. */
  async animalInOrganization(
    animalId: string, organizationId: string, propertyIds: string[] | null,
  ): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `SELECT 1
         FROM read_model.animal_state s
         JOIN core.property p ON p.id = s.current_property_id
        WHERE s.animal_id = $1 AND p.organization_id = $2
          AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[]))
       UNION ALL
       SELECT 1 FROM core.event
        WHERE animal_id = $1 AND organization_id = $2
          AND ($3::uuid[] IS NULL OR property_id = ANY($3::uuid[]))
        LIMIT 1`,
      [animalId, organizationId, propertyIds],
    );
    return (rowCount ?? 0) > 0;
  }

  async correctionTarget(eventId: string, organizationId: string): Promise<{
    animalId: string | null;
    actorId: string;
    corrected: boolean;
    isWeighing: boolean;
  } | undefined> {
    const { rows } = await this.pool.query(
      `SELECT e.animal_id AS "animalId", e.actor_id AS "actorId", e.corrected,
              (w.event_id IS NOT NULL) AS "isWeighing"
         FROM core.event e
         LEFT JOIN read_model.weight_record w ON w.event_id = e.id
        WHERE e.id = $1 AND e.organization_id = $2`,
      [eventId, organizationId],
    );
    return rows[0];
  }

  async weights(animalId: string, organizationId: string, past: boolean): Promise<unknown[]> {
    const { rows } = await this.pool.query(
      `SELECT w.event_id AS "eventId", w.weight_kg AS "weightKg",
              w.weight_source AS "weightSource", w.occurred_at AS "occurredAt", w.valid
         FROM read_model.weight_record w
        WHERE w.animal_id = $1 AND (NOT $3::boolean OR EXISTS (
                SELECT 1 FROM core.event e WHERE e.id = w.event_id AND e.organization_id = $2))
        ORDER BY w.occurred_at`,
      [animalId, organizationId, past],
    );
    return rows;
  }

  async createSyncJob(
    deviceId: string,
    eventCount: number,
    clockSkewMs?: number,
  ): Promise<string> {
    const { rows } = await this.pool.query(
      `INSERT INTO core.sync_job
         (id, device_id, direction, event_count, clock_skew_ms, status)
       VALUES (gen_random_uuid(), $1, 'PUSH', $2, $3, 'PROCESSING')
       RETURNING id`,
      [deviceId, eventCount, clockSkewMs ?? null],
    );
    return rows[0].id;
  }

  async closeSyncJob(
    id: string,
    counts: { accepted: number; rejected: number; conflicts: number },
  ): Promise<void> {
    await this.pool.query(
      `UPDATE core.sync_job
          SET accepted_count = $2::int, rejected_count = $3::int,
              conflict_count = $4::int,
              status = CASE WHEN $3::int + $4::int = 0
                            THEN 'COMPLETED' ELSE 'PARTIAL' END,
              finished_at = now()
        WHERE id = $1`,
      [id, counts.accepted, counts.rejected, counts.conflicts],
    );
  }

  // ------------------------------------------------------------- projeções

  async applyWeighing(
    client: PoolClient,
    e: EventEnvelopeDto,
    weightKg: number,
    source: string,
  ): Promise<void> {
    await client.query(
      `INSERT INTO read_model.weight_record
         (event_id, animal_id, weight_kg, weight_source, occurred_at)
       VALUES ($1,$2,$3,$4,$5)`,
      [e.eventId, e.animalId, weightKg, source, e.occurredAt],
    );

    // R9/R11: peso atual e GMD derivam das pesagens válidas, calculados aqui
    // e não informados pelo cliente.
    await client.query(
      `WITH valid AS (
         SELECT weight_kg, occurred_at
           FROM read_model.weight_record
          WHERE animal_id = $1 AND valid
          ORDER BY occurred_at DESC
          LIMIT 2
       ), latest AS (SELECT * FROM valid LIMIT 1),
          prev AS (SELECT * FROM valid OFFSET 1 LIMIT 1)
       INSERT INTO read_model.animal_state
         (animal_id, last_weight_kg, last_weight_at, gmd_kg_day, event_count,
          updated_at)
       SELECT $1, latest.weight_kg, latest.occurred_at,
              CASE
                -- GMD só tem significado entre pesagens separadas por pelo
                -- menos um dia. Duas pesagens no mesmo dia (repetição no brete,
                -- conferência) não produzem ganho médio diário: mantém o
                -- anterior em vez de inventar um número.
                WHEN prev.occurred_at IS NULL THEN NULL
                WHEN EXTRACT(EPOCH FROM (latest.occurred_at - prev.occurred_at))
                     < 86400 THEN NULL
                ELSE ROUND(((latest.weight_kg - prev.weight_kg) /
                     (EXTRACT(EPOCH FROM (latest.occurred_at - prev.occurred_at))
                      / 86400.0))::numeric, 3)
              END,
              1, now()
         FROM latest LEFT JOIN prev ON true
       ON CONFLICT (animal_id) DO UPDATE
         SET last_weight_kg = EXCLUDED.last_weight_kg,
             last_weight_at = EXCLUDED.last_weight_at,
             gmd_kg_day     = COALESCE(EXCLUDED.gmd_kg_day,
                                       read_model.animal_state.gmd_kg_day),
             event_count    = read_model.animal_state.event_count + 1,
             updated_at     = now()`,
      [e.animalId],
    );
  }

  /**
   * Correção de pesagem: o registro errado deixa de valer, o corrigido entra
   * com a data em que o animal foi de fato pesado, e peso atual/GMD são
   * recalculados do zero — o GMD antigo pode ter vindo do peso errado.
   */
  async applyWeighingCorrection(
    client: PoolClient,
    e: EventEnvelopeDto,
    weightKg: number,
  ): Promise<void> {
    const replaced = await client.query(
      `WITH old AS (
         UPDATE read_model.weight_record SET valid = false
          WHERE event_id = $2 AND valid RETURNING animal_id, weight_source, occurred_at
       )
       INSERT INTO read_model.weight_record
         (event_id, animal_id, weight_kg, weight_source, occurred_at)
       SELECT $1, animal_id, $3, weight_source, occurred_at FROM old`,
      [e.eventId, e.correctionOf, weightKg],
    );
    // Duas correções ao mesmo tempo: a segunda espera a primeira e perde.
    if (replaced.rowCount === 0) throw new CorrectionRace();
    await client.query(`SELECT core.mark_event_corrected($1)`, [e.correctionOf]);
    await client.query(
      `WITH latest AS (
         SELECT weight_kg, occurred_at FROM read_model.weight_record
          WHERE animal_id = $1 AND valid ORDER BY occurred_at DESC LIMIT 1
       ), prev AS (
         SELECT w.weight_kg, w.occurred_at
           FROM read_model.weight_record w, latest
          WHERE w.animal_id = $1 AND w.valid
            AND w.occurred_at <= latest.occurred_at - interval '1 day'
          ORDER BY w.occurred_at DESC LIMIT 1
       )
       UPDATE read_model.animal_state s
          SET last_weight_kg = latest.weight_kg,
              last_weight_at = latest.occurred_at,
              gmd_kg_day = (SELECT ROUND(((latest.weight_kg - prev.weight_kg) /
                (EXTRACT(EPOCH FROM (latest.occurred_at - prev.occurred_at))
                  / 86400.0))::numeric, 3) FROM prev),
              event_count = s.event_count + 1,
              updated_at = now()
         FROM latest
        WHERE s.animal_id = $1`,
      [e.animalId],
    );
  }

  async applyHealthEvent(
    client: PoolClient,
    e: EventEnvelopeDto,
    productRef: string | null,
    dosage: string | null,
    withdrawalUntil: string | null,
    batchId: string | null,
  ): Promise<void> {
    let derivedWithdrawal = withdrawalUntil;
    if (!derivedWithdrawal && productRef) {
      const product = await client.query(
        `SELECT withdrawal_slaughter_days FROM core.vet_product
          WHERE code = $1 AND active`,
        [productRef],
      );
      const days = Number(product.rows[0]?.withdrawal_slaughter_days ?? 0);
      if (days > 0) {
        derivedWithdrawal = new Date(
          new Date(e.occurredAt).getTime() + days * 86400000,
        ).toISOString();
      }
    }

    await client.query(
      `INSERT INTO read_model.health_record
         (event_id, animal_id, record_type, product_ref, dosage,
          withdrawal_until, vet_user_id, occurred_at, batch_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        e.eventId,
        e.animalId,
        e.eventType,
        productRef,
        dosage,
        derivedWithdrawal,
        e.actorId,
        e.occurredAt,
        batchId,
      ],
    );

    if (derivedWithdrawal) {
      await client.query(
        `INSERT INTO read_model.animal_state (animal_id, withdrawal_until)
         VALUES ($1,$2)
         ON CONFLICT (animal_id) DO UPDATE
           SET withdrawal_until = GREATEST(
                 COALESCE(read_model.animal_state.withdrawal_until, $2::timestamptz),
                 $2::timestamptz),
               updated_at = now()`,
        [e.animalId, derivedWithdrawal],
      );
    }
  }

  async applyReidentification(
    client: PoolClient,
    e: EventEnvelopeDto,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const oldId = str(payload['oldIdentifierId']);
    const next = payload['newIdentifier'];
    if (!oldId || !next || typeof next !== 'object') {
      throw new Error('REIDENTIFICATION incompleto');
    }
    const item = next as Record<string, unknown>;
    await client.query(
      `UPDATE core.animal_identifier
          SET active = false, unlinked_at = $2, unlink_reason = $3,
              unlink_event_id = $4
        WHERE id = $1 AND animal_id = $5 AND active`,
      [oldId, e.occurredAt, str(payload['reason']) ?? 'ERROR', e.eventId, e.animalId],
    );
    await client.query(
      `INSERT INTO core.animal_identifier
         (id, animal_id, identifier_type, rfid_code, visual_tag_number,
          official_number, active, linked_at, link_event_id)
       VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,true,$6,$7)`,
      [
        e.animalId,
        str(item['type']) ?? 'RFID',
        str(item['rfidCode']) ?? null,
        str(item['visualTagNumber']) ?? null,
        str(item['officialNumber']) ?? null,
        e.occurredAt,
        e.eventId,
      ],
    );
  }

  async applyPaddockChange(
    client: PoolClient,
    e: EventEnvelopeDto,
    paddockId: string,
  ): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET current_paddock_id = $2, updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId, paddockId],
    );
  }

  async applyLotChange(
    client: PoolClient,
    e: EventEnvelopeDto,
    lot: string,
  ): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET current_herd_lot = $2, updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId, lot],
    );
  }

  async applyQuarantine(
    client: PoolClient,
    e: EventEnvelopeDto,
    quarantined: boolean,
  ): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET quarantined = $2,
              -- quem está na estrada continua em viagem até o recebimento
              lifecycle_status = CASE WHEN lifecycle_status = 'IN_TRANSIT' THEN 'IN_TRANSIT'
                                      WHEN $2 THEN 'QUARANTINED' ELSE 'ACTIVE' END,
              updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId, quarantined],
    );
  }

  async applyLifecycle(
    client: PoolClient,
    e: EventEnvelopeDto,
    status: string,
  ): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET lifecycle_status = $2, updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId, status],
    );
  }

  async applyOffspringLink(
    client: PoolClient,
    e: EventEnvelopeDto,
    damId: string,
  ): Promise<void> {
    await client.query(
      // core.animal não aceita UPDATE do papel da aplicação (R7): função estreita.
      'SELECT core.link_offspring($1, $2)',
      [e.animalId, damId],
    );
  }

  async applyPropertyExit(client: PoolClient, e: EventEnvelopeDto): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET lifecycle_status = 'IN_TRANSIT', updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId],
    );
  }

  async applyPropertyEntry(
    client: PoolClient,
    e: EventEnvelopeDto,
    propertyId: string,
  ): Promise<void> {
    await client.query(
      `UPDATE read_model.animal_state
          SET lifecycle_status = CASE WHEN quarantined
                THEN 'QUARANTINED' ELSE 'ACTIVE' END,
              current_property_id = $2,
              -- quem chega ainda não foi solto em pasto nenhum
              current_paddock_id = NULL, updated_at = now()
        WHERE animal_id = $1`,
      [e.animalId, propertyId],
    );
  }

  async applyShipmentDispatched(
    client: PoolClient,
    e: EventEnvelopeDto,
  ): Promise<void> {
    const shipmentId = str(e.payload['shipmentId']) ?? e.subjectId;
    const animalIds = [...new Set(stringArray(e.payload['animalIds']))];
    const { rows: [folder] } = await client.query(
      'SELECT status, origin_property_id FROM core.shipment WHERE id = $1 FOR UPDATE', [shipmentId]);
    if (folder && (folder.status !== 'DRAFT' || folder.origin_property_id !== e.propertyId)) throw new MovementRace();
    // A regra conferiu antes da transação: aqui se trava e confere de novo, ou
    // dois embarques ao mesmo tempo levariam o mesmo animal.
    const { rowCount } = await client.query(
      `SELECT 1 FROM read_model.animal_state
        WHERE animal_id = ANY($1::uuid[]) AND current_property_id = $2
          AND lifecycle_status IN ('ACTIVE', 'QUARANTINED')
        ORDER BY animal_id FOR UPDATE`,
      [animalIds, e.propertyId],
    );
    if (rowCount !== animalIds.length) throw new MovementRace();
    // A lista que vale é a do registro; a função só mexe em pasta em preparo.
    if (folder) await client.query('SELECT core.set_draft_animals($1, $2::uuid[])', [shipmentId, animalIds]);
    await client.query(
      `INSERT INTO core.shipment AS s
         (id, origin_property_id, destination_property_id, purpose,
          carrier_org_id, vehicle_plate, gta_number, gta_uf, expected_arrival,
          status, dispatched_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'DISPATCHED',$10)
       -- saindo de uma pasta, fica dela o que o registro não disse
       ON CONFLICT (id) DO UPDATE
          SET destination_property_id = EXCLUDED.destination_property_id, purpose = EXCLUDED.purpose,
              carrier_org_id = COALESCE(EXCLUDED.carrier_org_id, s.carrier_org_id),
              vehicle_plate = COALESCE(EXCLUDED.vehicle_plate, s.vehicle_plate),
              gta_number = COALESCE(EXCLUDED.gta_number, s.gta_number),
              gta_uf = COALESCE(EXCLUDED.gta_uf, s.gta_uf),
              expected_arrival = COALESCE(EXCLUDED.expected_arrival, s.expected_arrival),
              status = 'DISPATCHED', dispatched_at = EXCLUDED.dispatched_at, updated_at = now()
        WHERE s.status = 'DRAFT'`,
      [
        shipmentId,
        e.propertyId,
        str(e.payload['destinationPropertyId']) ?? null,
        str(e.payload['purpose']) ?? 'OTHER',
        str(e.payload['carrierOrgId']) ?? null,
        str(e.payload['vehiclePlate']) ?? null,
        str(e.payload['gtaNumber']) ?? null,
        str(e.payload['gtaUf']) ?? null,
        str(e.payload['expectedArrival']) ?? null,
        e.occurredAt,
      ],
    );
    for (const animalId of animalIds) {
      await client.query(
        `INSERT INTO core.shipment_animal (shipment_id, animal_id)
         VALUES ($1,$2) ON CONFLICT DO NOTHING`,
        [shipmentId, animalId],
      );
      await client.query(
        `UPDATE read_model.animal_state
            SET lifecycle_status = 'IN_TRANSIT', updated_at = now()
          WHERE animal_id = $1`,
        [animalId],
      );
    }
  }

  async applyShipmentReceived(
    client: PoolClient,
    e: EventEnvelopeDto,
  ): Promise<void> {
    const shipmentId = str(e.payload['shipmentId']) ?? e.subjectId;
    const readIds = stringArray(e.payload['readAnimalIds']);
    const shipment = await client.query(
      `SELECT status, origin_property_id, destination_property_id, destination_partner_id
         FROM core.shipment WHERE id = $1 FOR UPDATE`,
      [shipmentId],
    );
    if (shipment.rows[0]?.status !== 'DISPATCHED') throw new MovementRace();
    const origin = shipment.rows[0].origin_property_id;
    const destination = shipment.rows[0]?.destination_property_id;
    const toPartner = !!shipment.rows[0]?.destination_partner_id;
    if (!destination && !toPartner) throw new Error('embarque sem destino');

    const expected = await client.query(
      `SELECT animal_id FROM core.shipment_animal WHERE shipment_id = $1`,
      [shipmentId],
    );
    const expectedIds = expected.rows.map((row) => row.animal_id as string);
    const readSet = new Set(readIds);
    const hasDiscrepancy = expectedIds.length !== readSet.size ||
      expectedIds.some((animalId) => !readSet.has(animalId));

    await client.query(
      `UPDATE core.shipment SET status = $2, received_at = $3 WHERE id = $1`,
      [shipmentId, hasDiscrepancy ? 'RECEIVED_WITH_DISCREPANCY' : 'RECEIVED', e.occurredAt],
    );
    await client.query(
      `UPDATE core.shipment_animal
          SET received = (animal_id = ANY($2::uuid[])),
              discrepancy = CASE WHEN animal_id = ANY($2::uuid[]) THEN NULL ELSE 'MISSING' END
        WHERE shipment_id = $1`,
      [shipmentId, readIds],
    );
    // Uma leitura que não estava na expedição é divergência excedente, mas
    // continua rastreada no mesmo embarque para a conferência fechar o ciclo.
    for (const animalId of readIds) {
      await client.query(
        `INSERT INTO core.shipment_animal (shipment_id, animal_id, received, discrepancy)
         SELECT $1, $2, true, 'EXCESS'
          WHERE NOT EXISTS (
            SELECT 1 FROM core.shipment_animal WHERE shipment_id = $1 AND animal_id = $2
          )`,
        [shipmentId, animalId],
      );
    }
    if (toPartner) {
      // Entregue fora do sistema: sai do rebanho, a ficha continua com a origem.
      await client.query(
        `UPDATE read_model.animal_state
            SET lifecycle_status = 'CLOSED', current_paddock_id = NULL, updated_at = now()
          WHERE animal_id = ANY($1::uuid[]) AND lifecycle_status = 'IN_TRANSIT'
            AND current_property_id = $2`,
        [readIds.filter((id) => expectedIds.includes(id)), origin],
      );
      return;
    }
    // Só muda de propriedade quem veio neste embarque. Animal excedente fica
    // como divergência (R16): movê-lo aqui tiraria gado de outra organização.
    await client.query(
      `UPDATE read_model.animal_state s
          SET lifecycle_status = CASE WHEN s.quarantined
                THEN 'QUARANTINED' ELSE 'ACTIVE' END,
              current_property_id = $2, current_paddock_id = NULL,
              updated_at = now()
        WHERE s.animal_id = ANY($1::uuid[]) AND s.lifecycle_status = 'IN_TRANSIT'
          AND s.current_property_id = $3`,
      [readIds.filter((id) => expectedIds.includes(id)), destination, origin],
    );
  }

  async applyGtaRegistered(
    client: PoolClient,
    e: EventEnvelopeDto,
    number: string,
    uf: string | null,
  ): Promise<void> {
    // Pasta descartada no mesmo instante: a guia ficaria presa a ela para sempre.
    const { rowCount } = await client.query(
      `UPDATE core.shipment
          SET gta_number = $2, gta_uf = $3
        WHERE id = $1 AND status <> 'CANCELLED'`,
      [str(e.payload['shipmentId']) ?? e.subjectId, number, uf],
    );
    if (!rowCount) throw new MovementRace();
  }

  async applyIdentifierLink(
    client: PoolClient,
    e: EventEnvelopeDto,
    rfid: string | null,
    visual: string | null,
    secondary: string | null = null,
  ): Promise<void> {
    if (secondary) {
      await client.query(
        `INSERT INTO core.animal_identifier
           (id, animal_id, identifier_type, rfid_code, active, linked_at,
            link_event_id)
         VALUES (gen_random_uuid(), $1, 'RFID_SECONDARY', $2, true, $3, $4)`,
        [e.animalId, secondary, e.occurredAt, e.eventId],
      );
    }
    if (rfid) {
      await client.query(
        `INSERT INTO core.animal_identifier
           (id, animal_id, identifier_type, rfid_code, active, linked_at,
            link_event_id)
         VALUES (gen_random_uuid(), $1, 'RFID', $2, true, $3, $4)`,
        [e.animalId, rfid, e.occurredAt, e.eventId],
      );
    }
    if (visual) {
      await client.query(
        `INSERT INTO core.animal_identifier
           (id, animal_id, identifier_type, visual_tag_number, active, linked_at,
            link_event_id)
         VALUES (gen_random_uuid(), $1, 'VISUAL', $2, true, $3, $4)`,
        [e.animalId, visual, e.occurredAt, e.eventId],
      );
    }
  }

  // ------------------------------------------------------------- consultas

  /** `past`: o animal já é de outro cliente, e só sai o que este registrou. */
  async timeline(animalId: string, organizationId: string, past: boolean): Promise<unknown[]> {
    const { rows } = await this.pool.query(
      `SELECT e.id AS "eventId", e.event_type AS "eventType",
              e.occurred_at AS "occurredAt", e.recorded_at AS "recordedAt",
              e.sync_status AS "syncStatus", e.blockchain_tx_id AS "blockchainTxId",
              e.payload_hash AS "payloadHash", e.corrected,
              e.correction_of AS "correctionOf",
              ${actorName('$2')} AS "actorName", p.canonical_json AS payload,
              a.status AS "anchorStatus"
         FROM core.event e
         JOIN core.app_user u ON u.id = e.actor_id
         JOIN core.organization o ON o.id = e.organization_id
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         LEFT JOIN core.blockchain_anchor a
                ON a.subject_id = e.id AND a.subject_type = 'EVENT'
        WHERE e.animal_id = $1 AND (NOT $3::boolean OR e.organization_id = $2)
        ORDER BY e.occurred_at DESC`,
      [animalId, organizationId, past],
    );
    return rows;
  }

  async animalsByProperty(propertyId: string): Promise<unknown[]> {
    const { rows } = await this.pool.query(
      `SELECT a.id AS "animalId", a.official_animal_id AS "officialAnimalId",
              a.sex, a.breed_code AS "breedCode", a.birth_date AS "birthDate",
              rfid.rfid_code AS "rfidCode",
              chip2.rfid_code AS "secondaryRfidCode",
              visual.visual_tag_number AS "visualTagNumber",
              s.current_diet AS "diet", s.body_score AS "bodyScore",
              s.body_score_at AS "bodyScoreAt",
              s.lifecycle_status AS "lifecycleStatus",
              s.quarantined, s.last_weight_at AS "lastWeightAt",
              s.current_herd_lot AS "herdLot",
              s.current_paddock_id AS "paddockId",
              a.dam_id AS "damId", a.birth_type AS "birthType",
              (SELECT w.occurred_at FROM read_model.weaning w WHERE w.animal_id = a.id) AS "weanedAt",
              s.last_weight_kg AS "lastWeightKg", s.gmd_kg_day AS "gmdKgDay",
              s.withdrawal_until AS "withdrawalUntil",
              (SELECT max(h.occurred_at) FROM read_model.health_record h
                 JOIN core.vet_product v ON v.code = h.product_ref AND v.target = 'BRUCELLOSIS'
                WHERE h.animal_id = a.id AND h.record_type = 'VACCINATION'
              ) AS "brucellosisVaccinatedAt"
         FROM core.animal a
         LEFT JOIN read_model.animal_state s ON s.animal_id = a.id
         LEFT JOIN core.animal_identifier rfid
                ON rfid.animal_id = a.id AND rfid.active
               AND rfid.identifier_type = 'RFID'
         LEFT JOIN core.animal_identifier chip2
                ON chip2.animal_id = a.id AND chip2.active
               AND chip2.identifier_type = 'RFID_SECONDARY'
         LEFT JOIN core.animal_identifier visual
                ON visual.animal_id = a.id AND visual.active
               AND visual.identifier_type = 'VISUAL'
        WHERE s.current_property_id = $1 OR $1 IS NULL
        ORDER BY visual.visual_tag_number`,
      [propertyId],
    );
    return rows;
  }

  async identifiers(animalId: string, organizationId: string, past: boolean): Promise<unknown[]> {
    const { rows } = await this.pool.query(
      `SELECT id, identifier_type AS "type", rfid_code AS "rfidCode",
              visual_tag_number AS "visualTagNumber",
              official_number AS "officialNumber", active,
              linked_at AS "linkedAt", unlinked_at AS "unlinkedAt",
              unlink_reason AS "unlinkReason"
         FROM core.animal_identifier i
        WHERE animal_id = $1 AND (NOT $3::boolean OR EXISTS (
                SELECT 1 FROM core.event e WHERE e.id = i.link_event_id AND e.organization_id = $2))
        ORDER BY linked_at DESC`,
      [animalId, organizationId, past],
    );
    return rows;
  }

  async relations(animalId: string, organizationId: string, past: boolean): Promise<unknown[]> {
    // Cria nascida depois da venda é do dono novo.
    const known = (alias: string) => `(NOT $3::boolean OR EXISTS (
      SELECT 1 FROM core.event e WHERE e.animal_id = ${alias}.id AND e.organization_id = $2))`;
    const { rows } = await this.pool.query(
      `SELECT 'DAM' AS relation, parent.id AS "animalId",
              visual.visual_tag_number AS "visualTagNumber",
              parent.sex, parent.breed_code AS "breedCode"
         FROM core.animal child
         JOIN core.animal parent ON parent.id = child.dam_id
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = parent.id AND visual.active
          AND visual.identifier_type = 'VISUAL'
        WHERE child.id = $1 AND ${known('parent')}
       UNION ALL
       SELECT 'OFFSPRING' AS relation, child.id AS "animalId",
              visual.visual_tag_number AS "visualTagNumber",
              child.sex, child.breed_code AS "breedCode"
         FROM core.animal child
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = child.id AND visual.active
          AND visual.identifier_type = 'VISUAL'
        WHERE child.dam_id = $1 AND ${known('child')}
        ORDER BY relation, "visualTagNumber"`,
      [animalId, organizationId, past],
    );
    return rows;
  }
}

/** Nome de gente fica dentro do cliente dela (AGENTS §3.6); fora, a fazenda. */
export const actorName = (organization: string) =>
  `CASE WHEN e.organization_id = ${organization} THEN u.name ELSE COALESCE(o.trade_name, 'Outra fazenda') END`;

/** Mapa evento → função de chaincode (Doc 10 §6). */
export function chaincodeFnFor(eventType: string): string {
  switch (eventType) {
    case 'REGISTER_ANIMAL':
      return 'RegisterAnimal';
    case 'LINK_IDENTIFIER':
      return 'LinkPhysicalIdentifier';
    case 'REIDENTIFICATION':
      return 'ReidentifyAnimal';
    case 'VACCINATION':
    case 'TREATMENT':
      return 'RecordHealthEvent';
    case 'SHIPMENT_DISPATCHED':
    case 'SHIPMENT_RECEIVED':
    case 'SHIPMENT_CANCELLED':
      return 'RecordMovement';
    case 'CORRECTED':
      return 'CorrectEvent';
    default:
      return 'RecordEvent';
  }
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function stringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : [];
}
