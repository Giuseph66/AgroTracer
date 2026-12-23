const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { hashPassword } = require('../dist/auth/password.js');
const { COMPLETE_PLAN } = require('./helpers/farm.js');

/** Frestas de planos, limites e papéis próprios achadas em revisão (Doc 26 e Doc 7 §7). */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const PASSWORD = 'senha-de-teste';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, support, property, headers } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(support ? { 'x-support-session': support } : {}),
      ...(property ? { 'x-property-id': property } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* planilha e PDF não são JSON */ }
  return { status: response.status, body: json, text };
}
const ok = (response, status = 200) => {
  assert.equal(response.status, status, response.text);
  return response.body.data ?? response.body;
};
const refused = (response, status, code) => {
  assert.equal(response.status, status, response.text);
  if (code) assert.equal(response.body.code, code, response.text);
};
const login = async (email, password = PASSWORD, extra = { web: true }) =>
  ok(await call('/auth/dev-login', { body: { email, password, ...extra } }), 201);

let platform;

const newPlan = async (name, features = {}, limits = {}) =>
  ok(await call('/platform/plans', { token: platform, body: { name: `${name} ${stamp}`, features, limits } }), 201);
const assign = async (client, planId, extra = {}) =>
  ok(await call(`/platform/clients/${client.id}/plan`, { token: platform, method: 'PUT', body: { planId, ...extra } }));

/** Cliente novo com a primeira fazenda, como a tela da plataforma cria. */
async function newClient(name, planId = COMPLETE_PLAN) {
  const email = `${name}-${stamp}@fresta.example`;
  const made = ok(await call('/platform/clients', { token: platform, body: {
    legalName: `Fresta ${name} ${stamp}`, type: 'PRODUCER', admin: { name: `Dono ${name}`, email }, planId,
    property: { name: `Sede ${name}`, municipality: 'Jataí', uf: 'GO' },
  } }), 201);
  const { accessToken } = await login(email, made.admin.temporaryPassword);
  const client = { id: made.id, userId: made.admin.id, token: accessToken };
  client.farm = ok(await call('/properties', { token: accessToken }))[0].id;
  return client;
}

async function person(client, name, roles) {
  const email = `pessoa-${randomUUID()}@fresta.example`;
  const made = ok(await call('/admin/users', { token: client.token, body: { name, roles, email, password: PASSWORD } }), 201);
  return { id: made.id, email, token: (await login(email)).accessToken };
}

const web = (client, eventType, fields, token = client.token) =>
  call('/events/web', { token, property: client.farm, body: { eventType, ...fields } });
async function record(client, eventType, fields, token) {
  const verdict = ok(await web(client, eventType, fields, token));
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
}
async function animal(client) {
  const animalId = uuidv7();
  await record(client, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } });
  return animalId;
}
let vaccine;
/** Vacina precisa de um produto do catálogo do próprio cliente. */
async function vaccineFor(client) {
  const { code } = ok(await call('/catalog/vet-products', { token: client.token, body: {
    name: `Vacina ${uuidv7()}`, kind: 'VACCINE', withdrawalSlaughterDays: 0, withdrawalMilkDays: 0 } }), 201);
  vaccine = { payload: { productRef: code, dosage: '2 ml' } };
}

