const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { hashPassword } = require('../dist/auth/password.js');
const { COMPLETE_PLAN } = require('./helpers/farm.js');

/** Planos e limites (Doc 26): o que a plataforma vende e o que o cliente alcança. */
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
  const email = `${name}-${stamp}@plano.example`;
  const made = ok(await call('/platform/clients', { token: platform, body: {
    legalName: `Plano ${name} ${stamp}`, type: 'PRODUCER', admin: { name: `Dono ${name}`, email }, planId,
    property: { name: `Sede ${name}`, municipality: 'Jataí', uf: 'GO' },
  } }), 201);
  const { accessToken } = await login(email, made.admin.temporaryPassword);
  const client = { id: made.id, userId: made.admin.id, token: accessToken };
  client.farm = ok(await call('/properties', { token: accessToken }))[0].id;
  return client;
}

async function person(client, name, roles) {
  const email = `pessoa-${randomUUID()}@plano.example`;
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
  const send = async (eventType, { animalId, subjectId, payload }) => {
    sequence += 1;
    const at = new Date().toISOString();
    const { results } = ok(await call('/sync/batches', { token: accessToken, body: {
      batchId: uuidv7(), deviceId: principal.deviceId, events: [{
        eventId: uuidv7(), schemaVersion: '1.0', eventType,
        subjectType: animalId ? 'ANIMAL' : 'PROPERTY', subjectId: animalId ?? subjectId ?? client.farm, animalId,
        occurredAt: at, recordedAt: at, organizationId: principal.organizationId, actorId: principal.actorId,
        deviceId: principal.deviceId, deviceSequence: sequence, appVersion: 'teste', propertyId: client.farm,
        payload, payloadHash: payloadHash(payload), signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
      }] } }), 201);
    return results[0];
  };
  return { token: accessToken, send };
}

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  const email = `plataforma-plano-${stamp}@soberano.example`;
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

test('cliente novo exige plano; cliente não mexe em plano nem decide pedido', async () => {
  const body = { legalName: `Sem ${stamp}`, type: 'PRODUCER', admin: { name: 'Dono', email: `sem-${stamp}@plano.example` } };
  assert.equal((await call('/platform/clients', { token: platform, body })).status, 400);
  const a = await newClient('a');
  const me = ok(await call('/auth/me', { token: a.token }));
  assert.equal(me.plan.name, 'Completo');
  assert.deepEqual(me.plan.states, {});
  for (const [path, options] of [
    ['/platform/plans', {}], [`/platform/clients/${a.id}/plan`, { method: 'PUT', body: { planId: null, confirmNoPlan: true } }],
    ['/platform/property-requests', {}],
    [`/platform/property-requests/${uuidv7()}/decide`, { body: { approve: true } }],
  ]) refused(await call(path, { token: a.token, ...options }), 403);
  // Voltar a "sem plano" pede confirmação.
  refused(await call(`/platform/clients/${a.id}/plan`, { token: platform, method: 'PUT', body: { planId: null } }), 400);
  await assign(a, null, { confirmNoPlan: true });
  assert.equal(ok(await call('/auth/me', { token: a.token })).plan.name, null);
});

