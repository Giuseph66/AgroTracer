import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal, UiMode } from '../auth/auth.types';
import { isFullAdmin } from '../auth/access';
import { hashPassword } from '../auth/password';
import { refuseSupport } from '../auth/require-role';
import { roleName } from '../auth/policy.service';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { assertRoom, HAS_PHONE, hasPhone, lockOrganization } from '../plans/limits';
import { PG_POOL } from '../database/database.module';
import { DeviceIdentityService } from '../devices/device-identity.service';
import { releasePhones } from '../devices/release';
import { ensureDriver } from './driver-link';
import { RolesService } from './roles.service';

export type CreateUserInput = {
  name: string;
  email?: string;
  phone?: string | null;
  uiMode?: UiMode | null;
  password?: string;
  roles?: string[];
  customRoleIds?: string[];
  propertyIds?: string[];
  /** Cadastro da frota que é desta pessoa. */
  driverId?: string;
};

export type UpdateUserInput = {
  name?: string;
  email?: string;
  phone?: string | null;
  uiMode?: UiMode | null;
  password?: string;
  propertyIds?: string[];
  resetTwoStep?: boolean;
  status?: 'ACTIVE' | 'SUSPENDED';
  roles?: string[];
  customRoleIds?: string[];
  driverId?: string;
};

/** Uma pessoa por linha; $1 é a organização. */
const PEOPLE = `
  SELECT u.id, u.name, u.email, u.phone, u.status, u.ui_mode AS "uiMode",
         u.professional_credential AS "professionalCredential",
         u.created_at AS "createdAt",
         u.totp_enabled_at IS NOT NULL AS "twoStep",
         -- celulares ligados hoje: bloqueado não conta
         (SELECT count(*)::int FROM core.device d
           WHERE d.organization_id = u.organization_id AND d.assigned_user_id = u.id
             AND d.kind = 'MOBILE' AND d.status = 'ACTIVE' AND d.released_at IS NULL) AS "deviceCount",
         -- ocupa vaga de celular do plano
         ${HAS_PHONE} AS "holdsPhone",
         held.roles, held."readyRoles", held."customRoles",
         ARRAY(SELECT f.property_id FROM core.user_property_binding f
                WHERE f.user_id = u.id AND f.organization_id = u.organization_id
                  AND f.valid_to IS NULL) AS "propertyIds",
         u.all_properties AS "allProperties",
         (SELECT json_build_object('id', m.id, 'name', m.name, 'active', m.active)
            FROM core.driver m
           WHERE m.organization_id = u.organization_id AND m.user_id = u.id) AS driver
    FROM core.app_user u
   CROSS JOIN LATERAL (
     SELECT -- tudo o que a pessoa alcança, com o que vem dos papéis próprios
            COALESCE(array_agg(DISTINCT b.role_code), '{}') AS roles,
            COALESCE(array_agg(DISTINCT b.role_code) FILTER (WHERE b.custom_role_id IS NULL), '{}') AS "readyRoles",
            COALESCE(json_agg(DISTINCT jsonb_build_object('id', c.id, 'name', c.name))
                     FILTER (WHERE c.id IS NOT NULL), '[]') AS "customRoles"
       FROM core.user_role_binding b
       LEFT JOIN core.custom_role c ON c.id = b.custom_role_id
      WHERE b.user_id = u.id AND b.organization_id = u.organization_id
        AND b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())
   ) held
   WHERE u.organization_id = $1::uuid`;

type PersonRow = {
  id: string;
  roles: string[]; readyRoles: string[]; customRoles: { id: string; name: string }[];
  status: string; twoStep: boolean;
};

const present = ({ customRoles, ...person }: PersonRow) => ({
  ...person,
  customRoleIds: customRoles.map((role) => role.id),
  roleNames: [...person.readyRoles.map(roleName), ...customRoles.map((role) => role.name)],
});

