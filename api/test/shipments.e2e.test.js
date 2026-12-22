const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { nfe } = require('./helpers/nfe.js');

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

async function call(path, token, body, method) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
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
  await db.query("DELETE FROM core.organization_setting WHERE organization_id = $1 AND key LIKE 'shipment.%'", [ORG]);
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
  // Pasta em preparo ou descartada nunca viajou: não entra na conta.
  const list = (await call('/shipments', farm)).body.data.filter((s) => s.dispatchedAt);
  const total = stats.body.data.byStatus.reduce((sum, row) => sum + row.count, 0);
  assert.equal(total, list.length);
  assert.equal(stats.body.data.late, list.filter((s) => s.late).length);
  assert.equal(stats.body.data.byMonth.length, 12);
  assert.ok(stats.body.data.byCarrier.some((row) => row.name === 'Transportes das viagens'));
  assert.ok(stats.body.data.finishedTrips > 0);
  assert.equal((await call('/shipments/nao-e-id', farm)).status, 400);
  assert.equal((await call('/shipments')).status, 401);
});

// ---------------------------------------------------------------- pasta

async function open(fields = {}, token = farm) {
  const response = await call('/shipments/drafts', token, fields);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}
async function edit(id, fields, token = farm) {
  const response = await call(`/shipments/drafts/${id}`, token, fields, 'PATCH');
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
}
const discard = (id, token = farm) => call(`/shipments/drafts/${id}`, token, undefined, 'DELETE');
const done = (folder) => folder.steps.filter((step) => step.done).map((step) => step.key);
const step = (folder, key) => folder.steps.find((item) => item.key === key);
const setting = (key, value) => db.query(
  `INSERT INTO core.organization_setting (organization_id, key, value, updated_by)
   SELECT $1, $2, $3::jsonb, id FROM core.app_user WHERE email = 'joao@santarita.example'
   ON CONFLICT (organization_id, key) DO UPDATE SET value = EXCLUDED.value`, [ORG, key, JSON.stringify(value)]);

async function upload(token, bytes, params) {
  const response = await fetch(`${BASE}/v1/documents?${new URLSearchParams(params)}`, {
    method: 'POST', body: bytes,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
  });
  return { status: response.status, body: await response.json() };
}
async function attach(shipmentId, bytes, params) {
  const stored = await upload(farm, bytes, params);
  assert.equal(stored.status, 201, JSON.stringify(stored.body));
  const { id, sha256 } = stored.body.data;
  await ok(farm, 'DOCUMENT_ATTACHED', {
    subjectId: shipmentId,
    payload: { documentId: id, sha256, subjectType: 'SHIPMENT', subjectId: shipmentId },
  });
  return stored.body.data;
}
const load = (id, up, expected) => fact(farm, 'SHIPMENT_CHECKPOINT', id, {
  kind: 'LOADED', place: 'Curral', loadedCount: up.length, expectedCount: expected, animalIds: up,
});
const leave = (folder, extra = {}, token = farm) => record(token, 'SHIPMENT_DISPATCHED', {
  subjectId: folder.shipmentId,
  payload: {
    shipmentId: folder.shipmentId, animalIds: folder.animals.map((animal) => animal.animalId),
    purpose: folder.purpose, destinationPartnerId: folder.destinationPartnerId, ...extra,
  },
});
async function paper(id, token = farm) {
  const response = await fetch(`${BASE}/v1/shipments/${id}/folder.pdf`, { headers: { authorization: `Bearer ${token}` } });
  return { status: response.status, type: response.headers.get('content-type'), bytes: Buffer.from(await response.arrayBuffer()) };
}
const PDF = Buffer.from(`%PDF-1.4
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
trailer
<< >>
%%EOF`);