/** Celular pareado: manda fato pela fila, como o app. */
async function phone(client, userId) {
  const { code } = ok(await call(`/admin/users/${userId}/pairing-code`, { token: client.token, method: 'POST' }), 201);
  const session = ok(await call('/auth/pair', { body: { code, installationId: randomUUID() } }));
  const { principal, accessToken } = session;
  let sequence = 0;
  const send = async (eventType, { animalId, subjectId, payload, propertyId, at: when }) => {
    sequence += 1;
    const at = when ?? new Date().toISOString();
    const { results } = ok(await call('/sync/batches', { token: accessToken, body: {
      batchId: uuidv7(), deviceId: principal.deviceId, events: [{
        eventId: uuidv7(), schemaVersion: '1.0', eventType,
        subjectType: animalId ? 'ANIMAL' : 'PROPERTY', subjectId: animalId ?? subjectId ?? client.farm, animalId,
        occurredAt: at, recordedAt: at, organizationId: principal.organizationId, actorId: principal.actorId,
        deviceId: principal.deviceId, deviceSequence: sequence, appVersion: 'teste', propertyId: propertyId ?? client.farm,
        payload, payloadHash: payloadHash(payload), signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
      }] } }), 201);
    return results[0];
  };
  return { token: accessToken, send };
}

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  const email = `plataforma-fresta-${stamp}@soberano.example`;
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Plataforma Planos', $3::text, $3::text, $4)`, [id, rows[0].id, email, hashPassword(PASSWORD)]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMP', now())`, [id, rows[0].id]);
  platform = (await login(email)).accessToken;
});
after(() => db.end());


async function secondFarm(client, name = 'Retiro') {
  const asked = ok(await call('/properties/requests', { token: client.token, body: { name, municipality: 'Jataí', uf: 'GO' } }), 201);
  ok(await call(`/platform/property-requests/${asked.id}/decide`, { token: platform, body: { approve: true } }));
  return ok(await call('/properties', { token: client.token })).find((item) => item.name === name).id;
}
const role = async (client, name, baseRoles, limits) =>
  ok(await call('/admin/roles', { token: client.token, body: { name: `${name} ${uuidv7()}`, baseRoles, limits } }), 201);
/** Pessoa com papel próprio. */
async function limited(client, baseRoles, limits) {
  const custom = await role(client, 'Sob medida', baseRoles, limits);
  const email = `medida-${randomUUID()}@fresta.example`;
  const made = ok(await call('/admin/users', { token: client.token, body: {
    name: 'Sob Medida', roles: [], customRoleIds: [custom.id], email, password: PASSWORD } }), 201);
  return { id: made.id, email, token: (await login(email)).accessToken };
}
const hide = async (client, features) => assign(client, (await newPlan(`Some ${uuidv7()}`, features)).id);
const openOf = async (client) => ok(await call('/auth/me', { token: client.token })).plan.open;
async function dispatch(client, destination, count = 1) {
  const id = uuidv7();
  const animalIds = [];
  for (let at = 0; at < count; at++) animalIds.push(await animal(client));
  await record(client, 'SHIPMENT_DISPATCHED', { subjectId: id, payload: {
    shipmentId: id, animalIds, destinationPropertyId: destination, purpose: 'MANEJO' } });
  return { id, animalIds };
}
/** Quem recebe é a fazenda de destino. */
async function receive(client, farm, trip, readAnimalIds) {
  const verdict = ok(await web({ ...client, farm }, 'SHIPMENT_RECEIVED',
    { subjectId: trip.id, payload: { shipmentId: trip.id, readAnimalIds } }));
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
}
const upload = async (token, extra = '') => {
  const response = await fetch(`${BASE}/v1/documents?documentClass=GTA&title=Guia${extra}`, {
    method: 'POST', body: Buffer.from(`%PDF-1.4\n${uuidv7()}\n%%EOF`),
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
  });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
};

test('gerente com papel limitado e sem fazenda marcada não passa a ver a fazenda nova', async () => {
  const client = await newClient('gerente');
  const manager = await limited(client, ['ADMO'], { PEOPLE: 'READ' });
  const boss = await person(client, 'Outro dono', ['ADMO']);
  await secondFarm(client);
  const farms = async (who) => ok(await call('/properties', { token: who.token })).map((item) => item.id);
  assert.deepEqual(await farms(manager), [client.farm]);
  assert.equal((await farms(boss)).length, 2, 'administração sem corte segue vendo tudo');
});

test('registro recusado de área escondida: o administrador vê o mínimo e encerra; o resto não é avisado', async () => {
  const client = await newClient('recusado');
  await vaccineFor(client);
  const worker = await person(client, 'Peão', ['OPER']);
  const cel = await phone(client, worker.id);
  const verdict = await cel.send('VACCINATION', { animalId: uuidv7(), ...vaccine });
  assert.equal(verdict.status, 'CONFLICT', JSON.stringify(verdict));
  const boss = await person(client, 'Produtor', ['PROD']);
  await hide(client, { HEALTH: 'HIDE' });
  const warned = async (token) =>
    ok(await call('/alerts', { token, property: client.farm })).find((item) => item.key.startsWith('conflicts'))?.count ?? 0;
  const counted = async (token) => ok(await call('/dashboard', { token, property: client.farm })).conflicts;
  const list = async (token) => ok(await call('/sync/conflicts', { token }));

  assert.equal(await warned(boss.token), 0, 'não acende aviso que não abre');
  assert.equal(await counted(boss.token), 0);
  assert.deepEqual(await list(boss.token), []);

  assert.equal(await warned(client.token), 1);
  assert.equal(await counted(client.token), 1);
  const [item] = await list(client.token);
  assert.ok(item, 'o administrador vê que existe');
  assert.equal(item.restricted, true);
  assert.equal(item.detail.eventType, 'VACCINATION');
  assert.equal(item.actorName, 'Peão');
  assert.ok(!JSON.stringify(item).includes(vaccine.payload.productRef), 'sem o conteúdo recusado');
  const full = ok(await call(`/sync/conflicts/${item.id}`, { token: client.token }));
  assert.ok(!JSON.stringify(full).includes(vaccine.payload.productRef));
  ok(await call(`/sync/conflicts/${item.id}/resolve`, { token: client.token, body: { outcome: 'DISCARDED', note: 'conferido' } }));
  assert.equal(await warned(client.token), 0);
});

test('plano vencido: o documento da viagem que já saiu entra; o resto não', async () => {
  const client = await newClient('vencido');
  const farm = await secondFarm(client);
  const trip = await dispatch(client, farm);
  const stranger = await newClient('estranho');
  const theirs = await dispatch(stranger, await secondFarm(stranger));
  await assign(client, COMPLETE_PLAN, { expiresOn: '2020-01-01' });

  assert.equal((await upload(client.token)).status, 403);
  assert.equal((await upload(client.token, `&shipmentId=${theirs.id}`)).status, 403);
  const stored = await upload(client.token, `&shipmentId=${trip.id}`);
  assert.equal(stored.status, 201, stored.text);
  await record(client, 'DOCUMENT_ATTACHED', { subjectId: trip.id, payload: {
    documentId: stored.body.data.id, subjectType: 'SHIPMENT', subjectId: trip.id,
    documentClass: 'GTA', sha256: stored.body.data.sha256 } });
});

test('pedido de mudança não desativa a fazenda por baixo', async () => {
  const client = await newClient('desativa');
  const farm = await secondFarm(client);
  refused(await call('/properties/requests', { token: client.token, body: { propertyId: farm, uf: 'MT', active: false } }), 400);
  // Pedido antigo, gravado antes desta regra: aprovar não desativa.
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.property_request (id, organization_id, kind, property_id, data, requested_by)
     VALUES ($1, $2, 'CHANGE', $3, '{"uf":"MT","active":false}', $4)`, [id, client.id, farm, client.userId]);
  ok(await call(`/platform/property-requests/${id}/decide`, { token: platform, body: { approve: true } }));
  const { rows: [after_] } = await db.query('SELECT uf, active FROM core.property WHERE id = $1', [farm]);
  assert.deepEqual(after_, { uf: 'MT', active: true });
});

