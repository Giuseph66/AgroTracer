import {
  BadRequestException, Body, ConflictException, Controller, Get, Inject,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query, Req,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Transform } from 'class-transformer';
import {
  IsBoolean, IsIn, IsInt, IsNumber, IsString, IsUUID, Matches, Max, MaxLength, Min,
  MinLength, ValidateBy, ValidateIf, ValidationOptions,
} from 'class-validator';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AdminService } from '../admin/admin.service';
import { AuthPrincipal } from '../auth/auth.types';
import { RequirePermission } from '../auth/permission.decorator';
import { FARM_STAFF, refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';

type Scoped = { user: AuthPrincipal };
type Row = Record<string, unknown>;

/** Toda pessoa da organização lê; motorista e PUBL não. */
const READERS = FARM_STAFF;
const WRITERS = ['PROD', 'TECN', 'ADMO'];

const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT',
  'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'];
const LICENSES = ['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE'];

/** CNPJ numérico ou alfanumérico: cada posição vale o código ASCII menos 48. */
function isCnpj(value: unknown): boolean {
  if (typeof value !== 'string' || !/^[A-Z0-9]{12}\d{2}$/.test(value)) return false;
  if (/^(.)\1{13}$/.test(value)) return false;
  return [12, 13].every((size) => {
    let sum = 0;
    for (let i = 0; i < size; i++) {
      sum += (value.charCodeAt(i) - 48) * (((size - 1 - i) % 8) + 2);
    }
    const rest = sum % 11;
    return Number(value[size]) === (rest < 2 ? 0 : 11 - rest);
  });
}

const isDay = (value: unknown) => typeof value === 'string' &&
  /^(19|20)\d{2}-\d{2}-\d{2}$/.test(value) &&
  new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value) === true;

/** Tira espaços das pontas; texto vazio vira nulo, que limpa o campo. */
const clean = (map: (text: string) => string = (text) => text) =>
  Transform(({ value }) => typeof value === 'string'
    ? map(value.replace(/\u0000/g, '').trim()) || null
    : value);

function apply(decorators: PropertyDecorator[]): PropertyDecorator {
  return (target, key) => decorators.forEach((decorator) => decorator(target, key));
}

/** Pode faltar, mas não pode vir nulo (coluna obrigatória). */
const Sent = (...rules: PropertyDecorator[]) =>
  apply([ValidateIf((_, value) => value !== undefined), ...rules]);
/** Pode faltar ou vir nulo para limpar. */
const Clearable = (...rules: PropertyDecorator[]) =>
  apply([ValidateIf((_, value) => value !== undefined && value !== null), ...rules]);

const say = (message: string): ValidationOptions => ({ message });
const Text = (field: string, max: number, min = 0) => apply([
  IsString(say(`${field}: escreva um texto`)),
  MaxLength(max, say(`${field}: no máximo ${max} letras`)),
  ...(min ? [MinLength(min, say(`${field}: no mínimo ${min} letras`))] : []),
]);
const Day = (field: string) => ValidateBy(
  { name: 'isDay', validator: { validate: isDay } }, say(`${field}: data inválida`));
const Flag = (field: string) => IsBoolean(say(`${field}: informe sim ou não`));
const Carrier = () => IsUUID(undefined, say('transportadora inválida'));
const Coordinate = (field: string, limit: number) => apply([
  IsNumber({ allowNaN: false, allowInfinity: false }, say(`${field}: informe um número`)),
  Min(-limit, say(`${field}: vai de -${limit} a ${limit}`)),
  Max(limit, say(`${field}: vai de -${limit} a ${limit}`)),
]);

class PartnerDto {
  @Sent(IsIn(['SLAUGHTERHOUSE', 'CARRIER', 'AUCTION', 'FARM', 'OTHER'], say('escolha o tipo do parceiro')))
  kind?: string;

  @clean() @Sent(Text('nome', 120, 2))
  name?: string;

  @clean((text) => text.replace(/[.\-/\s]/g, '').toUpperCase())
  @Clearable(ValidateBy(
    { name: 'isCnpj', validator: { validate: isCnpj } }, say('CNPJ inválido. Confira os números')))
  cnpj?: string | null;