test('pasta: do primeiro animal à saída, com as etapas ficando verdes', async () => {
  const [one, two, three] = [await newAnimal(), await newAnimal(), await newAnimal()];
  const id = uuidv7();
  let folder = await open({ id });
  assert.equal(folder.shipmentId, id);
  assert.equal(folder.status, 'DRAFT');
  assert.equal(folder.purpose, null);
  assert.deepEqual(folder.steps.map((item) => item.key), ['ANIMALS', 'TRUCK', 'GTA', 'INVOICE', 'LOADED', 'DEPARTED']);
  assert.deepEqual(done(folder), []);
  assert.match(step(folder, 'DEPARTED').detail, /destino.*finalidade.*animais/);
  assert.equal((await open({ id })).shipmentId, id, 'repetir o pedido não abre outra');

  folder = await edit(id, { animalIds: [one, two, three], destinationPartnerId: partner, purpose: 'VENDA' });
  assert.deepEqual(done(folder), ['ANIMALS']);
  assert.equal(step(folder, 'ANIMALS').detail, '3 animais');
  folder = await edit(id, { vehicleId: vehicle, driverId: driver, carrierPartnerId: carrier, routeNote: 'estrada velha', expectedArrival: `${day(1)}T15:00:00.000Z` });
  assert.ok(folder.vehiclePlate.startsWith('TST'));
  assert.deepEqual(done(folder), ['ANIMALS', 'TRUCK']);

  const gtaNumber = number();
  await fact(farm, 'GTA_REGISTERED', id, { gtaNumber, gtaUf: 'GO', gtaSeries: 'B', validUntil: day(3), animalCount: 3 });
  const xml = await attach(id, Buffer.from(nfe({ number: 77, items: [{ unit: 'CAB', count: '3' }] })), { documentClass: 'INVOICE', title: 'Nota da venda' });
  assert.equal(xml.mimeType, 'application/xml');
  assert.equal(xml.extracted.headCount, 3);
  folder = await detail(id);
  assert.deepEqual(done(folder), ['ANIMALS', 'TRUCK', 'GTA', 'INVOICE']);
  assert.equal(step(folder, 'INVOICE').detail, 'Nota 77');
  assert.equal(step(folder, 'INVOICE').warning, null);

  // Antes de conferir não se imprime: papel feito cedo é papel refeito.
  const early = await paper(id);
  assert.equal(early.status, 409);
  assert.match(early.bytes.toString(), /confira o carregamento/);

  // Um ficou para trás: a etapa conta, e tirar ele da pasta não obriga a conferir de novo.
  await load(id, [one, two], 3);
  folder = await detail(id);
  assert.equal(step(folder, 'LOADED').done, false);
  assert.match(step(folder, 'LOADED').warning, /1 animal não subiu/);
  assert.equal(folder.animals.find((animal) => animal.animalId === three).loaded, false);
  assert.equal(folder.animals.find((animal) => animal.animalId === one).loaded, true);
  folder = await edit(id, { animalIds: [one, two] });
  assert.equal(step(folder, 'LOADED').done, true);
  assert.match(step(folder, 'GTA').warning, /A guia diz 3 e a carga tem 2/);
  assert.match(step(folder, 'INVOICE').warning, /A nota diz 3 e a carga tem 2/);

  // Mudou depois: a conferência cai, até conferir de novo.
  folder = await edit(id, { animalIds: [one, three] });
  assert.equal(step(folder, 'LOADED').done, false);
  assert.match(step(folder, 'LOADED').warning, /lista mudou/);
  folder = await edit(id, { animalIds: [one, two] });
  assert.equal(step(folder, 'LOADED').done, true, 'os mesmos que subiram');

  const printed = await paper(id);
  assert.equal(printed.status, 200);
  assert.equal(printed.type, 'application/pdf');
  assert.equal(printed.bytes.subarray(0, 5).toString(), '%PDF-');
  const inside = (await call(`/shipments/${id}/folder`, farm)).body.data;
  assert.equal(inside.files.length, 1);
  assert.equal(inside.files[0].included, false);
  assert.match(inside.files[0].reason, /DANFE/);

  assert.equal((await db.query(`SELECT count(*)::int AS n FROM read_model.animal_state
    WHERE animal_id = ANY($1::uuid[]) AND lifecycle_status = 'ACTIVE'`, [[one, two, three]])).rows[0].n, 3, 'ninguém saiu ainda');

  // O registro da saída não repete tudo: fica o que a pasta já tinha.
  const verdict = await leave(folder, { gtaNumber, gtaUf: 'GO' });
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  const trip = await detail(id);
  assert.equal(trip.status, 'DISPATCHED');
  assert.equal(trip.animals.length, 2);
  assert.equal(trip.driverName, 'Motorista das viagens');
  assert.equal(trip.carrierName, 'Transportes das viagens');
  assert.equal(trip.routeNote, 'estrada velha');
  assert.ok(trip.vehiclePlate.startsWith('TST'));
  assert.ok(trip.expectedArrival);
  assert.equal(trip.gta.validUntil, day(3), 'a validade da guia não se perde');
  assert.equal(trip.gta.series, 'B');
  assert.equal(done(trip).length, 6);
  assert.equal((await leave(folder)).code, 'ERR-MOV-006', 'não sai duas vezes');
  assert.equal((await call(`/shipments/drafts/${id}`, farm, { purpose: 'ABATE' }, 'PATCH')).status, 409);
  assert.equal((await discard(id)).status, 409);
  await fact(farm, 'SHIPMENT_RECEIVED', id, { readAnimalIds: [one, two] });
});

