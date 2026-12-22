import { BadRequestException, Controller, Get, Inject, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { payloadHash } from '../events/canonical';
import { actorName } from '../events/events.repository';
import { EventsService } from '../events/events.service';
import { expectedOrgs, networkInfo, networkKind } from './anchor.network';
import { FabricGateway, simulatedTxSql } from './fabric.gateway';

type Scoped = { user: AuthPrincipal };

const PAGE_SIZE = 200;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Quais registros formam a corrente: o filtro usa os parâmetros a partir de $2. */
type Chain = {
  subject: { kind: 'SHIPMENT' | 'LOT' | 'ANIMAL'; title: string; detail: string; status?: string };
  where: string;
  values: unknown[];
  animals?: { animalId: string; visualTagNumber: string | null; count: number | null; canOpen: boolean }[];
};

/** A última âncora do registro. Sem âncora não há prova: fica como pendente. */
const ANCHOR = `LEFT JOIN LATERAL (
  SELECT * FROM core.blockchain_anchor b
   WHERE b.subject_id = e.id AND b.subject_type = 'EVENT'
   ORDER BY b.created_at DESC LIMIT 1) a ON true`;

/** Todas as provas de uma viagem, de um lote ou de um animal juntas. */
@Controller('anchors/subjects')
export class SubjectsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly events: EventsService,
    private readonly fabric: FabricGateway,
  ) {}

  @Get('shipments/:id')
  async shipment(@Param('id') id: string, @Query('page') page: string | undefined, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.chain(await this.shipmentChain(id, request.user), page, request.user);
  }

  @Get('lots/:lot')
  async lot(@Param('lot') lot: string, @Query('page') page: string | undefined, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.chain(await this.lotChain(lot, request.user), page, request.user);
  }

  @Get('animals/:id')
  async animal(@Param('id') id: string, @Query('page') page: string | undefined, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.chain(await this.animalChain(id, request.user), page, request.user);
  }

  @Get('shipments/:id/events/:eventId')
  async shipmentLink(@Param('id') id: string, @Param('eventId') eventId: string, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.check(await this.shipmentChain(id, request.user), eventId);
  }

  @Get('lots/:lot/events/:eventId')
  async lotLink(@Param('lot') lot: string, @Param('eventId') eventId: string, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.check(await this.lotChain(lot, request.user), eventId);
  }

  @Get('animals/:id/events/:eventId')
  async animalLink(@Param('id') id: string, @Param('eventId') eventId: string, @Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    return this.check(await this.animalChain(id, request.user), eventId);
  }

  private async shipmentChain(id: string, user: AuthPrincipal): Promise<Chain> {
    if (!UUID.test(id)) throw new BadRequestException('identificador de embarque inválido');
    // Fazenda em foco, como na tela de embarques. O destino só enxerga o que
    // saiu: pasta em preparo, ou descartada antes de sair, é só da origem.
    const { rows } = await this.pool.query(
      `SELECT s.status, origin.name AS origin, COALESCE(destination.name, partner.name) AS destination,
              origin.organization_id AS "originOrg", destination.organization_id AS "destinationOrg",
              (SELECT count(*)::int FROM core.shipment_animal sa
                WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS') AS animals
         FROM core.shipment s
         JOIN core.property origin ON origin.id = s.origin_property_id
         LEFT JOIN core.property destination ON destination.id = s.destination_property_id
         LEFT JOIN core.partner partner ON partner.id = s.destination_partner_id
        WHERE s.id = $1 AND (s.origin_property_id = $2 OR (s.destination_property_id = $2
              AND s.status <> 'DRAFT' AND s.dispatched_at IS NOT NULL))`,
      [id, user.propertyId],
    );
    const shipment = rows[0];
    if (!shipment) throw new NotFoundException('embarque não encontrado');

    // Lido a mais na chegada pode ser gado de outro cliente: não aparece. O brinco
    // é o mesmo que a tela da viagem mostra. De quem já vendeu, contam só os
    // registros da própria organização; de quem não se pode abrir, não há conta.
    const animals = await this.pool.query(
      `SELECT k.animal_id AS "animalId", tag.visual_tag_number AS "visualTagNumber",
              CASE WHEN seen."canOpen" THEN (SELECT count(*)::int FROM core.event e
                WHERE e.animal_id = k.animal_id AND (k.owned OR e.organization_id = $2)) END AS count,
              seen."canOpen"
         FROM (SELECT sa.animal_id, sa.discrepancy,
                      (p.id IS NULL OR (p.organization_id = $2
                        AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[])))) AS owned,
                      COALESCE(p.organization_id = $2
                        AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[])), false) AS current
                 FROM core.shipment_animal sa
                 LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
                 LEFT JOIN core.property p ON p.id = st.current_property_id
                WHERE sa.shipment_id = $1) k
        CROSS JOIN LATERAL (SELECT (k.current OR EXISTS (SELECT 1 FROM core.event e
                 WHERE e.animal_id = k.animal_id AND e.organization_id = $2
                   AND ($3::uuid[] IS NULL OR e.property_id = ANY($3::uuid[])))) AS "canOpen") seen
         LEFT JOIN LATERAL (${tagOf('k.animal_id', 'true', '$2')}) tag ON true
        WHERE k.discrepancy IS DISTINCT FROM 'EXCESS' OR k.current
        ORDER BY tag.visual_tag_number, k.animal_id`,
      [id, user.organizationId, user.propertyIds],
    );

    return {
      subject: {
        kind: 'SHIPMENT',
        title: `Viagem para ${shipment.destination ?? 'destino não informado'}`,
        detail: `Saindo de ${shipment.origin}, ${many(shipment.animals)}`,
        status: shipment.status,
      },
      // Documento preso ao embarque é da organização que o guardou, como em /documents.
      where: `e.organization_id = ANY($3::uuid[]) AND (
                (e.event_type IN ('SHIPMENT_DISPATCHED','SHIPMENT_CHECKPOINT','SHIPMENT_RECEIVED',
                                  'SHIPMENT_CANCELLED','GTA_REGISTERED')
                  AND COALESCE(p.canonical_json->>'shipmentId', e.subject_id::text) = $2)
                OR (e.event_type = 'DOCUMENT_ATTACHED' AND e.organization_id = $4
                  AND p.canonical_json->>'subjectType' = 'SHIPMENT'
                  AND p.canonical_json->>'subjectId' = $2))`,
      values: [id.toLowerCase(), [shipment.originOrg, shipment.destinationOrg].filter(Boolean), user.organizationId],
      animals: animals.rows,
    };
  }

  /** Lote como na tela de lotes: quem está nele hoje, na fazenda em foco. */
  private async lotChain(lot: string, user: AuthPrincipal): Promise<Chain> {
    const name = lot.trim();
    const { rows } = await this.pool.query(
      `SELECT s.animal_id AS "animalId", tag.visual_tag_number AS "visualTagNumber",
              (SELECT count(*)::int FROM core.event e WHERE e.animal_id = s.animal_id) AS count,
              true AS "canOpen", f.name AS farm
         FROM read_model.animal_state s
         JOIN core.property f ON f.id = s.current_property_id AND f.organization_id = $3
         LEFT JOIN LATERAL (${tagOf('s.animal_id', 'true', '$3')}) tag ON true
        WHERE s.current_property_id = $1 AND btrim(s.current_herd_lot) = $2
          AND s.lifecycle_status IN ('ACTIVE','QUARANTINED','IN_TRANSIT')
        ORDER BY tag.visual_tag_number, s.animal_id`,
      [user.propertyId, name, user.organizationId],
    );
    // "Sem lote" é como a API grava a saída de um lote: não é um lote.
    if (!rows.length || name === 'Sem lote') throw new NotFoundException('lote não encontrado');
    return {
      subject: {
        kind: 'LOT',
        title: `Lote ${name}`,
        detail: `${many(rows.length)} no lote hoje, na ${rows[0].farm}`,
      },
      where: 'e.animal_id = ANY($2::uuid[])',
      values: [rows.map((row) => row.animalId)],
      animals: rows.map(({ farm: _farm, ...animal }) => animal),
    };
  }

  private async animalChain(id: string, user: AuthPrincipal): Promise<Chain> {
    if (!UUID.test(id)) throw new BadRequestException('identificador de animal inválido');
    // A ficha já decide quem vê o animal e o que o antigo dono continua vendo.
    const timeline = await this.events.timeline(id, user) as { eventId: string }[];
    const { rows } = await this.pool.query(
      `SELECT a.sex, tag.visual_tag_number AS tag
         FROM core.animal a
         LEFT JOIN read_model.animal_state s ON s.animal_id = a.id
         LEFT JOIN core.property p ON p.id = s.current_property_id
         LEFT JOIN LATERAL (${tagOf('a.id', 'COALESCE(p.organization_id = $2, true)', '$2')}) tag ON true
        WHERE a.id = $1`,
      [id, user.organizationId],
    );
    return {
      subject: {
        kind: 'ANIMAL',
        title: rows[0]?.tag ? `Brinco ${rows[0].tag}` : 'Animal sem brinco',
        detail: rows[0]?.sex === 'F' ? 'Fêmea' : 'Macho',
      },
      where: 'e.id = ANY($2::uuid[])',
      values: [timeline.map((row) => row.eventId)],
    };
  }

  private async chain(chain: Chain, rawPage: string | undefined, user: AuthPrincipal) {
    const page = Math.min(100_000, Math.max(1, Math.trunc(Number(rawPage)) || 1));
    const network = networkInfo();
    const from = `FROM core.event e
        LEFT JOIN core.event_payload p ON p.event_id = e.id
        ${ANCHOR}`;
    // $1 é a organização de quem pergunta, para o nome de quem registrou.
    const [totals, events] = await Promise.all([
      this.pool.query(
        `SELECT count(*)::int AS total,
                count(*) FILTER (WHERE a.status = 'CONFIRMED')::int AS confirmed,
                count(*) FILTER (WHERE COALESCE(a.status, 'PENDING') IN ('PENDING','SUBMITTED'))::int AS pending,
                count(*) FILTER (WHERE a.status = 'FAILED')::int AS failed,
                count(*) FILTER (WHERE a.status = 'CONFIRMED' AND ${simulatedTxSql('a')})::int AS simulated,
                count(*) FILTER (WHERE a.status = 'CONFIRMED' AND NOT ${simulatedTxSql('a')}
                  AND a.endorsing_orgs @> $${chain.values.length + 2}::jsonb)::int AS proven
           ${from} WHERE $1::uuid IS NOT NULL AND ${chain.where}`,
        [user.organizationId, ...chain.values, provingOrgs()]),
      this.pool.query(
        `SELECT e.id AS "eventId", e.event_type AS "eventType", e.occurred_at AS "occurredAt",
                ${actorName('$1')} AS "recordedBy", e.animal_id AS "animalId",
                tag.visual_tag_number AS "visualTagNumber", e.payload_hash AS "payloadHash",
                COALESCE(a.status, 'PENDING') AS status, a.tx_id AS "txId",
                a.confirmed_at AS "confirmedAt", a.endorsing_orgs AS "endorsingOrgs",
                ${simulatedTxSql('a')} AS "simulatedTx"
           ${from}
           JOIN core.app_user u ON u.id = e.actor_id
           JOIN core.organization o ON o.id = e.organization_id
           LEFT JOIN read_model.animal_state st ON st.animal_id = e.animal_id
           LEFT JOIN core.property here ON here.id = st.current_property_id
           LEFT JOIN LATERAL (${tagOf('e.animal_id', 'COALESCE(here.organization_id = $1, true)', '$1')}) tag ON true
          WHERE ${chain.where}
          ORDER BY e.occurred_at, e.id
          LIMIT ${PAGE_SIZE} OFFSET ${(page - 1) * PAGE_SIZE}`,
        [user.organizationId, ...chain.values]),
    ]);
    return {
      data: {
        subject: chain.subject,
        ...totals.rows[0],
        page,
        pageSize: PAGE_SIZE,
        events: events.rows.map(({ endorsingOrgs, simulatedTx, ...row }) => ({
          ...row,
          simulated: row.status === 'CONFIRMED' ? simulatedTx : this.fabric.simulated,
          network: networkKind(endorsingOrgs),
        })),
        ...(chain.animals && { animals: chain.animals }),
      },
      network,
    };
  }

  /** O botão "Conferir" de um elo: só para registro que está nesta corrente. */
  private async check(chain: Chain, eventId: string) {
    if (!UUID.test(eventId)) throw new BadRequestException('identificador de registro inválido');
    const { rows } = await this.pool.query(
      `SELECT e.payload_hash AS "eventHash", p.canonical_json AS payload,
              a.payload_hash AS "anchorHash",
              CASE WHEN NOT ${simulatedTxSql('a')} THEN a.block_number END AS "blockNumber",
              a.attempt
         FROM core.event e
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         ${ANCHOR}
        WHERE e.id = $1 AND ${chain.where}`,
      [eventId, ...chain.values],
    );
    const row = rows[0];
    if (!row) throw new NotFoundException('registro não encontrado');
    return {
      data: {
        // Doc 11 §5: refaz o código do que está guardado e compara com o enviado.
        intact: row.payload === null ? null : payloadHash(row.payload) === row.eventHash &&
          (row.anchorHash === null || row.anchorHash === row.eventHash),
        blockNumber: row.blockNumber,
        attempt: row.attempt,
      },
    };
  }
}

/** Brinco em uso; para quem já vendeu o animal, só o que ele mesmo pôs. */
function tagOf(animal: string, owned: string, organization: string): string {
  return `SELECT i.visual_tag_number FROM core.animal_identifier i
    WHERE i.animal_id = ${animal} AND i.identifier_type = 'VISUAL'
      AND ((${owned} AND i.active) OR (NOT ${owned} AND EXISTS (SELECT 1 FROM core.event l
             WHERE l.id = i.link_event_id AND l.organization_id = ${organization})))
    ORDER BY i.active DESC, i.linked_at DESC LIMIT 1`;
}

/** Sem rede configurada nada conta como comprovado. */
function provingOrgs(): string {
  const orgs = expectedOrgs();
  return JSON.stringify(networkInfo().mode === 'real' && orgs.length ? orgs : ['__sem_rede__']);
}

const many = (count: number) => `${count} ${count === 1 ? 'animal' : 'animais'}`;
