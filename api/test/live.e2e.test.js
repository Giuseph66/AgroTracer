const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** O canal de tempo real só conta o que mudou a quem pode ver. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

async function call(path, { token, body, method, property, base = BASE } = {}) {
  const response = await fetch(`${base}/v1${path}`, {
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

const record = async (token, eventType, fields, options = {}) => {
  const { body } = await call('/events/web', { token, body: { eventType, ...fields }, ...options });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Um canal aberto, como o do site. */
async function open(token, base = BASE) {
  const control = new AbortController();
  const response = await fetch(`${base}/v1/live`, {
    headers: { authorization: `Bearer ${token}` }, signal: control.signal,
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/event-stream/);
  const channel = { got: [], ready: false, closed: false, close: () => control.abort() };
  channels.push(channel);
  (async () => {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const blocks = (buffer + chunk).split('\n\n');
      buffer = blocks.pop();
      for (const block of blocks) {
        if (block.startsWith('event: ready')) channel.ready = true;
        else if (block.startsWith('data: ')) channel.got.push(JSON.parse(block.slice(6)));
      }
    }
  })().catch(() => {}).finally(() => { channel.closed = true; });
  await until(() => channel.ready, 'o canal ficar pronto');
  return channel;
}

async function until(condition, what, ms = 2000) {
  const end = Date.now() + ms;
  while (!condition()) {
    assert.ok(Date.now() < end, `passou de ${ms} ms esperando ${what}`);
    await sleep(20);
  }
}
const heard = (channel, topic, id) =>
  until(() => channel.got.some((item) => item.t === topic && (!id || item.i === id)), `"${topic}"`);
const topics = (channel) => [...new Set(channel.got.map((item) => item.t))].sort();
const clear = (...list) => list.forEach((channel) => { channel.got.length = 0; });

const channels = [];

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
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, $3, 'Jataí', 'GO')`, [id, org, name]);
  return id;
}

async function person(org, roles, farms = []) {
  const id = uuidv7();
  const email = `canal-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, 'Pessoa do canal', $3::text, $3::text, $4)`,
    [id, org, email, hashPassword('campo-canal')]);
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
  const session = ok(await call('/auth/dev-login',
    { body: { email, password: 'campo-canal', web: true } }), 201);
  return { id, token: session.accessToken };
}

async function driver(name) {
  const row = ok(await call('/registry/drivers', { token: boss.token, body: { name, phone: '(64) 99999-0000' } }), 201);
  const access = ok(await call(`/registry/drivers/${row.id}/access`, { token: boss.token, method: 'POST' }), 201);
  const paired = ok(await call('/auth/pair', { body: { code: access.code, installationId: randomUUID() } }));
  return { id: row.id, userId: access.userId, token: paired.accessToken };
}

const notice = async (farm, who = boss, base = BASE) =>
  record(who.token, 'FIELD_NOTICE', { subjectId: farm, payload: { kind: 'NO_WATER' } }, { property: farm, base });

let org;
let farm;
let second;
let boss;
let elsewhere;
let stranger;

before(async () => {
  org = await organization('Canal A');
  farm = await property(org, 'Fazenda Um');
  second = await property(org, 'Fazenda Dois');
  boss = await person(org, ['ADMO', 'PROD', 'OPER']);
  elsewhere = await person(org, ['PROD'], [second]);
  const other = await organization('Canal B');
  await property(other, 'Fazenda de Fora');
  stranger = await person(other, ['ADMO', 'PROD', 'OPER']);
});

after(async () => {
  channels.forEach((channel) => channel.close());
  await db.end();
});

test('sem sessão ou com sessão inventada não há canal', async () => {
  assert.equal((await fetch(`${BASE}/v1/live`)).status, 401);
  assert.equal((await fetch(`${BASE}/v1/live`, { headers: { authorization: 'Bearer a.b.c' } })).status, 401);
  // O token nunca vale no endereço.
  assert.equal((await fetch(`${BASE}/v1/live?access_token=${boss.token}`)).status, 401);
});

test('duas telas da mesma fazenda sabem em menos de 2 segundos; o resto não sabe', async () => {
  const [one, two, far, out] = await Promise.all(
    [boss, boss, elsewhere, stranger].map((who) => open(who.token)));
  const start = Date.now();
  await notice(farm);
  await Promise.all([heard(one, 'avisos'), heard(two, 'avisos'), heard(one, 'alertas')]);
  assert.ok(Date.now() - start < 2000);
  await sleep(300);
  // Aparelho é da conta toda (entrar cria um); o que é de fazenda não passa.
  assert.deepEqual(topics(far).filter((topic) => topic !== 'aparelhos'), [], 'quem é só da outra fazenda não sabe');
  assert.deepEqual(out.got, [], 'outro cliente não sabe');
  // Só o assunto e o número: nada do que foi escrito.
  for (const item of one.got) assert.deepEqual(Object.keys(item).filter((key) => !['t', 'i'].includes(key)), []);
  await notice(second);
  await heard(far, 'avisos');
  assert.deepEqual(out.got, []);
  [one, two, far, out].forEach((channel) => channel.close());
});

test('o papel decide o assunto', async () => {
  const certifier = await person(org, ['CERT']);
  const carrier = await person(org, ['TRAN']);
  const [cert, tran, mine] = await Promise.all([certifier, carrier, boss].map((who) => open(who.token)));
  await db.query(`INSERT INTO core.device (id, organization_id, kind, label) VALUES ($1, $2, 'MOBILE', 'celular')`,
    [uuidv7(), org]);
  await notice(farm);
  await Promise.all([heard(mine, 'aparelhos'), heard(cert, 'avisos')]);
  await sleep(300);
  assert.ok(!topics(cert).includes('aparelhos'), 'certificadora não vê aparelhos');
  assert.deepEqual(tran.got, [], 'quem só dirige não sabe de aviso nem de aparelho');
});

test('viagem: a fazenda sabe, o motorista só da dele, e a posição vem uma vez por envio', async () => {
  const driving = await driver('Motorista do canal');
  const idle = await driver('Outro do canal');
  const [mine, his, not, out] = await Promise.all([boss, driving, idle, stranger].map((who) => open(who.token)));
  const trip = uuidv7();
  const animalId = uuidv7();
  await record(boss.token, 'REGISTER_ANIMAL',
    { animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' } }, { property: farm });
  await record(boss.token, 'SHIPMENT_DISPATCHED', {
    subjectId: trip, occurredAt: new Date(Date.now() - 3_600_000).toISOString(),
    payload: { animalIds: [animalId], destinationPropertyId: second, driverId: driving.id, purpose: 'VENDA' },
  }, { property: farm });
  await Promise.all([heard(mine, 'viagem', trip), heard(his, 'viagem', trip)]);
  await sleep(200);
  clear(mine, his);
  const points = [3, 2, 1].map((ago) => ({
    lat: -17.9, lon: -51.7 + ago * 0.009, recordedAt: new Date(Date.now() - ago * 60_000).toISOString(),
  }));
  ok(await call(`/shipments/${trip}/positions`, { token: driving.token, body: { points } }));
  await Promise.all([heard(mine, 'posicao', trip), heard(his, 'posicao', trip)]);
  await sleep(300);
  assert.equal(mine.got.filter((item) => item.t === 'posicao').length, 1);
  assert.deepEqual(topics(his), ['posicao'], 'o motorista não recebe os avisos da fazenda');
  assert.deepEqual(not.got, []);
  assert.deepEqual(out.got, []);
});

test('gravação desfeita não avisa ninguém', async () => {
  const mine = await open(boss.token);
  const client = await db.connect();
  const id = uuidv7();
  try {
    await client.query('BEGIN');
    await client.query(`INSERT INTO core.device (id, organization_id, kind) VALUES ($1, $2, 'MOBILE')`, [id, org]);
    await sleep(300);
    assert.deepEqual(mine.got, [], 'nada antes de confirmar');
    await client.query('ROLLBACK');
  } finally {
    client.release();
  }
  await sleep(400);
  assert.deepEqual(mine.got, []);
  mine.close();
});

test('quem perde o acesso ou sai para de receber na hora', async () => {
  const leaving = await person(org, ['PROD']);
  const moved = await person(org, ['PROD']);
  const loggedOut = await person(org, ['PROD']);
  const [a, b, c, mine] = await Promise.all([leaving, moved, loggedOut, boss].map((who) => open(who.token)));

  await db.query(`UPDATE core.app_user SET status = 'SUSPENDED' WHERE id = $1`, [leaving.id]);
  await until(() => a.closed, 'o canal da pessoa suspensa fechar');

  await db.query('INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
    [moved.id, org, second]);
  await sleep(300);
  clear(b, mine);
  await notice(farm);
  await heard(mine, 'avisos');
  await sleep(300);
  assert.deepEqual(topics(b).filter((topic) => topic !== 'aparelhos'), [], 'perdeu a fazenda: não recebe mais dela');
  assert.equal(b.closed, false);

  await sleep(1100); // o corte é por segundo
  ok(await call('/auth/sessions/end', { token: loggedOut.token, method: 'POST' }));
  await until(() => c.closed, 'o canal da sessão encerrada fechar');
});

test('canal caído no banco: o site é desligado, volta e continua recebendo', async () => {
  const first = await open(boss.token);
  const { rowCount } = await db.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = current_database() AND query = 'LISTEN soberano_live'`);
  assert.ok(rowCount >= 1);
  await until(() => first.closed, 'o canal fechar para o site buscar tudo de novo');
  await sleep(1500);
  const again = await open(boss.token);
  await notice(farm);
  await heard(again, 'avisos');
});

test('gravação feita por outro processo da API chega em quem está neste', async () => {
  const port = 4600 + (stamp % 300);
  const base = `http://localhost:${port}`;
  const second_ = spawn('node', [join(__dirname, '..', 'dist', 'main.js')],
    { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      await sleep(150);
      up = await fetch(`${base}/v1/live`).then((response) => response.status === 401, () => false);
    }
    assert.ok(up, 'o segundo processo não subiu');
    const mine = await open(boss.token);
    await notice(farm, boss, base);
    await heard(mine, 'avisos');
  } finally {
    second_.kill();
  }
});
