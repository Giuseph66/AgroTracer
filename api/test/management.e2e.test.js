const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { newFarm } = require('./helpers/farm.js');

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
let owner;
let vet;

after(() => db.end());

async function call(path, { token = owner, body, method, headers = {} } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

async function login(email, password, extra = {}) {
  const result = await call('/auth/dev-login', { token: null, body: { email, password, ...extra } });
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body;
}

async function newAnimal(token = owner) {
  const animalId = uuidv7();
  const verdict = await call('/events/web', {
    token,
    body: {
      eventType: 'REGISTER_ANIMAL',
      animalId,
      payload: {
        speciesCode: 'BOVINE', sex: 'F', birthType: 'IMPORTED_RECORD',
        initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: `T${Date.now() % 1e6}` }],
      },
    },
  });
  assert.equal(verdict.body.status, 'ACCEPTED', JSON.stringify(verdict.body));
  return animalId;
}

function phoneEvent(deviceSequence, animalId, weightKg) {
  const now = new Date().toISOString();
  const payload = { weightKg, weightSource: 'MANUAL' };
  return {
    eventId: uuidv7(), schemaVersion: '1.0', eventType: 'WEIGHING',
    subjectType: 'ANIMAL', animalId, subjectId: animalId,
    occurredAt: now, recordedAt: now,
    organizationId: randomUUID(), actorId: randomUUID(), deviceId: randomUUID(),
    deviceSequence, appVersion: 'test', payload, payloadHash: payloadHash(payload),
    signature: 'sig-stub-dev', sourceSystem: 'MOBILE_OFFLINE',
  };
}

before(async () => {
  owner = (await login('joao@santarita.example', 'campo-joao', { web: true })).accessToken;
  vet = (await login('carla@vet.example', 'campo-carla', { web: true })).accessToken;
});

test('código de entrada abre a sessão uma vez só e sem senha', async () => {
  const person = await call('/admin/users', { body: { name: 'Peão de Teste', roles: ['OPER'] } });
  assert.equal(person.status, 201, JSON.stringify(person.body));
  assert.equal(person.body.data.email, null);

  const created = await call(`/admin/users/${person.body.data.id}/pairing-code`, { method: 'POST' });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  assert.match(created.body.data.code, /^\d{8}$/);

  const body = { code: created.body.data.code, installationId: randomUUID(), model: 'Tablet' };
  const paired = await call('/auth/pair', { token: null, body });
  assert.equal(paired.status, 200, JSON.stringify(paired.body));
  assert.equal(paired.body.principal.name, 'Peão de Teste');
  assert.deepEqual(paired.body.principal.roles, ['OPER']);

  const again = await call('/auth/pair', { token: null, body });
  assert.equal(again.status, 401);

  // Renovar mantém o mesmo aparelho.
  const renewed = await call('/auth/refresh', { token: paired.body.accessToken, method: 'POST' });
  assert.equal(renewed.status, 200);
  assert.equal(renewed.body.principal.deviceId, paired.body.principal.deviceId);

  // Bloquear o aparelho no site derruba a sessão dele, não a dos outros.
  const blocked = await call(`/devices/${paired.body.principal.deviceId}`, {
    method: 'PATCH', body: { status: 'BLOCKED' },
  });
  assert.equal(blocked.status, 200, JSON.stringify(blocked.body));
  assert.equal((await call('/auth/me', { token: paired.body.accessToken })).status, 401);
  assert.equal((await call('/auth/me')).status, 200);
});

test('o modo do aplicativo é da pessoa ou travado por quem administra', async () => {
  const wrong = await call('/admin/users', { body: { name: 'Modo Errado', roles: ['OPER'], uiMode: 'chefe' } });
  assert.equal(wrong.status, 400);

  const person = (await call('/admin/users', {
    body: { name: 'Peão do Modo', roles: ['OPER'], uiMode: 'operator' },
  })).body.data;
  assert.equal(person.uiMode, 'operator');
  const { code } = (await call(`/admin/users/${person.id}/pairing-code`, { method: 'POST' })).body.data;
  const paired = await call('/auth/pair', {
    token: null, body: { code, installationId: randomUUID(), model: 'Celular' },
  });
  const token = paired.body.accessToken;
  assert.equal(paired.body.principal.uiMode, 'operator');

  // Vale na sessão aberta; mudar outra coisa não mexe no modo.
  const change = (body) => call(`/admin/users/${person.id}`, { method: 'PATCH', body });
  const mode = async () => (await call('/auth/me', { token })).body.data.uiMode;
  assert.equal((await change({ uiMode: 'field' })).body.data.uiMode, 'field');
  assert.equal(await mode(), 'field');
  await change({ name: 'Peão do Modo Novo' });
  assert.equal(await mode(), 'field');
  await change({ uiMode: null });
  assert.equal(await mode(), null);

  // Quem não administra não muda o de ninguém, nem o próprio.
  const denied = await call(`/admin/users/${person.id}`, { token, method: 'PATCH', body: { uiMode: 'management' } });
  assert.equal(denied.status, 403);
});

