/**
 * Fazenda nova só nasce autorizada pela plataforma (Doc 26). Teste que não é
 * sobre isso a cria direto no banco, como se o pedido já estivesse aprovado.
 */
const { insertProperty } = require('../../dist/plans/properties.js');

/** Plano semeado pela migração 028: tudo ligado, sem limite. */
const COMPLETE_PLAN = '00000000-0000-7000-8000-000000000001';

const newFarm = async (db, organizationId, data) =>
  (await insertProperty(db, organizationId, { municipality: 'Jataí', uf: 'GO', ...data })).id;

module.exports = { COMPLETE_PLAN, newFarm };
