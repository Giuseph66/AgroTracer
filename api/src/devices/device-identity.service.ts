import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomInt } from 'node:crypto';
import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { appSecret } from '../auth/secret';
import { assertRoom, hasPhone, lockOrganization } from '../plans/limits';
import { loadPlan } from '../plans/plan';
import { PG_POOL } from '../database/database.module';

export type DeviceInfo = {
  installationId?: string;
  /** Número do telefone em si: continua o mesmo quando o app é reinstalado. */
  hardwareId?: string;
  model?: string;
  ip?: string;
};

/** Uma recusa anotada por aparelho neste intervalo: a fila e o rastreio insistem. */
const REFUSED_EVERY_MINUTES = 10;

type Blocked = { id: string; organizationId: string; note: string | null };

/** Quanto tempo o código de entrada vale depois de gerado no site. */
export const PAIRING_TTL_MINUTES = 60 * 24;

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_IP = 10;
const MAX_FAILURES_TOTAL = 300;

/**
 * Identidade de cada aparelho (R25) e código de entrada do celular.
 *
 * O código existe para quem lê pouco: digitar 8 números uma vez, em vez de
 * e-mail e senha. Por ser curto, vale uma vez só, expira em 24 h, é guardado
 * como HMAC e erra-se pouco antes de travar.
 */
