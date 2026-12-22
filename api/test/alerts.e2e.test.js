const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/**
 * Avisos e relatórios. Cada rodada cria a própria organização, então as
 * contagens são exatas; para cada aviso há um caso que conta e um que não.
 */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const run = `${Date.now()}`;
const org = uuidv7();
const farm = uuidv7();
const second = uuidv7();
const partner = uuidv7();
let boss;
let oper;
let carrier;
let outsider;

const DAY = 86_400_000;
const at = (days) => new Date(Date.now() + days * DAY).toISOString();
const day = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
  .format(new Date(Date.now() + days * DAY));
const official = () => `076${String(randomInt(1e11, 9e11))}`;

async function raw(path, token, body, headers) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const bytes = Buffer.from(await response.arrayBuffer()).toString('utf8');
  assert.ok(response.status < 500, `${path}: ${response.status} ${bytes}`);
  const json = bytes.startsWith('{') ? JSON.parse(bytes) : undefined;
  return { status: response.status, body: json, text: bytes };
}
const get = async (path, token = boss, headers) => (await raw(path, token, undefined, headers)).body.data;
const record = async (eventType, fields, headers) =>
  (await raw('/events/web', boss, { eventType, ...fields }, headers)).body;
async function ok(eventType, fields, headers) {
  const verdict = await record(eventType, fields, headers);
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
}

async function animal(payload = {}, extra = {}) {
  const animalId = uuidv7();
  await ok('REGISTER_ANIMAL', {
    animalId, ...extra,
    payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload },
  });
  return animalId;
}

async function dispatch(animalIds, payload = {}) {
  const shipmentId = uuidv7();
  await ok('SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds, destinationPartnerId: partner, purpose: 'VENDA', ...payload },
  });
  return shipmentId;
}
const gta = (validUntil) => ({ gtaNumber: String(randomInt(1e8, 9e8)), gtaUf: 'GO', validUntil });

async function person(name, roles) {
  const id = randomUUID();
  const email = `${name}-${run}@alertas.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, $3, $4::text, $4::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, name, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '400 days')`, [id, org, role]);
  }
  return (await raw('/auth/dev-login', null, { email, password: 'campo-joao', web: true })).body.accessToken;
}

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, 'Org dos avisos', 'PRODUCER')`, [org]);
  for (const [id, name] of [[farm, 'Fazenda dos Avisos'], [second, 'Fazenda Dois']]) {
    await db.query(
      `INSERT INTO core.property (id, organization_id, name, municipality, uf, official_property_code, created_at)
       VALUES ($1, $2, $3, 'Jataí', 'GO', 'GO-9', $4)`, [id, org, name, id === farm ? at(-2) : at(-1)]);
  }
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name, rntrc_valid_until)
     VALUES ($1, $2, 'CARRIER', 'Parceiro', $3)`, [partner, org, day(10)]);
  boss = await person('chefe', ['PROD', 'OPER', 'VETE', 'ADMO']);
  oper = await person('curral', ['OPER']);
  carrier = await person('motorista', ['TRAN']);
  outsider = (await raw('/auth/dev-login', null,
    { email: 'joao@santarita.example', password: 'campo-joao', web: true })).body.accessToken;
});

after(() => db.end());

const byKey = async (token = boss) =>
  new Map((await get('/alerts', token)).map((item) => [item.key.split(':')[0], item]));

test('fazenda sem nada não tem aviso de rebanho', async () => {
  // Só o parceiro com RNTRC vencendo, criado acima.
  assert.deepEqual([...(await byKey()).keys()], ['rntrc']);
});

