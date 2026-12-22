const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Viagens e GTA: o que a API devolve e o que cada organização pode ver. */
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
const partner = uuidv7();
const carrier = uuidv7();
const vehicle = uuidv7();
const driver = uuidv7();
/** Duas organizações de fora: uma é destino de um embarque, a outra não tem nada com ele. */
const dest = { org: uuidv7(), property: uuidv7(), email: `destino-${stamp}@b.example` };
const stranger = { org: uuidv7(), property: uuidv7(), email: `estranho-${stamp}@c.example` };
let farm;
let vet;
let receiver;
let outsider;
/** Coordenada que a fazenda já tinha, para devolver no fim. */
let saved;

async function call(path, token, body) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).body.accessToken;
const record = async (token, eventType, fields) =>
  (await call('/events/web', token, { eventType, ...fields })).body;
async function ok(token, eventType, fields) {
  const verdict = await record(token, eventType, fields);
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
}
async function newAnimal() {
  const animalId = uuidv7();
  await ok(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  return animalId;
}
async function dispatch(animalIds, payload) {
  const shipmentId = uuidv7();
  await ok(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds, purpose: 'VENDA', ...payload },
  });
  return shipmentId;
}
const fact = (token, type, shipmentId, payload) =>
  ok(token, type, { subjectId: shipmentId, payload: { shipmentId, ...payload } });
const detail = async (shipmentId, token = farm) => {
  const response = await call(`/shipments/${shipmentId}`, token);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
};
const day = (offset) => new Date(Date.now() + offset * 86_400_000)
  .toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const number = () => String(randomInt(1e8, 9e8));

async function newOrg(other, name) {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`,
    [other.org, name]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, $3, 'Rio Verde', 'GO')`, [other.property, other.org, name]);
  const user = randomUUID();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa de fora', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [user, other.org, other.email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'PROD', now() - interval '1 day')`, [user, other.org]);
}

