const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Abate, carcaça, lote de cortes e a página pública do QR. */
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

const SANTA_RITA = '66666666-6666-4666-8666-666666666666';
const partner = uuidv7();
const unique = () => String(randomInt(1e8, 9e8));
let plant;
let carrier;
const sold = {};

const overview = async (token) => (await call('/slaughter', token)).body.data;
const publicLot = (code) => call(`/public/cut-lots/${code}`);

before(async () => {
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name, phone)
     VALUES ($1, $2, 'SLAUGHTERHOUSE', 'Frigorífico do teste', '66999990000')`, [partner, ORG]);
  farm = await login('joao@santarita.example');
  plant = await newUser(ORG, ['FRIG']);
  carrier = await newUser(ORG, ['TRAN']);
  stranger = await newOrganization();

  sold.tag = `T${unique()}`;
  sold.chip = `982${unique()}000`;
  sold.official = `076${unique()}123`;
  sold.id = await newAnimal({
    breedCode: 'NELORE', birthDate: '2024-01-10', officialAnimalId: sold.official,
    initialIdentifiers: [
      { type: 'VISUAL', visualTagNumber: sold.tag }, { type: 'RFID', rfidCode: sold.chip },
    ],
  });
  await ok(farm, 'WEIGHING', { animalId: sold.id, payload: { weightKg: 500, weightSource: 'SCALE' } });
  const shipmentId = uuidv7();
  await ok(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds: [sold.id], destinationPartnerId: partner, purpose: 'ABATE' },
  });
  await ok(farm, 'SHIPMENT_RECEIVED', { subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [sold.id] } });
});

after(() => db.end());

test('entregue ao parceiro espera o abate; depois vira abatido, com carcaça e rendimento', async () => {
  const waiting = (await overview(farm)).waiting.find((a) => a.animalId === sold.id);
  assert.equal(waiting.partnerName, 'Frigorífico do teste');
  assert.equal(waiting.atPlant, false);

  await ok(farm, 'SLAUGHTER', { animalId: sold.id, payload: { slaughterDate: new Date().toISOString().slice(0, 10) } });
  const half = { animalId: sold.id, payload: { carcassWeightKg: 270, condemnedKg: 3 } };
  assert.equal((await record(farm, 'CARCASS_CREATED', half)).status, 'REJECTED', 'condenação sem motivo não entra');
  await ok(farm, 'CARCASS_CREATED', { animalId: sold.id, payload: { carcassWeightKg: 270, typification: 'A2', condemnedKg: 3.5, condemnationReason: 'contusão' } });
  const data = await overview(farm);
  assert.ok(!data.waiting.some((a) => a.animalId === sold.id));
  const killed = data.slaughtered.find((a) => a.animalId === sold.id);
  assert.equal(killed.carcassWeightKg, 270);
  assert.equal(killed.lastWeightKg, 500);
  assert.equal(killed.plantName, 'Frigorífico do teste');
  assert.equal(killed.condemnedKg, 3.5);
  sold.carcassId = killed.carcassId;
});

test('lote de cortes: balanço do grupo e página pública só com o que pode', async () => {
  const lotId = uuidv7();
  const cut = (outputWeightKg, subjectId) => record(plant, 'CUT_LOT_CREATED', {
    subjectId,
    payload: {
      cutName: 'Alcatra', outputWeightKg, packagingDate: '2026-12-21', expiryDate: '2027-01-20',
      carcassIds: [sold.carcassId],
    },
  });
  assert.equal((await cut(100, lotId)).status, 'ACCEPTED');
  assert.equal((await cut(500, uuidv7())).code, 'ERR-POS-001');
  const data = await overview(plant);
  const carcass = data.carcasses.find((c) => c.id === sold.carcassId);
  assert.equal(carcass.groupInputKg - carcass.groupOutputKg, 170);
  const lot = data.cutLots.find((l) => l.lotId === lotId);
  assert.match(lot.publicCode, /^[2-9A-HJ-NP-Z]{16}$/);

  const page = await publicLot(lot.publicCode);
  assert.equal(page.status, 200);
  assert.deepEqual(Object.keys(page.body.data).sort(), [
    'ageMonths', 'animalCount', 'breeds', 'cutName', 'expiryDate', 'origins',
    'packagingDate', 'plantName', 'proof',
  ]);
  assert.equal(page.body.data.animalCount, 1);
  assert.deepEqual(page.body.data.breeds, ['NELORE']);
  assert.equal(page.body.data.origins.length, 1);
  assert.equal(page.body.data.proof, 'NONE');
  assert.doesNotMatch(page.text, /[0-9a-f]{8}-[0-9a-f]{4}-/i);
  for (const secret of [sold.tag, sold.chip, sold.official, '66999990000', 'João', 'Pessoa de Teste', 'Frigorífico do teste']) {
    assert.ok(!page.text.includes(secret), secret);
  }
  const confirm = (tx) => db.query(
    `UPDATE core.blockchain_anchor SET status = 'CONFIRMED', tx_id = ${tx} WHERE subject_id IN
       (SELECT id FROM core.event WHERE animal_id = $1 OR subject_id = $2)`, [sold.id, lotId]);
  // Envio simulado não é prova: quem compra a carne não pode ler que foi conferido.
  await confirm("encode(sha256(convert_to(subject_id::text || ':' || payload_hash, 'UTF8')), 'hex')");
  assert.equal((await publicLot(lot.publicCode)).body.data.proof, 'NONE');
  // Com todas as âncoras confirmadas, a página diz que foi tudo conferido.
  await confirm("encode(sha256(convert_to('rede' || subject_id::text, 'UTF8')), 'hex')");
  assert.equal((await publicLot(lot.publicCode.toLowerCase())).body.data.proof, 'ALL');
  // A conta de laboratório fica para a próxima rodada: volta ao que a rede simulada grava.
  await confirm("encode(sha256(convert_to(subject_id::text || ':' || payload_hash, 'UTF8')), 'hex')");
});

test('código inexistente ou torto é 404, nunca 500', async () => {
  for (const code of ['AAAAAAAAAAAAAAAA', 'abc', '%00', "'%20OR%201=1", 'A'.repeat(90)]) {
    assert.equal((await publicLot(code)).status, 404, code);
  }
});

test('quem não tem papel não lê; outra organização não vê nem mexe', async () => {
  assert.equal((await call('/slaughter', carrier)).status, 403);
  assert.equal((await call('/slaughter')).status, 401);
  const theirs = await overview(stranger);
  assert.deepEqual(theirs, { waiting: [], slaughtered: [], carcasses: [], cutLots: [] });
  assert.equal((await record(stranger, 'CARCASS_CREATED', {
    animalId: sold.id, payload: { carcassWeightKg: 200 },
  })).code, 'SUBJECT_UNKNOWN');
  assert.equal((await record(stranger, 'CUT_LOT_CREATED', {
    subjectId: uuidv7(),
    payload: { cutName: 'Picanha', outputWeightKg: 1, packagingDate: '2026-12-21', carcassIds: [sold.carcassId] },
  })).code, 'ERR-POS-002');
});

test('planta vê o gado que chegou nela e pode abater', async () => {
  const boaVista = (await db.query(
    `SELECT id FROM core.property WHERE organization_id = $1 AND id <> $2 LIMIT 1`, [ORG, SANTA_RITA])).rows[0]?.id
    ?? (await db.query(
      `INSERT INTO core.property (id, organization_id, name) VALUES ($1, $2, 'Fazenda de saída') RETURNING id`,
      [uuidv7(), ORG])).rows[0].id;
  const animalId = uuidv7();
  const shipmentId = uuidv7();
  const send = async (property, eventType, fields) => {
    const response = await fetch(`${BASE}/v1/events/web`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${farm}`, 'x-property-id': property },
      body: JSON.stringify({ eventType, ...fields }),
    });
    const verdict = await response.json();
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  };
  await send(boaVista, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED' } });
  await send(boaVista, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds: [animalId], destinationPropertyId: SANTA_RITA, purpose: 'ABATE' },
  });
  await send(SANTA_RITA, 'SHIPMENT_RECEIVED', { subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [animalId] } });

  const here = (await overview(plant)).waiting.find((a) => a.animalId === animalId);
  assert.equal(here.atPlant, true);
  assert.equal(here.partnerName, null);
  assert.ok(!(await overview(farm)).waiting.some((a) => a.animalId === animalId));
  await ok(plant, 'SLAUGHTER', { animalId, payload: {} });
  assert.ok((await overview(plant)).slaughtered.some((a) => a.animalId === animalId));
});

