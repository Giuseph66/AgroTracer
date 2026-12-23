const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** Tarefas da equipe: quem vê, quem marca feito, reenvio do celular e isolamento. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, property, method } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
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

async function organization(name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, $2, 'PRODUCER')`,
    [id, `${name} ${stamp}`]);
  return id;
}

async function property(org, name) {
  const id = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf) VALUES ($1, $2, $3, 'Jataí', 'GO')`,
    [id, org, name]);
  return id;
}

async function person(org, name, roles, farms = []) {
  const id = uuidv7();
  const email = `tarefa-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash, phone)
     VALUES ($1, $2, $3, $4::text, $4::text, $5, '62900000000')`,
    [id, org, name, email, hashPassword('campo-tarefa')]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (user_id, organization_id, role_code, valid_from)
       VALUES ($1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
  for (const farm of farms) {
    await db.query(
      'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
      [id, org, farm]);
  }
  const session = ok(await call('/auth/dev-login', { body: { email, password: 'campo-tarefa', web: true } }), 201);
  return { id, token: session.accessToken };
}

let farm;
let second;
let paddock;
let animal;
let boss;
let worker;
let mate;
let vet;
let auditor;
let outsiders;
let elsewhere;
let stranger;
let strangerFarm;

const DAY = 24 * 60 * 60 * 1000;
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const create = async (fields, who = boss) =>
  ok(await call('/tasks', { token: who.token, body: { title: 'Consertar a cerca', dueOn: day(1), ...fields } }), 201).id;
const mine = async (who, property) => ok(await call('/tasks/mine', { token: who.token, property }));
const done = (who, id, extra = {}) => call(`/tasks/${id}/done`, { token: who.token, body: {}, ...extra });
const trail = async (id) => (await db.query(
  'SELECT action FROM core.audit_log WHERE target_id = $1 ORDER BY at, id', [id])).rows.map((row) => row.action);

before(async () => {
  const org = await organization('Tarefas A');
  farm = await property(org, 'Fazenda Um');
  second = await property(org, 'Fazenda Dois');
  paddock = uuidv7();
  await db.query(
    `INSERT INTO core.paddock (id, property_id, name, geom)
     VALUES ($1, $2, 'Pasto do fundo', ST_GeomFromText('POLYGON((-51.72 -17.88,-51.71 -17.88,-51.71 -17.87,-51.72 -17.88))', 4674))`,
    [paddock, farm]);
  boss = await person(org, 'Dona', ['ADMO', 'PROD']);
  worker = await person(org, 'Peão', ['OPER'], [farm, second]);
  mate = await person(org, 'Colega', ['OPER'], [farm]);
  vet = await person(org, 'Veterinária', ['VETE']);
  auditor = await person(org, 'Auditor', ['AUDI']);
  outsiders = [
    await person(org, 'Motorista', ['TRAN']),
    await person(org, 'Certificadora', ['CERT']),
    await person(org, 'Frigorífico', ['FRIG']),
  ];
  elsewhere = await person(org, 'De outra fazenda', ['OPER'], [second]);
  const other = await organization('Tarefas B');
  strangerFarm = await property(other, 'Fazenda de Fora');
  stranger = await person(other, 'De fora', ['ADMO', 'PROD']);

  animal = uuidv7();
  const { body } = await call('/events/web', {
    token: boss.token, property: farm,
    body: { eventType: 'REGISTER_ANIMAL', animalId: animal, payload: {
      speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED',
      initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: `T${stamp}` }],
    } },
  });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
});

after(() => db.end());