test('três estados: usa grava, só consulta lê, não aparece some; nada se apaga', async () => {
  const client = await newClient('estados');
  await vaccineFor(client);
  const cow = await animal(client);
  await record(client, 'VACCINATION', { animalId: cow, ...vaccine });
  const vet = await person(client, 'Veterinária', ['VETE']);
  const operator = await person(client, 'Peão', ['OPER']);
  const cel = await phone(client, operator.id);
  const timeline = async () => ok(await call(`/animals/${cow}/timeline`, { token: client.token }));
  const hasVaccine = async () => JSON.stringify(await timeline()).includes('VACCINATION');

  await assign(client, (await newPlan('Consulta', { HEALTH: 'VIEW' })).id);
  ok(await call('/health/exams', { token: client.token }));
  refused(await web(client, 'VACCINATION', { animalId: cow, ...vaccine }), 403, 'ERR-PLAN-OFF');
  assert.ok(await hasVaccine());
  // Papel continua igual: o plano não entra nas áreas.
  assert.equal(ok(await call('/auth/me', { token: client.token })).areas.HEALTH, 'WRITE');

  await assign(client, (await newPlan('Some', { HEALTH: 'HIDE' })).id);
  refused(await call('/health/exams', { token: client.token }), 403, 'ERR-PLAN-OFF');
  refused(await call('/reports/tables/health', { token: client.token }), 403);
  assert.ok(!(await hasVaccine()));
  const events = ok(await call('/events', { token: client.token }));
  assert.ok(!events.some((item) => item.eventType === 'VACCINATION'));
  ok(await call('/dashboard', { token: client.token }));
  ok(await call('/alerts', { token: client.token }));
  assert.ok((await call('/organization/backup', { token: client.token })).text.includes('VACCINATION'), 'a cópia traz tudo');
  // Suporte obedece ao plano do cliente.
  const support = ok(await call(`/platform/clients/${client.id}/support`, { token: platform, body: { reason: 'conferir plano' } }), 201).id;
  refused(await call('/health/exams', { token: platform, support }), 403, 'ERR-PLAN-OFF');

  // O veterinário sem Sanidade ainda registra morte.
  await record(client, 'DEATH', { animalId: await animal(client), payload: { causeCategory: 'ACCIDENT' } }, vet.token);

  // O que foi feito no curral não se perde: entra e é contado à parte.
  const kept = await cel.send('VACCINATION', { animalId: cow, ...vaccine });
  assert.equal(kept.status, 'ACCEPTED', JSON.stringify(kept));
  const detail = ok(await call(`/platform/clients/${client.id}`, { token: platform }));
  assert.equal(detail.outside.find((item) => item.resource === 'HEALTH')?.count, 1);

  await assign(client, COMPLETE_PLAN);
  assert.ok(await hasVaccine());
});

test('sem chip no plano: trocar o número não é chip novo, e o chip lido no curral entra', async () => {
  const client = await newClient('brinco');
  const cow = uuidv7();
  const chip = `E2${Date.now()}`;
  await record(client, 'REGISTER_ANIMAL', { animalId: cow, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED',
    initialIdentifiers: [{ type: 'RFID', rfidCode: chip, visualTagNumber: '1' }] } });
  const [old] = ok(await call(`/animals/${cow}/identifiers`, { token: client.token }));
  await assign(client, (await newPlan('Sem chip', { CHIP: 'VIEW' })).id);

  const swap = (rfidCode, visualTagNumber, oldIdentifierId) => web(client, 'REIDENTIFICATION', { animalId: cow, payload: {
    oldIdentifierId, reason: 'DAMAGED', newIdentifier: { type: 'RFID', rfidCode, visualTagNumber } } });
  assert.equal(ok(await swap(chip, '2', old.id)).status, 'ACCEPTED');
  const current = ok(await call(`/animals/${cow}/identifiers`, { token: client.token })).find((item) => item.active);
  refused(await swap(`${chip}9`, '2', current.id), 403, 'ERR-PLAN-OFF');

  const cel = await phone(client, (await person(client, 'Peão', ['OPER'])).id);
  const read = uuidv7();
  const kept = await cel.send('REGISTER_ANIMAL', { animalId: read, payload: { speciesCode: 'BOVINE', sex: 'M', birthType: 'IMPORTED_RECORD',
    initialIdentifiers: [{ type: 'RFID', rfidCode: `${chip}7` }] } });
  assert.equal(kept.status, 'ACCEPTED', JSON.stringify(kept));
  const detail = ok(await call(`/platform/clients/${client.id}`, { token: platform }));
  assert.equal(detail.outside.find((item) => item.resource === 'CHIP')?.count, 1);
});

