const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');
const { COMPLETE_PLAN, newFarm } = require('./helpers/farm.js');

/** Indicadores e agenda: os números fecham com as telas que já existem, e cada um só vê o que é seu. */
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
const login = async (email, password) =>
  ok(await call('/auth/dev-login', { body: { email, password, web: true } }), 201).accessToken;

/** Dia da fazenda, a contar de hoje. */
const local = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const day = (days) => new Date(Date.parse(`${local}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const at = (days) => `${day(days)}T00:01:00-03:00`;

const boss = {};
const neighbor = {};
let platform;
let farm;
let retiro;
let cow;
let heifer;
let peon;

async function client(name, target) {
  const email = `${name}-${stamp}@indicador.example`;
  const made = ok(await call('/platform/clients', {
    token: platform, body: { legalName: `${name} ${stamp}`, type: 'PRODUCER', admin: { name, email }, planId: COMPLETE_PLAN },
  }), 201);
  Object.assign(target, { org: made.id, token: await login(email, made.admin.temporaryPassword) });
}
const property = async (token, name) =>
  newFarm(db, ok(await call('/auth/me', { token })).organizationId, { name });
async function person(name, roles, propertyIds) {
  const email = `${name}-${stamp}@indicador.example`;
  ok(await call('/admin/users', {
    token: boss.token,
    body: { name, roles, email, password: 'senha-de-teste', ...(propertyIds ? { propertyIds } : {}) },
  }), 201);
  return login(email, 'senha-de-teste');
}
async function record(eventType, fields, token = boss.token) {
  const verdict = ok(await call('/events/web', { token, property: farm, body: { eventType, ...fields } }));
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
}
async function animal(payload = {}) {
  const animalId = uuidv7();
  await record('REGISTER_ANIMAL', {
    animalId, occurredAt: at(-60), payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload },
  });
  return animalId;
}
const weigh = (animalId, days, weightKg) =>
  record('WEIGHING', { animalId, occurredAt: at(days), payload: { weightKg, weightSource: 'MANUAL' } }, peon);
const draft = (days) => db.query(
  `INSERT INTO core.shipment (id, origin_property_id, destination_property_id, purpose, status, expected_arrival)
   VALUES ($1, $2, $3, 'MANEJO', 'DRAFT', $4)`, [uuidv7(), farm, retiro, at(days)]);

const read = async (path, token = boss.token, where = farm) => ok(await call(path, { token, property: where }));
const agenda = async (token, where) => (await read('/insights/agenda', token, where)).items;
const kinds = (items) => [...new Set(items.map((item) => item.kind))].sort();
const pick = (items, kind) =>
  items.filter((item) => item.kind === kind).map(({ day: on, name, count }) => [on, name, count]);

before(async () => {
  const id = uuidv7();
  const email = `plataforma-indicador-${stamp}@soberano.example`;
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Plataforma Indicador', $3::text, $3::text, $4)`,
    [id, rows[0].id, email, hashPassword('senha-da-plataforma')]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMP', now())`, [id, rows[0].id]);
  platform = await login(email, 'senha-da-plataforma');
  await client('dono', boss);
  await client('vizinho', neighbor);
  farm = await property(boss.token, 'Sede');
  retiro = await property(boss.token, 'Retiro');
  neighbor.farm = await property(neighbor.token, 'De fora');
  peon = await person('peao', ['OPER']);
  cow = await animal({ birthDate: day(-1500) });
  heifer = await animal({ birthDate: day(-700) });
});
after(() => db.end());

test('fazenda sem registro não ganha número inventado', async () => {
  const { herd, weight, trips } = await read('/insights?days=90', boss.token, retiro);
  assert.deepEqual([herd.opening, herd.closing, herd.deathCauses], [0, 0, []]);
  assert.deepEqual([weight.gain, weight.bands, weight.ready, weight.lastOn], [null, [], null, null]);
  assert.ok(weight.months.every((month) => month.average === null && month.gain === null));
  assert.equal(trips.averageHours, null);
});

