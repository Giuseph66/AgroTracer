const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt, randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { newFarm } = require('./helpers/farm.js');

/** Organização, propriedades, troca da própria senha e cópia dos dados. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const ORG = '22222222-2222-4222-8222-222222222222';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const stamp = Date.now();
const other = { org: uuidv7(), property: uuidv7(), animal: uuidv7(), name: `Fazenda Alheia ${stamp}` };
const sessions = {};

async function call(path, token, body, method, headers = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  assert.ok(response.status < 500, `${path}: ${response.status} ${text}`);
  return { status: response.status, body: text ? JSON.parse(text) : null, text };
}

const login = (email, password) => call('/auth/dev-login', null, { email, password, web: true });
const patch = (path, token, body) => call(path, token, body, 'PATCH');

/** Pessoa descartável com a senha do laboratório: o teste nunca mexe no João. */
async function person(org, roles, { password = true } = {}) {
  const id = randomUUID();
  const email = `${id.slice(0, 8)}-${stamp}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa de teste', $3::text, $3::text,
            CASE WHEN $4 THEN password_hash END
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email, password]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
  return { id, email };
}
const session = async (org, roles) =>
  (await login((await person(org, roles)).email, 'campo-joao')).body.accessToken;

const farmFor = async (token, extra = {}) => newFarm(
  db, (await call('/auth/me', token)).body.data.organizationId,
  { name: `Sítio ${stamp}-${randomInt(1e6)}`, ...extra });
const farmOf = async (token, id) =>
  (await call('/properties', token)).body.data.find((property) => property.id === id);
const register = async (token, property, animalId, payload = {}) => {
  const { body } = await call('/events/web', token, {
    eventType: 'REGISTER_ANIMAL', animalId,
    payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload },
  }, 'POST', { 'x-property-id': property });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
};

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, $2, 'PRODUCER')`, [other.org, `Organização alheia ${stamp}`]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf, lat, lon, official_property_code)
     VALUES ($1, $2, $3, 'Jataí', 'GO', -17.88, -51.72, $4)`,
    [other.property, other.org, other.name, `SEGREDO-${stamp}`]);
  sessions.admin = await session(ORG, ['ADMO', 'PROD', 'OPER']);
  sessions.oper = await session(ORG, ['OPER']);
  sessions.stranger = await session(other.org, ['ADMO', 'PROD', 'OPER']);
  await register(sessions.stranger, other.property, other.animal, {
    initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: `ALHEIO-${stamp}` }],
  });
});

after(() => db.end());

test('organização: lê, grava, apaga campo opcional e audita sem o telefone', async () => {
  const before = (await call('/organization', sessions.admin)).body.data;
  const changed = await patch('/organization', sessions.admin, {
    tradeName: '  Santa Rita  ', phone: '64 99999-0000', municipality: 'Rio Verde', uf: 'GO',
    email: 'contato@santarita.example',
  });
  assert.equal(changed.status, 200, changed.text);
  assert.equal(changed.body.data.tradeName, 'Santa Rita');
  assert.equal((await call('/organization', sessions.admin)).body.data.phone, '64 99999-0000');

  const cleared = await patch('/organization', sessions.admin, { phone: '' });
  assert.equal(cleared.body.data.phone, null);
  assert.equal(cleared.body.data.tradeName, 'Santa Rita', 'o que não foi enviado fica');
  assert.equal(cleared.body.data.legalName, before.legalName);

  const { rows } = await db.query(
    `SELECT detail::text FROM core.audit_log
      WHERE organization_id = $1 AND action = 'ORGANIZATION_UPDATED'`, [ORG]);
  assert.ok(rows.length >= 2);
  assert.ok(!rows.some((row) => row.detail.includes('99999')));
});

test('organização: entrada ruim é 400 e papel sem permissão é 403', async () => {
  for (const body of [
    { legalName: null }, { legalName: '  ' }, { legalName: 7 }, { cnpj: '123' },
    { uf: 'ZZ' }, { email: 'x' }, { phone: 5 }, { orgType: 'AUDIT' }, {},
  ]) {
    const response = await patch('/organization', sessions.admin, body);
    assert.equal(response.status, 400, `${JSON.stringify(body)} ${response.text}`);
  }
  assert.equal((await call('/organization', sessions.oper)).status, 403);
  assert.equal((await patch('/organization', sessions.oper, { phone: '1' })).status, 403);
  // Cada um lê só a própria.
  const theirs = (await call('/organization', sessions.stranger)).body.data;
  assert.equal(theirs.id, other.org);
});

test('propriedade: edita, guarda o ponto e não vaza para outra organização', async () => {
  const id = await farmFor(sessions.admin);
  const code = `COD-${stamp}`;
  // Inscrição e código oficial só mudam com a plataforma (Doc 26).
  const locked = await patch(`/properties/${id}`, sessions.admin, { officialPropertyCode: code });
  assert.equal(locked.body.code, 'ERR-PLAN-FARM-APPROVAL', locked.text);
  await db.query('UPDATE core.property SET state_registration = $2, official_property_code = $3 WHERE id = $1',
    [id, `IE${stamp}`, code]);
  const response = await patch(`/properties/${id}`, sessions.admin, {
    name: `Retiro ${stamp}`, stateRegistration: `IE${stamp}`, lat: -17.879123, lon: -51.714456,
  });
  assert.equal(response.status, 200, response.text);
  const saved = await farmOf(sessions.admin, id);
  assert.deepEqual([saved.name, saved.lat, saved.lon, saved.active], [`Retiro ${stamp}`, -17.879123, -51.714456, true]);

  // Pelo nome não se descobre fazenda de outro cliente; pelo código oficial, sim.
  assert.deepEqual((await call(`/properties/search?q=Retiro ${stamp}`, sessions.stranger)).body.data, []);
  const found = (await call(`/properties/search?q=${code}`, sessions.stranger)).body.data;
  assert.equal(found.length, 1);
  assert.deepEqual(Object.keys(found[0]).sort(), ['id', 'municipality', 'name', 'own', 'uf']);

  await db.query('UPDATE core.property SET state_registration = NULL WHERE id = $1', [id]);
  await patch(`/properties/${id}`, sessions.admin, { lat: null, lon: null, stateRegistration: '' });
  const cleared = await farmOf(sessions.admin, id);
  assert.deepEqual([cleared.lat, cleared.lon, cleared.stateRegistration], [null, null, null]);

  assert.equal((await patch(`/properties/${id}`, sessions.stranger, { name: 'Tomei' })).status, 404);
  assert.equal((await patch(`/properties/${other.property}`, sessions.admin, { name: 'Tomei' })).status, 404);
  assert.equal((await patch(`/properties/${id}`, sessions.oper, { name: 'Outro' })).status, 403);
  for (const body of [
    { name: null }, { uf: null }, { municipality: 'a' }, { active: null }, { active: 'sim' },
    { lat: -10 }, { lat: -10, lon: null }, { lat: 91, lon: 0 }, { lat: 'x', lon: 'y' },
    { organizationId: other.org }, {},
  ]) {
    const bad = await patch(`/properties/${id}`, sessions.admin, body);
    assert.equal(bad.status, 400, `${JSON.stringify(body)} ${bad.text}`);
  }
  assert.equal((await patch('/properties/nao-e-id', sessions.admin, { name: 'xx' })).status, 400);
});

test('propriedade: não desativa com gado dentro nem a última em uso', async () => {
  const full = await farmFor(sessions.admin);
  await register(sessions.admin, full, uuidv7());
  const busy = await patch(`/properties/${full}`, sessions.admin, { active: false });
  assert.equal(busy.status, 409, busy.text);
  assert.match(busy.body.message, /1 animal/);
  assert.equal((await farmOf(sessions.admin, full)).active, true);

  const empty = await farmFor(sessions.admin);
  assert.equal((await patch(`/properties/${empty}`, sessions.admin, { active: false })).status, 200);
  assert.equal((await farmOf(sessions.admin, empty)).active, false);
  const found = (await call('/properties/search?q=Sítio', sessions.stranger)).body.data;
  assert.ok(!found.some((property) => property.id === empty), 'desativada não é destino');

  // A organização alheia só tem uma fazenda em uso.
  const only = await patch(`/properties/${other.property}`, sessions.stranger, { active: false });
  assert.equal(only.status, 409, only.text);
});

test('senha: troca a própria, confere a atual e audita sem a senha', async () => {
  const me = await person(ORG, ['OPER']);
  const token = (await login(me.email, 'campo-joao')).body.accessToken;
  assert.equal((await call('/auth/password', token)).body.data.canChange, true);

  const wrong = await call('/auth/password', token, { currentPassword: 'errada', newPassword: 'nova-senha-1' });
  assert.equal(wrong.status, 400, 'errar a senha atual não pode derrubar a sessão');
  for (const body of [
    { currentPassword: 'campo-joao', newPassword: 'curta' }, { newPassword: 'nova-senha-1' },
    { currentPassword: 'campo-joao', newPassword: 12345678 }, {},
  ]) {
    assert.equal((await call('/auth/password', token, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await call('/auth/password', null, { currentPassword: 'a', newPassword: 'nova-senha-1' })).status, 401);

  const ok = await call('/auth/password', token, { currentPassword: 'campo-joao', newPassword: 'nova-senha-1' });
  assert.equal(ok.status, 200, ok.text);
  assert.equal((await login(me.email, 'campo-joao')).status, 401);
  assert.equal((await login(me.email, 'nova-senha-1')).status, 201);

  const { rows } = await db.query(
    `SELECT row_to_json(l)::text AS line FROM core.audit_log l
      WHERE action = 'PASSWORD_CHANGED' AND actor_id = $1`, [me.id]);
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].line.includes('nova-senha-1') && !rows[0].line.includes('scrypt'));
});

test('senha: trava depois de muitos erros; sem senha não há o que trocar', async () => {
  const me = await person(ORG, ['OPER']);
  const token = (await login(me.email, 'campo-joao')).body.accessToken;
  const attempt = (currentPassword) =>
    call('/auth/password', token, { currentPassword, newPassword: 'nova-senha-1' });
  for (let i = 0; i < 10; i++) assert.equal((await attempt('errada')).status, 400);
  assert.equal((await attempt('campo-joao')).status, 429);

  const coded = await person(ORG, ['OPER']);
  const codedToken = (await login(coded.email, 'campo-joao')).body.accessToken;
  await db.query('UPDATE core.app_user SET password_hash = NULL WHERE id = $1', [coded.id]);
  assert.equal((await call('/auth/password', codedToken)).body.data.canChange, false);
  const refused = await call('/auth/password', codedToken, { currentPassword: 'x', newPassword: 'nova-senha-1' });
  assert.equal(refused.status, 400, refused.text);
});

test('cópia dos dados: tudo da organização, nada de segredo nem de outra', async () => {
  const mine = await farmFor(sessions.admin);
  const animalId = uuidv7();
  await register(sessions.admin, mine, animalId, {
    birthDate: '2024-03-05',
    initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: `MEU-${stamp}` }],
  });
  const response = await call('/organization/backup', sessions.admin);
  assert.equal(response.status, 200, response.text.slice(0, 300));
  const copy = response.body;
  assert.equal(copy.completo, true);
  assert.equal(copy.organizacao[0].id, ORG);
  assert.equal(copy.animais.find((animal) => animal.id === animalId).birth_date, '2024-03-05');
  assert.ok(copy.identificadores.some((item) => item.visual_tag_number === `MEU-${stamp}`));
  assert.ok(copy.fatos.some((fact) => fact.animal_id === animalId && fact.payload && fact.payload_hash));
  assert.ok(Array.isArray(copy.embarques) && Array.isArray(copy.documentos));
  for (const forbidden of [
    'scrypt$', 'password', 'code_hash', 'installation_id', 'public_key', 'oidc_subject',
    other.org, other.property, other.animal, other.name, `ALHEIO-${stamp}`, `SEGREDO-${stamp}`,
  ]) {
    assert.ok(!response.text.includes(forbidden), `a cópia trouxe ${forbidden}`);
  }
  const theirs = await call('/organization/backup', sessions.stranger);
  assert.ok(!theirs.text.includes(`MEU-${stamp}`) && !theirs.text.includes(ORG));
  assert.equal((await call('/organization/backup', sessions.oper)).status, 403);
  const { rows } = await db.query(
    `SELECT 1 FROM core.audit_log WHERE action = 'BACKUP_EXPORTED' AND organization_id = $1`, [ORG]);
  assert.ok(rows.length >= 1);
});

test('cópia dos dados: baixar pela metade não prende o banco', async () => {
  // Mais que o tamanho do pool de conexões.
  for (let i = 0; i < 15; i++) {
    const controller = new AbortController();
    const response = await fetch(`${BASE}/v1/organization/backup`, {
      headers: { authorization: `Bearer ${sessions.admin}` }, signal: controller.signal,
    });
    await response.body.getReader().read();
    controller.abort();
  }
  assert.equal((await call('/organization', sessions.admin)).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const { rows } = await db.query(
    `SELECT count(*)::int AS stuck FROM pg_stat_activity
      WHERE datname = current_database() AND state = 'idle in transaction'`);
  assert.equal(rows[0].stuck, 0);
});
