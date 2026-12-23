const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Leitura de cocho: a nota vira sugestão de trato, sem subir mais de uma vez a cada 3 dias. */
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

const SCALE = { 0: 5, 0.5: 0, 1: 0, 2: -20, 3: null };
let farm;

async function call(path, token, body, headers) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  assert.ok(response.status < 500, `${path}: ${response.status} ${JSON.stringify(json)}`);
  return { status: response.status, body: json };
}

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).body.accessToken;

async function newPaddock(name, property = PROPERTY) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.paddock (id, property_id, name, geom)
     VALUES ($1, $2, $3, ST_GeomFromText('POLYGON((-51 -17,-51.001 -17,-51.001 -17.001,-51 -17))', 4674))`,
    [id, property, `${name} ${id.slice(-6)}`]);
  return id;
}

/** `ago` = quantos dias atrás a leitura foi feita. */
function record(token, paddockId, score, { ago = 0, moment = 'MORNING', offeredKg, note, headers } = {}) {
  const adjustPct = SCALE[score] ?? undefined;
  return call('/events/web', token, {
    eventType: 'TROUGH_READING',
    subjectId: paddockId,
    occurredAt: new Date(Date.now() - ago * 86_400_000).toISOString(),
    payload: { paddockId, score, meaning: `Nota ${score}`, moment, adjustPct, offeredKg, note },
  }, headers);
}

async function read(paddockId, score, options) {
  const { body } = await record(farm, paddockId, score, options);
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
}

const todayOf = async (paddockId, token = farm) =>
  (await call('/trough/today', token)).body.data.paddocks.find((paddock) => paddock.id === paddockId);

async function person(role, { organization = ORG, farms = [] } = {}) {
  const id = uuidv7();
  const email = `cocho-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa do cocho', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, organization, email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, organization, role]);
  for (const property of farms) {
    await db.query(
      `INSERT INTO core.user_property_binding (user_id, organization_id, property_id)
       VALUES ($1, $2, $3)`, [id, organization, property]);
  }
  return login(email, 'campo-joao');
}

before(async () => {
  farm = await login('joao@santarita.example', 'campo-joao');
});

after(() => db.end());

test('o aumento só aparece na terceira manhã seguida de cocho lambido', async () => {
  const paddock = await newPaddock('Confinamento');
  await read(paddock, 0, { ago: 2, offeredKg: 500 });
  await read(paddock, 0, { ago: 1, offeredKg: 500 });

  let state = await todayOf(paddock);
  assert.equal(state.cleanDays, 2);
  assert.equal(state.suggestion, null, 'leitura de ontem não manda no trato de hoje');
  assert.deepEqual(state.today, {});

  await read(paddock, 0, { offeredKg: 500, note: 'limpo cedo' });
  state = await todayOf(paddock);
  assert.equal(state.cleanDays, 3);
  assert.equal(state.suggestion.adjustPct, 5);
  assert.equal(state.suggestion.offeredKg, 525);
  assert.match(state.suggestion.text, /^Aumentar 5%/);
  assert.equal(state.today.MORNING.note, 'limpo cedo');
  assert.equal(state.last.id, state.today.MORNING.id);
  assert.equal(state.animals, 0);
});

test('a leitura da manhã manda no trato do dia; a da noite não troca o conselho', async () => {
  const paddock = await newPaddock('Duas vezes');
  await read(paddock, 0, { ago: 2, offeredKg: 500 });
  await read(paddock, 0, { ago: 1, offeredKg: 500 });
  await read(paddock, 0, { offeredKg: 500 });
  await read(paddock, 0, { moment: 'NIGHT', offeredKg: 525 });
  const { suggestion } = await todayOf(paddock);
  assert.equal(suggestion.adjustPct, 5);
  assert.equal(suggestion.offeredKg, 525);
  assert.match(suggestion.text, /^Aumentar 5%/);
});

test('duas manhãs não bastam e a tela recebe o porquê', async () => {
  const paddock = await newPaddock('Recria');
  await read(paddock, 0, { ago: 1 });
  await read(paddock, 0);
  const { suggestion } = await todayOf(paddock);
  assert.equal(suggestion.adjustPct, 0);
  assert.equal(suggestion.offeredKg, null);
  assert.match(suggestion.text, /^Manter\. .*2 de 3/);
});

test('trato que subiu recomeça a contagem', async () => {
  const paddock = await newPaddock('Subiu');
  for (const ago of [3, 2, 1]) await read(paddock, 0, { ago, offeredKg: 500 });
  await read(paddock, 0, { offeredKg: 525 });
  const state = await todayOf(paddock);
  assert.equal(state.cleanDays, 1);
  assert.equal(state.suggestion.adjustPct, 0);
  assert.equal(state.suggestion.offeredKg, 525);
});

test('quantidade conhecida que não subiu continua pedindo o aumento', async () => {
  const paddock = await newPaddock('Nao subiu');
  for (const ago of [3, 2, 1, 0]) await read(paddock, 0, { ago, offeredKg: 500 });
  const state = await todayOf(paddock);
  assert.equal(state.cleanDays, 4);
  assert.equal(state.suggestion.adjustPct, 5);
});

test('sem a quantidade, o aumento da terceira manhã é dado como feito', async () => {
  const paddock = await newPaddock('Sem quilo');
  for (const ago of [3, 2, 1, 0]) await read(paddock, 0, { ago });
  const state = await todayOf(paddock);
  assert.equal(state.cleanDays, 1);
  assert.equal(state.suggestion.adjustPct, 0);
});