  @clean() @Clearable(Text('município', 80))
  municipality?: string | null;

  @clean((text) => text.toUpperCase()) @Clearable(IsIn(UFS, say('UF inválida')))
  uf?: string | null;

  @clean() @Clearable(Text('telefone', 30))
  phone?: string | null;

  @clean() @Clearable(Text('registro de inspeção', 30))
  inspectionCode?: string | null;

  @clean() @Clearable(Text('RNTRC', 20))
  rntrc?: string | null;

  @clean() @Clearable(Day('validade do RNTRC'))
  rntrcValidUntil?: string | null;

  @clean() @Clearable(Coordinate('latitude', 90))
  lat?: number | null;

  @clean() @Clearable(Coordinate('longitude', 180))
  lon?: number | null;

  @clean() @Clearable(Text('observação', 500))
  notes?: string | null;

  @Sent(Flag('ativo'))
  active?: boolean;
}

class VehicleDto {
  @clean((text) => text.replace(/[-\s]/g, '').toUpperCase())
  @Sent(Matches(/^[A-Z]{3}\d[A-Z0-9]\d{2}$/, say('placa inválida. Use ABC1234 ou ABC1D23')))
  plate?: string;

  @Sent(IsIn(['TRUCK', 'TRAILER', 'SEMI_TRAILER', 'PICKUP', 'OTHER'], say('escolha o tipo do veículo')))
  kind?: string;

  @clean() @Clearable(Text('descrição', 120))
  description?: string | null;

  @clean() @Clearable(
    IsInt(say('capacidade: informe um número inteiro de cabeças')),
    Min(1, say('capacidade: de 1 a 500 cabeças')),
    Max(500, say('capacidade: de 1 a 500 cabeças')))
  capacityHead?: number | null;

  @clean() @Clearable(Carrier())
  carrierPartnerId?: string | null;

  @clean() @Clearable(Day('validade do licenciamento'))
  licenseValidUntil?: string | null;

  @clean() @Clearable(Text('observação', 500))
  notes?: string | null;

  @Sent(Flag('ativo'))
  active?: boolean;
}

class MergeDto {
  @IsUUID(undefined, say('escolha o cadastro repetido'))
  duplicateId!: string;
}

class DriverDto {
  @clean() @Sent(Text('nome', 120, 2))
  name?: string;

  @clean() @Clearable(Text('telefone', 30))
  phone?: string | null;

  @clean((text) => text.toUpperCase()) @Clearable(IsIn(LICENSES, say('categoria da CNH inválida')))
  licenseCategory?: string | null;

  @clean() @Clearable(Day('validade da CNH'))
  licenseValidUntil?: string | null;

  @Sent(Flag('autônomo'))
  autonomous?: boolean;

  @clean() @Clearable(Text('RNTRC', 20))
  rntrc?: string | null;

  @clean() @Clearable(Day('validade do RNTRC'))
  rntrcValidUntil?: string | null;

  @clean() @Clearable(Carrier())
  carrierPartnerId?: string | null;

  /** Pessoa que entra no sistema como este motorista. */
  @clean() @Clearable(IsUUID(undefined, say('pessoa inválida')))
  userId?: string | null;

  @clean() @Clearable(Text('observação', 500))
  notes?: string | null;

  @Sent(Flag('ativo'))
  active?: boolean;
}

type Resource = {
  table: string;
  action: 'PARTNER' | 'VEHICLE' | 'DRIVER';
  missing: string;
  required: string[];
  /** Campo que identifica o cadastro na auditoria. */
  label: 'name' | 'plate';
  /** Campo da API → coluna. */
  columns: Record<string, string>;
  select: string;
  order: string;
  /** Cadastro que já foi juntado a outro some das listas e não se edita. */
  hide?: string;
};

/** A viagem em andamento que usa este veículo ou motorista. */
const openShipment = (column: string) =>
  `(SELECT s.id FROM core.shipment s
     WHERE s.${column} = t.id AND s.status = 'DISPATCHED'
     ORDER BY s.dispatched_at DESC LIMIT 1) AS "openShipmentId"`;

