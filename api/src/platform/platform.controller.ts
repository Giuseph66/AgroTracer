import {
  BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Inject,
  NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req,
} from '@nestjs/common';
import { Transform, Type } from 'class-transformer';
import {
  IsDefined, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min,
  MinLength, IsUUID, ValidateIf, ValidateNested,
} from 'class-validator';
import { randomInt } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { hashPassword } from '../auth/password';
import { RequirePermission } from '../auth/permission.decorator';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { lockOrganization, usageOf } from '../plans/limits';
import { loadPlan, RESOURCE_KEYS, RESOURCES, sessionPlan, stateOf } from '../plans/plan';
import { assignPlan } from '../plans/platform-plan';
import { insertProperty } from '../plans/properties';
import { Phone } from '../database/phone';
import { billingView, currentBilling } from './billing';
import { deviceVersion, isOutdated } from './release';
import { SetupFacts, setupOf } from './setup';
import { DEFAULT_SETTINGS } from '../settings/settings.service';

type Scoped = { user: AuthPrincipal };

/** Saúde do cliente: só contagem, sem aparelho, pessoa ou texto de registro. */
type Health = { silentDays: number; idlePhones: number; openRefusals: number; outdatedPhones: number; storageBytes: number };

const Trim = () => Transform(({ value }) =>
  typeof value === 'string' ? value.trim() || null : value);

class ClientFields {
  @Trim() @IsOptional()
  @IsString() @MaxLength(160, { message: 'nome fantasia longo demais' })
  tradeName?: string | null;

  @Transform(({ value }) => typeof value === 'string'
    ? value.replace(/[.\/\s-]/g, '').toUpperCase() || null : value)
  @IsOptional()
  @Matches(/^[0-9A-Z]{12}\d{2}$/, { message: 'o CNPJ tem 14 posições' })
  cnpj?: string | null;

  @Phone()
  phone?: string | null;

  @Trim() @IsOptional()
  @IsEmail({}, { message: 'confira o e-mail do cliente' })
  @MaxLength(120)
  email?: string | null;

  @Trim() @IsOptional()
  @IsString() @MaxLength(80, { message: 'município longo demais' })
  municipality?: string | null;

  @Trim() @IsOptional()
  @Matches(/^(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)$/, { message: 'escolha a UF' })
  uf?: string | null;

  @Trim() @IsOptional()
  @IsString() @MaxLength(2000, { message: 'anotação longa demais' })
  note?: string | null;
}

class FirstUserDto {
  @Trim() @IsString({ message: 'informe o nome de quem vai administrar' })
  @MinLength(2, { message: 'informe o nome de quem vai administrar' })
  @MaxLength(120)
  name: string;

  @Trim() @IsEmail({}, { message: 'confira o e-mail de quem vai administrar' })
  @MaxLength(120)
  email: string;

  @Phone()
  phone?: string | null;
}

class FirstFarmDto {
  @Trim() @IsString({ message: 'informe o nome da fazenda' })
  @MinLength(2, { message: 'informe o nome da fazenda' })
  @MaxLength(120, { message: 'nome longo demais' })
  name: string;

  @Trim() @IsString({ message: 'informe o município da fazenda' })
  @MinLength(2, { message: 'informe o município da fazenda' })
  @MaxLength(80, { message: 'município longo demais' })
  municipality: string;

  @Matches(/^[A-Z]{2}$/, { message: 'escolha a UF da fazenda' })
  uf: string;
}

class CreateClientDto extends ClientFields {
  @IsString({ message: 'escolha o plano' })
  planId: string;

  @IsOptional() @ValidateNested() @Type(() => FirstFarmDto)
  property?: FirstFarmDto;

  @Trim() @IsString({ message: 'informe o nome do cliente' })
  @MinLength(2, { message: 'informe o nome do cliente' })
  @MaxLength(160, { message: 'nome longo demais' })
  legalName: string;

  @IsIn(['PRODUCER', 'SLAUGHTERHOUSE'], { message: 'escolha o tipo de cliente' })
  type: 'PRODUCER' | 'SLAUGHTERHOUSE';

  @IsDefined({ message: 'informe quem vai administrar a conta' })
  @ValidateNested() @Type(() => FirstUserDto)
  admin: FirstUserDto;
}

class UpdateClientDto extends ClientFields {
  @Trim() @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'informe o nome do cliente' })
  @MinLength(2, { message: 'informe o nome do cliente' })
  @MaxLength(160, { message: 'nome longo demais' })
  legalName?: string;

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'], { message: 'situação inválida' })
  status?: 'ACTIVE' | 'SUSPENDED';

  @Trim() @IsOptional()
  @IsString() @MaxLength(300, { message: 'motivo longo demais' })
  suspendReason?: string | null;
}

