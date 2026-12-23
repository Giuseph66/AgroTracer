import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param,
  ParseUUIDPipe, Patch, Post, Query, Req,
} from '@nestjs/common';
import { IsObject, IsOptional, IsUUID } from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { documentInFarms } from '../auth/farm-scope';
import { refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { cleanDraft, DraftData, fit, MAX_ITEMS } from './draft-data';

type Scoped = { user: AuthPrincipal };

/** Nota é venda, com valor em dinheiro: o mesmo recorte dos combinados (Doc 25). */
const READERS = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];
const WRITERS = ['PROD', 'TECN', 'ADMO'];

class DraftDto {
  @IsOptional() @IsUUID(undefined, { message: 'embarque inválido' })
  shipmentId?: string | null;

  @IsObject({ message: 'o rascunho chegou vazio' })
  data: object;
}

/** Destino do embarque `s`, para dar nome a ele nas listas. */
const DESTINATION = `COALESCE(
  (SELECT p.name FROM core.property p WHERE p.id = s.destination_property_id),
  (SELECT p.name FROM core.partner p WHERE p.id = s.destination_partner_id))`;

/** $1 = organização, $2 = fazendas da pessoa (nulo = todas). */
const DRAFTS = `
  SELECT i.id, i.shipment_id AS "shipmentId", i.data, i.updated_at AS "updatedAt",
         u.name AS "updatedByName", ${DESTINATION} AS "destinationName"
    FROM core.invoice_draft i
    JOIN core.app_user u ON u.id = i.updated_by
    LEFT JOIN core.shipment s ON s.id = i.shipment_id
   WHERE i.organization_id = $1 AND i.discarded_at IS NULL
     AND ($2::uuid[] IS NULL OR i.property_id = ANY($2::uuid[]))`;

/**
 * Notas já guardadas (lidas de fora) e rascunhos para a prévia do DANFE. O
 * sistema não emite, e rascunho nunca vira documento do embarque.
 */
