import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException, Param,
  ParseUUIDPipe, Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsIn, IsNumber, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { rolesIn } from '../auth/access';
import { areaHidden } from '../plans/plan';
import { AuthPrincipal } from '../auth/auth.types';
import { documentInFarms, versionsOf } from '../auth/farm-scope';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { slaughterDay } from '../slaughter/day';

type Scoped = { user: AuthPrincipal };

/** Combinado tem valor em dinheiro: só quem responde pela conta ou a confere (Doc 25). */
const NOTE_READERS = ['PROD', 'TECN', 'ADMO', 'ADMP', 'AUDI'];
const NOTE_WRITERS = ['PROD', 'TECN', 'ADMO'];
const KINDS = ['CONVERSATION', 'LOAN', 'PARTNERSHIP', 'SETTLEMENT', 'OTHER'];

const trimmed = () => Transform(({ value }) => typeof value === 'string' ? value.replace(/\u0000/g, '').trim() : value);
const DAY = /^(19|20)\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

class NoteDto {
  @IsIn(KINDS)
  kind: string;

  @Matches(DAY)
  happenedOn: string;

  @trimmed() @IsString() @MinLength(3) @MaxLength(1000)
  note: string;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999)
  amount?: number | null;

  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Matches(DAY)
  dueOn?: string | null;

  /** O combinado que este corrige. O antigo continua guardado. */
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsUUID()
  correctionOf?: string;
}

class CloseDto {
  @trimmed() @IsString() @MinLength(3) @MaxLength(300)
  note: string;
}

