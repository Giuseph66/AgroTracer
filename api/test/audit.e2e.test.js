const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** "Quem mexeu": antes e depois, origem, páginas, segredo fora e organização de cada um. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

const stamp = Date.now();
let a;
let b;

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
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response));
  return response.data;
};

async function organization(name) {
  const org = uuidv7();
  const admin = uuidv7();
  const email = `${name}-${stamp}@livro.example`;
  await db.query(`INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`, [org, name]);
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, $4, $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [admin, org, email, `Chefe ${name}`]);
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'ADMO', now() - interval '1 day')`, [admin, org]);
  const { accessToken } = await call('/auth/dev-login', null, { email, password: 'campo-joao', web: true });
  return { org, admin, token: accessToken };
}

const book = async (token, query = '') => call(`/audit?pageSize=500${query}`, token);

before(async () => {
  a = await organization('livro-a');
  b = await organization('livro-b');
});
after(() => db.end());

test('mudança guarda antes e depois; telefone, e-mail e senha nunca saem', async () => {
  const driver = ok(await call('/registry/drivers', a.token, { name: 'Rui', licenseCategory: 'C', phone: '64999998888' }), 201);
  ok(await call(`/registry/drivers/${driver.id}`, a.token, { licenseCategory: 'E', phone: '64911112222' }, 'PATCH'));
  const person = ok(await call('/admin/users', a.token, {
    name: 'Sara', roles: ['OPER'], email: `sara-${stamp}@livro.example`, password: 'segredo-da-sara', phone: '64933334444',
  }), 201);
  ok(await call(`/admin/users/${person.id}`, a.token, { status: 'SUSPENDED', password: 'outro-segredo', phone: '64955556666' }, 'PATCH'));

  const rows = (await book(a.token)).data;
  const change = rows.find((row) => row.action === 'DRIVER_UPDATED' && row.targetId === driver.id);
  assert.deepEqual([change.detail.before, change.detail.after], [{ licenseCategory: 'C' }, { licenseCategory: 'E' }]);
  assert.ok(change.detail.changed.includes('phone'));
  assert.deepEqual([change.origin, change.source], ['site', 'admin']);
  const access = rows.find((row) => row.action === 'USER_ACCESS_UPDATED' && row.targetId === person.id);
  assert.deepEqual([access.detail.before.status, access.detail.after.status], ['ACTIVE', 'SUSPENDED']);
  const all = JSON.stringify(rows);
  for (const secret of ['segredo', '99999888', '91111222', '93333444', '95555666', `sara-${stamp}@`]) {
    assert.ok(!all.includes(secret), secret);
  }
});

test('entrada no aparelho e registro dele aparecem, com a origem', async () => {
  const email = `tiao-${stamp}@livro.example`;
  const person = ok(await call('/admin/users', a.token, { name: 'Tião', roles: ['OPER'], email, password: 'senha-do-tiao' }), 201);
  const { code } = ok(await call(`/admin/users/${person.id}/pairing-code`, a.token, undefined, 'POST'), 201);
  const paired = await call('/auth/pair', null, { code, installationId: randomUUID(), model: 'Celular de teste' });
  assert.equal(paired.status, 200, paired.message);
  await call('/auth/dev-login', null, { email, password: 'senha-do-tiao', installationId: randomUUID(), model: 'Outro' });

  const entries = (await book(a.token, `&source=entry&actor=${person.id}`)).data;
  assert.deepEqual(entries.map((row) => row.detail.how).sort(), ['code', 'password']);
  assert.ok(entries.every((row) => row.origin === 'app' && row.deviceId && row.deviceName));
  assert.ok(!JSON.stringify(entries).includes(code));
  // Filtro por aparelho e por origem.
  const one = (await book(a.token, `&device=${entries[0].deviceId}`)).data;
  assert.ok(one.length > 0 && one.every((row) => row.deviceId === entries[0].deviceId));
  assert.ok((await book(a.token, '&origin=site')).data.every((row) => row.origin === 'site'));
});

test('páginas sem repetir e filtros por período e palavra', async () => {
  for (let i = 0; i < 16; i++) ok(await call('/registry/partners', a.token, { kind: 'OTHER', name: `Parceiro ${i}` }), 201);
  const first = await call('/audit?pageSize=15&action=PARTNER_CREATED', a.token);
  const second = await call('/audit?pageSize=15&action=PARTNER_CREATED&page=2', a.token);
  assert.deepEqual([first.data.length, second.data.length, first.total], [15, 1, 16]);
  assert.equal(new Set([...first.data, ...second.data].map((row) => row.id)).size, 16);
  assert.equal((await book(a.token, '&from=2099-01-01')).data.length, 0);
  assert.equal((await book(a.token, '&q=parceiro+15&source=admin')).data.length, 1);
  const options = ok(await call('/audit/options', a.token));
  assert.ok(options.actions.includes('PARTNER_CREATED'));
  assert.ok(options.people.some((person) => person.id === a.admin));
});

test('cada organização vê só o seu livro, e quem não administra não abre', async () => {
  const theirs = (await book(b.token)).data;
  assert.ok(theirs.every((row) => row.actorId === b.admin || !row.actorId), JSON.stringify(theirs.slice(0, 3)));
  assert.equal((await book(b.token, `&actor=${a.admin}`)).data.length, 0);
  assert.ok(!ok(await call('/audit/options', b.token)).people.some((person) => person.id === a.admin));
  const email = `peao-${stamp}@livro.example`;
  ok(await call('/admin/users', a.token, { name: 'Peão', roles: ['OPER'], email, password: 'senha-do-peao' }), 201);
  const { accessToken } = await call('/auth/dev-login', null, { email, password: 'senha-do-peao', web: true });
  assert.equal((await call('/audit', accessToken)).status, 403);
  assert.equal((await call('/audit/options', accessToken)).status, 403);
});

test('fazenda, organização, papel e calendário guardam antes e depois; entrada no site aparece', async () => {
  const property = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Sítio Um', 'Jataí', 'GO')`, [property, a.org]);
  // Regra de calendário é de quem cuida do gado, não só de quem administra.
  await db.query(
    `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
     VALUES (gen_random_uuid(), $1, $2, 'PROD', now() - interval '1 day')`, [a.admin, a.org]);
  ok(await call(`/properties/${property}`, a.token, { name: 'Sítio Dois', lat: -17.5, lon: -51.5 }, 'PATCH'));
  ok(await call('/organization', a.token, { tradeName: 'Livro A', phone: '64912345678' }, 'PATCH'));
  const role = ok(await call('/admin/roles', a.token, { name: 'Só olha', baseRoles: ['OPER'], limits: {} }), 201);
  ok(await call(`/admin/roles/${role.id}`, a.token, { limits: { HERD: 'READ' } }, 'PATCH'));
  const [product] = ok(await call('/catalog/vet-products', a.token));
  const rule = ok(await call('/health/protocols', a.token, { name: 'Regra', productCode: product.code, repeatDays: 180 }), 201);
  ok(await call(`/health/protocols/${rule.id}`, a.token, { repeatDays: 365, sex: 'F' }, 'PATCH'));

  const rows = (await book(a.token)).data;
  const of = (action) => rows.find((row) => row.action === action).detail;
  assert.deepEqual(of('PROPERTY_UPDATED').after, { name: 'Sítio Dois' });
  assert.deepEqual(of('PROPERTY_UPDATED').before, { name: 'Sítio Um' });
  assert.ok(of('PROPERTY_UPDATED').fields.includes('lat'));
  assert.deepEqual(of('ORGANIZATION_UPDATED').after, { tradeName: 'Livro A' });
  assert.deepEqual([of('ROLE_UPDATED').before, of('ROLE_UPDATED').after],
    [{ 'area.HERD': 'vê e registra' }, { 'area.HERD': 'só vê' }]);
  assert.deepEqual(of('HEALTH_PROTOCOL_UPDATED').after, { sex: 'fêmeas', repeatDays: 365 });
  for (const secret of ['17.5', '51.5', '912345678']) assert.ok(!JSON.stringify(rows).includes(secret), secret);

  const entries = (await book(a.token, `&source=entry&actor=${a.admin}`)).data;
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].action, entries[0].origin, entries[0].detail.how], ['SITE_ENTERED', 'site', 'password']);
});
