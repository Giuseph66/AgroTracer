const { test } = require('node:test');
const assert = require('node:assert/strict');

const { canKnow } = require('../dist/live/live.rules.js');

const user = (roles, extra = {}) => ({
  actorId: 'eu', organizationId: 'org', propertyIds: null, roles,
  grants: roles.map((role) => ({ role, limits: {} })), ...extra,
});

test('nada de outro cliente, nem quando leva o meu nome', () => {
  for (const t of ['avisos', 'viagem', 'alertas', 'meu']) {
    assert.equal(canKnow(user(['ADMO']), { t, o: 'outra', u: ['eu'] }), false, t);
  }
});

test('fazenda marcada corta o que é de outra; o que é da conta passa', () => {
  const one = user(['PROD'], { propertyIds: ['a'] });
  assert.equal(canKnow(one, { t: 'avisos', o: 'org', p: ['b'] }), false);
  assert.equal(canKnow(one, { t: 'avisos', o: 'org', p: ['a', 'b'] }), true);
  assert.equal(canKnow(one, { t: 'alertas', o: 'org', k: 'DOCUMENTS' }), true);
});

test('quem só dirige sabe das próprias viagens e de mais nada', () => {
  const driver = user(['TRAN']);
  assert.equal(canKnow(driver, { t: 'viagem', o: 'org', u: ['eu'] }), true);
  assert.equal(canKnow(driver, { t: 'posicao', o: 'org', u: ['outro'] }), false);
  assert.equal(canKnow(driver, { t: 'avisos', o: 'org' }), false);
  assert.equal(canKnow(driver, { t: 'alertas', o: 'org', k: 'SHIPMENT_DISPATCHED' }), false);
});

test('área cortada por papel próprio não chega', () => {
  const cut = user(['PROD'], { grants: [{ role: 'PROD', limits: { HEALTH: 'NONE' } }] });
  assert.equal(canKnow(cut, { t: 'alertas', o: 'org', k: 'VACCINATION' }), false);
  assert.equal(canKnow(cut, { t: 'alertas', o: 'org', k: 'WEIGHING' }), true);
  assert.equal(canKnow(user(['CERT']), { t: 'pendencias', o: 'org' }), false);
  assert.equal(canKnow(user(['OPER']), { t: 'aparelhos', o: 'org' }), false);
});

test('o que é só meu não chega a outra pessoa', () => {
  assert.equal(canKnow(user(['PROD']), { t: 'meu', o: 'org', u: ['eu'] }), true);
  assert.equal(canKnow(user(['ADMO']), { t: 'meu', o: 'org', u: ['outra'] }), false);
});

test('pedido de ajuda só chega a quem cuida da plataforma', () => {
  const change = { t: 'ajuda', o: 'org' };
  assert.equal(canKnow(user(['ADMP'], { permissions: ['platform.manage'] }), change), true);
  assert.equal(canKnow(user(['ADMO'], { permissions: ['users.manage'] }), change), false);
  assert.equal(canKnow(user(['ADMP'], { permissions: ['platform.manage'], support: { id: 's' } }), change), false);
});

test('tarefa: chega à equipe da fazenda e à auditoria, nunca a motorista ou certificadora', () => {
  const change = { t: 'tarefas', o: 'org', p: ['a'] };
  for (const role of ['OPER', 'VETE', 'PROD', 'AUDI']) assert.equal(canKnow(user([role]), change), true, role);
  for (const role of ['TRAN', 'CERT', 'FRIG']) assert.equal(canKnow(user([role]), change), false, role);
  assert.equal(canKnow(user(['OPER'], { propertyIds: ['b'] }), change), false);
});
