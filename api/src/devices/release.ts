import { PoolClient } from 'pg';

/**
 * Desligar da conta: o celular perde a entrada e deixa de ocupar vaga. Não é
 * bloqueio: quem tiver um código ou a senha entra de novo, se couber no plano,
 * e o que ficou sem enviar continua guardado no aparelho.
 *
 * Com `deviceId`, vale para o telefone (as outras instalações dele vão junto);
 * com `userId`, para tudo o que a pessoa usa. Só com a organização travada.
 */
export async function releasePhones(
  client: PoolClient, organizationId: string, target: { deviceId: string } | { userId: string },
) {
  const deviceId = 'deviceId' in target ? target.deviceId : null;
  const userId = 'userId' in target ? target.userId : null;
  const { rows } = await client.query<{ id: string; owner: string | null; name: string }>(
    `UPDATE core.device d SET released_at = now()
      WHERE d.organization_id = $1 AND d.kind = 'MOBILE' AND d.released_at IS NULL
        AND (d.assigned_user_id = $3 OR d.id = $2 OR d.hardware_id =
             (SELECT o.hardware_id FROM core.device o WHERE o.id = $2 AND o.organization_id = $1))
      RETURNING d.id, d.assigned_user_id AS owner, COALESCE(d.label, d.model, 'Celular') AS name`,
    [organizationId, deviceId, userId]);
  const owners = userId ? [userId] : rows.flatMap((row) => row.owner ?? []);
  // Código já usado também segura a vaga: sai junto quando o telefone sai, ou quando
  // a pessoa fica sem nenhum. Os ainda não usados deixam de valer.
  await client.query(
    `UPDATE core.pairing_code c SET revoked_at = now()
      WHERE c.organization_id = $1 AND c.revoked_at IS NULL
        AND (c.used_device_id = ANY($2::uuid[])
             OR (c.user_id = ANY($3::uuid[]) AND NOT EXISTS (
                   SELECT 1 FROM core.device d
                    WHERE d.organization_id = $1 AND d.assigned_user_id = c.user_id
                      AND d.kind = 'MOBILE' AND d.released_at IS NULL)))`,
    [organizationId, rows.map((row) => row.id), owners]);
  // A marca da vaga sai de quem ficou sem celular, inclusive de quem dividia este.
  await client.query(
    `UPDATE core.app_user u SET phone_at = NULL
      WHERE u.organization_id = $1 AND u.phone_at IS NOT NULL
        AND (u.id = ANY($3::uuid[])
             OR EXISTS (SELECT 1 FROM core.pairing_code c WHERE c.user_id = u.id AND c.used_device_id = ANY($2::uuid[]))
             OR EXISTS (SELECT 1 FROM core.audit_log a WHERE a.actor_id = u.id AND a.organization_id = $1
                  AND a.action = 'DEVICE_ENTERED' AND a.device_id = ANY($2::uuid[])))
        AND NOT EXISTS (SELECT 1 FROM core.device d
              WHERE d.organization_id = $1 AND d.assigned_user_id = u.id
                AND d.kind = 'MOBILE' AND d.released_at IS NULL)
        AND NOT EXISTS (SELECT 1 FROM core.pairing_code c
              WHERE c.user_id = u.id AND c.used_at IS NOT NULL AND c.revoked_at IS NULL)`,
    [organizationId, rows.map((row) => row.id), owners]);
  return rows;
}
