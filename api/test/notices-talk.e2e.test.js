const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** Avisos do campo: filtros, conversa, "visto" e telefone, sem vazar para fora. */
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

async function person(org, name, roles, farms = []) {
  const id = uuidv7();
  const email = `conversa-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash, phone)
     VALUES ($1, $2, $3, $4::text, $4::text, $5, '62900000000')`,
    [id, org, name, email, hashPassword('campo-conversa')]);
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
  const session = ok(await call('/auth/dev-login', { body: { email, password: 'campo-conversa', web: true } }), 201);
  return { id, token: session.accessToken };
}

let farm;
let worker;
let boss;
let auditor;
let driver;
let elsewhere;
let stranger;
let id;

before(async () => {
  const org = await organization('Conversa A');
  farm = await property(org, 'Fazenda Um');
  const second = await property(org, 'Fazenda Dois');
  worker = await person(org, 'Peão', ['OPER']);
  boss = await person(org, 'Dona', ['ADMO', 'PROD']);
  auditor = await person(org, 'Auditor', ['AUDI']);
  driver = await person(org, 'Motorista', ['TRAN']);
  elsewhere = await person(org, 'De outra fazenda', ['PROD'], [second]);
  const other = await organization('Conversa B');
  await property(other, 'Fazenda de Fora');
  stranger = await person(other, 'De fora', ['ADMO', 'PROD']);
  const { body } = await call('/events/web', {
    token: worker.token,
    body: { eventType: 'FIELD_NOTICE', subjectId: farm, payload: { kind: 'BROKEN_FENCE', note: 'perto da porteira' } },
  });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
  id = body.eventId;
});

after(() => db.end());

test('abrir é ver, e só quem cuida recebe o telefone', async () => {
  assert.equal(ok(await call('/notices/mine', { token: worker.token }))[0].seenAt, null);
  // O próprio autor abrir não conta.
  const own = ok(await call(`/notices/${id}`, { token: worker.token }));
  assert.deepEqual([own.phone, own.seenBy.length], [null, 0]);
  const open = ok(await call(`/notices/${id}`, { token: boss.token }));
  assert.equal(open.phone, '62900000000');
  assert.deepEqual(open.seenBy.map((one) => one.name), ['Dona']);
  assert.equal(ok(await call(`/notices/${id}`, { token: auditor.token })).phone, null);
  assert.ok(ok(await call('/notices/mine', { token: worker.token }))[0].seenAt);
  // A lista não leva telefone de ninguém.
  assert.ok(!JSON.stringify(ok(await call('/notices', { token: boss.token }))).includes('62900000000'));
});

test('conversa e resolução chegam a quem avisou', async () => {
  ok(await call(`/notices/${id}/replies`, { token: boss.token, body: { body: '  Já mando alguém.  ' } }), 201);
  ok(await call(`/notices/${id}/replies`, { token: worker.token, body: { body: 'Tá bom' } }), 201);
  assert.equal((await call(`/notices/${id}/replies`, { token: boss.token, body: { body: '   ' } })).status, 400);
  assert.equal((await call(`/notices/${id}/replies`, { token: auditor.token, body: { body: 'oi' } })).status, 403);
  ok(await call(`/notices/${id}/resolve`, { token: boss.token, body: { note: 'Fio trocado' } }));
  const [mine] = ok(await call('/notices/mine', { token: worker.token }));
  assert.deepEqual([mine.status, mine.resolvedBy, mine.resolutionNote], ['RESOLVED', 'Dona', 'Fio trocado']);
  assert.deepEqual(mine.talk.map((one) => [one.author, one.body]), [['Dona', 'Já mando alguém.'], ['Peão', 'Tá bom']]);
  assert.deepEqual(ok(await call('/notices/mine', { token: boss.token })), []);
});

test('outra fazenda, outro cliente e motorista não abrem nem respondem', async () => {
  for (const who of [elsewhere, stranger]) {
    assert.equal((await call(`/notices/${id}`, { token: who.token })).status, 404);
    assert.equal((await call(`/notices/${id}/replies`, { token: who.token, body: { body: 'oi' } })).status, 404);
  }
  assert.equal((await call(`/notices/${id}`, { token: driver.token })).status, 403);
  assert.equal((await call('/notices/mine', { token: driver.token })).status, 403);
  assert.deepEqual(ok(await call('/notices/people', { token: stranger.token })), []);
  assert.deepEqual(ok(await call('/notices/mine', { token: stranger.token })), []);
});

test('filtro por pessoa e por dia', async () => {
  const list = async (query) => ok(await call(`/notices?status=resolved&${query}`, { token: boss.token })).map((one) => one.id);
  assert.deepEqual(await list(`who=${worker.id}`), [id]);
  assert.deepEqual(await list(`who=${boss.id}`), []);
  assert.deepEqual(await list('from=2000-01-01&to=2000-01-02'), []);
  assert.deepEqual(await list('from=2000-01-01'), [id]);
  assert.equal((await call('/notices?from=ontem', { token: boss.token })).status, 400);
});
