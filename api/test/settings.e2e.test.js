const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Ajustes da organização e preferências da pessoa, numa organização só deste teste. */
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
const platform = uuidv7();
const ids = {};
let boss;
let oper;
let driver;
let partial;
let admin;
let outsider;

const day = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
  .format(new Date(Date.now() + days * 86_400_000));

async function call(method, path, token, body, headers) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method,
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.ok(response.status < 500, `${path}: ${response.status} ${text}`);
  return { status: response.status, body: text ? JSON.parse(text) : null };
}
const settings = async (token) => (await call('GET', '/settings', token)).body.data;
const change = (values, token = boss, headers) => call('PATCH', '/settings', token, { values }, headers);
const alert = async (key) => (await call('GET', '/alerts', boss)).body.data.find((item) => item.key === key);

async function person(name, roles, organization = org) {
  const id = randomUUID();
  const email = `${name}-${run}@ajustes.example`;
  ids[name] = id;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, $3, $4::text, $4::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, organization, name, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '9 days')`, [id, organization, role]);
  }
  return id;
}
const enter = async (name) => (await call('POST', '/auth/dev-login', null,
  { email: `${name}-${run}@ajustes.example`, password: 'campo-joao', web: true })).body.accessToken;

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Org dos ajustes', 'PRODUCER'), ($2, 'Plataforma dos ajustes', 'FOUNDATION')`, [org, platform]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda dos Ajustes', 'Jataí', 'GO')`, [farm, org]);
  await person('chefe', ['PROD', 'ADMO', 'OPER']);
  await person('curral', ['OPER']);
  await person('motorista', ['TRAN']);
  await person('parcial', ['PROD']);
  await person('plataforma', ['ADMP'], platform);
  await db.query(
    'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
    [ids.parcial, org, farm]);
  [boss, oper, driver, partial, admin] = await Promise.all(
    ['chefe', 'curral', 'motorista', 'parcial', 'plataforma'].map(enter));
  outsider = (await call('POST', '/auth/dev-login', null,
    { email: 'joao@santarita.example', password: 'campo-joao', web: true })).body.accessToken;
});

after(() => db.end());

test('sem nada salvo vale o padrão, e todos leem', async () => {
  const mine = await settings(boss);
  assert.equal(mine.canEdit, true);
  assert.deepEqual(mine.values, mine.defaults);
  assert.equal(mine.values['alerts.documentDays'], 30);
  for (const token of [oper, driver, partial]) {
    const read = await settings(token);
    assert.equal(read.canEdit, false);
    assert.deepEqual(read.values, mine.values);
  }
  assert.equal((await call('GET', '/settings')).status, 401);
});

test('só muda quem administra a conta inteira', async () => {
  for (const token of [oper, driver, partial, admin]) {
    assert.equal((await change({ 'alerts.gtaDays': 5 }, token)).status, 403);
  }
  const support = (await call('POST', `/platform/clients/${org}/support`, admin,
    { reason: 'conferir os ajustes', minutes: 30 })).body.data;
  const headers = { 'x-support-session': support.id };
  assert.equal((await call('GET', '/settings', admin, undefined, headers)).body.data.canEdit, false);
  assert.equal((await change({ 'alerts.gtaDays': 5 }, admin, headers)).body.code, 'ERR-SUPPORT-LIMIT');
  assert.equal((await settings(boss)).values['alerts.gtaDays'], 2);
});

