const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { hashPassword } = require('../dist/auth/password.js');
const { COMPLETE_PLAN, newFarm } = require('./helpers/farm.js');

/** Papéis próprios (Doc 7 §7): partem de papéis prontos e só tiram. */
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
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data ?? response.body;
};
const refused = (response, status, code) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  if (code) assert.equal(response.body.code, code, JSON.stringify(response.body));
};
const login = async (email, password, extra = { web: true }) =>
  ok(await call('/auth/dev-login', { body: { email, password, ...extra } }), 201);
const me = async (token, options = {}) => ok(await call('/auth/me', { token, ...options }));

let owner; let other; let platform; let farm; let retiro; let cow;

async function person(name, access, by = owner) {
  const email = `${name}-${randomUUID().slice(0, 8)}@papel.example`;
  const made = ok(await call('/admin/users', { token: by.token, body: { name, email, password: PASSWORD, ...access } }), 201);
  return { ...made, email, token: (await login(email, PASSWORD)).accessToken };
}
const role = async (name, baseRoles, limits, by = owner) =>
  ok(await call('/admin/roles', { token: by.token, body: { name: `${name} ${stamp}`, baseRoles, limits } }), 201);
const change = (id, body, by = owner) => call(`/admin/roles/${id}`, { token: by.token, method: 'PATCH', body });
const access = (id, body, by = owner) => call(`/admin/users/${id}`, { token: by.token, method: 'PATCH', body });
const web = (token, eventType, fields) => call('/events/web', { token, property: farm, body: { eventType, ...fields } });
const weigh = { payload: { weightKg: 320, weightSource: 'SCALE' } };

/** Celular: fila própria, com a hora em que o fato aconteceu. */
async function phone(email) {
  const { principal, accessToken } = await login(email, PASSWORD, { installationId: randomUUID() });
  let sequence = 0;
  return async (eventType, { animalId, subjectId, payload, at = new Date() }) => {
    sequence += 1;
    const event = {
      eventId: uuidv7(), schemaVersion: '1.0', eventType,
      subjectType: animalId ? 'ANIMAL' : 'PROPERTY', subjectId: animalId ?? subjectId ?? farm, animalId,
      occurredAt: at.toISOString(), recordedAt: at.toISOString(),
      organizationId: principal.organizationId, actorId: principal.actorId, deviceId: principal.deviceId,
      deviceSequence: sequence, appVersion: 'teste', propertyId: farm, payload,
      payloadHash: payloadHash(payload), signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
    };
    const { results } = ok(await call('/sync/batches', {
      token: accessToken, body: { batchId: uuidv7(), deviceId: principal.deviceId, events: [event] } }), 201);
    return results[0];
  };
}

