import {
  BadRequestException,
  Body,
  Controller,
  Get,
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
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  isUUID,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { requireAllFarms, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';
import { matchesAll, pageSizeOf, searchWords } from '../database/search';
import { closesOn } from './age.sql';

type Scoped = { user: AuthPrincipal };

const FARM_READERS = ['OPER', 'PROD', 'TECN', 'VETE', 'CERT', 'AUDI', 'ADMO', 'ADMP'];
const PROTOCOL_WRITERS = ['VETE', 'PROD', 'TECN'];
const HISTORY_TYPES = ['VACCINATION', 'TREATMENT', 'DIAGNOSIS'];

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
/** Campo que pode faltar, mas não pode vir como `null`. */
const given = () => ValidateIf((_, value) => value !== undefined);

const MIN_AGE = { message: 'idade mínima é um número inteiro de meses, de 0 a 360' };
const MAX_AGE = { message: 'idade máxima é um número inteiro de meses, de 0 a 360' };
const REPEAT = { message: 'o intervalo entre doses vai de 1 a 3650 dias' };
const NAME = { message: 'o nome da regra precisa ter de 2 a 120 letras' };
const PRODUCT = { message: 'escolha o produto' };

/** Campos que aceitam `null` para limpar: sexo, idades, intervalo e fazenda. */
class ProtocolLimitsDto {
  @IsOptional()
  @IsIn(['M', 'F'], { message: 'sexo deve ser M ou F' })
  sex?: 'M' | 'F' | null;

  @IsOptional() @IsInt(MIN_AGE) @Min(0, MIN_AGE) @Max(360, MIN_AGE)
  minAgeMonths?: number | null;

  @IsOptional() @IsInt(MAX_AGE) @Min(0, MAX_AGE) @Max(360, MAX_AGE)
  maxAgeMonths?: number | null;

  @IsOptional() @IsInt(REPEAT) @Min(1, REPEAT) @Max(3650, REPEAT)
  repeatDays?: number | null;

  @IsOptional()
  @IsUUID(undefined, { message: 'fazenda inválida' })
  propertyId?: string | null;
}

class CreateProtocolDto extends ProtocolLimitsDto {
  @Transform(trim) @IsString(NAME) @MinLength(2, NAME) @MaxLength(120, NAME)
  name: string;

  @IsString(PRODUCT) @MaxLength(80, PRODUCT)
  productCode: string;
}

class UpdateProtocolDto extends ProtocolLimitsDto {
  @given() @Transform(trim) @IsString(NAME) @MinLength(2, NAME) @MaxLength(120, NAME)
  name?: string;

  @given() @IsString(PRODUCT) @MaxLength(80, PRODUCT)
  productCode?: string;

  @given() @IsBoolean({ message: 'diga se a regra está ligada' })
  active?: boolean;
}

type Protocol = {
  id: string;
  name: string;
  productCode: string;
  sex: 'M' | 'F' | null;
  minAgeMonths: number | null;
  maxAgeMonths: number | null;
  repeatDays: number | null;
  propertyId: string | null;
  active: boolean;
};

const PROTOCOLS = `
  SELECT p.id, p.name, p.product_code AS "productCode", v.name AS "productName",
         v.active AS "productActive", p.sex, p.min_age_months AS "minAgeMonths",
         p.max_age_months AS "maxAgeMonths", p.repeat_days AS "repeatDays",
         p.property_id AS "propertyId", f.name AS "propertyName", p.active
    FROM core.health_protocol p
    JOIN core.vet_product v ON v.code = p.product_code
    LEFT JOIN core.property f ON f.id = p.property_id
   WHERE p.organization_id = $1`;

const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;

const uuidParam = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException('identificador inválido'),
});