@Controller('registry/partners/:partnerId')
export class PartnerHistoryController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Tudo o que já houve com o parceiro. Cada parte só sai para quem vê a área
   * dela, e só do que passou pelas fazendas da pessoa.
   */
  @Get('history')
  async history(@Param('partnerId', new ParseUUIDPipe()) partnerId: string, @Req() request: Scoped) {
    const user = request.user;
    requireRole(user, FARM_STAFF);
    await this.partner(partnerId, user);
    const sees = (area: 'HERD' | 'SHIPMENTS' | 'SLAUGHTER' | 'DOCUMENTS') => rolesIn(user.grants, area, 'READ').length > 0 && !areaHidden(user.plan, area);
    const args = [user.organizationId, partnerId, user.propertyIds, user.timeZone];
    // Embarques desta organização com este parceiro, como destino ou transportador.
    const mine = `core.shipment s
      JOIN core.property o ON o.id = s.origin_property_id AND o.organization_id = $1
      WHERE ($2::uuid IN (s.destination_partner_id, s.carrier_partner_id))
        AND ($3::uuid[] IS NULL OR o.id = ANY($3::uuid[]))`;

    const [purchases, shipments, returns, slaughters, documents, notes] = await Promise.all([
      // Gado comprado dele: o cadastro de cada animal diz quem vendeu.
      sees('HERD') ? this.pool.query(
        `SELECT to_char(e.occurred_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day, count(*)::int AS heads,
                p.name AS "propertyName"
           FROM core.event e
           JOIN core.event_payload pl ON pl.event_id = e.id
           JOIN core.property p ON p.id = e.property_id
          WHERE e.event_type = 'REGISTER_ANIMAL' AND e.organization_id = $1
            AND pl.canonical_json->>'sellerPartnerId' = $2
            AND ($3::uuid[] IS NULL OR e.property_id = ANY($3::uuid[]))
          GROUP BY 1, p.name`, args) : { rows: [] },
      sees('SHIPMENTS') ? this.pool.query(
        `SELECT s.id, s.status, s.purpose, s.gta_number AS "gtaNumber", o.name AS "propertyName",
                COALESCE(s.destination_partner_id = $2, false) AS "isDestination",
                COALESCE(s.carrier_partner_id = $2, false) AS "isCarrier",
                to_char(COALESCE(s.dispatched_at, s.created_at) AT TIME ZONE $4, 'YYYY-MM-DD') AS day,
                (SELECT count(*)::int FROM core.shipment_animal sa
                  WHERE sa.shipment_id = s.id AND sa.discrepancy IS DISTINCT FROM 'EXCESS') AS heads
           FROM ${mine}`, args) : { rows: [] },
      // Volta de gado entregue a ele: a última viagem antes da entrada foi para lá.
      sees('SHIPMENTS') ? this.pool.query(
        `SELECT to_char(e.occurred_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day, count(DISTINCT e.animal_id)::int AS heads,
                p.name AS "propertyName"
           FROM core.event e
           JOIN core.property p ON p.id = e.property_id
           JOIN LATERAL (
             SELECT sh.destination_partner_id AS partner FROM core.shipment_animal sa
               JOIN core.shipment sh ON sh.id = sa.shipment_id
              WHERE sa.animal_id = e.animal_id AND sa.received AND sh.received_at <= e.occurred_at
              ORDER BY sh.received_at DESC LIMIT 1) last ON last.partner = $2
          WHERE e.event_type = 'PROPERTY_ENTRY' AND e.organization_id = $1
            AND ($3::uuid[] IS NULL OR e.property_id = ANY($3::uuid[]))
          GROUP BY 1, p.name`, args) : { rows: [] },
      sees('SLAUGHTER') ? this.pool.query(
        `SELECT k.day, count(*)::int AS heads,
                count(c.id)::int AS "carcassHeads", sum(c.carcass_weight_kg)::float AS "carcassKg"
           FROM (
             SELECT e.animal_id, ${slaughterDay('e', 'pl', '$4')} AS day
               FROM core.event e
               LEFT JOIN core.event_payload pl ON pl.event_id = e.id
              WHERE e.event_type = 'SLAUGHTER' AND e.organization_id = $1
                AND ($3::uuid[] IS NULL OR e.property_id = ANY($3::uuid[]))) k
           LEFT JOIN read_model.carcass c ON c.animal_id = k.animal_id AND c.organization_id = $1
           JOIN LATERAL (
             SELECT sh.destination_partner_id AS partner FROM core.shipment_animal sa
               JOIN core.shipment sh ON sh.id = sa.shipment_id
              WHERE sa.animal_id = k.animal_id AND sa.received AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
                AND (sh.received_at AT TIME ZONE $4)::date <= k.day::date
              ORDER BY sh.received_at DESC LIMIT 1) last ON last.partner = $2
          GROUP BY 1`, args) : { rows: [] },
      sees('DOCUMENTS') && sees('SHIPMENTS') ? this.pool.query(
        `SELECT d.id, d.title, d.document_class AS "documentClass", d.number,
                to_char(COALESCE(d.issued_on, (d.created_at AT TIME ZONE $4)::date), 'YYYY-MM-DD') AS day
           FROM core.document d
          WHERE d.organization_id = $1 AND ${documentInFarms('$3', '$5')}
            AND EXISTS (SELECT 1 FROM read_model.document_link l
                         WHERE l.document_id IN ${versionsOf('d.id')} AND l.subject_type = 'SHIPMENT'
                           AND l.subject_id IN (SELECT s.id FROM ${mine}))`,
        [...args, user.actorId]) : { rows: [] },
      user.roles.some((role) => NOTE_READERS.includes(role)) ? this.pool.query(
        `SELECT n.id, n.kind, to_char(n.happened_on, 'YYYY-MM-DD') AS day, n.note, n.amount::float AS amount,
                to_char(n.due_on, 'YYYY-MM-DD') AS "dueOn", n.created_at AS "createdAt", a.name AS "createdByName",
                n.correction_of AS "correctionOf", fix.id AS "correctedBy",
                n.closed_at AS "closedAt", c.name AS "closedByName", n.closing_note AS "closingNote"
           FROM core.partner_note n
           LEFT JOIN core.partner_note fix ON fix.correction_of = n.id
           LEFT JOIN core.app_user a ON a.id = n.created_by
           LEFT JOIN core.app_user c ON c.id = n.closed_by
          WHERE n.organization_id = $1 AND n.partner_id = $2
            AND ($3::uuid[] IS NULL OR n.property_id = ANY($3::uuid[]))
          ORDER BY n.happened_on DESC, n.created_at DESC`,
        [user.organizationId, partnerId, user.propertyIds]) : null,
    ]);

    return {
      data: {
        purchases: purchases.rows,
        shipments: shipments.rows,
        returns: returns.rows,
        slaughters: slaughters.rows,
        documents: documents.rows,
        // Nulo: a pessoa não vê combinados. Vazio: ainda não há nenhum.
        notes: notes?.rows ?? null,
      },
    };
  }

  @Post('notes')
  async add(
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Body() body: NoteDto, @Req() request: Scoped,
  ) {
    const user = request.user;
    requireRole(user, NOTE_WRITERS);
    const name = await this.partner(partnerId, user);
    for (const day of [body.happenedOn, body.dueOn]) {
      if (day && !new Date(`${day}T00:00:00Z`).toJSON()?.startsWith(day)) throw new BadRequestException('essa data não existe');
    }
    let propertyId = user.propertyId;
    if (body.correctionOf) {
      // A correção fica na fazenda do original, para não sumir de quem o via.
      const { rows: [old] } = await this.pool.query(
        `SELECT n.property_id, n.closed_at, EXISTS (SELECT 1 FROM core.partner_note f WHERE f.correction_of = n.id) AS fixed
           FROM core.partner_note n
          WHERE n.id = $1 AND n.organization_id = $2 AND n.partner_id = $3
            AND ($4::uuid[] IS NULL OR n.property_id = ANY($4::uuid[]))`,
        [body.correctionOf, user.organizationId, partnerId, user.propertyIds]);
      if (!old) throw new NotFoundException('combinado não encontrado');
      if (old.fixed || old.closed_at) throw new BadRequestException('este combinado já foi corrigido ou encerrado');
      propertyId = old.property_id;
    }
    const id = uuidv7();
    try {
      await this.pool.query(
        `INSERT INTO core.partner_note
           (id, organization_id, partner_id, property_id, kind, happened_on, note, amount, due_on, correction_of, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [id, user.organizationId, partnerId, propertyId, body.kind, body.happenedOn, body.note,
          body.amount ?? null, body.dueOn ?? null, body.correctionOf ?? null, user.actorId]);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw new BadRequestException('este combinado já foi corrigido');
      throw error;
    }
    // Texto e valor ficam só na tabela: "Quem mexeu" não os repete (AGENTS §3.6).
    await audit(this.pool, user, body.correctionOf ? 'PARTNER_NOTE_CORRECTED' : 'PARTNER_NOTE_CREATED',
      'PARTNER', partnerId, { name, noteId: id, kind: body.kind });
    return { data: { id } };
  }

  @Post('notes/:noteId/close')
  @HttpCode(200)
  async close(
    @Param('partnerId', new ParseUUIDPipe()) partnerId: string,
    @Param('noteId', new ParseUUIDPipe()) noteId: string,
    @Body() body: CloseDto, @Req() request: Scoped,
  ) {
    const user = request.user;
    requireRole(user, NOTE_WRITERS);
    const name = await this.partner(partnerId, user);
    const { rowCount } = await this.pool.query(
      `UPDATE core.partner_note n SET closed_by = $5, closed_at = now(), closing_note = $6
        WHERE n.id = $1 AND n.organization_id = $2 AND n.partner_id = $3 AND n.closed_at IS NULL
          AND ($4::uuid[] IS NULL OR n.property_id = ANY($4::uuid[]))
          AND NOT EXISTS (SELECT 1 FROM core.partner_note f WHERE f.correction_of = n.id)`,
      [noteId, user.organizationId, partnerId, user.propertyIds, user.actorId, body.note]);
    if (!rowCount) throw new NotFoundException('combinado não encontrado ou já encerrado');
    await audit(this.pool, user, 'PARTNER_NOTE_CLOSED', 'PARTNER', partnerId, { name, noteId });
    return { data: { id: noteId } };
  }

  private async partner(id: string, user: AuthPrincipal) {
    const { rows: [found] } = await this.pool.query<{ name: string }>(
      'SELECT name FROM core.partner WHERE id = $1 AND organization_id = $2', [id, user.organizationId]);
    if (!found) throw new NotFoundException('parceiro não encontrado');
    return found.name;
  }
}
