import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException,
  Param, ParseUUIDPipe, Post, Query, Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ArrayMaxSize, IsArray } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, onlyDrives, refuseSupport, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { SettingsService } from '../settings/settings.service';
import { ShipmentsController } from '../shipments/shipments.controller';
import { distanceKm, Fix, LIVE_MS, plausible, thin } from './track';

type Scoped = { user: AuthPrincipal };

class PositionsDto {
  // Os pontos são conferidos um a um: um ponto ruim não pode travar a fila do celular.
  @IsArray({ message: 'mande a lista de pontos' })
  @ArrayMaxSize(500, { message: 'no máximo 500 pontos por vez' })
  points: unknown[];
}

const tripPipe = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException('identificador de viagem inválido'),
});

/** Por quanto tempo depois da chegada ainda se aceita o que ficou no celular. */
const LATE_MS = 7 * 24 * 60 * 60_000;

const notFound = () => new NotFoundException('viagem não encontrada');

/** Ponto como veio do celular; nulo = sem lugar ou sem hora, não serve. */
function received(raw: unknown) {
  const point = (raw ?? {}) as Record<string, unknown>;
  const { lat, lon } = point;
  const at = typeof point.recordedAt === 'string' ? Date.parse(point.recordedAt) : NaN;
  if (typeof lat !== 'number' || typeof lon !== 'number' || !(Math.abs(lat) <= 90) ||
      !(Math.abs(lon) <= 180) || (lat === 0 && lon === 0) || Number.isNaN(at)) return null;
  // O Android manda -1 quando não sabe: vira "não sei".
  const known = (value: unknown, max: number) =>
    typeof value === 'number' && value >= 0 && value <= max ? value : null;
  return {
    lat, lon, at: new Date(at), accuracy: known(point.accuracyM, 1_000_000),
    speed: known(point.speedKmh, 1000), heading: known(point.heading, 360),
  };
}

const FIX = `lat::float8 AS lat, lon::float8 AS lon, recorded_at AS "recordedAt",
  received_at AS "receivedAt", round(speed_kmh::numeric, 1)::float8 AS "speedKmh"`;

const isLive = (fix: Fix | undefined) => !!fix && Date.now() - fix.recordedAt.getTime() < LIVE_MS;

