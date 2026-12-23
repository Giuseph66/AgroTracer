const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Sanidade pelo site: exames, histórico, calendário e quem pode o quê. */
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
let vet;
let hand;
let outsider;
let product;

async function call(path, token, body, method) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  assert.ok(response.status < 500, `${path}: ${response.status} ${JSON.stringify(json)}`);
  return { status: response.status, ...json };
}

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).accessToken;

async function person(org, role) {
  const email = `${role}-${uuidv7()}@saude.example`;
  const id = randomUUID();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa de teste', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  return login(email, 'campo-joao');
}

async function ok(token, eventType, fields) {
  const verdict = await call('/events/web', token, { eventType, ...fields });
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
  return verdict;
}

const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
const born = (months) => {
  const day = new Date();
  day.setUTCMonth(day.getUTCMonth() - months, 1);
  return day.toISOString().slice(0, 10);
};

async function newAnimal(payload = {}) {
  const animalId = uuidv7();
  await ok(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload },
  });
  return animalId;
}

async function newRule(fields) {
  const response = await call('/health/protocols', vet, {
    name: `Regra ${uuidv7()}`, productCode: product, ...fields,
  });
  assert.equal(response.status, 201, JSON.stringify(response));
  return response.data;
}
const calendarOf = async (ruleId) =>
  (await call('/health/calendar', farm)).data.find((rule) => rule.id === ruleId).animals;

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Outra fazenda de teste', 'PRODUCER')`, [other.org]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda de fora', 'Jataí', 'GO')`, [other.property, other.org]);
  farm = await login('joao@santarita.example', 'campo-joao');
  vet = await login('carla@vet.example', 'campo-carla');
  hand = await person(ORG, 'OPER');
  outsider = await person(other.org, 'PROD');
  const created = await call('/catalog/vet-products', farm, {
    name: `Vacina de teste ${uuidv7()}`, kind: 'VACCINE',
    withdrawalSlaughterDays: 0, withdrawalMilkDays: 0,
  });
  product = created.data.code;
});

after(() => db.end());

test('coleta espera, resultado chega depois e só uma vez', async () => {
  const animalId = await newAnimal();
  const collection = uuidv7();
  await ok(vet, 'EXAM', {
    eventId: collection, animalId, occurredAt: daysAgo(20),
    payload: { examType: 'BRUCELLOSIS', result: 'PENDING', lab: 'Lab Central' },
  });
  const find = async () =>
    (await call('/health/exams', farm)).data.find((exam) => exam.eventId === collection);
  let exam = await find();
  assert.equal(exam.result, 'PENDING');
  assert.equal(exam.lab, 'Lab Central');
  assert.ok(exam.daysWaiting >= 19 && exam.daysWaiting <= 21);

  const result = { examType: 'BRUCELLOSIS', result: 'POSITIVE', resultOf: collection };
  await ok(vet, 'EXAM', { animalId, payload: result });
  exam = await find();
  assert.equal(exam.result, 'POSITIVE');
  assert.equal(exam.daysWaiting, null);
  assert.equal(exam.lab, 'Lab Central');
  assert.equal(exam.quarantined, false);

  const again = await call('/events/web', vet, { eventType: 'EXAM', animalId, payload: result });
  assert.equal(again.code, 'ERR-SAN-005');
  // Outra organização não vê nem responde o exame.
  const theirs = await call('/health/exams', outsider);
  assert.equal(theirs.data.length, 0);
});

test('operador não registra exame nem cria regra; outra organização recebe 404', async () => {
  const animalId = await newAnimal();
  const exam = await call('/events/web', hand, {
    eventType: 'EXAM', animalId, payload: { examType: 'BLOOD', result: 'PENDING' },
  });
  assert.equal(exam.status, 403);
  const create = await call('/health/protocols', hand, { name: 'Aftosa', productCode: product });
  assert.equal(create.status, 403);

  const rule = await newRule({ sex: 'F' });
  const patch = await call(`/health/protocols/${rule.id}`, outsider, { active: false }, 'PATCH');
  assert.equal(patch.status, 404);
  assert.ok(!(await call('/health/protocols', outsider)).data.some((item) => item.id === rule.id));
  assert.equal((await call('/health/calendar', outsider)).data.length, 0);
  // Produto e fazenda de outra organização não servem.
  const foreign = await call('/health/protocols', outsider, { name: 'Com produto alheio', productCode: product });
  assert.equal(foreign.status, 400);
  const elsewhere = await call('/health/protocols', vet, {
    name: 'Em fazenda alheia', productCode: product, propertyId: other.property,
  });
  assert.equal(elsewhere.status, 404);
});

test('entrada ruim responde 400; null limpa o que pode ser limpo', async () => {
  const bad = [
    { productCode: product },
    { name: '  a ', productCode: product },
    { name: 'Sem produto', productCode: 'NAO-EXISTE' },
    { name: 'Idade', productCode: product, minAgeMonths: 8, maxAgeMonths: 3 },
    { name: 'Intervalo', productCode: product, repeatDays: 0 },
    { name: 'Sexo', productCode: product, sex: 'X' },
    { name: 'Campo a mais', productCode: product, organizationId: other.org },
  ];
  for (const body of bad) {
    assert.equal((await call('/health/protocols', vet, body)).status, 400, JSON.stringify(body));
  }
  const rule = await newRule({ repeatDays: 180, minAgeMonths: 3, maxAgeMonths: 8, sex: 'F' });
  const patch = (body) => call(`/health/protocols/${rule.id}`, vet, body, 'PATCH');
  assert.equal((await patch({ name: null })).status, 400);
  assert.equal((await patch({ productCode: null })).status, 400);
  assert.equal((await patch({ active: null })).status, 400);
  assert.equal((await patch({ minAgeMonths: 12 })).status, 400);
  assert.equal((await call('/health/protocols/abc', vet, { active: false }, 'PATCH')).status, 400);
  const cleared = await patch({ repeatDays: null, sex: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared));
  const saved = (await call('/health/protocols', farm)).data.find((item) => item.id === rule.id);
  assert.equal(saved.repeatDays, null);
  assert.equal(saved.sex, null);
  assert.equal(saved.minAgeMonths, 3);
  // Regra continua podendo ser desligada depois que o produto é desligado.
  await db.query('UPDATE core.vet_product SET active = false WHERE code = $1', [product]);
  assert.equal((await patch({ active: false })).status, 200);
  await db.query('UPDATE core.vet_product SET active = true WHERE code = $1', [product]);
  assert.ok(!(await call('/health/calendar', farm)).data.some((item) => item.id === rule.id));

  for (const query of ['type=EXAM', 'from=2026-02-30', 'to=ontem']) {
    assert.equal((await call(`/health/records?${query}`, farm)).status, 400, query);
  }
});

test('calendário: idade, dose única, reforço atrasado e sem data de nascimento', async () => {
  const young = await newAnimal({ birthDate: born(1) });
  const due = await newAnimal({ birthDate: born(5) });
  const old = await newAnimal({ birthDate: born(14) });
  const done = await newAnimal({ birthDate: born(6) });
  const unknown = await newAnimal();
  await ok(vet, 'VACCINATION', { animalId: done, payload: { productRef: product, dosage: '2 ml' } });

  const single = await newRule({ sex: 'F', minAgeMonths: 3, maxAgeMonths: 8 });
  const rows = new Map((await calendarOf(single.id)).map((row) => [row.animalId, row]));
  assert.notEqual(rows.get(young).status, 'LATE');
  assert.ok(rows.get(young).dueOn > new Date().toISOString().slice(0, 10));
  assert.equal(rows.get(due).status, 'LATE');
  assert.equal(rows.has(old), false, 'passou da idade máxima');
  assert.equal(rows.get(done).status, 'OK');
  assert.equal(rows.get(unknown).status, 'UNKNOWN');

  // Sem limite de idade a data de nascimento não importa; tratamento também conta.
  const late = await newAnimal();
  await ok(vet, 'VACCINATION', {
    animalId: late, occurredAt: daysAgo(100), payload: { productRef: product, dosage: '2 ml' },
  });
  const treated = await newAnimal();
  await ok(vet, 'TREATMENT', { animalId: treated, payload: { productRef: product, dosage: '2 ml' } });
  const booster = await newRule({ repeatDays: 90 });
  const again = new Map((await calendarOf(booster.id)).map((row) => [row.animalId, row]));
  assert.equal(again.get(unknown).status, 'LATE');
  assert.equal(again.get(late).status, 'LATE');
  assert.equal(again.get(treated).status, 'OK');
  assert.ok(again.get(treated).lastOn);
  assert.equal(again.get(done).status, 'OK');
});

test('histórico traz produto, diagnóstico e filtra; outra organização não vê', async () => {
  const animalId = await newAnimal();
  await ok(vet, 'DIAGNOSIS', { animalId, payload: { condition: 'Pneumonia de teste', note: 'tossindo' } });
  await ok(vet, 'TREATMENT', { animalId, payload: { productRef: product, dosage: '5 ml' } });
  const all = await call('/health/records', farm);
  const mine = all.data.filter((row) => row.animalId === animalId);
  assert.deepEqual(mine.map((row) => row.type).sort(), ['DIAGNOSIS', 'TREATMENT']);
  assert.ok(mine.find((row) => row.type === 'TREATMENT').productName);
  assert.equal(mine.find((row) => row.type === 'DIAGNOSIS').condition, 'Pneumonia de teste');
  const only = await call('/health/records?type=DIAGNOSIS', farm);
  assert.ok(only.total >= 1 && only.data.every((row) => row.type === 'DIAGNOSIS'));
  assert.equal((await call('/health/records', outsider)).total, 0);
});

test('histórico acha por várias palavras sem acento e filtra por produto, lote, pasto e carência', async () => {
  const lot = `Lote ${uuidv7().slice(-8)}`;
  const animalId = await newAnimal({ herdLot: lot, initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: `H${uuidv7().slice(-6)}` }] });
  const waiting = await call('/catalog/vet-products', farm, {
    name: `Remédio com carência ${uuidv7()}`, kind: 'MEDICINE', withdrawalSlaughterDays: 30, withdrawalMilkDays: 0,
  });
  await ok(vet, 'DIAGNOSIS', { animalId, payload: { condition: 'Infecção no casco', note: '100% da pata_esquerda' } });
  await ok(vet, 'TREATMENT', { animalId, payload: { productRef: waiting.data.code, dosage: '7 ml' } });
  const get = async (query, token = farm) => call(`/health/records?${new URLSearchParams(query)}`, token);

  assert.equal((await get({ q: 'infeccao CASCO' })).data.filter((row) => row.animalId === animalId).length, 1);
  assert.equal((await get({ q: `remedio carencia ${lot}` })).total, 1);
  assert.equal((await get({ lot })).total, 2);
  assert.equal((await get({ lot, product: waiting.data.code })).total, 1);
  assert.equal((await get({ lot, open: '1' })).total, 1);
  assert.equal((await get({ lot, pageSize: '15' })).pageSize, 15);
  assert.equal((await get({ lot, pageSize: '100000' })).pageSize, 50);
  // O que a pessoa escreve é letra: `%` e `_` não são curingas.
  assert.equal((await get({ lot, q: '100%' })).total, 1);
  assert.equal((await get({ lot, q: 'pata_esquerda' })).total, 1);
  assert.equal((await get({ lot, q: 'pata%esquerda' })).total, 0);
  assert.equal((await get({ paddock: uuidv7() })).total, 0);
  assert.equal((await get({ paddock: 'abc' })).status, 400);
  // Saber o lote não abre o histórico de outra organização.
  assert.equal((await get({ lot }, outsider)).total, 0);
});

test('brucelose: sai do calendário ao completar a idade máxima, como na lista do celular', async () => {
  const { completesOn } = require('../dist/health/age.sql.js');
  const { CALENDAR } = require('../dist/insights/calendar.sql.js');
  // Mês sem o dia do nascimento: a conta do banco é a mesma do aplicativo, dia a dia.
  const completed = (birth, day) => {
    const [by, bm, bd] = birth.split('-').map(Number);
    const [y, m, d] = day.split('-').map(Number);
    return (y - by) * 12 + m - bm - (d < bd ? 1 : 0);
  };
  const { rows: table } = await db.query(
    `SELECT to_char(b, 'YYYY-MM-DD') AS birth, to_char(${completesOn('b', '8')}, 'YYYY-MM-DD') AS out
       FROM (SELECT d::date AS b FROM generate_series('2023-01-01'::date, '2028-12-31', '1 day') d) x`);
  const eve = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  for (const { birth, out } of table) {
    assert.ok(completed(birth, out) >= 8 && completed(birth, eve(out)) < 8, `${birth} sai em ${out}`);
  }
  assert.equal(table.find((row) => row.birth === '2026-06-30').out, '2027-03-01');

  const created = await call('/catalog/vet-products', farm, {
    name: `B19 de teste ${uuidv7()}`, kind: 'VACCINE', target: 'BRUCELLOSIS',
    withdrawalSlaughterDays: 0, withdrawalMilkDays: 0,
  });
  const fields = { sex: 'F', minAgeMonths: 3, maxAgeMonths: 8 };
  const brucellosis = await newRule({ ...fields, productCode: created.data.code });
  const usual = await newRule(fields);
  const count = async (rule) => (await call('/alerts', farm)).data
    .find((item) => item.key === `late-vaccine:${rule.id}`)?.count ?? 0;
  const before = [await count(brucellosis), await count(usual)];

  // Hoje no fuso da fazenda: uma completa 8 meses hoje, a outra ainda não.
  const { farmZone } = require('../dist/auth/farm-zone.js');
  const { rows: [farmRow] } = await db.query(
    `SELECT organization_id AS org, id, uf FROM core.property
      WHERE id = '66666666-6666-4666-8666-666666666666'`);
  farmRow.timezone = farmZone(farmRow.uf);
  const { rows: [dates] } = await db.query(
    `SELECT to_char(today - interval '8 months', 'YYYY-MM-DD') AS done,
            to_char(today - interval '8 months' + interval '5 days', 'YYYY-MM-DD') AS soon
       FROM (SELECT (now() AT TIME ZONE $1)::date AS today) t`, [farmRow.timezone]);
  const done = await newAnimal({ birthDate: dates.done });
  const soon = await newAnimal({ birthDate: dates.soon });

  const listed = new Set((await calendarOf(brucellosis.id)).map((row) => row.animalId));
  assert.equal(listed.has(done), false, 'completou 8 meses');
  assert.equal(listed.has(soon), true);
  const other = new Set((await calendarOf(usual.id)).map((row) => row.animalId));
  assert.ok(other.has(done) && other.has(soon), 'as outras regras vão até a véspera dos 9');
  assert.equal(await count(brucellosis), before[0] + 1);
  assert.equal(await count(usual), before[1] + 2);

  // A agenda dos indicadores segue a mesma conta.
  const { rows: agenda } = await db.query(
    `${CALENDAR} SELECT protocol_id AS rule, animal_id AS animal FROM judged WHERE animal_id = ANY($4)`,
    [farmRow.org, farmRow.id, farmRow.timezone, [done, soon]]);
  assert.deepEqual(agenda.filter((row) => row.rule === brucellosis.id).map((row) => row.animal), [soon]);
  assert.equal(agenda.filter((row) => row.rule === usual.id).length, 2);
});
