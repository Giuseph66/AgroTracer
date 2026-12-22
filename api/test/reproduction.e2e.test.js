const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Reprodução: situação das fêmeas só a partir do que foi registrado. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const ORG = '22222222-2222-4222-8222-222222222222';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const other = { org: uuidv7(), property: uuidv7() };
let farm;
let stranger;

async function call(path, token, body) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.ok(response.status < 500, `${path}: ${response.status} ${text}`);
  return { status: response.status, body: JSON.parse(text), text };
}

const login = async (email, password = 'campo-joao') =>
  (await call('/auth/dev-login', null, { email, password, web: true })).body.accessToken;
const record = async (token, eventType, fields) =>
  (await call('/events/web', token, { eventType, ...fields })).body;
async function ok(token, eventType, fields) {
  const verdict = await record(token, eventType, fields);
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
  return verdict;
}
async function newAnimal(payload = {}) {
  const animalId = uuidv7();
  await ok(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload },
  });
  return animalId;
}
/** Pessoa nova, com os papéis pedidos, na organização dada. */
async function newUser(organizationId, roles) {
  const user = randomUUID();
  const email = `u-${Date.now()}-${randomInt(1e6)}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa de Teste', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [user, organizationId, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [user, organizationId, role]);
  }
  return login(email);
}
async function newOrganization() {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Outra organização de teste', 'PRODUCER')`, [other.org]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda de fora', 'Jataí', 'GO')`, [other.property, other.org]);
  return newUser(other.org, ['PROD', 'OPER', 'FRIG']);
}

let carrier;

const list = async (token) => (await call('/reproduction', token)).body.data;
const female = async (id) => (await list(farm)).find((item) => item.animalId === id);
const at = (day) => `${day}T12:00:00-03:00`;

before(async () => {
  farm = await login('joao@santarita.example');
  carrier = await newUser(ORG, ['TRAN']);
  stranger = await newOrganization();
});

after(() => db.end());

test('da cobertura ao parto, a situação segue o último registro', async () => {
  const id = await newAnimal();
  const bullTag = `B${randomInt(1e8)}`;
  const bull = await newAnimal({ sex: 'M', initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: bullTag }] });
  assert.equal((await female(id)).situation, 'NONE');
  assert.equal(await female(bull), undefined);

  await ok(farm, 'BREEDING', { animalId: id, occurredAt: at('2026-01-10'), payload: { sireAnimalId: bull } });
  let now = await female(id);
  assert.equal(now.situation, 'SERVED');
  assert.equal(now.suggestedCalving, '2026-10-20');
  assert.equal(now.history[0].sire, bullTag);

  await ok(farm, 'PREGNANCY_CHECK', { animalId: id, occurredAt: at('2026-03-10'), payload: { result: 'PREGNANT', expectedCalving: '2026-10-22' } });
  await ok(farm, 'PREGNANCY_CHECK', { animalId: id, occurredAt: at('2026-04-10'), payload: { result: 'UNCERTAIN' } });
  await ok(farm, 'PREGNANCY_CHECK', { animalId: id, occurredAt: at('2026-05-10'), payload: { result: 'PREGNANT' } });
  now = await female(id);
  assert.equal(now.situation, 'PREGNANT');
  assert.equal(now.expectedCalving, '2026-10-22');
  assert.equal(now.suggestedCalving, null);

  await ok(farm, 'CALVING', { animalId: id, occurredAt: at('2026-10-21'), payload: {} });
  now = await female(id);
  assert.equal(now.situation, 'CALVED');
  assert.equal(now.since, '2026-10-21');
  assert.equal(now.suggestedCalving, null);

  await ok(farm, 'INSEMINATION', { animalId: id, payload: { semenRef: 'Sêmen X' } });
  assert.equal((await female(id)).history[0].sire, 'Sêmen X');
});

test('entrada ruim é recusada, sem erro do servidor', async () => {
  const id = await newAnimal();
  assert.equal((await record(farm, 'BREEDING', { animalId: id, payload: {} })).code, 'ERR-EVT-DATA');
  assert.equal((await record(farm, 'PREGNANCY_CHECK', { animalId: id, payload: { result: 'PREGNANT', expectedCalving: 'logo' } })).code, 'ERR-EVT-DATA');
});

test('parto com chip repetido: corrige e registra, sem parto em dobro', async () => {
  const dam = await newAnimal();
  const chip = `982${randomInt(1e8, 9e8)}111`;
  await newAnimal({ initialIdentifiers: [{ type: 'RFID', rfidCode: chip }] });
  const ids = { calf: uuidv7(), calving: uuidv7() };
  const calving = () => ok(farm, 'CALVING', { eventId: ids.calving, animalId: dam, payload: {} });
  const calf = (rfidCode) => record(farm, 'REGISTER_ANIMAL', {
    animalId: ids.calf,
    payload: {
      speciesCode: 'BOVINE', sex: 'M', birthType: 'BORN_ON_PROPERTY', birthDate: '2026-12-20', damId: dam,
      initialIdentifiers: [{ type: 'RFID', rfidCode }],
    },
  });
  await calving();
  assert.equal((await calf(chip)).code, 'IDENTIFIER_TAKEN');
  await calving();
  assert.equal((await calf(`982${randomInt(1e8, 9e8)}222`)).status, 'ACCEPTED');
  await ok(farm, 'OFFSPRING_LINK', { animalId: ids.calf, payload: { damId: dam } });
  assert.equal((await female(dam)).history.filter((row) => row.type === 'CALVING').length, 1);
});

test('quem não tem papel não lê; outra organização não vê nem registra', async () => {
  const id = await newAnimal();
  assert.equal((await call('/reproduction', carrier)).status, 403);
  assert.equal((await call('/reproduction')).status, 401);
  assert.deepEqual(await list(stranger), []);
  assert.equal((await record(stranger, 'PREGNANCY_CHECK', { animalId: id, payload: { result: 'OPEN' } })).code, 'SUBJECT_UNKNOWN');
});
