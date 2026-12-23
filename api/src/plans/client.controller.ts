import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject, NotFoundException, Post, Req,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Pool } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { requireAllFarms, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { assertRoom, lockOrganization, usageOf } from './limits';
import { RESOURCE_KEYS, RESOURCES, stateOf } from './plan';
import { transaction } from './platform-plan';
import { needsApproval } from './properties';

type Scoped = { user: AuthPrincipal };

const Trim = () => Transform(({ value }) => typeof value === 'string' ? value.trim() || null : value);

class RequestDto {
  /** Vem quando o pedido é mudar uma fazenda que já existe. */
  @IsOptional() @IsUUID()
  propertyId?: string;

  @Trim() @ValidateIf((body) => !body.propertyId)
  @IsString({ message: 'informe o nome da fazenda' })
  @MinLength(2, { message: 'o nome precisa de pelo menos 2 letras' })
  @MaxLength(120, { message: 'nome longo demais' })
  name?: string;

  @Trim() @ValidateIf((body) => !body.propertyId)
  @IsString({ message: 'informe o município' })
  @MinLength(2, { message: 'informe o município' })
  @MaxLength(80, { message: 'município longo demais' })
  municipality?: string;

  @ValidateIf((body, value) => !body.propertyId || value !== undefined)
  @Matches(/^[A-Z]{2}$/, { message: 'escolha a UF' })
  uf?: string;

  @Trim() @IsOptional()
  @IsString() @MaxLength(30, { message: 'inscrição estadual longa demais' })
  stateRegistration?: string | null;

  @Trim() @IsOptional()
  @IsString() @MaxLength(30, { message: 'código oficial longo demais' })
  officialPropertyCode?: string | null;

  @IsOptional() @IsBoolean()
  active?: boolean;
}

/** O que o cliente vê do próprio plano, e os pedidos de fazenda (Doc 26). */
@Controller()
export class ClientPlanController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('organization/plan')
  async plan(@Req() request: Scoped) {
    requireRole(request.user, ['ADMO', 'PROD', 'AUDI']);
    const { plan, organizationId } = request.user;
    return {
      data: {
        name: plan.name, expiresOn: plan.expiresOn, expired: plan.expired, limits: plan.limits,
        usage: await usageOf(this.pool, organizationId),
        resources: RESOURCE_KEYS.map((key) => ({ key, label: RESOURCES[key].label, state: stateOf(plan, key) })),
      },
    };
  }

  @Get('properties/requests')
  async requests(@Req() request: Scoped) {
    requireRole(request.user, ['ADMO', 'PROD']);
    requireAllFarms(request.user);
    const { rows } = await this.pool.query(
      `SELECT r.id, r.kind, r.data, r.status, r.requested_at AS "requestedAt",
              r.decided_at AS "decidedAt", r.decision_note AS note,
              u.name AS "requestedBy", p.name AS "propertyName", r.property_id AS "propertyId"
         FROM core.property_request r
         JOIN core.app_user u ON u.id = r.requested_by
         LEFT JOIN core.property p ON p.id = r.property_id
        WHERE r.organization_id = $1
        ORDER BY (r.status = 'PENDING') DESC, r.requested_at DESC LIMIT 100`,
      [request.user.organizationId]);
    return { data: rows };
  }

  @Post('properties/requests')
  async ask(@Body() body: RequestDto, @Req() request: Scoped) {
    const { user } = request;
    requireRole(user, ['ADMO', 'PROD']);
    requireAllFarms(user);
    const id = uuidv7();
    return transaction(this.pool, async (client) => {
      await lockOrganization(client, user.organizationId);
      const { propertyId, ...data } = body;
      let name = body.name;
      // Desativar não pede autorização: tem caminho próprio, que confere gado e viagem.
      if (body.active === false) {
        throw new BadRequestException('para desativar a fazenda, use Propriedades; não entra no pedido');
      }
      if (propertyId) {
        const { rows: [farm] } = await client.query(
          `SELECT name, active, uf, state_registration AS "stateRegistration",
                  official_property_code AS "officialPropertyCode"
             FROM core.property WHERE id = $1 AND organization_id = $2`, [propertyId, user.organizationId]);
        if (!farm) throw new NotFoundException('fazenda não encontrada');
        if (!needsApproval(farm, body)) throw new BadRequestException('nada que precise de autorização');
        if (body.active === true && !farm.active) await assertRoom(client, user.organizationId, 'farms');
        name = farm.name;
        delete data.name;
        delete data.municipality;
      } else {
        await assertRoom(client, user.organizationId, 'farms');
        delete data.active;
      }
      const { rowCount } = await client.query(
        `SELECT 1 FROM core.property_request
          WHERE organization_id = $1 AND status = 'PENDING'
            AND (property_id = $2 OR ($2::uuid IS NULL AND kind = 'NEW' AND lower(data->>'name') = lower($3)))`,
        [user.organizationId, propertyId ?? null, name]);
      if (rowCount) throw new ConflictException('já existe um pedido esperando para esta fazenda');
      await client.query(
        `INSERT INTO core.property_request (id, organization_id, kind, property_id, data, requested_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [id, user.organizationId, propertyId ? 'CHANGE' : 'NEW', propertyId ?? null,
          JSON.stringify(data), user.actorId]);
      await audit(client, user, 'FARM_REQUESTED', 'PROPERTY', id, { name });
      return { data: { id, status: 'PENDING' } };
    });
  }
}
