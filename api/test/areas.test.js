const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const { RequestMethod } = require('@nestjs/common');

const { AREAS, areasOf, cleanLimits, EVENT_AREA, isFullAdmin, rolesIn, routeRule } = require('../dist/auth/access.js');
const { IS_PUBLIC_KEY } = require('../dist/auth/public.decorator.js');
const { ROLE_CATALOG } = require('../dist/auth/policy.service.js');
const { EventType } = require('../dist/events/event.dto.js');
const { AppModule } = require('../dist/app.module.js');

/** Todas as rotas da API, lidas dos controllers como o Nest lê. */
function routes(module, seen = new Set()) {
  const type = module?.module ?? module;
  if (typeof type !== 'function' || seen.has(type)) return [];
  seen.add(type);
  const own = (Reflect.getMetadata('controllers', type) ?? []).flatMap((controller) =>
    Object.getOwnPropertyNames(controller.prototype).flatMap((name) => {
      const handler = controller.prototype[name];
      if (typeof handler !== 'function' || Reflect.getMetadata('method', handler) === undefined) return [];
      return [{
        method: RequestMethod[Reflect.getMetadata('method', handler)],
        path: `${Reflect.getMetadata('path', controller)}/${Reflect.getMetadata('path', handler)}`.split('/').filter(Boolean).join('/'),
        open: !!(Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, controller)),
      }];
    }));
  return [...own, ...(Reflect.getMetadata('imports', type) ?? []).flatMap((item) => routes(item, seen))];
}

test('toda rota com sessão tem área ou está marcada como livre', () => {
  const all = routes(AppModule);
  assert.ok(all.length > 60, `só ${all.length} rotas lidas`);
  const missing = all.filter((route) => !route.open && !routeRule(route.method, route.path));
  assert.deepEqual(missing, [], 'ponha a área destas rotas em src/auth/access.ts');
});

test('vale o prefixo mais comprido, e o método quando a regra é dele', () => {
  assert.equal(routeRule('GET', 'shipments/:shipmentId'), 'SHIPMENTS');
  assert.equal(routeRule('GET', 'properties'), 'FREE');
  assert.equal(routeRule('PATCH', 'properties/:id'), 'REGISTRY');
  assert.equal(routeRule('PUT', 'properties/:propertyId/paddocks/:paddockId/boundary'), 'HERD');
  assert.equal(routeRule('GET', 'devices/:id/sync-state'), 'FREE');
  assert.equal(routeRule('GET', 'devices'), 'PEOPLE');
  assert.equal(routeRule('GET', 'settings'), 'FREE');
  assert.equal(routeRule('PATCH', 'settings'), 'ORGANIZATION');
  assert.equal(routeRule('POST', 'registry/drivers/:id/access'), 'PEOPLE');
  assert.equal(routeRule('GET', 'rota-nova'), undefined);
});

test('todo tipo de registro tem área', () => {
  for (const type of Object.values(EventType)) assert.ok(AREAS.includes(EVENT_AREA[type]), type);
});

test('dois papéis somam: só nega quem limita', () => {
  const grants = [{ role: 'OPER', limits: { SHIPMENTS: 'NONE', HEALTH: 'READ' } }, { role: 'TRAN', limits: {} }];
  assert.deepEqual(rolesIn(grants, 'SHIPMENTS', 'READ'), ['TRAN']);
  assert.deepEqual(rolesIn(grants, 'HERD', 'WRITE'), ['OPER', 'TRAN']);
  const areas = areasOf(grants);
  assert.equal(areas.SHIPMENTS, 'WRITE');
  assert.equal(areas.HEALTH, 'READ');
  assert.equal(areas.PEOPLE, 'NONE');
});

test('limite que não tira nada não é guardado, e papel sem corte segue pleno', () => {
  assert.deepEqual(cleanLimits(['OPER'], { HERD: 'WRITE', REGISTRY: 'READ', HEALTH: 'READ' }), { HEALTH: 'READ' });
  assert.ok(isFullAdmin([{ role: 'ADMO', limits: {} }]));
  assert.ok(!isFullAdmin([{ role: 'ADMO', limits: { HERD: 'NONE' } }, { role: 'PROD', limits: {} }]));
});

test('papel pronto sem limite alcança tudo, menos o que a regra da rota negar', () => {
  for (const { code } of ROLE_CATALOG) {
    for (const area of AREAS) assert.deepEqual(rolesIn([{ role: code, limits: {} }], area, 'WRITE'), [code]);
  }
});