test('registro repetido devolve o mesmo veredicto, mesmo com o recurso já desligado', async () => {
  const client = await newClient('repetido');
  await vaccineFor(client);
  const body = { eventId: uuidv7(), eventType: 'VACCINATION', animalId: await animal(client), ...vaccine };
  const send = () => call('/events/web', { token: client.token, property: client.farm, body });
  assert.equal(ok(await send()).status, 'ACCEPTED');
  await assign(client, (await newPlan('Depois', { HEALTH: 'VIEW' })).id);
  const again = ok(await send());
  assert.deepEqual([again.status, again.duplicate], ['ACCEPTED', true]);
});

test('cada indicador: sem Relatórios sobra o peso e a agenda', async () => {
  const client = await newClient('indicador', (await newPlan('Sem relatório', { REPORTS: 'HIDE' })).id);
  for (const only of ['herd', 'ages', 'vaccines', 'reproduction', 'paddocks', 'trough', 'trips', 'people']) {
    refused(await call(`/insights?only=${only}`, { token: client.token }), 403);
  }
  refused(await call('/insights', { token: client.token }), 403);
  ok(await call('/insights?only=weight', { token: client.token }));
  ok(await call('/insights/agenda', { token: client.token }));
  refused(await call('/reports/tables/animals', { token: client.token }), 403, 'ERR-PLAN-OFF');
});

test('o que está aberto se fecha: GTA, quarentena e rascunho de embarque', async () => {
  const client = await newClient('aberto');
  const destination = ok(await call('/properties/requests', { token: client.token, body: { name: 'Retiro', municipality: 'Jataí', uf: 'GO' } }), 201);
  ok(await call(`/platform/property-requests/${destination.id}/decide`, { token: platform, body: { approve: true } }));
  const retiro = ok(await call('/properties', { token: client.token })).find((item) => item.id !== client.farm).id;
  const sick = await animal(client);
  const vet = await person(client, 'vet', ['VETE']);
  await record(client, 'QUARANTINE', { animalId: sick, payload: { reason: 'suspeita' } }, vet.token);
  const draft = ok(await call('/shipments/drafts', { token: client.token, property: client.farm, body: {} }), 201);
  const trip = uuidv7();
  await record(client, 'SHIPMENT_DISPATCHED', { subjectId: trip, payload: {
    shipmentId: trip, animalIds: [await animal(client)], destinationPropertyId: retiro, purpose: 'MANEJO' } });

  await assign(client, (await newPlan('Nada', { HEALTH: 'HIDE', SHIPMENTS: 'HIDE' })).id);
  const me = ok(await call('/auth/me', { token: client.token }));
  // Com coisa aberta continua à vista, só para consulta.
  assert.deepEqual([me.plan.states.HEALTH, me.plan.states.SHIPMENTS], ['VIEW', 'VIEW']);
  assert.ok(me.plan.open.includes('HEALTH') && me.plan.open.includes('SHIPMENTS'));
  await record(client, 'GTA_REGISTERED', { subjectId: trip, payload: { shipmentId: trip, gtaNumber: `${stamp}`, gtaUf: 'GO' } });
  await record(client, 'RELEASE', { animalId: sick, payload: {} }, vet.token);
  ok(await call(`/shipments/drafts/${draft.id ?? draft.shipmentId}`, { token: client.token, method: 'DELETE', property: client.farm }));
  refused(await call('/shipments/drafts', { token: client.token, property: client.farm, body: {} }), 403, 'ERR-PLAN-OFF');
});

