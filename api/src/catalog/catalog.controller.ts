import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';

class CreateProductDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsIn(['VACCINE', 'DEWORMER', 'MEDICINE'])
  kind: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  activeIngredient?: string;

  @IsInt()
  @Min(0)
  @Max(365)
  withdrawalSlaughterDays: number;

  @IsInt()
  @Min(0)
  @Max(365)
  withdrawalMilkDays: number;
}

class UpdateProductDto {
  @IsBoolean()
  active: boolean;
}

const COLUMNS = `code, name, kind, active, active_ingredient AS "activeIngredient",
  withdrawal_slaughter_days AS "withdrawalSlaughterDays",
  withdrawal_milk_days AS "withdrawalMilkDays",
  (organization_id IS NOT NULL) AS own`;

@Controller('catalog')
export class CatalogController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** `active=all` traz também os desligados, para a tela de cadastro. */
  @Get('vet-products')
  async vetProducts(
    @Req() request: { user: AuthPrincipal },
    @Query('active') active = 'true',
  ) {
    const { rows } = await this.pool.query(
      `SELECT ${COLUMNS} FROM core.vet_product
        WHERE ($1::boolean IS NULL OR active = $1::boolean)
          AND (organization_id IS NULL OR organization_id = $2)
        ORDER BY name`,
      [active === 'all' ? null : active !== 'false', request.user.organizationId],
    );
    return { data: rows };
  }

  @Post('vet-products')
  async create(@Body() body: CreateProductDto, @Req() request: { user: AuthPrincipal }) {
    assertCatalogRole(request.user);
    const name = body.name.trim();
    const same = await this.pool.query(
      `SELECT 1 FROM core.vet_product
        WHERE lower(name) = lower($1)
          AND (organization_id IS NULL OR organization_id = $2)`,
      [name, request.user.organizationId],
    );
    if (same.rowCount) throw new ConflictException('já existe um produto com este nome');
    const code = `${name.normalize('NFD').replace(/[^A-Za-z0-9]+/g, '-').toUpperCase().slice(0, 24)}-${randomBytes(3).toString('hex').toUpperCase()}`;
    const { rows } = await this.pool.query(
      `INSERT INTO core.vet_product
         (code, name, kind, active_ingredient, withdrawal_slaughter_days,
          withdrawal_milk_days, organization_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${COLUMNS}`,
      [
        code, name, body.kind, body.activeIngredient?.trim() || null,
        body.withdrawalSlaughterDays, body.withdrawalMilkDays,
        request.user.organizationId,
      ],
    );
    await audit(this.pool, request.user, 'CATALOG_PRODUCT_CREATED', 'VET_PRODUCT', code, { name });
    return { data: rows[0] };
  }

  /** Só liga e desliga: mudar carência de um produto já aplicado reescreveria o passado. */
  @Patch('vet-products/:code')
  async update(
    @Param('code') code: string,
    @Body() body: UpdateProductDto,
    @Req() request: { user: AuthPrincipal },
  ) {
    assertCatalogRole(request.user);
    const { rows } = await this.pool.query(
      `UPDATE core.vet_product SET active = $3
        WHERE code = $1 AND organization_id = $2 RETURNING ${COLUMNS}`,
      [code, request.user.organizationId, body.active],
    );
    if (!rows[0]) throw new NotFoundException('produto não encontrado entre os seus');
    await audit(this.pool, request.user, 'CATALOG_PRODUCT_UPDATED', 'VET_PRODUCT', code,
      { name: rows[0].name, active: body.active });
    return { data: rows[0] };
  }
}

function assertCatalogRole(user: AuthPrincipal) {
  if (!['VETE', 'PROD', 'TECN', 'ADMO'].some((role) => user.roles.includes(role))) {
    throw new ForbiddenException({
      code: 'ERR-AUTH-403',
      message: 'seu perfil não permite mexer no catálogo',
    });
  }
}
