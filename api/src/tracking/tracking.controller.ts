import {
  BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException,
  Param, ParseUUIDPipe, Post, Query, Req,
} from '@nestjs/common';
import { ArrayMaxSize, IsArray, IsOptional } from 'class-validator';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { farmZone } from '../auth/farm-zone';
import { FARM_STAFF, onlyDrives, refuseSupport, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { planHides, stateOf, tripTracked } from '../plans/plan';
import { SettingsService } from '../settings/settings.service';
import { ShipmentsService } from '../shipments/shipments.service';
import { Item, journey, Note, NOTE_KINDS, Said, seatOf } from './journey';
import { Fix, LIVE_MS, plausible, segments, thin, walkedKm } from './track';

type Scoped = { user: AuthPrincipal };

class PositionsDto {
  // Os pontos são conferidos um a um: um ponto ruim não pode travar a fila do celular.
  @IsArray({ message: 'mande a lista de pontos' })
  @ArrayMaxSize(500, { message: 'no máximo 500 pontos por vez' })
  points: unknown[];

  @IsOptional()
  @IsArray({ message: 'mande a lista de ocorrências' })
  @ArrayMaxSize(500, { message: 'no máximo 500 ocorrências por vez' })
  notes?: unknown[];
}

/** Ocorrência como veio do celular; nulo = desconhecida ou sem hora. */
function noted(raw: unknown): Note | null {
  const { kind, at } = (raw ?? {}) as Record<string, unknown>;
  const time = typeof at === 'string' ? Date.parse(at) : NaN;
  return typeof kind === 'string' && NOTE_KINDS.includes(kind) && !Number.isNaN(time)
    ? { kind, at: new Date(time) } : null;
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
  received_at AS "receivedAt", round(speed_kmh::numeric, 1)::float8 AS "speedKmh",
  heading::float8 AS heading`;

type Detail = {
  originName: string; destinationName: string | null;
  destinationMunicipality: string | null; destinationUf: string | null;
  originLat: number | null; originLon: number | null;
  destinationLat: number | null; destinationLon: number | null;
  dispatchedAt: Date | null; receivedAt: Date | null; cancelledAt: Date | null;
  checkpoints: Said[];
};

const spot = (lat: number | null, lon: number | null) =>
  lat === null || lon === null ? null : { lat, lon };

const facts = (trip: Detail) => ({
  originName: trip.originName,
  originSpot: spot(trip.originLat, trip.originLon),
  destinationName: trip.destinationName,
  // Destino sem ponto marcado vale a cidade dele.
  destinationSpot: spot(trip.destinationLat, trip.destinationLon)
    ?? seatOf(trip.destinationMunicipality, trip.destinationUf),
  dispatchedAt: trip.dispatchedAt,
  receivedAt: trip.receivedAt,
  cancelledAt: trip.cancelledAt,
});

const isLive = (fix: Fix | undefined) => !!fix && Date.now() - fix.recordedAt.getTime() < LIVE_MS;

/** O celular do motorista é o rastreador. Coordenada nunca vai para o log. */
@Controller()
export class TrackingController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly settings: SettingsService,
    private readonly shipments: ShipmentsService,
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
        WHERE s.id = $1 AND s.dispatched_at IS NOT NULL AND d.active
          AND d.user_id = $2 AND d.organization_id = $3 AND o.organization_id = $3`,
      [shipmentId, user.actorId, user.organizationId]);
    const trip = rows[0];
    if (!trip) throw notFound();
    const tripOpen = trip.status === 'DISPATCHED';
    // Vale o plano do dia da saída: a viagem que saiu rastreada segue até o fim.
    if (!(await this.settings.get(user.organizationId))['tracking.enabled'] ||
        !(await tripTracked(this.pool, user.organizationId, shipmentId))) {
      return { data: { saved: 0, tripOpen, enabled: false } };
    }
    // Chegou onde não havia sinal: o fim do caminho sobe depois, mas só o que é da viagem.
    const latest = tripOpen ? Date.now() + 5 * 60_000 : new Date(trip.endedAt).getTime();
    if (!tripOpen && Date.now() - latest > LATE_MS) return { data: { saved: 0, tripOpen } };
    const points = body.points.map(received).filter((point) => point !== null)
      .filter((point) => point.at.getTime() <= latest && point.at >= trip.dispatchedAt);
    const notes = (body.notes ?? []).map(noted).filter((note) => note !== null)
      .filter((note) => note.at.getTime() <= latest && note.at >= trip.dispatchedAt);
    if (notes.length) {
      await this.pool.query(
        `INSERT INTO core.shipment_note (shipment_id, user_id, at, kind)
         SELECT $1, $2, n.* FROM unnest($3::timestamptz[], $4::text[]) AS n
         ON CONFLICT DO NOTHING`,
        [shipmentId, user.actorId, notes.map((n) => n.at), notes.map((n) => n.kind)]);
    }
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
        WHERE s.id = $1 AND s.dispatched_at IS NOT NULL AND o.organization_id = $2
          AND (($3 AND ($4::uuid[] IS NULL OR o.id = ANY($4))) OR (d.active AND d.user_id = $5))`,
      [shipmentId, user.organizationId, FARM_STAFF.some((role) => user.roles.includes(role)),
        user.propertyIds, user.actorId]);
    if (!trips[0]) throw notFound();
    const { rows } = await this.pool.query<Fix>(
      `SELECT ${FIX} FROM core.shipment_position WHERE shipment_id = $1 ORDER BY recorded_at`,
      [shipmentId]);
    const runs = segments(rows);
    const good = runs.flat();
    const last = good[good.length - 1];
    // Folga de 10 s: um envio que ainda estava gravando não se perde.
    const fresh = after === null ? good : good.filter((fix) => fix.receivedAt.getTime() >= after - 10_000);
    return {
      data: {
        points: thin(fresh).map(({ lat, lon, recordedAt, speedKmh }) => ({ lat, lon, recordedAt, speedKmh })),
        last: last ?? null,
        distanceKm: walkedKm(runs),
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
    const enabled = await this.tracking(user, watched);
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

  /**
   * Viagens na estrada de todas as fazendas da pessoa, com onde cada uma está.
   * A fazenda em foco não esconde caminhão: quem tem duas vê as duas.
   */
  @Get('tracking/trips')
  async trips(@Req() request: Scoped) {
    const { user } = request;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const farms = onlyDrives(user) ? [user.propertyId] : (await this.pool.query<{ id: string }>(
      `SELECT id FROM core.property
        WHERE organization_id = $1 AND ($2::uuid[] IS NULL OR id = ANY($2))`,
      [user.organizationId, user.propertyIds])).rows.map((farm) => farm.id);
    const found = (await Promise.all(farms.map((propertyId) =>
      this.shipments.list({ ...user, propertyId }, false, 'DISPATCHED')))).flat() as unknown as { shipmentId: string }[];
    // Entre duas fazendas da mesma pessoa a viagem vem duas vezes: uma basta.
    const open = [...new Map(found.map((trip) => [trip.shipmentId, trip])).values()];
    const enabled = await this.tracking(user, open.map((trip) => trip.shipmentId));
    const trips = await Promise.all(open.map(async (trip) => {
      const access = await this.watching(user, trip.shipmentId);
      const { rows } = access.watch && !planHides(user.plan, 'TRACKING')
        ? await this.pool.query<Fix>(
          `SELECT * FROM (SELECT ${FIX} FROM core.shipment_position WHERE shipment_id = $1
             ORDER BY recorded_at DESC LIMIT 600) p ORDER BY "recordedAt"`, [trip.shipmentId])
        : { rows: [] as Fix[] };
      const detail = await this.shipments.detail(
        { ...user, propertyId: access.focus ?? user.propertyId }, trip.shipmentId) as unknown as Detail;
      const told = journey(segments(rows), detail.checkpoints.filter((c) => c.kind !== 'LOADED'), facts(detail),
        Date.now(), access.watch ? await this.notes(trip.shipmentId) : []);
      const notice = [...detail.checkpoints].reverse().find((c) => c.kind !== 'LOADED') ?? null;
      return {
        ...trip,
        /** Falso: viagem que chega de outra organização; quem acompanha é ela. */
        watch: access.watch,
        driverAccess: access.watch ? access.driver : null,
        last: told.last,
        live: told.live,
        stoppedSince: told.stoppedSince,
        leftKm: told.leftKm,
        walkedKm: told.walkedKm,
        noGpsSince: told.noGpsSince,
        trouble: told.trouble,
        etaAt: told.etaAt,
        notice,
      };
    }));
    return { data: { enabled, trips, generatedAt: new Date() } };
  }

  /** Uma viagem inteira: a pasta, o caminho e a história. Vale em qualquer fazenda da pessoa. */
  @Get('tracking/trips/:shipmentId')
  async trip(@Param('shipmentId', tripPipe) shipmentId: string, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, [...FARM_STAFF, 'TRAN']);
    const access = await this.watching(user, shipmentId);
    if (!access.focus) throw notFound();
    const shipment = await this.shipments.detail(
      { ...user, propertyId: access.focus, timeZone: access.timeZone }, shipmentId) as unknown as Detail;
    const { rows } = access.watch && !planHides(user.plan, 'TRACKING')
      ? await this.pool.query<Fix>(
        `SELECT ${FIX} FROM core.shipment_position WHERE shipment_id = $1 ORDER BY recorded_at`, [shipmentId])
      : { rows: [] as Fix[] };
    // O peso é da fazenda dona do gado; a lista já sabe somar.
    const { rows: weight } = await this.pool.query<{ total: string | null }>(
      `SELECT sum(st.last_weight_kg) AS total FROM core.shipment_animal sa
         JOIN read_model.animal_state st ON st.animal_id = sa.animal_id
        WHERE sa.shipment_id = $1 AND $2`, [shipmentId, access.watch]);
    const told = journey(segments(rows), shipment.checkpoints, facts(shipment), Date.now(),
      access.watch ? await this.notes(shipmentId) : []);
    // Guia e anexos são papel da origem: nem o destino nem quem só dirige veem.
    const papers = access.paper ? await this.papers(shipmentId) : [];
    return {
      data: {
        shipment: { ...shipment, totalWeightKg: weight[0].total },
        watch: access.watch,
        farmId: access.focus,
        driverAccess: access.watch ? access.driver : null,
        enabled: await this.tracking(user, [shipmentId]),
        ...told,
        items: [...told.items, ...papers].sort((a, b) => a.at.getTime() - b.at.getTime()),
        generatedAt: new Date(),
      },
    };
  }

  private async notes(shipmentId: string): Promise<Note[]> {
    const { rows } = await this.pool.query<Note>(
      `SELECT kind, at FROM core.shipment_note WHERE shipment_id = $1 ORDER BY at`, [shipmentId]);
    return rows;
  }

  /** A guia informada e os arquivos presos à viagem, na hora em que entraram. */
  private async papers(shipmentId: string): Promise<Item[]> {
    const { rows } = await this.pool.query<{ id: string; kind: string; at: Date; place: string | null; note: string | null }>(
      `SELECT g.event_id::text AS id, 'GTA' AS kind, e.occurred_at AS at,
              concat_ws(' ', g.number, NULLIF(g.series, ''), g.uf) AS place, NULL AS note
         FROM read_model.gta_record g JOIN core.event e ON e.id = g.event_id
        WHERE g.shipment_id = $1 AND g.active
       UNION ALL
       SELECT l.event_id::text, 'DOCUMENT', l.occurred_at, NULL, d.title
         FROM read_model.document_link l JOIN core.document d ON d.id = l.document_id
        WHERE l.subject_type = 'SHIPMENT' AND l.subject_id = $1`, [shipmentId]);
    return rows.map((row) => ({ ...row, source: 'TRIP', lat: null, lon: null }));
  }

  /**
   * Quem pode o quê numa viagem que já saiu. O caminho é da organização de
   * origem (fazenda permitida) e do próprio motorista; a fazenda de destino
   * vê a viagem, sem o caminho (AGENTS §3.6).
   */
  private async watching(user: AuthPrincipal, shipmentId: string) {
    const staff = FARM_STAFF.some((role) => user.roles.includes(role));
    const allowed = (farm: string | null) =>
      !!farm && (user.propertyIds === null || user.propertyIds.includes(farm));
    const { rows } = await this.pool.query(
      `SELECT o.id AS "originId", o.uf AS "originUf", o.organization_id AS "originOrg",
              dp.id AS "destinationId", dp.uf AS "destinationUf", dp.organization_id AS "destinationOrg",
              COALESCE(d.active AND d.user_id = $2 AND d.organization_id = $3, false) AS drives,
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
         LEFT JOIN core.property dp ON dp.id = s.destination_property_id
         LEFT JOIN core.driver d ON d.id = s.driver_id
        WHERE s.id = $1 AND s.dispatched_at IS NOT NULL`,
      [shipmentId, user.actorId, user.organizationId]);
    const row = rows[0];
    const origin = !!row && staff && row.originOrg === user.organizationId && allowed(row.originId);
    const destination = !!row && staff && row.destinationOrg === user.organizationId && allowed(row.destinationId);
    const drives = !!row?.drives;
    const watch = origin || drives;
    return {
      watch,
      paper: origin,
      driver: row?.driver as string | undefined,
      focus: (watch ? row.originId : destination ? row.destinationId : null) as string | null,
      timeZone: farmZone(watch ? row?.originUf : row?.destinationUf),
    };
  }

  /** Rastreio ligado para quem pergunta: a organização quer e o plano cobre (hoje ou a viagem). */
  private async tracking(user: AuthPrincipal, shipmentIds: string[]): Promise<boolean> {
    if (!(await this.settings.get(user.organizationId))['tracking.enabled']) return false;
    if (stateOf(user.plan, 'TRACKING') === 'USE') return true;
    for (const id of shipmentIds) {
      if (await tripTracked(this.pool, user.organizationId, id)) return true;
    }
    return false;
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
    const trips = await this.shipments.list({ ...user, roles: ['TRAN'] }, false);
    const settings = await this.settings.get(user.organizationId);
    // `false` faz o celular apagar a fila: fica ligado enquanto houver viagem
    // rastreada aberta, ou encerrada há pouco, com pontos ainda por subir.
    const { rows: pending } = await this.pool.query<{ id: string }>(
      `SELECT s.id FROM core.shipment s JOIN core.driver d ON d.id = s.driver_id
        WHERE d.user_id = $1 AND d.organization_id = $2 AND s.dispatched_at IS NOT NULL
          AND (s.status = 'DISPATCHED'
               OR COALESCE(s.received_at, s.cancelled_at) > now() - make_interval(secs => $3))`,
      [user.actorId, user.organizationId, LATE_MS / 1000]);
    return {
      data: {
        driver: rows[0] ?? {
          name: user.name, phone: user.phone, licenseCategory: null,
          licenseValidUntil: null, carrierName: null,
        },
        organizationName: user.organizationName,
        tracking: {
          enabled: await this.tracking(user, pending.map((trip) => trip.id)),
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