test('viagem que já saiu segue rastreada; a que sai depois, não', async () => {
  const client = await newClient('rastreio');
  const asked = ok(await call('/properties/requests', { token: client.token, body: { name: 'Destino', municipality: 'Jataí', uf: 'GO' } }), 201);
  ok(await call(`/platform/property-requests/${asked.id}/decide`, { token: platform, body: { approve: true } }));
  const destination = ok(await call('/properties', { token: client.token })).find((item) => item.id !== client.farm).id;
  const driver = ok(await call('/registry/drivers', { token: client.token, body: { name: 'Motorista' } }), 201);
  const access = ok(await call(`/registry/drivers/${driver.id}/access`, { token: client.token, method: 'POST' }), 201);
  const session = ok(await call('/auth/pair', { body: { code: access.code, installationId: randomUUID() } }));
  const dispatch = async () => {
    const id = uuidv7();
    await record(client, 'SHIPMENT_DISPATCHED', { subjectId: id, payload: {
      shipmentId: id, animalIds: [await animal(client)], destinationPropertyId: destination, driverId: driver.id, purpose: 'MANEJO' } });
    return id;
  };
  const send = async (trip) => {
    await new Promise((resolve) => setTimeout(resolve, 30));
    return ok(await call(`/shipments/${trip}/positions`, { token: session.accessToken, body: {
      points: [{ lat: -17.9, lon: -51.7, recordedAt: new Date().toISOString(), accuracyM: 8 }] } }));
  };
  const before = await dispatch();
  await assign(client, (await newPlan('Sem GPS', { TRACKING: 'HIDE' })).id);
  // Ponto guardado sem internet chega depois do desligamento e entra.
  assert.equal((await send(before)).saved, 1);
  assert.equal(ok(await call('/driver/me', { token: session.accessToken })).tracking.enabled, true);
  const after = await dispatch();
  assert.equal((await send(after)).saved, 0);
});

test('pedido de fazenda: limite, recusa com motivo, e identidade só muda autorizada', async () => {
  const plan = await newPlan('Uma fazenda', {}, { farms: 1 });
  const client = await newClient('fazenda', plan.id);
  const ask = (body) => call('/properties/requests', { token: client.token, body });
  const direct = { name: 'Outra', municipality: 'Jataí', uf: 'GO' };
  refused(await call('/properties', { token: client.token, body: direct }), 409, 'ERR-PLAN-FARM-APPROVAL');
  refused(await ask(direct), 409, 'ERR-PLAN-FARMS');
  // Suporte cadastra, mas confere o limite.
  const support = ok(await call(`/platform/clients/${client.id}/support`, { token: platform, body: { reason: 'cadastrar fazenda' } }), 201).id;
  refused(await call('/properties', { token: platform, support, body: direct }), 409, 'ERR-PLAN-FARMS');
  refused(await call(`/properties/${client.farm}`, { token: client.token, method: 'PATCH', body: { uf: 'MT' } }), 409, 'ERR-PLAN-FARM-APPROVAL');
  refused(await call(`/properties/${client.farm}`, { token: client.token, method: 'PATCH', body: { stateRegistration: '999' } }), 409, 'ERR-PLAN-FARM-APPROVAL');
  ok(await call(`/properties/${client.farm}`, { token: client.token, method: 'PATCH', body: { name: 'Sede nova' } }));

  const change = ok(await ask({ propertyId: client.farm, uf: 'MT' }), 201);
  refused(await ask({ propertyId: client.farm, uf: 'MT' }), 409);
  const decide = (id, body) => call(`/platform/property-requests/${id}/decide`, { token: platform, body });
  refused(await decide(change.id, { approve: false }), 400);
  ok(await decide(change.id, { approve: false, note: 'falta o documento' }));
  refused(await decide(change.id, { approve: true }), 409);
  const mine = ok(await call('/properties/requests', { token: client.token }));
  assert.deepEqual([mine[0].status, mine[0].note], ['DENIED', 'falta o documento']);
  const worker = await person(client, 'Peão', ['OPER']);
  refused(await call('/properties/requests', { token: worker.token }), 403);
  const elsewhere = await newClient('vizinho');
  assert.deepEqual(ok(await call('/properties/requests', { token: elsewhere.token })), []);
  refused(await call('/properties/requests', { token: elsewhere.token, body: { propertyId: client.farm, uf: 'SP' } }), 404);
});

