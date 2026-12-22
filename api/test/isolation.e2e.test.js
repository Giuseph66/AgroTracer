const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');

/** Uma organização não alcança o gado, o embarque nem os avisos de outra. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const PROPERTY_A = '66666666-6666-4666-8666-666666666666';

// Não existe rota para criar organização: a segunda nasce direto no banco de
// laboratório, com o dono do schema do compose.dev.yml.
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const other = { org: uuidv7(), property: uuidv7(), user: uuidv7(), email: `b-${Date.now()}@orgb.example` };
let a;
let b;

async function call(path, { token, body, method, headers } = {}) {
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

const login = async (email, password, extra) =>
  (await call('/auth/dev-login', { body: { email, password, ...extra } })).body;

const record = async (session, eventType, fields) =>
  (await call('/events/web', { token: session.accessToken, body: { eventType, ...fields } })).body;

async function newAnimal(session) {
  const animalId = uuidv7();
  const verdict = await record(session, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  return animalId;
}

const herdOf = async (session) =>
  (await call('/animals', { token: session.accessToken })).body.data;

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Organização B de teste', 'PRODUCER')`, [other.org]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda B', 'Jataí', 'GO')`, [other.property, other.org]);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa B', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`,
    [other.user, other.org, other.email]);
  for (const role of ['PROD', 'OPER']) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`,
      [other.user, other.org, role]);
  }
  a = await login('joao@santarita.example', 'campo-joao', { web: true });
  b = await login(other.email, 'campo-joao', { web: true });
});

after(() => db.end());

test('não se embarca nem se recebe gado de outra organização', async () => {
  const stolen = await newAnimal(a);
  const dispatched = await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: [stolen], destinationPropertyId: other.property, purpose: 'VENDA' },
  });
  assert.equal(dispatched.code, 'SUBJECT_UNKNOWN');

  // Excedente na chegada fica como divergência e não muda de dono.
  const mine = await newAnimal(b);
  const shipmentId = uuidv7();
  assert.equal((await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [mine], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).status, 'ACCEPTED');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [mine, stolen] },
  })).status, 'ACCEPTED');
  assert.ok((await herdOf(a)).some((animal) => animal.animalId === stolen));
  assert.ok(!(await herdOf(b)).some((animal) => animal.animalId === stolen));
});

test('o embarque de uma organização não é alterado por outra', async () => {
  const shipmentId = uuidv7();
  await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [await newAnimal(a)], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  });
  assert.equal((await record(b, 'GTA_REGISTERED', {
    subjectId: shipmentId, payload: { shipmentId, gtaNumber: '1', gtaUf: 'SP' },
  })).code, 'SUBJECT_UNKNOWN');
  assert.equal((await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [await newAnimal(b)], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).code, 'ERR-MOV-006');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [] },
  })).code, 'ERR-MOV-005');
});

test('animal que faltou na chegada tem como sair de "em viagem" (R16)', async () => {
  const [arrived, late] = [await newAnimal(a), await newAnimal(a)];
  const shipmentId = uuidv7();
  await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [arrived, late], destinationPropertyId: other.property, purpose: 'VENDA' },
  });
  const entry = { animalId: late, payload: { propertyId: other.property, shipmentId } };
  // Com a viagem aberta quem encerra é o recebimento.
  assert.notEqual((await record(b, 'PROPERTY_ENTRY', entry)).status, 'ACCEPTED');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [arrived] },
  })).status, 'ACCEPTED');

  const detail = async () => (await call(`/shipments/${shipmentId}`, { token: b.accessToken })).body;
  const missing = (await detail()).animals.find((animal) => animal.animalId === late);
  assert.equal(missing.discrepancy, 'MISSING');
  assert.equal(missing.lifecycleStatus, 'IN_TRANSIT');

  assert.equal((await record(b, 'PROPERTY_ENTRY', entry)).status, 'ACCEPTED');
  assert.ok((await herdOf(b)).some((animal) => animal.animalId === late));
  assert.ok(!(await herdOf(a)).some((animal) => animal.animalId === late));
});

test('planilha e dossiê saem em português e com acento', async () => {
  const animalId = await newAnimal(a);
  const file = async (path) => Buffer.from(await (await fetch(`${BASE}/v1${path}`, {
    headers: { authorization: `Bearer ${a.accessToken}` },
  })).arrayBuffer());
  const sheet = (await file('/reports/animals.csv')).toString('utf8');
  assert.ok(sheet.startsWith('\uFEFFBrinco;Chip;Número oficial;'));
  assert.ok(sheet.includes('Na fazenda'));
  const pdf = (await file(`/reports/animals/${animalId}.pdf`)).toString('latin1');
  assert.ok(pdf.includes('DOSSIÊ DO ANIMAL'));
  assert.ok(pdf.includes('Cadastro do animal'));
  assert.ok(!pdf.includes('REGISTER_ANIMAL'));
});

test('animal morto não embarca (R14)', async () => {
  const animalId = await newAnimal(a);
  assert.equal((await record(a, 'DEATH', {
    animalId, payload: { causeCategory: 'UNKNOWN' },
  })).status, 'ACCEPTED');
  assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: [animalId], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  })).code, 'SUBJECT_CLOSED');
});

test('a fila do aparelho cobra papel e aparelho identificado', async () => {
  const payload = { weightKg: 300, weightSource: 'MANUAL' };
  const now = new Date().toISOString();
  const event = (animalId, extra = {}) => ({
    eventId: uuidv7(), schemaVersion: '1.0', eventType: 'WEIGHING',
    subjectType: 'ANIMAL', subjectId: animalId ?? randomUUID(), animalId,
    occurredAt: now, recordedAt: now, organizationId: randomUUID(),
    actorId: randomUUID(), deviceId: randomUUID(), deviceSequence: 1,
    appVersion: '1.0.0', propertyId: PROPERTY_A, signature: 'sig-stub-dev',
    sourceSystem: 'MOBILE_OFFLINE', payload, payloadHash: payloadHash(payload), ...extra,
  });
  const animalId = await newAnimal(a);

  const semAparelho = await call('/events', { token: a.accessToken, body: event(animalId) });
  assert.equal(semAparelho.status, 403);
  assert.equal(semAparelho.body.code, 'ERR-DEV-001');

  const vet = await login('carla@vet.example', 'campo-carla', { installationId: randomUUID() });
  const semPapel = await call('/events', { token: vet.accessToken, body: event(animalId) });
  assert.equal(semPapel.body.code, 'ERR-AUTH-403');

  const phone = await login('joao@santarita.example', 'campo-joao', { installationId: randomUUID() });
  const semAnimal = await call('/events', { token: phone.accessToken, body: event(undefined) });
  assert.equal(semAnimal.body.code, 'ERR-EVT-DATA');
});

test('finalidade de embarque é lista fechada (R18)', async () => {
  // Texto livre passaria pela trava sanitária do abate.
  for (const purpose of ['SLAUGHTER', 'abate', undefined]) {
    assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
      subjectId: uuidv7(),
      payload: { animalIds: [await newAnimal(a)], destinationPropertyId: PROPERTY_A, purpose },
    })).code, 'ERR-EVT-DATA', String(purpose));
  }
});

test('dado que o banco recusa vira veredicto, nunca erro 500', async () => {
  const bad = await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: ['abc'], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  });
  assert.equal(bad.code, 'ERR-EVT-DATA');

  const animalId = await newAnimal(a);
  const link = (n) => record(a, 'LINK_IDENTIFIER', { animalId, payload: { visualTagNumber: `${n}` } });
  assert.equal((await link(1)).status, 'ACCEPTED');
  assert.equal((await link(2)).code, 'IDENTIFIER_TAKEN');

  for (const path of ['/events?from=2026-13-45', '/properties/xyz/paddocks/abc/animals']) {
    assert.equal((await call(path, { token: a.accessToken })).status, 400, path);
  }
  for (const path of ['/events?page=1e30', '/properties/search?q=a&q=b']) {
    assert.equal((await call(path, { token: a.accessToken })).status, 200, path);
  }
  assert.equal((await call('/animals', {
    token: a.accessToken, headers: { 'x-property-id': '-'.repeat(36) },
  })).status, 403);
});

test('correções simultâneas: só uma vale', async () => {
  const animalId = await newAnimal(a);
  const eventId = uuidv7();
  await record(a, 'WEIGHING', { eventId, animalId, payload: { weightKg: 400, weightSource: 'MANUAL' } });
  const verdicts = await Promise.all([410, 420, 430, 440].map((weightKg) => record(a, 'CORRECTED', {
    animalId, correctionOf: eventId,
    payload: { targetEventId: eventId, correctedFields: { weightKg }, reason: 'digitou errado' },
  })));
  assert.equal(verdicts.filter((verdict) => verdict.status === 'ACCEPTED').length, 1);
  assert.equal(verdicts.filter((verdict) => verdict.code === 'ERR-COR-002').length, 3);
});
