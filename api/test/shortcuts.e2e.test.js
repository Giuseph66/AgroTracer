const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');
const { hashPassword } = require('../dist/auth/password.js');

/** Atalhos do campo (Doc 23) e o alcance de quem tem fazenda marcada. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, support, property, raw } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body || raw ? 'POST' : 'GET'),
    headers: {
      ...(raw ? { 'content-type': 'application/octet-stream' } : body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(support ? { 'x-support-session': support } : {}),
      ...(property ? { 'x-property-id': property } : {}),
    },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body.data ?? response.body;
};
const login = async (email, password, extra = { web: true }) =>
  ok(await call('/auth/dev-login', { body: { email, password, ...extra } }), 201);

/** Celular de verdade: sequência própria e envio em lote. */
async function phone(email, password) {
  const session = await login(email, password, { installationId: randomUUID() });
  let sequence = 0;
  const { principal, accessToken } = session;
  return {
    token: accessToken, deviceId: principal.deviceId, actorId: principal.actorId,
    async send(eventType, { animalId, subjectId, payload, propertyId = principal.propertyId }) {
      sequence += 1;
      const now = new Date().toISOString();
      const event = {
        eventId: uuidv7(), schemaVersion: '1.0', eventType,
        subjectType: animalId ? 'ANIMAL' : subjectId ? 'SHIPMENT' : 'PROPERTY',
        subjectId: animalId ?? subjectId ?? propertyId, animalId, occurredAt: now, recordedAt: now,
        organizationId: principal.organizationId, actorId: principal.actorId, deviceId: principal.deviceId,
        deviceSequence: sequence, appVersion: 'teste', propertyId, payload,
        payloadHash: payloadHash(payload), signature: 'A'.repeat(88), sourceSystem: 'MOBILE_OFFLINE',
      };
      const { results } = ok(await call('/sync/batches', {
        token: accessToken, body: { batchId: uuidv7(), deviceId: principal.deviceId, events: [event] } }), 201);
      return results[0];
    },
  };
}

const platform = { id: uuidv7(), email: `plataforma-atalho-${stamp}@soberano.example`, password: 'senha-da-plataforma' };
let owner; let farm; let retiro; let peon; let limited; let limitedPhone;

async function person(name, roles, propertyIds) {
  const email = `${name}-${stamp}@atalho.example`;
  const made = ok(await call('/admin/users', { token: owner.token, body: { name, roles, email, password: 'senha-de-teste', ...(propertyIds ? { propertyIds } : {}) } }), 201);
  return { id: made.id, email, password: 'senha-de-teste', token: (await login(email, 'senha-de-teste')).accessToken };
}
const web = async (token, eventType, fields, property = farm) =>
  ok(await call('/events/web', { token, property, body: { eventType, ...fields } }));
async function animal(sex = 'F', property = farm, birthDate = undefined) {
  const animalId = uuidv7();
  const verdict = await web(owner.token, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex, birthType: 'PURCHASED', ...(birthDate ? { birthDate } : {}) } }, property);
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  return animalId;
}
const official = (n) => `076${String(stamp).slice(-9)}${String(n).padStart(3, '0')}`;

before(async () => {
  const { rows } = await db.query(`SELECT id FROM core.organization WHERE org_type = 'FOUNDATION'`);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Plataforma Atalho', $3::text, $3::text, $4)`,
    [platform.id, rows[0].id, platform.email, hashPassword(platform.password)]);
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMP', now())`, [platform.id, rows[0].id]);
  platform.token = (await login(platform.email, platform.password)).accessToken;
  const email = `dono-${stamp}@atalho.example`;
  const client = ok(await call('/platform/clients', { token: platform.token, body: { legalName: `Atalho ${stamp}`, type: 'PRODUCER', admin: { name: 'Dono Atalho', email } } }), 201);
  owner = { id: client.id, token: (await login(email, client.admin.temporaryPassword)).accessToken };
  farm = ok(await call('/properties', { token: owner.token, body: { name: 'Sede', municipality: 'Jataí', uf: 'GO' } }), 201).id;
  retiro = ok(await call('/properties', { token: owner.token, body: { name: 'Retiro', municipality: 'Jataí', uf: 'GO' } }), 201).id;
  const operator = await person('peao', ['OPER'], [farm]);
  peon = await phone(operator.email, operator.password);
  limited = await person('gerente', ['PROD'], [retiro]);
  limitedPhone = await phone(limited.email, limited.password);
});
after(() => db.end());