test('fazenda autorizada não aparece sozinha para quem não foi marcado', async () => {
  const client = await newClient('alcance');
  const worker = await person(client, 'Peão', ['OPER']);
  const asked = ok(await call('/properties/requests', { token: client.token, body: { name: 'Nova', municipality: 'Jataí', uf: 'GO' } }), 201);
  ok(await call(`/platform/property-requests/${asked.id}/decide`, { token: platform, body: { approve: true } }));
  assert.equal(ok(await call('/properties', { token: client.token })).length, 2, 'quem pediu vê');
  assert.deepEqual(ok(await call('/properties', { token: worker.token })).map((item) => item.id), [client.farm]);
});

test('desligar o celular devolve a vaga sem suspender ninguém', async () => {
  const client = await newClient('vaga', (await newPlan('Um celular', {}, { phones: 1 })).id);
  const first = await person(client, 'Primeiro', ['OPER']);
  const second = await person(client, 'Segundo', ['OPER']);
  const code = (who) => call(`/admin/users/${who.id}/pairing-code`, { token: client.token, method: 'POST' });
  const held = await phone(client, first.id);
  refused(await code(second), 409, 'ERR-PLAN-PHONES');

  const devices = () => call('/devices', { token: client.token }).then((response) => ok(response));
  const device = (await devices()).find((item) => item.userId === first.id);
  const released = ok(await call(`/devices/${device.id}/release`, { token: client.token, method: 'POST' }), 201);
  assert.equal(released.seatFreed, true);
  assert.ok((await devices()).find((item) => item.id === device.id).releasedAt);
  refused(await call('/properties', { token: held.token }), 401, 'ERR-DEV-002');
  refused(await call(`/devices/${device.id}/release`, { token: client.token, method: 'POST' }), 404);

  // A pessoa não foi suspensa e a vaga serve a outra.
  const people = () => call('/admin/users', { token: client.token }).then((response) => ok(response));
  const seen = (await people()).find((item) => item.id === first.id);
  assert.deepEqual([seen.status, seen.deviceCount, seen.holdsPhone], ['ACTIVE', 0, false]);
  await phone(client, second.id);
  refused(await code(first), 409, 'ERR-PLAN-PHONES');

  // Pela pessoa: solta o que ela usa, e o código já usado deixa de segurar a vaga.
  ok(await call(`/admin/users/${second.id}/release-phone`, { token: client.token, method: 'POST' }), 201);
  assert.equal((await people()).find((item) => item.id === second.id).holdsPhone, false);
  await phone(client, first.id);
  const actions = ok(await call('/audit?source=admin', { token: client.token })).map((entry) => entry.action);
  assert.ok(actions.includes('DEVICE_RELEASED') && actions.includes('PHONE_RELEASED'), actions.join());
});

test('limites de pessoa e celular: trocar aparelho é livre; duas reativações não passam', async () => {
  const client = await newClient('limite', (await newPlan('Pequeno', {}, { people: 3, phones: 1 })).id);
  const worker = await person(client, 'Peão', ['OPER']);
  const second = await person(client, 'Outro', ['OPER']);
  refused(await call('/admin/users', { token: client.token, body: { name: 'Demais', roles: ['OPER'] } }), 409, 'ERR-PLAN-PEOPLE');
  await phone(client, worker.id);
  const code = () => call(`/admin/users/${second.id}/pairing-code`, { token: client.token, method: 'POST' });
  refused(await code(), 409, 'ERR-PLAN-PHONES');
  // Plano vencido: ninguém novo, mas o celular perdido se troca.
  await assign(client, COMPLETE_PLAN, { expiresOn: '2020-01-01' });
  await phone(client, worker.id);
  refused(await call('/admin/users', { token: client.token, body: { name: 'Novo', roles: ['OPER'] } }), 409, 'ERR-PLAN-EXPIRED');

  await assign(client, (await newPlan('Três', {}, { people: 2 })).id);
  const status = (id, value) => call(`/admin/users/${id}`, { token: client.token, method: 'PATCH', body: { status: value } });
  ok(await status(worker.id, 'SUSPENDED'));
  ok(await status(second.id, 'SUSPENDED'));
  const both = await Promise.all([status(worker.id, 'ACTIVE'), status(second.id, 'ACTIVE')]);
  assert.deepEqual(both.map((item) => item.status).sort(), [200, 409]);
});

