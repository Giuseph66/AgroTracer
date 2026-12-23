import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, createPublicKey, timingSafeEqual, verify } from 'node:crypto';
import { Pool } from 'pg';

import { audit } from '../database/audit';
import { NO_PLAN, planRefusal, sessionPlan, stateOf } from '../plans/plan';
import { PG_POOL } from '../database/database.module';
import { DeviceIdentityService, DeviceInfo, organizationSuspended } from '../devices/device-identity.service';
import { PolicyService, roleName } from './policy.service';
import { Grant, grantsSql, isFullAdmin } from './access';
import { farmZone } from './farm-zone';
import { refuseSupport } from './require-role';
import { AuthConfig, AuthPrincipal } from './auth.types';
import { hashApiKey } from './api-key';
import { hashPassword, verifyPassword } from './password';
import { appSecret, seal, unseal } from './secret';
import { newTotpSecret, totpStep, totpUri } from './totp';

type JwtClaims = Record<string, unknown> & {
  sub?: string;
  exp?: number;
  iss?: string;
  iat?: number;
};

const DEV_PROPERTY_ID = '66666666-6666-4666-8666-666666666666';

/** Renovar vale para quem usa; depois disto, entra-se de novo. */
const SESSION_MAX_AGE_MS = 180 * 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Mesmo limite do código de entrada: erra-se pouco antes de travar. */
const PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const MAX_PASSWORD_FAILURES = 10;

/** Como achar a pessoa: cada entrada usa um só, nunca "qualquer um que case". */
type Lookup = { id: string } | { email: string; password: string } | { subject: string };

/** Como sai do banco; a data de corte das sessões não vai para fora. */
type Found = AuthPrincipal & { sessionsValidFrom?: number | null };

/** Quando e como a pessoa entrou; renovar a sessão não muda isso. */
type Entry = { enteredAt?: number; byCode?: boolean };

/** Conferida quando o e-mail não existe: a demora não conta se ele existe. */
const NOBODY = hashPassword('ninguém');

/** Organização sem propriedade: id que não casa com nenhuma linha. */
const NO_PROPERTY = '00000000-0000-4000-8000-000000000000';

@Injectable()
export class AuthService {
  private jwks: { expiresAt: number; keys: Record<string, unknown>[] } | null = null;

