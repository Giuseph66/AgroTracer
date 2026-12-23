const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Motorista é uma pessoa só: quem tem o papel Transportador tem um cadastro na frota. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const stamp = Date.now();
let a;
let b;

async function call(path, token, body, method) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  assert.ok(response.status < 500, `${path}: ${response.status} ${JSON.stringify(json)}`);
  return { status: response.status, ...json };
}
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response));
  return response.data;
};
const login = async (email) =>
  (await call('/auth/dev-login', null, { email, password: 'campo-joao', web: true })).accessToken;

/** Organização nova com um administrador: nada de dado de outro teste no meio. */
async function organization(name) {
  const org = uuidv7();
  const admin = uuidv7();
  const email = `${name}-${stamp}@frota.example`;
  await db.query(`INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`, [org, name]);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Chefe', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [admin, org, email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'ADMO', now() - interval '1 day')`, [admin, org]);
  return { org, admin, token: await login(email) };
}

const person = async (token, name, roles, extra = {}) =>
  ok(await call('/admin/users', token, { name, roles, ...extra }), 201);
const fleet = async (token) => ok(await call('/registry/drivers?active=all', token));
const free = async (token) => ok(await call('/admin/drivers', token));
const loose = async (token, name) => ok(await call('/registry/drivers', token, { name }), 201);

before(async () => {
  a = await organization('frota-a');
  b = await organization('frota-b');
});
after(() => db.end());

test('cadastrar motorista cria a ficha; ligar usa a que já existe, sem repetir', async () => {
  const made = await person(a.token, 'Ana Motorista', ['TRAN'], { phone: '64999990001' });
  const mine = (await fleet(a.token)).find((row) => row.userId === made.id);
  assert.deepEqual([mine.name, mine.phone, mine.userStatus, mine.userDrives], ['Ana Motorista', '64999990001', 'ACTIVE', true]);
  assert.equal(made.driver.id, mine.id);

  const old = await loose(a.token, 'Beto Antigo');
  assert.ok((await free(a.token)).some((row) => row.id === old.id));
  const count = (await fleet(a.token)).length;
  const beto = await person(a.token, 'Beto', ['TRAN'], { driverId: old.id });
  assert.equal(beto.driver.id, old.id);
  assert.equal((await fleet(a.token)).length, count);
  assert.ok(!(await free(a.token)).some((row) => row.id === old.id));

  // Ficha ocupada não serve, e a pessoa não sobra.
  const people = ok(await call('/admin/users', a.token)).length;
  assert.equal((await call('/admin/users', a.token, { name: 'Sobra', roles: ['TRAN'], driverId: old.id })).status, 409);
  assert.equal((await call('/admin/users', a.token, { name: 'Peão', roles: ['OPER'], driverId: (await loose(a.token, 'Livre')).id })).status, 400);
  assert.equal(ok(await call('/admin/users', a.token)).length, people);
});

test('nome parecido não junta sozinho', async () => {
  const alone = await loose(a.token, 'Caio Nogueira');
  const caio = await person(a.token, 'Caio Nogueira', ['TRAN']);
  assert.notEqual(caio.driver.id, alone.id);
  assert.equal((await fleet(a.token)).find((row) => row.id === alone.id).userId, null);
});

test('ganhar o papel, renomear e suspender aparecem na frota', async () => {
  const dora = await person(a.token, 'Dora', ['OPER']);
  assert.equal(dora.driver, null);
  const changed = ok(await call(`/admin/users/${dora.id}`, a.token, { roles: ['OPER', 'TRAN'] }, 'PATCH'));
  assert.equal(changed.driver.name, 'Dora');
  ok(await call(`/admin/users/${dora.id}`, a.token, { name: 'Dora Lima', status: 'SUSPENDED' }, 'PATCH'));
  const row = (await fleet(a.token)).find((item) => item.userId === dora.id);
  assert.deepEqual([row.name, row.userStatus, row.active], ['Dora Lima', 'SUSPENDED', true]);

  // Desativar na frota aparece em Pessoas, e não mexe no acesso de ninguém.
  ok(await call(`/registry/drivers/${row.id}`, a.token, { active: false }, 'PATCH'));
  const seen = ok(await call('/admin/users', a.token)).find((item) => item.id === dora.id);
  assert.equal(seen.driver.active, false);
});

test('ligar a uma pessoa dá o papel; pessoa com ficha não recebe outra', async () => {
  const sheet = await loose(a.token, 'Elias');
  const elias = await person(a.token, 'Elias Prado', ['OPER']);
  const linked = ok(await call(`/admin/users/${elias.id}/driver`, a.token, { driverId: sheet.id }), 201);
  assert.deepEqual([linked.driver.id, linked.roles.sort()], [sheet.id, ['OPER', 'TRAN']]);
  const second = await loose(a.token, 'Elias de novo');
  assert.equal((await call(`/admin/users/${elias.id}/driver`, a.token, { driverId: second.id })).status, 409);
  // Sem ficha escolhida, repetir o pedido não cria outra.
  ok(await call(`/admin/users/${elias.id}/driver`, a.token, {}), 201);
  assert.equal((await fleet(a.token)).filter((row) => row.userId === elias.id).length, 1);
});

test('uma organização não vê nem liga o motorista da outra', async () => {
  const theirs = await loose(b.token, 'Motorista de B');
  const mine = await person(a.token, 'Fábio', ['OPER']);
  assert.ok(!(await free(a.token)).some((row) => row.id === theirs.id));
  assert.equal((await call(`/admin/users/${mine.id}/driver`, a.token, { driverId: theirs.id })).status, 409);
  assert.equal((await call(`/admin/users/${mine.id}/driver`, b.token, {})).status, 404);
  assert.equal((await call('/admin/users', a.token, { name: 'Gil', roles: ['TRAN'], driverId: theirs.id })).status, 409);
  assert.equal((await call(`/registry/drivers/${theirs.id}/access`, a.token, undefined, 'POST')).status, 404);
  // O pedido recusado não deixou o papel para trás.
  assert.deepEqual(ok(await call('/admin/users', a.token)).find((row) => row.id === mine.id).roles, ['OPER']);
});

test('quem não cuida das pessoas não liga nem lista', async () => {
  const email = `peao-${stamp}@frota.example`;
  const peao = await person(a.token, 'Peão', ['OPER'], { email, password: 'senha-do-peao' });
  const token = (await call('/auth/dev-login', null, { email, password: 'senha-do-peao', web: true })).accessToken;
  assert.equal((await call('/admin/drivers', token)).status, 403);
  assert.equal((await call(`/admin/users/${peao.id}/driver`, token, {})).status, 403);
});