test('valor fora da faixa ou chave desconhecida é recusado', async () => {
  const grade = (score, extra) => ({ score, label: `Nota ${score}`, adjustPct: 0, ...extra });
  const bad = [
    {}, { nada: 1 }, { constructor: 1 }, { 'alerts.documentDays': 0 }, { 'alerts.documentDays': '30' },
    { 'alerts.gtaDays': 1.5 }, { 'alerts.noWeightDays': null }, { 'herd.targetWeightKg': 5 },
    { 'shipment.requireGta': 'OFF' }, { 'tracking.enabled': 'sim' }, { 'tracking.intervalSeconds': 45 },
    { 'trough.scale': [grade(0), grade(1)] },
    { 'trough.scale': [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((score) => grade(score)) },
    { 'trough.scale': [grade(0), grade(2), grade(1)] },
    { 'trough.scale': [grade(0), grade(0.3), grade(1)] },
    { 'trough.scale': [grade(0), grade(1), grade(6)] },
    { 'trough.scale': [grade(0), grade(1), grade(2, { label: '  ' })] },
    { 'trough.scale': [grade(0), grade(1), grade(2, { label: 'x'.repeat(61) })] },
    { 'trough.scale': [grade(0), grade(1), grade(2, { adjustPct: 25 })] },
    { 'trough.scale': [grade(0), null, grade(2)] },
    // Um valor ruim derruba o pedido inteiro.
    { 'alerts.gtaDays': 9, 'alerts.examDays': 999 },
  ];
  for (const values of bad) assert.equal((await change(values)).status, 400, JSON.stringify(values));
  const { values, defaults } = await settings(boss);
  assert.deepEqual(values, defaults);
});

test('o prazo muda a conta e o texto do aviso, só nesta organização', async () => {
  await db.query(
    `INSERT INTO core.document (id, organization_id, document_class, title, file_name, mime_type,
        size_bytes, sha256, valid_until, created_by)
     VALUES ($1, $2, 'LICENSE', 'Doc', 'd.pdf', 'application/pdf', 1, repeat('a', 64), $3, $4)`,
    [uuidv7(), org, day(45), ids.chefe]);
  await db.query(
    `INSERT INTO core.device (id, organization_id, kind, status, last_seen_at)
     VALUES ($1, $2, 'MOBILE', 'ACTIVE', now() - interval '3 days')`, [randomUUID(), org]);
  assert.equal(await alert('documents'), undefined);
  assert.equal(await alert('silent-devices'), undefined);

  assert.equal((await change({ 'alerts.documentDays': 60, 'alerts.silentDeviceDays': 1 })).status, 200);
  const documents = await alert('documents');
  assert.equal(documents.count, 1);
  assert.equal(documents.detail, 'Vence em até 60 dias.');
  assert.equal((await alert('silent-devices')).title, 'aparelho sem dar sinal há 1 dia');
  assert.equal((await settings(outsider)).values['alerts.documentDays'],
    (await settings(outsider)).defaults['alerts.documentDays']);
});

test('peso de venda avisa, e tirar o peso tira o aviso', async () => {
  const animalId = uuidv7();
  const record = async (eventType, payload) => {
    const verdict = (await call('POST', '/events/web', boss, { eventType, animalId, payload })).body;
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  };
  await record('REGISTER_ANIMAL', { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED' });
  await record('WEIGHING', { weightKg: 510, weightSource: 'SCALE' });
  assert.equal(await alert('sale-weight'), undefined);
  await change({ 'herd.targetWeightKg': 500 });
  assert.equal((await alert('sale-weight')).count, 1);
  await change({ 'herd.targetWeightKg': 511 });
  assert.equal(await alert('sale-weight'), undefined);
  assert.equal((await change({ 'herd.targetWeightKg': null })).body.data.values['herd.targetWeightKg'], null);
  assert.equal((await settings(boss)).values['herd.targetWeightKg'], null);
});

test('escala do cocho volta como foi salva e a mudança fica na auditoria', async () => {
  const scale = [
    { score: 0, label: 'Limpo', adjustPct: 5 }, { score: 1.5, label: ' Sobrou ', adjustPct: -10 },
    { score: 4, label: 'Cheio', adjustPct: null },
  ];
  await change({ 'trough.scale': scale, 'shipment.requireGta': 'BLOCK', 'alerts.gtaDays': 2 });
  const saved = (await settings(oper)).values;
  assert.deepEqual(saved['trough.scale'], scale.map((grade) => ({ ...grade, label: grade.label.trim() })));
  assert.equal(saved['shipment.requireGta'], 'BLOCK');

  const book = async () => (await call('GET', '/audit', boss)).body.data.filter((item) => item.action === 'SETTINGS_UPDATED');
  const entries = await book();
  assert.deepEqual(entries[0].detail.changed, ['trough.scale', 'shipment.requireGta'], 'o que ficou igual não entra');
  assert.equal(entries[0].detail.before['shipment.requireGta'], 'WARN');
  assert.equal(entries[0].detail.after['shipment.requireGta'], 'BLOCK');
  await change({ 'shipment.requireGta': 'BLOCK' });
  assert.equal((await book()).length, entries.length, 'salvar igual não anota nada');
});

test('avisos que a pessoa pode receber, com o prazo dela', async () => {
  const kinds = async (token) => (await call('GET', '/alerts/kinds', token)).body.data;
  const mine = await kinds(boss);
  assert.equal(mine.find((item) => item.key === 'documents').detail, 'Vence em até 60 dias.');
  assert.ok(mine.some((item) => item.key === 'silent-devices'));
  assert.ok(!(await kinds(oper)).some((item) => item.key === 'silent-devices'));
  assert.deepEqual((await kinds(driver)).map((item) => item.key).sort(), ['gta-expiring', 'late-shipment', 'no-gta']);
});

test('preferência é da pessoa, junta por chave e recusa o que não conhece', async () => {
  const mine = async (token = boss) => (await call('GET', '/me/preferences', token)).body.data;
  const save = (body, token = boss) => call('PATCH', '/me/preferences', token, body);
  assert.deepEqual(await mine(), {});
  const appearance = { size: 18, ink: 'preto', theme: 'dark' };
  await Promise.all([save({ appearance }), save({ mutedAlerts: ['no-chip'] }), save({ toursDone: ['painel'] })]);
  await save({ motion: 'menos', startPage: '/rebanho', checklistHidden: true });
  assert.deepEqual(await mine(), {
    appearance, mutedAlerts: ['no-chip'], toursDone: ['painel'], motion: 'menos', startPage: '/rebanho', checklistHidden: true,
  });
  assert.deepEqual(await mine(oper), {});
  for (const body of [
    {}, { outra: 1 }, { appearance: { size: 99, ink: 'preto', theme: 'dark' } }, { appearance: { size: 15 } },
    { appearance: null }, { startPage: 'https://fora.example' }, { startPage: '//fora.example' },
    { mutedAlerts: 'no-chip' }, { mutedAlerts: ['<b>'] }, { motion: 'muito' }, { checklistHidden: 'sim' },
  ]) {
    assert.equal((await save(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await save({ motion: 'normal' }, driver)).status, 200);
});

test('resumo do perfil conta só o que é da pessoa', async () => {
  const summary = async (token) => (await call('GET', '/me/summary', token)).body.data;
  const mine = await summary(boss);
  assert.deepEqual(mine.types, [{ type: 'REGISTER_ANIMAL', count: 1 }, { type: 'WEIGHING', count: 1 }]);
  assert.equal(mine.days.length, 30);
  assert.equal(mine.days.at(-1).count, 2);
  assert.ok(mine.since);
  assert.equal(mine.passwordChangedAt, null);
  assert.deepEqual((await summary(oper)).types, []);
});