test('número oficial entra junto do brinco, uma vez só, também pelo operador', async () => {
  const [one, two] = [await animal(), await animal()];
  const link = (animalId, payload) => peon.send('LINK_IDENTIFIER', { animalId, payload });
  assert.equal((await link(one, { officialNumber: '123' })).code, 'ERR-IDF-002');
  assert.equal((await link(one, { officialNumber: official(1), visualTagNumber: `A${stamp % 1e6}` })).status, 'ACCEPTED');
  assert.equal((await link(one, { officialNumber: official(2) })).code, 'ERR-ANI-009');
  assert.equal((await link(two, { officialNumber: official(1) })).code, 'IDENTIFIER_TAKEN');
  assert.equal((await link(two, {})).code, 'ERR-IDF-003');
  const seen = ok(await call('/animals', { token: owner.token, property: farm })).find((item) => item.animalId === one);
  assert.deepEqual([seen.officialAnimalId, seen.visualTagNumber], [official(1), `A${stamp % 1e6}`]);
});

test('vacina de brucelose é marcada no catálogo, só em fêmea, e aparece no rebanho', async () => {
  const product = { name: `B19 ${stamp}`, kind: 'VACCINE', withdrawalSlaughterDays: 0, withdrawalMilkDays: 0 };
  assert.equal((await call('/catalog/vet-products', { token: owner.token, body: { ...product, kind: 'MEDICINE', target: 'BRUCELLOSIS' } })).status, 400);
  const { code, target } = ok(await call('/catalog/vet-products', { token: owner.token, body: product }), 201);
  assert.equal(target, null);
  const patch = (body) => call(`/catalog/vet-products/${code}`, { token: owner.token, method: 'PATCH', body });
  assert.equal((await patch({})).status, 400);
  assert.equal((await patch({ active: null })).status, 400);
  assert.equal(ok(await patch({ target: 'BRUCELLOSIS' })).active, true);

  const [heifer, bull, plain] = [await animal('F'), await animal('M'), await animal('F')];
  const dose = (animalId) => web(owner.token, 'VACCINATION', { animalId, payload: { productRef: code, dosage: '2 ml' } });
  assert.equal((await dose(heifer)).status, 'ACCEPTED');
  assert.equal((await dose(bull)).code, 'ERR-SAN-006');
  const herd = ok(await call('/animals', { token: owner.token, property: farm }));
  const at = (id) => herd.find((item) => item.animalId === id).brucellosisVaccinatedAt;
  assert.ok(at(heifer));
  assert.equal(at(plain), null);
  assert.equal(ok(await patch({ target: null })).target, null);
});