test('coisa aberta: recebimento com falta e carcaça sem corte', async () => {
  const client = await newClient('falta');
  const farm = await secondFarm(client);
  const trip = await dispatch(client, farm, 2);
  await receive(client, farm, trip, [trip.animalIds[0]]);
  const plant = await person(client, 'Planta', ['FRIG', 'PROD']);
  const cow = await animal(client);
  await record(client, 'SLAUGHTER', { animalId: cow, payload: {} }, plant.token);
  await record(client, 'CARCASS_CREATED', { animalId: cow, payload: { carcassWeightKg: 250 } }, plant.token);
  await hide(client, { SHIPMENTS: 'HIDE', SLAUGHTER: 'HIDE' });
  const open = await openOf(client);
  assert.ok(open.includes('SHIPMENTS'), 'o animal que faltou ainda se procura');
  assert.ok(open.includes('SLAUGHTER'), 'a carcaça ainda não foi cortada');
});

test('rascunho de outro cliente para a minha fazenda não muda o que vejo', async () => {
  const client = await newClient('destino');
  const other = await newClient('origem');
  ok(await call('/shipments/drafts', { token: other.token, property: other.farm,
    body: { destinationPropertyId: client.farm } }), 201);
  await hide(client, { SHIPMENTS: 'HIDE' });
  assert.deepEqual(await openOf(client), []);
  refused(await call('/shipments', { token: client.token }), 403, 'ERR-PLAN-OFF');
});

