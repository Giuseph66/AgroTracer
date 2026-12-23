/** O lado da plataforma: catálogo de planos e plano de cada cliente. */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

import { AuthPrincipal } from '../auth/auth.types';
import { audit } from '../database/audit';
import { lockOrganization } from './limits';
import {
  Features, LIMIT_KEYS, Overrides, PlanLimits, RESOURCE_KEYS, STATES,
} from './plan';

export async function transaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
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

export type PlanEntry = {
  id: string; name: string; features: Features; limits: PlanLimits; clients: number;
};

export async function catalog(db: Pool | PoolClient): Promise<PlanEntry[]> {
  const { rows } = await db.query(
    `SELECT p.id, p.name, v.features, v.max_people, v.max_phones, v.max_farms, v.max_heads,
            (SELECT count(*)::int FROM core.organization_plan o
              WHERE o.plan_id = p.id AND o.valid_to IS NULL) AS clients
       FROM core.plan p
       JOIN core.plan_version v ON v.plan_id = p.id AND v.valid_to IS NULL
      WHERE p.archived_at IS NULL ORDER BY lower(p.name)`);
  return rows.map((row) => ({
    id: row.id, name: row.name, features: row.features, clients: row.clients,
    limits: { people: row.max_people, phones: row.max_phones, farms: row.max_farms, heads: row.max_heads },
  }));
}

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('o plano veio num formato que não se entende');
  }
  return value as Record<string, unknown>;
};

export function cleanFeatures(value: unknown): Features {
  return Object.fromEntries(Object.entries(object(value)).map(([key, state]) => {
    if (!RESOURCE_KEYS.includes(key as never) || !STATES.includes(state as never)) {
      throw new BadRequestException('recurso desconhecido no plano');
    }
    return [key, state];
  }));
}

/** `sparse` (exceção do cliente): chave ausente herda do plano; nulo é sem limite. */
export function cleanLimitValues(value: unknown, sparse: boolean): Partial<PlanLimits> {
  const given = object(value);
  if (Object.keys(given).some((key) => !LIMIT_KEYS.includes(key as never))) {
    throw new BadRequestException('limite desconhecido');
  }
  return Object.fromEntries(LIMIT_KEYS.flatMap((key) => {
    const number = given[key];
    if (number === undefined) return sparse ? [] : [[key, null]];
    const floor = key === 'phones' || key === 'heads' ? 0 : 1;
    if (number !== null && !(Number.isInteger(number) && (number as number) >= floor && (number as number) <= 1_000_000)) {
      throw new BadRequestException('o limite precisa ser um número inteiro');
    }
    return [[key, number]];
  }));
}

function cleanOverrides(value: unknown): Overrides {
  const given = object(value);
  return {
    ...(given.features !== undefined && { features: cleanFeatures(given.features) }),
    ...(given.limits !== undefined && { limits: cleanLimitValues(given.limits, true) }),
  };
}

/** Anota na plataforma e, quando toca um cliente, no livro dele também. */
export async function planLog(
  client: PoolClient, user: AuthPrincipal, organizationId: string | null,
  action: string, targetId: string, detail: object, onlyClient = false,
) {
  const books = new Set([
    ...(onlyClient ? [] : [user.organizationId]),
    ...(organizationId ? [organizationId] : []),
  ]);
  for (const organization of books) {
    await audit(client, { ...user, organizationId: organization }, action, 'PLAN', targetId, detail);
  }
  // Avisa as telas abertas do cliente; chega depois do COMMIT (migração 029).
  if (organizationId) await client.query(`SELECT core.live('plano', $1::uuid)`, [organizationId]);
}

export type Assignment = {
  planId?: unknown; overrides?: unknown; expiresOn?: unknown; reason?: string | null; confirmNoPlan?: boolean;
};

export async function assignPlan(
  client: PoolClient, user: AuthPrincipal, organizationId: string, input: Assignment,
) {
  await lockOrganization(client, organizationId);
  const { rows: [target] } = await client.query(
    `SELECT COALESCE(trade_name, legal_name) AS name FROM core.organization
      WHERE id = $1 AND org_type <> 'FOUNDATION'`, [organizationId]);
  if (!target) throw new NotFoundException('cliente não encontrado');
  const { planId } = input;
  if (planId !== null && typeof planId !== 'string') throw new BadRequestException('escolha o plano');
  let plan: PlanEntry | undefined;
  if (planId === null) {
    if (!input.confirmNoPlan) {
      throw new BadRequestException('sem plano o cliente fica com tudo liberado; confirme');
    }
  } else {
    plan = (await catalog(client)).find((item) => item.id === planId);
    if (!plan) throw new NotFoundException('plano não encontrado');
  }
  const expiresOn = input.expiresOn ?? null;
  if (expiresOn !== null && !(typeof expiresOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expiresOn) &&
      new Date(`${expiresOn}T00:00:00Z`).toJSON()?.startsWith(expiresOn))) {
    throw new BadRequestException('essa data não existe no calendário');
  }
  const overrides = plan ? cleanOverrides(input.overrides ?? {}) : {};
  await client.query(
    `UPDATE core.organization_plan SET valid_to = now() WHERE organization_id = $1 AND valid_to IS NULL`,
    [organizationId]);
  await client.query(
    `INSERT INTO core.organization_plan
       (organization_id, plan_id, overrides, expires_on, reason, created_by)
     VALUES ($1, $2, $3::jsonb, $4, $5, $6)`,
    [organizationId, plan?.id ?? null, JSON.stringify(overrides), plan ? expiresOn : null,
      input.reason ?? null, user.actorId]);
  await planLog(client, user, organizationId, 'CLIENT_PLAN_CHANGED', organizationId,
    { name: target.name, plan: plan?.name ?? 'Sem plano', expiresOn, reason: input.reason ?? undefined });
}
