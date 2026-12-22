import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { v7 as uuidv7 } from 'uuid';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { hashPassword } from '../auth/password';
import { refuseSupport } from '../auth/require-role';
import { PolicyService } from '../auth/policy.service';
import { audit } from '../database/audit';
import { PG_POOL } from '../database/database.module';
import { DeviceIdentityService } from '../devices/device-identity.service';

export type CreateUserInput = {
  name: string;
  email?: string;
  phone?: string | null;
  password?: string;
  roles: string[];
  propertyIds?: string[];
};

export type UpdateUserInput = {
  name?: string;
  email?: string;
  phone?: string | null;
  password?: string;
  propertyIds?: string[];
  resetTwoStep?: boolean;
  status?: 'ACTIVE' | 'SUSPENDED';
  roles?: string[];
};

/** Uma pessoa por linha; $1 é a organização. */
const PEOPLE = `
  SELECT u.id, u.name, u.email, u.phone, u.status,
         u.professional_credential AS "professionalCredential",
         u.created_at AS "createdAt",
         u.totp_enabled_at IS NOT NULL AS "twoStep",
         ARRAY(SELECT DISTINCT b.role_code FROM core.user_role_binding b
                WHERE b.user_id = u.id AND b.organization_id = u.organization_id
                  AND b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())
                ORDER BY b.role_code) AS roles,
         ARRAY(SELECT f.property_id FROM core.user_property_binding f
                WHERE f.user_id = u.id AND f.organization_id = u.organization_id
                  AND f.valid_to IS NULL) AS "propertyIds"
    FROM core.app_user u
   WHERE u.organization_id = $1::uuid`;

