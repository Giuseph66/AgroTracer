/** Limites do plano. Conta sempre depois de travar a organização, na mesma transação. */
import { ConflictException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

import { LimitKey, loadPlan, PlanView } from './plan';

/** A primeira trava de todo caminho que mexe em conta: a mesma ordem evita nó. */
export async function lockOrganization(client: PoolClient, organizationId: string): Promise<void> {
  await client.query('SELECT 1 FROM core.organization WHERE id = $1 FOR NO KEY UPDATE', [organizationId]);
}

/**
 * Quem ocupa vaga de celular: pessoa ativa que já teve celular, mesmo
 * bloqueado. Assim trocar aparelho perdido é sempre livre, e bloquear não vira
 * truque para passar do limite. A vaga se libera suspendendo a pessoa ou
 * desligando o celular dela da conta (`devices/release.ts`).
 */
export const HAS_PHONE = `(u.phone_at IS NOT NULL
    OR EXISTS (SELECT 1 FROM core.device d WHERE d.assigned_user_id = u.id
      AND d.organization_id = u.organization_id AND d.kind = 'MOBILE' AND d.released_at IS NULL)
    OR EXISTS (SELECT 1 FROM core.pairing_code c WHERE c.user_id = u.id AND c.used_at IS NOT NULL
      AND c.revoked_at IS NULL))`;

export const USAGE = `
  SELECT (SELECT count(*)::int FROM core.app_user u
           WHERE u.organization_id = $1 AND u.status = 'ACTIVE') AS people,
         (SELECT count(*)::int FROM core.app_user u
           WHERE u.organization_id = $1 AND u.status = 'ACTIVE' AND ${HAS_PHONE}) AS phones,
         (SELECT count(*)::int FROM core.property p
           WHERE p.organization_id = $1 AND p.active) AS farms,
         (SELECT count(*)::int FROM read_model.animal_state s
            JOIN core.property p ON p.id = s.current_property_id
           WHERE p.organization_id = $1
             AND s.lifecycle_status IN ('ACTIVE', 'QUARANTINED', 'IN_TRANSIT')) AS heads`;

export type Usage = Record<LimitKey, number>;

export async function usageOf(db: Pool | PoolClient, organizationId: string): Promise<Usage> {
  return (await db.query<Usage>(USAGE, [organizationId])).rows[0]!;
}

/** Cabeças só avisam: parto, entrada e recebimento são fatos. */
type Barred = Exclude<LimitKey, 'heads'>;

const WORDS: Record<Barred, [string, string, string]> = {
  people: ['ERR-PLAN-PEOPLE', 'pessoas', 'suspenda alguém ou peça mais'],
  phones: ['ERR-PLAN-PHONES', 'pessoas com celular', 'libere o celular de quem não usa, em Aparelhos ou Pessoas, ou peça mais'],
  farms: ['ERR-PLAN-FARMS', 'fazendas', 'desative uma ou peça mais'],
};

/** Cabe mais um? Plano vencido não deixa entrar nada novo. */
export async function assertRoom(
  db: Pool | PoolClient, organizationId: string, key: Barred, plan?: PlanView,
): Promise<void> {
  const current = plan ?? await loadPlan(db, organizationId);
  if (current.expired) {
    throw new ConflictException({
      code: 'ERR-PLAN-EXPIRED', message: 'o plano venceu; fale com quem cuida do sistema para renovar',
    });
  }
  const limit = current.limits[key];
  if (limit === null) return;
  if ((await usageOf(db, organizationId))[key] < limit) return;
  const [code, what, how] = WORDS[key];
  throw new ConflictException({ code, message: `o plano vai até ${limit} ${what}; ${how}` });
}

/** A pessoa já ocupa vaga de celular? Então pode trocar de aparelho. */
export async function hasPhone(db: Pool | PoolClient, userId: string): Promise<boolean> {
  const { rows } = await db.query(
    `SELECT ${HAS_PHONE} AS yes FROM core.app_user u WHERE u.id = $1`, [userId]);
  return !!rows[0]?.yes;
}