class StartSupportDto {
  @Trim() @IsString({ message: 'escreva o motivo do acesso' })
  @MinLength(5, { message: 'escreva o motivo do acesso' })
  @MaxLength(300, { message: 'motivo longo demais' })
  reason: string;

  @IsOptional() @IsInt() @Min(15) @Max(240)
  minutes?: number;

  @IsOptional() @IsUUID(undefined, { message: 'pedido inválido' })
  helpRequestId?: string;
}

const COLUMNS = {
  legalName: 'legal_name', tradeName: 'trade_name', cnpj: 'cnpj', phone: 'phone',
  email: 'email', municipality: 'municipality', uf: 'uf', note: 'platform_note',
} as const;

/** Quem abre a conta manda nela: administra e usa. */
const FIRST_ROLES = { PRODUCER: ['PROD', 'ADMO'], SLAUGHTERHOUSE: ['FRIG', 'ADMO'] };

const CLIENTS = `
  SELECT o.id, o.legal_name AS "legalName", o.trade_name AS "tradeName", o.cnpj,
         o.phone, o.email, o.municipality, o.uf, o.org_type AS type, o.status,
         o.platform_note AS note, o.suspended_at AS "suspendedAt",
         o.suspend_reason AS "suspendReason", o.support_allowed AS "supportAllowed",
         o.created_at AS "createdAt",
         (SELECT count(*)::int FROM core.property p
           WHERE p.organization_id = o.id AND p.active) AS properties,
         (SELECT count(*)::int FROM core.app_user u
           WHERE u.organization_id = o.id AND u.status = 'ACTIVE') AS people,
         (SELECT count(*)::int FROM read_model.animal_state s
            JOIN core.property p ON p.id = s.current_property_id
           WHERE p.organization_id = o.id
             AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')) AS animals,
         (SELECT max(e.received_at) FROM core.event e
           WHERE e.organization_id = o.id) AS "lastRecordAt",
         (SELECT count(*)::int FROM core.device d
           WHERE d.organization_id = o.id AND d.kind = 'MOBILE' AND d.status = 'ACTIVE') AS phones,
         EXISTS (SELECT 1 FROM core.event e
           WHERE e.organization_id = o.id AND e.event_type = 'WEIGHING') AS weighed,
         EXISTS (SELECT 1 FROM core.shipment s JOIN core.property p ON p.id = s.destination_property_id
           WHERE p.organization_id = o.id AND s.received_at IS NOT NULL) AS received,
         EXISTS (SELECT 1 FROM core.event e
           WHERE e.organization_id = o.id AND e.event_type = 'SLAUGHTER') AS slaughtered,
         (SELECT row_to_json(bill) FROM (${currentBilling('o.id')}) bill) AS billing,
         silent.days AS "silentDays",
         -- Mesma regra do aviso "aparelho sem dar sinal", com o prazo do cliente.
         (SELECT count(*)::int FROM core.device d
           WHERE d.organization_id = o.id AND d.kind = 'MOBILE' AND d.status = 'ACTIVE'
             AND d.last_seen_at < now() - make_interval(days => silent.days)) AS "idlePhones",
         -- Recusados que ninguém resolveu, como em Pendências.
         (SELECT count(*)::int FROM core.sync_conflict c
            JOIN core.ingestion_verdict v ON v.event_id = c.event_id
            JOIN core.device d ON d.id = v.device_id
           WHERE d.organization_id = o.id AND c.resolution_status = 'OPEN') AS "openRefusals",
         (SELECT count(*)::int FROM core.device d
           WHERE d.organization_id = o.id AND d.kind = 'MOBILE' AND d.status = 'ACTIVE'
             AND ${isOutdated(deviceVersion('d'))}) AS "outdatedPhones",
         (SELECT COALESCE(sum(f.size_bytes), 0)::float8 FROM core.document f
           WHERE f.organization_id = o.id) AS "storageBytes"
    FROM core.organization o
    CROSS JOIN LATERAL (SELECT COALESCE((
      SELECT (value #>> '{}')::int FROM core.organization_setting
       WHERE organization_id = o.id AND key = 'alerts.silentDeviceDays'),
      ${DEFAULT_SETTINGS['alerts.silentDeviceDays']}) AS days) silent
   WHERE o.org_type <> 'FOUNDATION'`;

