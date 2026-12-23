import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsUUID,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Pool } from 'pg';

import { ApiKeyReadable } from '../auth/api-key';
import { rolesIn } from '../auth/access';
import { conflictsHidden, hiddenFor, planHides } from '../plans/plan';
import { AuthPrincipal } from '../auth/auth.types';
import { conflictInFarms, deviceInFarms, sameContent } from '../auth/farm-scope';
import { FARM_STAFF, requireAllFarms, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { eventName, matchesAll, pageSizeOf, searchWords } from '../database/search';
import { assertRoom, lockOrganization } from '../plans/limits';
import { changes } from '../database/changes';
import { insertProperty, needsApproval } from '../plans/properties';
import { EventType } from '../events/event.dto';
import { shownPayload } from '../tracking/tracking.service';

type Scoped = { user: AuthPrincipal };

class CreatePropertyDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  municipality: string;

  @Matches(/^[A-Z]{2}$/)
  uf: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  stateRegistration?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  officialPropertyCode?: string;
}

/** Tira espaços; campo apagado vira nulo. */
const Trim = () => Transform(({ value }) =>
  typeof value === 'string' ? value.trim() || null : value);
/** Campo que não pode ficar vazio: nulo é erro, ausente não muda nada. */
const sent = (_: unknown, value: unknown) => value !== undefined;

class UpdatePropertyDto {
  @Trim() @ValidateIf(sent)
  @IsString({ message: 'informe o nome da fazenda' })
  @MinLength(2, { message: 'o nome precisa de pelo menos 2 letras' })
  @MaxLength(120, { message: 'nome longo demais' })
  name?: string;

  @Trim() @ValidateIf(sent)
  @IsString({ message: 'informe o município' })
  @MinLength(2, { message: 'o município precisa de pelo menos 2 letras' })
  @MaxLength(80, { message: 'município longo demais' })
  municipality?: string;

  @ValidateIf(sent)
  @Matches(/^[A-Z]{2}$/, { message: 'escolha a UF' })
  uf?: string;

  @Trim() @IsOptional()
  @IsString({ message: 'inscrição estadual inválida' })
  @MaxLength(30, { message: 'inscrição estadual longa demais' })
  stateRegistration?: string | null;

  @Trim() @IsOptional()
  @IsString({ message: 'código oficial inválido' })
  @MaxLength(30, { message: 'código oficial longo demais' })
  officialPropertyCode?: string | null;

  @IsOptional()
  @IsNumber({}, { message: 'latitude inválida' })
  @Min(-90, { message: 'latitude fora do mapa' })
  @Max(90, { message: 'latitude fora do mapa' })
  lat?: number | null;

  @IsOptional()
  @IsNumber({}, { message: 'longitude inválida' })
  @Min(-180, { message: 'longitude fora do mapa' })
  @Max(180, { message: 'longitude fora do mapa' })
  lon?: number | null;

  @ValidateIf(sent)
  @IsBoolean({ message: 'informe se a fazenda está em uso' })
  active?: boolean;
}

const PROPERTY_COLUMNS: Record<keyof UpdatePropertyDto, string> = {
  name: 'name', municipality: 'municipality', uf: 'uf',
  stateRegistration: 'state_registration', officialPropertyCode: 'official_property_code',
  lat: 'lat', lon: 'lon', active: 'active',
};

class ResolveConflictDto {
  @IsIn(['RESOLVED', 'DISCARDED'])
  outcome: 'RESOLVED' | 'DISCARDED';

  @IsString()
  @MinLength(3)
  @MaxLength(300)
  note: string;
}

class ResolveManyDto extends ResolveConflictDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  ids: string[];
}

const ONE_BY_ONE = /^(SLAUGHTER|DEATH|SHIPMENT_)/;

/** Quem lê a operação da fazenda; transportador e frigorífico veem só embarques. */
const FARM_READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];

const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;

/** `?q=a&q=b` chega como lista; busca é sempre um texto só. */
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