before(async () => {
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name, municipality, uf, lat, lon)
     VALUES ($1, $2, 'SLAUGHTERHOUSE', 'Frigorífico das viagens', 'Mineiros', 'GO', -17.56, -52.55),
            ($3, $2, 'CARRIER', 'Transportes das viagens', NULL, NULL, NULL, NULL)`,
    [partner, ORG, carrier]);
  await db.query(
    `INSERT INTO core.vehicle (id, organization_id, plate, kind, capacity_head)
     VALUES ($1, $2, $3, 'TRUCK', 20)`, [vehicle, ORG, `TST${String(stamp).slice(-4)}`]);
  await db.query(
    `INSERT INTO core.driver (id, organization_id, name, phone)
     VALUES ($1, $2, 'Motorista das viagens', '64 90000-0000')`, [driver, ORG]);
  await newOrg(dest, 'Fazenda Destino de teste');
  await newOrg(stranger, 'Fazenda Sem Relação');
  farm = await login('joao@santarita.example', 'campo-joao');
  vet = await login('carla@vet.example', 'campo-carla');
  receiver = await login(dest.email, 'campo-joao');
  outsider = await login(stranger.email, 'campo-joao');
});

after(async () => {
  if (saved) {
    await db.query('UPDATE core.property SET lat = $2, lon = $3 WHERE id = $1', [PROPERTY, saved.lat, saved.lon]);
  }
  await db.end();
});

test('parceiro: embarca, avisa, entrega com um faltando e o animal volta', async () => {
  const [gone, lost] = [await newAnimal(), await newAnimal()];
  const id = await dispatch([gone, lost], {
    destinationPartnerId: partner, carrierPartnerId: carrier, vehicleId: vehicle,
    driverId: driver, routeNote: 'pela estrada de terra',
    expectedArrival: `${day(-2)}T15:00:00.000Z`,
  });
  await fact(farm, 'SHIPMENT_CHECKPOINT', id, { kind: 'PASSED', place: 'Posto da BR', lat: -17.7, lon: -52.1 });
  await fact(farm, 'SHIPMENT_CHECKPOINT', id, { kind: 'STOPPED', place: 'Balança' });

  let trip = await detail(id);
  assert.equal(trip.destinationName, 'Frigorífico das viagens');
  assert.equal(trip.carrierName, 'Transportes das viagens');
  assert.equal(trip.driverName, 'Motorista das viagens');
  assert.equal(trip.driverPhone, '64 90000-0000');
  assert.equal(trip.routeNote, 'pela estrada de terra');
  assert.ok(trip.vehiclePlate.startsWith('TST'), 'placa vem do veículo');
  assert.equal(trip.late, true);
  assert.equal(trip.destinationLat, -17.56);
  assert.deepEqual(trip.checkpoints.map((c) => c.place), ['Posto da BR', 'Balança']);
  assert.equal(trip.checkpoints[0].lat, -17.7);
  assert.equal(trip.lastCheckpoint.place, 'Balança');

  const row = (await call('/shipments', farm)).body.data.find((s) => s.shipmentId === id);
  assert.equal(row.animalCount, 2);
  assert.equal(row.late, true);

  await fact(farm, 'SHIPMENT_RECEIVED', id, { readAnimalIds: [gone] });
  trip = await detail(id);
  assert.equal(trip.status, 'RECEIVED_WITH_DISCREPANCY');
  assert.equal(trip.late, false);
  assert.equal(trip.animals.find((a) => a.animalId === lost).discrepancy, 'MISSING');
  await ok(farm, 'PROPERTY_ENTRY', { animalId: lost, payload: { propertyId: PROPERTY, shipmentId: id } });
  assert.equal((await detail(id)).animals.find((a) => a.animalId === lost).lifecycleStatus, 'ACTIVE');
});

test('previsão para hoje ainda não é atraso', async () => {
  const id = await dispatch([await newAnimal()], {
    destinationPartnerId: partner, expectedArrival: `${day(0)}T03:00:00.000Z`,
  });
  assert.equal((await detail(id)).late, false);
});

test('cancelar guarda o motivo; veterinária não cancela', async () => {
  const id = await dispatch([await newAnimal()], {
    destinationPartnerId: partner, gtaNumber: number(), gtaUf: 'GO',
  });
  const attempt = await call('/events/web', vet, {
    eventType: 'SHIPMENT_CANCELLED', subjectId: id, payload: { shipmentId: id, reason: 'x' },
  });
  assert.equal(attempt.status, 403);
  await fact(farm, 'SHIPMENT_CANCELLED', id, { reason: 'caminhão quebrou' });
  const trip = await detail(id);
  assert.equal(trip.status, 'CANCELLED');
  assert.equal(trip.cancelReason, 'caminhão quebrou');
  assert.ok(trip.cancelledAt);
  assert.equal(trip.gta, null);
  const guide = (await call('/gta', farm)).body.data.guides.find((g) => g.shipmentId === id);
  assert.equal(guide.situation, 'CANCELLED');
});

test('GTA: sem guia, vencida, vencendo, valendo, quantidade diferente e substituição', async () => {
  const id = await dispatch([await newAnimal(), await newAnimal()], { destinationPartnerId: partner });
  const control = async () => (await call('/gta', farm)).body.data;
  const guides = async () => (await control()).guides.filter((g) => g.shipmentId === id);
  assert.equal((await control()).missing.find((s) => s.shipmentId === id).shipmentAnimals, 2);

  const gtaNumber = number();
  const guide = (fields) => fact(farm, 'GTA_REGISTERED', id, { gtaNumber, gtaUf: 'GO', ...fields });
  await guide({});
  assert.equal((await guides())[0].situation, 'NO_DATE');
  assert.ok(!(await control()).missing.some((s) => s.shipmentId === id));
  await guide({ validUntil: day(-1) });
  assert.equal((await guides())[0].situation, 'EXPIRED');
  await guide({ validUntil: day(2) });
  assert.equal((await guides())[0].situation, 'EXPIRING');
  await guide({ validUntil: day(3), issuedOn: day(-1), gtaSeries: 'A', animalCount: 3 });

  const all = await guides();
  assert.equal(all[0].situation, 'VALID');
  assert.equal(all[0].series, 'A');
  assert.equal(all[0].animalCount, 3);
  assert.equal(all[0].shipmentAnimals, 2);
  assert.equal(all.filter((g) => g.situation === 'REPLACED').length, 3);
  assert.deepEqual((await detail(id)).gta, {
    number: gtaNumber, series: 'A', uf: 'GO', issuedOn: day(-1), validUntil: day(3),
    animalCount: 3, documentId: null,
  });
});

test('outra organização: destino não vê motorista nem origem; estranho não vê nada', async () => {
  saved = (await db.query('SELECT lat, lon FROM core.property WHERE id = $1', [PROPERTY])).rows[0];
  await db.query('UPDATE core.property SET lat = -17.88, lon = -51.71 WHERE id = $1', [PROPERTY]);
  await db.query('UPDATE core.property SET lat = -17.79, lon = -50.92 WHERE id = $1', [dest.property]);
  const id = await dispatch([await newAnimal()], {
    destinationPropertyId: dest.property, driverId: driver, vehicleId: vehicle,
  });
  await fact(farm, 'SHIPMENT_CHECKPOINT', id, { kind: 'PASSED', place: 'Trevo', lat: -17.8, lon: -51.5 });

  const mine = await detail(id);
  assert.equal(mine.originLat, -17.88);
  assert.equal(mine.destinationLat, null, 'ponto da outra organização');

  const theirs = await detail(id, receiver);
  assert.equal(theirs.driverName, null);
  assert.equal(theirs.driverPhone, null);
  assert.equal(theirs.originLat, null);
  assert.equal(theirs.originLon, null);
  assert.equal(theirs.destinationLat, -17.79);
  assert.equal(theirs.checkpoints[0].place, 'Trevo');
  assert.equal(theirs.checkpoints[0].lat, null);
  assert.ok(!(await call('/gta', receiver)).body.data.missing.some((s) => s.shipmentId === id));

  assert.equal((await call(`/shipments/${id}`, outsider)).status, 404);
  assert.ok(!(await call('/shipments', outsider)).body.data.some((s) => s.shipmentId === id));
  const control = (await call('/gta', outsider)).body.data;
  assert.deepEqual(control, { guides: [], missing: [] });
  assert.equal((await call('/shipments/stats', outsider)).body.data.byDestination.length, 0);
});

test('resumo conta de verdade e id ruim é 400', async () => {
  const stats = await call('/shipments/stats', farm);
  assert.equal(stats.status, 200);
  const list = (await call('/shipments', farm)).body.data;
  const total = stats.body.data.byStatus.reduce((sum, row) => sum + row.count, 0);
  assert.equal(total, list.length);
  assert.equal(stats.body.data.late, list.filter((s) => s.late).length);
  assert.equal(stats.body.data.byMonth.length, 12);
  assert.ok(stats.body.data.byCarrier.some((row) => row.name === 'Transportes das viagens'));
  assert.ok(stats.body.data.finishedTrips > 0);
  assert.equal((await call('/shipments/nao-e-id', farm)).status, 400);
  assert.equal((await call('/shipments')).status, 401);
});