const SESSIONS = `
  SELECT s.id, s.organization_id AS "organizationId",
         COALESCE(o.trade_name, o.legal_name) AS "organizationName",
         a.name AS "adminName", s.reason, s.started_at AS "startedAt",
         s.help_request_id AS "helpRequestId",
         s.expires_at AS "expiresAt", s.ended_at AS "endedAt",
         (s.ended_at IS NULL AND s.expires_at > now()) AS open
    FROM core.support_session s
    JOIN core.organization o ON o.id = s.organization_id
    JOIN core.app_user a ON a.id = s.admin_id`;

/**
 * Clientes da plataforma (Doc 7 §6). Mostra contagem, nunca o conteúdo: para
 * ver dado de cliente é preciso abrir um acesso de suporte, com motivo e prazo.
 */
@Controller('platform')
@RequirePermission('platform.manage')
export class PlatformController {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  @Get('clients')
  async clients() {
    const { rows } = await this.pool.query(
      `${CLIENTS} ORDER BY (o.status = 'ACTIVE') DESC, lower(COALESCE(o.trade_name, o.legal_name))`);
    return { data: await Promise.all(rows.map((row) => this.withPlan(row))) };
  }

  @Get('clients/:id')
  async client(@Param('id', new ParseUUIDPipe()) id: string) {
    const client = await this.find(this.pool, id);
    const [admins, support] = await Promise.all([
      this.pool.query(
        `SELECT u.id, u.name, u.email, u.phone, u.status
           FROM core.app_user u
          WHERE u.organization_id = $1 AND EXISTS (
            SELECT 1 FROM core.user_role_binding b
             WHERE b.user_id = u.id AND b.organization_id = u.organization_id
               AND b.role_code = 'ADMO' AND b.valid_to IS NULL)
          ORDER BY lower(u.name)`, [id]),
      this.pool.query(
        `${SESSIONS} WHERE s.organization_id = $1 ORDER BY s.started_at DESC LIMIT 50`, [id]),
    ]);
    const [summary, detail] = await Promise.all([this.withPlan(client), this.planDetail(id)]);
    return { data: { ...summary, ...detail, admins: admins.rows, support: support.rows } };
  }

  /** Cliente e primeira pessoa nascem juntos: conta sem dono não serve. */
  @Post('clients')
  async create(@Body() body: CreateClientDto, @Req() request: Scoped) {
    const id = uuidv7();
    const userId = uuidv7();
    const password = temporaryPassword();
    const email = body.admin.email.toLowerCase();
    return this.transaction(async (client) => {
      const keys = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
      await client.query(
        `INSERT INTO core.organization (id, org_type, ${keys.map((key) => COLUMNS[key]).join(', ')})
         VALUES ($1, $2, ${keys.map((_, index) => `$${index + 3}`).join(', ')})`,
        [id, body.type, ...keys.map((key) => body[key] ?? null)]);
      await client.query(
        `INSERT INTO core.app_user
           (id, oidc_subject, name, email, phone, password_hash, organization_id, must_change_password)
         VALUES ($1::uuid, $2::text, $3, $2::text, $4, $5, $6, true)`,
        [userId, email, body.admin.name, body.admin.phone ?? null, hashPassword(password), id]);
      await client.query(
        `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
         SELECT $1, $2, unnest($3::text[]), now()`,
        [userId, id, FIRST_ROLES[body.type]]);
      await this.log(client, request.user, id, 'CLIENT_CREATED', { name: body.legalName });
      await assignPlan(client, request.user, id, { planId: body.planId });
      // A primeira fazenda nasce junto: quem cadastra é quem autoriza.
      if (body.property) {
        await lockOrganization(client, id);
        await insertProperty(client, id, body.property, request.user.actorId);
        await this.log(client, request.user, id, 'PROPERTY_CREATED', { name: body.property.name });
      }
      // A senha sai uma vez só, para ser entregue à pessoa.
      return {
        data: {
          ...(await this.find(client, id)),
          admin: { id: userId, name: body.admin.name, email, temporaryPassword: password },
        },
      };
    });
  }