test('só quem administra gera código de entrada', async () => {
  const me = await call('/auth/me', { token: vet });
  const denied = await call(`/admin/users/${me.body.data.actorId}/pairing-code`, {
    token: vet, method: 'POST',
  });
  assert.equal(denied.status, 403);
});

test('dois celulares não disputam sequência, nem com o site (R27)', async () => {
  const animalId = await newAnimal();
  const phones = await Promise.all([1, 2].map(() =>
    login('joao@santarita.example', 'campo-joao', { installationId: randomUUID() })));
  assert.notEqual(phones[0].principal.deviceId, phones[1].principal.deviceId);

  for (const phone of phones) {
    const sent = await call('/events', {
      token: phone.accessToken, body: phoneEvent(1, animalId, 300),
    });
    assert.equal(sent.body.status, 'ACCEPTED', JSON.stringify(sent.body));
  }
  await call('/events/web', {
    body: { eventType: 'WEIGHING', animalId, payload: { weightKg: 301, weightSource: 'MANUAL' } },
  });
  const state = await call(`/devices/${phones[0].principal.deviceId}/sync-state`, {
    token: phones[0].accessToken,
  });
  assert.equal(state.body.lastSequence, 1);
});

test('registro do site repetido com o mesmo eventId não duplica (R23)', async () => {
  const animalId = await newAnimal();
  const body = {
    eventId: uuidv7(), eventType: 'WEIGHING', animalId,
    payload: { weightKg: 250.5, weightSource: 'MANUAL' },
  };
  const first = await call('/events/web', { body });
  const second = await call('/events/web', { body });
  assert.equal(first.body.status, 'ACCEPTED');
  assert.equal(second.body.duplicate, true);
  const weights = await call(`/animals/${animalId}/weights`);
  assert.equal(weights.body.data.length, 1);
});

test('corrigir pesagem preserva o original e recalcula o peso (Doc 5 §4.10)', async () => {
  const animalId = await newAnimal();
  const day = 86400000;
  const at = (days) => new Date(Date.now() - days * day).toISOString();
  const weigh = async (weightKg, occurredAt) => {
    const eventId = uuidv7();
    const result = await call('/events/web', {
      body: { eventId, eventType: 'WEIGHING', animalId, occurredAt, payload: { weightKg, weightSource: 'MANUAL' } },
    });
    assert.equal(result.body.status, 'ACCEPTED', JSON.stringify(result.body));
    return eventId;
  };
  await weigh(200, at(20));
  const wrong = await weigh(900, at(10));

  const correct = (target, weightKg) => call('/events/web', {
    body: {
      eventType: 'CORRECTED', animalId, correctionOf: target,
      payload: { targetEventId: target, reason: 'digitou errado', correctedFields: { weightKg } },
    },
  });
  const fixed = await correct(wrong, 210);
  assert.equal(fixed.body.status, 'ACCEPTED', JSON.stringify(fixed.body));

  const animals = await call('/animals');
  const animal = animals.body.data.find((item) => item.animalId === animalId);
  assert.equal(Number(animal.lastWeightKg), 210);
  assert.equal(Number(animal.gmdKgDay), 1);

  const timeline = await call(`/animals/${animalId}/timeline`);
  assert.equal(timeline.body.data.find((item) => item.eventId === wrong).corrected, true);

  // Cadeia linear: o mesmo original não é corrigido duas vezes.
  const twice = await correct(wrong, 220);
  assert.equal(twice.body.code, 'ERR-COR-002');
  // Mas a correção pode ser corrigida.
  const chain = await correct(fixed.body.eventId, 220);
  assert.equal(chain.body.status, 'ACCEPTED', JSON.stringify(chain.body));
});