  /** Erros de senha nos últimos 15 minutos, por pessoa ou por e-mail e IP. */
  private passwordFailures = new Map<string, number[]>();

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly policy: PolicyService,
    private readonly devices: DeviceIdentityService,
  ) {}

  config(): AuthConfig {
    const mode = process.env.AUTH_MODE === 'oidc' ? 'oidc' : 'dev';
    return {
      required: true,
      mode,
      issuer: process.env.OIDC_ISSUER ?? null,
    };
  }

  async devLogin(
    email: string, password: string, device: DeviceInfo & { web?: boolean; twoStepCode?: string } = {},
    ip = '',
  ) {
    this.assertLocalLogin();
    // Com o IP na chave, quem erra de propósito não tranca a conta do dono.
    const key = `${email.toLowerCase()}|${ip}`;
    this.countPasswordTry(key);
    const principal = await this.findPrincipal({ email, password });
    if (!principal) throw new UnauthorizedException('credenciais inválidas');
    if (principal.twoStep) await this.checkSecondStep(principal.actorId, device.twoStepCode);
    this.passwordFailures.delete(key);
    const deviceId = await this.devices.deviceFor(
      principal.organizationId, principal.actorId, { ...device, ip: ip || undefined },
    );
    // Só a entrada com senha no site: renovar a sessão não é entrar de novo.
    if (device.web) {
      await audit(this.pool, principal, 'SITE_ENTERED', 'USER', principal.actorId, { how: 'password' });
    }
    // Sessão do site não é aparelho: bloquear um celular não pode derrubá-la.
    return this.session(principal, device.web ? null : deviceId ?? null);
  }

  /** Entrada do peão: código numérico gerado no site, vale uma vez. */
  async pair(code: string, device: DeviceInfo, ip: string) {
    this.assertLocalLogin();
    const { userId, deviceId } = await this.devices.redeem(code, device, ip);
    const principal = await this.findPrincipal({ id: userId });
    if (!principal) throw new UnauthorizedException('usuário não cadastrado');
    return this.session(principal, deviceId ?? null, { byCode: true });
  }

  /** Renova o prazo de quem está usando, sem pedir senha de novo. */
  async refresh(token: string) {
    this.assertLocalLogin();
    const principal = await this.verifyToken(token);
    const claims = this.verifyDevToken(token);
    const enteredAt = Number(claims.entered_at ?? claims.iat);
    if (!(enteredAt * 1000 > Date.now() - SESSION_MAX_AGE_MS)) {
      throw new UnauthorizedException('sessão antiga demais; entre de novo');
    }
    return this.session(
      principal, stringValue(claims.device_id) ?? null, { enteredAt, byCode: claims.by_code === true });
  }

  /** Quem entra só pelo código do celular não tem senha. */
  async canChangePassword(user: AuthPrincipal): Promise<boolean> {
    if (this.config().mode !== 'dev') return false;
    const { rows } = await this.pool.query(
      `SELECT password_hash IS NOT NULL AS has FROM core.app_user WHERE id = $1`,
      [user.actorId],
    );
    return !!rows[0]?.has;
  }

  /**
   * Confere a senha de quem já entrou. Nada aqui responde 401: o site entende
   * 401 como sessão vencida e tiraria a pessoa da tela por errar a senha atual.
   */
  private async confirmPassword(user: AuthPrincipal, password: string) {
    if (this.config().mode !== 'dev') {
      throw new BadRequestException('a senha é trocada no serviço de entrada da organização');
    }
    this.countPasswordTry(user.actorId);
    const { rows } = await this.pool.query(
      `SELECT password_hash AS hash FROM core.app_user WHERE id = $1`,
      [user.actorId],
    );
    const hash = rows[0]?.hash;
    if (!hash) throw new BadRequestException('sua entrada é por código, não há senha para trocar');
    if (!verifyPassword(password, hash)) {
      throw new BadRequestException('a senha atual não confere');
    }
    this.passwordFailures.delete(user.actorId);
  }

  /** Troca a própria senha e derruba quem entrou com a antiga. */
  async changePassword(user: AuthPrincipal, current: string, next: string) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    await this.confirmPassword(user, current);
    if (current === next) throw new BadRequestException('a senha nova precisa ser diferente da atual');
    await this.updateSelf(user, 'PASSWORD_CHANGED',
      `password_hash = $2, must_change_password = false,
       sessions_valid_from = date_trunc('second', now())`, [hashPassword(next)]);
    return { data: { changed: true, ...this.session(user, user.deviceId) } };
  }

  /** Encerra as outras entradas por senha; a do código se bloqueia em Aparelhos. */
  async endOtherSessions(user: AuthPrincipal) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    await this.updateSelf(user, 'SESSIONS_ENDED',
      `sessions_valid_from = date_trunc('second', now())`, []);
    return { data: this.session(user, user.deviceId) };
  }

  async updateProfile(user: AuthPrincipal, input: { name?: string; phone?: string | null }) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    const fields = (['name', 'phone'] as const).filter((key) => input[key] !== undefined);
    if (!fields.length) throw new BadRequestException('nada para mudar');
    await this.updateSelf(user, 'PROFILE_UPDATED',
      fields.map((key, index) => `${key} = $${index + 2}`).join(', '),
      fields.map((key) => input[key]), { fields });
    return { data: { changed: true } };
  }

  /** Primeiro passo: gera o segredo. Só vale depois do código conferido. */
  async startTwoStep(user: AuthPrincipal, password: string) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    await this.confirmPassword(user, password);
    if (user.twoStep) throw new BadRequestException('a verificação em duas etapas já está ligada');
    const secret = newTotpSecret();
    await this.pool.query(
      `UPDATE core.app_user SET totp_secret = $2, totp_last_step = NULL
        WHERE id = $1 AND totp_enabled_at IS NULL`, [user.actorId, seal(secret)]);
    return { data: { secret, uri: totpUri(secret, user.email ?? user.name) } };
  }

  async confirmTwoStep(user: AuthPrincipal, code: string) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    if (user.twoStep) throw new BadRequestException('a verificação em duas etapas já está ligada');
    if (!(await this.acceptCode(user.actorId, code))) {
      throw new BadRequestException('o código não confere; use o número que aparece agora');
    }
    await this.updateSelf(user, 'TWO_STEP_ENABLED', 'totp_enabled_at = now()', []);
    return { data: { enabled: true } };
  }

  async disableTwoStep(user: AuthPrincipal, password: string) {
    refuseSupport(user, 'mudar a própria conta por aqui');
    await this.confirmPassword(user, password);
    await this.updateSelf(user, 'TWO_STEP_DISABLED',
      'totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL', []);
    return { data: { enabled: false } };
  }

  private async checkSecondStep(actorId: string, code?: string) {
    if (!code) {
      throw new UnauthorizedException({
        code: 'ERR-AUTH-2STEP', message: 'informe o código do aplicativo de verificação',
      });
    }
    if (!(await this.acceptCode(actorId, code))) {
      throw new UnauthorizedException({
        code: 'ERR-AUTH-2STEP-WRONG', message: 'o código não confere; use o número que aparece agora',
      });
    }
  }

  /** O intervalo aceito é gravado na mesma consulta: código não vale duas vezes. */
  private async acceptCode(actorId: string, code: string): Promise<boolean> {
    const key = `2step:${actorId}`;
    this.countPasswordTry(key);
    const { rows } = await this.pool.query(
      `SELECT totp_secret AS secret, totp_last_step AS last FROM core.app_user WHERE id = $1`,
      [actorId]);
    if (!rows[0]?.secret) return false;
    const last = rows[0].last === null ? null : Number(rows[0].last);
    const step = totpStep(unseal(rows[0].secret), code, last);
    if (step === undefined) return false;
    const { rowCount } = await this.pool.query(
      `UPDATE core.app_user SET totp_last_step = $2
        WHERE id = $1 AND (totp_last_step IS NULL OR totp_last_step < $2)`, [actorId, step]);
    if (rowCount) this.passwordFailures.delete(key);
    return !!rowCount;
  }

  private async updateSelf(
    user: AuthPrincipal, action: string, set: string, values: unknown[], detail: object = {},
  ) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`UPDATE core.app_user SET ${set} WHERE id = $1`, [user.actorId, ...values]);
      await audit(client, user, action, 'USER', user.actorId, detail);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Conta antes de conferir: uma rajada em paralelo não fura o limite. */
  private countPasswordTry(key: string) {
    const since = Date.now() - PASSWORD_WINDOW_MS;
    if (this.passwordFailures.size > 1000) {
      for (const [other, tries] of this.passwordFailures) {
        if (!tries.some((at) => at > since)) this.passwordFailures.delete(other);
      }
    }
    const failures = (this.passwordFailures.get(key) ?? []).filter((at) => at > since);
    if (failures.length >= MAX_PASSWORD_FAILURES) {
      throw new HttpException(
        { code: 'ERR-AUTH-LOCKED', message: 'muitas tentativas; espere 15 minutos' }, 429);
    }
    this.passwordFailures.set(key, [...failures, Date.now()]);
  }

  /** Troca a propriedade em foco no site, só entre as da própria organização. */
  async withProperty(principal: AuthPrincipal, propertyId: string): Promise<AuthPrincipal> {
    const { rows } = UUID.test(propertyId)
      ? await this.pool.query(
        `SELECT id, name, uf FROM core.property
          WHERE id = $1 AND organization_id = $2
            AND ($3::uuid[] IS NULL OR id = ANY($3::uuid[]))`,
        [propertyId, principal.organizationId, principal.propertyIds],
      )
      : { rows: [] };
    if (!rows[0]) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-403',
        message: 'esta fazenda não está no seu acesso',
      });
    }
    return {
      ...principal,
      propertyId: rows[0].id,
      propertyName: rows[0].name,
      timeZone: farmZone(rows[0].uf),
    };
  }

  /**
   * Põe o administrador dentro da conta do cliente. A pessoa continua a mesma:
   * tudo o que fizer sai no nome dele, marcado como suporte.
   */
  async withSupport(admin: AuthPrincipal, supportId: string): Promise<AuthPrincipal> {
    const { rows } = UUID.test(supportId) && admin.permissions.includes('platform.manage')
      ? await this.pool.query(
        `SELECT s.id, s.reason, s.expires_at AS "expiresAt",
                o.id AS "organizationId", o.org_type AS "organizationType",
                COALESCE(o.trade_name, o.legal_name) AS "organizationName",
                p.id AS "propertyId", p.name AS "propertyName", p.uf
           FROM core.support_session s
           JOIN core.organization o ON o.id = s.organization_id
           LEFT JOIN LATERAL (
             SELECT id, name, uf FROM core.property
              WHERE organization_id = o.id ORDER BY active DESC, created_at LIMIT 1
           ) p ON true
          WHERE s.id = $1 AND s.admin_id = $2 AND s.ended_at IS NULL
            AND s.expires_at > now() AND o.support_allowed AND o.org_type <> 'FOUNDATION'`,
        [supportId, admin.actorId])
      : { rows: [] };
    const row = rows[0];
    if (!row) {
      throw new ForbiddenException({
        code: 'ERR-SUPPORT-ENDED', message: 'o acesso de suporte terminou',
      });
    }
    return {
      ...admin,
      organizationId: row.organizationId,
      organizationName: row.organizationName,
      organizationType: row.organizationType,
      propertyId: row.propertyId ?? NO_PROPERTY,
      propertyName: row.propertyName ?? 'Sem propriedade cadastrada',
      timeZone: farmZone(row.uf),
      propertyIds: null,
      deviceId: null,
      ...this.policy.access([{ role: 'ADMO', limits: {} }], ['Suporte']),
      plan: await sessionPlan(this.pool, row.organizationId),
      support: {
        id: row.id,
        organizationName: row.organizationName,
        reason: row.reason,
        expiresAt: new Date(row.expiresAt).toISOString(),
      },
    };
  }

  /** Outro sistema do cliente: só leitura, e só nas rotas marcadas. */
  async apiKeyPrincipal(key: string): Promise<AuthPrincipal> {
    const { rows } = await this.pool.query(
      `UPDATE core.api_key k SET last_used_at = now()
         FROM core.organization o
        WHERE k.key_hash = $1 AND k.revoked_at IS NULL
          AND o.id = k.organization_id AND o.status = 'ACTIVE'
        RETURNING k.name, k.created_by AS "actorId", o.id AS "organizationId",
                  o.org_type AS "organizationType",
                  COALESCE(o.trade_name, o.legal_name) AS "organizationName",
                  (SELECT json_build_object('id', p.id, 'name', p.name, 'uf', p.uf)
                     FROM core.property p WHERE p.organization_id = o.id
                    ORDER BY p.active DESC, p.created_at LIMIT 1) AS property`,
      [hashApiKey(key)]);
    const row = rows[0];
    if (!row) throw new UnauthorizedException('chave de integração inválida ou cancelada');
    const plan = await sessionPlan(this.pool, row.organizationId);
    if (stateOf(plan, 'API') === 'HIDE') throw new ForbiddenException(planRefusal('API', plan));
    return {
      actorId: row.actorId,
      organizationId: row.organizationId,
      organizationName: row.organizationName,
      organizationType: row.organizationType,
      propertyId: row.property?.id ?? NO_PROPERTY,
      propertyName: row.property?.name ?? 'Sem propriedade cadastrada',
      timeZone: farmZone(row.property?.uf),
      propertyIds: null,
      deviceId: null,
      subject: row.actorId,
      name: `Integração ${row.name}`,
      email: null,
      phone: null,
      uiMode: null,
      ...this.policy.access([{ role: 'AUDI', limits: {} }], ['Integração']),
      mustChangePassword: false,
      twoStep: false,
      support: null,
      plan,
    };
  }

  private assertLocalLogin() {
    if (this.config().mode !== 'dev') {
      throw new UnauthorizedException('login local desabilitado');
    }
  }

  private session(principal: AuthPrincipal, deviceId: string | null, entry: Entry = {}) {
    const { sessionsValidFrom: _, ...person } = principal as Found;
    const scoped = { ...person, deviceId: deviceId ?? principal.deviceId };
    return {
      accessToken: this.signDevToken(scoped, deviceId, entry),
      tokenType: 'Bearer',
      expiresIn: this.tokenTtlSeconds(),
      principal: scoped,
    };
  }

  async me(token: string): Promise<AuthPrincipal> {
    return this.verifyToken(token);
  }

  async verifyToken(token: string): Promise<AuthPrincipal> {
    const claims = this.config().mode === 'oidc'
      ? await this.verifyOidcToken(token)
      : this.verifyDevToken(token);
    const subject = stringValue(claims.sub);
    if (!subject) throw new UnauthorizedException('token sem subject');
    if (typeof claims.exp === 'number' && claims.exp * 1000 <= Date.now()) {
      throw new UnauthorizedException('token expirado');
    }

    const oidc = this.config().mode === 'oidc';
    if (oidc && this.config().issuer && claims.iss !== this.config().issuer) {
      throw new UnauthorizedException('issuer OIDC inválido');
    }
    // A sessão local vale pelo id: e-mail muda e pode passar para outra pessoa.
    const actorId = stringValue(claims.actor_id);
    if (!oidc && !actorId) throw new UnauthorizedException('token inválido');
    const principal = await this.findPrincipal(oidc ? { subject } : { id: actorId! });
    if (!principal) throw new UnauthorizedException('usuário não cadastrado');
    const deviceId = stringValue(claims.device_id);
    if (deviceId) await this.devices.assertUsable(deviceId, principal.actorId);
    // Trocar a senha derruba quem entrou com ela, no site ou no celular. Quem
    // entrou por código segue: a fila do curral não pode parar por isso.
    if (claims.by_code !== true && principal.sessionsValidFrom && Number(claims.iat) * 1000 < principal.sessionsValidFrom) {
      throw new UnauthorizedException('sessão encerrada; entre de novo');
    }
    const { sessionsValidFrom, ...user } = principal;
    return { ...user, deviceId: deviceId ?? user.deviceId };
  }

  private async findPrincipal(
    who: Lookup,
  ): Promise<Found | undefined> {
    const [where, value] = 'id' in who ? ['u.id = $1::uuid', who.id]
      : 'email' in who ? ['lower(u.email) = lower($1)', who.email]
      : ['u.oidc_subject = $1', who.subject];
    if ('id' in who && !UUID.test(who.id)) return undefined;
    const { rows } = await this.pool.query(
      `SELECT u.id AS "actorId", u.oidc_subject AS subject,
              u.name, u.email, u.phone, u.ui_mode AS "uiMode", u.organization_id AS "organizationId",
              COALESCE(o.trade_name, o.legal_name) AS "organizationName",
              o.org_type AS "organizationType", o.status AS "organizationStatus",
              p.id AS "ownPropertyId", p.name AS "propertyName", p.uf,
              u.password_hash AS "passwordHash", u.must_change_password AS "mustChangePassword",
              u.totp_enabled_at IS NOT NULL AS "twoStep",
              u.sessions_valid_from AS "sessionsValidFrom",
              u.status, access.grants, access.farms
         FROM core.app_user u
         JOIN core.organization o ON o.id = u.organization_id
        CROSS JOIN LATERAL (
          SELECT (SELECT COALESCE(json_agg(g ORDER BY g."customName" NULLS FIRST), '[]')
                    FROM (${grantsSql('u.id', 'u.organization_id')}) g
                   -- papel da plataforma só existe dentro da própria plataforma
                   WHERE g.role <> 'ADMP' OR o.org_type = 'FOUNDATION') AS grants,
                 ARRAY(
                   SELECT f.property_id FROM core.user_property_binding f
                    WHERE f.user_id = u.id AND f.organization_id = u.organization_id
                      AND f.valid_to IS NULL) AS farms
         ) access
         -- A propriedade padrão só vale para quem é da organização dela;
         -- os demais entram na primeira propriedade a que têm acesso.
         LEFT JOIN LATERAL (
           SELECT id, name, uf FROM core.property
            WHERE organization_id = u.organization_id
              AND (cardinality(access.farms) = 0 OR id = ANY(access.farms) OR EXISTS (
                    SELECT 1 FROM json_array_elements(access.grants) g
                     WHERE g->>'role' = 'ADMO' AND (g->'limits')::jsonb = '{}'))
            ORDER BY active DESC, (id = $2::uuid) DESC, created_at
            LIMIT 1
         ) p ON true
        WHERE ${where}`,
      [value, process.env.AUTH_PROPERTY_ID ?? DEV_PROPERTY_ID],
    );
    const row = rows[0];
    if ('password' in who && !(verifyPassword(who.password, row?.passwordHash ?? NOBODY) &&
        row?.passwordHash)) {
      return undefined;
    }
    if (!row || row.status !== 'ACTIVE') return undefined;
    // Depois da senha: quem erra não descobre a situação do cliente.
    if (row.organizationStatus !== 'ACTIVE') {
      throw organizationSuspended();
    }
    const held: (Grant & { customName: string | null })[] = row.grants;
    const grants = held.map(({ role, limits }) => ({ role, limits }));
    return {
      actorId: row.actorId,
      organizationId: row.organizationId,
      organizationName: row.organizationName,
      organizationType: row.organizationType,
      propertyId: row.ownPropertyId ?? NO_PROPERTY,
      propertyName: row.propertyName ?? 'Sem propriedade cadastrada',
      timeZone: farmZone(row.uf),
      // Quem administra a conta inteira sempre alcança todas as fazendas.
      propertyIds: row.farms.length && !isFullAdmin(grants) ? row.farms : null,
      // Sem aparelho identificado não há fila para receber registro (R25).
      deviceId: process.env.AUTH_DEVICE_ID ?? null,
      subject: row.subject ?? row.actorId,
      name: row.name,
      email: row.email,
      phone: row.phone,
      uiMode: row.uiMode,
      ...this.policy.access(grants, [...new Set(held.map((item) => item.customName ?? roleName(item.role)))]),
      mustChangePassword: row.mustChangePassword && !!row.passwordHash,
      twoStep: row.twoStep,
      support: null,
      // A plataforma não tem plano.
      plan: row.organizationType === 'FOUNDATION' ? NO_PLAN : await sessionPlan(this.pool, row.organizationId),
      sessionsValidFrom: row.sessionsValidFrom ? new Date(row.sessionsValidFrom).getTime() : null,
    };
  }

  private signDevToken(
    principal: AuthPrincipal, deviceId: string | null, { enteredAt, byCode }: Entry,
  ): string {
    const now = Math.floor(Date.now() / 1000);
    const header = encode({ alg: 'HS256', typ: 'JWT' });
    const payload = encode({
      sub: principal.subject,
      actor_id: principal.actorId,
      organization_id: principal.organizationId,
      property_id: principal.propertyId,
      property_name: principal.propertyName,
      ...(deviceId ? { device_id: deviceId } : {}),
      name: principal.name,
      email: principal.email,
      roles: principal.roles,
      iat: now,
      entered_at: enteredAt ?? now,
      ...(byCode ? { by_code: true } : {}),
      exp: now + this.tokenTtlSeconds(),
    });
    const input = `${header}.${payload}`;
    const signature = createHmac('sha256', appSecret())
      .update(input)
      .digest('base64url');
    return `${input}.${signature}`;
  }

  private verifyDevToken(token: string): JwtClaims {
    const [header, payload, signature] = token.split('.');
    if (!header || !payload || !signature) {
      throw new UnauthorizedException('token inválido');
    }
    let claims: JwtClaims;
    try {
      claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as JwtClaims;
      const headerData = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as { alg?: string };
      if (headerData.alg !== 'HS256') throw new Error('alg');
    } catch {
      throw new UnauthorizedException('token inválido');
    }
    const expected = createHmac('sha256', appSecret())
      .update(`${header}.${payload}`)
      .digest('base64url');
    if (!safeEqual(expected, signature)) {
      throw new UnauthorizedException('assinatura do token inválida');
    }
    return claims;
  }

  private async verifyOidcToken(token: string): Promise<JwtClaims> {
    const [encodedHeader, encodedPayload, encodedSignature] = token.split('.');
    if (!encodedHeader || !encodedPayload || !encodedSignature) {
      throw new UnauthorizedException('token OIDC inválido');
    }
    let header: { alg?: string; kid?: string };
    let claims: JwtClaims;
    try {
      header = JSON.parse(Buffer.from(encodedHeader, 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    } catch {
      throw new UnauthorizedException('token OIDC inválido');
    }
    if (header.alg !== 'RS256' || !header.kid) {
      throw new UnauthorizedException('algoritmo OIDC não suportado');
    }
    const key = await this.jwk(header.kid);
    if (!key) throw new UnauthorizedException('chave OIDC não encontrada');
    try {
      const publicKey = createPublicKey({ key, format: 'jwk' });
      const valid = verify(
        'RSA-SHA256',
        Buffer.from(`${encodedHeader}.${encodedPayload}`),
        publicKey,
        Buffer.from(encodedSignature, 'base64url'),
      );
      if (!valid) throw new Error('signature');
    } catch {
      throw new UnauthorizedException('assinatura OIDC inválida');
    }
    return claims;
  }

  private async jwk(kid: string): Promise<Record<string, unknown> | undefined> {
    const now = Date.now();
    if (!this.jwks || this.jwks.expiresAt <= now) {
      const url = process.env.OIDC_JWKS_URL;
      if (!url) throw new UnauthorizedException('OIDC_JWKS_URL não configurada');
      const response = await fetch(url);
      if (!response.ok) throw new UnauthorizedException('JWKS indisponível');
      const body = await response.json() as { keys?: Record<string, unknown>[] };
      this.jwks = { keys: body.keys ?? [], expiresAt: now + 5 * 60 * 1000 };
    }
    return this.jwks.keys.find((key) => key.kid === kid);
  }

  /// Prazo do token dev. Revogação/suspensão são revalidadas no banco a cada
  /// requisição (findPrincipal), então um prazo longo não abre brecha de
  /// acesso — só evita reautenticar o operador em campo sem sinal por horas.
  private tokenTtlSeconds(): number {
    const raw = Number(process.env.AUTH_TOKEN_TTL_SECONDS);
    return Number.isFinite(raw) && raw > 0 ? raw : 60 * 60 * 24 * 30;
  }
}

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