async function client(name) {
  const email = `dono-${name}-${stamp}@papel.example`;
  const made = ok(await call('/platform/clients', { token: platform.token, body: {
    legalName: `Papéis ${name} ${stamp}`, type: 'PRODUCER', admin: { name: `Dono ${name}`, email }, planId: COMPLETE_PLAN } }), 201);
  return { id: made.id, actorId: made.admin.id, token: (await login(email, made.admin.temporaryPassword)).accessToken };
}

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  const email = `plataforma-papel-${stamp}@soberano.example`;
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Plataforma Papéis', $3::text, $3::text, $4)`, [id, rows[0].id, email, hashPassword(PASSWORD)]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMP', now())`, [id, rows[0].id]);
  platform = { token: (await login(email, PASSWORD)).accessToken };
  owner = await client('um');
  other = await client('dois');
  const place = { municipality: 'Jataí', uf: 'GO' };
  farm = await newFarm(db, owner.id, { name: 'Sede', ...place });
  retiro = await newFarm(db, owner.id, { name: 'Retiro', ...place });
  cow = uuidv7();
  const verdict = ok(await web(owner.token, 'REGISTER_ANIMAL', {
    animalId: cow, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } }));
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
});
after(() => db.end());

test('lista prontos e próprios, com o que cada um faz e quantas pessoas têm', async () => {
  const peon = await role('Peão da balança', ['OPER'], { HEALTH: 'NONE', SHIPMENTS: 'READ', HERD: 'WRITE' });
  assert.deepEqual(peon.limits, { HEALTH: 'NONE', SHIPMENTS: 'READ' }, 'o que não reduz não é guardado');
  assert.equal(peon.areas.HERD, 'WRITE');
  await person('Tião', { roles: [], customRoleIds: [peon.id] });
  const list = ok(await call('/admin/roles', { token: owner.token }));
  assert.equal(list.find((item) => item.id === peon.id).people, 1);
  const ready = list.find((item) => item.code === 'ADMO');
  assert.deepEqual([ready.custom, ready.people, ready.areas.PEOPLE], [false, 1, 'WRITE']);
  assert.ok(!list.some((item) => item.code === 'ADMP'));

  refused(await call('/admin/roles', { token: owner.token, body: { name: 'Sem base', limits: {} } }), 400);
  const bad = (body) => call('/admin/roles', { token: owner.token, body: { name: `Ruim ${stamp}`, ...body } });
  refused(await bad({ baseRoles: ['ADMP'] }), 400);
  refused(await bad({ baseRoles: ['OPER'], limits: { GADO: 'READ' } }), 400);
  refused(await bad({ baseRoles: ['OPER'], limits: { HERD: 'TUDO' } }), 400);
  refused(await bad({ baseRoles: ['TRAN'], limits: { SHIPMENTS: 'NONE', DOCUMENTS: 'NONE' } }), 400);
  refused(await call('/admin/roles', { token: owner.token, body: { name: peon.name.toUpperCase(), baseRoles: ['OPER'] } }), 409, 'ERR-ROLE-NAME');
  refused(await call('/admin/roles', { token: owner.token, body: { name: 'Veterinário', baseRoles: ['OPER'] } }), 409, 'ERR-ROLE-NAME');
});

test('só leitura não grava pelo site nem pelo lote do aparelho', async () => {
  const reader = await role('Só olha o gado', ['OPER', 'PROD'], { HERD: 'READ' });
  const ana = await person('Ana', { customRoleIds: [reader.id] });
  const mine = await me(ana.token);
  assert.deepEqual([mine.areas.HERD, mine.areas.HEALTH, mine.areas.PEOPLE], ['READ', 'WRITE', 'READ']);
  assert.deepEqual([mine.roles.sort(), mine.roleNames], [['OPER', 'PROD'], [reader.name]]);
  ok(await call('/animals', { token: ana.token, property: farm }));
  const types = ok(await call('/events/web/types', { token: ana.token }));
  assert.ok(!types.includes('LOT_CHANGE') && types.includes('VACCINATION'), types.join());
  refused(await web(ana.token, 'LOT_CHANGE', { animalId: cow, payload: { lotName: 'A' } }), 403);
  refused(await call(`/properties/${farm}/paddocks`, { token: ana.token, property: farm, body: { name: 'Pasto' } }), 403, 'ERR-AUTH-AREA');
  const send = await phone(ana.email);
  const weighing = await send('WEIGHING', { animalId: cow, ...weigh });
  assert.deepEqual([weighing.status, weighing.code], ['REJECTED', 'ERR-AUTH-403']);
  assert.equal((await send('FIELD_NOTICE', { payload: { kind: 'NO_WATER' } })).status, 'ACCEPTED');
});

test('área que não vê recusa a leitura e some dos resumos', async () => {
  const blind = await role('Sem sanidade nem embarque', ['PROD'], { HEALTH: 'NONE', SHIPMENTS: 'NONE' });
  const bia = await person('Bia', { customRoleIds: [blind.id] });
  for (const path of ['/health/records', '/health/calendar', '/catalog/vet-products', '/shipments', '/gta', '/registry/drivers']) {
    refused(await call(path, { token: bia.token, property: farm }), 403, 'ERR-AUTH-AREA');
  }
  for (const path of ['/animals', '/registry/partners', '/properties', '/dashboard', '/alerts']) {
    ok(await call(path, { token: bia.token, property: farm }));
  }
  const product = ok(await call('/catalog/vet-products', { token: owner.token }))[0].code;
  assert.equal(ok(await web(owner.token, 'VACCINATION', { animalId: cow, payload: { productRef: product, dosage: '2 ml' } })).status, 'ACCEPTED');
  const types = async (token, path) => ok(await call(path, { token, property: farm })).map((row) => row.eventType);
  for (const path of ['/events', `/animals/${cow}/timeline`]) {
    assert.ok((await types(owner.token, path)).includes('VACCINATION'), path);
    const seen = await types(bia.token, path);
    assert.ok(seen.includes('REGISTER_ANIMAL') && !seen.includes('VACCINATION'), `${path}: ${seen}`);
  }
  // Pendência de uma área que a pessoa não vê: não aparece, não abre e não se resolve.
  assert.equal(ok(await web(owner.token, 'VACCINATION', { animalId: uuidv7(), payload: { productRef: product } })).status, 'CONFLICT');
  const [hidden] = ok(await call('/sync/conflicts', { token: owner.token }));
  assert.equal(hidden.detail.eventType, 'VACCINATION');
  assert.ok(ok(await call('/sync/conflicts', { token: bia.token })).every((item) => item.id !== hidden.id));
  refused(await call(`/sync/conflicts/${hidden.id}`, { token: bia.token }), 404);
  refused(await call(`/sync/conflicts/${hidden.id}/resolve`, { token: bia.token, body: { outcome: 'DISCARDED', note: 'não vejo' } }), 404);
  // Quem só lê o embarque escolhe o parceiro na lista, mas não abre o histórico dele.
  const narrow = await role('Sem histórico de parceiro', ['PROD'], { REGISTRY: 'NONE' });
  const caio = await person('Caio', { customRoleIds: [narrow.id] });
  const partner = ok(await call('/registry/partners', { token: owner.token, body: { kind: 'OTHER', name: 'Vizinho' } }), 201).id;
  ok(await call('/registry/partners', { token: caio.token }));
  refused(await call(`/registry/partners/${partner}/history`, { token: caio.token }), 403, 'ERR-AUTH-AREA');
  refused(await call(`/registry/partners/${partner}/notes`, { token: caio.token, body: { kind: 'OTHER', happenedOn: '2026-01-01', note: 'oi aí' } }), 403, 'ERR-AUTH-AREA');
  const seen = ok(await call(`/registry/partners/${partner}/history`, { token: bia.token }));
  assert.deepEqual(seen.shipments, [], 'sem a área de embarques, nenhum embarque sai');
  // Leva a conta inteira: quem não alcança tudo não baixa.
  refused(await call('/organization/backup', { token: bia.token }), 403, 'ERR-AUTH-AREA');
});

test('dois papéis somam, e quem perde o embarque segue motorista só da viagem dele', async () => {
  const yard = await role('Peão sem embarque', ['OPER'], { SHIPMENTS: 'NONE' });
  const caio = await person('Caio', { roles: ['TRAN'], customRoleIds: [yard.id] });
  assert.equal(caio.roleNames.length, 2);
  assert.equal((await me(caio.token)).areas.SHIPMENTS, 'WRITE');
  const driverId = ok(await call('/admin/users', { token: owner.token })).find((row) => row.id === caio.id).driver.id;
  const load = [uuidv7(), uuidv7()];
  for (const animalId of load) {
    ok(await web(owner.token, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex: 'M', birthType: 'PURCHASED' } }));
  }
  const trips = [];
  for (const [index, animalId] of load.entries()) {
    const shipmentId = uuidv7();
    trips.push(shipmentId);
    const verdict = ok(await web(owner.token, 'SHIPMENT_DISPATCHED', { subjectId: shipmentId, payload: {
      shipmentId, animalIds: [animalId], destinationPropertyId: retiro, purpose: 'MANEJO', ...(index === 0 ? { driverId } : {}) } }));
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  }
  const seen = ok(await call('/shipments', { token: caio.token, property: farm }));
  assert.deepEqual(seen.map((item) => item.shipmentId), [trips[0]]);
  ok(await call('/animals', { token: caio.token, property: farm }));
  const alert = (list) => list.find((item) => item.key === 'no-gta')?.count;
  assert.equal(alert(ok(await call('/alerts', { token: caio.token, property: farm }))), 1);
  assert.equal(alert(ok(await call('/alerts', { token: owner.token, property: farm }))), 2);

  const stop = (shipmentId) => web(caio.token, 'SHIPMENT_CHECKPOINT', { subjectId: shipmentId, payload: { shipmentId, kind: 'STOPPED', place: 'Posto' } });
  assert.equal(ok(await stop(trips[0])).status, 'ACCEPTED');
  assert.equal(ok(await stop(trips[1])).code, 'SUBJECT_UNKNOWN', 'não é a viagem dele');
  // Com o papel pronto inteiro junto, a área volta.
  ok(await access(caio.id, { roles: ['TRAN', 'OPER'] }));
  assert.equal(ok(await call('/shipments', { token: caio.token, property: farm })).length, 2);
});

test('registro vale pela regra da hora em que foi feito', async () => {
  const scale = await role('Pesador', ['OPER'], { SHIPMENTS: 'NONE' });
  const davi = await person('Davi', { customRoleIds: [scale.id] });
  const send = await phone(davi.email);
  const before = new Date();
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(ok(await change(scale.id, { limits: { HERD: 'READ' } })).people, 1);
  assert.equal((await send('WEIGHING', { animalId: cow, ...weigh, at: before })).status, 'ACCEPTED', 'feito antes da mudança');
  assert.equal((await send('WEIGHING', { animalId: cow, ...weigh })).code, 'ERR-AUTH-403', 'feito depois');
  refused(await web(davi.token, 'LOT_CHANGE', { animalId: cow, payload: { lotName: 'B' } }), 403);

  // Trocar o papel de partida acompanha quem já tem o papel.
  assert.deepEqual((await me(davi.token)).roles, ['OPER']);
  ok(await change(scale.id, { baseRoles: ['VETE'], limits: {} }));
  assert.deepEqual((await me(davi.token)).roles, ['VETE']);
  assert.equal((await send('QUARANTINE', { animalId: cow, payload: { reason: 'teste' }, at: before })).code, 'ERR-SAN-001');
  assert.equal((await send('QUARANTINE', { animalId: cow, payload: { reason: 'teste' } })).status, 'ACCEPTED');
  const { rows } = await db.query('SELECT count(*)::int AS n FROM core.custom_role_version WHERE custom_role_id = $1', [scale.id]);
  assert.equal(rows[0].n, 3);
  // Só o nome não cria versão.
  ok(await change(scale.id, { name: `Vet do retiro ${stamp}` }));
  assert.deepEqual((await me(davi.token)).roleNames, [`Vet do retiro ${stamp}`]);
});

test('dois papéis próprios do mesmo papel pronto cabem na mesma pessoa', async () => {
  const one = await role('Sem sanidade', ['OPER'], { HEALTH: 'NONE' });
  const two = await role('Sem embarque', ['OPER'], { SHIPMENTS: 'NONE' });
  const eva = await person('Eva', { roles: ['OPER'], customRoleIds: [one.id, two.id] });
  assert.deepEqual([eva.readyRoles, eva.customRoleIds.sort(), eva.roles], [['OPER'], [one.id, two.id].sort(), ['OPER']]);
  const after = ok(await access(eva.id, { roles: [] }));
  assert.deepEqual([after.readyRoles, after.customRoleIds.length], [[], 2]);
  const { areas } = await me(eva.token);
  assert.deepEqual([areas.HEALTH, areas.SHIPMENTS], ['WRITE', 'WRITE'], 'a união dos dois');
  ok(await access(eva.id, { customRoleIds: [one.id] }));
  assert.equal((await me(eva.token)).areas.HEALTH, 'NONE');
  refused(await access(eva.id, { customRoleIds: [] }), 400);
});

test('papel em uso não se guarda; livre, some da lista e deixa o nome vago', async () => {
  const temp = await role('Safrista', ['OPER'], { HEALTH: 'NONE' });
  const fabio = await person('Fábio', { customRoleIds: [temp.id] });
  const archive = () => call(`/admin/roles/${temp.id}/archive`, { token: owner.token, method: 'POST' });
  const busy = await archive();
  refused(busy, 409, 'ERR-ROLE-IN-USE');
  assert.match(busy.body.message, /Fábio/);
  ok(await access(fabio.id, { roles: ['OPER'], customRoleIds: [] }));
  ok(await archive());
  assert.ok(!ok(await call('/admin/roles', { token: owner.token })).some((item) => item.id === temp.id));
  refused(await access(fabio.id, { customRoleIds: [temp.id] }), 400);
  refused(await change(temp.id, { name: 'Volta' }), 404);
  await role('Safrista', ['OPER'], {});
  const actions = ok(await call('/audit', { token: owner.token })).filter((item) => item.targetId === temp.id).map((item) => item.action);
  assert.deepEqual(actions.sort(), ['ROLE_ARCHIVED', 'ROLE_CREATED']);
});

test('ninguém se tranca para fora nem sobe de papel', async () => {
  // O único administrador completo não vira limitado, por nenhum caminho.
  const half = await role('Meio administrador', ['ADMO'], { ORGANIZATION: 'NONE' });
  refused(await access(owner.actorId, { roles: ['PROD'], customRoleIds: [half.id] }), 409, 'ERR-ROLE-LAST-ADMIN');
  refused(await access(owner.actorId, { roles: ['PROD'] }), 400, 'ERR-AUTH-SELF');
  const blank = await role('Administrador inteiro', ['ADMO'], {});
  ok(await access(owner.actorId, { roles: ['PROD'], customRoleIds: [blank.id] }));
  refused(await change(blank.id, { limits: { HERD: 'NONE' } }), 409, 'ERR-ROLE-LAST-ADMIN');
  refused(await change(blank.id, { limits: { PEOPLE: 'READ' } }), 400, 'ERR-AUTH-SELF');
  ok(await access(owner.actorId, { roles: ['ADMO', 'PROD'], customRoleIds: [] }));

  const gil = await person('Gil', { customRoleIds: [half.id] });
  const peon = await person('Zeca', { roles: ['OPER'] }, gil);
  ok(await call(`/admin/users/${peon.id}/pairing-code`, { token: gil.token, method: 'POST' }), 201);
  const scope = 'ERR-AUTH-ROLE-SCOPE';
  refused(await call(`/admin/users/${owner.actorId}/pairing-code`, { token: gil.token, method: 'POST' }), 403, scope);
  refused(await access(owner.actorId, { password: 'outra-senha' }, gil), 403, scope);
  refused(await access(peon.id, { roles: ['ADMO'] }, gil), 403, scope);
  refused(await access(peon.id, { customRoleIds: [half.id] }, gil), 403, scope);
  refused(await access(gil.id, { roles: ['ADMO'] }, gil), 403, scope);
  refused(await change(half.id, { limits: {} }, gil), 403, scope);
  refused(await call('/admin/roles', { token: gil.token, body: { name: 'Atalho', baseRoles: ['ADMO'] } }), 403, scope);
  refused(await call('/organization', { token: gil.token }), 403, 'ERR-AUTH-AREA');

  // Só vê as pessoas: não cadastra nem muda.
  const watcher = await role('Olha as pessoas', ['ADMO'], { PEOPLE: 'READ' });
  const hugo = await person('Hugo', { customRoleIds: [watcher.id] });
  ok(await call('/admin/users', { token: hugo.token }));
  refused(await call('/admin/users', { token: hugo.token, body: { name: 'Novo', roles: ['OPER'] } }), 403, 'ERR-AUTH-AREA');
  assert.ok(!(await me(hugo.token)).permissions.includes('users.manage'));
  // Peão não chega perto.
  refused(await call('/admin/roles', { token: peon.token }), 403);
});

test('administrador com corte respeita as fazendas marcadas', async () => {
  const office = await role('Escritório do retiro', ['ADMO', 'PROD'], { PEOPLE: 'NONE' });
  const iris = await person('Íris', { customRoleIds: [office.id], propertyIds: [retiro] });
  assert.deepEqual((await me(iris.token)).propertyIds, [retiro]);
  refused(await call('/animals', { token: iris.token, property: farm }), 403);
});

test('papel de outra organização não serve, não aparece e não muda', async () => {
  const mine = await role('Só meu', ['OPER'], { HEALTH: 'NONE' });
  assert.ok(!ok(await call('/admin/roles', { token: other.token })).some((item) => item.id === mine.id));
  refused(await call('/admin/users', { token: other.token, body: { name: 'Intruso', customRoleIds: [mine.id] } }), 400);
  refused(await change(mine.id, { limits: {} }, other), 404);
  refused(await call(`/admin/roles/${mine.id}/archive`, { token: other.token, method: 'POST' }), 404);
});

test('suporte arruma papel comum, mas não o de administração', async () => {
  const { id: support } = ok(await call(`/platform/clients/${owner.id}/support`, { token: platform.token, body: { reason: 'arrumar papel' } }), 201);
  const inside = { token: platform.token, support };
  const mine = await me(platform.token, { support });
  assert.deepEqual([mine.roleNames, mine.areas.PEOPLE], [['Suporte'], 'WRITE']);
  const plain = ok(await call('/admin/roles', { ...inside, body: { name: `Do suporte ${stamp}`, baseRoles: ['OPER'], limits: { HEALTH: 'NONE' } } }), 201);
  refused(await call('/admin/roles', { ...inside, body: { name: `Chefe ${stamp}`, baseRoles: ['ADMO', 'OPER'] } }), 403, 'ERR-SUPPORT-LIMIT');
  refused(await call(`/admin/roles/${plain.id}`, { ...inside, method: 'PATCH', body: { baseRoles: ['ADMO'] } }), 403, 'ERR-SUPPORT-LIMIT');
  const boss = await role('Administra tudo', ['ADMO'], {});
  refused(await call(`/admin/roles/${boss.id}`, { ...inside, method: 'PATCH', body: { name: 'Outro' } }), 403, 'ERR-SUPPORT-LIMIT');
  const joca = await person('Joca', { roles: ['OPER'] });
  refused(await call(`/admin/users/${joca.id}`, { ...inside, method: 'PATCH', body: { customRoleIds: [boss.id] } }), 403, 'ERR-SUPPORT-LIMIT');
  ok(await call(`/admin/users/${joca.id}`, { ...inside, method: 'PATCH', body: { customRoleIds: [plain.id] } }));
});

test('chave de integração diz o que alcança e só quem alcança tudo cria', async () => {
  const { key } = ok(await call('/organization/api-keys', { token: owner.token, body: { name: 'Balança' } }), 201);
  ok(await call('/animals', { token: key }));
  const partial = await role('Administra sem relatórios', ['ADMO'], { REPORTS: 'NONE' });
  const lia = await person('Lia', { customRoleIds: [partial.id] });
  refused(await call('/organization/api-keys', { token: lia.token, body: { name: 'Fuga' } }), 403, 'ERR-AUTH-AREA');
});

test('sem o cadastro a fazenda aparece, mas não o ponto exato dela', async () => {
  ok(await call(`/properties/${farm}`, { token: owner.token, method: 'PATCH', body: { lat: -17.5, lon: -53.2 } }));
  const spot = async (token) => ok(await call('/properties', { token })).find((item) => item.id === farm);
  assert.deepEqual([(await spot(owner.token)).lat, (await spot(owner.token)).lon], [-17.5, -53.2]);
  const blind = await role('Sem cadastro', ['OPER'], { REGISTRY: 'NONE' });
  const nina = await person('Nina', { customRoleIds: [blind.id] });
  const seen = await spot(nina.token);
  assert.deepEqual([seen.id, seen.lat, seen.lon], [farm, null, null]);
});

test('a tela de papéis não promete o que a API não faz', async () => {
  // A tabela do site é TypeScript sem dependência de navegador: o Node a lê direto.
  const { DEEDS, deedsOf, draftGrants, ROLE_GROUPS } = await import('../../web/src/lib/roles.ts');
  const codes = ROLE_GROUPS.flatMap((group) => Object.keys(group.roles)).filter((code) => !['ADMP', 'PUBL'].includes(code));
  const onSite = (grants) => [...new Set(deedsOf(grants).filter((deed) => !deed.onPhone).flatMap((deed) => deed.events ?? []))].sort();
  const types = async (token) => ok(await call('/events/web/types', { token })).sort();
  const body = (role) => ({ name: `${role} ${randomUUID().slice(0, 8)}` });
  /** Cadastro que não vira registro: a rota que cada linha da tabela descreve. */
  const registrations = {
    'Desenhar pasto': (role) => [`/properties/${farm}/paddocks`, { ...body(role), points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }],
    'Cadastrar vacina e remédio': (role) => ['/catalog/vet-products', { ...body(role), kind: 'MEDICINE', withdrawalSlaughterDays: 0, withdrawalMilkDays: 0 }],
    'Criar regra do calendário': (role) => ['/health/protocols', { ...body(role), productCode: 'NAO-EXISTE', propertyId: farm }],
    'Cadastrar caminhão e motorista': () => ['/registry/vehicles', { plate: 'XYZ1A23', kind: 'TRUCK' }],
    'Cadastrar parceiro': (role) => ['/registry/partners', { ...body(role), kind: 'FARM' }],
    'Cadastrar fazenda': (role) => ['/properties', { ...body(role), municipality: 'Jataí', uf: 'GO' }],
    'Anotar combinado com parceiro': () => [`/registry/partners/${uuidv7()}/notes`, { kind: 'OTHER', happenedOn: '2026-01-01', note: 'conferência da tabela' }],
    'Responder aviso': () => [`/notices/${uuidv7()}/replies`, { body: 'conferência da tabela' }],
    'Resolver aviso': () => [`/notices/${uuidv7()}/resolve`, {}],
    'Cadastrar pessoa e dar papel': (role) => ['/admin/users', { ...body(role), roles: ['OPER'] }],
    'Bloquear celular': () => [`/devices/${uuidv7()}`, { status: 'BLOCKED' }, 'PATCH'],
    'Mudar regras e dados da fazenda': () => ['/settings', { values: {} }, 'PATCH'],
  };
  assert.deepEqual(DEEDS.filter((deed) => !deed.events).map((deed) => deed.text).sort(), Object.keys(registrations).sort(),
    'todo cadastro da tabela precisa de uma rota conferida aqui');

  for (const code of codes) {
    // Todas as fazendas: aqui se confere o papel; as fazendas vêm logo abaixo.
    const someone = await person(`Tabela-${code}`, { roles: [code], propertyIds: [] });
    assert.deepEqual(await types(someone.token), onSite(draftGrants([code], {})), `fatos do papel ${code}`);
    for (const deed of DEEDS.filter((item) => !item.events)) {
      const [path, sent, method] = registrations[deed.text](code);
      const response = await call(path, { token: someone.token, property: farm, body: sent, method });
      // 404 e 409 passaram da permissão: o que se pede nem sempre existe. O corpo precisa ser válido.
      assert.equal(response.status !== 403, deed.roles.includes(code),
        `${code} em "${deed.text}": ${response.status} ${JSON.stringify(response.body)}`);
    }
  }

  // Quem tem fazendas marcadas perde o que mexe na conta inteira; a tela tira as mesmas linhas.
  const local = await person('Tabela-fazenda', { roles: ['PROD'], propertyIds: [farm] });
  for (const deed of DEEDS.filter((item) => !item.events && item.roles.includes('PROD'))) {
    const [path, sent, method] = registrations[deed.text]('PROD');
    const response = await call(path, { token: local.token, property: farm, body: sent, method });
    assert.equal(response.status === 403, !!deed.everyFarm, `só uma fazenda, "${deed.text}": ${response.status}`);
  }

  const limits = { HEALTH: 'NONE', SHIPMENTS: 'READ' };
  const cut = await role('Tabela com corte', ['OPER', 'TECN'], limits);
  const zeca = await person('Zeca', { customRoleIds: [cut.id], propertyIds: [] });
  assert.deepEqual(await types(zeca.token), onSite(draftGrants(['OPER', 'TECN'], limits)), 'fatos do papel com corte');
});
