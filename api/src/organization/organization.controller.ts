import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Patch,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { Readable } from 'node:stream';
import { Pool } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { refuseSupport, requireAllFarms, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';
import { backup } from './backup';

type Scoped = { user: AuthPrincipal };

/** Tira espaços; campo apagado vira nulo. */
const Trim = () => Transform(({ value }) =>
  typeof value === 'string' ? value.trim() || null : value);

class UpdateOrganizationDto {
  // ValidateIf e não IsOptional: o nome é obrigatório no banco, nulo é erro.
  @Trim()
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'informe o nome da organização' })
  @MinLength(2, { message: 'o nome precisa de pelo menos 2 letras' })
  @MaxLength(160, { message: 'nome longo demais' })
  legalName?: string;

  @Trim() @IsOptional()
  @IsString({ message: 'nome fantasia inválido' })
  @MaxLength(160, { message: 'nome fantasia longo demais' })
  tradeName?: string | null;

  @Transform(({ value }) => typeof value === 'string'
    ? value.replace(/[.\/\s-]/g, '').toUpperCase() || null : value)
  @IsOptional()
  @Matches(/^[0-9A-Z]{12}\d{2}$/, { message: 'o CNPJ tem 14 posições' })
  cnpj?: string | null;

  @Trim() @IsOptional()
  @IsString({ message: 'telefone inválido' })
  @MaxLength(30, { message: 'telefone longo demais' })
  phone?: string | null;

  @Trim() @IsOptional()
  @IsEmail({}, { message: 'confira o e-mail' })
  @MaxLength(120, { message: 'e-mail longo demais' })
  email?: string | null;

  @Trim() @IsOptional()
  @IsString({ message: 'município inválido' })
  @MaxLength(80, { message: 'município longo demais' })
  municipality?: string | null;

  @Trim() @IsOptional()
  @Matches(/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/, { message: 'escolha a UF' })
  uf?: string | null;
}

const COLUMNS: Record<keyof UpdateOrganizationDto, string> = {
  legalName: 'legal_name', tradeName: 'trade_name', cnpj: 'cnpj', phone: 'phone',
  email: 'email', municipality: 'municipality', uf: 'uf',
};

const SELECT = `SELECT id, legal_name AS "legalName", trade_name AS "tradeName",
                       cnpj, phone, email, municipality, uf
                  FROM core.organization WHERE id = $1`;

@Controller('organization')
export class OrganizationController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get()
  async read(@Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO', 'ADMP']);
    const { rows } = await this.pool.query(SELECT, [request.user.organizationId]);
    return { data: rows[0] };
  }

  @Patch()
  async update(@Body() body: UpdateOrganizationDto, @Req() request: Scoped) {
    requireRole(request.user, ['ADMO', 'ADMP']);
    const fields = (Object.keys(COLUMNS) as (keyof UpdateOrganizationDto)[])
      .filter((key) => body[key] !== undefined);
    if (fields.length === 0) throw new BadRequestException('nada para mudar');
    const id = request.user.organizationId;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [before] } = await client.query(`${SELECT} FOR UPDATE`, [id]);
      await client.query(
        `UPDATE core.organization
            SET ${fields.map((key, index) => `${COLUMNS[key]} = $${index + 2}`).join(', ')}
          WHERE id = $1`,
        [id, ...fields.map((key) => body[key])],
      );
      const { rows } = await client.query(SELECT, [id]);
      // Telefone, e-mail e CNPJ aparecem só como "mudou".
      const moved = fields.filter((key) => before[key] !== rows[0][key]);
      if (moved.length) {
        await audit(client, request.user, 'ORGANIZATION_UPDATED', 'ORGANIZATION', id,
          { fields: moved, ...changes(before, rows[0], ['legalName', 'tradeName', 'municipality', 'uf']) });
      }
      await client.query('COMMIT');
      return { data: rows[0] };
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('este CNPJ já está em outro cadastro');
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /** Cópia de tudo da organização, para guardar. Sai por partes. */
  @Get('backup')
  async backup(@Req() request: Scoped) {
    requireRole(request.user, ['PROD', 'ADMO']);
    refuseSupport(request.user, 'baixar a cópia dos dados');
    requireAllFarms(request.user);
    const id = request.user.organizationId;
    await audit(this.pool, request.user, 'BACKUP_EXPORTED', 'ORGANIZATION', id);
    return new StreamableFile(Readable.from(backup(this.pool, id)), {
      type: 'application/json; charset=utf-8',
      disposition: `attachment; filename="copia-${new Date().toISOString().slice(0, 10)}.json"`,
    });
  }
}
