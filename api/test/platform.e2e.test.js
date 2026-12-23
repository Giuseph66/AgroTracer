const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { hashPassword } = require('../dist/auth/password.js');
const { totpCode } = require('../dist/auth/totp.js');
const { COMPLETE_PLAN, newFarm } = require('./helpers/farm.js');
const { png } = require('./helpers/png.js');

/** Plataforma → cliente → gente do cliente; suporte entra, com nome e limite. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const LAB = '22222222-2222-4222-8222-222222222222';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, support, property } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(support ? { 'x-support-session': support } : {}),
      ...(property ? { 'x-property-id': property } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

async function login(email, password, extra) {
  const { status, body } = await call('/auth/dev-login', { body: { email, password, web: true, ...extra } });
  assert.equal(status, 201, JSON.stringify(body));
  return body.accessToken;
}

const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data ?? response.body;
};

async function newClient(name, extra = {}) {
  const email = `${name}-${stamp}@cliente.example`;
  const client = ok(await call('/platform/clients', {
    token: platform.token,
    body: { legalName: `Cliente ${name} ${stamp}`, type: 'PRODUCER', admin: { name: `Dono ${name}`, email }, planId: COMPLETE_PLAN, ...extra },
  }), 201);
  return { id: client.id, email, password: client.admin.temporaryPassword, userId: client.admin.id,
    token: await login(email, client.admin.temporaryPassword) };
}

const platform = { id: uuidv7(), email: `plataforma-${stamp}@soberano.example`, password: 'senha-da-plataforma' };
let x;
let y;
let farm;

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Ana da Plataforma', $3::text, $3::text, $4)`,
    [platform.id, rows[0].id, platform.email, hashPassword(platform.password)]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMP', now())`, [platform.id, rows[0].id]);
  platform.token = await login(platform.email, platform.password);
  x = await newClient('x');
  y = await newClient('y');
  farm = await newFarm(db, x.id, { name: 'Fazenda X', stateRegistration: `X${stamp}` });
});
after(() => db.end());

test('cliente novo: o dono entra, cria fazenda, cadastra peão e o celular dele abre', async () => {
  const me = ok(await call('/auth/me', { token: x.token }));
  assert.equal(me.mustChangePassword, true);
  assert.deepEqual(me.roles.sort(), ['ADMO', 'PROD']);
  assert.equal(me.organizationName, `Cliente x ${stamp}`);
  // Antes da primeira fazenda tudo abre vazio, sem erro.
  for (const path of ['/dashboard', '/animals', '/shipments', '/alerts', '/properties', '/gta', '/documents']) {
    ok(await call(path, { token: y.token }));
  }
  const peon = ok(await call('/admin/users', { token: x.token, body: { name: 'Peão X', roles: ['OPER'], phone: '(66) 99999-0000' } }), 201);
  assert.equal(peon.phone, '66999990000');
  const { code } = ok(await call(`/admin/users/${peon.id}/pairing-code`, { token: x.token, method: 'POST' }), 201);
  const session = await call('/auth/pair', { body: { code, installationId: randomUUID() } });
  assert.equal(session.status, 200);
  assert.equal(session.body.principal.propertyId, farm);
  // A mesma inscrição em outro cliente não trava nem denuncia o primeiro.
  await newFarm(db, y.id, { name: 'Fazenda Y', stateRegistration: `X${stamp}` });
});

test('um cliente não enxerga nem mexe no outro', async () => {
  assert.deepEqual(ok(await call('/properties/search?q=Fazenda X', { token: y.token })), []);
  assert.equal((await call('/animals', { token: y.token, property: farm })).status, 403);
  assert.equal((await call(`/properties/${farm}/paddocks`, { token: y.token })).status, 404);
  assert.equal((await call(`/admin/users/${x.userId}`, { token: y.token, method: 'PATCH', body: { name: 'Tomei' } })).status, 404);
  assert.equal((await call(`/admin/users/${x.userId}/pairing-code`, { token: y.token, method: 'POST' })).status, 404);
  for (const path of ['/platform/clients', `/platform/clients/${x.id}`, '/platform/support']) {
    assert.equal((await call(path, { token: x.token })).status, 403, path);
  }
  // Cabeçalho de suporte não serve para quem não é da plataforma.
  const support = ok(await call(`/platform/clients/${y.id}/support`, { token: platform.token, body: { reason: 'teste de isolamento' } }), 201);
  assert.equal((await call('/auth/me', { token: x.token, support: support.id })).status, 403);
  const end = async () => ok(await call(`/platform/support/${support.id}/end`, { token: platform.token, method: 'POST' })).ended;
  assert.equal(await end(), true);
  assert.equal(await end(), false, 'acesso já fechado não se fecha de novo');
});

test('ninguém vira administrador da plataforma por dentro de um cliente', async () => {
  const promote = await call(`/admin/users/${x.userId}`, { token: x.token, method: 'PATCH', body: { roles: ['ADMO', 'ADMP'] } });
  assert.equal(promote.status, 403);
  // Mesmo que o papel apareça no banco, fora da plataforma ele não vale.
  await db.query(`INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from) VALUES ($1, $2, 'ADMP', now())`, [x.userId, x.id]);
  assert.equal((await call('/platform/clients', { token: x.token })).status, 403);
  await db.query(`UPDATE core.user_role_binding SET valid_to = now() WHERE user_id = $1 AND role_code = 'ADMP'`, [x.userId]);

  // Administrador comum na mesma organização não toma a conta do da plataforma.
  const helper = uuidv7();
  const { rows } = await db.query(`SELECT organization_id AS id FROM core.app_user WHERE id = $1`, [platform.id]);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Ajudante', $3::text, $3::text, $4)`,
    [helper, rows[0].id, `ajudante-${stamp}@soberano.example`, hashPassword('senha-ajudante')]);
  await db.query(`INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from) VALUES ($1, $2, 'ADMO', now())`, [helper, rows[0].id]);
  const token = await login(`ajudante-${stamp}@soberano.example`, 'senha-ajudante');
  for (const body of [{ password: 'senha-roubada' }, { email: `roubo-${stamp}@x.example` }, { status: 'SUSPENDED' }]) {
    assert.equal((await call(`/admin/users/${platform.id}`, { token, method: 'PATCH', body })).status, 403);
  }
});

test('suporte: vê, arruma cadastro, assina com o próprio nome e não registra fato', async () => {
  assert.equal((await call(`/platform/clients/${x.id}/support`, { token: platform.token, body: {} })).status, 400);
  const { id: support } = ok(await call(`/platform/clients/${x.id}/support`, { token: platform.token, body: { reason: 'cliente pediu ajuda com pessoas' } }), 201);
  const me = ok(await call('/auth/me', { token: platform.token, support }));
  assert.deepEqual([me.organizationId, me.actorId, me.name, me.support.id], [x.id, platform.id, 'Ana da Plataforma', support]);
  assert.ok(!me.permissions.includes('platform.manage'));
  assert.equal((await call('/platform/clients', { token: platform.token, support })).status, 403);

  const made = ok(await call('/admin/users', { token: platform.token, support, body: { name: 'Feito pelo suporte', roles: ['OPER'] } }), 201);
  const audit = ok(await call('/audit', { token: x.token }));
  const entry = audit.find((item) => item.action === 'USER_CREATED' && item.targetId === made.id);
  assert.deepEqual([entry.actorName, entry.bySupport, entry.detail.support], ['Ana da Plataforma', true, support]);
  assert.ok(audit.some((item) => item.action === 'SUPPORT_STARTED' && item.detail.reason === 'cliente pediu ajuda com pessoas'));
  assert.equal(audit.find((item) => item.action === 'USER_CREATED' && item.targetId !== made.id).bySupport, false);

  assert.deepEqual(ok(await call('/events/web/types', { token: platform.token, support })), []);
  const denied = [
    ['/events/web', { eventType: 'DOCUMENT_ATTACHED', payload: {} }],
    ['/organization/api-keys', { name: 'espiar' }],
    ['/auth/password', { currentPassword: platform.password, newPassword: 'outra-senha-nova' }],
    ['/admin/users', { name: 'Chefe', roles: ['ADMP'] }],
    // Com senha, código ou papel de alguém, agiria depois sem a marca.
    ['/admin/users', { name: 'Porta', roles: ['PROD'], email: `porta-${stamp}@x.example`, password: 'senha-porta' }],
    ['/admin/users', { name: 'Porta', roles: ['ADMO'] }],
    [`/admin/users/${made.id}/pairing-code`, {}],
  ];
  for (const [path, body] of denied) assert.equal((await call(path, { token: platform.token, support, body })).status, 403, path);
  for (const body of [{ password: 'senha-porta' }, { email: `porta-${stamp}@x.example` }, { roles: ['ADMO'] }]) {
    assert.equal((await call(`/admin/users/${made.id}`, { token: platform.token, support, method: 'PATCH', body })).status, 403);
  }
  for (const path of ['/organization/backup', '/reports/animals.csv', '/reports/sheets/stock', `/reports/animals/${uuidv7()}.pdf`, `/reports/animals/${uuidv7()}.json`]) {
    assert.equal((await call(path, { token: platform.token, support })).status, 403, path);
  }
  assert.equal((await call('/organization/support', { token: platform.token, support, method: 'PATCH', body: { allowed: true } })).status, 403);

  const seen = ok(await call('/organization/support', { token: x.token }));
  assert.deepEqual([seen.sessions[0].adminName, seen.sessions[0].open, seen.sessions[0].changes], ['Ana da Plataforma', true, 1]);

  // O cliente fecha a porta: cai na hora e não se abre outra.
  ok(await call('/organization/support', { token: x.token, method: 'PATCH', body: { allowed: false } }));
  const out = await call('/auth/me', { token: platform.token, support });
  assert.deepEqual([out.status, out.body.code], [403, 'ERR-SUPPORT-ENDED']);
  assert.equal((await call(`/platform/clients/${x.id}/support`, { token: platform.token, body: { reason: 'tentar de novo' } })).status, 409);
  ok(await call('/organization/support', { token: x.token, method: 'PATCH', body: { allowed: true } }));

  // Vencido ou encerrado também não vale.
  const again = ok(await call(`/platform/clients/${x.id}/support`, { token: platform.token, body: { reason: 'segunda visita' } }), 201);
  await db.query(`UPDATE core.support_session SET expires_at = now() - interval '1 second' WHERE id = $1`, [again.id]);
  assert.equal((await call('/auth/me', { token: platform.token, support: again.id })).status, 403);
});

test('cliente suspenso não entra em lugar nenhum, e volta', async () => {
  const change = (body) => call(`/platform/clients/${y.id}`, { token: platform.token, method: 'PATCH', body });
  const { code } = ok(await call(`/admin/users/${y.userId}/pairing-code`, { token: y.token, method: 'POST' }), 201);
  assert.equal(ok(await change({ status: 'SUSPENDED', suspendReason: 'teste' })).status, 'SUSPENDED');
  const blocked = await call('/auth/me', { token: y.token });
  assert.deepEqual([blocked.status, blocked.body.code], [403, 'ERR-ORG-SUSPENDED']);
  assert.equal((await call('/auth/dev-login', { body: { email: y.email, password: y.password } })).status, 403);
  assert.equal((await call('/auth/dev-login', { body: { email: y.email, password: 'errada' } })).status, 401);
  // O código não se gasta enquanto a conta está fechada.
  const refused = await call('/auth/pair', { body: { code, installationId: randomUUID() } });
  assert.deepEqual([refused.status, refused.body.code], [403, 'ERR-ORG-SUSPENDED']);
  // O suporte ainda entra, para resolver.
  const { id: support } = ok(await call(`/platform/clients/${y.id}/support`, { token: platform.token, body: { reason: 'cliente suspenso' } }), 201);
  ok(await call('/auth/me', { token: platform.token, support }));
  ok(await change({ status: 'ACTIVE' }));
  ok(await call('/auth/me', { token: y.token }));
  assert.equal((await call('/auth/pair', { body: { code, installationId: randomUUID() } })).status, 200);
});

test('funcionário com fazenda marcada só alcança aquela', async () => {
  const second = await newFarm(db, x.id, { name: 'Retiro X' });
  const email = `limitado-${stamp}@cliente.example`;
  const person = ok(await call('/admin/users', { token: x.token, body: { name: 'Limitado', roles: ['PROD'], email, password: 'senha-limitada', propertyIds: [second] } }), 201);
  assert.deepEqual(person.propertyIds, [second]);
  const token = await login(email, 'senha-limitada');
  assert.equal(ok(await call('/auth/me', { token })).propertyId, second);
  assert.deepEqual(ok(await call('/properties', { token })).map((item) => item.id), [second]);
  assert.equal((await call('/animals', { token, property: farm })).status, 403);
  assert.equal((await call(`/properties/${farm}/paddocks`, { token })).status, 404);

  const animalId = uuidv7();
  const verdict = await call('/events/web', { token: x.token, property: farm, body: { eventType: 'REGISTER_ANIMAL', animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } } });
  assert.equal(verdict.body.status, 'ACCEPTED', JSON.stringify(verdict.body));
  assert.equal((await call(`/animals/${animalId}/timeline`, { token })).status, 404);
  // Nem registra em animal de outra fazenda, nem mexe na conta inteira.
  const reach = await call('/events/web', { token, body: { eventType: 'LOT_CHANGE', animalId, payload: { herdLot: 'Tomado' } } });
  assert.equal(reach.body.code, 'SUBJECT_UNKNOWN', JSON.stringify(reach.body));
  assert.equal((await call(`/properties/${farm}`, { token, method: 'PATCH', body: { name: 'Tomada' } })).status, 404);
  assert.equal((await call('/properties', { token, body: { name: 'Outra', municipality: 'Jataí', uf: 'GO' } })).status, 403);
  assert.equal((await call('/health/protocols', { token, body: { name: 'Geral', productCode: 'X', repeatDays: 30 } })).status, 403);
  for (const path of ['/organization/backup', '/audit']) assert.equal((await call(path, { token })).status, 403, path);
  ok(await call(`/animals/${animalId}/timeline`, { token: x.token }));

  const foreign = await call(`/admin/users/${person.id}`, { token: x.token, method: 'PATCH', body: { propertyIds: ['66666666-6666-4666-8666-666666666666'] } });
  assert.equal(foreign.status, 400);
  ok(await call(`/admin/users/${person.id}`, { token: x.token, method: 'PATCH', body: { propertyIds: [] } }));
  assert.equal(ok(await call('/properties', { token })).length, 2);
});

test('ver todas as fazendas é escolha, e fazenda nova não aparece sozinha', async () => {
  const z = await newClient('reach');
  const add = (name) => newFarm(db, z.id, { name });
  const first = await add('Sede Z');
  const hire = async (name, roles, extra = {}) => {
    const email = `${name}-${stamp}@cliente.example`;
    ok(await call('/admin/users', { token: z.token, body: { name, roles, email, password: 'senha-de-teste', ...extra } }), 201);
    const token = await login(email, 'senha-de-teste');
    return { token, farms: async () => ok(await call('/properties', { token })).map((item) => item.id).sort() };
  };
  const old = await hire('antigo', ['OPER']);
  const every = await hire('geral', ['PROD'], { propertyIds: [] });
  assert.deepEqual(await old.farms(), [first]);

  const second = await add('Retiro Z');
  assert.deepEqual(await old.farms(), [first], 'a fazenda nova não aparece para quem ninguém marcou');
  assert.equal((await call('/animals', { token: old.token, property: second })).status, 403);
  assert.deepEqual(await every.farms(), [first, second].sort(), 'quem recebeu "todas" vê a nova');

  // Cadastro que não diz a fazenda fica na que está aberta.
  const fresh = await hire('novo', ['VETE']);
  assert.equal((await fresh.farms()).length, 1);
  const owner = ok(await call('/properties', { token: z.token })).length;
  assert.equal(owner, 2, 'quem administra continua vendo todas');
});

test('registro do celular fica na fazenda em que foi feito', async () => {
  const farms = ok(await call('/properties', { token: x.token }));
  const target = farms.find((item) => item.id !== farm).id;
  const session = (await call('/auth/dev-login', { body: { email: x.email, password: x.password, installationId: randomUUID() } })).body;
  const event = (deviceSequence, propertyId) => {
    const animalId = uuidv7();
    const payload = { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED' };
    const now = new Date().toISOString();
    return {
      eventId: uuidv7(), schemaVersion: '1.0', eventType: 'REGISTER_ANIMAL', subjectType: 'ANIMAL',
      subjectId: animalId, animalId, occurredAt: now, recordedAt: now, organizationId: x.id,
      actorId: x.userId, deviceId: session.principal.deviceId, deviceSequence, appVersion: 'teste',
      propertyId, payload, payloadHash: payloadHash(payload), signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
    };
  };
  const batch = [event(1, target), event(2, '66666666-6666-4666-8666-666666666666')];
  const sent = await call('/sync/batches', { token: session.accessToken, body: { batchId: uuidv7(), deviceId: session.principal.deviceId, events: batch } });
  assert.deepEqual(sent.body.results?.map((item) => item.status), ['ACCEPTED', 'ACCEPTED'], JSON.stringify(sent.body));
  const { rows } = await db.query('SELECT property_id FROM core.event WHERE id = ANY($1::uuid[]) ORDER BY device_sequence', [batch.map((item) => item.eventId)]);
  assert.deepEqual(rows.map((row) => row.property_id), [target, farm], 'fazenda alheia volta para a da sessão');
});

test('registro atrasado vale na fazenda antiga só até o dia em que a pessoa saiu', async () => {
  const other = ok(await call('/properties', { token: x.token })).find((item) => item.id !== farm).id;
  const email = `mudou-${stamp}@cliente.example`;
  const person = ok(await call('/admin/users', { token: x.token, body: { name: 'Mudou', roles: ['OPER'], email, password: 'senha-mudou', propertyIds: [farm] } }), 201);
  ok(await call(`/admin/users/${person.id}`, { token: x.token, method: 'PATCH', body: { propertyIds: [other] } }));
  await db.query(`UPDATE core.user_property_binding SET valid_from = now() - interval '9 days', valid_to = now() - interval '2 days' WHERE user_id = $1 AND property_id = $2`, [person.id, farm]);
  const session = (await call('/auth/dev-login', { body: { email, password: 'senha-mudou', installationId: randomUUID() } })).body;
  const events = [3, 0].map((days, index) => {
    const animalId = uuidv7();
    const payload = { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED' };
    const at = new Date(Date.now() - days * 86_400_000).toISOString();
    return {
      eventId: uuidv7(), schemaVersion: '1.0', eventType: 'REGISTER_ANIMAL', subjectType: 'ANIMAL', subjectId: animalId, animalId,
      occurredAt: at, recordedAt: at, organizationId: x.id, actorId: person.id, deviceId: session.principal.deviceId,
      deviceSequence: index + 1, appVersion: 'teste', propertyId: farm, payload, payloadHash: payloadHash(payload),
      signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
    };
  });
  const sent = await call('/sync/batches', { token: session.accessToken, body: { batchId: uuidv7(), deviceId: session.principal.deviceId, events } });
  assert.deepEqual(sent.body.results?.map((item) => item.status), ['ACCEPTED', 'ACCEPTED'], JSON.stringify(sent.body));
  const { rows } = await db.query('SELECT property_id FROM core.event WHERE id = ANY($1::uuid[]) ORDER BY device_sequence', [events.map((item) => item.eventId)]);
  assert.deepEqual(rows.map((row) => row.property_id), [farm, other]);
});

test('motorista vê e avisa só da própria viagem', async () => {
  const token = x.token;
  const record = (session, eventType, fields) => call('/events/web', { token: session, property: session === token ? farm : undefined, body: { eventType, ...fields } });
  const destination = ok(await call('/properties', { token })).find((item) => item.id !== farm).id;
  const people = await Promise.all(['a', 'b'].map(async (key) => {
    const email = `motorista-${key}-${stamp}@cliente.example`;
    const person = ok(await call('/admin/users', { token, body: { name: `Motorista ${key}`, roles: ['TRAN'], email, password: 'senha-motorista' } }), 201);
    const driver = person.driver;
    assert.equal(driver.name, `Motorista ${key}`);
    return { driver: driver.id, person: person.id, token: await login(email, 'senha-motorista') };
  }));
  assert.equal((await call('/registry/drivers', { token, body: { name: 'Repetido', userId: people[0].person } })).status, 409);
  assert.equal((await call('/registry/drivers', { token, body: { name: 'Sem papel', userId: x.userId } })).status, 400);

  const animalId = uuidv7();
  await record(token, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } });
  await record(token, 'LINK_IDENTIFIER', { animalId, payload: { visualTagNumber: `V${stamp % 100000}` } });
  const shipmentId = uuidv7();
  const sent = await record(token, 'SHIPMENT_DISPATCHED', { subjectId: shipmentId, payload: { shipmentId, animalIds: [animalId], destinationPropertyId: destination, purpose: 'MANEJO', driverId: people[0].driver } });
  assert.equal(sent.body.status, 'ACCEPTED', JSON.stringify(sent.body));

  assert.deepEqual(ok(await call('/shipments', { token: people[0].token })).map((item) => item.shipmentId), [shipmentId]);
  assert.deepEqual(ok(await call('/shipments', { token: people[1].token })), []);
  assert.equal((await call(`/shipments/${shipmentId}`, { token: people[1].token })).status, 404);
  for (const path of ['/animals', '/dashboard', '/registry/partners', '/documents', '/sync/conflicts', '/reports/tables/stock', '/anchors/recent', '/properties/search?q=Faz']) {
    assert.equal((await call(path, { token: people[0].token })).status, 403, path);
  }
  assert.deepEqual(ok(await call('/properties', { token: people[0].token })), [], 'coordenada não é para motorista');
  // A viagem saiu sem guia: só quem a leva é avisado.
  assert.deepEqual(ok(await call('/alerts', { token: people[0].token })).map((item) => item.key), ['no-gta']);
  assert.deepEqual(ok(await call('/alerts', { token: people[1].token })), []);
  const notice = { subjectId: shipmentId, payload: { shipmentId, kind: 'PASSED', place: 'Posto Rio Verde' } };
  assert.equal((await record(people[0].token, 'SHIPMENT_CHECKPOINT', notice)).body.status, 'ACCEPTED');
  assert.equal((await record(people[1].token, 'SHIPMENT_CHECKPOINT', notice)).body.status, 'CONFLICT');
  assert.equal((await record(people[0].token, 'SHIPMENT_CHECKPOINT', { animalId, payload: notice.payload })).body.status, 'REJECTED');
});

test('produtor vacina e administrador anexa; operador vacina só pelo celular', async () => {
  const types = async (roles) => {
    const email = `papel-${roles.join('')}-${stamp}@cliente.example`;
    ok(await call('/admin/users', { token: x.token, body: { name: 'Papel', roles, email, password: 'senha-do-papel' } }), 201);
    return ok(await call('/events/web/types', { token: await login(email, 'senha-do-papel') }));
  };
  assert.ok((await types(['PROD'])).includes('VACCINATION'));
  assert.ok(!(await types(['OPER'])).includes('VACCINATION'));
  assert.deepEqual(await types(['ADMO']), ['DOCUMENT_ATTACHED']);

  const animalId = uuidv7();
  await call('/events/web', { token: x.token, body: { eventType: 'REGISTER_ANIMAL', animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } } });
  const products = ok(await call('/catalog/vet-products', { token: x.token }));
  const dose = await call('/events/web', { token: x.token, body: { eventType: 'VACCINATION', animalId, payload: { productRef: products[0].code, dosage: '2 ml' } } });
  assert.equal(dose.body.status, 'ACCEPTED', JSON.stringify(dose.body));
});

test('chave de integração lê só o liberado e para quando cancelada', async () => {
  const made = ok(await call('/organization/api-keys', { token: x.token, body: { name: 'ERP' } }), 201);
  const { id, key } = made;
  assert.ok(ok(await call('/animals', { token: key })).length > 0);
  assert.equal((await call('/audit', { token: key })).status, 403);
  assert.equal((await call('/admin/users', { token: key })).status, 403);
  assert.equal((await call('/organization/api-keys', { token: key, body: { name: 'filha' } })).status, 403);
  const listed = ok(await call('/organization/api-keys', { token: x.token }));
  assert.ok(!JSON.stringify(listed).includes(key));
  assert.deepEqual(ok(await call('/organization/api-keys', { token: y.token })), []);
  assert.equal((await call(`/organization/api-keys/${id}/revoke`, { token: y.token, method: 'POST' })).status, 404);
  ok(await call(`/organization/api-keys/${id}/revoke`, { token: x.token, method: 'POST' }));
  assert.equal((await call('/animals', { token: key })).status, 401);
});

test('conta: perfil, sessões e verificação em duas etapas', async () => {
  const email = `conta-${stamp}@cliente.example`;
  const person = ok(await call('/admin/users', { token: x.token, body: { name: 'Conta', roles: ['PROD'], email, password: 'senha-inicial' } }), 201);
  let token = await login(email, 'senha-inicial');
  ok(await call('/auth/me', { token, method: 'PATCH', body: { name: 'Conta Nova', phone: '66 3333-4444' } }));
  const me = ok(await call('/auth/me', { token }));
  assert.deepEqual([me.name, me.phone, me.mustChangePassword], ['Conta Nova', '6633334444', true]);

  // Trocar a senha derruba o outro computador e mantém este. O relógio do
  // token é em segundos: espera virar para as duas sessões serem distintas.
  const other = await login(email, 'senha-inicial');
  const phone = (await call('/auth/dev-login', { body: { email, password: 'senha-inicial', installationId: randomUUID() } })).body.accessToken;
  const pairing = () => call(`/admin/users/${person.id}/pairing-code`, { token: x.token, method: 'POST' });
  const byCode = async (code) => (await call('/auth/pair', { body: { code, installationId: randomUUID() } }));
  let field = (await byCode(ok(await pairing(), 201).code)).body.accessToken;
  field = (await call('/auth/refresh', { token: field, method: 'POST' })).body.accessToken;
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const changed = ok(await call('/auth/password', { token, body: { currentPassword: 'senha-inicial', newPassword: 'senha-escolhida' } }));
  token = changed.accessToken;
  assert.equal((await call('/auth/me', { token: other })).status, 401);
  assert.equal((await call('/auth/me', { token: phone })).status, 401, 'celular que entrou com a senha antiga');
  assert.equal((await call('/auth/me', { token: field })).status, 200, 'celular que entrou por código segue');
  assert.equal(ok(await call('/auth/me', { token })).mustChangePassword, false);

  // Mudar o e-mail não derruba quem está dentro.
  ok(await call(`/admin/users/${person.id}`, { token: x.token, method: 'PATCH', body: { email: `nova-${email}` } }));
  ok(await call('/auth/me', { token }));

  assert.equal((await call('/auth/two-step/start', { token, body: { password: 'errada' } })).status, 400);
  const { secret, uri } = ok(await call('/auth/two-step/start', { token, body: { password: 'senha-escolhida' } }));
  assert.match(uri, /^otpauth:\/\/totp\//);
  const early = ok(await pairing(), 201).code;
  const step = Math.floor(Date.now() / 30_000);
  assert.equal((await call('/auth/two-step/confirm', { token, body: { code: '000000' } })).status, 400);
  ok(await call('/auth/two-step/confirm', { token, body: { code: totpCode(secret, step) } }));
  const enter = (extra) => call('/auth/dev-login', { body: { email: `nova-${email}`, password: 'senha-escolhida', web: true, ...extra } });
  assert.equal((await enter()).body.code, 'ERR-AUTH-2STEP');
  // O código do celular não pula o segundo passo, nem o gerado antes.
  assert.equal((await pairing()).status, 400);
  assert.equal((await byCode(early)).status, 401);
  assert.equal((await enter({ twoStepCode: totpCode(secret, step) })).body.code, 'ERR-AUTH-2STEP-WRONG', 'código usado não repete');
  assert.equal((await enter({ twoStepCode: totpCode(secret, step + 1) })).status, 201);
  const stored = await db.query('SELECT totp_secret FROM core.app_user WHERE id = $1', [person.id]);
  assert.ok(!stored.rows[0].totp_secret.includes(secret));

  // Perdeu o celular: o administrador do cliente libera.
  ok(await call(`/admin/users/${person.id}`, { token: x.token, method: 'PATCH', body: { resetTwoStep: true } }));
  assert.equal((await enter()).status, 201);
  assert.equal((await call(`/admin/users/${x.userId}`, { token: x.token, method: 'PATCH', body: { resetTwoStep: true } })).status, 400);
});

test('a plataforma vê contagem do cliente, não o conteúdo', async () => {
  const detail = ok(await call(`/platform/clients/${x.id}`, { token: platform.token }));
  assert.ok(detail.animals > 0 && detail.people > 1 && detail.lastRecordAt);
  assert.equal(detail.admins[0].email, x.email);
  assert.ok(detail.support.length >= 2);
  assert.ok(ok(await call('/platform/clients', { token: platform.token })).some((item) => item.id === LAB));
  assert.deepEqual(ok(await call('/animals', { token: platform.token })), []);
  const repeated = await call('/platform/clients', { token: platform.token, body: { legalName: 'Outro', type: 'PRODUCER', admin: { name: 'Dono', email: x.email }, planId: COMPLETE_PLAN } });
  assert.equal(repeated.status, 409);
});

test('dono sem senha recebe uma provisória, à vista dos dois lados', async () => {
  const z = await newClient('z');
  const path = `/platform/clients/${z.id}/admins/${z.userId}/reset-password`;
  assert.equal((await call(path, { token: x.token, method: 'POST' })).status, 403);
  assert.equal((await call(`/platform/clients/${z.id}/admins/${x.userId}/reset-password`, { token: platform.token, method: 'POST' })).status, 404);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const { email, temporaryPassword } = ok(await call(path, { token: platform.token, method: 'POST' }));
  assert.equal((await call('/auth/me', { token: z.token })).status, 401);
  const token = await login(email, temporaryPassword);
  assert.equal(ok(await call('/auth/me', { token })).mustChangePassword, true);
  const entry = ok(await call('/audit', { token })).find((item) => item.action === 'CLIENT_ADMIN_PASSWORD_RESET');
  assert.equal(entry.bySupport, true);
  assert.ok(!JSON.stringify(entry).includes(temporaryPassword));
});

test('implantação: a lista diz o que falta em cada cliente, só em contagem', async () => {
  const fresh = await newClient('implantar');
  const list = ok(await call('/platform/clients', { token: platform.token }));
  const row = list.find((client) => client.id === fresh.id);
  assert.deepEqual(row.setup.filter((step) => !step.done).map((step) => step.key),
    ['farm', 'people', 'herd', 'phone', 'weighing']);
  ok(await call('/admin/users', { token: fresh.token, body: { name: 'Peão novo', roles: ['OPER'] } }), 201);
  await newFarm(db, fresh.id, { name: 'Fazenda da implantação', stateRegistration: `I${stamp}` });
  const after = ok(await call(`/platform/clients/${fresh.id}`, { token: platform.token }));
  assert.deepEqual(after.setup.filter((step) => !step.done).map((step) => step.key), ['herd', 'phone', 'weighing']);
  assert.equal((await call('/platform/clients', { token: fresh.token })).status, 403);
});

test('saúde do cliente: celular parado, recusa em aberto e espaço, sem nome de nada', async () => {
  const fresh = await newClient('saude');
  const property = await newFarm(db, fresh.id, { name: 'Fazenda da saúde', stateRegistration: `S${stamp}` });
  const device = uuidv7();
  await db.query(
    `INSERT INTO core.device (id, organization_id, kind, label, status, last_seen_at)
     VALUES ($1, $2, 'MOBILE', 'Celular do Zé', 'ACTIVE', now() - interval '10 days')`,
    [device, fresh.id]);
  const event = uuidv7();
  const conflict = uuidv7();
  await db.query(
    `INSERT INTO core.sync_conflict (id, event_id, conflict_type, detail)
     VALUES ($1, $2, 'IDENTIFIER_TAKEN', '{"eventType":"REGISTER_ANIMAL"}')`, [conflict, event]);
  await db.query(
    `INSERT INTO core.ingestion_verdict (event_id, device_id, device_sequence, status, conflict_id)
     VALUES ($1, $2, 1, 'CONFLICT', $3)`, [event, device, conflict]);
  await db.query(
    `INSERT INTO core.document (id, organization_id, document_class, title, file_name, mime_type, size_bytes, sha256, created_by)
     VALUES ($1, $2, 'OTHER', 'Contrato secreto', 'contrato.pdf', 'application/pdf', 2048, repeat('a', 64), $3)`,
    [uuidv7(), fresh.id, fresh.userId]);

  const row = ok(await call(`/platform/clients/${fresh.id}`, { token: platform.token }));
  assert.deepEqual(row.health, { phones: 1, silentDays: 7, idlePhones: 1, openRefusals: 1, outdatedPhones: 0, storageBytes: 2048 });
  const list = JSON.stringify(ok(await call('/platform/clients', { token: platform.token })));
  for (const secret of ['Celular do Zé', 'Contrato secreto', 'IDENTIFIER_TAKEN']) {
    assert.equal(list.includes(secret), false, secret);
  }
  // Prazo do próprio cliente, e recusa resolvida sai da conta.
  await db.query(
    `INSERT INTO core.organization_setting (organization_id, key, value, updated_by)
     VALUES ($1, 'alerts.silentDeviceDays', '30', $2)`, [fresh.id, fresh.userId]);
  await db.query(`UPDATE core.sync_conflict SET resolution_status = 'DISCARDED' WHERE id = $1`, [conflict]);
  const later = ok(await call(`/platform/clients/${fresh.id}`, { token: platform.token }));
  assert.deepEqual([later.health.silentDays, later.health.idlePhones, later.health.openRefusals], [30, 0, 0]);
  assert.ok(property);
});

test('versão do aplicativo: quem está atrás aparece, sem registro não se sabe', async () => {
  const fresh = await newClient('versao');
  const before = await db.query('SELECT COALESCE(max(seq), 0) AS seq FROM core.app_release');
  const phone = async (version) => {
    const id = uuidv7();
    await db.query(
      `INSERT INTO core.device (id, organization_id, kind, label, status) VALUES ($1, $2, 'MOBILE', 'Celular', 'ACTIVE')`,
      [id, fresh.id]);
    if (version) {
      await db.query(
        `INSERT INTO core.event (id, schema_version, event_type, subject_type, subject_id, occurred_at, recorded_at,
                                 organization_id, actor_id, device_id, device_sequence, app_version,
                                 payload_hash, signature, source_system)
         VALUES ($1::uuid, '1.0', 'FIELD_NOTICE', 'PROPERTY', $1::uuid, now(), now(), $2, $3, $4, 1, $5,
                 repeat('b', 64), 'teste', 'TESTE')`,
        [uuidv7(), fresh.id, fresh.userId, id, version]);
    }
    return id;
  };
  const old = await phone('1.9.3');
  const same = await phone('1.10+7');
  const silent = await phone(null);
  assert.equal((await call('/platform/release', { token: platform.token, method: 'PUT', body: { version: 'v2' } })).status, 400);
  assert.equal((await call('/platform/release', { token: fresh.token, method: 'PUT', body: { version: '9.0' } })).status, 403);
  const release = ok(await call('/platform/release', { token: platform.token, method: 'PUT', body: { version: '1.10.0' } }));
  assert.equal(release.current.version, '1.10.0');
  assert.equal(release.versions.find((item) => item.version === '1.9.3').outdated, true);
  assert.equal(release.versions.find((item) => item.version === '1.10+7').outdated, false);

  const devices = ok(await call('/devices', { token: fresh.token }));
  const outdated = Object.fromEntries(devices.map((device) => [device.id, device.outdated]));
  assert.deepEqual([outdated[old], outdated[same], outdated[silent]], [true, false, false]);
  assert.equal(ok(await call(`/platform/clients/${fresh.id}`, { token: platform.token })).health.outdatedPhones, 1);
  // A marca vale para todo mundo: o teste não deixa a dele no banco.
  await db.query('DELETE FROM core.app_release WHERE seq > $1', [before.rows[0].seq]);
});

test('logotipo do cliente: só imagem de verdade, lida pela conta e por mais ninguém', async () => {
  const fresh = await newClient('marca');
  const send = async (token, bytes, method = 'POST', support) => {
    const response = await fetch(`${BASE}/v1/organization/logo`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(support ? { 'x-support-session': support } : {}),
        ...(bytes ? { 'content-type': 'application/octet-stream' } : {}),
      },
      body: bytes,
    });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  assert.equal((await send(fresh.token, Buffer.from('<svg/>'))).status, 415);
  assert.equal((await send(fresh.token, png(4, 4, 1))).status, 400);
  assert.equal((await send(fresh.token, Buffer.concat([png(), Buffer.alloc(300 * 1024)]))).status, 413);
  const saved = ok(await send(fresh.token, png()), 201);
  assert.equal(saved.name, `Cliente marca ${stamp}`);
  assert.match(saved.logo, /^data:image\/png;base64,/);

  // Quem não mexe na organização lê para imprimir, e não troca.
  const vet = ok(await call('/admin/users', {
    token: fresh.token, body: { name: 'Vera', roles: ['VETE'], email: `vera-${stamp}@cliente.example`, password: 'senha-da-vera-1' },
  }), 201);
  const vetToken = await login(vet.email, 'senha-da-vera-1');
  assert.ok(ok(await call('/organization/logo', { token: vetToken })).logo);
  assert.equal((await send(vetToken, png())).status, 403);
  assert.equal(ok(await call('/organization/logo', { token: y.token })).logo, null);
  assert.equal(ok(await send(fresh.token, undefined, 'DELETE')).logo, null);
});

test('comunicado: a plataforma escreve, cada pessoa fecha a sua, o suporte não fecha', async () => {
  const fresh = await newClient('comunicado');
  const title = `Manutenção ${stamp}`;
  const mine = async (token) => ok(await call('/announcements', { token })).filter((item) => item.title === title);
  const post = (token, body) => call('/platform/announcements', { token, body });
  assert.equal((await post(fresh.token, { title, body: 'Texto' })).status, 403);
  assert.equal((await post(platform.token, { title, body: '' })).status, 400);
  assert.equal((await post(platform.token, { title, body: 'Texto', endsOn: '2027-02-31' })).status, 400);
  assert.equal((await post(platform.token, { title: 'a\u0000b', body: 'Texto' })).status, 400);
  const { id } = ok(await post(platform.token, { title, body: 'Sábado o sistema para por uma hora.' }), 201);
  await post(platform.token, { title: `Antigo ${stamp}`, body: 'Já passou.', endsOn: '2020-01-01' });
  assert.equal((await mine(fresh.token)).length, 1);
  assert.equal(ok(await call('/announcements', { token: fresh.token })).some((item) => item.title === `Antigo ${stamp}`), false);
  assert.deepEqual(ok(await call('/announcements', { token: platform.token })), []);

  const support = ok(await call(`/platform/clients/${fresh.id}/support`, { token: platform.token, body: { reason: 'conferir a faixa' } }), 201);
  assert.equal((await call(`/announcements/${id}/dismiss`, { token: platform.token, support: support.id, method: 'POST' })).status, 403);
  ok(await call(`/platform/support/${support.id}/end`, { token: platform.token, method: 'POST' }));

  ok(await call(`/announcements/${id}/dismiss`, { token: fresh.token, method: 'POST' }));
  assert.equal((await mine(fresh.token)).length, 0);
  assert.equal((await mine(x.token)).length, 1);
  ok(await call(`/platform/announcements/${id}/withdraw`, { token: platform.token, method: 'POST' }));
  assert.equal((await mine(x.token)).length, 0);
});

test('pedido de ajuda: o cliente abre, a plataforma responde e o suporte fica ligado', async () => {
  const fresh = await newClient('pedido');
  const other = await newClient('pedido2');
  const peon = ok(await call('/admin/users', {
    token: fresh.token, body: { name: 'Pedro', roles: ['OPER'], email: `pedro-${stamp}@cliente.example`, password: 'senha-do-pedro-1' },
  }), 201);
  const peonToken = await login(peon.email, 'senha-do-pedro-1');

  for (const bad of [{ subject: 'a\u0000bc', body: 'x' }, { subject: 'abc', body: 'x\u0000' }]) {
    assert.equal((await call('/help-requests', { token: fresh.token, body: bad })).status, 400);
  }
  // O número do menu da plataforma: só a contagem, e o canal avisa sem conteúdo.
  const waiting = async () => {
    const data = ok(await call('/platform/help-requests/count', { token: platform.token }));
    assert.deepEqual(Object.keys(data), ['waiting']);
    return data.waiting;
  };
  const before = await waiting();
  assert.equal((await call('/platform/help-requests/count', { token: fresh.token })).status, 403);
  const listener = await db.connect();
  const heard = [];
  listener.on('notification', (message) => {
    const change = JSON.parse(message.payload);
    if (change.t === 'ajuda') heard.push(change);
  });
  await listener.query('LISTEN soberano_live');
  const opened = ok(await call('/help-requests', { token: fresh.token, body: { subject: 'Peso não sobe', body: 'O celular não envia.' } }), 201);
  assert.equal(await waiting(), before + 1);
  // Uma volta na conexão que ouve entrega o que já chegou.
  await listener.query('SELECT 1');
  const foundation = (await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`)).rows.map((row) => row.id);
  assert.ok(heard.length > 0);
  for (const change of heard) {
    assert.deepEqual(Object.keys(change).sort(), ['o', 't']);
    assert.ok(foundation.includes(change.o));
  }
  await listener.query('UNLISTEN soberano_live');
  listener.release();
  assert.equal(opened.messages.length, 1);
  // Quem não administra vê só os próprios; outra conta não vê nada.
  assert.deepEqual(ok(await call('/help-requests', { token: peonToken })), []);
  assert.equal((await call(`/help-requests/${opened.id}`, { token: peonToken })).status, 404);
  for (const [path, body] of [['', undefined], ['/messages', { body: 'x' }], ['/close', {}]]) {
    assert.equal((await call(`/help-requests/${opened.id}${path}`, { token: other.token, body })).status, 404, path);
  }
  assert.equal((await call('/help-requests', { token: platform.token, body: { subject: 'abc', body: 'x' } })).status, 403);
  assert.equal((await call('/platform/help-requests', { token: fresh.token })).status, 403);

  const answered = ok(await call(`/platform/help-requests/${opened.id}/messages`, { token: platform.token, body: { body: 'Vou olhar.' } }), 201);
  assert.equal(answered.answered, true);
  assert.equal(await waiting(), before, 'respondido deixa de esperar');
  ok(await call(`/help-requests/${opened.id}/messages`, { token: fresh.token, body: { body: 'Continua.' } }), 201);
  assert.equal(await waiting(), before + 1);

  // O pedido de um cliente não serve para entrar em outro.
  const wrong = await call(`/platform/clients/${other.id}/support`, { token: platform.token, body: { reason: 'pedido trocado', helpRequestId: opened.id } });
  assert.equal(wrong.status, 404);
  // Nem abre porta que o cliente fechou.
  ok(await call('/organization/support', { token: fresh.token, method: 'PATCH', body: { allowed: false } }));
  const shut = await call(`/platform/clients/${fresh.id}/support`, { token: platform.token, body: { reason: 'olhar o peso', helpRequestId: opened.id } });
  assert.equal(shut.body.code, 'ERR-SUPPORT-CLOSED');
  ok(await call('/organization/support', { token: fresh.token, method: 'PATCH', body: { allowed: true } }));

  const session = ok(await call(`/platform/clients/${fresh.id}/support`, { token: platform.token, body: { reason: 'olhar o peso', helpRequestId: opened.id } }), 201);
  assert.equal(session.helpRequestId, opened.id);
  const inside = { token: platform.token, support: session.id };
  assert.equal((await call(`/help-requests/${opened.id}`, inside)).status, 200);
  for (const [path, body] of [['', { subject: 'abc', body: 'x' }], [`/${opened.id}/messages`, { body: 'x' }], [`/${opened.id}/close`, {}]]) {
    assert.equal((await call(`/help-requests${path}`, { ...inside, body })).status, 403, path);
  }

  const closed = ok(await call(`/help-requests/${opened.id}/close`, { token: fresh.token, method: 'POST' }));
  assert.ok(closed.closedAt);
  assert.equal(await waiting(), before, 'encerrado não conta');
  assert.equal(closed.support[0].open, false);
  const trail = await db.query(
    `SELECT organization_id, detail->>'name' AS name FROM core.audit_log
      WHERE action = 'SUPPORT_CLOSED_BY_REQUEST' AND target_id = $1`, [fresh.id]);
  assert.equal(trail.rowCount, 2);
  assert.ok(trail.rows.every((row) => row.name === `Cliente pedido ${stamp}`));
  assert.equal((await call(`/help-requests/${opened.id}`, inside)).body.code, 'ERR-SUPPORT-ENDED');
  assert.equal((await call(`/platform/help-requests/${opened.id}/messages`, { token: platform.token, body: { body: 'ainda?' } })).status, 409);
});

test('cobrança: avisa antes, mostra o atraso e não suspende ninguém', async () => {
  const fresh = await newClient('cobranca');
  const path = `/platform/clients/${fresh.id}/billing`;
  const day = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })
    .format(new Date(Date.now() + offset * 86_400_000));
  const save = (body, token = platform.token) => call(path, { token, method: 'PUT', body });
  const notice = async (token) => {
    const response = await call('/billing/notice', { token });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data;
  };

  assert.equal(ok(await call(path, { token: platform.token })).state, 'NONE');
  assert.equal(await notice(fresh.token), null);
  assert.equal((await save({ dueOn: day(30) }, fresh.token)).status, 403);
  assert.equal((await call(path, { token: y.token })).status, 403);
  assert.equal((await save({ dueOn: '2027-02-31' })).status, 400);
  assert.equal((await save({})).status, 400);
  assert.equal((await save({ dueOn: null, paid: true })).status, 400);

  assert.equal(ok(await save({ dueOn: day(30), note: 'boleto na mão' })).state, 'OK');
  assert.equal(await notice(fresh.token), null);
  ok(await save({ dueOn: day(3) }));
  assert.deepEqual(await notice(fresh.token), { dueOn: day(3), days: 3, state: 'DUE_SOON' });
  assert.equal(ok(await save({ dueOn: day(-1) })).state, 'OVERDUE');
  assert.equal((await notice(fresh.token)).state, 'OVERDUE');
  assert.equal(await notice(y.token), null);

  // Atrasado segue entrando e cadastrando: suspender é decisão de gente.
  const row = ok(await call(`/platform/clients/${fresh.id}`, { token: platform.token }));
  assert.deepEqual([row.status, row.billing.state, row.billing.note], ['ACTIVE', 'OVERDUE', 'boleto na mão']);
  await login(fresh.email, fresh.password);
  const peon = ok(await call('/admin/users', {
    token: fresh.token, body: { name: 'Paulo', roles: ['OPER'], email: `paulo-${stamp}@cliente.example`, password: 'senha-do-paulo-1' },
  }), 201);
  // Peão não vê cobrança.
  assert.equal((await call('/billing/notice', { token: await login(peon.email, 'senha-do-paulo-1') })).status, 403);

  const paid = ok(await save({ dueOn: day(30), paid: true }));
  assert.equal(paid.state, 'OK');
  assert.equal(paid.history[0].paidDueOn, day(-1));
  assert.equal(await notice(fresh.token), null);
});
