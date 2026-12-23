import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req,
} from '@nestjs/common';
import { changes } from '../database/changes';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { PG_POOL } from '../database/database.module';
import { assertRoom, lockOrganization } from '../plans/limits';
import { RESOURCE_KEYS, RESOURCES } from '../plans/plan';
import { insertProperty, PropertyData } from '../plans/properties';
import {
  assignPlan, catalog, cleanFeatures, cleanLimitValues, planLog, transaction,
} from '../plans/platform-plan';

type Scoped = { user: AuthPrincipal };

const Trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value);

class PlanDto {
  @Trim() @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'dê um nome ao plano' })
  @MinLength(2, { message: 'dê um nome ao plano' })
  @MaxLength(60, { message: 'nome longo demais' })
  name?: string;

  // Conferidos à mão: chave ausente e nulo querem dizer coisas diferentes.
  @IsOptional() features?: unknown;
  @IsOptional() limits?: unknown;
}

class AssignDto {
  @IsOptional() planId?: unknown;
  @IsOptional() overrides?: unknown;
  @IsOptional() expiresOn?: unknown;

  @Trim() @IsOptional()
  @IsString() @MaxLength(300, { message: 'motivo longo demais' })
  reason?: string | null;

  @IsOptional() @IsBoolean()
  confirmNoPlan?: boolean;
}

class DecideDto {
  @IsBoolean({ message: 'diga se autoriza ou recusa' })
  approve: boolean;

  @Trim() @IsOptional()
  @IsString() @MaxLength(300, { message: 'texto longo demais' })
  note?: string | null;
}

