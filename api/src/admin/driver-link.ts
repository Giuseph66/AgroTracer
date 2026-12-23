import { ConflictException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { v7 as uuidv7 } from 'uuid';

import { AuthPrincipal } from '../auth/auth.types';
import { audit } from '../database/audit';

/**
 * Motorista é uma pessoa só: quem tem o papel Transportador tem um cadastro na
 * frota (`core.driver.user_id`). Quem chama já conferiu o papel.
 *
 * Com `driverId`, liga o cadastro que já existe; sem ele, cria um, se faltar.
 * Nunca junta por nome parecido: isso só a pessoa decide, na tela.
 */
export async function ensureDriver(
  client: PoolClient, principal: AuthPrincipal, userId: string, driverId?: string,
): Promise<void> {
  const { rows: [mine] } = await client.query(
    'SELECT id, name FROM core.driver WHERE user_id = $1 AND organization_id = $2',
    [userId, principal.organizationId]);
  if (mine) {
    if (driverId && driverId !== mine.id) {
      throw new ConflictException(`esta pessoa já tem o cadastro ${mine.name} na frota`);
    }
    return;
  }
  if (driverId) {
    // Numa linha só: dois pedidos juntos não ligam duas pessoas ao mesmo cadastro.
    const { rows: [linked] } = await client.query(
      `UPDATE core.driver SET user_id = $3, updated_at = now()
        WHERE id = $1 AND organization_id = $2 AND user_id IS NULL AND active
        RETURNING name, (SELECT u.name FROM core.app_user u WHERE u.id = user_id) AS "userName"`,
      [driverId, principal.organizationId, userId]);
    if (!linked) {
      throw new ConflictException('este motorista não está livre: já tem pessoa ou foi desativado');
    }
    await audit(client, principal, 'DRIVER_UPDATED', 'DRIVER', driverId,
      { name: linked.name, changed: ['userId'], before: { userName: null }, after: { userName: linked.userName } });
    return;
  }
  const id = uuidv7();
  const { rows: [made] } = await client.query(
    `INSERT INTO core.driver (id, organization_id, name, phone, user_id)
     SELECT $1, u.organization_id, u.name, u.phone, u.id FROM core.app_user u
      WHERE u.id = $2 AND u.organization_id = $3
     RETURNING name`,
    [id, userId, principal.organizationId]);
  await audit(client, principal, 'DRIVER_CREATED', 'DRIVER', id, { name: made.name });
}