test('manhã sem leitura quebra a sequência; tarde e noite não contam', async () => {
  const gap = await newPaddock('Buraco');
  await read(gap, 0, { ago: 3 });
  await read(gap, 0, { ago: 1 });
  await read(gap, 0);
  assert.equal((await todayOf(gap)).cleanDays, 2);

  const night = await newPaddock('Noite');
  for (const ago of [2, 1, 0]) await read(night, 0, { ago, moment: 'NIGHT' });
  const state = await todayOf(night);
  assert.equal(state.cleanDays, 0);
  assert.match(state.suggestion.text, /depois de 3 manhãs/);
  assert.equal(state.suggestion.adjustPct, 0);
});

test('a nota lida de novo no mesmo momento é a que vale', async () => {
  const paddock = await newPaddock('De novo');
  await read(paddock, 2, { offeredKg: 400 });
  await read(paddock, 1, { offeredKg: 400 });
  const state = await todayOf(paddock);
  assert.equal(state.today.MORNING.score, 1);
  assert.deepEqual(state.suggestion, { adjustPct: 0, offeredKg: 400, text: 'Manter' });
});

test('sobra diminui o trato; muita sobra manda conferir', async () => {
  const less = await newPaddock('Sobrou');
  await read(less, 2, { offeredKg: 300 });
  assert.deepEqual((await todayOf(less)).suggestion, { adjustPct: -20, offeredKg: 240, text: 'Diminuir 20%' });

  const check = await newPaddock('Muita sobra');
  await read(check, 3, { offeredKg: 300 });
  assert.deepEqual((await todayOf(check)).suggestion,
    { adjustPct: null, offeredKg: null, text: 'Confira a leitura antes de mudar o trato' });
});

test('histórico vem com nome do pasto, quem leu e só os dias pedidos', async () => {
  const paddock = await newPaddock('Historico');
  await read(paddock, 1, { ago: 20 });
  await read(paddock, 0.5, { ago: 1, offeredKg: 120.5 });
  const mine = async (query) => (await call(`/trough/readings${query}`, farm)).body.data
    .filter((reading) => reading.paddockId === paddock);
  const [recent, ...rest] = await mine('');
  assert.equal(rest.length, 0);
  assert.equal(recent.score, 0.5);
  assert.equal(recent.offeredKg, 120.5);
  assert.equal(recent.adjustPct, 0);
  assert.match(recent.paddockName, /^Historico/);
  assert.ok(recent.recordedBy);
  assert.equal((await mine('?days=30')).length, 2);
  assert.equal((await call('/trough/readings?days=0', farm)).status, 400);
  assert.equal((await call('/trough/readings?days=500', farm)).status, 400);

  const { scale } = (await call('/trough/today', farm)).body.data;
  assert.equal(scale[0].label, 'Cocho lambido');
});

test('nota fora da escala não grava', async () => {
  const paddock = await newPaddock('Errada');
  assert.equal((await record(farm, paddock, 0.3)).body.code, 'ERR-COC-001');
  assert.equal(await todayOf(paddock), undefined);
});

test('motorista, outra organização e outra fazenda não leem o cocho', async () => {
  const paddock = await newPaddock('Protegido');
  await read(paddock, 1);

  const driver = await person('TRAN');
  for (const path of ['/trough/today', '/trough/readings']) {
    assert.equal((await call(path, driver)).status, 403);
  }
  assert.equal((await record(driver, paddock, 1)).status, 403);

  const organization = uuidv7();
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, 'Outra do cocho', 'PRODUCER')`,
    [organization]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda de fora', 'Jataí', 'GO')`, [uuidv7(), organization]);
  const stranger = await person('PROD', { organization });
  assert.equal(await todayOf(paddock, stranger), undefined);
  assert.deepEqual((await call('/trough/readings', stranger)).body.data, []);
  assert.equal((await record(stranger, paddock, 0)).body.status, 'REJECTED');
  assert.equal((await call('/trough/today', stranger, null, { 'x-property-id': PROPERTY })).status, 403);

  const second = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Retiro do cocho', 'Jataí', 'GO')`, [second, ORG]);
  const elsewhere = await newPaddock('Do retiro', second);
  const local = await person('OPER', { farms: [second] });
  await record(local, elsewhere, 1);
  assert.deepEqual((await call('/trough/readings', local)).body.data.map((reading) => reading.paddockId), [elsewhere]);
  assert.equal((await call('/trough/today', local, null, { 'x-property-id': PROPERTY })).status, 403);
  assert.equal(await todayOf(elsewhere), undefined);

  // Quem só consulta vê, mas não grava.
  const auditor = await person('AUDI');
  assert.ok(await todayOf(paddock, auditor));
  assert.equal((await record(auditor, paddock, 1)).status, 403);
});

test('o cocho diz os lotes que estão no pasto', async () => {
  const paddock = await newPaddock('Lotes');
  await read(paddock, 1);
  assert.deepEqual((await todayOf(paddock)).lots, [], 'pasto sem gado não tem lote');

  const animalId = uuidv7();
  const tag = `L${animalId.slice(-6)}`;
  const facts = [
    { eventType: 'REGISTER_ANIMAL', animalId, payload: {
      speciesCode: 'BOVINE', sex: 'F', birthType: 'BORN_ON_PROPERTY', birthDate: '2025-01-10', herdLot: 'Engorda do cocho',
      initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: tag }],
    } },
    { eventType: 'PADDOCK_CHANGE', animalId, payload: { paddockId: paddock } },
  ];
  for (const fact of facts) {
    const { body } = await call('/events/web', farm, { ...fact, occurredAt: new Date().toISOString() });
    assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
  }
  assert.deepEqual((await todayOf(paddock)).lots, ['Engorda do cocho']);
});