@Injectable()
export class DeviceIdentityService {
  private attempts: { ip: string; at: number }[] = [];

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Aparelho desta instalação do app; cria na primeira entrada. */
  async deviceFor(
    organizationId: string,
    userId: string,
    info: DeviceInfo,
    held?: PoolClient,
  ): Promise<string | undefined> {
    if (!info.installationId) return undefined;
    if (held) return this.enroll(held, organizationId, userId, info);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await lockOrganization(client, organizationId);
      const id = await this.enroll(client, organizationId, userId, info);
      // Entrada com senha. A do código já fica registrada no próprio código usado.
      await client.query(
        `INSERT INTO core.audit_log
           (id, actor_id, organization_id, action, target_type, target_id, detail, origin, device_id)
         VALUES ($1, $2, $3, 'DEVICE_ENTERED', 'DEVICE', $4::uuid::text, '{"how":"password"}', 'APP', $4::uuid)`,
        [uuidv7(), userId, organizationId, id]);
      await client.query('COMMIT');
      return id;
    } catch (error) {
      await client.query('ROLLBACK');
      // Fora da transação desfeita, senão o histórico iria embora com ela.
      if (error instanceof BlockedDevice) await this.refused(error.device, userId, 'entry', info.ip);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Este telefone está bloqueado? Sem organização, procura em qualquer uma. */
  private async blocked(db: Pool | PoolClient, info: DeviceInfo, organizationId?: string) {
    if (!info.installationId && !info.hardwareId) return undefined;
    const { rows } = await db.query<Blocked>(
      `SELECT id, organization_id AS "organizationId", block_note AS note
         FROM core.device
        WHERE status <> 'ACTIVE' AND ($3::uuid IS NULL OR organization_id = $3)
          AND (installation_id = $1 OR hardware_id = $2)
        ORDER BY revoked_at DESC NULLS LAST LIMIT 1`,
      [info.installationId ?? null, info.hardwareId ?? null, organizationId ?? null]);
    return rows[0];
  }

  /**
   * Histórico de quem tentou usar um telefone bloqueado. `session` é o app que
   * já estava aberto e `entry` é alguém digitando código ou senha: cada um tem a
   * própria janela, para o primeiro não esconder o segundo.
   */
  private async refused(
    device: Blocked, userId: string | null, how: 'session' | 'entry', ip?: string,
  ) {
    await this.pool.query(
      `INSERT INTO core.audit_log
         (id, actor_id, organization_id, action, target_type, target_id, ip, origin, device_id, detail)
       SELECT $1, $2, $3, 'DEVICE_REFUSED', 'DEVICE', $4::uuid::text, $5::inet, 'APP', $4::uuid,
              jsonb_build_object('how', $7::text)
        WHERE NOT EXISTS (SELECT 1 FROM core.audit_log
               WHERE device_id = $4::uuid AND action = 'DEVICE_REFUSED'
                 AND detail->>'how' = $7
                 AND at > now() - make_interval(mins => $6))`,
      [uuidv7(), userId, device.organizationId, device.id, ip ?? null, REFUSED_EVERY_MINUTES, how]);
  }

  /** Só com a organização travada. */
  private async enroll(client: PoolClient, organizationId: string, userId: string, info: DeviceInfo) {
    const blocked = await this.blocked(client, info, organizationId);
    if (blocked) throw new BlockedDevice(blocked);
    // A vaga é da pessoa: quem já tem entra em qualquer aparelho, quem não tem
    // precisa de vaga, mesmo num celular que a conta já usa.
    if (!(await hasPhone(client, userId))) {
      const { rowCount: known } = await client.query(
        'SELECT 1 FROM core.device WHERE organization_id = $1 AND installation_id = $2',
        [organizationId, info.installationId]);
      const plan = await loadPlan(client, organizationId);
      // Nele não entra celular novo: o vencimento não barra, o limite sim.
      await assertRoom(client, organizationId, 'phones', known ? { ...plan, expired: false } : plan);
    }
    await client.query('UPDATE core.app_user SET phone_at = now() WHERE id = $1 AND phone_at IS NULL', [userId]);
    const { rows } = await client.query(
      `INSERT INTO core.device
         (id, organization_id, model, label, kind, installation_id,
          assigned_user_id, last_seen_at, hardware_id)
       VALUES ($1, $2, $3, $3, 'MOBILE', $4, $5, now(), $6)
       ON CONFLICT (organization_id, installation_id)
         WHERE installation_id IS NOT NULL
         DO UPDATE SET assigned_user_id = EXCLUDED.assigned_user_id,
                       last_seen_at = now(),
                       model = COALESCE(EXCLUDED.model, core.device.model),
                       hardware_id = COALESCE(EXCLUDED.hardware_id, core.device.hardware_id)
       RETURNING id`,
      [uuidv7(), organizationId, info.model ?? 'Celular', info.installationId, userId,
        info.hardwareId ?? null],
    );
    return rows[0].id as string;
  }

  /** Aparelho bloqueado no site perde a sessão na próxima chamada (R25). */
  async assertUsable(deviceId: string, userId: string | null = null): Promise<void> {
    const { rows } = await this.pool.query(
      `SELECT status, organization_id AS "organizationId", block_note AS note, (last_seen_at IS NULL OR
              last_seen_at < now() - interval '1 minute') AS stale
         FROM core.device WHERE id = $1`,
      [deviceId],
    );
    if (!rows[0]) return;
    if (rows[0].status !== 'ACTIVE') {
      await this.refused({ id: deviceId, ...rows[0] }, userId, 'session');
      throw new UnauthorizedException(refusal(rows[0].note));
    }
    if (rows[0].stale) {
      await this.pool.query(
        `UPDATE core.device SET last_seen_at = now() WHERE id = $1`,
        [deviceId],
      );
    }
  }

  async createCode(organizationId: string, userId: string, createdBy: string) {
    await this.pool.query(
      `UPDATE core.pairing_code SET revoked_at = now()
        WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
      [userId],
    );
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(randomInt(0, 100_000_000)).padStart(8, '0');
      const { rows } = await this.pool.query(
        `INSERT INTO core.pairing_code
           (organization_id, user_id, code_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5))
         ON CONFLICT DO NOTHING
         RETURNING expires_at AS "expiresAt"`,
        [organizationId, userId, hashCode(code), createdBy, PAIRING_TTL_MINUTES],
      );
      if (rows[0]) return { code, expiresAt: rows[0].expiresAt };
    }
    throw new Error('não foi possível gerar um código de entrada');
  }

  /** Consome o código: vale uma vez, na mesma transação que cria o aparelho. */
  async redeem(code: string, info: DeviceInfo, ip: string) {
    // Conta antes de consultar: uma rajada em paralelo não fura o limite.
    const attempt = this.countAttempt(ip);
    const client = await this.pool.connect();
    let tried: string | null = null;
    try {
      await client.query('BEGIN');
      // A organização antes do código, na mesma ordem de quem suspende alguém.
      const { rows: [owner] } = await client.query(
        `SELECT organization_id AS id, user_id AS "userId" FROM core.pairing_code WHERE code_hash = $1`,
        [hashCode(code)]);
      tried = owner?.userId ?? null;
      if (owner) await lockOrganization(client, owner.id);
      const { rows } = await client.query(
        `SELECT c.id, c.user_id AS "userId", c.organization_id AS "organizationId",
                o.status AS "organizationStatus"
           FROM core.pairing_code c
           JOIN core.organization o ON o.id = c.organization_id
           -- quem ligou as duas etapas depois do código não entra por ele
           JOIN core.app_user u ON u.id = c.user_id AND u.status = 'ACTIVE'
                               AND u.totp_enabled_at IS NULL
          WHERE c.code_hash = $1 AND c.used_at IS NULL
            AND c.revoked_at IS NULL AND c.expires_at > now()
          FOR UPDATE OF c`,
        [hashCode(code)],
      );
      const found = rows[0];
      if (!found) {
        // Antes de reclamar do código: telefone bloqueado precisa saber disso.
        const blocked = await this.blocked(client, info, owner?.id);
        if (blocked) throw new BlockedDevice(blocked);
        throw new UnauthorizedException({
          code: 'ERR-AUTH-CODE',
          message: 'código não confere ou já venceu',
        });
      }
      // Antes de gastar o código: quando a conta voltar, ele ainda vale.
      if (found.organizationStatus !== 'ACTIVE') throw organizationSuspended();
      const deviceId = await this.deviceFor(
        found.organizationId, found.userId, info, client,
      );
      await client.query(
        `UPDATE core.pairing_code SET used_at = now(), used_device_id = $2 WHERE id = $1`,
        [found.id, deviceId ?? null],
      );
      await client.query('COMMIT');
      this.attempts = this.attempts.filter((item) => item !== attempt);
      return { userId: found.userId as string, deviceId };
    } catch (error) {
      await client.query('ROLLBACK');
      if (error instanceof BlockedDevice) await this.refused(error.device, tried, 'entry', ip);
      // Recusa do plano não é tentativa errada: o código estava certo.
      const refused = (error as { response?: { code?: string } }).response?.code;
      if (refused?.startsWith('ERR-PLAN-')) this.attempts = this.attempts.filter((item) => item !== attempt);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Reserva a próxima sequência do "aparelho" do site, sem corrida (R27). */
  async reserveWebSequence(organizationId: string) {
    await this.pool.query(
      `INSERT INTO core.device (id, organization_id, model, label, kind)
       VALUES ($1, $2, 'Site', 'Site', 'WEB')
       ON CONFLICT (organization_id) WHERE kind = 'WEB' DO NOTHING`,
      [uuidv7(), organizationId],
    );
    const { rows } = await this.pool.query(
      `UPDATE core.device
          SET last_sequence = last_sequence + 1, last_seen_at = now()
        WHERE organization_id = $1 AND kind = 'WEB'
        RETURNING id, last_sequence`,
      [organizationId],
    );
    return { deviceId: rows[0].id as string, sequence: Number(rows[0].last_sequence) };
  }

  private countAttempt(ip: string) {
    const since = Date.now() - WINDOW_MS;
    this.attempts = this.attempts.filter((item) => item.at > since);
    const mine = this.attempts.filter((item) => item.ip === ip).length;
    if (mine >= MAX_FAILURES_PER_IP || this.attempts.length >= MAX_FAILURES_TOTAL) {
      throw new HttpException(
        { code: 'ERR-AUTH-LOCKED', message: 'muitas tentativas; espere 15 minutos' },
        429,
      );
    }
    const attempt = { ip, at: Date.now() };
    this.attempts.push(attempt);
    return attempt;
  }
}

const refusal = (note: string | null) => ({
  code: 'ERR-DEV-001',
  message: 'este celular foi bloqueado pela fazenda',
  contact: note ?? undefined,
});

class BlockedDevice extends ForbiddenException {
  constructor(readonly device: Blocked) {
    super(refusal(device.note));
  }
}

export const organizationSuspended = () => new ForbiddenException({
  code: 'ERR-ORG-SUSPENDED',
  message: 'o acesso desta fazenda está suspenso; fale com o suporte',
});

function hashCode(code: string): string {
  return createHmac('sha256', appSecret()).update(`pair:${code}`).digest('hex');
}