@Injectable()
export class AdminService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly access: RolesService,
    private readonly devices: DeviceIdentityService,
  ) {}

  async users(principal: AuthPrincipal) {
    const { rows } = await this.pool.query(
      `${PEOPLE} ORDER BY (u.status = 'ACTIVE') DESC, lower(u.name)`,
      [principal.organizationId],
    );
    return rows.map(present);
  }

  /** `withPhone`: a pessoa nasce para entrar por código; sem vaga, nem é criada. */
  async create(principal: AuthPrincipal, input: CreateUserInput, withPhone = false) {
    if (input.password !== undefined) refuseSupport(principal, 'criar a senha de alguém');
    return this.access.transaction(async (client) => {
      const id = uuidv7();
      await lockOrganization(client, principal.organizationId);
      await assertRoom(client, principal.organizationId, 'people');
      if (withPhone) await assertRoom(client, principal.organizationId, 'phones');
      try {
        await client.query(
          `INSERT INTO core.app_user
             (id, oidc_subject, name, email, password_hash, organization_id, phone,
              must_change_password, ui_mode)
           VALUES ($1::uuid, $2, $3, $6, $4, $5::uuid, $7, $4::text IS NOT NULL, $8)`,
          [
            id,
            input.email?.toLowerCase() ?? id,
            input.name.trim(),
            input.password === undefined ? null : hashPassword(input.password),
            principal.organizationId,
            input.email?.toLowerCase() ?? null,
            input.phone ?? null,
            input.uiMode ?? null,
          ],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException({
            code: 'ERR-AUTH-USER-EXISTS',
            message: 'já existe uma pessoa com este e-mail',
          });
        }
        throw error;
      }
      const given = await this.access.assign(
        client, principal, id, { ready: [], customIds: [], grants: [] }, input.roles, input.customRoleIds);
      if (input.propertyIds) {
        await this.setProperties(client, principal, id, input.propertyIds);
      } else {
        await this.keepToFocus(client, principal, id);
      }
      await audit(client, principal, 'USER_CREATED', 'USER', id, {
        name: input.name.trim(), roles: [...given.roles, ...given.names],
      });
      if (await this.drives(client, principal.organizationId, id)) {
        await ensureDriver(client, principal, id, input.driverId);
      } else if (input.driverId) {
        throw new BadRequestException('só quem tem o papel Transportador é motorista');
      }
      return (await this.user(client, principal.organizationId, id))!;
    });
  }

  async update(
    principal: AuthPrincipal,
    userId: string,
    input: UpdateUserInput,
  ) {
    // Com a senha ou o código de alguém, o suporte agiria sem a marca dele.
    if (input.password !== undefined || input.email !== undefined) {
      refuseSupport(principal, 'trocar a senha ou o e-mail de alguém');
    }
    if (userId === principal.actorId && input.status === 'SUSPENDED') {
      throw new BadRequestException({
        code: 'ERR-AUTH-SELF',
        message: 'use outro administrador para suspender sua própria conta',
      });
    }
    if (userId === principal.actorId && (input.password !== undefined || input.resetTwoStep)) {
      throw new BadRequestException({
        code: 'ERR-AUTH-SELF',
        message: 'troque a própria senha e a verificação em Ajustes',
      });
    }

    const changesAccess = !!input.roles || !!input.customRoleIds || input.status !== undefined;
    return this.access.transaction(async (client) => {
      const wasManaged = changesAccess && await this.access.lockOrganization(client, principal);
      const target = await this.user(client, principal.organizationId, userId);
      if (!target) {
        throw new NotFoundException({
          code: 'ERR-AUTH-USER-NOT-FOUND',
          message: 'pessoa não encontrada nesta organização',
        });
      }
      const held = await this.access.accessOf(client, principal.organizationId, userId);
      // Trocar a senha ou o e-mail de alguém é entrar no lugar dele: vale a
      // mesma barreira de conceder o papel.
      this.access.assertReaches(principal, held);
      // Voltar a trabalhar ocupa vaga de pessoa e, se tinha celular, a dele.
      if (input.status === 'ACTIVE' && target.status !== 'ACTIVE') {
        await assertRoom(client, principal.organizationId, 'people');
        if (await hasPhone(client, userId)) await assertRoom(client, principal.organizationId, 'phones');
      }

      if (input.name !== undefined || input.email !== undefined ||
          input.password !== undefined || input.status !== undefined ||
          input.phone !== undefined || input.uiMode !== undefined || input.resetTwoStep) {
        try {
          await client.query(
            `UPDATE core.app_user
                SET name = COALESCE($3, name),
                    email = COALESCE($4, email),
                    oidc_subject = COALESCE($4, oidc_subject),
                    password_hash = COALESCE($5, password_hash),
                    -- senha posta por outra pessoa: troca-se na entrada, e o
                    -- que estava aberto no site cai
                    must_change_password = CASE WHEN $5::text IS NULL THEN must_change_password
                                                ELSE $1::uuid <> $7::uuid END,
                    sessions_valid_from = CASE WHEN $5::text IS NULL THEN sessions_valid_from
                                               ELSE date_trunc('second', now()) END,
                    phone = CASE WHEN $8 THEN $9 ELSE phone END,
                    ui_mode = CASE WHEN $11 THEN $12 ELSE ui_mode END,
                    totp_secret = CASE WHEN $10 THEN NULL ELSE totp_secret END,
                    totp_enabled_at = CASE WHEN $10 THEN NULL ELSE totp_enabled_at END,
                    totp_last_step = CASE WHEN $10 THEN NULL ELSE totp_last_step END,
                    status = COALESCE($6, status),
                    revoked_at = CASE
                      WHEN $6 = 'SUSPENDED' THEN now()
                      WHEN $6 = 'ACTIVE' THEN NULL
                      ELSE revoked_at
                    END
              WHERE id = $1::uuid AND organization_id = $2::uuid`,
            [
              userId,
              principal.organizationId,
              input.name?.trim(),
              input.email?.toLowerCase(),
              input.password === undefined ? undefined : hashPassword(input.password),
              input.status,
              principal.actorId,
              input.phone !== undefined,
              input.phone ?? null,
              input.resetTwoStep === true,
              input.uiMode !== undefined,
              input.uiMode ?? null,
            ],
          );
        } catch (error) {
          if (isUniqueViolation(error)) {
            throw new ConflictException({
              code: 'ERR-AUTH-USER-EXISTS',
              message: 'já existe uma pessoa com este e-mail',
            });
          }
          throw error;
        }
        if (input.status === 'SUSPENDED') {
          await client.query(
            `UPDATE core.pairing_code SET revoked_at = now()
              WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
            [userId],
          );
        }
      }

      const given = input.roles || input.customRoleIds
        ? await this.access.assign(client, principal, userId, held, input.roles, input.customRoleIds)
        : undefined;
      if (changesAccess) await this.access.assertStillManaged(client, principal, wasManaged);

      // Ficha da frota: ao ganhar o papel de motorista, ou quando se escolhe uma.
      const drove = held.grants.some((grant) => grant.role === 'TRAN');
      const drives = given ? await this.drives(client, principal.organizationId, userId) : drove;
      if (input.driverId && !drives) {
        throw new BadRequestException('só quem tem o papel Transportador é motorista');
      }
      if (drives && (input.driverId || !drove)) {
        await ensureDriver(client, principal, userId, input.driverId);
      }
      // Nome e telefone são da pessoa: a frota acompanha.
      if (input.name !== undefined || input.phone !== undefined) {
        await client.query(
          `UPDATE core.driver m SET name = u.name, updated_at = now(),
                  phone = CASE WHEN $3 THEN u.phone ELSE m.phone END
             FROM core.app_user u
            WHERE u.id = $1 AND m.user_id = u.id AND m.organization_id = $2`,
          [userId, principal.organizationId, input.phone !== undefined]);
      }

      if (input.propertyIds !== undefined) {
        await this.setProperties(client, principal, userId, input.propertyIds);
      }

      const saved = (await this.user(client, principal.organizationId, userId))!;
      // E-mail e telefone ficam de fora: só se diz que mudaram.
      await audit(client, principal, 'USER_ACCESS_UPDATED', 'USER', userId, {
        name: input.name,
        emailChanged: input.email !== undefined || undefined,
        phoneChanged: input.phone !== undefined || undefined,
        uiMode: input.uiMode,
        status: input.status,
        roles: given && [...given.roles, ...given.names],
        properties: input.propertyIds?.length,
        twoStepReset: input.resetTwoStep || undefined,
        passwordChanged: input.password !== undefined,
        ...changes(target, saved, ['name', 'status', 'roleNames', 'uiMode']),
      });
      return saved;
    });
  }

  /** Motoristas da frota que não entram no sistema. */
  async unlinkedDrivers(principal: AuthPrincipal) {
    const { rows } = await this.pool.query(
      `SELECT m.id, m.name, m.phone, m.autonomous, m.active, c.name AS "carrierName"
         FROM core.driver m LEFT JOIN core.partner c ON c.id = m.carrier_partner_id
        WHERE m.organization_id = $1 AND m.user_id IS NULL AND m.active
        ORDER BY lower(m.name), m.id`,
      [principal.organizationId]);
    return rows;
  }

  /**
   * Diz que esta pessoa é motorista: dá o papel Transportador se faltar e liga
   * o cadastro escolhido, ou cria um.
   */
  async makeDriver(principal: AuthPrincipal, userId: string, driverId?: string) {
    return this.access.transaction(async (client) => {
      const wasManaged = await this.access.lockOrganization(client, principal);
      const target = await this.user(client, principal.organizationId, userId);
      if (!target || target.status !== 'ACTIVE') {
        throw new NotFoundException({
          code: 'ERR-AUTH-USER-NOT-FOUND',
          message: 'pessoa não encontrada ou suspensa',
        });
      }
      const held = await this.access.accessOf(client, principal.organizationId, userId);
      this.access.assertReaches(principal, held);
      if (!held.grants.some((grant) => grant.role === 'TRAN')) {
        const given = await this.access.assign(
          client, principal, userId, held, [...held.ready, 'TRAN']);
        await this.access.assertStillManaged(client, principal, wasManaged);
        await audit(client, principal, 'USER_ACCESS_UPDATED', 'USER', userId,
          { roles: [...given.roles, ...given.names] });
      }
      await ensureDriver(client, principal, userId, driverId);
      return this.user(client, principal.organizationId, userId);
    });
  }

  async pairingCode(principal: AuthPrincipal, userId: string) {
    refuseSupport(principal, 'gerar o código do celular');
    const [target, held] = await this.access.transaction(async (client) => [
      await this.user(client, principal.organizationId, userId),
      await this.access.accessOf(client, principal.organizationId, userId),
    ] as const);
    if (!target || target.status !== 'ACTIVE') {
      throw new NotFoundException({
        code: 'ERR-AUTH-USER-NOT-FOUND',
        message: 'pessoa não encontrada ou suspensa',
      });
    }
    // O código abre a sessão da pessoa: não pode servir para subir de papel.
    this.access.assertReaches(principal, held);
    // O código entraria sem o segundo passo que a pessoa escolheu ter.
    if (target.twoStep) {
      throw new BadRequestException(
        'esta pessoa usa verificação em duas etapas; ela entra com e-mail, senha e o código do aplicativo');
    }
    // Recusa já aqui, antes de a pessoa sair digitando o código no curral.
    if (!(await hasPhone(this.pool, userId))) {
      await assertRoom(this.pool, principal.organizationId, 'phones');
    }
    const code = await this.devices.createCode(
      principal.organizationId, userId, principal.actorId,
    );
    await this.access.transaction((client) =>
      audit(client, principal, 'PAIRING_CODE_CREATED', 'USER', userId));
    return code;
  }

  /** Desliga os celulares da pessoa e devolve a vaga; ela continua podendo entrar. */
  async releasePhone(principal: AuthPrincipal, userId: string) {
    return this.access.transaction(async (client) => {
      await lockOrganization(client, principal.organizationId);
      const target = await this.user(client, principal.organizationId, userId);
      if (!target) throw new NotFoundException('pessoa não encontrada nesta organização');
      // Quem não mexe na conta não derruba o celular dela.
      this.access.assertReaches(principal, await this.access.accessOf(client, principal.organizationId, userId));
      const released = await releasePhones(client, principal.organizationId, { userId });
      await audit(client, principal, 'PHONE_RELEASED', 'USER', userId);
      return { devices: released.length };
    });
  }

  /** Papel pronto ou próprio que parte de Transportador. */
  private async drives(client: PoolClient, organizationId: string, userId: string) {
    const held = await this.access.accessOf(client, organizationId, userId);
    return held.grants.some((grant) => grant.role === 'TRAN');
  }

  /**
   * Cadastro que não disse as fazendas: com mais de uma na conta, a pessoa fica na
   * que está aberta, e não em todas. Quem administra tudo ou só dirige não entra.
   */
  private async keepToFocus(client: PoolClient, principal: AuthPrincipal, userId: string) {
    const { grants } = await this.access.accessOf(client, principal.organizationId, userId);
    if (isFullAdmin(grants) || grants.every(({ role }) => role === 'TRAN' || role === 'PUBL')) return;
    const { rows } = await client.query<{ id: string }>(
      'SELECT id FROM core.property WHERE organization_id = $1 AND active', [principal.organizationId]);
    if (rows.length > 1 && rows.some((farm) => farm.id === principal.propertyId)) {
      await this.setProperties(client, principal, userId, [principal.propertyId]);
    }
  }

  /** Vazio = todas, até as novas. Encerra a vigência do que saiu; nunca apaga (Doc 7 §5). */
  private async setProperties(
    client: PoolClient, principal: AuthPrincipal, userId: string, propertyIds: string[],
  ) {
    const wanted = [...new Set(propertyIds)];
    const { rowCount } = await client.query(
      `SELECT 1 FROM core.property WHERE organization_id = $1 AND id = ANY($2::uuid[])`,
      [principal.organizationId, wanted]);
    if (rowCount !== wanted.length) {
      throw new BadRequestException('escolha fazendas da sua organização');
    }
    await client.query('UPDATE core.app_user SET all_properties = $2 WHERE id = $1', [userId, wanted.length === 0]);
    await client.query(
      `UPDATE core.user_property_binding SET valid_to = now()
        WHERE user_id = $1 AND valid_to IS NULL AND NOT (property_id = ANY($2::uuid[]))`,
      [userId, wanted]);
    await client.query(
      `INSERT INTO core.user_property_binding (user_id, organization_id, property_id)
       SELECT $1, $2, unnest($3::uuid[])
       ON CONFLICT (user_id, property_id) WHERE valid_to IS NULL DO NOTHING`,
      [userId, principal.organizationId, wanted]);
  }

  private async user(client: PoolClient, organizationId: string, userId: string) {
    const { rows } = await client.query(
      `${PEOPLE} AND u.id = $2::uuid`, [organizationId, userId]);
    return rows[0] ? present(rows[0]) : undefined;
  }
}

function isUniqueViolation(error: unknown): error is { code: string } {
  return typeof error === 'object' && error !== null &&
    'code' in error && error.code === '23505';
}
