const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomInt } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Cadastros de parceiro, veículo e motorista. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const other = { org: uuidv7(), user: uuidv7(), email: `b-${Date.now()}@orgb.example` };
const publicEmail = `publ-${Date.now()}@publico.example`;
const plate = () => `T${'ABCDEFGHIJ'[randomInt(10)]}${'ABCDEFGHIJ'[randomInt(10)]}${randomInt(10)}${'ABCDEFGHIJ'[randomInt(10)]}${randomInt(10, 99)}`;
let farm;
let vet;
let outsider;
let stranger;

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
const create = async (name, body, token = farm) => {
  const response = await call(`/registry/${name}`, token, body);
  assert.equal(response.status, 201, JSON.stringify(response));
  return response.data;
};
const patch = (name, id, body, token = farm) => call(`/registry/${name}/${id}`, token, body, 'PATCH');
const list = async (name, token = farm, query = '') => (await call(`/registry/${name}${query}`, token)).data;

async function newUser(id, org, email, roles) {
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Teste', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
}

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Organização B de teste', 'PRODUCER')`, [other.org]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda B', 'Jataí', 'GO')`, [uuidv7(), other.org]);
  await newUser(other.user, other.org, other.email, ['PROD']);
  await newUser(uuidv7(), '22222222-2222-4222-8222-222222222222', publicEmail, ['PUBL']);
  farm = await login('joao@santarita.example', 'campo-joao');
  vet = await login('carla@vet.example', 'campo-carla');
  outsider = await login(other.email, 'campo-joao');
  stranger = await login(publicEmail, 'campo-joao');
});

after(() => db.end());

test('parceiro: cadastra, limpa campo, desativa e reativa', async () => {
  const partner = await create('partners', {
    kind: 'SLAUGHTERHOUSE', name: '  Frigorífico Bom Corte ', cnpj: '11.222.333/0001-81',
    uf: 'go', municipality: 'Jataí', phone: '(64) 99999-0000', inspectionCode: 'SIF 123',
    lat: -17.88, lon: -51.71,
  });
  assert.equal(partner.name, 'Frigorífico Bom Corte');
  assert.equal(partner.cnpj, '11222333000181');
  assert.equal(partner.uf, 'GO');
  assert.equal(partner.shipmentCount, 0);
  assert.equal(partner.active, true);

  const cleared = await patch('partners', partner.id, { phone: '', municipality: null, lat: '', lon: null });
  assert.equal(cleared.status, 200, JSON.stringify(cleared));
  assert.equal(cleared.data.phone, null);
  assert.equal(cleared.data.municipality, null);
  assert.equal(cleared.data.lat, null);
  assert.equal(cleared.data.inspectionCode, 'SIF 123');

  await patch('partners', partner.id, { active: false });
  assert.ok(!(await list('partners')).some((row) => row.id === partner.id));
  assert.ok((await list('partners', farm, '?active=all')).some((row) => row.id === partner.id));
  assert.equal((await patch('partners', partner.id, { active: true })).data.active, true);

  const alpha = await create('partners', { kind: 'OTHER', name: 'Alfa', cnpj: '12.abc.345/01de-35' });
  assert.equal(alpha.cnpj, '12ABC34501DE35');

  // Sem mudança não entra na auditoria; a auditoria não leva telefone.
  await patch('partners', partner.id, { active: true, name: 'Frigorífico Bom Corte' });
  const { rows } = await db.query(
    'SELECT action, detail FROM core.audit_log WHERE target_id = $1 ORDER BY at, id', [partner.id]);
  assert.deepEqual(rows.map((row) => row.action),
    ['PARTNER_CREATED', 'PARTNER_UPDATED', 'PARTNER_UPDATED', 'PARTNER_UPDATED']);
  assert.ok(!JSON.stringify(rows).includes('99999'));
  assert.deepEqual(rows[1].detail.changed.sort(), ['lat', 'lon', 'municipality', 'phone']);
});

test('entrada ruim dá 400 com frase em português', async () => {
  const base = { kind: 'CARRIER', name: 'Transportes' };
  const bad = [
    {}, { name: 'Sem tipo' }, { ...base, name: null }, { ...base, name: '   ' }, { ...base, name: 7 },
    { ...base, kind: 'X' }, { ...base, cnpj: '11.222.333/0001-82' }, { ...base, cnpj: '00.000.000/0000-00' },
    { ...base, uf: 'ZZ' }, { ...base, rntrcValidUntil: '2026-02-31' }, { ...base, rntrcValidUntil: '0000-01-01' },
    { ...base, lat: -17 }, { ...base, lon: -51 }, { ...base, lat: 91, lon: 0 }, { ...base, lat: 'a', lon: 0 },
    { ...base, active: 'sim' }, { ...base, cpf: '12345678900' }, { ...base, notes: 'x'.repeat(501) },
  ];
  for (const body of bad) {
    const response = await call('/registry/partners', farm, body);
    assert.equal(response.status, 400, `${JSON.stringify(body)} ${JSON.stringify(response)}`);
  }
  const partner = await create('partners', base);
  for (const body of [{ name: null }, { kind: null }, { active: null }, { lat: 1 }]) {
    assert.equal((await patch('partners', partner.id, body)).status, 400, JSON.stringify(body));
  }
  for (const body of [{ kind: 'TRUCK' }, { plate: 'AB1234', kind: 'TRUCK' },
    { plate: plate(), kind: 'TRUCK', capacityHead: 0 }, { plate: plate(), kind: 'TRUCK', capacityHead: 1.5 },
    { plate: plate(), kind: 'TRUCK', carrierPartnerId: 'abc' }]) {
    assert.equal((await call('/registry/vehicles', farm, body)).status, 400, JSON.stringify(body));
  }
  for (const body of [{}, { name: 'Zé', licenseCategory: 'F' }, { name: 'Zé', licenseNumber: '1' },
    { name: 'Zé', licenseValidUntil: '31/12/2027' }]) {
    assert.equal((await call('/registry/drivers', farm, body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await patch('drivers', 'abc', { name: 'Zé' })).status, 400);
  assert.equal((await patch('drivers', uuidv7(), { name: 'Zé' })).status, 404);
});

test('veículo e motorista: placa repetida, transportadora e viagem aberta', async () => {
  const carrier = await create('partners', { kind: 'CARRIER', name: 'Boiadeiro', rntrc: '123456789' });
  const slaughterhouse = await create('partners', { kind: 'SLAUGHTERHOUSE', name: 'Destino' });
  const foreign = await create('partners', { kind: 'CARRIER', name: 'Alheia' }, outsider);
  const value = plate();
  const vehicle = await create('vehicles', {
    plate: `${value.slice(0, 3).toLowerCase()}-${value.slice(3)}`, kind: 'SEMI_TRAILER',
    capacityHead: 40, carrierPartnerId: carrier.id, licenseValidUntil: '2027-03-01',
  });
  assert.equal(vehicle.plate, value);
  assert.equal(vehicle.carrierName, 'Boiadeiro');
  assert.equal(vehicle.licenseValidUntil, '2027-03-01');
  assert.equal(vehicle.openShipmentId, null);

  const again = await call('/registry/vehicles', farm, { plate: value, kind: 'TRUCK' });
  assert.equal(again.status, 409);
  assert.match(again.message, /já está cadastrada/);
  const second = await create('vehicles', { plate: plate(), kind: 'TRUCK' });
  assert.equal((await patch('vehicles', second.id, { plate: value })).status, 409);
  await patch('vehicles', vehicle.id, { active: false });
  assert.match((await call('/registry/vehicles', farm, { plate: value, kind: 'TRUCK' })).message, /Reative/);
  await patch('vehicles', vehicle.id, { active: true });
  // A mesma placa pode existir em outra organização.
  await create('vehicles', { plate: value, kind: 'TRUCK' }, outsider);

  for (const carrierPartnerId of [slaughterhouse.id, foreign.id, uuidv7()]) {
    assert.equal((await patch('vehicles', second.id, { carrierPartnerId })).status, 400);
    assert.equal((await call('/registry/drivers', farm, { name: 'João', carrierPartnerId })).status, 400);
  }

  for (const capacityHead of ['', null]) {
    await patch('vehicles', second.id, { capacityHead: 10 });
    assert.equal((await patch('vehicles', second.id, { capacityHead })).data.capacityHead, null);
  }

  const driver = await create('drivers', {
    name: 'Pedro', licenseCategory: 'ae', licenseValidUntil: '2028-01-10',
    autonomous: false, carrierPartnerId: carrier.id,
  });
  assert.equal(driver.licenseCategory, 'AE');

  const animalId = uuidv7();
  const record = async (eventType, fields) => {
    const verdict = await call('/events/web', farm, { eventType, ...fields });
    assert.equal(verdict.status, 'ACCEPTED', JSON.stringify(verdict));
  };
  await record('REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  const shipmentId = uuidv7();
  await record('SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: {
      animalIds: [animalId], destinationPartnerId: slaughterhouse.id, purpose: 'VENDA',
      carrierPartnerId: carrier.id, vehicleId: vehicle.id, driverId: driver.id,
    },
  });
  const find = async (name, id) => (await list(name)).find((row) => row.id === id);
  assert.equal((await find('vehicles', vehicle.id)).openShipmentId, shipmentId);
  assert.equal((await find('drivers', driver.id)).openShipmentId, shipmentId);
  assert.equal((await find('partners', slaughterhouse.id)).shipmentCount, 1);
  assert.equal((await find('partners', carrier.id)).shipmentCount, 1);

  // Transportadora desativada não trava a edição de quem já era dela, mas não recebe novos.
  await patch('partners', carrier.id, { active: false });
  assert.equal((await patch('vehicles', vehicle.id, { capacityHead: 42, carrierPartnerId: carrier.id })).status, 200);
  assert.equal((await patch('vehicles', second.id, { carrierPartnerId: carrier.id })).status, 400);
  assert.equal((await patch('vehicles', vehicle.id, { carrierPartnerId: null })).data.carrierName, null);
});

test('quem não pode escrever ou ler recebe 403; outra organização recebe 404', async () => {
  const partner = await create('partners', { kind: 'FARM', name: 'Fazenda vizinha' });
  const vehicle = await create('vehicles', { plate: plate(), kind: 'PICKUP' });
  const driver = await create('drivers', { name: 'Marcos', autonomous: true, rntrc: '987654321' });
  for (const [name, row] of [['partners', partner], ['vehicles', vehicle], ['drivers', driver]]) {
    assert.ok((await list(name, vet)).some((item) => item.id === row.id), name);
    assert.equal((await patch(name, row.id, { active: false }, vet)).status, 403, name);
    assert.equal((await call(`/registry/${name}`, vet, {}, 'POST')).status, 403, name);
    assert.equal((await call(`/registry/${name}`, stranger)).status, 403, name);
    assert.equal((await call(`/registry/${name}`)).status, 401, name);
    assert.equal((await patch(name, row.id, { active: false }, outsider)).status, 404, name);
    assert.ok(!(await list(name, outsider, '?active=all')).some((item) => item.id === row.id), name);
  }
});