/** O celular do motorista é o rastreador. Coordenada nunca vai para o log. */
@Controller()
export class TrackingController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
    private readonly modules: ModuleRef,
  ) {}

  @Post('shipments/:shipmentId/positions')
  @HttpCode(200)
  async positions(
    @Param('shipmentId', tripPipe) shipmentId: string,
    @Body() body: PositionsDto, @Req() request: Scoped,
  ) {
    const { user } = request;
    requireRole(user, ['TRAN']);
    refuseSupport(user, 'mandar a posição do caminhão');
    const { rows } = await this.pool.query(
      `SELECT s.status, s.dispatched_at AS "dispatchedAt",
              COALESCE(s.received_at, s.cancelled_at) AS "endedAt"
         FROM core.shipment s
         JOIN core.property o ON o.id = s.origin_property_id
         JOIN core.driver d ON d.id = s.driver_id
        WHERE s.id = $1 AND s.status <> 'DRAFT' AND d.active
          AND d.user_id = $2 AND d.organization_id = $3 AND o.organization_id = $3`,
      [shipmentId, user.actorId, user.organizationId]);
    const trip = rows[0];
    if (!trip) throw notFound();
    const tripOpen = trip.status === 'DISPATCHED';
    if (!(await this.settings.get(user.organizationId))['tracking.enabled']) {
      return { data: { saved: 0, tripOpen } };
    }
    // Chegou onde não havia sinal: o fim do caminho sobe depois, mas só o que é da viagem.
    const latest = tripOpen ? Date.now() + 5 * 60_000 : new Date(trip.endedAt).getTime();
    if (!tripOpen && Date.now() - latest > LATE_MS) return { data: { saved: 0, tripOpen } };
    const points = body.points.map(received).filter((point) => point !== null)
      .filter((point) => point.at.getTime() <= latest && point.at >= trip.dispatchedAt);
    if (!points.length) return { data: { saved: 0, tripOpen } };
    const { rowCount } = await this.pool.query(
      `INSERT INTO core.shipment_position
         (shipment_id, user_id, recorded_at, lat, lon, accuracy_m, speed_kmh, heading)
       SELECT $1, $2, p.* FROM unnest(
         $3::timestamptz[], $4::numeric[], $5::numeric[], $6::real[], $7::real[], $8::real[]) AS p
       ON CONFLICT DO NOTHING`,
      [shipmentId, user.actorId,
        points.map((p) => p.at), points.map((p) => p.lat), points.map((p) => p.lon),
        points.map((p) => p.accuracy), points.map((p) => p.speed), points.map((p) => p.heading)]);
    return { data: { saved: rowCount ?? 0, tripOpen } };
  }

  /** `since` olha a hora em que o ponto CHEGOU: o que ficou sem internet chega atrasado. */
  @Get('shipments/:shipmentId/track')
  async track(
    @Param('shipmentId', tripPipe) shipmentId: string,
    @Query('since') since: string | undefined, @Req() request: Scoped,
  ) {
    const { user } = request;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const after = since === undefined ? null : Date.parse(since);
    if (Number.isNaN(after)) throw new BadRequestException('data inválida em since');
    const { rows: trips } = await this.pool.query(
      `SELECT s.status
         FROM core.shipment s
         JOIN core.property o ON o.id = s.origin_property_id
         LEFT JOIN core.driver d ON d.id = s.driver_id
        WHERE s.id = $1 AND s.status <> 'DRAFT' AND o.organization_id = $2
          AND (($3 AND ($4::uuid[] IS NULL OR o.id = ANY($4))) OR (d.active AND d.user_id = $5))`,
      [shipmentId, user.organizationId, FARM_STAFF.some((role) => user.roles.includes(role)),
        user.propertyIds, user.actorId]);
    if (!trips[0]) throw notFound();
    const { rows } = await this.pool.query<Fix>(
      `SELECT ${FIX} FROM core.shipment_position WHERE shipment_id = $1 ORDER BY recorded_at`,
      [shipmentId]);
    const good = plausible(rows);
    const last = good[good.length - 1];
    // Folga de 10 s: um envio que ainda estava gravando não se perde.
    const fresh = after === null ? good : good.filter((fix) => fix.receivedAt.getTime() >= after - 10_000);
    return {
      data: {
        points: thin(fresh).map(({ lat, lon, recordedAt, speedKmh }) => ({ lat, lon, recordedAt, speedKmh })),
        last: last ?? null,
        distanceKm: good.length ? distanceKm(good) : 0,
        live: trips[0].status === 'DISPATCHED' && isLive(last),
        /** Use como `since` na próxima leitura. */
        cursor: rows.length
          ? new Date(rows.reduce((max, fix) => Math.max(max, fix.receivedAt.getTime()), 0))
          : null,
      },
    };
  }

  /** Viagens abertas com o último ponto de cada uma, numa chamada só. */
  @Get('tracking/live')
  async live(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const drives = onlyDrives(user);
    const { rows: trips } = await this.pool.query(
      `SELECT s.id AS "shipmentId",
              (o.organization_id = $1 AND ($2::uuid[] IS NULL OR o.id = ANY($2) OR $3)) AS watch,
              CASE WHEN d.id IS NULL THEN 'NONE'
                   WHEN EXISTS (
                     SELECT 1 FROM core.app_user u
                       JOIN core.user_role_binding b
                         ON b.user_id = u.id AND b.organization_id = u.organization_id
                      WHERE u.id = d.user_id AND u.status = 'ACTIVE' AND b.role_code = 'TRAN'
                        AND b.valid_to IS NULL) THEN 'ACCESS'
                   ELSE 'NO_ACCESS' END AS driver
         FROM core.shipment s
         JOIN core.property o ON o.id = s.origin_property_id
         LEFT JOIN core.driver d ON d.id = s.driver_id
        WHERE s.status = 'DISPATCHED' AND ${drives
          ? 'd.active AND d.organization_id = $1 AND d.user_id = $4'
          : '(s.origin_property_id = $4 OR s.destination_property_id = $4)'}`,
      [user.organizationId, user.propertyIds, drives, drives ? user.actorId : user.propertyId]);
    const watched = trips.filter((trip) => trip.watch).map((trip) => trip.shipmentId);
    // Os dez mais novos bastam para descartar um salto do GPS.
    const { rows } = await this.pool.query<Fix & { shipmentId: string }>(
      `SELECT t.id AS "shipmentId", p.*
         FROM unnest($1::uuid[]) AS t(id)
        CROSS JOIN LATERAL (
          SELECT ${FIX} FROM core.shipment_position
           WHERE shipment_id = t.id ORDER BY recorded_at DESC LIMIT 10) p
        ORDER BY p."recordedAt"`,
      [watched]);
    const enabled = (await this.settings.get(user.organizationId))['tracking.enabled'];
    return {
      data: {
        enabled,
        trips: trips.map((trip) => {
          const good = plausible(rows.filter((row) => row.shipmentId === trip.shipmentId));
          const last = good[good.length - 1];
          return {
            shipmentId: trip.shipmentId,
            /** Falso: viagem que chega de outra fazenda; quem acompanha é a origem. */
            watch: trip.watch,
            driver: trip.watch ? trip.driver : null,
            last: last ? {
              lat: last.lat, lon: last.lon, recordedAt: last.recordedAt,
              receivedAt: last.receivedAt, speedKmh: last.speedKmh,
            } : null,
            live: isLive(last),
          };
        }),
      },
    };
  }

  /** Tudo que o aplicativo do motorista mostra ao entrar. */
  @Get('driver/me')
  async me(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, ['TRAN']);
    const { rows } = await this.pool.query(
      `SELECT d.name, d.phone, d.license_category AS "licenseCategory",
              to_char(d.license_valid_until, 'YYYY-MM-DD') AS "licenseValidUntil",
              c.name AS "carrierName"
         FROM core.driver d LEFT JOIN core.partner c ON c.id = d.carrier_partner_id
        WHERE d.user_id = $1 AND d.organization_id = $2 AND d.active`,
      [user.actorId, user.organizationId]);
    // Mesma consulta da tela de embarques, sempre pelo olhar de quem só dirige.
    const { data } = await this.modules.get(ShipmentsController, { strict: false })
      .list(undefined, { user: { ...user, roles: ['TRAN'] } });
    const trips = data.filter((trip) => trip.status !== 'DRAFT');
    const settings = await this.settings.get(user.organizationId);
    return {
      data: {
        driver: rows[0] ?? {
          name: user.name, phone: user.phone, licenseCategory: null,
          licenseValidUntil: null, carrierName: null,
        },
        organizationName: user.organizationName,
        tracking: {
          enabled: settings['tracking.enabled'],
          intervalSeconds: settings['tracking.intervalSeconds'],
        },
        trips: trips.slice(0, 20),
        stats: {
          trips: trips.filter((trip) => trip.status !== 'CANCELLED').length,
          open: trips.filter((trip) => trip.status === 'DISPATCHED').length,
        },
      },
    };
  }
}
