const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** Rotina do campo: resposta sem duplicar, lugar do aviso, contagem, ronda, chuva e responsável. */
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
let second;
let worker;
let mate;
let boss;
let auditor;
let driver;
let elsewhere;
let stranger;
let paddock;
let strangePaddock;
let notice;

async function addPaddock(farmId, name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.paddock (id, property_id, name, geom)
     VALUES ($1, $2, $3, ST_GeomFromText('POLYGON((-51.72 -17.88,-51.71 -17.88,-51.71 -17.87,-51.72 -17.88))', 4674))`,
    [id, farmId, name]);
  return id;
}

/** Fato gravado pelo pipeline, como o do campo. */
async function record(who, eventType, payload, extra = {}) {
  const { status, body } = await call('/events/web', {
    token: who.token, body: { eventType, subjectId: payload.paddockId ?? farm, payload, ...extra },
  });
  assert.ok(status < 500, JSON.stringify(body));
  return body;
}

const accepted = async (...args) => {
  const verdict = await record(...args);
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  return verdict.eventId;
};

before(async () => {
  const org = await organization('Rotina A');
  farm = await property(org, 'Fazenda Um');
  second = await property(org, 'Fazenda Dois');
  worker = await person(org, 'Peão', ['OPER']);
  mate = await person(org, 'Colega', ['OPER']);
  boss = await person(org, 'Dona', ['ADMO', 'PROD']);
  auditor = await person(org, 'Auditor', ['AUDI']);
  driver = await person(org, 'Motorista', ['TRAN']);
  elsewhere = await person(org, 'De outra fazenda', ['PROD'], [second]);
  const other = await organization('Rotina B');
  const otherFarm = await property(other, 'Fazenda de Fora');
  stranger = await person(other, 'De fora', ['ADMO', 'PROD']);
  paddock = await addPaddock(farm, 'Pasto da Represa');
  strangePaddock = await addPaddock(otherFarm, 'Pasto de Fora');
  notice = await accepted(worker, 'FIELD_NOTICE', { kind: 'BROKEN_FENCE' });
});

after(() => db.end());

test('a mesma resposta mandada duas vezes vale uma', async () => {
  const id = uuidv7();
  const send = (who, body) => call(`/notices/${notice}/replies`, { token: who.token, body: { id, body } });
  assert.equal(ok(await send(boss, 'Já vou'), 201).id, id);
  assert.equal(ok(await send(boss, 'Já vou'), 201).id, id);
  assert.equal((await send(boss, 'Outra coisa')).status, 409);
  assert.equal((await send(worker, 'Já vou')).status, 409);
  const { talk } = ok(await call(`/notices/${notice}`, { token: worker.token }));
  assert.deepEqual(talk.map((one) => one.body), ['Já vou']);
});

test('lugar do aviso: só quem avisou manda, só a equipe da fazenda vê', async () => {
  const place = { lat: -17.88, lon: -51.72, accuracyM: 12 };
  const send = (who, body = place) => call(`/notices/${notice}/place`, { token: who.token, body });
  assert.equal((await send(mate)).status, 403);
  assert.equal((await send(auditor)).status, 403);
  for (const who of [elsewhere, stranger]) assert.equal((await send(who)).status, 404);
  assert.equal((await send(worker, { lat: 100, lon: 0 })).status, 400);
  ok(await send(worker));
  ok(await send(worker, { lat: 1, lon: 1 }));
  const seen = async (who) => ok(await call(`/notices/${notice}`, { token: who.token })).place;
  assert.deepEqual(await seen(mate), place);
  assert.deepEqual(await seen(boss), place);
  assert.equal(await seen(auditor), null);
  // Coordenada não vai para o evento, o histórico nem a auditoria.
  const { rows } = await db.query(
    `SELECT (SELECT row_to_json(e)::text FROM core.event e WHERE id = $1) ||
            coalesce((SELECT string_agg(row_to_json(a)::text, ' ') FROM core.audit_log a
                       WHERE a.organization_id = (SELECT organization_id FROM core.event WHERE id = $1)), '') AS text`,
    [notice]);
  assert.ok(!rows[0].text.includes('17.88'), rows[0].text);
});

test('contagem, ronda e chuva entram, são conferidas e aparecem', async () => {
  const count = await accepted(worker, 'PADDOCK_COUNT', { paddockId: paddock, counted: 38, expected: 40, result: 'MISSING' });
  await accepted(worker, 'PADDOCK_ROUND', { paddockId: paddock, water: 'BAD', trough: 'GOOD', fence: 'GOOD' });
  const day = (back) => new Date(Date.now() - back * 86_400_000).toISOString();
  await accepted(worker, 'RAIN_READING', { mm: 30 }, { occurredAt: day(1) });
  await accepted(worker, 'RAIN_READING', { mm: 8 });
  // O mesmo dia anotado de novo corrige.
  await accepted(boss, 'RAIN_READING', { mm: 12 });
  for (const [type, payload] of [
    ['PADDOCK_COUNT', { paddockId: paddock, counted: -1, result: 'OK' }],
    ['PADDOCK_COUNT', { paddockId: paddock, counted: 3, result: 'TALVEZ' }],
    ['PADDOCK_COUNT', { paddockId: paddock, counted: 14, expected: 12, result: 'MISSING' }],
    ['PADDOCK_COUNT', { paddockId: strangePaddock, counted: 3, result: 'OK' }],
    ['PADDOCK_ROUND', { paddockId: paddock, water: 'GOOD', trough: 'GOOD' }],
    ['RAIN_READING', { mm: 12.5 }],
    ['RAIN_READING', { mm: 900 }],
  ]) {
    assert.equal((await record(worker, type, payload)).code, 'ERR-EVT-DATA', JSON.stringify(payload));
  }
  const board = ok(await call('/field/rounds', { token: boss.token }));
  assert.deepEqual(board.counts.map((c) => [c.id, c.counted, c.expected, c.result, c.paddockName]),
    [[count, 38, 40, 'MISSING', 'Pasto da Represa']]);
  assert.deepEqual(board.rounds.map((r) => [r.waterOk, r.troughOk, r.fenceOk, r.recordedBy]), [[false, true, true, 'Peão']]);
  assert.deepEqual(board.rain.map((r) => r.mm), [12, 30]);
  // A leitura que ficou para trás aparece ao lado, sem somar.
  assert.deepEqual(board.rain.map((r) => r.earlier.map((item) => [item.mm, item.recordedBy])), [[[8, 'Peão']], []]);
  const empty = { counts: [], rounds: [], rain: [], supplies: [] };
  assert.deepEqual(ok(await call('/field/rounds', { token: stranger.token })), empty);
  assert.deepEqual(ok(await call('/field/rounds', { token: elsewhere.token })), empty);
  assert.equal((await call('/field/rounds', { token: driver.token })).status, 403);
  assert.equal((await call('/field/rounds', { token: boss.token, property: uuidv7() })).status, 403);
});

test('chamar o responsável: só quem responde por esta fazenda', async () => {
  const names = async (who) => ok(await call('/field/contacts', { token: who.token })).map((c) => c.name);
  assert.deepEqual(await names(worker), ['Dona']);
  assert.equal(ok(await call('/field/contacts', { token: worker.token }))[0].phone, '62900000000');
  assert.deepEqual(await names(stranger), []);
  assert.equal((await call('/field/contacts', { token: driver.token })).status, 403);
  assert.equal((await call('/field/contacts', { token: auditor.token })).status, 403);
});