test('cria para uma pessoa ou para qualquer um, e cada um vê o que é seu', async () => {
  const own = await create({ title: '  Vacinar o lote  ', assigneeId: worker.id, paddockId: paddock, animalId: animal, dueOn: day(-2) });
  const anyone = await create({ title: 'Encher o cocho' });
  const theirs = await create({ title: 'Só do colega', assigneeId: mate.id });

  const list = await mine(worker, farm);
  assert.deepEqual(list.map((task) => task.id), [own, anyone]);
  const [first] = list;
  assert.deepEqual(
    [first.title, first.assignee, first.paddockName, first.visualTagNumber, first.late, first.createdBy, first.dueOn],
    ['Vacinar o lote', 'Peão', 'Pasto do fundo', `T${stamp}`, true, 'Dona', day(-2)]);
  // A lista do site, para quem não manda, é o mesmo recorte.
  assert.ok(!ok(await call('/tasks', { token: worker.token, property: farm })).some((task) => task.id === theirs));
  for (const who of [boss, auditor]) {
    assert.ok(ok(await call('/tasks', { token: who.token, property: farm })).some((task) => task.id === theirs));
  }
  const filtered = ok(await call(`/tasks?who=${mate.id}`, { token: boss.token, property: farm }));
  assert.deepEqual(filtered.map((task) => task.id), [theirs]);
  // Quem manda vê no celular só as dele e as de qualquer um.
  assert.deepEqual((await mine(boss, farm)).map((task) => task.id), [anyone]);
  assert.deepEqual((await mine(vet, farm)).map((task) => task.id), [anyone]);
  assert.deepEqual(await mine(worker, second), []);

  const people = ok(await call('/tasks/people', { token: boss.token, property: farm }));
  assert.deepEqual(people.map((one) => one.name), ['Colega', 'Dona', 'Peão', 'Veterinária']);
  assert.deepEqual(Object.keys(people[0]), ['id', 'name']);
  assert.deepEqual(await trail(own), ['TASK_CREATED']);
});

test('marcar duas vezes não duplica e guarda quem fez primeiro', async () => {
  const id = await create({ title: 'Reenvio' });
  const at = new Date(Date.now() - 1000).toISOString();
  const first = ok(await done(worker, id, { body: { doneAt: at }, property: farm }));
  assert.equal(first.doneBy, 'Peão');
  assert.deepEqual(ok(await done(worker, id, { body: { doneAt: at } })), first);
  // O colega que marcou sem internet também não vira quem fez.
  assert.deepEqual(ok(await done(mate, id)), first);
  assert.deepEqual(await trail(id), ['TASK_CREATED', 'TASK_DONE']);
  assert.ok(!(await mine(mate, farm)).some((task) => task.id === id));
  const [row] = ok(await call('/tasks?status=done', { token: boss.token, property: farm }));
  assert.deepEqual([row.id, row.doneBy, row.late], [id, 'Peão', false]);
  // Feita não se muda nem se cancela.
  const change = await call(`/tasks/${id}`, { token: boss.token, method: 'PATCH', body: { title: 'x', dueOn: day(0) } });
  assert.equal(change.body.code, 'ERR-TASK-003');
  assert.equal((await call(`/tasks/${id}/cancel`, { token: boss.token, method: 'POST' })).status, 409);
});

test('a hora do celular vale, sem passar de agora nem antes de a tarefa existir', async () => {
  const past = await create({ title: 'Relógio atrasado' });
  const early = ok(await done(worker, past, { body: { doneAt: '2020-01-01T00:00:00Z' } }));
  const { rows } = await db.query('SELECT created_at, done_at FROM core.task WHERE id = $1', [past]);
  assert.equal(early.doneAt, rows[0].created_at.toISOString());
  const future = await create({ title: 'Relógio adiantado' });
  const late = ok(await done(worker, future, { body: { doneAt: '2099-01-01T00:00:00Z' } }));
  assert.ok(new Date(late.doneAt) <= new Date(Date.now() + 5000));
});

test('o celular envia depois de trocar de fazenda', async () => {
  const id = await create({ title: 'Da primeira fazenda', assigneeId: worker.id });
  assert.equal(ok(await done(worker, id, { property: second })).doneBy, 'Peão');
});

test('quem cuida muda e cancela; cancelada não se marca', async () => {
  const id = await create({ title: 'Antes', animalId: animal, assigneeId: worker.id });
  ok(await call(`/tasks/${id}`, { token: boss.token, method: 'PATCH', body: { title: 'Depois', dueOn: day(3), animalId: animal } }));
  const task = (await mine(mate, farm)).find((one) => one.id === id);
  // Sem pessoa passou a valer para qualquer um.
  assert.deepEqual([task.title, task.dueOn, task.assigneeId, task.visualTagNumber], ['Depois', day(3), null, `T${stamp}`]);
  ok(await call(`/tasks/${id}/cancel`, { token: boss.token, method: 'POST' }));
  ok(await call(`/tasks/${id}/cancel`, { token: boss.token, method: 'POST' }));
  const refused = await done(worker, id);
  assert.deepEqual([refused.status, refused.body.code], [409, 'ERR-TASK-002']);
  assert.ok(!(await mine(worker, farm)).some((one) => one.id === id));
  assert.deepEqual(await trail(id), ['TASK_CREATED', 'TASK_CHANGED', 'TASK_CANCELLED']);
});