@Injectable()
export class AdminService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly policy: PolicyService,
    private readonly devices: DeviceIdentityService,
  ) {}

  roles(principal: AuthPrincipal) {
    return this.policy.roles().filter(
      (role) => role.code !== 'ADMP' || principal.roles.includes('ADMP'),
    );
  }

  async users(principal: AuthPrincipal) {
    const { rows } = await this.pool.query(
      `${PEOPLE} ORDER BY (u.status = 'ACTIVE') DESC, lower(u.name)`,
      [principal.organizationId],
    );
    return rows;
  }

  async create(principal: AuthPrincipal, input: CreateUserInput) {
    this.assertAssignableRoles(principal, input.roles);
    if (input.password !== undefined) refuseSupport(principal, 'criar a senha de alguém');
    if (input.roles.includes('ADMO')) refuseSupport(principal, 'dar o papel de administrador');
    return this.transaction(async (client) => {
      const id = uuidv7();
      try {
        await client.query(
          `INSERT INTO core.app_user
             (id, oidc_subject, name, email, password_hash, organization_id, phone,
              must_change_password)
           VALUES ($1::uuid, $2, $3, $6, $4, $5::uuid, $7, $4::text IS NOT NULL)`,
          [
            id,
            input.email?.toLowerCase() ?? id,
            input.name.trim(),
            input.password === undefined ? null : hashPassword(input.password),
            principal.organizationId,
            input.email?.toLowerCase() ?? null,
            input.phone ?? null,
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
      await this.addRoles(client, id, principal.organizationId, input.roles);
      if (input.propertyIds?.length) {
        await this.setProperties(client, principal, id, input.propertyIds);
      }
      await audit(client, principal, 'USER_CREATED', 'USER', id, {
        name: input.name.trim(), roles: input.roles,
      });
      return this.user(client, principal.organizationId, id);
    });
  }

  async update(
    principal: AuthPrincipal,
    userId: string,
    input: UpdateUserInput,
  ) {
    if (input.roles) this.assertAssignableRoles(principal, input.roles);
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
    if (
      userId === principal.actorId &&
      input.roles &&
      !input.roles.some((role) => role === 'ADMO' || role === 'ADMP')
    ) {
      throw new BadRequestException({
        code: 'ERR-AUTH-SELF',
        message: 'sua conta precisa manter um perfil administrativo',
      });
    }

    return this.transaction(async (client) => {
      const target = await this.user(client, principal.organizationId, userId);
      if (!target) {
        throw new NotFoundException({
          code: 'ERR-AUTH-USER-NOT-FOUND',
          message: 'pessoa não encontrada nesta organização',
        });
      }
      // Trocar a senha ou o e-mail de alguém é entrar no lugar dele: vale a
      // mesma barreira de conceder o papel.
      this.assertAssignableRoles(principal, target.roles);
      if (input.roles?.includes('ADMO') && !target.roles.includes('ADMO')) {
        refuseSupport(principal, 'dar o papel de administrador');
      }

      if (input.name !== undefined || input.email !== undefined ||
          input.password !== undefined || input.status !== undefined ||
          input.phone !== undefined || input.resetTwoStep) {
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

      if (input.roles !== undefined) {
        await client.query(
          `UPDATE core.user_role_binding
              SET valid_to = now()
            WHERE user_id = $1::uuid AND organization_id = $2::uuid
              AND valid_from <= now()
              AND (valid_to IS NULL OR valid_to > now())
              AND NOT (role_code = ANY($3::text[]))`,
          [userId, principal.organizationId, input.roles],
        );
        await this.addRoles(
          client,
          userId,
          principal.organizationId,
          input.roles,
        );
      }

      if (input.propertyIds !== undefined) {
        await this.setProperties(client, principal, userId, input.propertyIds);
      }

      // E-mail e telefone ficam de fora: só se diz que mudaram.
      await audit(client, principal, 'USER_ACCESS_UPDATED', 'USER', userId, {
        name: input.name,
        emailChanged: input.email !== undefined || undefined,
        phoneChanged: input.phone !== undefined || undefined,
        status: input.status,
        roles: input.roles,
        properties: input.propertyIds?.length,
        twoStepReset: input.resetTwoStep || undefined,
        passwordChanged: input.password !== undefined,
      });
      return this.user(client, principal.organizationId, userId);
    });
  }

  async pairingCode(principal: AuthPrincipal, userId: string) {
    refuseSupport(principal, 'gerar o código do celular');
    const target = await this.transaction((client) =>
      this.user(client, principal.organizationId, userId));
    if (!target || target.status !== 'ACTIVE') {
      throw new NotFoundException({
        code: 'ERR-AUTH-USER-NOT-FOUND',
        message: 'pessoa não encontrada ou suspensa',
      });
    }
    // O código abre a sessão da pessoa: não pode servir para subir de papel.
    this.assertAssignableRoles(principal, target.roles);
    // O código entraria sem o segundo passo que a pessoa escolheu ter.
    if (target.twoStep) {
      throw new BadRequestException(
        'esta pessoa usa verificação em duas etapas; ela entra com e-mail, senha e o código do aplicativo');
    }
    const code = await this.devices.createCode(
      principal.organizationId, userId, principal.actorId,
    );
    await this.transaction((client) =>
      audit(client, principal, 'PAIRING_CODE_CREATED', 'USER', userId));
    return code;
  }

  private async addRoles(
    client: PoolClient,
    userId: string,
    organizationId: string,
    roles: string[],
  ) {
    for (const role of roles) {
      await client.query(
        `INSERT INTO core.user_role_binding
           (user_id, organization_id, role_code, valid_from)
         SELECT $1::uuid, $2::uuid, $3, now()
          WHERE NOT EXISTS (
            SELECT 1 FROM core.user_role_binding
             WHERE user_id = $1::uuid AND organization_id = $2::uuid
               AND role_code = $3 AND valid_from <= now()
               AND (valid_to IS NULL OR valid_to > now())
          )`,
        [userId, organizationId, role],
      );
    }
  }

  /** Vazio = todas. Encerra a vigência do que saiu; nunca apaga (Doc 7 §5). */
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

  private assertAssignableRoles(principal: AuthPrincipal, roles: string[]) {
    if (roles.includes('ADMP') && !principal.roles.includes('ADMP')) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-ROLE-SCOPE',
        message: 'somente outro administrador da plataforma concede ADMP',
      });
    }
  }

  private async user(client: PoolClient, organizationId: string, userId: string) {
    const { rows } = await client.query(
      `${PEOPLE} AND u.id = $2::uuid`, [organizationId, userId]);
    return rows[0];
  }

  private async transaction<T>(work: (client: PoolClient) => Promise<T>) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

function isUniqueViolation(error: unknown): error is { code: string } {
  return typeof error === 'object' && error !== null &&
    'code' in error && error.code === '23505';
}