const PARTNERS: Resource = {
  table: 'core.partner', action: 'PARTNER', missing: 'parceiro não encontrado',
  required: ['kind', 'name'], label: 'name',
  columns: {
    kind: 'kind', name: 'name', cnpj: 'cnpj', municipality: 'municipality', uf: 'uf',
    phone: 'phone', inspectionCode: 'inspection_code', rntrc: 'rntrc',
    rntrcValidUntil: 'rntrc_valid_until', lat: 'lat', lon: 'lon', notes: 'notes', active: 'active',
  },
  select: `SELECT t.id, t.kind, t.name, t.cnpj, t.municipality, t.uf, t.phone,
      t.inspection_code AS "inspectionCode", t.rntrc,
      to_char(t.rntrc_valid_until, 'YYYY-MM-DD') AS "rntrcValidUntil",
      t.lat, t.lon, t.notes, t.active,
      (SELECT count(*)::int FROM core.shipment s
        WHERE t.id IN (s.destination_partner_id, s.carrier_partner_id)
          AND s.dispatched_at IS NOT NULL AND s.status <> 'CANCELLED') AS "shipmentCount"
    FROM core.partner t`,
  order: 'lower(t.name), t.id',
};

const VEHICLES: Resource = {
  table: 'core.vehicle', action: 'VEHICLE', missing: 'veículo não encontrado',
  required: ['plate', 'kind'], label: 'plate',
  columns: {
    plate: 'plate', kind: 'kind', description: 'description', capacityHead: 'capacity_head',
    carrierPartnerId: 'carrier_partner_id', licenseValidUntil: 'license_valid_until',
    notes: 'notes', active: 'active',
  },
  select: `SELECT t.id, t.plate, t.kind, t.description, t.capacity_head AS "capacityHead",
      t.carrier_partner_id AS "carrierPartnerId", c.name AS "carrierName",
      to_char(t.license_valid_until, 'YYYY-MM-DD') AS "licenseValidUntil",
      t.notes, t.active, ${openShipment('vehicle_id')}
    FROM core.vehicle t LEFT JOIN core.partner c ON c.id = t.carrier_partner_id`,
  order: 't.plate',
};

const DRIVERS: Resource = {
  table: 'core.driver', action: 'DRIVER', missing: 'motorista não encontrado',
  required: ['name'], label: 'name',
  columns: {
    name: 'name', phone: 'phone', licenseCategory: 'license_category',
    licenseValidUntil: 'license_valid_until', autonomous: 'autonomous', rntrc: 'rntrc',
    rntrcValidUntil: 'rntrc_valid_until',
    carrierPartnerId: 'carrier_partner_id', userId: 'user_id', notes: 'notes', active: 'active',
  },
  select: `SELECT t.id, t.name, t.phone, t.license_category AS "licenseCategory",
      to_char(t.license_valid_until, 'YYYY-MM-DD') AS "licenseValidUntil",
      t.autonomous, t.rntrc,
      to_char(t.rntrc_valid_until, 'YYYY-MM-DD') AS "rntrcValidUntil",
      t.carrier_partner_id AS "carrierPartnerId", c.name AS "carrierName",
      t.user_id AS "userId", person.name AS "userName", person.status AS "userStatus",
      EXISTS (SELECT 1 FROM core.user_role_binding b
               WHERE b.user_id = t.user_id AND b.organization_id = t.organization_id
                 AND b.role_code = 'TRAN' AND b.valid_to IS NULL) AS "userDrives",
      t.notes, t.active, ${openShipment('driver_id')}
    FROM core.driver t LEFT JOIN core.partner c ON c.id = t.carrier_partner_id
    LEFT JOIN core.app_user person ON person.id = t.user_id`,
  order: 'lower(t.name), t.id',
  hide: 't.merged_into IS NULL',
};

/** O que o "Quem mexeu" pode mostrar com o valor. Telefone, posição, RNTRC e observação não. */
const SHOWN = [
  'name', 'kind', 'plate', 'description', 'capacityHead', 'active', 'municipality', 'uf',
  'inspectionCode', 'licenseCategory', 'licenseValidUntil', 'rntrcValidUntil', 'autonomous',
  'carrierName', 'userName',
] as const;

