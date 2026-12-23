import type { PoolClient } from 'pg';

/**
 * Chame na mesma transação, ANTES de inserir uma fazenda nova. Quem via todas só
 * porque ninguém marcou nada fica nas que já existem; a nova aparece quando quem
 * administra marcar. De fora: quem escolheu "todas", quem administra a conta
 * sem nenhum corte (papel próprio limitado não conta, como em `isFullAdmin`),
 * quem só dirige (vê as próprias viagens) e quem está cadastrando.
 */
export async function keepFarmsApart(client: PoolClient, organizationId: string, actorId: string) {
  await client.query(
    `INSERT INTO core.user_property_binding (user_id, organization_id, property_id)
     SELECT u.id, u.organization_id, p.id
       FROM core.app_user u
       JOIN core.property p ON p.organization_id = u.organization_id AND p.active
      WHERE u.organization_id = $1 AND u.id <> $2 AND NOT u.all_properties
        AND NOT EXISTS (SELECT 1 FROM core.user_property_binding f
                         WHERE f.user_id = u.id AND f.valid_to IS NULL)
        AND EXISTS (SELECT 1 FROM core.user_role_binding b
                     WHERE b.user_id = u.id AND b.valid_to IS NULL
                       AND b.role_code NOT IN ('TRAN', 'PUBL'))
        AND NOT EXISTS (SELECT 1 FROM core.user_role_binding b
                          LEFT JOIN core.custom_role_version v
                            ON v.custom_role_id = b.custom_role_id AND v.valid_to IS NULL
                         WHERE b.user_id = u.id AND b.valid_to IS NULL AND b.role_code = 'ADMO'
                           AND (b.custom_role_id IS NULL OR b.role_code = ANY(v.base_roles))
                           AND COALESCE(v.limits, '{}'::jsonb) = '{}'::jsonb)
     ON CONFLICT (user_id, property_id) WHERE valid_to IS NULL DO NOTHING`,
    [organizationId, actorId]);
}