/** Entrada pelo aplicativo com e-mail e senha, num aparelho dado. */
const enter = (who, installationId) =>
  call('/auth/dev-login', { body: { email: who.email, password: PASSWORD, installationId } });

test('aparelho compartilhado não fura o limite de pessoas com celular, e quem já entrou continua', async () => {
  const client = await newClient('turma', (await newPlan('Um celular', {}, { phones: 1 })).id);
  const first = await person(client, 'Primeiro', ['OPER']);
  const second = await person(client, 'Segundo', ['OPER']);
  const code = async (who) => ok(await call(`/admin/users/${who.id}/pairing-code`, { token: client.token, method: 'POST' }), 201).code;
  const [one, two] = [await code(first), await code(second)];
  const shared = randomUUID();
  ok(await call('/auth/pair', { body: { code: one, installationId: shared } }));
  refused(await call('/auth/pair', { body: { code: two, installationId: shared } }), 409, 'ERR-PLAN-PHONES');
  refused(await enter(second, shared), 409, 'ERR-PLAN-PHONES');
  ok(await enter(first, shared), 201);
  ok(await enter(first, randomUUID()), 201);

  // Com duas vagas, os dois contam mesmo dividindo o aparelho.
  await assign(client, (await newPlan('Dois celulares', {}, { phones: 2 })).id);
  ok(await enter(second, shared), 201);
  assert.equal(ok(await call('/organization/plan', { token: client.token })).usage.phones, 2);
  await assign(client, (await newPlan('Um de novo', {}, { phones: 1 })).id);
  ok(await enter(first, shared), 201);
  ok(await enter(second, shared), 201);

  // Plano vencido: ninguém novo, nem no aparelho que a conta já usa.
  const third = await person(client, 'Terceiro', ['OPER']);
  await assign(client, COMPLETE_PLAN, { expiresOn: '2020-01-01' });
  refused(await enter(third, shared), 409, 'ERR-PLAN-EXPIRED');
  ok(await enter(first, shared), 201);
});

test('motorista sem vaga de celular: a recusa não deixa pessoa criada', async () => {
  const client = await newClient('motorista', (await newPlan('Cheio', {}, { phones: 1 })).id);
  await phone(client, (await person(client, 'Peão', ['OPER'])).id);
  const driver = ok(await call('/registry/drivers', { token: client.token, body: { name: 'Zé Motorista' } }), 201);
  const people = async () => ok(await call('/admin/users', { token: client.token })).length;
  const before_ = await people();
  refused(await call(`/registry/drivers/${driver.id}/access`, { token: client.token, method: 'POST' }), 409, 'ERR-PLAN-PHONES');
  assert.equal(await people(), before_);
});

