import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AREAS, areasOf, cleanLimits, Grant, grantsSql, isFullAdmin, Limits, rolesIn } from '../auth/access';
import { AuthPrincipal } from '../auth/auth.types';
import { PolicyService, ROLE_CATALOG } from '../auth/policy.service';
import { refuseSupport, requireRole } from '../auth/require-role';
import { audit } from '../database/audit';
import { changes } from '../database/changes';
import { PG_POOL } from '../database/database.module';

export type RoleInput = {
  name?: string;
  description?: string | null;
  baseRoles?: string[];
  limits?: Limits;
};

export type CustomRole = {
  id: string;
  name: string;
  description: string | null;
  baseRoles: string[];
  limits: Limits;
};

/** O que a pessoa tem agora, separado do que os papéis próprios trazem. */
export type Access = { ready: string[]; customIds: string[]; grants: Grant[] };

/** Papéis próprios em uso; $1 é a organização. */
const CUSTOM = `
  SELECT c.id, c.name, c.description, v.base_roles AS "baseRoles", v.limits
    FROM core.custom_role c
    JOIN core.custom_role_version v ON v.custom_role_id = c.id AND v.valid_to IS NULL
   WHERE c.organization_id = $1::uuid AND c.archived_at IS NULL`;

const HOLDING = 'b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())';

const isAdmin = (roles: string[]) => roles.includes('ADMO') || roles.includes('ADMP');

/**
 * Papéis próprios (Doc 7 §7): partem de papéis prontos e só tiram. Cada mudança
 * é uma versão com vigência, porque o registro feito sem internet vale pela
 * regra do dia.
 */
