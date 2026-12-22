const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Regras dos fatos da operação (Doc 22), pelo mesmo caminho que o site usa. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const ORG = '22222222-2222-4222-8222-222222222222';
const PROPERTY = '66666666-6666-4666-8666-666666666666';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

let farm;
let vet;
let plant;
const partner = uuidv7();
const unique = () => String(randomInt(1e9, 9e9));
const official = () => `076${String(randomInt(1e6, 9e6))}${String(randomInt(1e4, 9e4))}`;

async function call(path, token, body) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  assert.ok(response.status < 500, `${path}: ${response.status} ${JSON.stringify(json)}`);
  return json;
}

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).accessToken;
const record = (token, eventType, fields) => call('/events/web', token, { eventType, ...fields });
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
const inList = async (animalId) =>
  (await call('/animals', farm)).data.find((animal) => animal.animalId === animalId);
async function dispatch(animalIds, payload = {}) {
  const shipmentId = uuidv7();
  await ok(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds, destinationPartnerId: partner, purpose: 'ABATE', ...payload },
  });
  return shipmentId;
}

before(async () => {
  const email = `frig-${Date.now()}@planta.example`;
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name)
     VALUES ($1, $2, 'SLAUGHTERHOUSE', 'Frigorífico de teste')`, [partner, ORG]);
  const user = randomUUID();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Planta', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [user, ORG, email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'FRIG', now() - interval '1 day')`, [user, ORG]);
  farm = await login('joao@santarita.example', 'campo-joao');
  vet = await login('carla@vet.example', 'campo-carla');
  plant = await login(email, 'campo-joao');
});

after(() => db.end());

test('nascimento com mãe grava o vínculo (antes: 500 e fila do celular presa)', async () => {
  const dam = await newAnimal();
  const calf = await newAnimal({ birthType: 'BORN_ON_PROPERTY', damId: dam });
  await ok(farm, 'CALVING', { animalId: dam, payload: {} });
  await ok(farm, 'OFFSPRING_LINK', { animalId: calf, payload: { damId: dam } });
  assert.equal((await inList(calf)).damId, dam);

  const bull = await newAnimal({ sex: 'M' });
  const other = await newAnimal();
  assert.equal((await record(farm, 'OFFSPRING_LINK', {
    animalId: other, payload: { damId: bull },
  })).code, 'ERR-REP-001');
  assert.equal((await record(farm, 'PREGNANCY_CHECK', {
    animalId: bull, payload: { result: 'PREGNANT' },
  })).code, 'ERR-REP-001');
});

test('número oficial segue 076 + 12 e entra pela correção de cadastro', async () => {
  assert.equal((await record(farm, 'REGISTER_ANIMAL', {
    animalId: uuidv7(),
    payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', officialAnimalId: '12345' },
  })).code, 'ERR-IDF-002');

  const animalId = await newAnimal();
  const number = official();
  const correct = (correctedFields) => record(farm, 'CORRECT_REGISTRATION', {
    animalId, payload: { correctedFields, reason: 'conferido no documento' },
  });
  assert.equal((await correct({ officialAnimalId: number, breedCode: 'GIR' })).status, 'ACCEPTED');
  const animal = await inList(animalId);
  assert.equal(animal.officialAnimalId, number);
  assert.equal(animal.breedCode, 'GIR');
  assert.equal((await correct({ officialAnimalId: official() })).code, 'ERR-ANI-009');
  assert.equal((await correct({ apelido: 'Mimosa' })).code, 'ERR-EVT-DATA');
});

test('brinco de dupla frequência: um chip não serve a dois animais', async () => {
  const [low, high] = [`982${unique()}00`, `E280${unique()}`];
  const animalId = await newAnimal({ initialIdentifiers: [
    { type: 'RFID', rfidCode: low }, { type: 'RFID_SECONDARY', rfidCode: high },
  ] });
  const animal = await inList(animalId);
  assert.deepEqual([animal.rfidCode, animal.secondaryRfidCode], [low, high]);
  const other = await newAnimal();
  for (const payload of [{ rfidCode: high }, { secondaryRfidCode: low }]) {
    assert.equal((await record(farm, 'LINK_IDENTIFIER', { animalId: other, payload })).code, 'IDENTIFIER_TAKEN');
  }
});

test('embarque para parceiro: viagem, entrega, abate, carcaça e falta', async () => {
  const [gone, lost] = [await newAnimal(), await newAnimal()];
  const gta = { gtaNumber: unique(), gtaUf: 'MT' };
  const shipmentId = await dispatch([gone, lost], gta);
  assert.equal((await record(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: [await newAnimal()], destinationPartnerId: partner, purpose: 'ABATE', ...gta },
  })).code, 'ERR-GTA-001');
  await ok(farm, 'SHIPMENT_CHECKPOINT', {
    subjectId: shipmentId, payload: { shipmentId, kind: 'PASSED', place: 'Posto fiscal' },
  });
  // Ainda na estrada, o dono não abate.
  assert.equal((await record(farm, 'SLAUGHTER', { animalId: gone, payload: {} })).code, 'ERR-AUTH-403');
  await ok(farm, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [gone] },
  });
  assert.equal((await inList(gone)).lifecycleStatus, 'CLOSED');
  assert.equal((await record(farm, 'WEIGHING', {
    animalId: gone, payload: { weightKg: 400, weightSource: 'MANUAL' },
  })).code, 'SUBJECT_CLOSED');

  // O que não chegou volta para a origem.
  await ok(farm, 'PROPERTY_ENTRY', { animalId: lost, payload: { propertyId: PROPERTY, shipmentId } });
  assert.equal((await inList(lost)).lifecycleStatus, 'ACTIVE');

  assert.equal((await record(farm, 'CARCASS_CREATED', {
    animalId: gone, payload: { carcassWeightKg: 280 },
  })).code, 'ERR-FRI-001');
  await ok(farm, 'SLAUGHTER', { animalId: gone, payload: { slaughterDate: '2026-12-20' } });
  await ok(farm, 'CARCASS_CREATED', { animalId: gone, payload: { carcassWeightKg: 280 } });
  assert.equal((await record(farm, 'CARCASS_CREATED', {
    animalId: gone, payload: { carcassWeightKg: 280 },
  })).code, 'ERR-FRI-003');
});