test('número oficial repetido é recusado com explicação, não com erro 500', async () => {
  const officialAnimalId = `076${String(Date.now()).slice(-12)}`;
  const register = () => call('/events/web', {
    body: {
      eventType: 'REGISTER_ANIMAL', animalId: uuidv7(),
      payload: { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED', officialAnimalId },
    },
  });
  assert.equal((await register()).body.status, 'ACCEPTED');
  assert.equal((await register()).body.code, 'IDENTIFIER_TAKEN');
});

test('óbito exige causa e encerra o ciclo (R14/R32)', async () => {
  const animalId = await newAnimal();
  const death = (payload) => call('/events/web', { body: { eventType: 'DEATH', animalId, payload } });
  assert.equal((await death({})).body.code, 'ERR-ANI-006');
  assert.equal((await death({ causeCategory: 'ACCIDENT' })).body.status, 'ACCEPTED');
  const after = await call('/events/web', {
    body: { eventType: 'WEIGHING', animalId, payload: { weightKg: 200, weightSource: 'MANUAL' } },
  });
  assert.equal(after.body.code, 'SUBJECT_CLOSED');
});

test('o site só registra o que o papel permite', async () => {
  const types = await call('/events/web/types', { token: vet });
  assert.ok(types.body.data.includes('QUARANTINE'));
  assert.ok(!types.body.data.includes('SHIPMENT_DISPATCHED'));
  const denied = await call('/events/web', {
    token: vet,
    body: { eventType: 'PADDOCK_CHANGE', animalId: uuidv7(), payload: {} },
  });
  assert.equal(denied.status, 403);
});

test('painel, registros, auditoria e propriedades respondem à organização', async () => {
  const dashboard = await call('/dashboard');
  assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));
  assert.equal(dashboard.body.data.activity.length, 30);
  assert.ok(dashboard.body.data.herd.animals > 0);

  const events = await call('/events?type=WEIGHING');
  assert.equal(events.status, 200, JSON.stringify(events.body));
  assert.ok(events.body.data.every((item) => item.eventType === 'WEIGHING'));
  assert.equal((await call('/events?type=NADA')).status, 400);

  const audit = await call('/audit');
  assert.ok(audit.body.data.some((item) => item.action === 'PAIRING_CODE_CREATED'));
  assert.equal((await call('/audit', { token: vet })).status, 403);

  const farmId = await newFarm(db, (await call('/auth/me')).body.data.organizationId, { name: `Retiro ${Date.now()}` });
  // Trocar a propriedade em foco só vale dentro da organização.
  const focused = await call('/animals', { headers: { 'x-property-id': farmId } });
  assert.deepEqual(focused.body.data, []);
  assert.equal((await call('/animals', { headers: { 'x-property-id': randomUUID() } })).status, 403);

  const search = await call('/properties/search?q=retiro');
  assert.ok(search.body.data.length > 0);
  assert.ok(!('stateRegistration' in search.body.data[0]));
});

test('pendência resolvida sai da lista e fica na auditoria', async () => {
  const verdict = await call('/events/web', {
    body: { eventType: 'WEIGHING', animalId: uuidv7(), payload: { weightKg: 200, weightSource: 'MANUAL' } },
  });
  assert.equal(verdict.body.status, 'CONFLICT');
  const { conflictId } = verdict.body;
  const resolved = await call(`/sync/conflicts/${conflictId}/resolve`, {
    body: { outcome: 'DISCARDED', note: 'animal de teste' },
  });
  assert.equal(resolved.status, 200, JSON.stringify(resolved.body));
  const open = await call('/sync/conflicts');
  assert.ok(!open.body.data.some((item) => item.id === conflictId));
});

test('produto da fazenda entra no catálogo e pode ser desligado', async () => {
  const name = `Vermífugo ${Date.now()}`;
  const created = await call('/catalog/vet-products', {
    body: { name, kind: 'DEWORMER', withdrawalSlaughterDays: 28, withdrawalMilkDays: 0 },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const off = await call(`/catalog/vet-products/${created.body.data.code}`, {
    method: 'PATCH', body: { active: false },
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));
  const active = await call('/catalog/vet-products');
  assert.ok(!active.body.data.some((item) => item.code === created.body.data.code));
});

test('animal de fora da organização não vaza na consulta', async () => {
  assert.equal((await call(`/animals/${randomUUID()}/timeline`)).status, 404);
});

test('o diário acha pelo nome do registro, sem acento, e respeita as linhas por página', async () => {
  const named = await call(`/events?q=${encodeURIComponent('VACINACAO')}&pageSize=15`);
  assert.equal(named.status, 200);
  assert.equal(named.body.pageSize, 15);
  assert.ok(named.body.data.length <= 15);
  assert.ok(named.body.data.every((row) => row.eventType === 'VACCINATION' || JSON.stringify(row.payload ?? {}).includes('acina')));
  const nothing = await call(`/events?q=${encodeURIComponent('pesagem zzqqxx')}`);
  assert.equal(nothing.body.total, 0);
});