@Injectable()
export class RolesService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly policy: PolicyService,
  ) {}

  /** Prontos e próprios, com quantas pessoas têm cada um. */
  async list(principal: AuthPrincipal) {
    const [custom, people] = await Promise.all([
      this.pool.query<CustomRole>(`${CUSTOM} ORDER BY lower(c.name)`, [principal.organizationId]),
      this.pool.query(
        `SELECT COALESCE(b.custom_role_id::text, b.role_code) AS key, count(DISTINCT b.user_id)::int AS n
           FROM core.user_role_binding b
          WHERE b.organization_id = $1 AND ${HOLDING} GROUP BY 1`, [principal.organizationId]),
    ]);
    const count = (key: string) => people.rows.find((row) => row.key === key)?.n ?? 0;
    const ready = this.policy.roles()
      .filter((role) => role.code !== 'ADMP' || principal.roles.includes('ADMP'))
      .map((role) => ({ ...role, custom: false, baseRoles: [role.code], limits: {}, people: count(role.code) }));
    return [...ready, ...custom.rows.map((role) => ({ ...present(role), people: count(role.id) }))];
  }

  async create(principal: AuthPrincipal, input: RoleInput) {
    const role = this.check(principal, {
      id: uuidv7(), name: input.name ?? '', description: input.description ?? null,
      baseRoles: input.baseRoles ?? [], limits: input.limits ?? {},
    });
    return this.transaction(async (client) => {
      await this.named(() => client.query(
        `INSERT INTO core.custom_role (id, organization_id, name, description, created_by)
         VALUES ($1, $2, $3, $4, $5)`,
        [role.id, principal.organizationId, role.name, role.description, principal.actorId]));
      await this.addVersion(client, role);
      await audit(client, principal, 'ROLE_CREATED', 'ROLE', role.id,
        { name: role.name, roles: role.baseRoles, limits: role.limits });
      return { ...present(role), people: 0 };
    });
  }

  async update(principal: AuthPrincipal, id: string, input: RoleInput) {
    return this.transaction(async (client) => {
      const wasManaged = await this.lockOrganization(client, principal);
      const before = await this.find(client, principal, id);
      const role = this.check(principal, {
        ...before,
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.baseRoles && { baseRoles: input.baseRoles }),
        ...(input.limits && { limits: input.limits }),
      });
      this.assertRoleScope(principal, before.baseRoles);
      await this.named(() => client.query(
        'UPDATE core.custom_role SET name = $2, description = $3 WHERE id = $1',
        [id, role.name, role.description]));

      const holders = (await client.query(
        `SELECT DISTINCT b.user_id AS id FROM core.user_role_binding b
          WHERE b.custom_role_id = $1 AND ${HOLDING}`, [id])).rows.map((row) => row.id as string);
      if (!sameAccess(before, role)) {
        await client.query(
          'UPDATE core.custom_role_version SET valid_to = now() WHERE custom_role_id = $1 AND valid_to IS NULL', [id]);
        await this.addVersion(client, role);
        // O vínculo de cada pessoa acompanha os papéis de partida.
        await client.query(
          `UPDATE core.user_role_binding b SET valid_to = now()
            WHERE b.custom_role_id = $1 AND ${HOLDING} AND NOT (b.role_code = ANY($2::text[]))`,
          [id, role.baseRoles]);
        for (const userId of holders) await this.bind(client, principal.organizationId, userId, role.baseRoles, id);
        await this.assertStillManaged(client, principal, wasManaged);
      }
      const diff = changes(inWords(before), inWords(role),
        ['name', 'description', 'roleNames', ...AREAS.map((area) => `area.${area}`)]);
      if (Object.keys(diff.after).length) {
        await audit(client, principal, 'ROLE_UPDATED', 'ROLE', id,
          { name: role.name, fields: Object.keys(diff.after), ...diff, people: holders.length });
      }
      return { ...present(role), people: holders.length };
    });
  }

  /** Papel arquivado some das escolhas; o que foi registrado com ele continua valendo. */
  async archive(principal: AuthPrincipal, id: string) {
    return this.transaction(async (client) => {
      const role = await this.find(client, principal, id);
      this.assertRoleScope(principal, role.baseRoles);
      const { rows } = await client.query(
        `SELECT DISTINCT u.name FROM core.user_role_binding b JOIN core.app_user u ON u.id = b.user_id
          WHERE b.custom_role_id = $1 AND ${HOLDING} ORDER BY u.name`, [id]);
      if (rows.length) {
        const names = rows.slice(0, 3).map((row) => row.name).join(', ');
        const more = rows.length > 3 ? ` e mais ${rows.length - 3}` : '';
        throw new ConflictException({
          code: 'ERR-ROLE-IN-USE',
          message: `ainda tem este papel: ${names}${more}. Troque o papel em Pessoas antes de excluir`,
        });
      }
      await client.query('UPDATE core.custom_role SET archived_at = now() WHERE id = $1', [id]);
      await audit(client, principal, 'ROLE_ARCHIVED', 'ROLE', id, { name: role.name });
      return { id, archived: true };
    });
  }

  // ------------------------------------------------------- papéis da pessoa

  async accessOf(client: PoolClient, organizationId: string, userId: string): Promise<Access> {
    const { rows } = await client.query(grantsSql('$1::uuid', '$2::uuid'), [userId, organizationId]);
    return {
      ready: [...new Set<string>(rows.filter((row) => !row.customRoleId).map((row) => row.role))],
      customIds: [...new Set<string>(rows.filter((row) => row.customRoleId).map((row) => row.customRoleId))],
      grants: rows.map(({ role, limits }) => ({ role, limits })),
    };
  }

  /** Troca o que veio; o que não veio fica como está. Encerra vigência, nunca apaga. */
  async assign(
    client: PoolClient, principal: AuthPrincipal, userId: string,
    before: Access, roles?: string[], customRoleIds?: string[],
  ): Promise<{ roles: string[]; names: string[] }> {
    const ready = [...new Set(roles ?? before.ready)];
    const wanted = [...new Set(customRoleIds ?? before.customIds)];
    if (ready.length + wanted.length === 0) {
      throw new BadRequestException('escolha pelo menos um papel');
    }
    // Trava os papéis próprios: editar ou arquivar ao mesmo tempo espera.
    const { rows: custom } = await client.query<CustomRole>(
      `${CUSTOM} AND c.id = ANY($2::uuid[]) FOR SHARE OF c`, [principal.organizationId, wanted]);
    if (custom.length !== wanted.length) {
      throw new BadRequestException('escolha papéis da sua organização');
    }
    this.assertRoleScope(principal, [
      ...ready.filter((role) => !before.ready.includes(role)),
      ...custom.filter((role) => !before.customIds.includes(role.id)).flatMap((role) => role.baseRoles),
    ]);
    await client.query(
      `UPDATE core.user_role_binding b SET valid_to = now()
        WHERE b.user_id = $1::uuid AND b.organization_id = $2::uuid AND ${HOLDING}
          AND NOT CASE WHEN b.custom_role_id IS NULL THEN b.role_code = ANY($3::text[])
                       ELSE b.custom_role_id = ANY($4::uuid[]) END`,
      [userId, principal.organizationId, ready, wanted]);
    await this.bind(client, principal.organizationId, userId, ready, null);
    for (const role of custom) {
      await this.bind(client, principal.organizationId, userId, role.baseRoles, role.id);
    }
    return { roles: ready, names: custom.map((role) => role.name) };
  }

  private async bind(
    client: PoolClient, organizationId: string, userId: string, roles: string[], customRoleId: string | null,
  ) {
    await client.query(
      `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from, custom_role_id)
       SELECT $1::uuid, $2::uuid, wanted.role, now(), $4::uuid
         FROM unnest($3::text[]) AS wanted(role)
        WHERE NOT EXISTS (
          SELECT 1 FROM core.user_role_binding b
           WHERE b.user_id = $1::uuid AND b.organization_id = $2::uuid AND b.role_code = wanted.role
             AND b.custom_role_id IS NOT DISTINCT FROM $4::uuid AND ${HOLDING})`,
      [userId, organizationId, roles, customRoleId]);
  }

  // -------------------------------------------------------------- barreiras

  /**
   * Papel de administração só passa pela mão de quem administra sem corte: senão
   * um administrador limitado daria a si, ou a outro, o que lhe tiraram.
   */
  assertRoleScope(principal: AuthPrincipal, roles: string[]) {
    if (roles.includes('ADMP') && !principal.roles.includes('ADMP')) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-ROLE-SCOPE',
        message: 'somente outro administrador da plataforma concede ADMP',
      });
    }
    if (!isAdmin(roles)) return;
    refuseSupport(principal, 'dar ou mudar o papel de administrador');
    if (!isFullAdmin(principal.grants)) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-ROLE-SCOPE',
        message: 'só um administrador com acesso completo dá ou muda papel de administrador',
      });
    }
  }

  /** Entrar no lugar de alguém (senha, e-mail, código) não pode servir para subir de papel. */
  assertReaches(principal: AuthPrincipal, target: Access) {
    const roles = target.grants.map((grant) => grant.role);
    if (roles.includes('ADMP')) this.assertRoleScope(principal, ['ADMP']);
    if (isAdmin(roles) && !isFullAdmin(principal.grants)) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-ROLE-SCOPE',
        message: 'só um administrador com acesso completo mexe na conta de outro administrador',
      });
    }
  }

  /**
   * Um administrador por vez: dois tirando o acesso um do outro deixariam a conta
   * sem ninguém. Devolve se hoje há quem administre tudo.
   */
  async lockOrganization(client: PoolClient, principal: AuthPrincipal): Promise<boolean> {
    await client.query('SELECT 1 FROM core.organization WHERE id = $1 FOR NO KEY UPDATE', [principal.organizationId]);
    return this.hasFullAdmin(client, principal.organizationId);
  }

  /** Confere o resultado, na mesma transação: ninguém se tranca para fora. */
  async assertStillManaged(client: PoolClient, principal: AuthPrincipal, wasManaged: boolean) {
    if (!principal.support) {
      const mine = await this.accessOf(client, principal.organizationId, principal.actorId);
      if (!isAdmin(rolesIn(mine.grants, 'PEOPLE', 'WRITE'))) {
        throw new BadRequestException({
          code: 'ERR-AUTH-SELF',
          message: 'sua conta precisa continuar cuidando das pessoas; peça a outro administrador',
        });
      }
    }
    if (wasManaged && !(await this.hasFullAdmin(client, principal.organizationId))) {
      throw new ConflictException({
        code: 'ERR-ROLE-LAST-ADMIN',
        message: 'a conta precisa de pelo menos um administrador com acesso completo',
      });
    }
  }

  private async hasFullAdmin(client: PoolClient, organizationId: string): Promise<boolean> {
    const { rows } = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM core.app_user u
           CROSS JOIN LATERAL (${grantsSql('u.id', 'u.organization_id')}) g
          WHERE u.organization_id = $1 AND u.status = 'ACTIVE'
            AND g.role IN ('ADMO', 'ADMP') AND g.limits = '{}'::jsonb) AS ok`, [organizationId]);
    return rows[0].ok;
  }

  private check(principal: AuthPrincipal, input: CustomRole): CustomRole {
    requireRole(principal, ['ADMO']);
    const name = input.name.trim();
    if (name.length < 2) throw new BadRequestException('dê um nome ao papel');
    if (ROLE_CATALOG.some((role) => role.name.toLowerCase() === name.toLowerCase())) throw sameName();
    const baseRoles = [...new Set(input.baseRoles)].sort();
    if (!baseRoles.length) throw new BadRequestException('escolha de que papel este parte');
    this.assertRoleScope(principal, baseRoles);
    const limits = cleanLimits(baseRoles, input.limits);
    const areas = areasOf(baseRoles.map((role) => ({ role, limits })));
    if (AREAS.every((area) => areas[area] === 'NONE')) {
      throw new BadRequestException('deixe o papel ver pelo menos uma parte');
    }
    return { ...input, name, description: input.description?.trim() || null, baseRoles, limits };
  }

  private addVersion(client: PoolClient, role: CustomRole) {
    return client.query(
      `INSERT INTO core.custom_role_version (custom_role_id, base_roles, limits, valid_from)
       VALUES ($1, $2, $3, now())`, [role.id, role.baseRoles, JSON.stringify(role.limits)]);
  }

  private async find(client: PoolClient, principal: AuthPrincipal, id: string): Promise<CustomRole> {
    const { rows } = await client.query<CustomRole>(
      `${CUSTOM} AND c.id = $2 FOR UPDATE OF c`, [principal.organizationId, id]);
    if (!rows[0]) throw new NotFoundException('papel não encontrado nesta organização');
    return rows[0];
  }

  private async named(work: () => Promise<unknown>) {
    try {
      await work();
    } catch (error) {
      if ((error as { code?: string }).code === '23505') throw sameName();
      throw error;
    }
  }

  async transaction<T>(work: (client: PoolClient) => Promise<T>) {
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

const LEVEL_WORDS = { NONE: 'não vê', READ: 'só vê', WRITE: 'vê e registra' };

/** O papel como o "Quem mexeu" o mostra: uma linha por parte do sistema. */
const inWords = (role: CustomRole): Record<string, unknown> => ({
  name: role.name,
  description: role.description,
  roleNames: role.baseRoles.map((code) => ROLE_CATALOG.find((item) => item.code === code)?.name ?? code).sort(),
  ...Object.fromEntries(Object.entries(areasOf(role.baseRoles.map((code) => ({ role: code, limits: role.limits }))))
    .map(([area, level]) => [`area.${area}`, LEVEL_WORDS[level]])),
});

const sameName = () => new ConflictException({
  code: 'ERR-ROLE-NAME', message: 'já existe um papel com este nome',
});

const present = (role: CustomRole) => ({
  ...role, custom: true, areas: areasOf(role.baseRoles.map((code) => ({ role: code, limits: role.limits }))),
});

const sameAccess = (a: CustomRole, b: CustomRole) =>
  [...a.baseRoles].sort().join() === [...b.baseRoles].sort().join() &&
  AREAS.every((area) => a.limits[area] === b.limits[area]);