test('tarefa do colega não se vê nem se marca; fora da fazenda e outra organização também não', async () => {
  const id = await create({ title: 'Do peão', assigneeId: worker.id });
  const open = await create({ title: 'De qualquer um da primeira' });
  assert.equal((await done(mate, id)).status, 404);
  assert.equal((await done(elsewhere, open)).status, 404);
  assert.equal((await done(stranger, open)).status, 404);
  assert.equal((await call(`/tasks/${open}/cancel`, { token: stranger.token, method: 'POST' })).status, 404);
  assert.equal((await call(`/tasks/${open}`, {
    token: stranger.token, method: 'PATCH', body: { title: 'x', dueOn: day(0) },
  })).status, 404);
  assert.deepEqual(await mine(stranger), []);
  assert.deepEqual(await mine(elsewhere), []);
  // Pedir a fazenda dos outros no cabeçalho é recusado.
  assert.equal((await call('/tasks', { token: stranger.token, property: farm })).status, 403);
});

test('não aceita pessoa, pasto ou animal de fora', async () => {
  const refused = async (who, property, fields) => {
    const response = await call('/tasks', { token: who.token, property, body: { title: 'x', dueOn: day(0), ...fields } });
    assert.deepEqual([response.status, response.body.code], [422, 'ERR-TASK-001'], JSON.stringify(fields));
  };
  await refused(boss, farm, { assigneeId: elsewhere.id });
  await refused(boss, farm, { assigneeId: stranger.id });
  await refused(boss, farm, { assigneeId: outsiders[0].id });
  await refused(boss, second, { paddockId: paddock });
  await refused(boss, second, { animalId: animal });
  await refused(stranger, strangerFarm, { animalId: animal });
  await refused(stranger, strangerFarm, { paddockId: paddock });
  await refused(stranger, strangerFarm, { assigneeId: worker.id });
  assert.equal((await call('/tasks', { token: boss.token, body: { title: '  ', dueOn: day(0) } })).status, 400);
  assert.equal((await call('/tasks', { token: boss.token, body: { title: 'x', dueOn: '2026-13-01' } })).status, 400);
});

test('papel sem permissão é recusado', async () => {
  const id = await create({ title: 'Recusas' });
  for (const who of outsiders) {
    for (const path of ['/tasks', '/tasks/mine', '/tasks/people']) {
      assert.equal((await call(path, { token: who.token })).status, 403, path);
    }
    assert.equal((await done(who, id)).status, 403);
  }
  for (const who of [worker, vet, auditor]) {
    assert.equal((await call('/tasks', { token: who.token, body: { title: 'x', dueOn: day(0) } })).status, 403);
    assert.equal((await call(`/tasks/${id}/cancel`, { token: who.token, method: 'POST' })).status, 403);
  }
  assert.equal((await done(auditor, id)).status, 403);
});

test('atrasada entra nos avisos de quem cuida, e marcar feito não cria fato', async () => {
  const id = await create({ title: 'Passou do dia', dueOn: day(-3), animalId: animal });
  const late = async (who) => ok(await call('/alerts', { token: who.token, property: farm }))
    .find((alert) => alert.key === 'late-tasks');
  const alert = await late(boss);
  assert.ok(alert, 'aviso de tarefa atrasada');
  assert.equal(alert.to, '/tarefas');
  const { items } = ok(await call('/alerts/inbox', { token: boss.token }));
  const shown = items.find((item) => item.key === 'late-tasks' && item.farmId === farm);
  assert.ok(shown.examples.some((one) => one.label === 'Passou do dia'), JSON.stringify(shown));
  assert.equal(await late(worker), undefined);

  const events = async () => (await db.query('SELECT count(*)::int AS n FROM core.event WHERE animal_id = $1', [animal])).rows[0].n;
  const before = await events();
  ok(await done(worker, id));
  assert.equal(await events(), before);
});