test('suspender o cliente e usar um código ao mesmo tempo não dá nó', async () => {
  const client = await newClient('corrida');
  for (let round = 0; round < 5; round++) {
    const worker = await person(client, `Peão ${round}`, ['OPER']);
    const { code } = ok(await call(`/admin/users/${worker.id}/pairing-code`, { token: client.token, method: 'POST' }), 201);
    const change = (body) => call(`/platform/clients/${client.id}`, { token: platform, method: 'PATCH', body });
    const [paired, suspended] = await Promise.all([
      call('/auth/pair', { body: { code, installationId: randomUUID() } }),
      change({ status: 'SUSPENDED', suspendReason: 'corrida' }),
    ]);
    assert.ok([200, 403].includes(paired.status), paired.text);
    ok(suspended);
    ok(await change({ status: 'ACTIVE' }));
  }
});

test('integração desligada: a chave para de ler, e ainda se cancela', async () => {
  const client = await newClient('chave');
  const made = ok(await call('/organization/api-keys', { token: client.token, body: { name: 'sistema' } }), 201);
  await assign(client, (await newPlan('Sem integração', { API: 'HIDE' })).id);
  refused(await call('/animals', { token: made.key }), 403);
  ok(await call(`/organization/api-keys/${made.id}/revoke`, { token: client.token, method: 'POST' }));
});

test('inscrição estadual repetida é recusada com explicação, no pedido e na autorização', async () => {
  const client = await newClient('inscricao');
  const ie = `IE-${Date.now()}`;
  const ask = (body) => call('/properties/requests', { token: client.token, body });
  const decide = (id) => call(`/platform/property-requests/${id}/decide`, { token: platform, body: { approve: true } });
  const farm = (name) => ({ name, municipality: 'Jataí', uf: 'GO', stateRegistration: ie });

  ok(await decide(ok(await ask(farm('Primeira')), 201).id));
  const again = ok(await ask(farm('Segunda')), 201);
  refused(await decide(again.id), 400, 'ERR-PRO-001');
  // Recusada pelo banco, o pedido continua esperando: dá para negar com o motivo.
  const mine = ok(await call('/properties/requests', { token: client.token }));
  assert.equal(mine.find((item) => item.id === again.id).status, 'PENDING');
  // Mudar uma fazenda que já existe para a mesma inscrição.
  const clash = ok(await ask({ propertyId: client.farm, stateRegistration: ie }), 201);
  refused(await decide(clash.id), 409);
  ok(await call(`/platform/property-requests/${clash.id}/decide`, { token: platform, body: { approve: false, note: 'inscrição de outra fazenda' } }));
  // Autorizada a mudança, o livro do cliente diz o antes e o depois, sem o número da inscrição.
  ok(await decide(ok(await ask({ propertyId: client.farm, uf: 'MT', stateRegistration: `${ie}-nova` }), 201).id));
  const approved = ok(await call('/audit?action=FARM_APPROVED', { token: client.token }))
    .find((row) => row.detail.fields);
  assert.deepEqual([approved.detail.before, approved.detail.after], [{ uf: 'GO' }, { uf: 'MT' }]);
  assert.ok(approved.detail.fields.includes('stateRegistration'));
  assert.ok(!JSON.stringify(approved).includes(ie));
  // A mesma inscrição em outro cliente não trava nem revela nada.
  const elsewhere = await newClient('inscricao-vizinho');
  ok(await decide(ok(await call('/properties/requests', { token: elsewhere.token, body: farm('Dele') }), 201).id));
});
