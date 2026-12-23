const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');
const { COMPLETE_PLAN, newFarm } = require('./helpers/farm.js');

/** Primeiros passos: saem dos dados reais, conforme o papel, e só da própria organização. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, support, property } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(support ? { 'x-support-session': support } : {}),
      ...(property ? { 'x-property-id': property } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data ?? response.body;
};
const login = async (email, password) =>
  ok(await call('/auth/dev-login', { body: { email, password, web: true } }), 201).accessToken;

async function steps(token, extra = {}) {
  const data = ok(await call('/onboarding', { token, ...extra }));
  const needed = data.steps.filter((step) => !step.optional);
  assert.equal(data.total, needed.length);
  assert.equal(data.done, needed.filter((step) => step.done).length);
  for (const step of data.steps) assert.ok(step.title && step.why && step.to.startsWith('/'), step.key);
  return Object.fromEntries(data.steps.map((step) => [step.key, step]));
}

const platform = { id: uuidv7(), email: `passos-plataforma-${stamp}@soberano.example`, password: 'senha-da-plataforma' };
let owner;
let other;
let farm;

async function newClient(name) {
  const client = ok(await call('/platform/clients', {
    token: platform.token,
    body: { legalName: `Passos ${name} ${stamp}`, type: 'PRODUCER', admin: { name: `Dono ${name}`, email: `passos-${name}-${stamp}@cliente.example` }, planId: COMPLETE_PLAN },
  }), 201);
  return { id: client.id, token: await login(`passos-${name}-${stamp}@cliente.example`, client.admin.temporaryPassword) };
}
async function person(roles, extra = {}) {
  const email = `passos-${roles.join('')}-${randomUUID().slice(0, 8)}@cliente.example`;
  const created = ok(await call('/admin/users', {
    token: owner.token, body: { name: `Pessoa ${roles[0]}`, email, password: 'senha-provisoria', roles, ...extra },
  }), 201);
  return { id: created.id, token: await login(email, 'senha-provisoria') };
}
const farmFor = async (token, name) => newFarm(db, ok(await call('/auth/me', { token })).organizationId, { name });
const record = async (token, body) => assert.equal(
  ok(await call('/events/web', { token, body })).status, 'ACCEPTED');

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Plataforma', $3::text, $3::text, $4)`,
    [platform.id, rows[0].id, platform.email, hashPassword(platform.password)]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from) VALUES ($1, $2, 'ADMP', now())`,
    [platform.id, rows[0].id]);
  platform.token = await login(platform.email, platform.password);
  owner = await newClient('a');
  other = await newClient('b');
});
after(() => db.end());

test('conta nova começa do zero e cada passo fica pronto quando o dado aparece', async () => {
  const start = await steps(owner.token);
  assert.deepEqual(Object.keys(start), [
    'organization', 'farm', 'paddocks', 'people', 'phone', 'animals', 'chips', 'weighing', 'calendar', 'fleet', 'shipment', 'trough', 'settings',
  ]);
  assert.ok(Object.values(start).every((step) => !step.done), JSON.stringify(start));
  assert.deepEqual(Object.values(start).filter((step) => step.optional).map((step) => step.key), ['chips', 'trough', 'settings']);

  farm = await farmFor(owner.token, 'Fazenda A');
  assert.equal((await steps(owner.token)).farm.done, false, 'fazenda sem o ponto da sede ainda não está pronta');
  ok(await call(`/properties/${farm}`, { token: owner.token, method: 'PATCH', body: { lat: -17.88, lon: -51.72 } }));
  ok(await call('/organization', { token: owner.token, method: 'PATCH', body: { municipality: 'Jataí', uf: 'GO', phone: '64999990000' } }));
  await person(['OPER']);
  const animalId = uuidv7();
  await record(owner.token, { eventType: 'REGISTER_ANIMAL', subjectId: animalId, payload: { animalId, sex: 'F', birthType: 'PURCHASED', visualTagNumber: '101' } });

  const now = await steps(owner.token);
  for (const key of ['organization', 'farm', 'people', 'animals']) assert.equal(now[key].done, true, key);
  for (const key of ['paddocks', 'phone', 'chips', 'weighing', 'shipment']) assert.equal(now[key].done, false, key);
  assert.equal(now.animals.count, 1);
  assert.equal(now.people.count, 2);
});

test('o que uma organização fez não conta para a outra', async () => {
  const theirs = await steps(other.token);
  assert.ok(Object.values(theirs).every((step) => !step.done), JSON.stringify(theirs));
  assert.equal((await call('/onboarding', { token: other.token, property: farm })).status, 403);
});

test('embarque em preparo ou cancelado não é o primeiro embarque', async () => {
  const add = (status) => db.query(
    `INSERT INTO core.shipment (id, origin_property_id, purpose, status) VALUES ($1, $2, 'VENDA', $3)`, [uuidv7(), farm, status]);
  await add('DRAFT');
  await add('CANCELLED');
  assert.equal((await steps(owner.token)).shipment.done, false);
  await add('RECEIVED');
  const { shipment } = await steps(owner.token);
  assert.deepEqual([shipment.done, shipment.count], [true, 1]);
});

test('quem trabalha numa fazenda só vê os passos dela', async () => {
  const second = await farmFor(owner.token, 'Fazenda A2');
  const manager = await person(['PROD'], { propertyIds: [second] });
  const seen = await steps(manager.token);
  assert.equal(seen.farm.count, 1);
  assert.equal(seen.farm.done, false, 'o ponto da outra fazenda não vale aqui');
  assert.equal(seen.animals.count, 0);
  assert.equal(seen.shipment.done, false);
  // Produtor sem administração não cadastra gente nem muda a organização.
  for (const key of ['organization', 'people', 'phone']) assert.equal(seen[key], undefined, key);
});

test('cada papel recebe só o que pode fazer', async () => {
  const keys = async (roles) => Object.keys(await steps((await person(roles)).token));
  assert.deepEqual(await keys(['OPER']), ['my-device', 'my-weighing', 'my-notice', 'my-trough']);
  assert.deepEqual(await keys(['VETE']), ['my-device', 'calendar', 'products', 'my-health', 'my-exam', 'my-notice', 'my-trough']);
  assert.deepEqual(await keys(['FRIG']), ['receive', 'slaughter', 'cut-lot']);
  assert.deepEqual(await keys(['AUDI']), ['see-proofs', 'see-reports', 'my-phone']);
  assert.deepEqual(await keys(['TRAN']), ['driver-app', 'driver-trip', 'driver-tracking']);
  // Só administração: não desenha pasto, não cadastra animal, não embarca.
  assert.deepEqual(await keys(['ADMO']), ['organization', 'farm', 'people', 'phone', 'weighing', 'fleet', 'settings']);
});

test('o peso de outra pessoa não marca o do operador', async () => {
  const [one, two] = [await person(['OPER']), await person(['OPER'])];
  const { body } = await call('/animals', { token: one.token });
  await record(one.token, { eventType: 'WEIGHING', animalId: body.data[0].animalId, payload: { weightKg: 320, weightSource: 'MANUAL' } });
  assert.equal((await steps(one.token))['my-weighing'].done, true);
  assert.equal((await steps(two.token))['my-weighing'].done, false);
  assert.equal((await steps(owner.token)).weighing.done, true);
});

test('motorista: ponto de rastreio só vale na viagem dele', async () => {
  const driver = await person(['TRAN']);
  assert.equal((await steps(driver.token))['driver-tracking'].done, false);
  const [driverId, trip] = [uuidv7(), uuidv7()];
  await db.query(`INSERT INTO core.driver (id, organization_id, name) VALUES ($1, $2, 'Zé da Estrada')`, [driverId, owner.id]);
  await db.query(
    `INSERT INTO core.shipment (id, origin_property_id, purpose, status, driver_id) VALUES ($1, $2, 'VENDA', 'DISPATCHED', $3)`,
    [trip, farm, driverId]);
  await db.query(
    `INSERT INTO core.shipment_position (shipment_id, user_id, recorded_at, lat, lon) VALUES ($1, $2, now(), -17, -51)`, [trip, driver.id]);
  assert.equal((await steps(driver.token))['driver-tracking'].done, false);
  // Quem tem o papel já está na frota: a viagem passa para o cadastro dele.
  await db.query('UPDATE core.shipment SET driver_id = (SELECT id FROM core.driver WHERE user_id = $1) WHERE id = $2', [driver.id, trip]);
  assert.equal((await steps(driver.token))['driver-tracking'].done, true);
});

test('plataforma vê os passos dela; cliente nunca recebe contagem de cliente', async () => {
  const mine = await steps(platform.token);
  assert.deepEqual(Object.keys(mine), ['two-step', 'client', 'client-at-work', 'team']);
  assert.ok(mine.client.count >= 2);
  assert.equal((await steps(owner.token)).client, undefined);

  const support = ok(await call(`/platform/clients/${owner.id}/support`, { token: platform.token, body: { reason: 'primeiros passos' } }), 201);
  const helping = await steps(platform.token, { support: support.id });
  assert.deepEqual(Object.keys(helping), ['organization', 'farm', 'people', 'fleet'], 'o suporte arruma cadastro, não registra campo');
  assert.equal(helping.people.count > 1, true);
});

test('sem sessão não responde', async () => {
  assert.equal((await call('/onboarding')).status, 401);
});
