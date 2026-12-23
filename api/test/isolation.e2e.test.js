const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { payloadHash } = require('../dist/events/canonical.js');

/** Uma organização não alcança o gado, o embarque nem os avisos de outra. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const { newFarm } = require('./helpers/farm.js');
const { nfe } = require('./helpers/nfe.js');
const ORG = '22222222-2222-4222-8222-222222222222';
const PROPERTY_A = '66666666-6666-4666-8666-666666666666';

// Não existe rota para criar organização: a segunda nasce direto no banco de
// laboratório, com o dono do schema do compose.dev.yml.
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const other = { org: uuidv7(), property: uuidv7(), user: uuidv7(), email: `b-${Date.now()}@orgb.example` };
let a;
let b;

async function call(path, { token, body, method, headers } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

const login = async (email, password, extra) =>
  (await call('/auth/dev-login', { body: { email, password, ...extra } })).body;

const record = async (session, eventType, fields) =>
  (await call('/events/web', { token: session.accessToken, body: { eventType, ...fields } })).body;

async function newAnimal(session) {
  const animalId = uuidv7();
  const verdict = await record(session, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  return animalId;
}

const herdOf = async (session) =>
  (await call('/animals', { token: session.accessToken })).body.data;

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Organização B de teste', 'PRODUCER')`, [other.org]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda B', 'Jataí', 'GO')`, [other.property, other.org]);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Pessoa B', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`,
    [other.user, other.org, other.email]);
  for (const role of ['PROD', 'OPER']) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`,
      [other.user, other.org, role]);
  }
  a = await login('joao@santarita.example', 'campo-joao', { web: true });
  b = await login(other.email, 'campo-joao', { web: true });
});

after(() => db.end());

test('não se embarca nem se recebe gado de outra organização', async () => {
  const stolen = await newAnimal(a);
  const dispatched = await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: [stolen], destinationPropertyId: other.property, purpose: 'VENDA' },
  });
  assert.equal(dispatched.code, 'SUBJECT_UNKNOWN');

  // Excedente na chegada fica como divergência e não muda de dono.
  const mine = await newAnimal(b);
  const shipmentId = uuidv7();
  assert.equal((await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [mine], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).status, 'ACCEPTED');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [mine, stolen] },
  })).status, 'ACCEPTED');
  assert.ok((await herdOf(a)).some((animal) => animal.animalId === stolen));
  assert.ok(!(await herdOf(b)).some((animal) => animal.animalId === stolen));
});

test('o embarque de uma organização não é alterado por outra', async () => {
  const shipmentId = uuidv7();
  await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [await newAnimal(a)], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  });
  assert.equal((await record(b, 'GTA_REGISTERED', {
    subjectId: shipmentId, payload: { shipmentId, gtaNumber: '1', gtaUf: 'SP' },
  })).code, 'SUBJECT_UNKNOWN');
  assert.equal((await record(b, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [await newAnimal(b)], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).code, 'ERR-MOV-006');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [] },
  })).code, 'ERR-MOV-005');
});

test('animal que faltou na chegada tem como sair de "em viagem" (R16)', async () => {
  const [arrived, late] = [await newAnimal(a), await newAnimal(a)];
  const shipmentId = uuidv7();
  await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [arrived, late], destinationPropertyId: other.property, purpose: 'VENDA' },
  });
  const entry = { animalId: late, payload: { propertyId: other.property, shipmentId } };
  // Com a viagem aberta quem encerra é o recebimento.
  assert.notEqual((await record(b, 'PROPERTY_ENTRY', entry)).status, 'ACCEPTED');
  assert.equal((await record(b, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [arrived] },
  })).status, 'ACCEPTED');

  const detail = async () => (await call(`/shipments/${shipmentId}`, { token: b.accessToken })).body;
  const missing = (await detail()).animals.find((animal) => animal.animalId === late);
  assert.equal(missing.discrepancy, 'MISSING');
  assert.equal(missing.lifecycleStatus, 'IN_TRANSIT');

  assert.equal((await record(b, 'PROPERTY_ENTRY', entry)).status, 'ACCEPTED');
  assert.ok((await herdOf(b)).some((animal) => animal.animalId === late));
  assert.ok(!(await herdOf(a)).some((animal) => animal.animalId === late));
});

test('planilha e dossiê saem em português e com acento', async () => {
  const animalId = await newAnimal(a);
  const file = async (path) => Buffer.from(await (await fetch(`${BASE}/v1${path}`, {
    headers: { authorization: `Bearer ${a.accessToken}` },
  })).arrayBuffer());
  const sheet = (await file('/reports/animals.csv')).toString('utf8');
  assert.ok(sheet.startsWith('\uFEFFBrinco;Chip;Número oficial;'));
  assert.ok(sheet.includes('Na fazenda'));
  const pdf = (await file(`/reports/animals/${animalId}.pdf`)).toString('latin1');
  assert.ok(pdf.includes('DOSSIÊ DO ANIMAL'));
  assert.ok(pdf.includes('Cadastro do animal'));
  assert.ok(!pdf.includes('REGISTER_ANIMAL'));
  // Com a rede simulada, o envio nunca sai escrito como prova.
  assert.ok(pdf.includes('a rede aqui é simulada'));
  assert.ok(!/Prova na rede: [0-9a-f]{64}/.test(pdf));
  const data = JSON.parse((await file(`/reports/animals/${animalId}.json`)).toString('utf8'));
  assert.equal(data.network.mode, 'simulated');
  assert.ok(data.events.every((event) => event.proofStatus !== 'CONFIRMED' || event.simulated));
});

test('animal morto não embarca (R14)', async () => {
  const animalId = await newAnimal(a);
  assert.equal((await record(a, 'DEATH', {
    animalId, payload: { causeCategory: 'UNKNOWN' },
  })).status, 'ACCEPTED');
  assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: [animalId], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  })).code, 'SUBJECT_CLOSED');
});

test('a fila do aparelho cobra papel e aparelho identificado', async () => {
  const payload = { weightKg: 300, weightSource: 'MANUAL' };
  const now = new Date().toISOString();
  const event = (animalId, extra = {}) => ({
    eventId: uuidv7(), schemaVersion: '1.0', eventType: 'WEIGHING',
    subjectType: 'ANIMAL', subjectId: animalId ?? randomUUID(), animalId,
    occurredAt: now, recordedAt: now, organizationId: randomUUID(),
    actorId: randomUUID(), deviceId: randomUUID(), deviceSequence: 1,
    appVersion: '1.0.0', propertyId: PROPERTY_A, signature: 'sig-stub-dev',
    sourceSystem: 'MOBILE_OFFLINE', payload, payloadHash: payloadHash(payload), ...extra,
  });
  const animalId = await newAnimal(a);

  const semAparelho = await call('/events', { token: a.accessToken, body: event(animalId) });
  assert.equal(semAparelho.status, 403);
  assert.equal(semAparelho.body.code, 'ERR-DEV-001');

  const vet = await login('carla@vet.example', 'campo-carla', { installationId: randomUUID() });
  const semPapel = await call('/events', { token: vet.accessToken, body: event(animalId) });
  assert.equal(semPapel.body.code, 'ERR-AUTH-403');

  const phone = await login('joao@santarita.example', 'campo-joao', { installationId: randomUUID() });
  const semAnimal = await call('/events', { token: phone.accessToken, body: event(undefined) });
  assert.equal(semAnimal.body.code, 'ERR-EVT-DATA');
});

test('o app aberto não esconde quem digita no telefone bloqueado', async () => {
  const hardwareId = randomUUID();
  const phone = { installationId: randomUUID(), hardwareId };
  const open = await login('carla@vet.example', 'campo-carla', phone);
  const { rows: [device] } = await db.query(
    `SELECT id FROM core.device WHERE installation_id = $1`, [phone.installationId]);
  await call(`/devices/${device.id}`, { token: a.accessToken, method: 'PATCH', body: { status: 'BLOCKED' } });

  await call('/auth/me', { token: open.accessToken });
  await call('/auth/dev-login', { body: { email: 'carla@vet.example', password: 'campo-carla', ...phone } });

  const { rows } = await db.query(
    `SELECT detail->>'how' AS how FROM core.audit_log
      WHERE device_id = $1 AND action = 'DEVICE_REFUSED' ORDER BY at`, [device.id]);
  assert.deepEqual(rows.map((row) => row.how), ['session', 'entry']);
});

test('celular e vaga de outra organização não se desligam', async () => {
  const phone = { installationId: randomUUID() };
  await login('carla@vet.example', 'campo-carla', phone);
  const { rows: [device] } = await db.query(
    'SELECT id, assigned_user_id AS owner FROM core.device WHERE installation_id = $1', [phone.installationId]);
  // Mesmo quem administra a outra conta não alcança.
  await db.query(
    `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
     VALUES ($1, $2, 'ADMO', now())`, [other.user, other.org]);
  const release = await call(`/devices/${device.id}/release`, { token: b.accessToken, method: 'POST' });
  assert.equal(release.status, 404, JSON.stringify(release.body));
  const person = await call(`/admin/users/${device.owner}/release-phone`, { token: b.accessToken, method: 'POST' });
  assert.equal(person.status, 404, JSON.stringify(person.body));
  const { rows: [after] } = await db.query('SELECT released_at FROM core.device WHERE id = $1', [device.id]);
  assert.equal(after.released_at, null);
});

test('motoristas repetidos se juntam sem perder viagem, e só na própria organização', async () => {
  const token = a.accessToken;
  const make = async (body) => (await call('/registry/drivers', { token, body })).body.data.id;
  const kept = await make({ name: `Zeca Junta ${Date.now()}` });
  const duplicate = await make({ name: `Zeca J ${Date.now()}`, licenseCategory: 'E' });
  const partner = (await call('/registry/partners', { token, body: { kind: 'FARM', name: `Destino ${Date.now()}` } })).body.data.id;
  const trip = async (driverId) => {
    const id = uuidv7();
    const verdict = await record(a, 'SHIPMENT_DISPATCHED', { subjectId: id, payload: {
      animalIds: [await newAnimal(a)], destinationPartnerId: partner, purpose: 'VENDA', driverId } });
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
    return (await db.query('SELECT driver_id FROM core.shipment WHERE id = $1', [id])).rows[0].driver_id;
  };
  assert.equal(await trip(duplicate), duplicate);

  const merge = (session) => call(`/registry/drivers/${kept}/merge`, {
    token: session.accessToken, body: { duplicateId: duplicate } });
  assert.equal((await merge(b)).status, 404);
  const theirs = (await call('/registry/drivers', { token: b.accessToken, body: { name: 'Motorista de B' } })).body.data.id;
  assert.equal((await call(`/registry/drivers/${kept}/merge`, { token, body: { duplicateId: theirs } })).status, 404);

  const done = await merge(a);
  assert.equal(done.status, 201, JSON.stringify(done.body));
  assert.deepEqual([done.body.data.trips, done.body.data.licenseCategory], [1, 'E']);
  const listed = (await call('/registry/drivers?active=all', { token })).body.data.map((row) => row.id);
  assert.ok(listed.includes(kept) && !listed.includes(duplicate));
  assert.equal((await call(`/registry/drivers/${duplicate}`, { token, method: 'PATCH', body: { active: true } })).status, 404);
  assert.equal((await merge(a)).status, 404);
  // Celular com a lista velha ainda manda o código do repetido.
  assert.equal(await trip(duplicate), kept);
  const { rows } = await db.query(
    `SELECT detail FROM core.audit_log WHERE action = 'DRIVER_MERGED' AND target_id = $1`, [kept]);
  assert.equal(rows[0].detail.trips, 1);
});

test('finalidade de embarque é lista fechada (R18)', async () => {
  // Texto livre passaria pela trava sanitária do abate.
  for (const purpose of ['SLAUGHTER', 'abate', undefined]) {
    assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
      subjectId: uuidv7(),
      payload: { animalIds: [await newAnimal(a)], destinationPropertyId: PROPERTY_A, purpose },
    })).code, 'ERR-EVT-DATA', String(purpose));
  }
});

test('dado que o banco recusa vira veredicto, nunca erro 500', async () => {
  const bad = await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(),
    payload: { animalIds: ['abc'], destinationPropertyId: PROPERTY_A, purpose: 'VENDA' },
  });
  assert.equal(bad.code, 'ERR-EVT-DATA');

  const animalId = await newAnimal(a);
  const link = (n) => record(a, 'LINK_IDENTIFIER', { animalId, payload: { visualTagNumber: `${n}` } });
  assert.equal((await link(1)).status, 'ACCEPTED');
  assert.equal((await link(2)).code, 'IDENTIFIER_TAKEN');

  for (const path of ['/events?from=2026-13-45', '/properties/xyz/paddocks/abc/animals']) {
    assert.equal((await call(path, { token: a.accessToken })).status, 400, path);
  }
  for (const path of ['/events?page=1e30', '/properties/search?q=a&q=b']) {
    assert.equal((await call(path, { token: a.accessToken })).status, 200, path);
  }
  assert.equal((await call('/animals', {
    token: a.accessToken, headers: { 'x-property-id': '-'.repeat(36) },
  })).status, 403);
});

test('correções simultâneas: só uma vale', async () => {
  const animalId = await newAnimal(a);
  const eventId = uuidv7();
  await record(a, 'WEIGHING', { eventId, animalId, payload: { weightKg: 400, weightSource: 'MANUAL' } });
  const verdicts = await Promise.all([410, 420, 430, 440].map((weightKg) => record(a, 'CORRECTED', {
    animalId, correctionOf: eventId,
    payload: { targetEventId: eventId, correctedFields: { weightKg }, reason: 'digitou errado' },
  })));
  assert.equal(verdicts.filter((verdict) => verdict.status === 'ACCEPTED').length, 1);
  assert.equal(verdicts.filter((verdict) => verdict.code === 'ERR-COR-002').length, 3);
});

const sell = async (from, animalIds, to, seen = animalIds) => {
  const shipmentId = uuidv7();
  const sent = await record(from.session, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { shipmentId, animalIds, destinationPropertyId: to.property, purpose: 'VENDA' },
  });
  assert.equal(sent.status, 'ACCEPTED', JSON.stringify(sent));
  const got = await record(to.session, 'SHIPMENT_RECEIVED', {
    subjectId: shipmentId, payload: { shipmentId, readAnimalIds: seen },
  });
  assert.equal(got.status, 'ACCEPTED', JSON.stringify(got));
  return shipmentId;
};
const read = async (session, path) => {
  const { status, body } = await call(path, { token: session.accessToken });
  assert.equal(status, 200, `${path} ${JSON.stringify(body)}`);
  return body.data ?? body;
};

test('quem vendeu vê o que registrou, nunca o que o dono novo registra', async () => {
  const animalId = await newAnimal(a);
  await record(a, 'WEIGHING', { animalId, payload: { weightKg: 300, weightSource: 'MANUAL' } });
  await sell({ session: a }, [animalId], { session: b, property: other.property });
  await record(b, 'WEIGHING', { animalId, payload: { weightKg: 333, weightSource: 'MANUAL' } });
  await record(b, 'LINK_IDENTIFIER', { animalId, payload: { visualTagNumber: `NOVO-${Date.now()}` } });

  const past = await read(a, `/animals/${animalId}/timeline`);
  assert.ok(past.length >= 2 && !JSON.stringify(past).includes('333') && !JSON.stringify(past).includes('Pessoa B'));
  assert.deepEqual((await read(a, `/animals/${animalId}/weights`)).map((item) => Number(item.weightKg)), [300]);
  assert.ok(!JSON.stringify(await read(a, `/animals/${animalId}/identifiers`)).includes('NOVO-'));

  // Quem comprou recebe a história inteira, sem o nome de quem trabalha na outra.
  const full = await read(b, `/animals/${animalId}/timeline`);
  assert.ok(JSON.stringify(full).includes('333') && full.some((item) => item.payload?.weightKg === 300));
  assert.ok(!JSON.stringify(full).includes('João') && full.some((item) => item.actorName === 'Pessoa B'));
});

test('gado dado por falta e revendido não volta para quem o esperava', async () => {
  const [ok, lost] = [await newAnimal(a), await newAnimal(a)];
  await sell({ session: a }, [ok, lost], { session: b, property: other.property }, [ok]);
  // Apareceu na origem, que o vendeu de novo, para dentro da própria conta.
  assert.equal((await record(a, 'PROPERTY_ENTRY', { animalId: lost, payload: {} })).status, 'ACCEPTED');
  const shipmentId = uuidv7();
  await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { shipmentId, animalIds: [lost], destinationPropertyId: PROPERTY_A, purpose: 'MANEJO' },
  });
  await record(a, 'SHIPMENT_RECEIVED', { subjectId: shipmentId, payload: { shipmentId, readAnimalIds: [] } });
  const taken = await record(b, 'PROPERTY_ENTRY', { animalId: lost, payload: {} });
  assert.equal(taken.code, 'SUBJECT_UNKNOWN');
});

test('dois embarques ao mesmo tempo não levam o mesmo animal', async () => {
  const animalId = await newAnimal(a);
  const verdicts = await Promise.all([1, 2, 3, 4].map(() => {
    const shipmentId = uuidv7();
    return record(a, 'SHIPMENT_DISPATCHED', {
      subjectId: shipmentId, payload: { shipmentId, animalIds: [animalId], destinationPropertyId: other.property, purpose: 'VENDA' },
    });
  }));
  assert.equal(verdicts.filter((item) => item.status === 'ACCEPTED').length, 1, JSON.stringify(verdicts));
});

test('o chip em uso não conta qual é o animal do outro cliente', async () => {
  const [mine, theirs] = [await newAnimal(a), await newAnimal(b)];
  const rfidCode = `9${String(Date.now()).padStart(14, '0')}`;
  assert.equal((await record(a, 'LINK_IDENTIFIER', { animalId: mine, payload: { rfidCode } })).status, 'ACCEPTED');
  const hidden = await record(b, 'LINK_IDENTIFIER', { animalId: theirs, payload: { rfidCode } });
  assert.equal(hidden.code, 'IDENTIFIER_TAKEN');
  assert.ok(!hidden.detail.includes(mine));
  const own = await record(a, 'LINK_IDENTIFIER', { animalId: await newAnimal(a), payload: { rfidCode } });
  assert.ok(own.detail.includes(mine));

  // Mesmo sabendo o código, ler a mais na chegada não abre a ficha dele.
  const shipmentId = await sell({ session: b }, [theirs], { session: b, property: other.property }, [theirs, mine]);
  const extra = (await read(b, `/shipments/${shipmentId}`)).animals.find((item) => item.animalId === mine);
  assert.deepEqual([extra.discrepancy, extra.rfidCode, extra.lifecycleStatus], ['EXCESS', null, null]);

  const calf = await record(b, 'REGISTER_ANIMAL', {
    animalId: uuidv7(), payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'BORN_ON_PROPERTY', damId: mine },
  });
  assert.equal(calf.code, 'ERR-EVT-DATA');
});

test('registro ruim de um cliente não derruba o relatório do outro', async () => {
  for (const birthDate of ['infinity', '0001-01-01', '2026-02-31', '9999-01-01', 5]) {
    const verdict = await record(b, 'REGISTER_ANIMAL', {
      animalId: uuidv7(), payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'BORN_ON_PROPERTY', birthDate },
    });
    assert.equal(verdict.code, 'ERR-ANI-003', String(birthDate));
  }
  // O aplicativo manda o nascimento com hora.
  assert.equal((await record(b, 'REGISTER_ANIMAL', {
    animalId: uuidv7(), payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'BORN_ON_PROPERTY', birthDate: '2026-01-10T07:30:00.000' },
  })).status, 'ACCEPTED');

  const lost = await newAnimal(b);
  await sell({ session: b }, [lost], { session: b, property: other.property }, []);
  assert.equal((await record(b, 'PROPERTY_ENTRY', { animalId: lost, payload: { propertyId: 7 } })).status, 'REJECTED');
  // Mesmo que já estivesse gravado assim no banco.
  await db.query(`UPDATE core.animal SET birth_type = 'BORN_ON_PROPERTY', birth_date = 'infinity' WHERE id = $1`, [lost]);
  for (const report of ['stock', 'movements']) await read(a, `/reports/tables/${report}`);
  await db.query('UPDATE core.animal SET birth_date = NULL WHERE id = $1', [lost]);
});

test('uma organização não lê nem resolve o aviso do campo de outra', async () => {
  // Aviso só nasce no aparelho do campo.
  const phone = await login('joao@santarita.example', 'campo-joao', { installationId: randomUUID() });
  const { principal } = phone;
  const payload = { kind: 'NO_WATER', note: 'só da fazenda A' };
  const now = new Date().toISOString();
  const { body: sent } = await call('/events', { token: phone.accessToken, body: {
    eventId: uuidv7(), schemaVersion: '1.0', eventType: 'FIELD_NOTICE',
    subjectType: 'PROPERTY', subjectId: PROPERTY_A, occurredAt: now, recordedAt: now,
    organizationId: principal.organizationId, actorId: principal.actorId, deviceId: principal.deviceId,
    deviceSequence: 1, appVersion: '1.0.0', propertyId: PROPERTY_A, signature: 'sig-stub-dev',
    sourceSystem: 'MOBILE_OFFLINE', payload, payloadHash: payloadHash(payload),
  } });
  assert.equal(sent.status, 'ACCEPTED', JSON.stringify(sent));
  const open = async (session) => (await call('/notices', { token: session.accessToken })).body.data;
  const { id } = (await open(a)).find((item) => item.note === 'só da fazenda A');
  assert.deepEqual(await open(b), []);
  // A foto do aviso segue a mesma cerca: nem mandar, nem ver.
  const photo = (session, method) => fetch(`${BASE}/v1/notices/${id}/photo`, {
    method,
    headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/octet-stream' },
    ...(method === 'POST' && { body: Buffer.from('ffd8ffe0', 'hex') }),
  });
  assert.equal((await photo(b, 'POST')).status, 404);
  assert.equal((await photo(b, 'GET')).status, 404);
  const resolve = (session) => call(`/notices/${id}/resolve`, { token: session.accessToken, body: { note: 'feito' } });
  assert.equal((await resolve(b)).status, 404);
  assert.equal((await resolve(a)).status, 200);

  // A resolução não nasce de evento: sem isto ela sumia da cópia do cliente.
  const backup = async (email) => (await call('/organization/backup', { token: (await login(email, 'campo-joao', { web: true })).accessToken })).body;
  const copy = await backup('joao@santarita.example');
  assert.equal(copy.avisosResolvidos?.find((item) => item.notice_id === id)?.note, 'feito', JSON.stringify(copy).slice(0, 200));
});

test('o perfil mostra só o que a própria pessoa registrou', async () => {
  await newAnimal(a);
  const page = async (query) => (await call(`/events?${query}`, { token: a.accessToken })).body;
  const mine = await page('mine=1');
  assert.ok(mine.total > 0);
  const { rows: [{ total }] } = await db.query(
    `SELECT count(*)::int AS total FROM core.event WHERE actor_id = $1 AND organization_id = $2 AND property_id = $3`,
    [a.principal.actorId, a.principal.organizationId, PROPERTY_A]);
  assert.equal(mine.total, total);
  // Outra pessoa da mesma fazenda não recebe os registros desta.
  const vet = await login('carla@vet.example', 'campo-carla', { web: true });
  const theirs = (await call('/events?mine=1', { token: vet.accessToken })).body;
  assert.ok(theirs.data.every((event) => !mine.data.some((own) => own.eventId === event.eventId)));
});

test('pasta de embarque é só de quem prepara: destino, motorista e chave não veem', async () => {
  const token = a.accessToken;
  const good = (response, status = 200) => {
    assert.equal(response.status, status, JSON.stringify(response.body));
    return response.body.data;
  };
  const email = `motorista-${Date.now()}@orga.example`;
  const person = good(await call('/admin/users', {
    token, body: { name: 'Motorista da pasta', roles: ['TRAN'], email, password: 'senha-motorista' },
  }), 201);
  // Quem ganha o papel Transportador já entra na frota.
  const driver = person.driver;
  const wheel = await login(email, 'senha-motorista');
  const { id: keyId, key } = good(await call('/organization/api-keys', { token, body: { name: 'ERP da pasta' } }), 201);

  const animalIds = [await newAnimal(a)];
  const prepare = async () => {
    const folder = good(await call('/shipments/drafts', {
      token, body: { animalIds, purpose: 'VENDA', destinationPropertyId: other.property, driverId: driver.id },
    }), 201);
    const gtaNumber = String(Date.now()).slice(-9);
    const shipmentId = folder.shipmentId;
    assert.equal((await record(a, 'GTA_REGISTERED', {
      subjectId: shipmentId, payload: { shipmentId, gtaNumber, gtaUf: 'GO' },
    })).status, 'ACCEPTED');
    const file = await fetch(`${BASE}/v1/documents?${new URLSearchParams({ documentClass: 'INVOICE', title: 'Nota da pasta' })}`, {
      method: 'POST', body: Buffer.from('%PDF-1.4\n%%EOF'),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
    });
    const { id: documentId, sha256 } = (await file.json()).data;
    assert.equal((await record(a, 'DOCUMENT_ATTACHED', {
      subjectId: shipmentId, payload: { documentId, sha256, subjectType: 'SHIPMENT', subjectId: shipmentId },
    })).status, 'ACCEPTED');
    return { shipmentId, documentId, gtaNumber };
  };
  const hidden = async ({ shipmentId, documentId, gtaNumber }, moment) => {
    for (const [who, session] of [['destino', b.accessToken], ['motorista', wheel.accessToken], ['chave', key]]) {
      const label = `${who}, pasta ${moment}`;
      assert.ok(!JSON.stringify((await call('/shipments', { token: session })).body).includes(shipmentId), label);
      for (const path of ['', '/checkpoints', '/folder', '/folder.pdf']) {
        const { status } = await call(`/shipments/${shipmentId}${path}`, { token: session });
        assert.ok([403, 404].includes(status), `${label}: ${path} respondeu ${status}`);
      }
      const guides = await call('/gta', { token: session });
      assert.ok(!JSON.stringify(guides.body).includes(gtaNumber), label);
      if (who !== 'chave') {
        assert.ok([403, 404].includes((await call(`/documents/${documentId}`, { token: session })).status), label);
        assert.ok([403, 404].includes((await call(`/documents/${documentId}/content`, { token: session })).status), label);
      }
      for (const method of ['PATCH', 'DELETE']) {
        const { status } = await call(`/shipments/drafts/${shipmentId}`, { token: session, method, body: {} });
        assert.ok([403, 404].includes(status), `${label}: ${method} respondeu ${status}`);
      }
    }
    // Quem recebe não descobre pelo veredicto que existe uma pasta para ele.
    for (const [type, payload] of [
      ['SHIPMENT_RECEIVED', { readAnimalIds: animalIds }],
      ['SHIPMENT_CHECKPOINT', { kind: 'PASSED', place: 'Trevo' }],
      ['GTA_REGISTERED', { gtaNumber: '1', gtaUf: 'GO' }],
    ]) {
      const verdict = await record(b, type, { subjectId: shipmentId, payload: { shipmentId, ...payload } });
      assert.equal(verdict.code, 'SUBJECT_UNKNOWN', `${type}: ${JSON.stringify(verdict)}`);
    }
    // Nem toma a pasta para si, mandando o próprio gado por ela.
    assert.equal((await record(b, 'SHIPMENT_DISPATCHED', {
      subjectId: shipmentId,
      payload: { shipmentId, animalIds: [await newAnimal(b)], destinationPropertyId: other.property, purpose: 'VENDA' },
    })).code, 'ERR-MOV-006');
  };
  const stats = async (session) => (await call('/shipments/stats', { token: session })).body;
  const before = [await stats(token), await stats(b.accessToken)];

  const first = await prepare();
  await hidden(first, 'aberta');
  assert.deepEqual([await stats(token), await stats(b.accessToken)], before, 'pasta não conta como viagem');
  good(await call(`/shipments/drafts/${first.shipmentId}`, { token, method: 'DELETE' }));
  await hidden(first, 'descartada');

  const second = await prepare();
  const { shipmentId } = second;
  assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { shipmentId, animalIds, destinationPropertyId: other.property, purpose: 'VENDA' },
  })).status, 'ACCEPTED');
  for (const session of [b.accessToken, wheel.accessToken, key]) {
    const trip = await call(`/shipments/${shipmentId}`, { token: session });
    assert.equal(trip.status, 200, 'depois que sai, todos veem a viagem');
    assert.equal(trip.body.status, 'DISPATCHED');
  }
  const seen = (await call(`/shipments/${shipmentId}`, { token: b.accessToken })).body;
  assert.deepEqual(seen.steps, [], 'as etapas são da casa de quem expede');
  assert.equal(seen.driverId, null);
  assert.equal(seen.driverName, null);
  await call(`/organization/api-keys/${keyId}/revoke`, { token, method: 'POST' });
});

test('pendências: só a própria organização lê e resolve; juntas, só o registro repetido', async () => {
  const unknown = uuidv7();
  const conflict = async (animalId, payload) => {
    const verdict = await record(a, 'WEIGHING', { animalId, payload });
    assert.equal(verdict.status, 'CONFLICT', JSON.stringify(verdict));
  };
  const weight = { weightKg: 300 + (Date.now() % 1000) / 10, weightSource: 'MANUAL' };
  await conflict(unknown, weight);
  await conflict(unknown, weight);
  await conflict(uuidv7(), weight);
  const list = async (session, query = '') =>
    (await call(`/sync/conflicts${query}`, { token: session.accessToken })).body.data;
  const open = await list(a);
  const twins = open.filter((item) => item.detail.animalId === unknown);
  const loose = open.find((item) => item.detail.animalId !== unknown && item.detail.payload?.weightKg === weight.weightKg);
  assert.equal(twins.length, 2);
  assert.equal(twins[0].sameKey, twins[1].sameKey);
  assert.equal(twins[0].actorName !== null, true);
  const ids = twins.map((item) => item.id);
  const many = (session, chosen) => call('/sync/conflicts/resolve-many', {
    token: session.accessToken, body: { ids: chosen, outcome: 'DISCARDED', note: 'repetida' },
  });

  assert.equal((await call(`/sync/conflicts/${ids[0]}`, { token: b.accessToken })).status, 404);
  assert.equal((await many(b, ids)).status, 404);
  assert.ok((await list(b, '?status=all')).every((item) => !ids.includes(item.id)));
  assert.equal((await many(a, [...ids, loose.id])).status, 400, 'misturado é recusado inteiro');
  assert.equal((await list(a)).filter((item) => ids.includes(item.id)).length, 2);

  const detail = (await call(`/sync/conflicts/${ids[0]}`, { token: a.accessToken })).body.data;
  assert.deepEqual(detail.system, { animal: null, holder: null, shipment: null });

  // O mesmo conteúdo em outro dia não é repetição.
  const move = (animalId, day) => db.query(
    `UPDATE core.sync_conflict SET detail = jsonb_set(detail, '{occurredAt}', to_jsonb($2::text)) WHERE id = $1`, [animalId, day]);
  const { rows: [kept] } = await db.query('SELECT detail FROM core.sync_conflict WHERE id = $1', [ids[1]]);
  await move(ids[1], '2026-01-05T12:00:00.000Z');
  assert.equal((await many(a, ids)).status, 400, 'dias diferentes');
  // Registro antigo, sem o animal no campo próprio: dois animais diferentes nunca vão juntos.
  const old = (id, animal) => db.query(
    `UPDATE core.sync_conflict SET detail = jsonb_build_object('eventType', 'WEIGHING', 'payload', detail->'payload', 'detail', $2::text)
      WHERE id = $1`, [id, `animal ${animal} inexistente nesta base`]);
  await old(ids[0], uuidv7());
  await old(ids[1], uuidv7());
  assert.equal((await many(a, ids)).status, 400, 'registros antigos');
  for (const id of ids) await db.query('UPDATE core.sync_conflict SET detail = $2 WHERE id = $1', [id, kept.detail]);

  assert.equal((await many(a, ids)).status, 200);
  assert.ok((await list(a)).every((item) => !ids.includes(item.id)));
  const done = (await list(a, '?status=resolved')).find((item) => item.id === ids[0]);
  assert.deepEqual([done.status, done.note, !!done.resolvedByName], ['DISCARDED', 'repetida', true]);
});

test('histórico e combinados do parceiro: só da própria organização, e nada se apaga', async () => {
  const token = a.accessToken;
  const made = await call('/registry/partners', { token, body: { kind: 'FARM', name: `Vizinho ${Date.now()}` } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const partner = made.body.data.id;
  const base = `/registry/partners/${partner}`;
  const animalId = await newAnimal(a);
  const shipmentId = uuidv7();
  const sent = await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds: [animalId], destinationPartnerId: partner, purpose: 'VENDA' } });
  assert.equal(sent.status, 'ACCEPTED', JSON.stringify(sent));

  const body = { kind: 'LOAN', happenedOn: '2026-01-10', note: 'emprestou um touro', amount: 150.5 };
  const first = await call(`${base}/notes`, { token, body });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const fixed = await call(`${base}/notes`, { token, body: { ...body, note: 'emprestou dois touros', correctionOf: first.body.data.id } });
  assert.equal(fixed.status, 201, JSON.stringify(fixed.body));
  assert.equal((await call(`${base}/notes`, { token, body: { ...body, correctionOf: first.body.data.id } })).status, 400);
  assert.equal((await call(`${base}/notes/${first.body.data.id}/close`, { token, body: { note: 'devolveu' } })).status, 404);

  for (const response of [
    await call(`${base}/history`, { token: b.accessToken }),
    await call(`${base}/notes`, { token: b.accessToken, body }),
    await call(`${base}/notes/${fixed.body.data.id}/close`, { token: b.accessToken, body: { note: 'não é meu' } }),
  ]) assert.equal(response.status, 404);

  assert.equal((await call(`${base}/notes/${fixed.body.data.id}/close`, { token, body: { note: 'devolveu' } })).status, 200);
  const history = (await call(`${base}/history`, { token })).body.data;
  assert.deepEqual(history.shipments.map((s) => [s.id, s.heads, s.isDestination]), [[shipmentId, 1, true]]);
  assert.equal(history.notes.length, 2);
  const old = history.notes.find((n) => n.id === first.body.data.id);
  assert.deepEqual([old.note, old.correctedBy], ['emprestou um touro', fixed.body.data.id]);
  assert.equal(history.notes.find((n) => n.id === fixed.body.data.id).closingNote, 'devolveu');

  // Compra: a entrada do gado guarda o vendedor, e ele é conferido como destino de embarque.
  const buy = (session, payload) => record(session, 'REGISTER_ANIMAL', {
    animalId: uuidv7(), payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...payload } });
  assert.equal((await buy(a, { sellerPartnerId: partner })).status, 'ACCEPTED');
  assert.equal((await buy(b, { sellerPartnerId: partner })).status, 'REJECTED');
  assert.equal((await buy(a, { birthType: 'BORN', sellerPartnerId: partner })).status, 'REJECTED');
  const bought = (await call(`${base}/history`, { token })).body.data.purchases;
  assert.deepEqual(bought.map((entry) => entry.heads), [1]);

  // "Quem mexeu" diz que houve combinado, sem repetir texto nem valor.
  const { rows } = await db.query(
    `SELECT detail::text AS detail FROM core.audit_log WHERE target_id = $1 AND action LIKE 'PARTNER_NOTE%'`, [partner]);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((row) => !row.detail.includes('touro') && !row.detail.includes('150.5')));
});

test('nota fiscal: rascunho e notas não saem da organização nem das fazendas da pessoa', async () => {
  const data = { recipient: { name: 'Comprador reservado' } };
  const made = await call('/invoices/drafts', { token: a.accessToken, body: { data } });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const path = `/invoices/drafts/${made.body.data.id}`;
  assert.equal((await call(path, { token: b.accessToken })).status, 404);
  assert.equal((await call(path, { token: b.accessToken, method: 'DELETE' })).status, 404);

  // A mesma conta, com acesso só a outra fazenda.
  const farm = await newFarm(db, ORG, { name: 'Fazenda só da nota' });
  const id = randomUUID();
  const email = `nota-fazenda-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'De uma fazenda', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, ORG, email]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'PROD', now() - interval '1 day')`, [id, ORG]);
  await db.query(
    'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
    [id, ORG, farm]);
  const limited = (await login(email, 'campo-joao', { web: true })).accessToken;
  assert.equal((await call(path, { token: limited })).status, 404);
  const list = (await call('/invoices/drafts', { token: limited })).body.data;
  assert.ok(!list.some((row) => row.id === made.body.data.id));

  // Nota presa a um embarque da primeira fazenda, guardada por quem alcança todas.
  const shipmentId = uuidv7();
  assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [await newAnimal(a)], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).status, 'ACCEPTED');
  const stored = await (await fetch(`${BASE}/v1/documents?documentClass=INVOICE&title=Nota`, {
    method: 'POST',
    headers: { authorization: `Bearer ${a.accessToken}`, 'content-type': 'application/octet-stream' },
    body: nfe({ number: 9100 }),
  })).json();
  assert.equal((await record(a, 'DOCUMENT_ATTACHED', {
    subjectId: shipmentId,
    payload: {
      documentId: stored.data.id, subjectType: 'SHIPMENT', subjectId: shipmentId,
      documentClass: 'INVOICE', sha256: stored.data.sha256,
    },
  })).status, 'ACCEPTED');
  const sees = async (token) => (await call('/invoices', { token })).body.data.some((row) => row.id === stored.data.id);
  assert.equal(await sees(a.accessToken), true);
  assert.equal(await sees(limited), false);
  assert.equal(await sees(b.accessToken), false);
  assert.equal((await call(`/invoices/prefill?shipmentId=${shipmentId}`, { token: limited })).status, 404);
  await db.query('UPDATE core.property SET active = false WHERE id = $1', [farm]);
});

test('o comprovante da brucelose não mostra bezerra de outra organização', async () => {
  const mine = await read(a, '/reports/tables/brucellosis');
  const theirs = await read(b, '/reports/tables/brucellosis');
  const tags = new Set(mine.rows.map((row) => row[0]).filter(Boolean));
  assert.ok(theirs.rows.every((row) => !tags.has(row[0])));
  assert.equal(theirs.rows.length, 0);
});

test('a folha do frigorífico de uma organização não sai para outra', async () => {
  const animalId = await newAnimal(a);
  const lot = `Sigiloso ${uuidv7()}`;
  assert.equal((await record(a, 'LOT_CHANGE', { animalId, payload: { toLot: lot } })).status, 'ACCEPTED');
  const shipmentId = uuidv7();
  assert.equal((await record(a, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId, payload: { animalIds: [animalId], destinationPropertyId: other.property, purpose: 'VENDA' },
  })).status, 'ACCEPTED');
  for (const query of [`lot=${encodeURIComponent(lot)}`, `shipment=${shipmentId}`]) {
    // Nem o destino: a folha é de quem vende.
    assert.equal((await call(`/reports/tables/packer?${query}`, { token: b.accessToken })).status, 404, query);
  }
});

test('tarefa de uma organização não aparece nem é mexida por outra', async () => {
  const task = { title: `Sigilosa ${uuidv7()}`, dueOn: '2030-01-01' };
  const created = await call('/tasks', { token: a.accessToken, body: task });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { id } = created.body.data;
  assert.ok(!JSON.stringify((await call('/tasks', { token: b.accessToken })).body).includes(task.title));
  assert.ok(!JSON.stringify((await call('/tasks/mine', { token: b.accessToken })).body).includes(task.title));
  for (const [path, method, body] of [[`/tasks/${id}/done`, 'POST', {}], [`/tasks/${id}/cancel`, 'POST'], [`/tasks/${id}`, 'PATCH', task]]) {
    assert.equal((await call(path, { token: b.accessToken, method, body })).status, 404, path);
  }
  // O animal de A não entra numa tarefa de B.
  const stolen = await call('/tasks', { token: b.accessToken, body: { ...task, animalId: await newAnimal(a) } });
  assert.equal(stolen.body.code, 'ERR-TASK-001');
  assert.equal((await call(`/tasks/${id}/cancel`, { token: a.accessToken, method: 'POST' })).status, 200);
});

test('o rodízio de pasto de uma organização não abre para outra', async () => {
  assert.equal((await call(`/properties/${PROPERTY_A}/paddocks/rotation`, { token: b.accessToken })).status, 404);
});
