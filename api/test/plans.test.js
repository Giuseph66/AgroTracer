const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { RequestMethod } = require('@nestjs/common');

const { IS_PUBLIC_KEY } = require('../dist/auth/public.decorator.js');
const {
  alwaysCloses, BASE_ROUTES, eventResources, hiddenFor, NO_PLAN, resolveLimits,
  resolveStates, routeBlocked, ROUTE_RESOURCE,
} = require('../dist/plans/plan.js');
const { cleanLimitValues } = require('../dist/plans/platform-plan.js');
const { needsApproval } = require('../dist/plans/properties.js');
const { EventType } = require('../dist/events/event.dto.js');
const { AppModule } = require('../dist/app.module.js');

function routes(module, seen = new Set()) {
  const type = module?.module ?? module;
  if (typeof type !== 'function' || seen.has(type)) return [];
  seen.add(type);
  const own = (Reflect.getMetadata('controllers', type) ?? []).flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
      const handler = controller.prototype[name];
      if (typeof handler !== 'function' || Reflect.getMetadata('method', handler) === undefined) return [];
      if (Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, controller)) return [];
      const path = `${Reflect.getMetadata('path', controller)}/${Reflect.getMetadata('path', handler)}`;
      return [`${RequestMethod[Reflect.getMetadata('method', handler)]} ${path.split('/').filter(Boolean).join('/')}`];
    }));
  return [...own, ...(Reflect.getMetadata('imports', type) ?? []).flatMap((item) => routes(item, seen))];
}

const plan = (features, expired = false) => ({ ...NO_PLAN, states: resolveStates(features, {}, expired) });

test('toda rota com sessão diz se depende do plano, e nada sobra no mapa', () => {
  const all = new Set(routes(AppModule));
  const mapped = [...Object.keys(ROUTE_RESOURCE), ...BASE_ROUTES];
  assert.deepEqual([...all].filter((route) => !mapped.includes(route)), [],
    'ponha estas rotas em ROUTE_RESOURCE ou BASE_ROUTES (src/plans/plan.ts)');
  assert.deepEqual(mapped.filter((route) => !all.has(route)), [], 'estas não existem mais');
  assert.equal(new Set(mapped).size, mapped.length, 'rota repetida');
});

test('os três estados: usa passa tudo, só consulta lê, não aparece nem lê', () => {
  const off = (state, method, path) => routeBlocked(plan({ HEALTH: state }), method, path);
  assert.equal(off('USE', 'POST', '/health/protocols'), null);
  assert.equal(off('VIEW', 'GET', '/health/exams'), null);
  assert.equal(off('VIEW', 'POST', '/health/protocols'), 'HEALTH');
  assert.equal(off('HIDE', 'GET', '/health/exams'), 'HEALTH');
  assert.equal(off('HIDE', 'HEAD', '/health/exams'), 'HEALTH');
});

test('desligar não impede cancelar chave, arquivar papel, ver prova nem levar a cópia', () => {
  const nothing = plan(Object.fromEntries(
    ['HEALTH', 'REPRODUCTION', 'PADDOCKS', 'LOTS', 'TROUGH', 'CHIP', 'SHIPMENTS', 'FLEET',
      'TRACKING', 'SLAUGHTER', 'DOCUMENTS', 'REPORTS', 'API'].map((key) => [key, 'HIDE'])));
  for (const [method, path] of [
    ['POST', 'organization/api-keys/:id/revoke'], ['GET', 'organization/api-keys'],
    ['POST', 'admin/roles/:roleId/archive'], ['GET', 'anchors/:subjectId/proof'],
    ['GET', 'organization/backup'], ['DELETE', 'shipments/drafts/:shipmentId'],
    ['POST', 'shipments/:shipmentId/positions'], ['GET', 'documents/:id/content'],
    ['POST', 'registry/drivers/:id/access'],
  ]) assert.equal(routeBlocked(nothing, method, path), null, `${method} ${path}`);
  assert.equal(routeBlocked(nothing, 'POST', 'organization/api-keys'), 'API');
});

test('o que depende de outro recurso fica no pior estado; vencido vira consulta', () => {
  assert.deepEqual(resolveStates({ PADDOCKS: 'HIDE' }, {}, false), { PADDOCKS: 'HIDE', TROUGH: 'HIDE' });
  assert.deepEqual(resolveStates({ SHIPMENTS: 'VIEW' }, {}, false),
    { SHIPMENTS: 'VIEW', FLEET: 'VIEW', TRACKING: 'VIEW' });
  const expired = resolveStates({ HEALTH: 'HIDE' }, {}, true);
  assert.equal(expired.HEALTH, 'HIDE');
  assert.equal(expired.LOTS, 'VIEW');
  // A exceção do cliente vale por cima do plano.
  assert.deepEqual(resolveStates({ HEALTH: 'HIDE' }, { features: { HEALTH: 'USE' } }, false), {});
});

test('exceção de limite: ausente herda, nulo é sem limite', () => {
  const base = { people: 30, phones: 10, farms: 2, heads: null };
  assert.deepEqual(resolveLimits(base, { limits: { people: null, farms: 5 } }),
    { people: null, phones: 10, farms: 5, heads: null });
  assert.deepEqual(cleanLimitValues({ people: null }, true), { people: null });
  assert.deepEqual(cleanLimitValues({ people: 3 }, false), { people: 3, phones: null, farms: null, heads: null });
  for (const bad of [{ people: 0 }, { farms: 1.5 }, { gado: 1 }, { heads: -1 }]) {
    assert.throws(() => cleanLimitValues(bad, true), JSON.stringify(bad));
  }
});

test('registro usa o recurso certo, e fechamento é reconhecido', () => {
  assert.deepEqual(eventResources(EventType.VACCINATION, {}), ['HEALTH']);
  assert.deepEqual(eventResources(EventType.PADDOCK_CHANGE, {}), ['PADDOCKS']);
  assert.deepEqual(eventResources(EventType.LINK_IDENTIFIER, { rfidCode: 'E2' }), ['CHIP']);
  assert.deepEqual(eventResources(EventType.LINK_IDENTIFIER, { visualTagNumber: '7' }), []);
  for (const type of [EventType.WEIGHING, EventType.DEATH, EventType.REGISTER_ANIMAL]) {
    assert.deepEqual(eventResources(type, {}), [], type);
  }
  assert.ok(alwaysCloses(EventType.SHIPMENT_RECEIVED) && alwaysCloses(EventType.RELEASE));
  assert.ok(!alwaysCloses(EventType.VACCINATION));
});

test('não aparece tira os registros das leituras; só consulta não tira', () => {
  const seen = (state) => hiddenFor({ grants: [{ role: 'ADMO', limits: {} }], plan: plan({ HEALTH: state }) });
  assert.ok(seen('HIDE').includes('VACCINATION'));
  assert.ok(!seen('VIEW').includes('VACCINATION'));
  assert.ok(!seen('HIDE').includes('WEIGHING'));
});

test('fazenda: identidade e volta à ativa pedem autorização; nome e ponto não', () => {
  const farm = { active: true, uf: 'GO', stateRegistration: null, officialPropertyCode: 'A1' };
  assert.ok(!needsApproval(farm, { uf: 'GO', stateRegistration: '', officialPropertyCode: 'A1' }));
  assert.ok(needsApproval(farm, { uf: 'MT' }));
  assert.ok(needsApproval(farm, { stateRegistration: '1' }));
  assert.ok(needsApproval({ ...farm, active: false }, { active: true }));
  assert.ok(!needsApproval(farm, { active: false }));
});