test('cada aviso conta o que deve e só isso', async () => {
  const born = (months) => day(-Math.round(months * 30.44) - 3);
  const vaccine = uuidv7();
  await db.query(
    `INSERT INTO core.health_protocol
       (id, organization_id, name, product_code, min_age_months, max_age_months, repeat_days)
     VALUES ($1, $2, 'Aftosa', 'AFTOSA-BIV', 3, 24, 180)`, [vaccine, org]);
  const dose = (animalId, days, product = 'AFTOSA-BIV', type = 'VACCINATION') => ok(type, {
    animalId, occurredAt: at(days), payload: { productRef: product, dosage: '2 ml' },
  });
  await animal({ birthDate: born(12) });                                  // sem dose: conta
  await dose(await animal({ birthDate: born(12) }), -200);                // dose velha: conta
  await dose(await animal({ birthDate: born(12) }), -10);                 // em dia
  await animal({ birthDate: born(1) });                                   // novo demais
  await animal({ birthDate: born(40) });                                  // passou da idade
  await animal();                                                         // sem nascimento

  const exam = (animalId, result, days, extra = {}) => ok('EXAM', {
    animalId, occurredAt: at(days), payload: { examType: 'BRUCELLOSIS', result, ...extra },
  });
  await exam(await animal(), 'POSITIVE', -3);                             // conta
  const cleared = await animal();
  await exam(cleared, 'POSITIVE', -30);
  await exam(cleared, 'NEGATIVE', -2);
  const isolated = await animal();
  await exam(isolated, 'POSITIVE', -3);
  await ok('QUARANTINE', { animalId: isolated, payload: { reason: 'positivo' } });
  await exam(await animal(), 'PENDING', -20);                             // conta
  await exam(await animal(), 'PENDING', -10);
  const answered = await animal();
  const collection = uuidv7();
  await ok('EXAM', {
    eventId: collection, animalId: answered, occurredAt: at(-20),
    payload: { examType: 'BRUCELLOSIS', result: 'PENDING' },
  });
  await exam(answered, 'NEGATIVE', -1, { resultOf: collection });

  await dose(await animal(), -26, 'IVERMECTINA-1', 'TREATMENT');          // libera em 2 dias
  await dose(await animal(), -1, 'IVERMECTINA-1', 'TREATMENT');           // libera em 27 dias

  const check = (animalId, expected, days = -40) => ok('PREGNANCY_CHECK', {
    animalId, occurredAt: at(days), payload: { result: 'PREGNANT', expectedCalving: day(expected) },
  });
  await check(await animal(), 10);                                        // conta
  await check(await animal(), 30);
  const calved = await animal();
  await check(calved, 5);
  await ok('CALVING', { animalId: calved, payload: {} });

  await dispatch([await animal()], { expectedArrival: at(-1) });          // atrasado e sem GTA
  await dispatch([await animal()], { expectedArrival: at(2), ...gta(day(1)) });   // GTA vencendo
  await dispatch([await animal()], gta(day(-1)));                         // GTA vencida
  await dispatch([await animal()], gta(day(10)));
  const [came, lost] = [await animal(), await animal()];
  const trip = uuidv7();
  await ok('SHIPMENT_DISPATCHED', {
    subjectId: trip, payload: { animalIds: [came, lost], destinationPropertyId: second, purpose: 'VENDA' },
  });
  await ok('SHIPMENT_RECEIVED', {
    subjectId: trip, payload: { shipmentId: trip, readAnimalIds: [came] },
  }, { 'x-property-id': second });

  assert.equal((await record('RELEASE', { animalId: await animal(), payload: {} })).status, 'CONFLICT');

  for (const [seen, status] of [[-8, 'ACTIVE'], [-1, 'ACTIVE'], [-30, 'REVOKED']]) {
    await db.query(
      `INSERT INTO core.device (id, organization_id, kind, status, last_seen_at)
       VALUES ($1, $2, 'MOBILE', $3, $4)`, [randomUUID(), org, status, at(seen)]);
  }
  const user = (await db.query('SELECT id FROM core.app_user WHERE organization_id = $1 LIMIT 1', [org])).rows[0].id;
  const document = async (until, extra = {}) => {
    const id = uuidv7();
    await db.query(
      `INSERT INTO core.document (id, organization_id, document_class, title, file_name, mime_type,
          size_bytes, sha256, valid_until, previous_version_id, created_by)
       VALUES ($1,$2,$3,'Doc','d.pdf','application/pdf',1,repeat('a',64),$4,$5,$6)`,
      [id, org, extra.kind ?? 'LICENSE', until, extra.previous ?? null, user]);
    return id;
  };
  await document(day(-2));                                                // vencido: conta
  await document(day(10));                                                // vencendo: conta
  await document(day(60));
  await document(day(-2), { kind: 'GTA' });
  await document(day(400), { previous: await document(day(-2)) });        // substituído
  for (const [until, active] of [[day(-1), true], [day(40), true], [day(-1), false]]) {
    await db.query(
      `INSERT INTO core.driver (id, organization_id, name, license_valid_until, active)
       VALUES ($1,$2,'Motorista',$3,$4)`, [uuidv7(), org, until, active]);
    await db.query(
      `INSERT INTO core.vehicle (id, organization_id, plate, kind, license_valid_until, active)
       VALUES ($1,$2,$3,'TRUCK',$4,$5)`, [uuidv7(), org, `T${randomInt(1e6, 9e6)}`, until, active]);
  }

  const alerts = await byKey();
  const counts = Object.fromEntries([...alerts].map(([key, item]) => [key, item.count]));
  const herd = (await get('/dashboard')).herd;
  assert.deepEqual(counts, {
    'positive-exam': 1, 'late-shipment': 1, 'no-gta': 1, 'gta-expiring': 2, 'missing-arrival': 1,
    conflicts: 1, 'late-vaccine': 2, 'pending-exam': 1, quarantine: 1, calving: 1,
    'withdrawal-ending': 1, 'silent-devices': 1, documents: 2, 'driver-license': 1,
    'vehicle-license': 1, rntrc: 1,
    'no-chip': herd.animals, 'no-official': herd.withoutOfficial,
    'no-weight': herd.neverWeighed + herd.weighedLongAgo,
  });
  assert.equal(alerts.get('late-vaccine').title, 'animais com vacina atrasada: Aftosa');
  assert.equal(alerts.get('late-vaccine').key, `late-vaccine:${vaccine}`);
  assert.equal(alerts.get('gta-expiring').tone, 'urgent');
  assert.equal(alerts.get('documents').tone, 'urgent');
  assert.equal(alerts.get('rntrc').tone, 'warn');
  const tones = (await get('/alerts')).map((item) => item.tone);
  assert.deepEqual(tones, [...tones].sort((a, b) =>
    ['urgent', 'warn', 'info'].indexOf(a) - ['urgent', 'warn', 'info'].indexOf(b)));
});