/** Planos, plano de cada cliente e pedidos de fazenda (Doc 26). */
@Controller('platform')
@RequirePermission('platform.manage')
export class PlansController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('plans')
  async plans() {
    return { data: await catalog(this.pool), resources: RESOURCE_KEYS.map((key) => ({ key, ...RESOURCES[key] })) };
  }

  @Post('plans')
  async create(@Body() body: PlanDto, @Req() request: Scoped) {
    if (!body.name) throw new BadRequestException('dê um nome ao plano');
    const id = uuidv7();
    const features = cleanFeatures(body.features ?? {});
    const limits = cleanLimitValues(body.limits ?? {}, false);
    return this.unique(() => transaction(this.pool, async (client) => {
      await client.query('INSERT INTO core.plan (id, name, created_by) VALUES ($1, $2, $3)',
        [id, body.name, request.user.actorId]);
      await this.version(client, id, features, limits, request.user.actorId);
      await planLog(client, request.user, null, 'PLAN_CREATED', id, { name: body.name });
      return { data: (await catalog(client)).find((plan) => plan.id === id) };
    }));
  }

  /** Mudar o plano muda todos os clientes dele. O nome troca sem versão nova. */
  @Patch('plans/:planId')
  async update(
    @Param('planId', new ParseUUIDPipe()) id: string, @Body() body: PlanDto, @Req() request: Scoped,
  ) {
    return this.unique(() => transaction(this.pool, async (client) => {
      const { rows: [plan] } = await client.query(
        'SELECT name FROM core.plan WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [id]);
      if (!plan) throw new NotFoundException('plano não encontrado');
      if (body.name && body.name !== plan.name) {
        await client.query('UPDATE core.plan SET name = $2 WHERE id = $1', [id, body.name]);
      }
      if (body.features !== undefined || body.limits !== undefined) {
        const current = (await catalog(client)).find((item) => item.id === id)!;
        const features = body.features === undefined ? current.features : cleanFeatures(body.features);
        const limits = body.limits === undefined ? current.limits : cleanLimitValues(body.limits, false);
        await client.query('UPDATE core.plan_version SET valid_to = now() WHERE plan_id = $1 AND valid_to IS NULL', [id]);
        await this.version(client, id, features, limits, request.user.actorId);
      }
      const { rows: clients } = await client.query(
        'SELECT organization_id AS id FROM core.organization_plan WHERE plan_id = $1 AND valid_to IS NULL', [id]);
      const name = body.name ?? plan.name;
      await planLog(client, request.user, null, 'PLAN_UPDATED', id, { name, clients: clients.length });
      for (const one of clients) {
        await planLog(client, request.user, one.id, 'CLIENT_PLAN_CHANGED', one.id, { plan: name }, true);
      }
      return { data: (await catalog(client)).find((item) => item.id === id) };
    }));
  }

  @Post('plans/:planId/archive')
  @HttpCode(200)
  async archive(@Param('planId', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    return transaction(this.pool, async (client) => {
      const { rows: [plan] } = await client.query(
        'SELECT name FROM core.plan WHERE id = $1 AND archived_at IS NULL FOR UPDATE', [id]);
      if (!plan) throw new NotFoundException('plano não encontrado');
      const { rowCount } = await client.query(
        'SELECT 1 FROM core.organization_plan WHERE plan_id = $1 AND valid_to IS NULL', [id]);
      if (rowCount) throw new ConflictException('há cliente neste plano; troque o plano dele antes');
      await client.query('UPDATE core.plan SET archived_at = now() WHERE id = $1', [id]);
      await planLog(client, request.user, null, 'PLAN_ARCHIVED', id, { name: plan.name });
      return { data: { archived: true } };
    });
  }

  @Put('clients/:id/plan')
  async assign(
    @Param('id', new ParseUUIDPipe()) id: string, @Body() body: AssignDto, @Req() request: Scoped,
  ) {
    return transaction(this.pool, async (client) => {
      await assignPlan(client, request.user, id, body);
      return { data: { saved: true } };
    });
  }

  @Get('property-requests')
  async requests(@Query('status') status?: string) {
    const { rows } = await this.pool.query(
      `SELECT r.id, r.kind, r.data, r.status, r.requested_at AS "requestedAt",
              r.decided_at AS "decidedAt", r.decision_note AS note,
              r.organization_id AS "organizationId", u.name AS "requestedBy",
              COALESCE(o.trade_name, o.legal_name) AS "organizationName",
              p.name AS "propertyName"
         FROM core.property_request r
         JOIN core.organization o ON o.id = r.organization_id
         JOIN core.app_user u ON u.id = r.requested_by
         LEFT JOIN core.property p ON p.id = r.property_id
        WHERE $1::text IS NULL OR r.status = $1
        ORDER BY (r.status = 'PENDING') DESC, r.requested_at DESC LIMIT 500`,
      [status || null]);
    return { data: rows };
  }

  @Post('property-requests/:requestId/decide')
  @HttpCode(200)
  async decide(
    @Param('requestId', new ParseUUIDPipe()) id: string, @Body() body: DecideDto, @Req() request: Scoped,
  ) {
    if (!body.approve && !body.note) throw new BadRequestException('diga por que está recusando');
    return this.unique(() => transaction(this.pool, async (client) => {
      const { rows: [found] } = await client.query(
        'SELECT organization_id AS "organizationId" FROM core.property_request WHERE id = $1', [id]);
      if (!found) throw new NotFoundException('pedido não encontrado');
      // Organização antes do pedido, na mesma ordem de quem cadastra.
      await lockOrganization(client, found.organizationId);
      const { rows: [pending] } = await client.query(
        `SELECT kind, data, property_id AS "propertyId",
                requested_by AS "requestedBy" FROM core.property_request
          WHERE id = $1 AND status = 'PENDING' FOR UPDATE`, [id]);
      if (!pending) throw new ConflictException('este pedido já foi respondido');
      const data = pending.data as PropertyData & { active?: boolean };
      let property: string | null = pending.propertyId;
      let name = data.name;
      let diff = {};
      if (body.approve) {
        if (pending.kind === 'NEW') {
          await assertRoom(client, found.organizationId, 'farms');
          property = (await insertProperty(client, found.organizationId, data, pending.requestedBy)).id;
        } else {
          const { rows: [farm] } = await client.query(
            `SELECT name, active, uf, state_registration AS "stateRegistration",
                    official_property_code AS "officialPropertyCode"
               FROM core.property WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
            [property, found.organizationId]);
          if (!farm) throw new NotFoundException('fazenda não encontrada');
          name = farm.name;
          if (data.active === true && !farm.active) await assertRoom(client, found.organizationId, 'farms');
          const columns: Record<string, unknown> = {
            uf: data.uf, state_registration: data.stateRegistration,
            official_property_code: data.officialPropertyCode,
            // Pedido só reativa: desativar confere gado e viagem, e é do cliente.
            active: data.active === true ? true : undefined,
          };
          const changed = Object.entries(columns).filter(([, value]) => value !== undefined);
          await client.query(
            `UPDATE core.property SET ${changed.map(([column], index) => `${column} = $${index + 2}`).join(', ')}
              WHERE id = $1`, [property, ...changed.map(([, value]) => value)]);
          // Inscrição e código oficial aparecem só como "mudou".
          const asked = (['uf', 'active', 'stateRegistration', 'officialPropertyCode'] as const)
            .filter((key) => data[key] !== undefined && data[key] !== farm[key]);
          diff = { fields: asked, ...changes(farm, { ...farm, ...data }, ['uf', 'active']) };
        }
      }
      await client.query(
        `UPDATE core.property_request
            SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, property_id = $5
          WHERE id = $1`,
        [id, body.approve ? 'APPROVED' : 'DENIED', request.user.actorId, body.note ?? null, property]);
      await planLog(client, request.user, found.organizationId,
        body.approve ? 'FARM_APPROVED' : 'FARM_DENIED', id, { name, note: body.note ?? undefined, ...diff });
      return { data: { status: body.approve ? 'APPROVED' : 'DENIED' } };
    }));
  }

  private async version(
    client: PoolClient, planId: string, features: object,
    limits: Partial<Record<string, number | null>>, actorId: string,
  ) {
    await client.query(
      `INSERT INTO core.plan_version
         (plan_id, features, max_people, max_phones, max_farms, max_heads, created_by)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7)`,
      [planId, JSON.stringify(features), limits.people ?? null, limits.phones ?? null,
        limits.farms ?? null, limits.heads ?? null, actorId]);
  }

  private async unique<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === '23505') {
        throw new ConflictException(constraint === 'plan_name_uq'
          ? 'já existe um plano com este nome' : 'já existe uma fazenda com esta inscrição estadual');
      }
      throw error;
    }
  }
}