test('fazenda desativada não recebe animal novo, nem pelo site nem pelo celular', async () => {
  const client = await newClient('parada');
  const farm = await secondFarm(client);
  const worker = await person(client, 'Peão', ['OPER']);
  // Trabalha nas duas fazendas.
  ok(await call(`/admin/users/${worker.id}`, { token: client.token, method: 'PATCH', body: { propertyIds: [] } }));
  const cel = await phone(client, worker.id);
  const before_ = new Date(Date.now() - 60_000).toISOString();
  const cow = await animal(client);
  ok(await call(`/properties/${farm}`, { token: client.token, method: 'PATCH', body: { active: false } }));
  const fact = { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' };
  const site = ok(await call('/events/web', { token: client.token, property: farm,
    body: { eventType: 'REGISTER_ANIMAL', animalId: uuidv7(), payload: fact } }));
  assert.deepEqual([site.status, site.code], ['CONFLICT', 'PROPERTY_INACTIVE'], JSON.stringify(site));
  const late = await cel.send('REGISTER_ANIMAL', { animalId: uuidv7(), propertyId: farm, payload: fact });
  assert.equal(late.status, 'CONFLICT', JSON.stringify(late));
  // Nem outro fato novo: aviso e peso ditos desta fazenda.
  const boss = await person(client, 'Técnico', ['TECN']);
  ok(await call(`/admin/users/${boss.id}`, { token: client.token, method: 'PATCH', body: { propertyIds: [] } }));
  for (const body of [
    { eventType: 'FIELD_NOTICE', payload: { kind: 'BROKEN_FENCE' } },
    { eventType: 'WEIGHING', animalId: cow, payload: { weightKg: 300, weightSource: 'SCALE' } },
  ]) {
    const verdict = ok(await call('/events/web', { token: boss.token, property: farm, body }));
    assert.equal(verdict.code, 'PROPERTY_INACTIVE', `${body.eventType}: ${JSON.stringify(verdict)}`);
  }
  // O que foi anotado antes de desativar continua entrando.
  const early = await cel.send('REGISTER_ANIMAL', { animalId: uuidv7(), propertyId: farm, at: before_, payload: fact });
  assert.equal(early.status, 'ACCEPTED', JSON.stringify(early));
  // Como destino de viagem nova já era recusada.
  const trip = uuidv7();
  const sent = ok(await web(client, 'SHIPMENT_DISPATCHED', { subjectId: trip, payload: {
    shipmentId: trip, animalIds: [await animal(client)], destinationPropertyId: farm, purpose: 'MANEJO' } }));
  assert.equal(sent.code, 'ERR-MOV-007', JSON.stringify(sent));
});

test('dossiê e relatórios respeitam o papel próprio e o "não aparece"', async () => {
  const client = await newClient('dossie');
  await vaccineFor(client);
  const cow = await animal(client);
  await record(client, 'VACCINATION', { animalId: cow, ...vaccine });
  const farm = await secondFarm(client);
  const trip = await dispatch(client, farm);
  await receive(client, farm, trip, trip.animalIds);
  const reader = await limited(client, ['PROD'], { HEALTH: 'NONE', SHIPMENTS: 'NONE' });
  const as = (token, path) => call(path, { token, property: client.farm });

  const dossier = async (token) => (await as(token, `/reports/animals/${cow}.json`)).text;
  const moves = async (token) => {
    const { rows, summary } = ok(await as(token, '/reports/tables/movements'));
    return JSON.stringify([rows, summary]);
  };
  assert.ok((await dossier(client.token)).includes('VACCINATION'));
  assert.ok((await moves(client.token)).includes('embarque'));
  const whole = ok(await as(client.token, '/reports/tables/movements'));

  assert.ok(!(await dossier(reader.token)).includes('VACCINATION'));
  assert.ok(!(await as(reader.token, `/reports/animals/${cow}.pdf`)).text.includes('Vacina'));
  refused(await as(reader.token, '/reports/tables/health'), 403);
  refused(await as(reader.token, '/reports/sheets/health'), 403);
  assert.ok(!(await moves(reader.token)).includes('embarque'));
  const cut = ok(await as(reader.token, '/reports/tables/movements'));
  // O saldo continua fechando: as mesmas linhas, sem dizer que foi viagem.
  assert.equal(cut.rows.length, whole.rows.length);
  assert.deepEqual(cut.summary.filter((item) => item.label.startsWith('Animais')), whole.summary.filter((item) => item.label.startsWith('Animais')));

  await hide(client, { HEALTH: 'HIDE', PADDOCKS: 'HIDE', LOTS: 'HIDE' });
  assert.ok(!(await dossier(client.token)).includes('VACCINATION'));
  refused(await as(client.token, '/reports/tables/health'), 403);
  const sheet = (await as(client.token, '/reports/animals.csv')).text;
  assert.ok(sheet.includes('Brinco') && !sheet.includes('Pasto') && !sheet.includes('Lote'), sheet.split('\n')[0]);
});

test('cópia de segurança traz os papéis próprios', async () => {
  const client = await newClient('copia');
  const worker = await limited(client, ['OPER'], { HEALTH: 'NONE' });
  const copy = JSON.parse((await call('/organization/backup', { token: client.token })).text);
  assert.equal(copy.papeis?.length, 1);
  assert.deepEqual(copy.papeis[0].versions[0].limits, { HEALTH: 'NONE' });
  assert.deepEqual(copy.papeis[0].versions[0].base_roles, ['OPER']);
  const saved = copy.pessoas.find((item) => item.id === worker.id);
  assert.deepEqual(saved.custom_roles, [copy.papeis[0].id]);
  assert.deepEqual(saved.roles, ['OPER']);
});
