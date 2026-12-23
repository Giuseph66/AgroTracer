import { Pool, PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';

/**
 * Anota quem mexeu no cadastro. `detail` aparece na tela "Quem mexeu": nada de
 * documento pessoal, telefone ou senha aqui (AGENTS §3.6). Feito em suporte
 * leva a marca, para o cliente saber que não foi gente dele.
 */
export async function audit(
  db: Pool | PoolClient, user: AuthPrincipal,
  action: string, targetType: string, targetId: string, detail: object = {},
): Promise<void> {
  await db.query(
    `INSERT INTO core.audit_log
       (id, actor_id, organization_id, action, target_type, target_id, detail, origin, device_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [uuidv7(), user.actorId, user.organizationId, action, targetType, targetId, JSON.stringify(user.support ? { ...detail, support: user.support.id } : detail),
      // Sessão do aplicativo leva o aparelho; a do site, não.
      user.deviceId ? 'APP' : 'SITE', user.deviceId ?? null],
  );
}
