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
import { PG_POOL } from '../database/database.module';
import { DeviceIdentityService, DeviceInfo } from '../devices/device-identity.service';
import { PolicyService } from './policy.service';
import { farmZone } from './farm-zone';
import { AuthConfig, AuthPrincipal } from './auth.types';
import { hashPassword, verifyPassword } from './password';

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
    email: string, password: string, device: DeviceInfo & { web?: boolean } = {}, ip = '',
  ) {
    this.assertLocalLogin();
    // Com o IP na chave, quem erra de propósito não tranca a conta do dono.
    const key = `${email.toLowerCase()}|${ip}`;
    this.countPasswordTry(key);
    const principal = await this.findPrincipal(email, password);
    if (!principal) throw new UnauthorizedException('credenciais inválidas');
    this.passwordFailures.delete(key);
    const deviceId = await this.devices.deviceFor(
      principal.organizationId, principal.actorId, device,
    );
    // Sessão do site não é aparelho: bloquear um celular não pode derrubá-la.
    return this.session(principal, device.web ? null : deviceId ?? null);
  }

  /** Entrada do peão: código numérico gerado no site, vale uma vez. */
  async pair(code: string, device: DeviceInfo, ip: string) {
    this.assertLocalLogin();
    const { userId, deviceId } = await this.devices.redeem(code, device, ip);
    const principal = await this.findPrincipal(userId);
    if (!principal) throw new UnauthorizedException('usuário não cadastrado');
    return this.session(principal, deviceId ?? null);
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
    return this.session(principal, stringValue(claims.device_id) ?? null, enteredAt);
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
   * Troca a própria senha. Nada aqui responde 401: o site entende 401 como
   * sessão vencida e tiraria a pessoa da tela por errar a senha atual.
   */
  async changePassword(user: AuthPrincipal, current: string, next: string) {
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
    if (!verifyPassword(current, hash)) {
      throw new BadRequestException('a senha atual não confere');
    }
    this.passwordFailures.delete(user.actorId);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE core.app_user SET password_hash = $2 WHERE id = $1`,
        [user.actorId, hashPassword(next)],
      );
      await audit(client, user, 'PASSWORD_CHANGED', 'USER', user.actorId);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    return { data: { changed: true } };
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
        `SELECT id, name, uf FROM core.property WHERE id = $1 AND organization_id = $2`,
        [propertyId, principal.organizationId],
      )
      : { rows: [] };
    if (!rows[0]) {
      throw new ForbiddenException({
        code: 'ERR-AUTH-403',
        message: 'propriedade fora da sua organização',
      });
    }
    return {
      ...principal,
      propertyId: rows[0].id,
      propertyName: rows[0].name,
      timeZone: farmZone(rows[0].uf),
    };
  }

  private assertLocalLogin() {
    if (this.config().mode !== 'dev') {
      throw new UnauthorizedException('login local desabilitado');
    }
  }

  private session(principal: AuthPrincipal, deviceId: string | null, enteredAt?: number) {
    const scoped = { ...principal, deviceId: deviceId ?? principal.deviceId };
    return {
      accessToken: this.signDevToken(scoped, deviceId, enteredAt),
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

    const principal = await this.findPrincipal(subject);
    if (!principal) throw new UnauthorizedException('usuário não cadastrado');
    if (this.config().mode === 'oidc' && this.config().issuer &&
        claims.iss !== this.config().issuer) {
      throw new UnauthorizedException('issuer OIDC inválido');
    }
    const deviceId = stringValue(claims.device_id);
    if (deviceId) await this.devices.assertUsable(deviceId);
    return { ...principal, deviceId: deviceId ?? principal.deviceId };
  }

  private async findPrincipal(
    subjectOrEmail: string,
    password?: string,
  ): Promise<AuthPrincipal | undefined> {
    const { rows } = await this.pool.query(
      `SELECT u.id AS "actorId", u.oidc_subject AS subject,
              u.name, u.email, u.organization_id AS "organizationId",
              p.id AS "ownPropertyId", p.name AS "propertyName", p.uf,
              u.password_hash AS "passwordHash",
              u.status, COALESCE(array_agg(b.role_code)
                FILTER (WHERE b.role_code IS NOT NULL AND
                  b.valid_from <= now() AND (b.valid_to IS NULL OR b.valid_to > now())),
                '{}') AS roles
         FROM core.app_user u
         -- A propriedade padrão só vale para quem é da organização dela;
         -- os demais entram na primeira propriedade da própria organização.
         LEFT JOIN LATERAL (
           SELECT id, name, uf FROM core.property
            WHERE organization_id = u.organization_id
            ORDER BY active DESC, (id = $2::uuid) DESC, created_at
            LIMIT 1
         ) p ON true
         LEFT JOIN core.user_role_binding b
           ON b.user_id = u.id AND b.organization_id = u.organization_id
        WHERE (lower(u.email) = lower($1) OR u.oidc_subject = $1 OR u.id::text = $1)
        GROUP BY u.id, p.id, p.name, p.uf
        LIMIT 1`,
      [subjectOrEmail, process.env.AUTH_PROPERTY_ID ?? DEV_PROPERTY_ID],
    );
    const row = rows[0];
    if (!row || row.status !== 'ACTIVE') return undefined;
    if (password !== undefined &&
        (!row.passwordHash || !verifyPassword(password, row.passwordHash))) {
      return undefined;
    }
    return {
      actorId: row.actorId,
      organizationId: row.organizationId,
      propertyId: row.ownPropertyId ?? NO_PROPERTY,
      propertyName: row.propertyName ?? 'Sem propriedade cadastrada',
      timeZone: farmZone(row.uf),
      // Sem aparelho identificado não há fila para receber registro (R25).
      deviceId: process.env.AUTH_DEVICE_ID ?? null,
      subject: row.subject ?? row.actorId,
      name: row.name,
      email: row.email,
      roles: Array.isArray(row.roles) ? row.roles : [],
      permissions: this.policy.permissionsFor(
        Array.isArray(row.roles) ? row.roles : [],
      ),
    };
  }

  private signDevToken(
    principal: AuthPrincipal, deviceId: string | null, enteredAt?: number,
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
      exp: now + this.tokenTtlSeconds(),
    });
    const input = `${header}.${payload}`;
    const signature = createHmac('sha256', this.jwtSecret())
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
    const expected = createHmac('sha256', this.jwtSecret())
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

  private jwtSecret(): string {
    return process.env.AUTH_JWT_SECRET ?? 'traceagro-dev-secret-change-me';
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