/** Sanidade da fazenda em foco: exames, histórico e calendário. */
@Controller('health')
export class HealthController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Cada coleta com o resultado que vale: o dela, ou o que chegou depois. */
  @Get('exams')
  async exams(@Req() request: Scoped) {
    requireRole(request.user, FARM_READERS);
    const { organizationId, propertyId, timeZone } = request.user;
    const { rows } = await this.pool.query(
      `SELECT h.event_id AS "eventId", h.animal_id AS "animalId",
              tag.visual_tag_number AS "visualTagNumber",
              s.lifecycle_status AS "lifecycleStatus", s.quarantined,
              h.exam_type AS "examType",
              COALESCE(r.exam_result, h.exam_result) AS result,
              to_char(e.occurred_at AT TIME ZONE $3, 'YYYY-MM-DD') AS "collectedOn",
              to_char(r.occurred_at AT TIME ZONE $3, 'YYYY-MM-DD') AS "resultOn",
              CASE WHEN COALESCE(r.exam_result, h.exam_result) = 'PENDING'
                   THEN (now() AT TIME ZONE $3)::date - (e.occurred_at AT TIME ZONE $3)::date
              END AS "daysWaiting",
              u.name AS "actorName", r."actorName" AS "resultActorName",
              COALESCE(r.payload->>'lab', p.canonical_json->>'lab') AS lab,
              COALESCE(r.payload->>'documentId', p.canonical_json->>'documentId') AS "documentId",
              COALESCE(r.payload->>'note', p.canonical_json->>'note') AS note
         FROM read_model.health_record h
         JOIN core.event e ON e.id = h.event_id AND NOT e.corrected
         JOIN core.app_user u ON u.id = e.actor_id
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         LEFT JOIN LATERAL (
           SELECT x.exam_result, x.occurred_at, ru.name AS "actorName", rp.canonical_json AS payload
             FROM read_model.health_record x
             JOIN core.event re ON re.id = x.event_id AND NOT re.corrected
             JOIN core.app_user ru ON ru.id = re.actor_id
             LEFT JOIN core.event_payload rp ON rp.event_id = re.id
            WHERE x.result_of = h.event_id
            ORDER BY x.occurred_at DESC LIMIT 1
         ) r ON true
         LEFT JOIN read_model.animal_state s ON s.animal_id = h.animal_id
         LEFT JOIN core.animal_identifier tag
           ON tag.animal_id = h.animal_id AND tag.active AND tag.identifier_type = 'VISUAL'
        WHERE e.organization_id = $1 AND e.property_id = $2
          AND h.record_type = 'EXAM' AND h.result_of IS NULL
        ORDER BY e.occurred_at DESC, h.event_id DESC`,
      [organizationId, propertyId, timeZone],
    );
    return { data: rows };
  }

  /** Vacinas, tratamentos e diagnósticos, do mais novo para o mais antigo. */
  @Get('records')
  async records(
    @Req() request: Scoped,
    @Query('type') type?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('q') q?: string,
    @Query('page') rawPage?: string,
    @Query('product') product?: string,
    @Query('lot') lot?: string,
    @Query('paddock') paddock?: string,
    /** "1" = só o que ainda está em carência. */
    @Query('open') open?: string,
    @Query('pageSize') rawSize?: string,
  ) {
    requireRole(request.user, FARM_READERS);
    if (type && !HISTORY_TYPES.includes(type)) throw new BadRequestException('tipo desconhecido');
    if ((from && !isDay(from)) || (to && !isDay(to))) {
      throw new BadRequestException('datas no formato AAAA-MM-DD');
    }
    if (paddock && !isUUID(paddock)) throw new BadRequestException('pasto inválido');
    const one = (value: unknown) => typeof value === 'string' && value ? value : null;
    const { organizationId, propertyId, timeZone } = request.user;
    const pageSize = pageSizeOf(rawSize);
    const page = Math.min(100_000, Math.max(1, Math.trunc(Number(rawPage)) || 1));
    const { rows } = await this.pool.query(
      `SELECT h.event_id AS "eventId", h.record_type AS type, h.animal_id AS "animalId",
              tag.visual_tag_number AS "visualTagNumber", e.occurred_at AS "occurredAt",
              v.name AS "productName", h.dosage, h.condition,
              h.withdrawal_until AS "withdrawalUntil", u.name AS "actorName",
              p.canonical_json->>'documentId' AS "documentId",
              p.canonical_json->>'note' AS note,
              btrim(s.current_herd_lot) AS "herdLot", place.name AS "paddockName",
              count(*) OVER ()::int AS total
         FROM read_model.health_record h
         JOIN core.event e ON e.id = h.event_id AND NOT e.corrected
         JOIN core.app_user u ON u.id = e.actor_id
         LEFT JOIN core.event_payload p ON p.event_id = e.id
         LEFT JOIN core.vet_product v ON v.code = h.product_ref
         LEFT JOIN core.animal_identifier tag
           ON tag.animal_id = h.animal_id AND tag.active AND tag.identifier_type = 'VISUAL'
         -- Lote e pasto de agora, e só se o animal segue nesta fazenda.
         LEFT JOIN read_model.animal_state s
           ON s.animal_id = h.animal_id AND s.current_property_id = e.property_id
         LEFT JOIN core.paddock place ON place.id = s.current_paddock_id
        WHERE e.organization_id = $1 AND e.property_id = $2
          AND h.record_type = ANY($3::text[])
          AND ($4::date IS NULL OR (e.occurred_at AT TIME ZONE $6)::date >= $4::date)
          AND ($5::date IS NULL OR (e.occurred_at AT TIME ZONE $6)::date <= $5::date)
          AND ${matchesAll('$7', [
            'tag.visual_tag_number', 'v.name', 'h.condition', 'h.dosage', 'u.name',
            `p.canonical_json->>'note'`, 's.current_herd_lot', 'place.name',
            `CASE h.record_type WHEN 'VACCINATION' THEN 'aplicacao vacina' WHEN 'TREATMENT' THEN 'tratamento' ELSE 'diagnostico' END`,
          ])}
          AND ($9::text IS NULL OR h.product_ref = $9)
          AND ($10::text IS NULL OR btrim(s.current_herd_lot) = $10)
          AND ($11::uuid IS NULL OR s.current_paddock_id = $11)
          AND (NOT $12::boolean OR h.withdrawal_until > now())
        ORDER BY e.occurred_at DESC, h.event_id DESC
        LIMIT ${pageSize} OFFSET $8`,
      [
        organizationId, propertyId, type ? [type] : HISTORY_TYPES,
        from || null, to || null, timeZone, searchWords(q), (page - 1) * pageSize,
        one(product), one(lot), paddock || null, open === '1',
      ],
    );
    return {
      data: rows.map(({ total: _total, ...row }) => row),
      total: rows[0]?.total ?? 0,
      page,
      pageSize,
    };
  }

  @Get('protocols')
  async protocols(@Req() request: Scoped) {
    requireRole(request.user, FARM_READERS);
    const { rows } = await this.pool.query(
      `${PROTOCOLS} ORDER BY p.active DESC, p.name`, [request.user.organizationId]);
    return { data: rows };
  }

  @Post('protocols')
  async createProtocol(@Body() body: CreateProtocolDto, @Req() request: Scoped) {
    requireRole(request.user, PROTOCOL_WRITERS);
    const next: Protocol = {
      id: uuidv7(),
      name: body.name,
      productCode: body.productCode,
      sex: body.sex ?? null,
      minAgeMonths: body.minAgeMonths ?? null,
      maxAgeMonths: body.maxAgeMonths ?? null,
      repeatDays: body.repeatDays ?? null,
      propertyId: body.propertyId ?? null,
      active: true,
    };
    await this.check(request.user, next, true);
    await this.pool.query(
      `INSERT INTO core.health_protocol
         (id, name, product_code, sex, min_age_months, max_age_months,
          repeat_days, property_id, active, organization_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [...values(next), request.user.organizationId],
    );
    await audit(this.pool, request.user, 'HEALTH_PROTOCOL_CREATED', 'HEALTH_PROTOCOL', next.id, {
      name: next.name,
    });
    return { data: next };
  }

  @Patch('protocols/:id')
  async updateProtocol(
    @Param('id', uuidParam) id: string,
    @Body() body: UpdateProtocolDto,
    @Req() request: Scoped,
  ) {
    requireRole(request.user, PROTOCOL_WRITERS);
    const find = `${PROTOCOLS} AND p.id = $2`;
    const current = (await this.pool.query<Protocol>(find, [request.user.organizationId, id])).rows[0];
    if (!current) throw new NotFoundException('regra não encontrada');
    if (!current.propertyId || !request.user.propertyIds?.includes(current.propertyId)) {
      requireAllFarms(request.user);
    }
    // Ausente mantém; `null` limpa.
    const sent = Object.fromEntries(
      Object.entries(body).filter(([, value]) => value !== undefined));
    const next: Protocol = { ...current, ...sent, id };
    // Produto desligado depois não pode impedir de desligar a regra.
    await this.check(request.user, next, next.productCode !== current.productCode);
    await this.pool.query(
      `UPDATE core.health_protocol
          SET name = $2, product_code = $3, sex = $4, min_age_months = $5,
              max_age_months = $6, repeat_days = $7, property_id = $8, active = $9,
              updated_at = now()
        WHERE id = $1 AND organization_id = $10`,
      [...values(next), request.user.organizationId],
    );
    const saved = (await this.pool.query(find, [request.user.organizationId, id])).rows[0];
    const diff = changes(inWords(current), inWords(saved), PROTOCOL_FIELDS);
    if (Object.keys(diff.after).length) {
      await audit(this.pool, request.user, 'HEALTH_PROTOCOL_UPDATED', 'HEALTH_PROTOCOL', id,
        { name: next.name, fields: Object.keys(diff.after), ...diff });
    }
    return { data: next };
  }

  /**
   * Para cada regra ligada, os animais da fazenda que se encaixam e quando vence
   * a próxima dose. Idade máxima conta em meses completos, inclusive; na brucelose,
   * sai ao completar (`closesOn`). Quem ainda
   * não tem a idade mínima aparece com a data em que vai completar.
   */
  @Get('calendar')
  async calendar(@Req() request: Scoped) {
    requireRole(request.user, FARM_READERS);
    const { organizationId, propertyId, timeZone } = request.user;
    const [rules, animals] = await Promise.all([
      this.pool.query(
        `${PROTOCOLS} AND p.active AND (p.property_id IS NULL OR p.property_id = $2)
         ORDER BY p.name`,
        [organizationId, propertyId],
      ),
      this.pool.query(
        `WITH base AS (
           SELECT p.id AS protocol_id, p.min_age_months AS mi, p.max_age_months AS ma,
                  p.product_code AS product,
                  p.repeat_days AS rd, a.id AS animal_id, a.birth_date AS birth,
                  tag.visual_tag_number AS number,
                  (now() AT TIME ZONE $3)::date AS today,
                  -- dose tomada em outra fazenda também vale
                  (SELECT max((e.occurred_at AT TIME ZONE $3)::date)
                     FROM read_model.health_record h
                     JOIN core.event e ON e.id = h.event_id AND NOT e.corrected
                    WHERE h.animal_id = a.id AND h.product_ref = p.product_code
                      AND h.record_type IN ('VACCINATION', 'TREATMENT')) AS last_on
             FROM core.health_protocol p
             JOIN read_model.animal_state s
               ON s.current_property_id = $2 AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
             JOIN core.animal a ON a.id = s.animal_id AND (p.sex IS NULL OR a.sex = p.sex)
             LEFT JOIN core.animal_identifier tag
               ON tag.animal_id = a.id AND tag.active AND tag.identifier_type = 'VISUAL'
            WHERE p.organization_id = $1 AND p.active
              AND (p.property_id IS NULL OR p.property_id = $2)
         ), ages AS (
           SELECT *, ${closesOn('birth', 'ma', 'product')} AS closes,
                  CASE WHEN last_on IS NULL
                       THEN GREATEST(today, (birth + make_interval(months => mi))::date)
                       ELSE last_on + rd END AS due
             FROM base
         ), judged AS (
           SELECT *, CASE
                    WHEN rd IS NULL AND last_on IS NOT NULL THEN 'OK'
                    WHEN birth IS NULL AND (ma IS NOT NULL OR (mi IS NOT NULL AND last_on IS NULL))
                      THEN 'UNKNOWN'
                    WHEN due >= closes THEN 'OK'
                    WHEN due <= today THEN 'LATE'
                    WHEN due <= today + 30 THEN 'SOON'
                    ELSE 'OK' END AS status
             FROM ages
            WHERE closes IS NULL OR today < closes
         )
         SELECT protocol_id AS "protocolId", animal_id AS "animalId",
                number AS "visualTagNumber", status,
                to_char(CASE WHEN status <> 'UNKNOWN' AND (closes IS NULL OR due < closes)
                             THEN due END, 'YYYY-MM-DD') AS "dueOn",
                to_char(last_on, 'YYYY-MM-DD') AS "lastOn"
           FROM judged
          ORDER BY due NULLS LAST, length(number), number`,
        [organizationId, propertyId, timeZone],
      ),
    ]);
    const byRule = new Map<string, object[]>(rules.rows.map((rule) => [rule.id, []]));
    for (const { protocolId, ...animal } of animals.rows) byRule.get(protocolId)?.push(animal);
    return { data: rules.rows.map((rule) => ({ ...rule, animals: byRule.get(rule.id) })) };
  }

  private async check(user: AuthPrincipal, rule: Protocol, newProduct: boolean) {
    // Regra sem fazenda vale para todas: quem tem fazendas marcadas não mexe nela.
    if (!rule.propertyId || !user.propertyIds?.includes(rule.propertyId)) requireAllFarms(user);
    if (rule.minAgeMonths !== null && rule.maxAgeMonths !== null &&
        rule.maxAgeMonths < rule.minAgeMonths) {
      throw new BadRequestException('a idade máxima não pode ser menor que a mínima');
    }
    if (newProduct) {
      const product = await this.pool.query(
        `SELECT 1 FROM core.vet_product
          WHERE code = $1 AND active AND (organization_id IS NULL OR organization_id = $2)`,
        [rule.productCode, user.organizationId],
      );
      if (!product.rowCount) throw new BadRequestException('produto não encontrado ou desligado');
    }
    if (rule.propertyId) {
      const property = await this.pool.query(
        'SELECT 1 FROM core.property WHERE id = $1 AND organization_id = $2',
        [rule.propertyId, user.organizationId],
      );
      if (!property.rowCount) throw new NotFoundException('fazenda não encontrada');
    }
  }
}

/** Mesma ordem no INSERT e no UPDATE. */
const PROTOCOL_FIELDS = [
  'name', 'productName', 'sex', 'minAgeMonths', 'maxAgeMonths', 'repeatDays', 'propertyName', 'active',
] as const;

/** A regra como o "Quem mexeu" a mostra: nomes, nunca códigos. */
const inWords = (row: Record<string, unknown>): Record<string, unknown> => ({
  ...row,
  sex: row.sex === 'F' ? 'fêmeas' : row.sex === 'M' ? 'machos' : 'todos',
  propertyName: row.propertyName ?? 'todas as fazendas',
});

const values = (p: Protocol) => [
  p.id, p.name, p.productCode, p.sex, p.minAgeMonths, p.maxAgeMonths,
  p.repeatDays, p.propertyId, p.active,
];