@Controller('invoices')
export class InvoicesController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * A versão mais nova de cada nota, com os embarques a que ela ou uma anterior
   * foi presa (a mesma conta da pasta do embarque).
   */
  @Get()
  async stored(@Req() request: Scoped) {
    requireRole(request.user, READERS);
    const { organizationId, propertyIds, actorId } = request.user;
    const { rows } = await this.pool.query(
      `WITH RECURSIVE chain AS (
         SELECT d.id AS latest, d.id, d.previous_version_id FROM core.document d
          WHERE d.organization_id = $1 AND d.document_class = 'INVOICE'
            AND NOT EXISTS (SELECT 1 FROM core.document n WHERE n.previous_version_id = d.id)
         UNION ALL
         SELECT c.latest, p.id, p.previous_version_id
           FROM chain c JOIN core.document p ON p.id = c.previous_version_id
       )
       SELECT n.id, n.title, n.mime_type AS "mimeType", n.created_at AS "createdAt",
              COALESCE(n.extracted->>'number', n.number) AS number,
              n.extracted->>'series' AS series,
              n.extracted->>'accessKey' AS "accessKey",
              n.extracted->>'recipientName' AS "recipientName",
              (n.extracted->>'totalValue')::float8 AS "totalValue",
              (n.extracted->>'authorized')::boolean AS authorized,
              to_char(n.issued_on, 'YYYY-MM-DD') AS "issuedOn",
              COALESCE((
                SELECT json_agg(json_build_object('shipmentId', s.id, 'destinationName', ${DESTINATION})
                         ORDER BY s.created_at)
                  FROM core.shipment s
                 WHERE s.id IN (SELECT l.subject_id FROM chain c
                                  JOIN read_model.document_link l ON l.document_id = c.id
                                 WHERE c.latest = n.id AND l.subject_type = 'SHIPMENT')
                   AND ($2::uuid[] IS NULL OR s.origin_property_id = ANY($2::uuid[])
                     OR (s.dispatched_at IS NOT NULL AND s.destination_property_id = ANY($2::uuid[])))
              ), '[]'::json) AS shipments
         FROM core.document n
        WHERE n.id IN (SELECT latest FROM chain)
          AND EXISTS (SELECT 1 FROM chain c JOIN core.document d ON d.id = c.id
                       WHERE c.latest = n.id AND ${documentInFarms('$2', '$3')})
        ORDER BY n.issued_on DESC NULLS LAST, n.created_at DESC`,
      [organizationId, propertyIds, actorId]);
    return { data: rows };
  }

  /** O que o sistema sabe do embarque, já no formato do rascunho. O resto vai vazio. */
  @Get('prefill')
  async prefill(@Query('shipmentId') shipmentId: string | undefined, @Req() request: Scoped) {
    requireRole(request.user, WRITERS);
    const user = request.user;
    if (shipmentId !== undefined && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(shipmentId)) {
      throw new BadRequestException('embarque inválido');
    }
    // Sem embarque: só os dados de quem emite, pela fazenda em foco.
    if (!shipmentId) {
      const { rows } = await this.pool.query(
        `SELECT o.legal_name AS name, o.cnpj, o.phone, p.state_registration AS ie,
                p.municipality AS city, p.uf
           FROM core.property p JOIN core.organization o ON o.id = p.organization_id
          WHERE p.id = $1 AND o.id = $2`, [user.propertyId, user.organizationId]);
      return { data: cleanDraft({ direction: 'out', issuer: registered(rows[0]) }) };
    }
    await this.shipmentFarm(user, shipmentId);
    const { rows: [trip] } = await this.pool.query(
      `SELECT s.purpose, to_char(s.dispatched_at AT TIME ZONE $2, 'YYYY-MM-DD') AS "leftOn",
              s.vehicle_plate AS plate,
              json_build_object('name', o.legal_name, 'cnpj', o.cnpj, 'phone', o.phone,
                'ie', farm.state_registration, 'city', farm.municipality, 'uf', farm.uf) AS issuer,
              -- fazenda de outro cliente: dele só sai o que o embarque já mostra
              CASE
                WHEN d.id IS NOT NULL AND d.organization_id = o.id THEN json_build_object(
                  'name', o.legal_name, 'cnpj', o.cnpj, 'phone', o.phone,
                  'ie', d.state_registration, 'city', d.municipality, 'uf', d.uf)
                WHEN d.id IS NOT NULL THEN json_build_object(
                  'name', d.name, 'city', d.municipality, 'uf', d.uf)
                ELSE json_build_object('name', partner.name, 'cnpj', partner.cnpj,
                  'phone', partner.phone, 'city', partner.municipality, 'uf', partner.uf)
              END AS recipient,
              carrier.name AS carrier, carrier.cnpj AS "carrierCnpj",
              g.number AS "gtaNumber", g.series AS "gtaSeries", g.uf AS "gtaUf"
         FROM core.shipment s
         JOIN core.property farm ON farm.id = s.origin_property_id
         JOIN core.organization o ON o.id = farm.organization_id
         LEFT JOIN core.property d ON d.id = s.destination_property_id
         LEFT JOIN core.partner partner ON partner.id = s.destination_partner_id
         LEFT JOIN core.partner carrier ON carrier.id = s.carrier_partner_id
         LEFT JOIN read_model.gta_record g ON g.shipment_id = s.id AND g.active
        WHERE s.id = $1`, [shipmentId, user.timeZone]);
    // Lido a mais na chegada não saiu daqui; pasta em preparo só conta quem ainda está na fazenda.
    const { rows: animals } = await this.pool.query(
      `SELECT a.sex, st.last_weight_kg::float8 AS weight, i.visual_tag_number AS tag
         FROM core.shipment_animal sa
         JOIN core.shipment s ON s.id = sa.shipment_id
         JOIN core.animal a ON a.id = sa.animal_id
         LEFT JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
         LEFT JOIN core.animal_identifier i
           ON i.animal_id = sa.animal_id AND i.active AND i.identifier_type = 'VISUAL'
        WHERE sa.shipment_id = $1 AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
          AND (s.dispatched_at IS NOT NULL OR st.current_property_id = s.origin_property_id)
        ORDER BY i.visual_tag_number, sa.animal_id`, [shipmentId]);
    return { data: cleanDraft(fromShipment(trip, animals)) };
  }

  @Get('drafts')
  async drafts(@Req() request: Scoped) {
    requireRole(request.user, READERS);
    const { rows } = await this.pool.query(
      `${DRAFTS} ORDER BY i.updated_at DESC`, [request.user.organizationId, request.user.propertyIds]);
    return { data: rows };
  }

  @Get('drafts/:id')
  async draft(@Param('id', ParseUUIDPipe) id: string, @Req() request: Scoped) {
    requireRole(request.user, READERS);
    return { data: await this.find(request.user, id) };
  }

  @Post('drafts')
  async create(@Body() body: DraftDto, @Req() request: Scoped) {
    const user = this.writer(request);
    const data = cleanDraft(body.data);
    const farm = body.shipmentId ? await this.shipmentFarm(user, body.shipmentId) : user.propertyId;
    const id = uuidv7();
    await this.pool.query(
      `INSERT INTO core.invoice_draft (id, organization_id, property_id, shipment_id, data, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [id, user.organizationId, farm, body.shipmentId ?? null, JSON.stringify(data), user.actorId]);
    await this.note(user, 'INVOICE_DRAFT_CREATED', id, data);
    return { data: await this.find(user, id) };
  }

  @Patch('drafts/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: DraftDto, @Req() request: Scoped) {
    const user = this.writer(request);
    const current = await this.find(user, id);
    const data = cleanDraft(body.data);
    // O embarque já ligado não se confere de novo: a pasta descartada não trava o rascunho.
    const farm = body.shipmentId && body.shipmentId !== current.shipmentId
      ? await this.shipmentFarm(user, body.shipmentId) : null;
    await this.pool.query(
      `UPDATE core.invoice_draft
          SET data = $3, shipment_id = $4, property_id = COALESCE($5, property_id),
              updated_by = $6, updated_at = now()
        WHERE id = $1 AND organization_id = $2 AND discarded_at IS NULL`,
      [id, user.organizationId, JSON.stringify(data), body.shipmentId ?? null, farm, user.actorId]);
    await this.note(user, 'INVOICE_DRAFT_UPDATED', id, data);
    return { data: await this.find(user, id) };
  }

  @Delete('drafts/:id')
  @HttpCode(200)
  async discard(@Param('id', ParseUUIDPipe) id: string, @Req() request: Scoped) {
    const user = this.writer(request);
    const draft = await this.find(user, id);
    await this.pool.query(
      `UPDATE core.invoice_draft SET discarded_at = now(), updated_by = $3, updated_at = now()
        WHERE id = $1 AND organization_id = $2`, [id, user.organizationId, user.actorId]);
    await this.note(user, 'INVOICE_DRAFT_DISCARDED', id, draft.data);
    return { data: { id } };
  }

  private writer({ user }: Scoped) {
    requireRole(user, WRITERS);
    refuseSupport(user, 'montar nota');
    return user;
  }

  private async find(user: AuthPrincipal, id: string) {
    const { rows } = await this.pool.query(
      `${DRAFTS} AND i.id = $3`, [user.organizationId, user.propertyIds, id]);
    if (!rows[0]) throw new NotFoundException('rascunho não encontrado');
    return rows[0];
  }

  /** O embarque saiu (ou sai) de uma fazenda que a pessoa alcança. */
  private async shipmentFarm(user: AuthPrincipal, shipmentId: string): Promise<string> {
    const { rows } = await this.pool.query(
      `SELECT s.origin_property_id AS farm FROM core.shipment s
         JOIN core.property p ON p.id = s.origin_property_id
        WHERE s.id = $1 AND p.organization_id = $2 AND s.status <> 'CANCELLED'
          AND ($3::uuid[] IS NULL OR p.id = ANY($3::uuid[]))`,
      [shipmentId, user.organizationId, user.propertyIds]);
    if (!rows[0]) throw new NotFoundException('embarque não encontrado');
    return rows[0].farm;
  }

  /** Na auditoria vai só o número: nada de valor, CNPJ, chave ou nome (AGENTS §3.6). */
  private note(user: AuthPrincipal, action: string, id: string, data: DraftData) {
    return audit(this.pool, user, action, 'INVOICE_DRAFT', id,
      { name: data.number ? `nota ${data.number}` : 'sem número' });
  }
}

/** Tira o que o banco devolve nulo: nulo é "não sei", e no rascunho isso é vazio. */
function filled(row: Record<string, unknown> | null | undefined) {
  return Object.fromEntries(Object.entries(row ?? {}).filter(([, value]) => value !== null));
}

type Trip = {
  purpose: string | null; leftOn: string | null; plate: string | null;
  issuer: Record<string, unknown>; recipient: Record<string, unknown>;
  carrier: string | null; carrierCnpj: string | null;
  gtaNumber: string | null; gtaSeries: string | null; gtaUf: string | null;
};
type Head = { sex: string | null; weight: number | null; tag: string | null };

const text = (value: string | null | undefined, max: number) => (value ?? '').slice(0, max);
/** Cadastro antigo pode passar do limite do campo ou ter CNPJ pela metade: não trava o rascunho. */
function registered(row: Record<string, unknown> | null | undefined) {
  return Object.fromEntries(Object.entries(filled(row)).map(([key, value]) =>
    [key, key === 'cnpj' ? cnpjOf(value) : fit(key as Parameters<typeof fit>[0], value)]));
}
const cnpjOf = (value: unknown) => /^[0-9A-Z]{12}\d{2}$/.test(String(value ?? '')) ? String(value) : '';

function fromShipment(trip: Trip, animals: Head[]) {
  const groups = [['M', 'Gado bovino macho'], ['F', 'Gado bovino fêmea'], [null, 'Gado bovino']] as const;
  const items = groups.map(([sex, description]) => ({
    description,
    unit: 'CAB',
    quantity: String(animals.filter((head) => (head.sex === 'M' || head.sex === 'F' ? head.sex : null) === sex).length),
  })).filter((item) => item.quantity !== '0').slice(0, MAX_ITEMS);
  // Peso só quando todos foram pesados: soma pela metade parece peso do caminhão.
  const weight = animals.length && animals.every((head) => head.weight !== null)
    ? animals.reduce((sum, head) => sum + head.weight!, 0) : null;

  const guide = [trip.gtaNumber && `GTA ${trip.gtaNumber}`, trip.gtaSeries && `série ${trip.gtaSeries}`, trip.gtaUf]
    .filter(Boolean).join(' ');
  const tags = animals.flatMap((head) => head.tag ? [head.tag] : []).join(', ');
  const notes = [guide && `${guide}.`, tags && tags.length < 1800 && `Brincos: ${tags}.`]
    .filter(Boolean).join('\n');

  return {
    direction: 'out',
    leftOn: trip.leftOn ?? '',
    operation: trip.purpose === 'VENDA' ? 'Venda de gado' : '',
    issuer: registered(trip.issuer),
    recipient: registered(trip.recipient),
    items,
    transport: {
      carrier: text(trip.carrier, 120), cnpj: cnpjOf(trip.carrierCnpj), plate: text(trip.plate, 8),
      volumes: animals.length ? String(animals.length) : '',
      kind: animals.length ? 'Cabeças' : '',
      netKg: weight === null ? '' : String(Math.round(weight)),
    },
    notes: notes.slice(0, 2000),
  };
}
