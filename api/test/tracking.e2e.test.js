const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');
const { TrackingService } = require('../dist/tracking/tracking.service.js');

/** O celular do motorista manda onde está; só a fazenda de origem e ele leem. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const PROPERTY = '66666666-6666-4666-8666-666666666666';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, support } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(support ? { 'x-support-session': support } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data ?? response.body;
};

const login = async (email, password = 'campo-joao') => {
  const response = await call('/auth/dev-login', { body: { email, password, web: true } });
  return ok(response, 201).accessToken;
};

const record = async (token, eventType, fields) => {
  const { body } = await call('/events/web', { token, body: { eventType, ...fields } });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
};

async function newAnimal() {
  const animalId = uuidv7();
  await record(boss, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } });
  return animalId;
}

let org;
let boss;

/** Pessoa da organização dada, com a senha do laboratório. */
async function person(organization, roles, farms = []) {
  const id = uuidv7();
  const email = `rastreio-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Pessoa do teste', $3::text, $3::text, $4)`,
    [id, organization, email, hashPassword('campo-joao')]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
       VALUES ($1, $2, $3, now() - interval '1 day')`, [id, organization, role]);
  }
  for (const farm of farms) {
    await db.query(
      'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
      [id, organization, farm]);
  }
  return login(email);
}

async function newProperty(organization, name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, $3, 'Jataí', 'GO')`, [id, organization, name]);
  return id;
}

/** Motorista cadastrado, com acesso dado e o aparelho já dentro. */
async function newDriver(name) {
  const driver = ok(await call('/registry/drivers', { token: boss, body: { name, phone: '(64) 99999-0000' } }), 201);
  const access = ok(await call(`/registry/drivers/${driver.id}/access`, { token: boss, method: 'POST' }), 201);
  const paired = ok(await call('/auth/pair', { body: { code: access.code, installationId: randomUUID() } }));
  return { id: driver.id, userId: access.userId, code: access.code, token: paired.accessToken };
}

async function dispatch(driverId, destinationPropertyId) {
  const id = uuidv7();
  await record(boss, 'SHIPMENT_DISPATCHED', {
    subjectId: id, occurredAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    payload: { animalIds: [await newAnimal()], destinationPropertyId, driverId, purpose: 'VENDA' },
  });
  return id;
}

/** Um ponto por minuto, andando para leste a uns 60 km/h; `ago` em minutos. */
const point = (ago, extra = {}) => ({
  lat: -17.9, lon: -51.7 + (100 - ago) * 0.0095,
  recordedAt: new Date(Date.now() - ago * 60_000).toISOString(),
  accuracyM: 8, speedKmh: 60, ...extra,
});
const send = (driver, trip, points) => call(`/shipments/${trip}/positions`, { token: driver.token, body: { points } });
const track = (token, trip, query = '') => call(`/shipments/${trip}/track${query}`, { token });
const live = async (token) => ok(await call('/tracking/live', { token }));

let destination;
let secondFarm;
let receiver;
let restricted;
let driver;
let other;
let trip;