  @Patch('clients/:id')
  async update(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: UpdateClientDto, @Req() request: Scoped,
  ) {
    return this.transaction(async (client) => {
      const before = await this.find(client, id);
      const fields = (Object.keys(COLUMNS) as (keyof typeof COLUMNS)[])
        .filter((key) => body[key] !== undefined);
      if (fields.length) {
        await client.query(
          `UPDATE core.organization
              SET ${fields.map((key, index) => `${COLUMNS[key]} = $${index + 2}`).join(', ')}
            WHERE id = $1`, [id, ...fields.map((key) => body[key])]);
        await this.log(client, request.user, id, 'CLIENT_UPDATED',
          { name: body.legalName ?? before.legalName, fields });
      }
      if (body.status && body.status !== before.status) {
        const suspend = body.status === 'SUSPENDED';
        await client.query(
          `UPDATE core.organization
              SET status = $2, suspended_at = CASE WHEN $3 THEN now() END,
                  suspend_reason = CASE WHEN $3 THEN $4 END
            WHERE id = $1`, [id, body.status, suspend, body.suspendReason ?? null]);
        await this.log(client, request.user, id,
          suspend ? 'CLIENT_SUSPENDED' : 'CLIENT_REACTIVATED', { name: before.legalName });
      }
      return { data: await this.find(client, id) };
    });
  }

  /**
   * Dono que perdeu a senha e não tem outro administrador para trocar. A
   * plataforma não usa esta senha: entrega, e a pessoa troca na entrada. Fica
   * à vista do cliente em "Quem mexeu".
   */
  @Post('clients/:id/admins/:userId/reset-password')
  @HttpCode(200)
  async resetAdminPassword(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('userId', new ParseUUIDPipe()) userId: string, @Req() request: Scoped,
  ) {
    return this.transaction(async (client) => {
      const target = await this.find(client, id);
      const password = temporaryPassword();
      const { rows } = await client.query(
        `UPDATE core.app_user u
            SET password_hash = $3, must_change_password = true,
                sessions_valid_from = date_trunc('second', now())
          WHERE u.id = $2 AND u.organization_id = $1 AND u.status = 'ACTIVE'
            AND u.email IS NOT NULL AND EXISTS (
              SELECT 1 FROM core.user_role_binding b
               WHERE b.user_id = u.id AND b.organization_id = u.organization_id
                 AND b.role_code = 'ADMO' AND b.valid_from <= now()
                 AND (b.valid_to IS NULL OR b.valid_to > now()))
          RETURNING u.name, u.email`, [id, userId, hashPassword(password)]);
      if (!rows[0]) throw new NotFoundException('administrador não encontrado neste cliente');
      await this.log(client, request.user, id, 'CLIENT_ADMIN_PASSWORD_RESET',
        { name: target.legalName, person: rows[0].name });
      return { data: { email: rows[0].email, temporaryPassword: password } };
    });
  }

  /** Abre o acesso: motivo obrigatório, prazo curto, à vista do cliente. */
  @Post('clients/:id/support')
  async startSupport(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: StartSupportDto, @Req() request: Scoped,
  ) {
    return this.transaction(async (client) => {
      const target = await this.find(client, id);
      if (!target.supportAllowed) {
        throw new ConflictException({
          code: 'ERR-SUPPORT-CLOSED',
          message: 'este cliente fechou o acesso do suporte; peça para ele abrir em Organização',
        });
      }
      // O pedido só liga o acesso ao motivo: não abre porta que o cliente fechou.
      if (body.helpRequestId) {
        const { rowCount } = await client.query(
          `SELECT 1 FROM core.help_request
            WHERE id = $1 AND organization_id = $2 AND closed_at IS NULL`, [body.helpRequestId, id]);
        if (!rowCount) throw new NotFoundException('pedido não encontrado ou já encerrado neste cliente');
      }
      // Uma conta por vez: evita mexer no cliente errado.
      await client.query(
        `UPDATE core.support_session SET ended_at = now()
          WHERE admin_id = $1 AND ended_at IS NULL`, [request.user.actorId]);
      const sessionId = uuidv7();
      await client.query(
        `INSERT INTO core.support_session (id, admin_id, organization_id, reason, expires_at, help_request_id)
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5), $6)`,
        [sessionId, request.user.actorId, id, body.reason, body.minutes ?? 60, body.helpRequestId ?? null]);
      await this.log(client, request.user, id, 'SUPPORT_STARTED',
        { name: target.legalName, reason: body.reason, support: sessionId });
      const { rows } = await client.query(`${SESSIONS} WHERE s.id = $1`, [sessionId]);
      return { data: rows[0] };
    });
  }

