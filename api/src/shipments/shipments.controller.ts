import { BadRequestException, Controller, Get, Inject, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { Pool } from 'pg';

import { API_KEY_PREFIX, ApiKeyReadable } from '../auth/api-key';
import { AuthPrincipal } from '../auth/auth.types';
import { FARM_STAFF, requireRole } from '../auth/require-role';
import { PG_POOL } from '../database/database.module';
import { ShipmentsService, TRAVELLED } from './shipments.service';

type Scoped = { user: AuthPrincipal; headers: { authorization?: string } };

export const shipmentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new BadRequestException('identificador de embarque inválido'),
});

/** Chave de integração chega como auditor; quem a distingue é o próprio cabeçalho. */
const byKey = (request: Scoped) => !!request.headers.authorization?.startsWith(`Bearer ${API_KEY_PREFIX}`);

@Controller('shipments')
export class ShipmentsController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly shipments: ShipmentsService,
  ) {}

  @Get()
  @ApiKeyReadable()
  async list(@Query('status') status: string | undefined, @Req() request: Scoped) {
    return {
      data: await this.shipments.list(
        request.user, byKey(request), typeof status === 'string' ? status : undefined),
    };
  }

  /** Precisa vir antes de `:shipmentId`. */
  @Get('stats')
  async stats(@Req() request: Scoped) {
    requireRole(request.user, FARM_STAFF);
    const { propertyId, organizationId, timeZone } = request.user;
    const [status, months, destinations, carriers, travel] = await Promise.all([
      this.pool.query(
        `SELECT s.status, count(*)::int AS count,
                count(*) FILTER (WHERE s.status = 'DISPATCHED'
                  AND (s.expected_arrival AT TIME ZONE $2)::date < (now() AT TIME ZONE $2)::date)::int AS late
           FROM core.shipment s WHERE ${TRAVELLED} GROUP BY s.status`,
        [propertyId, timeZone]),
      this.pool.query(
        `SELECT to_char(m, 'YYYY-MM') AS month, count(s.id)::int AS count
           FROM generate_series(
                  date_trunc('month', now() AT TIME ZONE $2) - interval '11 months',
                  date_trunc('month', now() AT TIME ZONE $2), interval '1 month') m
           LEFT JOIN core.shipment s ON ${TRAVELLED} AND s.status <> 'CANCELLED'
                 AND date_trunc('month', s.dispatched_at AT TIME ZONE $2) = m
          GROUP BY m ORDER BY m`,
        [propertyId, timeZone]),
      this.pool.query(
        `SELECT COALESCE(d.name, p.name) AS name, count(*)::int AS count
           FROM core.shipment s
           LEFT JOIN core.property d ON d.id = s.destination_property_id
           LEFT JOIN core.partner p ON p.id = s.destination_partner_id
          WHERE ${TRAVELLED} AND s.status <> 'CANCELLED'
          GROUP BY 1, s.destination_property_id, s.destination_partner_id
          ORDER BY count DESC, name LIMIT 10`,
        [propertyId]),
      // Transportadora é do cadastro de quem expede: só a própria.
      this.pool.query(
        `SELECT p.name, count(*)::int AS count
           FROM core.shipment s JOIN core.partner p ON p.id = s.carrier_partner_id
          WHERE ${TRAVELLED} AND s.status <> 'CANCELLED' AND p.organization_id = $2
          GROUP BY p.id, p.name ORDER BY count DESC, p.name LIMIT 10`,
        [propertyId, organizationId]),
      this.pool.query(
        `SELECT count(*)::int AS trips,
                (avg(extract(epoch FROM s.received_at - s.dispatched_at)) / 3600)::float8 AS hours
           FROM core.shipment s
          WHERE ${TRAVELLED} AND s.received_at IS NOT NULL AND s.dispatched_at IS NOT NULL`,
        [propertyId]),
    ]);
    return {
      data: {
        byStatus: status.rows.map(({ status, count }) => ({ status, count })),
        late: status.rows.reduce((sum, row) => sum + row.late, 0),
        byMonth: months.rows,
        byDestination: destinations.rows,
        byCarrier: carriers.rows,
        finishedTrips: travel.rows[0].trips,
        averageHours: travel.rows[0].hours,
      },
    };
  }

  @Get(':shipmentId')
  @ApiKeyReadable()
  detail(@Param('shipmentId', shipmentIdPipe) shipmentId: string, @Req() request: Scoped) {
    return this.shipments.detail(request.user, shipmentId, byKey(request));
  }
}