test('cada papel vê o que pode e outra organização não vê nada daqui', async () => {
  const shipments = ['late-shipment', 'no-gta', 'gta-expiring', 'missing-arrival'];
  const driver = [...(await byKey(carrier)).keys()];
  assert.deepEqual(driver.sort(), [...shipments].sort());
  const corral = await byKey(oper);
  assert.ok(corral.has('late-vaccine'));
  assert.ok(!corral.has('silent-devices'));
  const theirs = await get('/alerts', outsider);
  assert.ok(theirs.every((item) => !item.title.includes('Aftosa')));
  assert.equal((await raw('/alerts', outsider, undefined, { 'x-property-id': farm })).status, 403);
  assert.equal((await raw('/alerts')).status, 401);
});

test('relatórios: entrada ruim, papel sem permissão e outra organização', async () => {
  for (const path of [
    '/reports/tables/stock?date=2026-02-30', '/reports/tables/movements?from=ontem',
    '/reports/tables/movements?from=2026-05-02&to=2026-05-01', '/reports/tables/health?to=1&to=2',
    '/reports/sheets/gain?from=%27%3B--', '/reports/animals/abc.pdf', '/reports/animals/abc.json',
  ]) {
    assert.equal((await raw(path, boss)).status, 400, path);
  }
  for (const path of ['/reports/tables/nada', '/reports/tables/__proto__', '/reports/sheets/constructor']) {
    assert.equal((await raw(path, boss)).status, 404, path);
  }
  for (const path of ['/reports/tables/stock', '/reports/sheets/identification']) {
    assert.equal((await raw(path, oper)).status, 403, path);
    assert.equal((await raw(path, outsider, undefined, { 'x-property-id': farm })).status, 403, path);
  }
  const mine = (await get('/animals'))[0].animalId;
  assert.equal((await raw(`/reports/animals/${mine}.json`, outsider)).status, 404);
  assert.ok((await get('/reports/tables/identification', outsider)).rows
    .every((row) => row[9] !== 'Fazenda dos Avisos'));
});