before(async () => {
  boss = await login('joao@santarita.example');
  org = ok(await call('/auth/me', { token: boss })).organizationId;
  const stranger = uuidv7();
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, 'Destino do rastreio', 'PRODUCER')`, [stranger]);
  destination = await newProperty(stranger, `Fazenda de Destino ${stamp}`);
  receiver = await person(stranger, ['PROD', 'OPER']);
  secondFarm = await newProperty(org, `Segunda Fazenda ${stamp}`);
  restricted = await person(org, ['PROD'], [secondFarm]);
  driver = await newDriver('Motorista do rastreio');
  other = await newDriver('Outro motorista');
  trip = await dispatch(driver.id, destination);
});

after(() => db.end());

test('acesso: cria a pessoa uma vez só e cada código novo cancela o anterior', async () => {
  const drivers = ok(await call('/registry/drivers', { token: boss }));
  assert.equal(drivers.find((row) => row.id === driver.id).userId, driver.userId);
  const people = ok(await call('/admin/users', { token: boss }));
  const created = people.find((row) => row.id === driver.userId);
  assert.deepEqual(created.roles, ['TRAN']);
  assert.equal(created.phone, '64999990000');

  const path = `/registry/drivers/${driver.id}/access`;
  const first = ok(await call(path, { token: boss, method: 'POST' }), 201);
  const second = ok(await call(path, { token: boss, method: 'POST' }), 201);
  assert.equal(first.userId, driver.userId);
  assert.match(second.code, /^\d{8}$/);
  assert.equal((await call('/auth/pair', { body: { code: first.code, installationId: randomUUID() } })).status, 401);

  const vet = await login('carla@vet.example', 'campo-carla');
  assert.equal((await call(path, { token: vet, method: 'POST' })).status, 403);
  assert.equal((await call(path, { token: receiver, method: 'POST' })).status, 403);
});

test('acesso: dois cliques ao mesmo tempo criam uma pessoa só', async () => {
  const row = ok(await call('/registry/drivers', { token: boss, body: { name: 'Clique duplo' } }), 201);
  const count = async () => (await db.query('SELECT count(*)::int AS n FROM core.app_user WHERE organization_id = $1', [org])).rows[0].n;
  const before = await count();
  const both = await Promise.all([1, 2].map(() => call(`/registry/drivers/${row.id}/access`, { token: boss, method: 'POST' })));
  assert.equal(ok(both[0], 201).userId, ok(both[1], 201).userId);
  assert.equal(await count(), before + 1);
});

test('acesso: o suporte não dá acesso e não sobra pessoa criada', async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  const admin = await person(rows[0].id, ['ADMP']);
  await db.query('UPDATE core.organization SET support_allowed = true WHERE id = $1', [org]);
  const support = ok(await call(`/platform/clients/${org}/support`, { token: admin, body: { reason: 'teste do rastreio' } }), 201).id;
  const row = ok(await call('/registry/drivers', { token: boss, body: { name: 'Sem acesso ainda' } }), 201);
  const count = async () => (await db.query('SELECT count(*)::int AS n FROM core.app_user WHERE organization_id = $1', [org])).rows[0].n;
  const before = await count();
  assert.equal((await call(`/registry/drivers/${row.id}/access`, { token: admin, support, method: 'POST' })).status, 403);
  assert.equal(await count(), before);
  ok(await call(`/platform/support/${support}/end`, { token: admin, method: 'POST' }));
});

test('o motorista vê o próprio cadastro, o ritmo de envio e as viagens', async () => {
  const me = ok(await call('/driver/me', { token: driver.token }));
  assert.equal(me.driver.name, 'Motorista do rastreio');
  assert.deepEqual(me.tracking, { enabled: true, intervalSeconds: 30 });
  assert.deepEqual(me.trips.map((row) => row.shipmentId), [trip]);
  assert.deepEqual(me.stats, { trips: 1, open: 1 });
  assert.deepEqual(ok(await call('/driver/me', { token: other.token })).trips, []);
  const vet = await login('carla@vet.example', 'campo-carla');
  assert.equal((await call('/driver/me', { token: vet })).status, 403);
});

test('posição: repetida não duplica; do futuro, de antes da saída e torta é ignorada', async () => {
  const points = [point(20), point(19), point(18, { speedKmh: -1, accuracyM: -1 })];
  assert.deepEqual(ok(await send(driver, trip, points)), { saved: 3, tripOpen: true });
  assert.deepEqual(ok(await send(driver, trip, points)), { saved: 0, tripOpen: true });
  const junk = [point(-10), point(300), point(10, { lat: 200 }), point(10, { recordedAt: 'ontem' }),
    point(10, { lat: 0, lon: 0 }), null, 'x'];
  assert.deepEqual(ok(await send(driver, trip, junk)), { saved: 0, tripOpen: true });
  assert.equal((await send(driver, trip, Array.from({ length: 501 }, () => point(1)))).status, 400);
});

test('posição: só o motorista da viagem manda', async () => {
  assert.equal((await send(other, trip, [point(1)])).status, 404);
  assert.equal((await send({ token: boss }, trip, [point(1)])).status, 403);
  // Ter também o papel Transportador não faz de ninguém o motorista desta viagem.
  const manager = await person(org, ['PROD', 'TRAN']);
  assert.equal((await send({ token: manager }, trip, [point(1)])).status, 404);
  assert.equal((await send({ token: receiver }, trip, [point(1)])).status, 403);
});

test('trajeto: salto impossível fica guardado, mas fora da linha e da distância', async () => {
  ok(await send(driver, trip, [point(3), point(2.5, { lat: -10, lon: -40 }), point(2), point(1)]));
  const data = ok(await track(boss, trip));
  assert.equal(data.points.length, 6);
  assert.ok(data.points.every((fix) => fix.lat === -17.9));
  assert.ok(data.distanceKm > 17 && data.distanceKm < 22, `distância ${data.distanceKm}`);
  assert.equal(data.live, true);
  assert.equal(data.last.lat, -17.9);
  assert.ok(data.last.receivedAt);
  const stored = await db.query('SELECT count(*)::int AS n FROM core.shipment_position WHERE shipment_id = $1', [trip]);
  assert.equal(stored.rows[0].n, 7);
});

test('trajeto: o que ficou sem internet aparece para quem já estava olhando', async () => {
  await db.query(`UPDATE core.shipment_position SET received_at = now() - interval '1 hour' WHERE shipment_id = $1`, [trip]);
  const { cursor } = ok(await track(boss, trip));
  const since = `?since=${encodeURIComponent(new Date(new Date(cursor).getTime() + 60_000).toISOString())}`;
  assert.equal(ok(await track(boss, trip, since)).points.length, 0);
  ok(await send(driver, trip, [point(40), point(39)]));
  const late = ok(await track(boss, trip, since));
  assert.equal(late.points.length, 2);
  assert.ok(new Date(late.points[0].recordedAt) < new Date(late.last.recordedAt));
  assert.equal((await track(boss, trip, '?since=agora')).status, 400);
});

test('trajeto: destino, outra organização, outra fazenda, outro motorista e chave não leem', async () => {
  ok(await track(driver.token, trip));
  assert.equal((await track(other.token, trip)).status, 404);
  assert.equal((await track(receiver, trip)).status, 404);
  assert.equal((await track(restricted, trip)).status, 404);
  const { key } = ok(await call('/organization/api-keys', { token: boss, body: { name: `rastreio ${stamp}` } }), 201);
  assert.equal((await track(key, trip)).status, 403);
  assert.equal((await call('/tracking/live', { token: key })).status, 403);

  // Viagem entre fazendas da mesma organização: quem só alcança o destino não acompanha a origem.
  const inner = await dispatch(other.id, secondFarm);
  assert.equal((await track(restricted, inner)).status, 404);
});

test('viagens abertas: último ponto de cada uma, respeitando quem olha', async () => {
  const mine = (data) => data.trips.find((row) => row.shipmentId === trip);
  const owner = await live(boss);
  assert.equal(owner.enabled, true);
  assert.equal(mine(owner).watch, true);
  assert.equal(mine(owner).driver, 'ACCESS');
  assert.equal(mine(owner).live, true);
  assert.equal(mine(owner).last.lat, -17.9);
  const there = mine(await live(receiver));
  assert.deepEqual([there.watch, there.driver, there.last], [false, null, null]);
  assert.deepEqual((await live(driver.token)).trips.map((row) => row.shipmentId), [trip]);
  assert.ok(!mine(await live(other.token)));
});

test('rastreio desligado: nada se grava e a viagem segue aberta', async () => {
  const set = (value) => db.query(
    `INSERT INTO core.organization_setting (organization_id, key, value, updated_by)
     VALUES ($1, 'tracking.enabled', $2::jsonb, $3)
     ON CONFLICT (organization_id, key) DO UPDATE SET value = EXCLUDED.value`,
    [org, JSON.stringify(value), driver.userId]);
  await set(false);
  assert.deepEqual(ok(await send(driver, trip, [point(0.5)])), { saved: 0, tripOpen: true, enabled: false });
  assert.equal((await live(boss)).enabled, false);
  await set(true);
});

test('trajeto muito longo chega resumido, com o primeiro e o último ponto', async () => {
  const long = await dispatch(other.id, destination);
  const start = Date.now() - 2 * 3_600_000;
  const points = Array.from({ length: 2500 }, (_, i) => ({
    lat: -17.9, lon: -51.7 + i * 0.0002, recordedAt: new Date(start + i * 2000).toISOString(),
  }));
  for (let i = 0; i < points.length; i += 500) ok(await send(other, long, points.slice(i, i + 500)));
  const data = ok(await track(boss, long));
  assert.equal(data.points.length, 2000);
  assert.equal(data.points[0].recordedAt, points[0].recordedAt);
  assert.equal(data.points.at(-1).recordedAt, points.at(-1).recordedAt);
  assert.equal(data.live, false);
});

test('viagem encerrada só aceita o caminho atrasado e, 90 dias depois, as posições são apagadas', async () => {
  const { rows } = await db.query('SELECT animal_id FROM core.shipment_animal WHERE shipment_id = $1', [trip]);
  await record(boss, 'SHIPMENT_CHECKPOINT', {
    subjectId: trip, payload: { shipmentId: trip, kind: 'PASSED', place: 'Balança', lat: -17.9, lon: -51.2 },
  });
  const notice = async () => (await db.query(
    'SELECT lat, lon, place FROM read_model.shipment_checkpoint WHERE shipment_id = $1', [trip])).rows[0];
  await record(receiver, 'SHIPMENT_RECEIVED', {
    subjectId: trip, payload: { shipmentId: trip, readAnimalIds: rows.map((row) => row.animal_id) },
  });
  // O que ficou no celular sem sinal sobe depois; o que é de depois da chegada não é da viagem.
  assert.deepEqual(ok(await send(driver, trip, [point(0.2), point(-1)])), { saved: 1, tripOpen: false });
  assert.deepEqual(ok(await send(driver, trip, [point(-0.5)])), { saved: 0, tripOpen: false });
  assert.equal(ok(await track(boss, trip)).live, false);
  assert.ok(!(await live(boss)).trips.some((row) => row.shipmentId === trip));

  const stored = async () => (await db.query(
    'SELECT count(*)::int AS n FROM core.shipment_position WHERE shipment_id = $1', [trip])).rows[0].n;
  const service = new TrackingService(db);
  await service.purge();
  assert.ok(await stored() > 0);
  assert.notEqual((await notice()).lat, null);
  await db.query(`UPDATE core.shipment SET received_at = now() - interval '91 days' WHERE id = $1`, [trip]);
  await service.purge();
  assert.equal(await stored(), 0);
  assert.deepEqual(await notice(), { lat: null, lon: null, place: 'Balança' });
  // Nem pela lista do que foi registrado.
  const listed = ok(await call('/events?type=SHIPMENT_CHECKPOINT&pageSize=500', { token: boss }));
  const mine = (listed.data ?? listed).find((row) => row.subjectId === trip);
  assert.equal(mine.payload.place, 'Balança');
  assert.equal(mine.payload.lat, undefined);
  assert.equal(mine.payload.lon, undefined);
});

test('viagem inteira: trecho novo vence o antigo, parada com motivo e quem pode ver', async () => {
  const chauffeur = await newDriver('Motorista da viagem inteira');
  const id = await dispatch(chauffeur.id, destination);
  // Um trecho antigo grande e três pontos recentes muito longe dali.
  ok(await send(chauffeur, id, Array.from({ length: 40 }, (_, i) => point(100 - i))));
  ok(await send(chauffeur, id, [3, 2, 1].map((ago) => point(ago, { lat: -12.5, lon: -55.7 - ago * 0.001 }))));

  await record(chauffeur.token, 'SHIPMENT_CHECKPOINT', {
    subjectId: id, payload: { shipmentId: id, kind: 'STOPPED', place: 'No posto', reason: 'SLEEP' },
  });
  const refused = await call('/events/web', { token: chauffeur.token, body: {
    eventType: 'SHIPMENT_CHECKPOINT', subjectId: id,
    payload: { shipmentId: id, kind: 'STOPPED', place: 'No posto', reason: 'ROAD_CLOSED' },
  } });
  assert.notEqual(refused.body.status, 'ACCEPTED');

  await record(boss, 'GTA_REGISTERED', {
    subjectId: id, payload: { shipmentId: id, gtaNumber: `R${stamp}`, gtaUf: 'GO' },
  });
  const full = ok(await call(`/tracking/trips/${id}`, { token: boss }));
  assert.equal(full.items.find((item) => item.kind === 'GTA').place, `R${stamp} GO`);
  const driving = ok(await call(`/tracking/trips/${id}`, { token: chauffeur.token }));
  assert.ok(!driving.items.some((item) => item.kind === 'GTA'), 'papel é da fazenda');
  assert.equal(full.watch, true);
  assert.equal(full.last.lat, -12.5);
  assert.ok(full.walkedKm < 100, 'o salto não entra na distância');
  assert.ok(full.lines.some((line) => line.dashed));
  const stop = full.items.find((item) => item.kind === 'STOPPED' && item.source === 'SAID');
  assert.equal(stop.reason, 'SLEEP');
  assert.equal(stop.byDriver, true);
  // A posição atual também é a nova na lista e no mapa geral.
  assert.equal((await live(boss)).trips.find((t) => t.shipmentId === id).last.lat, -12.5);
  const listed = ok(await call('/tracking/trips', { token: boss })).trips.find((t) => t.shipmentId === id);
  assert.equal(listed.last.lat, -12.5);
  assert.equal(listed.notice.reason, 'SLEEP');

  // Destino vê a viagem sem o caminho; o resto não vê nada.
  const arriving = ok(await call(`/tracking/trips/${id}`, { token: receiver }));
  assert.equal(arriving.watch, false);
  assert.equal(arriving.last, null);
  assert.deepEqual(arriving.lines, []);
  assert.equal(arriving.shipment.driverName, null);
  assert.ok(!arriving.items.some((item) => item.kind === 'GTA' || item.kind === 'DOCUMENT'));
  assert.equal((await call(`/tracking/trips/${id}`, { token: restricted })).status, 404);
  assert.equal((await call(`/tracking/trips/${id}`, { token: other.token })).status, 404);
  assert.ok(!ok(await call('/tracking/trips', { token: restricted })).trips.some((t) => t.shipmentId === id));
  assert.ok(!ok(await call('/tracking/trips', { token: other.token })).trips.some((t) => t.shipmentId === id));
});

test('ocorrências do celular sobem mesmo sem ponto e avisam só a origem', async () => {
  const chauffeur = await newDriver('Motorista das ocorrências');
  const id = await dispatch(chauffeur.id, destination);
  const at = new Date(Date.now() - 30_000).toISOString();
  const body = { points: [], notes: [{ kind: 'LOCATION_OFF', at }, { kind: 'INVENTADA', at }] };
  const push = () => call(`/shipments/${id}/positions`, { token: chauffeur.token, body });
  ok(await push());
  ok(await push());
  const { rows } = await db.query('SELECT kind FROM core.shipment_note WHERE shipment_id = $1', [id]);
  assert.deepEqual(rows.map((row) => row.kind), ['LOCATION_OFF']);

  const full = ok(await call(`/tracking/trips/${id}`, { token: boss }));
  assert.equal(full.trouble.kind, 'LOCATION_OFF');
  assert.ok(full.items.some((item) => item.kind === 'LOCATION_OFF' && item.source === 'PHONE'));
  const arriving = ok(await call(`/tracking/trips/${id}`, { token: receiver }));
  assert.equal(arriving.trouble, null);
  assert.ok(!arriving.items.some((item) => item.source === 'PHONE'));
  const alerts = async (token) => ok(await call('/alerts', { token })).find((item) => item.key === 'truck-phone');
  assert.ok((await alerts(boss))?.count >= 1);
  assert.equal(await alerts(chauffeur.token), undefined);

  // O app reaberto dentro de casa dá sinal de vida: "aplicativo fechado" deixa de valer.
  const before = (await alerts(boss)).count;
  const say = (kind, ago) => call(`/shipments/${id}/positions`, { token: chauffeur.token, body:
    { points: [], notes: [{ kind, at: new Date(Date.now() - ago).toISOString() }] } });
  ok(await say('LOCATION_ON', 20_000));
  ok(await say('APP_CLOSED', 15_000));
  assert.equal((await alerts(boss)).count, before);
  ok(await say('ALIVE', 5_000));
  assert.equal((await alerts(boss))?.count ?? 0, before - 1);
});