test('o rebanho fecha com o painel e com o que entrou e saiu', async () => {
  const dead = await animal({ sex: 'M' });
  await animal({ sex: 'M', birthType: 'BORN_ON_PROPERTY', birthDate: day(-60) });
  await record('DEATH', { animalId: dead, payload: { causeCategory: 'DISEASE' } });

  const { herd, ages, months, from } = await read('/insights?days=90');
  const { herd: panel } = await read('/dashboard');
  assert.equal(herd.closing, panel.animals);
  assert.equal(herd.closing, 3);
  assert.equal(herd.months.at(-1).balance, herd.closing);
  const sum = (key) => herd.months.reduce((total, month) => total + month[key], 0);
  assert.deepEqual(['born', 'bought', 'died', 'left'].map(sum), [1, 3, 1, 0]);
  assert.equal(from, `${months[0]}-01`);
  assert.deepEqual(herd.deathCauses, [{ cause: 'DISEASE', count: 1 }]);
  assert.equal(ages.total, herd.closing);
  assert.equal(ages.phases.reduce((total, phase) => total + phase.F + phase.M, 0) + ages.unknown, ages.total);
});

test('o ganho é o do relatório e a base parcial vem dita', async () => {
  await weigh(cow, -40, 400);
  await weigh(cow, 0, 440);
  await weigh(heifer, 0, 300);
  await db.query(
    `INSERT INTO core.organization_setting (organization_id, key, value, updated_by)
     SELECT $1, 'herd.targetWeightKg', '420', id FROM core.app_user WHERE organization_id = $1 LIMIT 1`, [boss.org]);

  const { weight, from, today } = await read('/insights?days=90&only=weight');
  assert.deepEqual([weight.gain, weight.compared], [1, 1]);
  assert.deepEqual([weight.weighed, weight.total], [2, 3]);
  assert.deepEqual([weight.target, weight.ready], [420, 1]);
  assert.equal(weight.bands.reduce((total, band) => total + band.count, 0), weight.weighed);
  const report = await read(`/reports/tables/gain?from=${from}&to=${today}`);
  assert.deepEqual([report.rows.length, weight.lots.length], [1, 1]);
  assert.equal(Number(report.rows[0].at(-1).replace(',', '.')), weight.lots[0].gain);
});

test('vacina e prenhez saem da mesma conta das telas delas', async () => {
  const rule = async (name, repeatDays) => {
    const { code } = ok(await call('/catalog/vet-products', {
      token: boss.token,
      body: { name: `${name} ${stamp}`, kind: 'VACCINE', withdrawalSlaughterDays: 0, withdrawalMilkDays: 0 },
    }), 201);
    ok(await call('/health/protocols', { token: boss.token, body: { name, productCode: code, repeatDays } }), 201);
    return (animalId) => record('VACCINATION', { animalId, occurredAt: at(-20), payload: { productRef: code, dosage: '2 ml' } });
  };
  const yearly = await rule('Aftosa', 365);
  const monthly = await rule('Reforço', 30);
  for (const animalId of [cow, heifer]) await monthly(animalId);
  await yearly(cow);

  const { vaccines, reproduction: earlier } = await read('/insights');
  assert.equal(earlier.situations.PREGNANT, 0);
  const calendar = await read('/health/calendar');
  assert.equal(calendar.length, vaccines.rules.length);
  for (const { id, animals } of calendar) {
    const mine = vaccines.rules.find((item) => item.id === id);
    const count = (status) => animals.filter((item) => item.status === status).length;
    assert.deepEqual([mine.ok, mine.soon, mine.late, mine.unknown], ['OK', 'SOON', 'LATE', 'UNKNOWN'].map(count));
  }

  await record('PREGNANCY_CHECK', { animalId: cow, payload: { result: 'PREGNANT', expectedCalving: day(12) } });
  const { reproduction } = await read('/insights');
  const females = await read('/reproduction');
  assert.equal(reproduction.females, females.length);
  for (const [situation, count] of Object.entries(reproduction.situations)) {
    assert.equal(count, females.filter((item) => item.situation === situation).length, situation);
  }
  assert.equal(reproduction.situations.PREGNANT, 1);
  assert.deepEqual(reproduction.calvings.filter((item) => item.count > 0), [{ month: day(12).slice(0, 7), count: 1 }]);
});