test('vendido e abatido depois: o dia informado vale nas duas telas, com o frigorífico certo', async () => {
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  const buyer = uuidv7();
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name) VALUES ($1, $2, 'SLAUGHTERHOUSE', 'Comprador do teste')`, [buyer, ORG]);
  const animalId = await newAnimal();
  const shipmentId = uuidv7();
  await ok(farm, 'SHIPMENT_DISPATCHED', { subjectId: shipmentId, occurredAt: ago(6),
    payload: { animalIds: [animalId], destinationPartnerId: buyer, purpose: 'VENDA' } });
  await ok(farm, 'SHIPMENT_RECEIVED', { subjectId: shipmentId, occurredAt: ago(5), payload: { shipmentId, readAnimalIds: [animalId] } });
  const day = ago(3).slice(0, 10);
  await ok(farm, 'SLAUGHTER', { animalId, payload: { slaughterDate: day } });

  const killed = (await overview(farm)).slaughtered.find((a) => a.animalId === animalId);
  assert.deepEqual([killed.slaughterDate, killed.plantName], [day, 'Comprador do teste']);
  const history = (await call(`/registry/partners/${buyer}/history`, farm)).body.data;
  assert.deepEqual(history.slaughters.map((s) => [s.day, s.heads]), [[day, 1]]);
});