  @Post('support/:id/end')
  @HttpCode(200)
  async endSupport(@Param('id', new ParseUUIDPipe()) id: string, @Req() request: Scoped) {
    return this.transaction(async (client) => {
      const { rows } = await client.query(
        `UPDATE core.support_session SET ended_at = now()
          WHERE id = $1 AND admin_id = $2 AND ended_at IS NULL
          RETURNING organization_id AS "organizationId"`, [id, request.user.actorId]);
      if (rows[0]) {
        const { legalName } = await this.find(client, rows[0].organizationId);
        await this.log(client, request.user, rows[0].organizationId, 'SUPPORT_ENDED',
          { name: legalName, support: id });
      }
      return { data: { ended: rows.length > 0 } };
    });
  }

  @Get('support')
  async support() {
    const { rows } = await this.pool.query(`${SESSIONS} ORDER BY s.started_at DESC LIMIT 200`);
    return { data: rows };
  }

  /** Plano e uso de cada cliente: contagem, nunca o conteúdo. */
  private async withPlan<T extends { id: string } & SetupFacts>({
    phones, weighed, received, slaughtered,
    silentDays, idlePhones, openRefusals, outdatedPhones, storageBytes, billing, ...client
  }: T & Health & { billing: Parameters<typeof billingView>[0] }) {
    const setup = setupOf({ ...client, phones, weighed, received, slaughtered });
    const [plan, usage, extra] = await Promise.all([
      loadPlan(this.pool, client.id),
      usageOf(this.pool, client.id),
      this.pool.query(
        `SELECT (SELECT count(*)::int FROM core.property_request
                  WHERE organization_id = $1 AND status = 'PENDING') AS "pendingFarms",
                (SELECT plan_id FROM core.organization_plan
                  WHERE organization_id = $1 AND valid_to IS NULL) AS "planId"`, [client.id]),
    ]);
    return {
      ...client,
      ...extra.rows[0],
      plan: { name: plan.name, expiresOn: plan.expiresOn, expired: plan.expired, limits: plan.limits },
      usage,
      setup,
      billing: billingView(billing),
      health: { phones, silentDays, idlePhones, openRefusals, outdatedPhones, storageBytes },
    };
  }

  private async planDetail(id: string) {
    const [plan, current, history, outside] = await Promise.all([
      sessionPlan(this.pool, id),
      this.pool.query(
        `SELECT overrides, reason FROM core.organization_plan
          WHERE organization_id = $1 AND valid_to IS NULL`, [id]),
      this.pool.query(
        `SELECT o.valid_from AS "from", o.valid_to AS "to", p.name AS plan, o.reason,
                to_char(o.expires_on, 'YYYY-MM-DD') AS "expiresOn", u.name AS "by"
           FROM core.organization_plan o
           LEFT JOIN core.plan p ON p.id = o.plan_id
           JOIN core.app_user u ON u.id = o.created_by
          WHERE o.organization_id = $1 ORDER BY o.valid_from DESC LIMIT 100`, [id]),
      this.pool.query(
        `SELECT resource, count(*)::int AS count FROM core.plan_outside
          WHERE organization_id = $1 AND received_at > now() - interval '30 days'
          GROUP BY resource ORDER BY count DESC`, [id]),
    ]);
    return {
      overrides: current.rows[0]?.overrides ?? {},
      reason: current.rows[0]?.reason ?? null,
      resources: RESOURCE_KEYS.map((key) => ({
        key, label: RESOURCES[key].label, state: stateOf(plan, key), open: plan.open.includes(key),
      })),
      history: history.rows,
      outside: outside.rows.map((row) => ({ ...row, label: RESOURCES[row.resource as keyof typeof RESOURCES]?.label })),
    };
  }

  private async find(db: Pool | PoolClient, id: string) {
    const { rows } = await db.query(`${CLIENTS} AND o.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('cliente não encontrado');
    return rows[0];
  }

  /** Fica nos dois lados: no livro da plataforma e no do cliente. */
  private async log(
    client: PoolClient, user: AuthPrincipal, organizationId: string, action: string, detail: object,
  ) {
    for (const target of new Set([user.organizationId, organizationId])) {
      await audit(client, { ...user, organizationId: target }, action,
        'ORGANIZATION', organizationId, detail);
    }
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      const { code, constraint } = error as { code?: string; constraint?: string };
      if (code === '23505') {
        throw new ConflictException(constraint?.includes('cnpj')
          ? 'este CNPJ já está em outro cadastro'
          : 'já existe uma pessoa com este e-mail');
      }
      if (code === '22021') throw new BadRequestException('há um caractere inválido no texto');
      throw error;
    } finally {
      client.release();
    }
  }
}

/** Ditável por telefone: sem letra que se confunde com número. */
function temporaryPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const part = () => Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join('');
  return `${part()}-${part()}-${part()}`;
}