test('cancelar o embarque devolve o gado e libera a guia', async () => {
  const animalId = await newAnimal();
  const gta = { gtaNumber: unique(), gtaUf: 'MT' };
  const shipmentId = await dispatch([animalId], gta);
  const cancel = () => record(farm, 'SHIPMENT_CANCELLED', {
    subjectId: shipmentId, payload: { shipmentId, reason: 'caminhão quebrou' },
  });
  assert.equal((await cancel()).status, 'ACCEPTED');
  assert.equal((await cancel()).code, 'ERR-MOV-003');
  assert.equal((await inList(animalId)).lifecycleStatus, 'ACTIVE');
  await dispatch([animalId], gta);
});

test('embarque recusa destino duplo e parceiro ou motorista fora do cadastro', async () => {
  const animalId = await newAnimal();
  const attempt = (payload) => record(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(), payload: { animalIds: [animalId], purpose: 'VENDA', ...payload },
  });
  assert.equal((await attempt({})).code, 'ERR-MOV-007');
  assert.equal((await attempt({
    destinationPartnerId: partner, destinationPropertyId: PROPERTY,
  })).code, 'ERR-MOV-007');
  assert.equal((await attempt({ destinationPartnerId: uuidv7() })).code, 'ERR-MOV-008');
  assert.equal((await attempt({ destinationPartnerId: partner, driverId: uuidv7() })).code, 'ERR-MOV-008');
});

test('exame: resultado depois da coleta, uma vez só; quarentena barra o abate', async () => {
  const animalId = await newAnimal();
  const exam = await ok(vet, 'EXAM', { animalId, payload: { examType: 'BRUCELLOSIS', result: 'PENDING' } });
  const result = (value) => record(vet, 'EXAM', {
    animalId, payload: { examType: 'BRUCELLOSIS', result: value, resultOf: exam.eventId },
  });
  assert.equal((await result('PENDING')).code, 'ERR-EVT-DATA');
  assert.equal((await result('POSITIVE')).status, 'ACCEPTED');
  assert.equal((await result('NEGATIVE')).code, 'ERR-SAN-005');
  await ok(vet, 'QUARANTINE', { animalId, payload: { reason: 'exame positivo' } });
  assert.equal((await record(vet, 'QUARANTINE', { animalId, payload: { reason: 'de novo' } })).code, 'ERR-SAN-004');
  assert.equal((await record(plant, 'SLAUGHTER', { animalId, payload: {} })).code, 'ERR-FRI-002');
});

test('planta: os cortes não pesam mais que as carcaças de origem', async () => {
  const animalId = await newAnimal();
  await ok(plant, 'SLAUGHTER', { animalId, payload: {} });
  await ok(plant, 'CARCASS_CREATED', { animalId, payload: { carcassWeightKg: 200 } });
  const { rows } = await db.query('SELECT id FROM read_model.carcass WHERE animal_id = $1', [animalId]);
  const cut = (outputWeightKg) => record(plant, 'CUT_LOT_CREATED', {
    subjectId: uuidv7(),
    payload: { cutName: 'Alcatra', outputWeightKg, packagingDate: '2026-12-21', carcassIds: [rows[0].id] },
  });
  assert.equal((await cut(150)).status, 'ACCEPTED');
  assert.equal((await cut(60)).code, 'ERR-POS-001');
  assert.equal((await cut(50)).status, 'ACCEPTED');
  // O produtor informa abate, mas não embala carne.
  assert.equal((await fetch(`${BASE}/v1/events/web`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${farm}` },
    body: JSON.stringify({ eventType: 'CUT_LOT_CREATED', subjectId: uuidv7(), payload: {} }),
  })).status, 403);
});

test('documento só se anexa com o arquivo guardado e o conteúdo certo', async () => {
  const animalId = await newAnimal();
  assert.equal((await record(farm, 'DOCUMENT_ATTACHED', {
    animalId,
    payload: { documentId: uuidv7(), subjectType: 'ANIMAL', subjectId: animalId, sha256: 'a'.repeat(64) },
  })).code, 'ERR-DOC-001');
});

test('laudo que chega depois da morte ainda entra; exame novo, não', async () => {
  const animalId = await newAnimal();
  const exam = await ok(vet, 'EXAM', { animalId, payload: { examType: 'BLOOD', result: 'PENDING' } });
  await ok(farm, 'DEATH', { animalId, payload: { causeCategory: 'DISEASE' } });
  await ok(vet, 'EXAM', {
    animalId, payload: { examType: 'BLOOD', result: 'NEGATIVE', resultOf: exam.eventId },
  });
  assert.equal((await record(vet, 'EXAM', {
    animalId, payload: { examType: 'BLOOD', result: 'PENDING' },
  })).code, 'SUBJECT_CLOSED');
});
