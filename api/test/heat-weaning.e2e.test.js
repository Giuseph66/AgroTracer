require('reflect-metadata');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');
const { OperationsRepository } = require('../dist/events/operations.repository.js');

/** Cio, desmame e sal ou ração no cocho: aceite, recusa, isolamento, leitura e replay. */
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
  const email = `cria-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash, phone)
     VALUES ($1, $2, $3, $4::text, $4::text, $5, '62900000000')`,
    [id, org, name, email, hashPassword('campo-cria')]);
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
  const session = ok(await call('/auth/dev-login', { body: { email, password: 'campo-cria', web: true } }), 201);
  return { id, token: session.accessToken };
}

let farm;
let worker;
let boss;
let auditor;
let driver;
let stranger;
let paddock;
let strangePaddock;
let cow;
let bull;
let calf;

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
    token: who.token, body: { eventType, subjectId: payload.paddockId ?? extra.animalId ?? farm, payload, ...extra },
  });
  assert.ok(status < 500, JSON.stringify(body));
  return body;
}

const accepted = async (...args) => {
  const verdict = await record(...args);
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  return verdict.eventId;
};

async function animal(who, sex, birthDate) {
  const id = uuidv7();
  await accepted(who, 'REGISTER_ANIMAL',
    { sex, birthType: 'BORN_ON_PROPERTY', birthDate, speciesCode: 'BOVINE' }, { animalId: id });
  return id;
}

const monthsAgo = (months) => new Date(Date.now() - months * 30.44 * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  const org = await organization('Cria A');
  farm = await property(org, 'Fazenda Um');
  worker = await person(org, 'Peão', ['OPER']);
  boss = await person(org, 'Dona', ['ADMO', 'PROD']);
  auditor = await person(org, 'Auditor', ['AUDI']);
  driver = await person(org, 'Motorista', ['TRAN']);
  const other = await organization('Cria B');
  const otherFarm = await property(other, 'Fazenda de Fora');
  stranger = await person(other, 'De fora', ['ADMO', 'PROD']);
  paddock = await addPaddock(farm, 'Pasto do Curral');
  strangePaddock = await addPaddock(otherFarm, 'Pasto de Fora');
  cow = await animal(worker, 'F', monthsAgo(48));
  bull = await animal(worker, 'M', monthsAgo(48));
  calf = await animal(worker, 'M', monthsAgo(9));
});

after(() => db.end());

const female = async (who, id) => ok(await call('/reproduction', { token: who.token })).find((f) => f.animalId === id);

test('cio: só em fêmea ativa, e a cobertura depois não muda o que se viu', async () => {
  const heat = await accepted(worker, 'HEAT_OBSERVED', { sign: 'STANDING' }, { animalId: cow });
  const bare = await accepted(worker, 'HEAT_OBSERVED', {}, { animalId: cow });
  assert.equal((await female(boss, cow)).situation, 'NONE');
  const before = (await female(boss, cow)).heats;
  assert.deepEqual(before.map((h) => [h.eventId, h.sign, h.recordedBy]), [[bare, null, 'Peão'], [heat, 'STANDING', 'Peão']]);
  await accepted(boss, 'BREEDING', { sireAnimalId: bull }, { animalId: cow });
  const after = await female(boss, cow);
  assert.equal(after.situation, 'SERVED');
  assert.deepEqual(after.heats, before);

  assert.equal((await record(worker, 'HEAT_OBSERVED', {}, { animalId: bull })).code, 'ERR-REP-001');
  assert.equal((await record(worker, 'HEAT_OBSERVED', { sign: 'TALVEZ' }, { animalId: cow })).code, 'ERR-EVT-DATA');
  const gone = await animal(worker, 'F', monthsAgo(40));
  await db.query(`UPDATE read_model.animal_state SET lifecycle_status = 'IN_TRANSIT' WHERE animal_id = $1`, [gone]);
  assert.equal((await record(worker, 'HEAT_OBSERVED', {}, { animalId: gone })).code, 'ERR-REP-002');
  await db.query(`UPDATE read_model.animal_state SET lifecycle_status = 'DEAD' WHERE animal_id = $1`, [gone]);
  assert.equal((await record(worker, 'HEAT_OBSERVED', {}, { animalId: gone })).code, 'SUBJECT_CLOSED');
});