test('pasta: o destino do registro é o que vale, e troca de placa troca o caminhão', async () => {
  const folder = await open({
    animalIds: [await newAnimal()], purpose: 'MANEJO', destinationPropertyId: PROPERTY, vehicleId: vehicle,
  });
  const verdict = await leave(folder, { destinationPartnerId: partner, vehiclePlate: 'ABC1D23' });
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  const trip = await detail(folder.shipmentId);
  assert.equal(trip.destinationPropertyId, null);
  assert.equal(trip.destinationPartnerId, partner);
  assert.equal(trip.vehicleId, null);
  assert.equal(trip.vehiclePlate, 'ABC1D23');
});

test('pasta: campo ruim é recusado e campo nulo limpa', async () => {
  const folder = await open({ destinationPartnerId: partner, purpose: 'VENDA', vehiclePlate: 'ABC1234' });
  const id = folder.shipmentId;
  const refuses = async (fields, pattern) => {
    const response = await call(`/shipments/drafts/${id}`, farm, fields, 'PATCH');
    assert.equal(response.status, 400, JSON.stringify(fields));
    assert.match(JSON.stringify(response.body.message), pattern);
  };
  await refuses({ animalIds: [uuidv7()] }, /não está nesta fazenda/);
  await refuses({ purpose: 'PASSEIO' }, /finalidade/);
  await refuses({ destinationPropertyId: PROPERTY, destinationPartnerId: partner }, /um destino/);
  await refuses({ driverId: uuidv7() }, /motorista/);
  await refuses({ vehiclePlate: 'X' }, /placa/);
  await refuses({ expectedArrival: '0000-01-01' }, /previsão/);
  await refuses({ status: 'DISPATCHED' }, /status/);
  let next = await edit(id, { destinationPropertyId: PROPERTY });
  assert.equal(next.destinationPartnerId, null, 'um destino só');
  next = await edit(id, { destinationPropertyId: null, vehiclePlate: null });
  assert.equal(next.destinationPropertyId, null);
  assert.equal(next.vehiclePlate, null);
  assert.equal(next.purpose, 'VENDA');
  assert.equal((await call('/shipments/drafts', vet, {})).status, 403);
  assert.equal((await call(`/shipments/drafts/${id}`, vet, {}, 'PATCH')).status, 403);
  await discard(id);
});

test('pasta: avisa animal em outra pasta, que morreu ou que não vai para abate', async () => {
  const [shared, dead, sick] = [await newAnimal(), await newAnimal(), await newAnimal()];
  const other = await open({ animalIds: [shared] });
  let folder = await open({ animalIds: [shared, dead, sick], purpose: 'VENDA' });
  assert.equal(step(folder, 'ANIMALS').done, true, 'avisa, não bloqueia');
  assert.match(step(folder, 'ANIMALS').warning, /outra pasta/);
  assert.equal(folder.animals.find((animal) => animal.animalId === shared).inOtherFolder, true);

  await ok(vet, 'QUARANTINE', { animalId: sick, payload: { reason: 'suspeita' } });
  folder = await edit(folder.shipmentId, { purpose: 'ABATE' });
  assert.equal(step(folder, 'ANIMALS').done, false);
  assert.equal(folder.animals.find((animal) => animal.animalId === sick).problem, 'QUARANTINE');
  await ok(vet, 'DEATH', { animalId: dead, payload: { causeCategory: 'DISEASE' } });
  folder = await detail(folder.shipmentId);
  assert.equal(folder.animals.find((animal) => animal.animalId === dead).problem, 'GONE');
  // O morto não trava as outras mudanças da pasta.
  folder = await edit(folder.shipmentId, { routeNote: 'x', animalIds: [shared, dead] });
  folder = await edit(folder.shipmentId, { animalIds: [shared] });
  assert.equal(step(folder, 'ANIMALS').done, true);
  await discard(other.shipmentId);
  await discard(folder.shipmentId);
});

