/**
 * Fazenda nova só nasce autorizada pela plataforma (Doc 26). Teste que não é
 * sobre isso a cria direto no banco, como se o pedido já estivesse aprovado.
 */
const { insertProperty } = require('../../dist/plans/properties.js');

/** Plano semeado pela migração 028: tudo ligado, sem limite. */
const COMPLETE_PLAN = '00000000-0000-7000-8000-000000000001';

/** Ninguém da conta pediu: a regra de quem vê a fazenda nova vale para todos. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

/** A conta de laboratório passa de uma rodada de testes para a outra. */
const LAB = '22222222-2222-4222-8222-222222222222';

const newFarm = async (db, organizationId, data) => {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { id } = await insertProperty(
      client, organizationId, { municipality: 'Jataí', uf: 'GO', ...data }, NOBODY);
    // No laboratório ninguém fica restrito por causa de um teste: desfaz só o que
    // esta transação marcou (now() é a hora dela).
    if (organizationId === LAB) {
      await client.query(
        'DELETE FROM core.user_property_binding WHERE organization_id = $1 AND valid_from = now()',
        [organizationId]);
    }
    await client.query('COMMIT');
    return id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

module.exports = { COMPLETE_PLAN, newFarm };
