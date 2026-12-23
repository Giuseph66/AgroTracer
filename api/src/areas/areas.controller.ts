import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import { IsArray, IsNumber, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { RequirePermission } from '../auth/permission.decorator';
import { PG_POOL } from '../database/database.module';

class PaddockPointDto {
  @IsNumber()
  @Type(() => Number)
  x!: number;

  @IsNumber()
  @Type(() => Number)
  y!: number;
}

class CreatePaddockDto {
  @IsString()
  name!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PaddockPointDto)
  points!: PaddockPointDto[];
}

class UpdateBoundaryDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PaddockPointDto)
  points!: PaddockPointDto[];
}

@Controller('properties/:propertyId/paddocks')
export class AreasController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async list(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    const { rows } = await this.pool.query(
      `SELECT p.id, p.name, p.version, p.active,
              ROUND((ST_Area(p.geom::geography) / 10000.0)::numeric, 2) AS "areaHa",
              ST_AsGeoJSON(p.geom)::json AS geometry,
              COUNT(s.animal_id)::int AS "animalCount",
              COUNT(*) FILTER (WHERE s.quarantined OR s.withdrawal_until > now())::int AS "alertCount"
         FROM core.paddock p
         LEFT JOIN read_model.animal_state s ON s.current_paddock_id = p.id
          AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
        WHERE p.property_id = $1 AND p.active
        GROUP BY p.id
        ORDER BY p.name`,
      [propertyId],
    );
    return { data: rows };
  }

  @Get(':paddockId/animals')
  async animals(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Param('paddockId', new ParseUUIDPipe()) paddockId: string,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    const { rows } = await this.pool.query(
      `SELECT a.id AS "animalId", a.sex, a.breed_code AS "breedCode",
              s.lifecycle_status AS "lifecycleStatus",
              s.quarantined, s.withdrawal_until AS "withdrawalUntil",
              s.last_weight_kg AS "lastWeightKg",
              visual.visual_tag_number AS "visualTagNumber"
         FROM read_model.animal_state s
         JOIN core.animal a ON a.id = s.animal_id
         LEFT JOIN core.animal_identifier visual
           ON visual.animal_id = a.id AND visual.active
          AND visual.identifier_type = 'VISUAL'
        WHERE s.current_paddock_id = $1 AND s.current_property_id = $2
          AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')
        ORDER BY visual.visual_tag_number`,
      [paddockId, propertyId],
    );
    return { data: rows };
  }

  @Post()
  @RequirePermission('field.operate')
  async create(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Body() dto: CreatePaddockDto,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    if (dto.points.length < 3) {
      throw areaError('ERR-AREA-002', 'um piquete exige ao menos 3 pontos');
    }
    const sameName = await this.pool.query(
      `SELECT 1 FROM core.paddock
        WHERE property_id = $1 AND lower(name) = lower($2) LIMIT 1`,
      [propertyId, dto.name.trim()],
    );
    if (sameName.rows.length > 0) {
      throw areaError('ERR-AREA-005', 'já existe um pasto com este nome');
    }
    const closed = [...dto.points, dto.points[0]];
    const geojson = JSON.stringify({
      type: 'Polygon',
      coordinates: [closed.map((point) => [point.x, point.y])],
    });
    const { rows } = await this.pool.query(
      `INSERT INTO core.paddock (property_id, name, geom)
       SELECT $1, $2, ST_SetSRID(ST_GeomFromGeoJSON($3), 4674)
        WHERE ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON($3), 4674))
       RETURNING id, name, version,
         ROUND((ST_Area(geom::geography) / 10000.0)::numeric, 2) AS "areaHa",
         ST_AsGeoJSON(geom)::json AS geometry`,
      [propertyId, dto.name.trim(), geojson],
    );
    if (rows.length === 0) {
      throw areaError('ERR-AREA-003', 'polígono inválido ou autointersectante');
    }
    return rows[0];
  }

  /**
   * Redesenha o contorno de um piquete.
   *
   * A geometria anterior não é sobrescrita: ela é encerrada (`valid_to`) e
   * desativada, e o novo contorno entra como versão seguinte (Doc 4 — geometria
   * versionada). Assim continua possível responder "qual era o piquete quando
   * aquele animal estava nele", que é justamente o que uma auditoria pergunta.
   *
   * Os animais seguem no piquete: a identidade da área é o `id` da versão
   * corrente, então a nova versão herda os vínculos apontando para o mesmo
   * registro lógico.
   */
  @Put(':paddockId/boundary')
  @RequirePermission('field.operate')
  async updateBoundary(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Param('paddockId', new ParseUUIDPipe()) paddockId: string,
    @Body() dto: UpdateBoundaryDto,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    if (dto.points.length < 3) {
      throw areaError('ERR-AREA-002', 'um piquete exige ao menos 3 pontos');
    }

    const closed = [...dto.points, dto.points[0]];
    const geojson = JSON.stringify({
      type: 'Polygon',
      coordinates: [closed.map((point) => [point.x, point.y])],
    });

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // A geometria que sai precisa ser lida como texto antes do update: é ela
      // que será arquivada, e depois do UPDATE a linha já não a tem.
      const current = await client.query(
        `SELECT id, name, version, valid_from AS "validFrom",
                ST_AsEWKT(geom) AS "geomEwkt"
           FROM core.paddock
          WHERE id = $1 AND property_id = $2 AND active
          FOR UPDATE`,
        [paddockId, propertyId],
      );

      if (current.rowCount === 0) {
        throw new NotFoundException({
          code: 'ERR-AREA-004',
          message: 'piquete não encontrado',
        });
      }

      const valid = await client.query(
        `SELECT ST_IsValid(ST_SetSRID(ST_GeomFromGeoJSON($1), 4674)) AS ok`,
        [geojson],
      );
      if (!valid.rows[0]?.ok) {
        throw areaError('ERR-AREA-003', 'polígono inválido ou autointersectante');
      }

      const previous = current.rows[0];

      // A corrente sobe de versão primeiro. O arquivamento vem depois, senão
      // as duas linhas ficariam com a mesma versão e a chave única
      // (property_id, name, version) recusaria a inserção.
      const updated = await client.query(
        `UPDATE core.paddock
            SET geom = ST_SetSRID(ST_GeomFromGeoJSON($2), 4674),
                version = version + 1,
                valid_from = now()
          WHERE id = $1
        RETURNING id, name, version,
          ROUND((ST_Area(geom::geography) / 10000.0)::numeric, 2) AS "areaHa",
          ST_AsGeoJSON(geom)::json AS geometry`,
        [paddockId, geojson],
      );

      // Guarda o contorno que saiu como registro histórico inativo.
      await client.query(
        `INSERT INTO core.paddock
           (property_id, name, geom, version, valid_from, valid_to, active)
         VALUES ($1, $2, ST_GeomFromEWKT($3), $4, $5, now(), false)`,
        [
          propertyId,
          previous.name,
          previous.geomEwkt,
          previous.version,
          previous.validFrom,
        ],
      );

      await client.query('COMMIT');
      return updated.rows[0];
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  /** Contornos anteriores deste piquete, do mais recente para o mais antigo. */
  /**
   * Rodízio: em cada pasto, desde quando há gado ou desde quando está vazio,
   * pelas mudanças de pasto registradas. Sem registro que feche com o que está
   * lá hoje, a data vem nula: o sistema não sabe.
   */
  @Get('rotation')
  async rotation(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    const { organizationId, timeZone } = request.user;
    const [spans, now] = await Promise.all([
      // Cada estada de um animal num pasto. Sai dele quem muda de pasto, embarca,
      // entra em outra fazenda, morre ou é abatido.
      this.pool.query<{ paddock: string; start: Date; finish: Date | null }>(
        `WITH mine AS (
           SELECT id::text AS id FROM core.paddock WHERE property_id = $1 AND active
         ), changes AS (
           SELECT e.animal_id, e.occurred_at AS at, p.canonical_json->>'paddockId' AS paddock
             FROM core.event e JOIN core.event_payload p ON p.event_id = e.id
            WHERE e.organization_id = $2 AND e.event_type = 'PADDOCK_CHANGE'
         ), movers AS (
           SELECT DISTINCT animal_id FROM changes WHERE paddock IN (SELECT id FROM mine)
         ), moves AS (
           SELECT * FROM changes WHERE animal_id IN (SELECT animal_id FROM movers)
           UNION ALL
           SELECT animal_id, occurred_at, NULL FROM core.event
            WHERE animal_id IN (SELECT animal_id FROM movers)
              AND event_type IN ('DEATH', 'SLAUGHTER', 'PROPERTY_ENTRY', 'PROPERTY_EXIT')
           UNION ALL
           SELECT sa.animal_id, s.dispatched_at, NULL
             FROM core.shipment s JOIN core.shipment_animal sa ON sa.shipment_id = s.id
            WHERE sa.animal_id IN (SELECT animal_id FROM movers) AND s.dispatched_at IS NOT NULL
              AND s.status <> 'CANCELLED' AND sa.discrepancy IS DISTINCT FROM 'EXCESS'
         ), span AS (
           SELECT paddock, at AS start, lead(at) OVER (PARTITION BY animal_id ORDER BY at) AS finish
             FROM moves
         )
         SELECT paddock, start, finish FROM span WHERE paddock IN (SELECT id FROM mine) ORDER BY paddock, start`,
        [propertyId, organizationId]),
      this.pool.query<{ paddock: string; occupied: boolean }>(
        `SELECT p.id::text AS paddock, EXISTS (
                  SELECT 1 FROM read_model.animal_state s
                   WHERE s.current_paddock_id = p.id AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED')) AS occupied
           FROM core.paddock p WHERE p.property_id = $1 AND p.active`,
        [propertyId]),
    ]);
    // Último período seguido com gado: estadas que se encostam são um só.
    const last = new Map<string, { since: number; until: number }>();
    for (const { paddock, start, finish } of spans.rows) {
      const from = start.getTime();
      const to = finish?.getTime() ?? Infinity;
      const open = last.get(paddock);
      if (open && from <= open.until) open.until = Math.max(open.until, to);
      else last.set(paddock, { since: from, until: to });
    }
    const day = new Intl.DateTimeFormat('en-CA', { timeZone });
    return {
      data: now.rows.map(({ paddock, occupied }) => {
        const found = last.get(paddock);
        const at = !found ? null : occupied
          ? found.until === Infinity ? found.since : null
          : found.until === Infinity ? null : found.until;
        return { paddockId: paddock, occupied, since: at === null ? null : day.format(at) };
      }),
    };
  }

  @Get(':paddockId/history')
  async history(
    @Param('propertyId', new ParseUUIDPipe()) propertyId: string,
    @Param('paddockId', new ParseUUIDPipe()) paddockId: string,
    @Req() request: { user: AuthPrincipal },
  ) {
    await this.assertOwn(propertyId, request.user);
    const { rows } = await this.pool.query(
      `SELECT p.id, p.name, p.version, p.active,
              p.valid_from AS "validFrom", p.valid_to AS "validTo",
              ROUND((ST_Area(p.geom::geography) / 10000.0)::numeric, 2) AS "areaHa",
              ST_AsGeoJSON(p.geom)::json AS geometry
         FROM core.paddock p
         JOIN core.paddock current ON current.id = $1
        WHERE p.property_id = $2 AND p.name = current.name
        ORDER BY p.version DESC, p.valid_from DESC`,
      [paddockId, propertyId],
    );
    return { data: rows };
  }

  /** Contorno de piquete é coordenada de propriedade (P3): só a própria organização. */
  private async assertOwn(propertyId: string, user: AuthPrincipal) {
    requireRole(user, FARM_STAFF);
    if (propertyId === user.propertyId) return;
    const { rowCount } = await this.pool.query(
      `SELECT 1 FROM core.property WHERE id::text = $1 AND organization_id = $2
          AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))`,
      [propertyId, user.organizationId, user.propertyIds],
    );
    if (!rowCount) throw new NotFoundException('propriedade não encontrada');
  }
}

function areaError(code: string, message: string) {
  return new BadRequestException({ code, message });
}