test('pasta descartada libera a guia e não mexe nos animais', async () => {
  const animal = await newAnimal();
  const guide = { gtaNumber: number(), gtaUf: 'GO' };
  const folder = await open({ animalIds: [animal], destinationPartnerId: partner, purpose: 'VENDA' });
  await fact(farm, 'GTA_REGISTERED', folder.shipmentId, guide);
  assert.equal((await call('/gta', farm)).body.data.guides.find((g) => g.shipmentId === folder.shipmentId).situation, 'PREPARING');
  assert.ok(!(await call('/gta', farm)).body.data.missing.some((s) => s.shipmentId === folder.shipmentId));
  const second = await open({ animalIds: [animal], destinationPartnerId: partner, purpose: 'VENDA' });
  const taken = { subjectId: second.shipmentId, payload: { shipmentId: second.shipmentId, ...guide } };
  assert.equal((await record(farm, 'GTA_REGISTERED', taken)).code, 'ERR-GTA-001');

  assert.equal((await discard(folder.shipmentId)).status, 200);
  const gone = await detail(folder.shipmentId);
  assert.equal(gone.status, 'CANCELLED');
  assert.match(gone.cancelReason, /descartada/);
  assert.equal(gone.dispatchedAt, null);
  await ok(farm, 'GTA_REGISTERED', taken);
  const { rows } = await db.query('SELECT lifecycle_status FROM read_model.animal_state WHERE animal_id = $1', [animal]);
  assert.equal(rows[0].lifecycle_status, 'ACTIVE');
  assert.equal((await leave(folder)).code, 'ERR-MOV-006', 'descartada não sai');
  assert.equal((await record(farm, 'GTA_REGISTERED', {
    subjectId: folder.shipmentId, payload: { shipmentId: folder.shipmentId, gtaNumber: number(), gtaUf: 'GO' },
  })).code, 'ERR-MOV-003');
  assert.equal((await paper(folder.shipmentId)).status, 409);
  // Embarque que não saiu não se cancela nem se recebe: descarta.
  assert.equal((await record(farm, 'SHIPMENT_CANCELLED', {
    subjectId: second.shipmentId, payload: { shipmentId: second.shipmentId, reason: 'x' },
  })).code, 'ERR-MOV-003');
  assert.equal((await record(farm, 'SHIPMENT_RECEIVED', {
    subjectId: second.shipmentId, payload: { shipmentId: second.shipmentId, readAnimalIds: [animal] },
  })).code, 'ERR-MOV-003');
  assert.equal((await record(farm, 'SHIPMENT_CHECKPOINT', {
    subjectId: second.shipmentId, payload: { shipmentId: second.shipmentId, kind: 'PASSED', place: 'Trevo' },
  })).code, 'ERR-MOV-003');
  await discard(second.shipmentId);
});

test('exigências: BLOCK diz o que falta e trava; WARN só avisa; embarque direto passa', async () => {
  await setting('shipment.requireGta', 'BLOCK');
  await setting('shipment.requireInvoice', 'BLOCK');
  await setting('shipment.requireLoaded', 'BLOCK');
  const [one, two] = [await newAnimal(), await newAnimal()];
  const folder = await open({ animalIds: [one, two], destinationPartnerId: partner, purpose: 'VENDA' });
  const id = folder.shipmentId;
  assert.ok(['GTA', 'INVOICE', 'LOADED'].every((key) => step(folder, key).required));
  let verdict = await leave(folder);
  assert.equal(verdict.code, 'ERR-MOV-009');
  assert.match(verdict.detail, /GTA.*nota fiscal.*carregamento/);

  await fact(farm, 'GTA_REGISTERED', id, { gtaNumber: number(), gtaUf: 'GO', validUntil: day(-1) });
  assert.match((await leave(folder)).detail, /GTA/, 'guia vencida não vale');
  await fact(farm, 'GTA_REGISTERED', id, { gtaNumber: number(), gtaUf: 'GO', validUntil: day(0) });
  await attach(id, PDF, { documentClass: 'INVOICE', title: 'Nota em papel' });
  verdict = await leave(folder);
  assert.equal(verdict.detail, 'Antes de sair, falta conferir o carregamento.');

  // Conferido com um grupo, não sai com outro.
  await load(id, [one, two], 2);
  assert.equal((await leave(folder, { animalIds: [one] })).code, 'ERR-MOV-009');
  assert.equal((await leave(folder)).status, 'ACCEPTED');

  await ok(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(), payload: { animalIds: [await newAnimal()], purpose: 'VENDA', destinationPartnerId: partner },
  });

  await setting('shipment.requireGta', 'WARN');
  await setting('shipment.requireInvoice', 'OFF');
  await setting('shipment.requireLoaded', 'WARN');
  const free = await open({ animalIds: [await newAnimal()], destinationPartnerId: partner, purpose: 'VENDA' });
  assert.equal(step(free, 'INVOICE').optional, true);
  assert.equal(step(free, 'GTA').required, false);
  assert.equal((await leave(free)).status, 'ACCEPTED');
});