test('entradas e saídas fecham com o rebanho', async () => {
  const total = async (date) => {
    const table = await get(`/reports/tables/stock?date=${date}`);
    return table.rows.length ? Number(table.rows.at(-1)[3]) : 0;
  };
  const move = async (from, to) => {
    const table = await get(`/reports/tables/movements?from=${from}&to=${to}`);
    const sum = (effect) => table.rows.filter((row) => row[2] === effect).length;
    const value = (label) => Number(table.summary.find((item) => item.label === label).value);
    assert.equal(value('Animais no começo') + sum('Entrou') - sum('Saiu'), value('Animais no fim'));
    return { table, value };
  };
  const tag = async (animalId, number) => ok('LINK_IDENTIFIER', { animalId, payload: { visualTagNumber: number } });

  // Animal de carga antiga, sem registro de cadastro, também é do rebanho.
  const old = randomUUID();
  await db.query(
    `INSERT INTO core.animal (id, sex, birth_type, created_at) VALUES ($1, 'M', 'PURCHASED', now() - interval '2 days')`, [old]);
  await db.query(
    `INSERT INTO read_model.animal_state (animal_id, current_property_id) VALUES ($1, $2)`, [old, farm]);
  const before = await total(day(0));
  const born = await animal({ birthType: 'BORN_ON_PROPERTY', birthDate: day(-5) });
  const dead = await animal();
  await ok('DEATH', { animalId: dead, payload: { causeCategory: 'UNKNOWN' } });
  const sold = await animal();
  await tag(sold, `V${run.slice(-6)}`);
  const trip = await dispatch([sold], { purpose: 'ABATE' });
  assert.equal(await total(day(0)), before + 2, 'em viagem ainda conta na origem');
  await ok('SHIPMENT_RECEIVED', { subjectId: trip, payload: { shipmentId: trip, readAnimalIds: [sold] } });
  await ok('SLAUGHTER', { animalId: sold, payload: {} });
  await tag(born, `N${run.slice(-6)}`);

  assert.equal(await total(day(0)), before + 1);
  assert.equal(await total(day(0)), (await get('/dashboard')).herd.animals);
  // O nascido conta desde o nascimento, não desde a anotação.
  assert.equal(await total(day(-4)), 1);
  assert.equal(await total(day(-6)), 0);
  const { table } = await move(day(-30), day(0));
  const kinds = (number) => table.rows.filter((row) => row[3] === number).map((row) => row[1]);
  assert.deepEqual(kinds(`V${run.slice(-6)}`), ['Compra', 'Saiu em embarque', 'Abate de animal já entregue']);
  assert.deepEqual(kinds(`N${run.slice(-6)}`), ['Nascimento']);
  await move(day(-3), day(0));

  // Cadastrado agora, com entrega e morte anotadas com a data de ontem.
  const late = await animal();
  const gone = await animal();
  await tag(gone, `M${run.slice(-6)}`);
  const trip2 = uuidv7();
  await ok('SHIPMENT_DISPATCHED', {
    subjectId: trip2, occurredAt: at(-1),
    payload: { animalIds: [late], destinationPartnerId: partner, purpose: 'VENDA' },
  });
  await ok('SHIPMENT_RECEIVED', {
    subjectId: trip2, occurredAt: at(-1), payload: { shipmentId: trip2, readAnimalIds: [late] },
  });
  await ok('DEATH', { animalId: gone, occurredAt: at(-1), payload: { causeCategory: 'UNKNOWN' } });
  assert.equal(await total(day(0)), (await get('/dashboard')).herd.animals);
  const again = await move(day(-30), day(0));
  assert.ok(again.table.rows.some((row) => row[3] === `M${run.slice(-6)}` && row[1] === 'Morte'));
});

