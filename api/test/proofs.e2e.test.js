const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomInt } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** As provas de uma viagem, de um lote ou de um animal juntas, e quem enxerga o quê. */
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

const stamp = Date.now();
/** Uma organização recebe gado desta; a outra não tem nada com ela. */
const dest = { org: uuidv7(), property: uuidv7(), email: `destino-${stamp}@b.example` };
const stranger = { org: uuidv7(), property: uuidv7(), email: `estranho-${stamp}@c.example` };
const driverEmail = `motorista-${stamp}@a.example`;
const LOT = `Recria Ç/${stamp}`;
let farm;
let author;
let receiver;
let outsider;
let driver;
let sold;
let kept;
let trip;

async function call(path, token, body, headers) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: Buffer.isBuffer(body) ? body : body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).body.accessToken;

async function ok(token, eventType, fields) {
  const { body } = await call('/events/web', token, { eventType, ...fields });
  assert.equal(body.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(body)}`);
  return body.eventId;
}

const fact = (token, type, shipmentId, payload) =>
  ok(token, type, { subjectId: shipmentId, payload: { shipmentId, ...payload } });

async function newAnimal() {
  const animalId = uuidv7();
  await ok(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  return animalId;
}

async function person(org, email, roles) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa de fora', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
}

async function newOrg(other, name) {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, trade_name, org_type)
     VALUES ($1, $2, $2, 'PRODUCER')`, [other.org, name]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, $3, 'Rio Verde', 'GO')`, [other.property, other.org, name]);
  await person(other.org, other.email, ['PROD', 'OPER']);
}

const proofs = async (path, token = farm) => {
  const response = await call(`/anchors/subjects/${path}`, token);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
};

/** O envio à rede é assíncrono: espera a fila esvaziar. */
async function settled(path, token) {
  for (let tries = 0; tries < 200; tries += 1) {
    const data = await proofs(path, token);
    if (data.pending === 0) return data;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('a fila de envio não esvaziou');
}

const types = (data) => data.events.map((event) => event.eventType);

before(async () => {
  await newOrg(dest, 'Fazenda Destino das provas');
  await newOrg(stranger, 'Fazenda Sem Relação');
  await person(ORG, driverEmail, ['TRAN']);
  farm = await login('joao@santarita.example', 'campo-joao');
  receiver = await login(dest.email, 'campo-joao');
  outsider = await login(stranger.email, 'campo-joao');
  driver = await login(driverEmail, 'campo-joao');
  author = (await call('/auth/me', farm)).body.data.name;
  assert.ok(author);

  [sold, kept] = [await newAnimal(), await newAnimal()];
  await ok(farm, 'LINK_IDENTIFIER', { animalId: sold, payload: { visualTagNumber: `P${String(stamp).slice(-6)}` } });
  await ok(farm, 'WEIGHING', { animalId: sold, payload: { weightKg: 300 } });
  await ok(farm, 'LOT_CHANGE', { animalId: kept, payload: { toLot: LOT } });

  trip = uuidv7();
  await ok(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: trip,
    payload: { shipmentId: trip, animalIds: [sold], purpose: 'VENDA', destinationPropertyId: dest.property },
  });
  await fact(farm, 'SHIPMENT_CHECKPOINT', trip, { kind: 'PASSED', place: 'Posto da BR' });
  await fact(farm, 'GTA_REGISTERED', trip, { gtaNumber: String(randomInt(1e8, 9e8)), gtaUf: 'MT' });
  const uploaded = await call(
    '/documents?documentClass=OTHER&title=Contrato', farm,
    Buffer.from(`%PDF-1.4\n${stamp}\n%%EOF`), { 'content-type': 'application/octet-stream' });
  assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
  const { id, sha256, documentClass } = uploaded.body.data;
  await ok(farm, 'DOCUMENT_ATTACHED', {
    subjectId: trip,
    payload: { documentId: id, subjectType: 'SHIPMENT', subjectId: trip, documentClass, sha256 },
  });
});

after(() => db.end());

test('origem vê a viagem inteira; os animais entram só como contagem', async () => {
  const data = await settled(`shipments/${trip}`);
  assert.deepEqual(types(data), [
    'SHIPMENT_DISPATCHED', 'SHIPMENT_CHECKPOINT', 'GTA_REGISTERED', 'DOCUMENT_ATTACHED']);
  assert.equal(data.total, 4);
  assert.equal(data.confirmed, 4);
  assert.equal(data.failed, 0);
  assert.equal(data.subject.kind, 'SHIPMENT');
  assert.equal(data.animals.length, 1);
  assert.equal(data.animals[0].animalId, sold);
  assert.equal(data.animals[0].canOpen, true);
  assert.ok(data.animals[0].count >= 2);
  for (const event of data.events) {
    assert.match(event.payloadHash, /^[0-9a-f]{64}$/);
    assert.equal(event.recordedBy, author);
  }
  // Sem rede de verdade, nada se diz comprovado.
  if (process.env.FABRIC_MODE !== 'real') {
    assert.equal(data.simulated, 4);
    assert.equal(data.proven, 0);
    assert.ok(data.events.every((event) => event.simulated));
  }
});

test('o resumo da conta separa o que é só simulação', async () => {
  const { body } = await call('/anchors', farm);
  if (process.env.FABRIC_MODE !== 'real') {
    const confirmed = body.data.find((row) => row.status === 'CONFIRMED').count;
    // A base de laboratório pode guardar envios de quando houve rede de verdade: não são simulação.
    const { rows: [elsewhere] } = await db.query(
      `SELECT count(*)::int AS n FROM core.blockchain_anchor a JOIN core.event e ON e.id = a.subject_id
        WHERE e.organization_id = (SELECT organization_id FROM core.app_user WHERE email = 'joao@santarita.example')
          AND a.status = 'CONFIRMED'
          AND a.tx_id IS DISTINCT FROM encode(sha256(convert_to(a.subject_id::text || ':' || a.payload_hash, 'UTF8')), 'hex')`);
    assert.equal(body.network.simulated, confirmed - elsewhere.n);
    assert.equal(body.network.confirmed, 0);
    const recent = (await call('/anchors/recent?limit=5', farm)).body.data;
    assert.ok(recent.filter((row) => row.status === 'CONFIRMED').every((row) => row.simulated));
  }
});

test('destino de outra organização: sem o documento e sem nome de pessoa da origem', async () => {
  const data = await proofs(`shipments/${trip}`, receiver);
  assert.deepEqual(types(data), ['SHIPMENT_DISPATCHED', 'SHIPMENT_CHECKPOINT', 'GTA_REGISTERED']);
  assert.ok(!JSON.stringify(data).includes(author), 'o nome de quem registrou não sai da origem');
  // Em viagem o gado ainda não é dele: não há o que abrir.
  assert.equal(data.animals[0].canOpen, false);
  assert.equal(data.animals[0].count, null);
  const seen = await call(`/shipments/${trip}`, receiver);
  assert.equal(data.animals[0].visualTagNumber, seen.body.animals[0].visualTagNumber);
  assert.equal((await call(`/anchors/subjects/animals/${sold}`, receiver)).status, 404);

  const check = await call(`/anchors/subjects/shipments/${trip}/events/${data.events[0].eventId}`, receiver);
  assert.equal(check.status, 200, JSON.stringify(check.body));
  assert.equal(check.body.data.intact, true);

  const attached = (await proofs(`shipments/${trip}`)).events[3].eventId;
  assert.equal((await call(`/anchors/subjects/shipments/${trip}/events/${attached}`, receiver)).status, 404);
});

test('pasta em preparo e pasta descartada só aparecem para a origem', async () => {
  const [draft, dropped] = [uuidv7(), uuidv7()];
  await db.query(
    `INSERT INTO core.shipment (id, origin_property_id, destination_property_id, purpose, status)
     VALUES ($1, $3, $4, 'VENDA', 'DRAFT'), ($2, $3, $4, 'VENDA', 'CANCELLED')`,
    [draft, dropped, PROPERTY, dest.property]);
  for (const id of [draft, dropped]) {
    assert.equal((await proofs(`shipments/${id}`)).total, 0);
    assert.equal((await call(`/anchors/subjects/shipments/${id}`, receiver)).status, 404);
  }
});

test('motorista não vê provas; quem não tem nada com a viagem não a encontra', async () => {
  for (const path of [`shipments/${trip}`, `animals/${kept}`, `lots/${encodeURIComponent(LOT)}`]) {
    assert.equal((await call(`/anchors/subjects/${path}`, driver)).status, 403, path);
    assert.equal((await call(`/anchors/subjects/${path}`, outsider)).status, 404, path);
  }
});

test('lote: os registros de quem está nele, com nome de acento, espaço e barra', async () => {
  const data = await proofs(`lots/${encodeURIComponent(LOT)}`);
  assert.equal(data.subject.title, `Lote ${LOT}`);
  assert.deepEqual(types(data), ['REGISTER_ANIMAL', 'LOT_CHANGE']);
  assert.ok(data.events.every((event) => event.animalId === kept));
  assert.equal((await call('/anchors/subjects/lots/Sem%20lote', farm)).status, 404);
});

test('animal vendido: cada lado vê o que pode', async () => {
  await fact(receiver, 'SHIPMENT_RECEIVED', trip, { readAnimalIds: [sold] });
  await ok(receiver, 'WEIGHING', { animalId: sold, payload: { weightKg: 340 } });

  const seller = await proofs(`animals/${sold}`);
  // Quem vendeu segue vendo o que registrou; a pesagem do dono novo não entra.
  assert.equal(seller.events.filter((event) => event.eventType === 'WEIGHING').length, 1);
  assert.ok(seller.events.every((event) => event.recordedBy === author));

  const buyer = await proofs(`animals/${sold}`, receiver);
  assert.equal(buyer.events.filter((event) => event.eventType === 'WEIGHING').length, 2);
  assert.ok(!JSON.stringify(buyer).includes(author));
});

test('falha aparece como falha, e registro mexido não confere', async () => {
  const before = await settled(`animals/${kept}`);
  const [first] = before.events;
  await db.query(`UPDATE core.blockchain_anchor SET status = 'FAILED' WHERE subject_id = $1`, [first.eventId]);
  const after = await proofs(`animals/${kept}`);
  assert.equal(after.failed, 1);
  assert.equal(after.confirmed, before.total - 1);
  assert.equal(after.events[0].status, 'FAILED');

  const link = `/anchors/subjects/animals/${kept}/events/${first.eventId}`;
  assert.equal((await call(link, farm)).body.data.intact, true);
  assert.equal((await call(`/anchors/${first.eventId}/proof`, farm)).body.intact, true);
  await db.query(
    `UPDATE core.event_payload SET canonical_json = canonical_json || '{"sex":"M"}' WHERE event_id = $1`,
    [first.eventId]);
  assert.equal((await call(link, farm)).body.data.intact, false);
  assert.equal((await call(`/anchors/${first.eventId}/proof`, farm)).body.intact, false);
});

test('mais de 200 registros vêm em páginas e as contas valem para todos', async () => {
  const heavy = await newAnimal();
  for (let i = 0; i < 205; i += 1) {
    await ok(farm, 'WEIGHING', { animalId: heavy, payload: { weightKg: 300 + (i % 20) } });
  }
  const first = await settled(`animals/${heavy}`);
  const second = await proofs(`animals/${heavy}?page=2`);
  assert.equal(first.total, 206);
  assert.equal(first.confirmed, 206);
  assert.equal(first.events.length, 200);
  assert.equal(second.events.length, 6);
  assert.ok(!second.events.some((event) => first.events.some((seen) => seen.eventId === event.eventId)));
});