test('conferência: a lista tem que bater, e só a contagem também vale', async () => {
  const [one, two] = [await newAnimal(), await newAnimal()];
  const folder = await open({ animalIds: [one, two] });
  const id = folder.shipmentId;
  const check = (payload) => record(farm, 'SHIPMENT_CHECKPOINT', {
    subjectId: id, payload: { shipmentId: id, kind: 'LOADED', place: 'Curral', expectedCount: 2, ...payload },
  });
  assert.equal((await check({ loadedCount: 2, animalIds: [one] })).code, 'ERR-EVT-DATA');
  assert.equal((await check({ loadedCount: 2, animalIds: [one, one] })).code, 'ERR-EVT-DATA');
  assert.equal((await check({ loadedCount: 1, animalIds: 'todos' })).code, 'ERR-EVT-DATA');
  assert.equal((await check({ loadedCount: 1, animalIds: [uuidv7()] })).code, 'ERR-MOV-010');
  assert.equal((await check({ loadedCount: 2 })).status, 'ACCEPTED');
  assert.equal(step(await detail(id), 'LOADED').done, true);
  assert.equal(step(await edit(id, { animalIds: [two, one] }), 'LOADED').done, true, 'a mesma lista não derruba');
  assert.equal(step(await edit(id, { animalIds: [one] }), 'LOADED').done, false, 'sem saber quem subiu, qualquer troca derruba');
  await discard(id);
});

test('XML da nota: lê o que está escrito, recusa o que não é nota', async () => {
  const good = await upload(farm, Buffer.from(nfe({ number: 501, person: true, series: 920, total: '98765.43' })), {
    documentClass: 'INVOICE', title: `NFe${'1'.repeat(44)}`, fileName: `${'1'.repeat(44)}-nfe.xml`,
  });
  assert.equal(good.status, 201, JSON.stringify(good.body));
  const stored = good.body.data;
  assert.equal(stored.title, 'Nota fiscal 501');
  assert.equal(stored.fileName, 'nota-fiscal-501.xml');
  assert.equal(stored.number, '501');
  assert.equal(stored.issuedOn, '2026-12-20');
  assert.equal(stored.extracted.totalValue, 98765.43);
  assert.ok(!/12345678909|98765432100|1{11}/.test(JSON.stringify(stored)), 'sem CPF de ninguém');
  const logged = await db.query('SELECT detail FROM core.audit_log WHERE target_id = $1', [stored.id]);
  assert.ok(!/98765|1{11}/.test(JSON.stringify(logged.rows)));
  const file = await fetch(`${BASE}/v1/documents/${stored.id}/content`, { headers: { authorization: `Bearer ${farm}` } });
  assert.match(file.headers.get('content-disposition'), /^attachment/);
  assert.equal(file.headers.get('content-type'), 'application/xml');

  const bad = async (text, params = {}) => (await upload(farm, Buffer.from(text), { documentClass: 'INVOICE', title: 'Nota', ...params }));
  assert.equal((await bad('<!DOCTYPE x [<!ENTITY a SYSTEM "file:///etc/passwd">]><NFe>&a;</NFe>')).status, 415);
  assert.equal((await bad('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><NFe>&a;</NFe>')).status, 400);
  assert.equal((await bad('<html></html>')).status, 400);
  assert.equal((await bad(nfe().slice(0, 300))).status, 400);
  assert.equal((await bad(nfe(), { documentClass: 'OTHER' })).status, 400);
});

test('papel: anexo que dá para juntar entra, o que não dá é dito na capa', async () => {
  const folder = await open({ animalIds: [await newAnimal()], destinationPartnerId: partner, purpose: 'VENDA' });
  const id = folder.shipmentId;
  await load(id, folder.animals.map((animal) => animal.animalId), 1);
  const first = await paper(id);
  // O próprio papel serve de guia em PDF: a segunda impressão traz a primeira dentro.
  const guide = await attach(id, first.bytes, { documentClass: 'GTA', title: 'Guia em PDF' });
  await fact(farm, 'GTA_REGISTERED', id, { gtaNumber: number(), gtaUf: 'GO', documentId: guide.id });
  await attach(id, first.bytes, { documentClass: 'GTA', title: 'Guia velha' });
  await attach(id, PDF, { documentClass: 'INVOICE', title: 'Nota estragada' });
  const { files, pages } = (await call(`/shipments/${id}/folder`, farm)).body.data;
  assert.deepEqual(files.map((file) => [file.title, file.included]), [
    ['Guia em PDF', true], ['Guia velha', false], ['Nota estragada', false]]);
  assert.equal(pages, 4, 'capa, relação e as duas folhas da guia');
  assert.match(files[1].reason, /trocada/);
  assert.equal((await paper(id, vet)).status, 200);
  await discard(id);
});