test('a agenda junta o que tem data, em ordem, sem o atrasado nem o que passa de 30 dias', async () => {
  await draft(5);
  await draft(45);
  for (const [name, days] of [['Vence logo', 8], ['Venceu', -1], ['Longe', 31]]) {
    ok(await call('/registry/drivers', { token: boss.token, body: { name, licenseValidUntil: day(days) } }), 201);
  }
  const items = await agenda();
  const days = items.map((item) => item.day);
  assert.deepEqual(days, [...days].sort());
  assert.ok(items.every((item) => item.day >= day(0) && item.day <= day(30) && item.to.startsWith('/')));
  assert.deepEqual(pick(items, 'draft'), [[day(5), 'Retiro', 0]]);
  assert.deepEqual(pick(items, 'driver'), [[day(8), 'Vence logo', null]]);
  assert.deepEqual(pick(items, 'calving'), [[day(12), null, 1]]);
  assert.deepEqual(pick(items, 'vaccine'), [[day(10), 'Reforço', 2]], 'a atrasada fica em Precisa de você');
});

test('o embarque em preparo só aparece para a origem; o que saiu, para os dois lados', async () => {
  assert.ok(!kinds(await agenda(boss.token, retiro)).includes('draft'));
  const load = await animal({ sex: 'M' });
  const shipmentId = uuidv7();
  await record('SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds: [load], destinationPropertyId: retiro, purpose: 'MANEJO' },
  });
  await db.query('UPDATE core.shipment SET expected_arrival = $2 WHERE id = $1', [shipmentId, at(2)]);
  assert.deepEqual(pick(await agenda(boss.token, retiro), 'arriving'), [[day(2), 'Sede', 1]]);
  assert.deepEqual(pick(await agenda(), 'delivering'), [[day(2), 'Retiro', 1]]);
  const { trips } = await read('/insights?only=trips');
  assert.deepEqual([trips.trips, trips.animals, trips.finished, trips.averageHours], [1, 1, 0, null]);
  assert.equal((await read('/insights?only=trips', boss.token, retiro)).trips.months.at(-1).in, 1);
});

test('cada um só vê o que é seu', async () => {
  const driver = await person('motorista', ['TRAN']);
  const plant = await person('frigorifico', ['FRIG']);
  const limited = await person('gerente', ['PROD'], [retiro]);
  for (const path of ['/insights', '/insights/agenda']) {
    assert.equal((await call(path)).status, 401, path);
    for (const token of [driver, neighbor.token, limited]) {
      assert.equal((await call(path, { token, property: farm })).status, 403, path);
    }
  }
  assert.equal((await call('/insights', { token: plant, property: farm })).status, 403);
  const seen = kinds(await agenda(plant));
  assert.deepEqual(seen, ['delivering', 'draft']);

  // Papel da outra fazenda não aparece para quem só cuida do retiro.
  for (const [title, place] of [['Atestado da sede', farm], ['Atestado do retiro', retiro]]) {
    const query = new URLSearchParams({ documentClass: 'HEALTH_CERTIFICATE', title, fileName: 'a.pdf', validUntil: day(9) });
    const response = await fetch(`${BASE}/v1/documents?${query}`, {
      method: 'POST', headers: { authorization: `Bearer ${boss.token}`, 'content-type': 'application/octet-stream' },
      body: Buffer.from(`%PDF-1.4\n${title} ${stamp}\n%%EOF`),
    });
    const { data } = await response.json();
    assert.equal(response.status, 201);
    const verdict = ok(await call('/events/web', {
      token: boss.token, property: place,
      body: { eventType: 'DOCUMENT_ATTACHED', subjectId: place, payload: { documentId: data.id, sha256: data.sha256, subjectType: 'PROPERTY', subjectId: place } },
    }));
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  }
  const papers = async (token) => pick(await agenda(token, retiro), 'document').map(([, title]) => title);
  assert.deepEqual(await papers(limited), ['Atestado do retiro']);
  assert.deepEqual(await papers(boss.token), ['Atestado da sede', 'Atestado do retiro']);

  assert.deepEqual(await agenda(neighbor.token, neighbor.farm), []);
  const theirs = await read('/insights', neighbor.token, neighbor.farm);
  assert.deepEqual([theirs.herd.closing, theirs.weight.total, theirs.vaccines.rules.length], [0, 0, 0]);
  assert.deepEqual([theirs.trips.trips, theirs.people], [0, []]);
});

test('período e indicador desconhecidos são recusados', async () => {
  for (const query of ['days=0', 'days=91', 'days=abc', 'days=', 'days=90&days=180', 'only=nada', 'only=constructor', 'only=']) {
    assert.equal((await call(`/insights?${query}`, { token: boss.token, property: farm })).status, 400, query);
  }
  const { months, herd, weight } = await read('/insights?days=365&only=herd');
  assert.ok(months.length >= 12 && herd.months.length === months.length);
  assert.equal(weight, undefined);
});