/** Parceiros, veículos e motoristas. Não se apaga: inativa. */
@Controller('registry')
export class RegistryController {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly modules: ModuleRef,
  ) {}

  @Get('partners')
  partners(@Req() request: Scoped, @Query('active') active?: string) {
    return this.list(PARTNERS, request.user, active);
  }

  @Post('partners')
  createPartner(@Body() body: PartnerDto, @Req() request: Scoped) {
    return this.save(PARTNERS, request.user, body);
  }

  @Patch('partners/:id')
  updatePartner(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: PartnerDto, @Req() request: Scoped,
  ) {
    return this.save(PARTNERS, request.user, body, id);
  }

  @Get('vehicles')
  vehicles(@Req() request: Scoped, @Query('active') active?: string) {
    return this.list(VEHICLES, request.user, active);
  }

  @Post('vehicles')
  createVehicle(@Body() body: VehicleDto, @Req() request: Scoped) {
    return this.save(VEHICLES, request.user, body);
  }

  @Patch('vehicles/:id')
  updateVehicle(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: VehicleDto, @Req() request: Scoped,
  ) {
    return this.save(VEHICLES, request.user, body, id);
  }

  @Get('drivers')
  drivers(@Req() request: Scoped, @Query('active') active?: string) {
    return this.list(DRIVERS, request.user, active);
  }

  @Post('drivers')
  createDriver(@Body() body: DriverDto, @Req() request: Scoped) {
    return this.save(DRIVERS, request.user, body);
  }

  @Patch('drivers/:id')
  updateDriver(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: DriverDto, @Req() request: Scoped,
  ) {
    return this.save(DRIVERS, request.user, body, id);
  }

  /**
   * Junta dois cadastros do mesmo motorista. As viagens passam para o que fica;
   * o outro fica desativado e apontando para ele, porque os registros antigos
   * (imutáveis) continuam citando o código dele.
   */
  @Post('drivers/:id/merge')
  async mergeDrivers(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: MergeDto, @Req() request: Scoped,
  ) {
    const { user } = request;
    requireRole(user, WRITERS);
    const duplicateId = body.duplicateId.toLowerCase();
    const keptId = id.toLowerCase();
    if (duplicateId === keptId) throw new BadRequestException('escolha outro cadastro para juntar');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `SELECT * FROM core.driver
          WHERE id = ANY($1::uuid[]) AND organization_id = $2 AND merged_into IS NULL
          ORDER BY id FOR UPDATE`,
        [[keptId, duplicateId], user.organizationId]);
      const kept = rows.find((row) => row.id === keptId);
      const duplicate = rows.find((row) => row.id === duplicateId);
      if (!kept || !duplicate) throw new NotFoundException(DRIVERS.missing);
      if (!kept.active) throw new BadRequestException('reative o cadastro que vai ficar antes de juntar');
      if (kept.user_id && duplicate.user_id) {
        throw new ConflictException(
          'os dois cadastros estão ligados a pessoas. Desligue um deles da pessoa antes de juntar');
      }

      const moved = await client.query(
        'UPDATE core.shipment SET driver_id = $1, updated_at = now() WHERE driver_id = $2',
        [keptId, duplicateId]);
      // Sai primeiro do repetido: uma pessoa só pode estar em um motorista.
      await client.query(
        `UPDATE core.driver SET active = false, merged_into = $1, user_id = NULL, updated_at = now()
          WHERE id = $2`, [keptId, duplicateId]);
      await client.query('UPDATE core.driver SET merged_into = $1 WHERE merged_into = $2', [keptId, duplicateId]);
      // Só preenche o que está vazio no que fica: nada escrito nele se perde.
      await client.query(
        `UPDATE core.driver k SET
            user_id = COALESCE(k.user_id, $3),
            name = COALESCE(person.name, k.name),
            phone = COALESCE(person.phone, k.phone, d.phone),
            license_category = COALESCE(k.license_category, d.license_category),
            license_valid_until = COALESCE(k.license_valid_until, d.license_valid_until),
            rntrc = CASE WHEN k.autonomous THEN COALESCE(k.rntrc, d.rntrc) ELSE k.rntrc END,
            rntrc_valid_until = CASE WHEN k.autonomous
              THEN COALESCE(k.rntrc_valid_until, d.rntrc_valid_until) ELSE k.rntrc_valid_until END,
            carrier_partner_id = COALESCE(k.carrier_partner_id, d.carrier_partner_id),
            notes = COALESCE(k.notes, d.notes),
            updated_at = now()
           FROM core.driver d
           LEFT JOIN core.app_user person ON person.id = $3
          WHERE k.id = $1 AND d.id = $2`,
        [keptId, duplicateId, duplicate.user_id]);
      const saved = (await client.query(`${DRIVERS.select} WHERE t.id = $1`, [keptId])).rows[0];
      await audit(client, user, 'DRIVER_MERGED', 'DRIVER', keptId,
        { name: saved.name, other: duplicate.name, trips: moved.rowCount ?? 0 });
      await client.query('COMMIT');
      return { data: { ...saved, trips: moved.rowCount ?? 0 } };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Liga o motorista a uma pessoa Transportador e gera o código de entrada no aplicativo. */
  @Post('drivers/:id/access')
  @RequirePermission('users.manage')
  async driverAccess(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    const { user } = request;
    // Antes de criar qualquer pessoa: o código depois seria recusado e ela sobraria.
    refuseSupport(user, 'dar acesso ao aplicativo');
    const admin = this.modules.get(AdminService, { strict: false });
    const read = async () => (await this.pool.query(
      `SELECT m.name, m.phone, m.active, m.user_id AS "userId", u.status, EXISTS (
                SELECT 1 FROM core.user_role_binding b
                 WHERE b.user_id = m.user_id AND b.organization_id = m.organization_id
                   AND b.role_code = 'TRAN' AND b.valid_to IS NULL) AS transporter
         FROM core.driver m LEFT JOIN core.app_user u ON u.id = m.user_id
        WHERE m.id = $1 AND m.organization_id = $2`,
      [id, user.organizationId])).rows[0];
    let driver = await read();
    if (!driver) throw new NotFoundException('motorista não encontrado');
    if (!driver.active) throw new BadRequestException('reative o motorista antes de dar acesso');
    if (!driver.userId) {
      // O cadastro do motorista aceita telefone escrito de qualquer jeito; o da pessoa, não.
      const phone = String(driver.phone ?? '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
      try {
        const person = await admin.create(user, {
          name: driver.name, roles: ['TRAN'], driverId: id,
          phone: /^[1-9]\d{9,10}$/.test(phone) ? phone : null,
        }, true);
        return { data: { userId: person.id, ...(await admin.pairingCode(user, person.id)) } };
      } catch (error) {
        // Dois cliques juntos: o outro ligou primeiro e a pessoa deste não sobrou.
        driver = await read();
        if (!driver.userId) throw error;
      }
    }
    if (driver.status !== 'ACTIVE') {
      throw new BadRequestException('o acesso desta pessoa está suspenso. Reative em Pessoas');
    }
    // Papel tirado por alguém não volta sozinho.
    if (!driver.transporter) {
      throw new BadRequestException(
        'a pessoa ligada a este motorista não tem o papel Transportador. Ajuste em Pessoas');
    }
    const userId: string = driver.userId;
    return { data: { userId, ...(await admin.pairingCode(user, userId)) } };
  }

  private async list(resource: Resource, user: AuthPrincipal, active?: string) {
    requireRole(user, READERS);
    const { rows } = await this.pool.query(
      `${resource.select}
        WHERE t.organization_id = $1 AND (t.active OR $2) AND ${resource.hide ?? 'true'}
        ORDER BY ${resource.order}`,
      [user.organizationId, active === 'all'],
    );
    return { data: rows };
  }

  /** Sem `id` cadastra; com `id` altera só o que veio. Grava junto a auditoria. */
  private async save(resource: Resource, user: AuthPrincipal, body: object, id?: string) {
    requireRole(user, WRITERS);
    const sent: Row = Object.fromEntries(
      Object.entries(body ?? {}).filter(([, value]) => value !== undefined));
    const key = id ?? uuidv7();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      let current: Row = {};
      if (id) {
        const found = await client.query(
          `${resource.select} WHERE t.id = $1 AND t.organization_id = $2 AND ${resource.hide ?? 'true'} FOR UPDATE OF t`,
          [id, user.organizationId]);
        if (!found.rows[0]) throw new NotFoundException(resource.missing);
        current = found.rows[0];
      } else {
        const absent = resource.required.filter((field) => sent[field] === undefined);
        if (absent.length) {
          const names: Row = { kind: 'o tipo', name: 'o nome', plate: 'a placa' };
          throw new BadRequestException(`informe ${absent.map((field) => names[field]).join(' e ')}`);
        }
      }
      // numeric do Postgres volta como texto: coordenada se compara como número.
      const same = (field: string) => sent[field] === null || current[field] === null
        ? sent[field] === current[field]
        : field === 'lat' || field === 'lon'
          ? Number(sent[field]) === Number(current[field])
          : sent[field] === current[field];
      const fields = Object.keys(resource.columns)
        .filter((field) => field in sent && (!id || !same(field)));

      await this.check(client, resource, user, { ...current, ...sent }, fields);

      if (fields.length) {
        const columns = fields.map((field) => resource.columns[field]);
        const values = fields.map((field) => sent[field]);
        if (id) {
          await client.query(
            `UPDATE ${resource.table}
                SET ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')}, updated_at = now()
              WHERE id = $1`,
            [key, ...values]);
        } else {
          await client.query(
            `INSERT INTO ${resource.table} (id, organization_id, ${columns.join(', ')})
             VALUES ($1, $2, ${columns.map((_, i) => `$${i + 3}`).join(', ')})`,
            [key, user.organizationId, ...values]);
        }
      }
      const saved = (await client.query(`${resource.select} WHERE t.id = $1`, [key])).rows[0];
      if (!id || fields.length) {
        // Só nome ou placa e quais campos mudaram: telefone e posição ficam de fora.
        await audit(client, user, `${resource.action}_${id ? 'UPDATED' : 'CREATED'}`,
          resource.action, key,
          {
            [resource.label]: saved[resource.label],
            ...(id ? { changed: fields, ...changes(current, saved, SHOWN) } : {}),
          });
      }
      await client.query('COMMIT');
      return { data: saved };
    } catch (error) {
      await client.query('ROLLBACK');
      if ((error as { constraint?: string }).constraint === 'driver_user_uq') {
        throw new ConflictException('esta pessoa já está ligada a outro motorista');
      }
      // Fora essa, a única repetição proibida nestas tabelas é a placa.
      if ((error as { code?: string }).code === '23505') {
        const { rows } = await client.query(
          'SELECT active FROM core.vehicle WHERE organization_id = $1 AND plate = $2',
          [user.organizationId, sent.plate]);
        throw new ConflictException(rows[0]?.active === false
          ? `a placa ${sent.plate} já está num veículo desativado. Reative aquele cadastro`
          : `a placa ${sent.plate} já está cadastrada`);
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async check(
    client: PoolClient, resource: Resource, user: AuthPrincipal, result: Row, changed: string[],
  ) {
    if (resource === PARTNERS && ((result.lat ?? null) === null) !== ((result.lon ?? null) === null)) {
      throw new BadRequestException('informe latitude e longitude juntas, ou deixe as duas vazias');
    }
    if (changed.includes('userId') && result.userId) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM core.app_user u
          WHERE u.id = $1 AND u.organization_id = $2 AND u.status = 'ACTIVE' AND EXISTS (
            SELECT 1 FROM core.user_role_binding b
             WHERE b.user_id = u.id AND b.organization_id = u.organization_id
               AND b.role_code = 'TRAN' AND b.valid_to IS NULL)`,
        [result.userId, user.organizationId]);
      if (!rowCount) throw new BadRequestException('escolha uma pessoa ativa com o papel Transportador');
    }
    // Só quando a transportadora muda: quem ficou preso a uma desativada ainda se edita.
    if (changed.includes('carrierPartnerId') && result.carrierPartnerId) {
      const { rowCount } = await client.query(
        `SELECT 1 FROM core.partner
          WHERE id = $1 AND organization_id = $2 AND kind = 'CARRIER' AND active`,
        [result.carrierPartnerId, user.organizationId]);
      if (!rowCount) throw new BadRequestException('escolha uma transportadora ativa do seu cadastro');
    }
  }
}
