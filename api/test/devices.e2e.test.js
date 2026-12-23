const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Aparelhos: detalhe, endereço de rede só para quem administra, vários de uma vez. */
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
let phone;
let device;

async function call(path, token, body, method, headers = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...headers,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  assert.ok(response.status < 500, `${path}: ${response.status} ${JSON.stringify(json)}`);
  return { status: response.status, ...json };
}

async function member(org, name, role, extra = '') {
  const id = uuidv7();
  const email = `${name}-${stamp}${extra}@aparelho.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, $4, $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email, name]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  return { id, org, email };
}
const enter = async (email, more = {}) =>
  call('/auth/dev-login', null, { email, password: 'campo-joao', ...more });

async function organization(name) {
  const org = uuidv7();
  await db.query(`INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`, [org, name]);
  const boss = await member(org, `chefe-${name}`, 'ADMO');
  return { org, token: (await enter(boss.email, { web: true })).accessToken };
}

before(async () => {
  a = await organization('ap-a');
  b = await organization('ap-b');
  const peao = await member(a.org, 'peao-ap', 'OPER');
  phone = (await enter(peao.email, { installationId: randomUUID(), model: 'Celular A' })).accessToken;
  // Um pedido com a sessão do aparelho anota o endereço dele.
  await call('/auth/me', phone, undefined, 'GET', { 'x-forwarded-for': '203.0.113.9' });
  [device] = (await call('/devices', a.token)).data.filter((item) => item.kind === 'MOBILE');
  await new Promise((resolve) => setTimeout(resolve, 300));
});
after(() => db.end());

test('detalhe: quem usa, entradas e endereço; cabeçalho forjado não vale sem proxy', async () => {
  const detail = (await call(`/devices/${device.id}`, a.token)).data;
  assert.equal(detail.model, 'Celular A');
  assert.deepEqual(detail.users.map((item) => item.name), ['peao-ap']);
  assert.deepEqual(detail.entries.map((item) => item.how), ['password']);
  assert.equal(detail.addresses.length, 1);
  assert.notEqual(detail.addresses[0].ip, '203.0.113.9');
  assert.deepEqual([detail.sent, detail.refused, detail.addressDays], [0, 0, 90]);
});

test('endereço não vai para o livro de auditoria e é só de quem administra', async () => {
  const ip = (await call(`/devices/${device.id}`, a.token)).data.addresses[0].ip;
  const { rows } = await db.query(
    'SELECT detail::text AS detail, ip FROM core.audit_log WHERE organization_id = $1', [a.org]);
  assert.ok(rows.every((row) => row.ip === null && !row.detail.includes(ip)));

  const producer = await member(a.org, 'produtor-ap', 'PROD');
  const token = (await enter(producer.email, { web: true })).accessToken;
  const seen = await call(`/devices/${device.id}`, token);
  assert.equal(seen.status, 200);
  assert.equal(seen.data.addresses, null);
  assert.ok(!JSON.stringify(seen).includes(`"${ip}"`));
  assert.equal((await call('/devices/status', token, { ids: [device.id], status: 'BLOCKED' })).status, 403);
});

test('outra organização não vê nem bloqueia', async () => {
  assert.equal((await call(`/devices/${device.id}`, b.token)).status, 404);
  const many = await call('/devices/status', b.token, { ids: [device.id], status: 'BLOCKED' });
  assert.deepEqual(many.data, { done: [], failed: [device.id] });
  assert.equal((await call('/auth/me', phone)).status, 200);
});

test('bloquear e liberar vários derruba a sessão e anota cada um', async () => {
  const blocked = await call('/devices/status', a.token, { ids: [device.id, uuidv7()], status: 'BLOCKED' });
  assert.equal(blocked.data.done.length, 1);
  assert.equal(blocked.data.failed.length, 1);
  assert.equal((await call('/auth/me', phone)).status, 401);
  await call('/devices/status', a.token, { ids: [device.id], status: 'ACTIVE' });
  assert.equal((await call('/auth/me', phone)).status, 200);
  const { rows } = await db.query(
    `SELECT detail->'after'->>'status' AS status FROM core.audit_log
      WHERE target_id = $1 AND action = 'DEVICE_UPDATED' ORDER BY at`, [device.id]);
  assert.deepEqual(rows.map((row) => row.status), ['BLOCKED', 'ACTIVE']);
});

test('endereço parado além do prazo não aparece', async () => {
  await db.query(
    `UPDATE core.device_address SET last_seen_at = now() - interval '91 days' WHERE device_id = $1`, [device.id]);
  assert.deepEqual((await call(`/devices/${device.id}`, a.token)).data.addresses, []);
});

test('aceite do termo: uma vez por versão, só da própria pessoa', async () => {
  const first = await call('/me/terms', phone, { version: '2026-12-23', acceptedAt: '2026-12-01T10:00:00Z' });
  assert.equal(first.status, 201);
  const again = await call('/me/terms', phone, { version: '2026-12-23', acceptedAt: new Date().toISOString() });
  assert.equal(again.data.acceptedAt, first.data.acceptedAt);
  assert.equal((await call('/me/terms', a.token)).data, null);
  assert.equal((await call('/me/terms', phone, { version: 'x', acceptedAt: 'ontem' })).status, 400);
});