/** Consultas e cadastros de gestão, usados só pelo site. */
@Controller()
export class ManagementController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Números do painel. Tudo sai das projeções — nada é estimado aqui. */
  @Get('dashboard')
  async dashboard(@Req() request: Scoped) {
    requireRole(request.user, FARM_READERS);
    const { propertyId, organizationId } = request.user;
    const [herd, shipments, activity, types, paddocks, open] = await Promise.all([
      this.pool.query(
        `SELECT count(*) FILTER (WHERE alive)::int AS animals,
                count(*) FILTER (WHERE alive AND sex = 'F')::int AS females,
                count(*) FILTER (WHERE alive AND sex = 'M')::int AS males,
                count(*) FILTER (WHERE alive AND withdrawal_until > now())::int AS "inWithdrawal",
                count(*) FILTER (WHERE alive AND quarantined)::int AS quarantined,
                count(*) FILTER (WHERE lifecycle_status = 'IN_TRANSIT')::int AS "inTransit",
                count(*) FILTER (WHERE lifecycle_status = 'DEAD')::int AS dead,
                count(*) FILTER (WHERE alive AND NOT has_rfid)::int AS "withoutRfid",
                count(*) FILTER (WHERE alive AND official_animal_id IS NULL)::int AS "withoutOfficial",
                count(*) FILTER (WHERE alive AND last_weight_at IS NULL)::int AS "neverWeighed",
                count(*) FILTER (WHERE alive AND last_weight_at < now() - interval '60 days')::int AS "weighedLongAgo",
                count(*) FILTER (WHERE alive AND current_paddock_id IS NULL)::int AS "withoutPaddock",
                round(avg(last_weight_kg) FILTER (WHERE alive), 1) AS "averageWeightKg",
                round(sum(last_weight_kg) FILTER (WHERE alive), 0) AS "totalWeightKg",
                round(avg(gmd_kg_day) FILTER (WHERE alive), 3) AS "averageGmd"
           FROM (
             SELECT a.sex, a.official_animal_id, s.*,
                    s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT') AS alive,
                    EXISTS (SELECT 1 FROM core.animal_identifier i
                             WHERE i.animal_id = a.id AND i.active
                               AND i.identifier_type = 'RFID') AS has_rfid
               FROM core.animal a
               JOIN read_model.animal_state s ON s.animal_id = a.id
              WHERE s.current_property_id = $1
           ) herd`,
        [propertyId],
      ),
      this.pool.query(
        `SELECT count(*) FILTER (WHERE status = 'DISPATCHED')::int AS "inTransit",
                count(*) FILTER (WHERE status = 'DISPATCHED' AND gta_number IS NULL)::int AS "withoutGta",
                count(*) FILTER (WHERE status = 'RECEIVED_WITH_DISCREPANCY' AND EXISTS (
                  -- resolvido deixa de cobrar: o animal apareceu ou teve baixa
                  SELECT 1 FROM core.shipment_animal sa
                    JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
                   WHERE sa.shipment_id = shipment.id AND sa.discrepancy = 'MISSING'
                     AND st.lifecycle_status = 'IN_TRANSIT'))::int AS "withDiscrepancy"
           FROM core.shipment
          WHERE origin_property_id = $1 OR destination_property_id = $1`,
        [propertyId],
      ),
      this.pool.query(
        `SELECT to_char(day, 'YYYY-MM-DD') AS day, count(e.id)::int AS count
           FROM generate_series(
             (now() AT TIME ZONE $3)::date - 29,
             (now() AT TIME ZONE $3)::date, interval '1 day') day
           LEFT JOIN core.event e
             ON e.organization_id = $1 AND e.property_id = $2
            AND NOT (e.event_type = ANY($4::text[]))
            AND (e.occurred_at AT TIME ZONE $3)::date = day::date
          GROUP BY day ORDER BY day`,
        [organizationId, propertyId, request.user.timeZone, hiddenFor(request.user)],
      ),
      this.pool.query(
        `SELECT event_type AS type, count(*)::int AS count
           FROM core.event
          WHERE organization_id = $1 AND property_id = $2
            AND occurred_at > now() - interval '30 days'
            AND NOT (event_type = ANY($3::text[]))
          GROUP BY event_type ORDER BY count DESC`,
        [organizationId, propertyId, hiddenFor(request.user)],
      ),
      this.pool.query(
        `SELECT p.id, p.name, count(s.animal_id)::int AS count
           FROM core.paddock p
           LEFT JOIN read_model.animal_state s ON s.current_paddock_id = p.id
            AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
          WHERE p.property_id = $1 AND p.active
          GROUP BY p.id ORDER BY count DESC, p.name`,
        [propertyId],
      ),
      this.pool.query(
        `SELECT
           (SELECT count(*)::int FROM core.sync_conflict c
              JOIN core.ingestion_verdict v ON v.event_id = c.event_id
              JOIN core.device d ON d.id = v.device_id
             WHERE c.resolution_status = 'OPEN' AND d.organization_id = $1
               AND ${conflictInFarms('$2', '$3')}
               AND NOT COALESCE(c.detail->>'eventType' = ANY($4::text[]), false)) AS conflicts,
           (SELECT count(*)::int FROM core.device d
             WHERE organization_id = $1 AND kind = 'MOBILE' AND status = 'ACTIVE' AND released_at IS NULL
               AND ${deviceInFarms('$2', '$3')}) AS devices,
           (SELECT count(*)::int FROM core.blockchain_anchor a
              JOIN core.event e ON e.id = a.subject_id
             WHERE e.organization_id = $1 AND a.status <> 'CONFIRMED'
               AND ($2::uuid[] IS NULL OR e.property_id = ANY($2::uuid[]))) AS "unprovenEvents"`,
        [organizationId, request.user.propertyIds, request.user.actorId, conflictsHidden(request.user)],
      ),
    ]);
    return {
      data: {
        herd: herd.rows[0],
        // Nulo, e não zero: a tela esconde o bloco do que o plano não mostra.
        shipments: planHides(request.user.plan, 'SHIPMENTS') ? null : shipments.rows[0],
        activity: activity.rows,
        eventTypes: types.rows,
        paddocks: planHides(request.user.plan, 'PADDOCKS') ? [] : paddocks.rows,
        ...open.rows[0],
      },
    };
  }

  /** Diário de registros da propriedade, com filtros e paginação. */
  @Get('events')
  async events(
    @Req() request: Scoped,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('page') rawPage?: string,
    /** Só os registros de quem pergunta (página de perfil). */
    @Query('mine') mine?: string,
    @Query('pageSize') rawSize?: string,
  ) {
    requireRole(request.user, FARM_READERS);
    if (type && !(type in EventType)) throw new BadRequestException('tipo desconhecido');
    if ((from && !isDay(from)) || (to && !isDay(to))) {
      throw new BadRequestException('datas no formato AAAA-MM-DD');
    }
    const pageSize = pageSizeOf(rawSize);
    const page = Math.min(100_000, Math.max(1, Math.trunc(Number(rawPage)) || 1));
    const { rows } = await this.pool.query(
      `SELECT e.id AS "eventId", e.event_type AS "eventType",
              e.animal_id AS "animalId", e.subject_id AS "subjectId",
              e.occurred_at AS "occurredAt", e.recorded_at AS "recordedAt",
              e.source_system AS "sourceSystem", e.corrected,
              e.payload_hash AS "payloadHash", ${shownPayload('e', 'p.canonical_json')} AS payload,
              u.name AS "actorName", d.label AS "deviceLabel",
              visual.visual_tag_number AS "visualTagNumber",
              a.status AS "anchorStatus", count(*) OVER ()::int AS total
         FROM core.event e
         JOIN core.app_user u ON u.id = e.actor_id
         JOIN core.device d ON d.id = e.device_id
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         LEFT JOIN core.blockchain_anchor a
           ON a.subject_id = e.id AND a.subject_type = 'EVENT'
         -- Só para a busca: o detalhe da linha mostra o nome do produto e do pasto.
         LEFT JOIN core.vet_product product ON product.code = p.canonical_json->>'productRef'
         LEFT JOIN core.paddock place
           ON place.id::text = p.canonical_json->>'paddockId' AND place.property_id = e.property_id
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = e.animal_id AND visual.active
          AND visual.identifier_type = 'VISUAL'
        WHERE e.organization_id = $1 AND e.property_id = $2
          AND ($3::text IS NULL OR e.event_type = $3)
          AND ($4::date IS NULL OR
               (e.occurred_at AT TIME ZONE $8)::date >= $4::date)
          AND ($5::date IS NULL OR
               (e.occurred_at AT TIME ZONE $8)::date <= $5::date)
          AND ${matchesAll('$6', [
            'visual.visual_tag_number', 'u.name', 'd.label', `p.canonical_json->>'note'`,
            `p.canonical_json->>'condition'`, `p.canonical_json->>'herdLot'`,
            'product.name', 'place.name', eventName('e.event_type'),
          ])}
          AND ($9::uuid IS NULL OR e.actor_id = $9)
          AND NOT (e.event_type = ANY($10::text[]))
        ORDER BY e.occurred_at DESC, e.id DESC
        LIMIT ${pageSize} OFFSET $7`,
      [
        request.user.organizationId, request.user.propertyId, type || null,
        from || null, to || null, searchWords(q), (page - 1) * pageSize,
        request.user.timeZone, mine === '1' ? request.user.actorId : null,
        hiddenFor(request.user),
      ],
    );
    return {
      data: rows.map(({ total: _total, ...row }) => row),
      total: rows[0]?.total ?? 0,
      page,
      pageSize,
    };
  }

  @Get('properties')
  @ApiKeyReadable()
  async properties(@Req() request: Scoped) {
    // Traz a coordenada da fazenda (P3): motorista e consulta pública não veem.
    if (!FARM_STAFF.some((role) => request.user.roles.includes(role))) return { data: [] };
    const { rows } = await this.pool.query(
      `SELECT p.id, p.name, p.municipality, p.uf,
              p.state_registration AS "stateRegistration",
              p.official_property_code AS "officialPropertyCode",
              p.lat::float8 AS lat, p.lon::float8 AS lon, p.active,
              count(s.animal_id) FILTER (
                WHERE s.lifecycle_status IN ('ACTIVE', 'QUARANTINED'))::int AS "animalCount"
         FROM core.property p
         LEFT JOIN read_model.animal_state s ON s.current_property_id = p.id
        WHERE p.organization_id = $1 AND ($2::uuid[] IS NULL OR p.id = ANY($2::uuid[]))
        GROUP BY p.id ORDER BY p.created_at, p.name`,
      [request.user.organizationId, request.user.propertyIds],
    );
    // A lista escolhe a fazenda em foco; o ponto exato é do cadastro (P3).
    if (rolesIn(request.user.grants, 'REGISTRY', 'READ').length === 0) {
      return { data: rows.map((row) => ({ ...row, lat: null, lon: null })) };
    }
    return { data: rows };
  }

  /**
   * Destinos possíveis de um embarque. Fazenda de outro cliente só aparece para
   * quem já sabe o código oficial inteiro: procurar por nome mostraria a lista
   * de clientes da plataforma. Dela sai só nome e município (Doc 11 §3).
   */
  @Get('properties/search')
  async searchProperties(@Req() request: Scoped, @Query('q') q = '') {
    requireRole(request.user, FARM_STAFF);
    const term = text(q);
    if (term.length < 2) return { data: [] };
    const { rows } = await this.pool.query(
      `SELECT p.id, p.name, p.municipality, p.uf,
              (p.organization_id = $2) AS own
         FROM core.property p
         JOIN core.organization o ON o.id = p.organization_id AND o.status = 'ACTIVE'
        WHERE p.id <> $3 AND p.active AND (p.official_property_code = $1
              OR (p.organization_id = $2 AND (p.name ILIKE '%' || $1 || '%'
                  OR p.municipality ILIKE '%' || $1 || '%')))
        ORDER BY own DESC, p.name LIMIT 20`,
      [term, request.user.organizationId, request.user.propertyId],
    );
    return { data: rows };
  }

  /** Fazenda nova passa pelo administrador do sistema (Doc 26): direto, só em suporte. */
  @Post('properties')
  async createProperty(@Body() body: CreatePropertyDto, @Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO']);
    requireAllFarms(request.user);
    if (!request.user.support) {
      throw new ConflictException({
        code: 'ERR-PLAN-FARM-APPROVAL',
        message: 'fazenda nova precisa de autorização; faça o pedido em Propriedades',
      });
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockOrganization(client, request.user.organizationId);
      await assertRoom(client, request.user.organizationId, 'farms');
      const created = await insertProperty(client, request.user.organizationId, body, request.user.actorId);
      await audit(client, request.user, 'PROPERTY_CREATED', 'PROPERTY', created.id, { name: body.name });
      await client.query('COMMIT');
      return { data: created };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  @Patch('properties/:id')
  async updateProperty(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdatePropertyDto,
    @Req() request: Scoped,
  ) {
    requireRole(request.user, ['PROD', 'ADMO']);
    const fields = (Object.keys(PROPERTY_COLUMNS) as (keyof UpdatePropertyDto)[])
      .filter((key) => body[key] !== undefined);
    if (fields.length === 0) throw new BadRequestException('nada para mudar');
    // Ponto do mapa é o par: os dois números ou nenhum.
    if ((body.lat === undefined) !== (body.lon === undefined) ||
        (body.lat === null) !== (body.lon === null)) {
      throw new BadRequestException('informe latitude e longitude juntas');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockOrganization(client, request.user.organizationId);
      // Trava as fazendas da organização: duas desativações ao mesmo tempo
      // não podem deixá-la sem nenhuma.
      const { rows: mine } = await client.query(
        `SELECT id, name, municipality, active, uf, state_registration AS "stateRegistration",
                official_property_code AS "officialPropertyCode", lat, lon
           FROM core.property WHERE organization_id = $1 ORDER BY id FOR UPDATE`,
        [request.user.organizationId],
      );
      const target = mine.find((row) => row.id === id.toLowerCase());
      if (!target || (request.user.propertyIds && !request.user.propertyIds.includes(target.id))) {
        throw new NotFoundException('fazenda não encontrada');
      }
      // Trocar o que identifica a fazenda, ou reativar, faria uma parada virar outra.
      if (!request.user.support && needsApproval(target, body)) {
        throw new ConflictException({
          code: 'ERR-PLAN-FARM-APPROVAL',
          message: 'essa mudança precisa de autorização; faça o pedido em Propriedades',
        });
      }
      if (body.active === true && !target.active) {
        await assertRoom(client, request.user.organizationId, 'farms');
      }
      if (body.active === false && target.active) {
        if (!mine.some((row) => row.active && row.id !== target.id)) {
          throw new ConflictException('esta é a única fazenda em uso. Cadastre ou reative outra antes.');
        }
        const { rows: [busy] } = await client.query(
          `SELECT
             (SELECT count(*)::int FROM read_model.animal_state
               WHERE current_property_id = $1
                 AND lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')) AS animals,
             (SELECT count(*)::int FROM core.shipment
               WHERE destination_property_id = $1 AND status = 'DISPATCHED') AS arriving`,
          [id],
        );
        if (busy.animals > 0) {
          throw new ConflictException(
            `esta fazenda ainda tem ${busy.animals} ${busy.animals === 1 ? 'animal' : 'animais'}. Embarque ou dê baixa antes de desativar.`);
        }
        if (busy.arriving > 0) {
          throw new ConflictException('há gado em viagem para esta fazenda. Receba ou cancele antes.');
        }
      }
      await client.query(
        `UPDATE core.property
            SET ${fields.map((key, index) => `${PROPERTY_COLUMNS[key]} = $${index + 2}`).join(', ')}
          WHERE id = $1`,
        [id, ...fields.map((key) => body[key])],
      );
      const { rows: [saved] } = await client.query(
        `SELECT name, municipality, active, uf, state_registration AS "stateRegistration",
                official_property_code AS "officialPropertyCode", lat, lon
           FROM core.property WHERE id = $1`, [id]);
      // Inscrições e posição (P3) aparecem só como "mudou".
      const moved = fields.filter((key) =>
        String(target[key] ?? '') !== String((saved as Record<string, unknown>)[key] ?? ''));
      if (moved.length) {
        await audit(client, request.user, 'PROPERTY_UPDATED', 'PROPERTY', id, {
          name: saved.name, fields: moved,
          // `farmClosed` procura aqui quando a fazenda foi desativada.
          ...(moved.includes('active') && { active: saved.active }),
          ...changes(target, saved, ['name', 'municipality', 'uf', 'active']),
        });
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException({
          code: 'ERR-PRO-001',
          message: 'já existe propriedade com esta inscrição estadual',
        });
      }
      throw error;
    } finally {
      client.release();
    }
    return { data: { id } };
  }

  /**
   * Encerra uma pendência. O evento recusado não vira aceito por aqui: quem
   * resolve registra de novo do jeito certo e deixa escrito o que foi feito.
   */
  @Post('sync/conflicts/:id/resolve')
  @HttpCode(200)
  async resolve(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: ResolveConflictDto,
    @Req() request: Scoped,
  ) {
    const [done] = await this.closeConflicts(request.user, [id], body);
    return { data: done };
  }

  /** Várias de uma vez, só quando são o mesmo registro repetido. */
  @Post('sync/conflicts/resolve-many')
  @HttpCode(200)
  async resolveMany(@Body() body: ResolveManyDto, @Req() request: Scoped) {
    return { data: await this.closeConflicts(request.user, body.ids, body) };
  }

  private async closeConflicts(user: AuthPrincipal, ids: string[], body: ResolveConflictDto) {
    requireRole(user, ['PROD', 'TECN', 'ADMO']);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ id: string; type: string; event: string | null; same: string }>(
        `SELECT c.id, c.conflict_type AS type, c.detail->>'eventType' AS event, ${sameContent('c')} AS same
           FROM core.sync_conflict c
           JOIN core.ingestion_verdict v ON v.event_id = c.event_id
           JOIN core.device d ON d.id = v.device_id
          WHERE c.id = ANY($1::uuid[]) AND c.resolution_status = 'OPEN' AND d.organization_id = $2
            AND ${conflictInFarms('$3', '$4')}
            -- o que a pessoa não vê também não encerra
            AND NOT COALESCE(c.detail->>'eventType' = ANY($5::text[]), false)
          FOR UPDATE OF c`,
        [ids, user.organizationId, user.propertyIds, user.actorId, conflictsHidden(user)],
      );
      if (rows.length !== ids.length) throw new NotFoundException('pendência não encontrada ou já resolvida');
      if (rows.length > 1) {
        if (new Set(rows.map((row) => row.same)).size > 1) {
          throw new BadRequestException('só dá para resolver juntas as pendências do mesmo registro repetido');
        }
        if (ONE_BY_ONE.test(rows[0]!.event ?? '')) {
          throw new BadRequestException('abate, morte e embarque se resolvem um por vez');
        }
      }
      await client.query(
        `UPDATE core.sync_conflict
            SET resolution_status = $2, resolved_by = $3, resolved_at = now(), resolution_note = $4
          WHERE id = ANY($1::uuid[])`,
        [ids, body.outcome, user.actorId, body.note.trim()],
      );
      for (const row of rows) {
        await audit(client, user, 'CONFLICT_RESOLVED', 'CONFLICT', row.id, {
          outcome: body.outcome, note: body.note.trim(), type: row.type,
        });
      }
      await client.query('COMMIT');
      return rows.map((row) => ({ id: row.id, type: row.type }));
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Colunas do Doc 7 §3 que ainda não têm permissão própria no catálogo. */