test('a fazenda de destino também fecha, inclusive com quem faltou', async () => {
  const there = { 'x-property-id': second };
  const balance = async () => {
    const table = await get('/reports/tables/movements', boss, there);
    const sum = (effect) => table.rows.filter((row) => row[2] === effect).length;
    const value = (label) => Number(table.summary.find((item) => item.label === label).value);
    assert.equal(value('Animais no começo') + sum('Entrou') - sum('Saiu'), value('Animais no fim'));
    assert.equal(value('Animais no fim'), (await get('/dashboard', boss, there)).herd.animals);
    return value('Animais no fim');
  };
  const before = await balance();
  const trip = (await get('/shipments', boss, there)).find((item) => item.destinationPropertyId === second);
  const lost = (await raw(`/shipments/${trip.shipmentId}`, boss, undefined, there)).body.animals
    .find((item) => item.discrepancy === 'MISSING').animalId;
  await ok('PROPERTY_ENTRY', { animalId: lost, payload: { propertyId: second, shipmentId: trip.shipmentId } }, there);
  assert.equal(await balance(), before + 1);
});

test('planilha abre certo no Excel daqui', async () => {
  const number = official();
  const animalId = await animal({
    officialAnimalId: number, birthDate: day(-400),
    initialIdentifiers: [{ type: 'RFID', rfidCode: `982${randomInt(1e11, 9e11)}` }],
  });
  await ok('WEIGHING', { animalId, occurredAt: at(-10), payload: { weightKg: 300.5, weightSource: 'MANUAL' } });
  await ok('WEIGHING', { animalId, payload: { weightKg: 310.5, weightSource: 'MANUAL' } });
  await ok('LOT_CHANGE', { animalId, payload: { toLot: '=1+1;"x"' } });

  const gain = await raw('/reports/sheets/gain', boss);
  assert.ok(gain.text.startsWith('\uFEFFLote;Animais;'), gain.text.slice(0, 40));
  assert.ok(gain.text.includes(`"'=1+1;""x""";1;300,5;310,5;10,0;1,000`), gain.text);
  const list = (await raw('/reports/sheets/identification', boss)).text;
  assert.ok(list.includes(`Tem número;"=""${number}""";"=""982`), list);
  assert.ok(list.includes('Falta;'));
  const herd = (await raw('/reports/animals.csv', boss)).text;
  assert.ok(herd.includes(`"=""${number}"""`));

  for (const report of ['stock', 'movements', 'gain', 'health', 'withdrawal', 'identification']) {
    const table = await get(`/reports/tables/${report}`);
    assert.ok(table.rows.length > 0, report);
    assert.ok(table.rows.every((row) => row.length === table.columns.length), report);
  }
});

test('pendência: aparece com o código, resolve e some', async () => {
  const [open] = await get('/sync/conflicts');
  assert.equal(open.code, 'ERR-SAN-004');
  const path = `/sync/conflicts/${open.id}/resolve`;
  const body = { outcome: 'DISCARDED', note: 'não vale' };
  assert.equal((await raw(path, outsider, body)).status, 404);
  assert.equal((await raw(path, oper, body)).status, 403);
  assert.equal((await raw(path, boss, { outcome: 'x', note: 'a' })).status, 400);
  assert.equal((await raw(path, boss, body)).status, 200);
  assert.equal((await get('/sync/conflicts')).length, 0);
  assert.ok(!(await byKey()).has('conflicts'));
});