test('aviso do campo chega ao site, não mexe no animal e se resolve uma vez', async () => {
  const cow = await animal();
  const sent = [
    await peon.send('FIELD_NOTICE', { payload: { kind: 'NO_WATER' } }),
    await peon.send('FIELD_NOTICE', { animalId: cow, payload: { kind: 'FOUND_DEAD', note: 'perto do rio' } }),
  ];
  assert.deepEqual(sent.map((item) => item.status), ['ACCEPTED', 'ACCEPTED'], JSON.stringify(sent));
  assert.equal((await peon.send('FIELD_NOTICE', { payload: { kind: 'CHUVA' } })).code, 'ERR-EVT-DATA');
  assert.equal((await peon.send('FIELD_NOTICE', { payload: { kind: 'OTHER', note: 'x'.repeat(301) } })).code, 'ERR-EVT-DATA');
  assert.equal((await peon.send('FIELD_NOTICE', { payload: { kind: 'NO_WATER', paddockId: uuidv7() } })).code, 'ERR-EVT-DATA');

  const list = async (token, property, status = 'open') => ok(await call(`/notices?status=${status}`, { token, property }));
  const open = await list(owner.token, farm);
  assert.deepEqual(open.map((item) => item.kind).sort(), ['FOUND_DEAD', 'NO_WATER']);
  const dead = open.find((item) => item.kind === 'FOUND_DEAD');
  assert.deepEqual([dead.animalId, dead.note, dead.reportedBy, dead.status], [cow, 'perto do rio', 'peao', 'OPEN']);
  assert.equal(ok(await call('/animals', { token: owner.token, property: farm })).find((item) => item.animalId === cow).lifecycleStatus, 'ACTIVE');
  const alert = ok(await call('/alerts', { token: owner.token, property: farm })).find((item) => item.to === '/avisos');
  assert.deepEqual([alert.tone, alert.count], ['urgent', 2]);

  const path = `/notices/${dead.id}/resolve`;
  assert.equal((await call(path, { token: peon.token, body: {} })).status, 403);
  assert.equal((await call(path, { token: limited.token, body: {} })).status, 404, 'aviso de outra fazenda');
  assert.deepEqual(await list(limited.token), []);
  const { id: support } = ok(await call(`/platform/clients/${owner.id}/support`, { token: platform.token, body: { reason: 'conferir avisos' } }), 201);
  assert.equal((await call(path, { token: platform.token, support, body: {} })).body.code, 'ERR-SUPPORT-LIMIT');
  ok(await call(path, { token: owner.token, body: { note: 'enterrado' } }));
  assert.equal((await call(path, { token: owner.token, body: {} })).status, 404);
  const [entry] = ok(await call('/audit', { token: owner.token })).filter((item) => item.action === 'FIELD_NOTICE_RESOLVED');
  assert.equal(entry.detail.kind, 'FOUND_DEAD');
  const [closed] = await list(owner.token, farm, 'resolved');
  assert.deepEqual([closed.id, closed.resolvedBy, closed.resolutionNote], [dead.id, 'Dono Atalho', 'enterrado']);
});

test('só a origem confere o caminhão carregado', async () => {
  const load = [await animal(), await animal()];
  const shipmentId = uuidv7();
  const sent = await web(owner.token, 'SHIPMENT_DISPATCHED', { subjectId: shipmentId, payload: { animalIds: load, destinationPropertyId: retiro, purpose: 'MANEJO' } });
  assert.equal(sent.status, 'ACCEPTED', JSON.stringify(sent));
  const loaded = (device, extra) => device.send('SHIPMENT_CHECKPOINT', { subjectId: shipmentId,
    payload: { shipmentId, kind: 'LOADED', place: 'Sede', loadedCount: 1, expectedCount: 2, ...extra } });
  assert.equal((await loaded(limitedPhone)).code, 'SUBJECT_UNKNOWN');
  assert.equal((await loaded(peon, { loadedCount: 3 })).code, 'ERR-EVT-DATA');
  assert.equal((await loaded(peon, { loadedCount: undefined })).code, 'ERR-EVT-DATA');
  assert.equal((await loaded(peon, { note: 'Faltou o 12' })).status, 'ACCEPTED');
  const trip = ok(await call('/shipments', { token: owner.token, property: farm })).find((item) => (item.shipmentId ?? item.id) === shipmentId);
  assert.equal(trip.lastCheckpoint.loadedCount, 1);
  const { checkpoints } = ok(await call(`/shipments/${shipmentId}`, { token: owner.token, property: farm }));
  assert.deepEqual([checkpoints[0].kind, checkpoints[0].loadedCount, checkpoints[0].expectedCount], ['LOADED', 1, 2]);
});

