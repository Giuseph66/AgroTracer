const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** A tela de Avisos: o que é novo, visto, feito ou adiado, pessoa por pessoa. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, property } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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

async function organization(name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`,
    [id, `${name} ${stamp}`]);
  return id;
}

async function property(org, name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf) VALUES ($1, $2, $3, 'Jataí', 'GO')`,
    [id, org, name]);
  return id;
}

async function person(org, roles, farms = []) {
  const id = uuidv7();
  const email = `tela-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Pessoa da tela', $3::text, $3::text, $4)`,
    [id, org, email, hashPassword('campo-tela')]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
       VALUES ($1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
  for (const farm of farms) {
    await db.query(
      'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
      [id, org, farm]);
  }
  return ok(await call('/auth/dev-login', { body: { email, password: 'campo-tela', web: true } }), 201).accessToken;
}

async function notice(farm, token = boss) {
  const { body } = await call('/events/web', {
    token, property: farm,
    body: { eventType: 'FIELD_NOTICE', subjectId: farm, payload: { kind: 'NO_WATER' } },
  });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
  return body.eventId;
}

const inbox = async (token) => ok(await call('/alerts/inbox', { token }));
const urgent = async (token, farm) =>
  (await inbox(token)).items.find((item) => item.key === 'urgent-notices' && item.farmId === farm);
const mark = async (token, action, farm, extra = {}) =>
  ok(await call('/alerts/inbox', { token, body: { action, entries: [{ key: 'urgent-notices', farmId: farm }], ...extra } }));
const resolve = async (id) => ok(await call(`/notices/${id}/resolve`, { token: boss, body: { note: 'feito' } }));

let farm;
let second;
let boss;
let mate;
let elsewhere;
let stranger;

before(async () => {
  const org = await organization('Tela A');
  farm = await property(org, 'Fazenda Um');
  second = await property(org, 'Fazenda Dois');
  boss = await person(org, ['ADMO', 'PROD']);
  mate = await person(org, ['PROD']);
  elsewhere = await person(org, ['PROD'], [second]);
  const other = await organization('Tela B');
  await property(other, 'Fazenda de Fora');
  stranger = await person(other, ['ADMO', 'PROD']);
});

after(() => db.end());

test('novo, visto, novo de novo, feito; e some quando o problema acaba', async () => {
  const first = await notice(farm);
  let item = await urgent(boss, farm);
  assert.equal(item.status, 'NEW');
  assert.equal(item.count, 1);
  assert.equal(item.farmName, 'Fazenda Um');
  assert.equal(item.examples[0].to, `/avisos?aviso=${first}`);
  await mark(boss, 'seen', farm);
  assert.equal((await urgent(boss, farm)).status, 'SEEN');
  assert.equal((await urgent(mate, farm)).status, 'NEW', 'o que um viu não marca o outro');
  const more = await notice(farm);
  assert.equal((await urgent(boss, farm)).status, 'NEW');
  await mark(boss, 'done', farm);
  assert.equal((await urgent(boss, farm)).status, 'DONE');
  // Um dos dois resolvido: continua feito, sem repetir.
  await resolve(first);
  assert.equal((await urgent(boss, farm)).status, 'DONE');
  await resolve(more);
  assert.equal(await urgent(boss, farm), undefined);
  await notice(farm);
  assert.equal((await urgent(boss, farm)).status, 'NEW');
});

test('adiar, voltar, e cada fazenda por si', async () => {
  await notice(second);
  await mark(boss, 'snooze', second, { days: 3 });
  const snoozed = await urgent(boss, second);
  assert.equal(snoozed.status, 'SNOOZED');
  assert.ok(Date.parse(snoozed.snoozeUntil) > Date.now() + 2 * 86_400_000);
  assert.equal((await urgent(boss, farm)).status, 'NEW');
  await mark(boss, 'reopen', second);
  assert.equal((await urgent(boss, second)).status, 'SEEN');
  assert.equal((await call('/alerts/inbox', { token: boss, body: { action: 'snooze', entries: [{ key: 'urgent-notices', farmId: farm }] } })).status, 400);
});

test('só o que é meu: outra fazenda e outro cliente não aparecem nem se marcam', async () => {
  const mine = await inbox(elsewhere);
  assert.deepEqual(mine.farms.map((one) => one.id), [second]);
  assert.ok(mine.items.every((item) => item.farmId === second || item.farmId === null));
  assert.deepEqual(await mark(elsewhere, 'done', farm), { marked: 0 });
  const out = await inbox(stranger);
  assert.deepEqual(out.items, []);
  assert.deepEqual(await mark(stranger, 'done', farm), { marked: 0 });
  assert.equal((await call('/alerts/inbox')).status, 401);
});