test('desmame: uma vez por animal, e a lista do rebanho passa a dizer a data', async () => {
  const listed = async () => ok(await call('/animals', { token: worker.token })).find((a) => a.animalId === calf);
  assert.equal((await listed()).weanedAt, null);
  await accepted(worker, 'WEANING', {}, { animalId: calf });
  await accepted(worker, 'PADDOCK_CHANGE', { paddockId: paddock }, { animalId: calf });
  await accepted(worker, 'WEIGHING', { weightKg: 210, weightSource: 'MANUAL' }, { animalId: calf });
  const after = await listed();
  assert.ok(after.weanedAt);
  assert.equal(after.paddockId, paddock);
  assert.equal(Number(after.lastWeightKg), 210);
  const again = await record(boss, 'WEANING', {}, { animalId: calf });
  assert.deepEqual([again.status, again.code], ['CONFLICT', 'ERR-MAN-002']);
});

test('sal ou ração: entra na ronda e não vira leitura de cocho', async () => {
  const id = await accepted(worker, 'SUPPLY_PLACED', { paddockId: paddock, product: 'SALT', sacks: 3 });
  for (const payload of [
    { paddockId: paddock, product: 'SALT', sacks: 0 },
    { paddockId: paddock, product: 'SALT', sacks: 1.5 },
    { paddockId: paddock, product: 'CAPIM', sacks: 2 },
    { paddockId: strangePaddock, product: 'FEED', sacks: 2 },
  ]) {
    assert.equal((await record(worker, 'SUPPLY_PLACED', payload)).code, 'ERR-EVT-DATA', JSON.stringify(payload));
  }
  const board = ok(await call('/field/rounds', { token: boss.token }));
  assert.deepEqual(board.supplies.map((s) => [s.id, s.product, s.sacks, s.paddockName]),
    [[id, 'SALT', 3, 'Pasto do Curral']]);
  const { rows } = await db.query(
    'SELECT count(*)::int AS n FROM read_model.trough_reading WHERE property_id = $1', [farm]);
  assert.equal(rows[0].n, 0);
});

test('outra organização não grava nem vê; motorista e auditor não registram', async () => {
  for (const type of ['HEAT_OBSERVED', 'WEANING']) {
    const verdict = await record(stranger, type, {}, { animalId: cow });
    assert.deepEqual([verdict.status, verdict.code], ['CONFLICT', 'SUBJECT_UNKNOWN'], type);
  }
  const theirs = await record(stranger, 'SUPPLY_PLACED', { paddockId: paddock, product: 'SALT', sacks: 1 });
  assert.equal(theirs.code, 'ERR-EVT-DATA');
  assert.deepEqual(ok(await call('/field/rounds', { token: stranger.token })).supplies, []);
  assert.deepEqual(ok(await call('/reproduction', { token: stranger.token })), []);
  for (const who of [auditor, driver]) {
    for (const [eventType, payload] of [
      ['HEAT_OBSERVED', {}], ['WEANING', {}], ['SUPPLY_PLACED', { paddockId: paddock, product: 'SALT', sacks: 1 }],
    ]) {
      const response = await call('/events/web', {
        token: who.token, body: { eventType, animalId: eventType === 'SUPPLY_PLACED' ? undefined : cow, payload },
      });
      assert.equal(response.status, 403, `${eventType} ${JSON.stringify(response.body)}`);
    }
  }
});

test('replay: as três projeções se refazem iguais a partir dos eventos', async () => {
  const tables = ['heat_observation', 'weaning', 'supply_placed'];
  const snapshot = async (client) => Promise.all(tables.map(async (table) => (await client.query(
    `SELECT t.* FROM read_model.${table} t JOIN core.event e ON e.id = t.event_id
      WHERE e.property_id = $1 ORDER BY t.event_id`, [farm])).rows));
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const before = await snapshot(client);
    assert.ok(before.every((rows) => rows.length > 0));
    const { rows: events } = await client.query(
      `SELECT e.id AS "eventId", e.event_type AS "eventType", e.animal_id AS "animalId",
              e.property_id AS "propertyId", e.occurred_at AS "occurredAt", p.canonical_json AS payload
         FROM core.event e JOIN core.event_payload p ON p.event_id = e.id
        WHERE e.property_id = $1 AND e.event_type IN ('HEAT_OBSERVED', 'WEANING', 'SUPPLY_PLACED')
        ORDER BY e.device_id, e.device_sequence`, [farm]);
    for (const table of tables) {
      await client.query(
        `DELETE FROM read_model.${table} WHERE event_id = ANY($1::uuid[])`, [events.map((e) => e.eventId)]);
    }
    const repo = new OperationsRepository(db);
    for (const event of events) {
      const payload = typeof event.payload === 'string' ? JSON.parse(event.payload) : event.payload;
      await repo.apply(client, { ...event, payload });
    }
    assert.deepEqual(await snapshot(client), before);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});