test('fazenda marcada limita documentos, aparelhos, pendências e abates', async () => {
  const pdf = Buffer.from(`%PDF-1.4\n${stamp}\n%%EOF`);
  const store = async (title, bytes) => ok(await call(
    `/documents?${new URLSearchParams({ documentClass: 'OTHER', title, fileName: 'a.pdf' })}`,
    { token: owner.token, raw: bytes }), 201);
  const attach = (documentId, sha256, subjectId) => web(owner.token, 'DOCUMENT_ATTACHED', { subjectId,
    payload: { documentId, sha256, subjectType: 'PROPERTY', subjectId } }, subjectId);
  const [loose, theirs, mine] = [await store('Solto', pdf), await store('Da sede', Buffer.concat([pdf, Buffer.from('1')])), await store('Do retiro', Buffer.concat([pdf, Buffer.from('2')]))];
  for (const [doc, id] of [[theirs, farm], [mine, retiro]]) {
    const verdict = await attach(doc.id, doc.sha256, id);
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  }
  assert.deepEqual(ok(await call('/documents', { token: limited.token })).map((item) => item.title), ['Do retiro']);
  assert.equal(ok(await call('/documents', { token: owner.token })).length, 3);
  for (const [doc, status] of [[loose, 404], [theirs, 404], [mine, 200]]) {
    assert.equal((await call(`/documents/${doc.id}/content`, { token: limited.token })).status, status, doc.title);
  }

  const devices = ok(await call('/devices', { token: limited.token })).map((item) => item.id);
  assert.deepEqual(devices, [limitedPhone.deviceId]);
  assert.equal((await call(`/devices/${peon.deviceId}`, { token: limited.token, method: 'PATCH', body: { label: 'Tomado' } })).status, 403);

  // Recusado na sede: só quem alcança a sede vê e resolve.
  assert.equal((await peon.send('LINK_IDENTIFIER', { animalId: uuidv7(), payload: { visualTagNumber: '1' } })).status, 'CONFLICT');
  const conflicts = ok(await call('/sync/conflicts', { token: owner.token }));
  assert.ok(conflicts.length > 0);
  const theirsOnly = ok(await call('/sync/conflicts', { token: limited.token }));
  assert.ok(theirsOnly.every((item) => item.detail.propertyId === retiro), JSON.stringify(theirsOnly));
  const sede = conflicts.find((item) => item.detail.propertyId === farm);
  assert.equal((await call(`/sync/conflicts/${sede.id}/resolve`, { token: limited.token, body: { outcome: 'DISCARDED', note: 'não é meu' } })).status, 404);
  // Combinado anotado na sede não aparece nem se mexe para quem só trabalha no retiro.
  const partner = ok(await call('/registry/partners', { token: owner.token, body: { kind: 'FARM', name: `Vizinho ${stamp}` } }), 201).id;
  const base = `/registry/partners/${partner}`;
  const about = { kind: 'CONVERSATION', happenedOn: '2026-01-02' };
  const atSede = ok(await call(`${base}/notes`, { token: owner.token, property: farm, body: { ...about, note: 'só da sede' } }), 201).id;
  ok(await call(`${base}/notes`, { token: owner.token, property: retiro, body: { ...about, note: 'do retiro' } }), 201);
  const seen = ok(await call(`${base}/history`, { token: limited.token }));
  assert.deepEqual(seen.notes.map((item) => item.note), ['do retiro']);
  assert.equal((await call(`${base}/notes`, { token: limited.token, body: { ...about, note: 'troquei', correctionOf: atSede } })).status, 404);
  assert.equal((await call(`${base}/notes/${atSede}/close`, { token: limited.token, body: { note: 'não é meu' } })).status, 404);
  const board = ok(await call('/dashboard', { token: limited.token }));
  assert.ok(JSON.stringify(board).includes(`"conflicts":${theirsOnly.length}`), JSON.stringify(board));
  ok(await call('/slaughter', { token: limited.token }));
  ok(await call('/alerts', { token: limited.token }));
});

test('aviso registrado pelo site entra na mesma lista', async () => {
  const made = ok(await call('/events/web', { token: owner.token, property: farm, body: {
    eventType: 'FIELD_NOTICE', subjectId: farm, payload: { kind: 'BROKEN_FENCE', note: 'aviso do site' } } }));
  assert.equal(made.status, 'ACCEPTED', JSON.stringify(made));
  const open = ok(await call('/notices?status=open', { token: owner.token, property: farm }));
  assert.ok(open.some((item) => item.note === 'aviso do site' && item.kind === 'BROKEN_FENCE'));
});
