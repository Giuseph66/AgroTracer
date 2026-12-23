const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { hashPassword } = require('../dist/auth/password.js');

/** Foto do aviso: envio, reenvio, o que não é imagem e quem não pode ver. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const stamp = Date.now();
const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

/** JPEG cinza de 8×8, gerado uma vez. */
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAAIAAgBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  'base64');

/** O mesmo JPEG com EXIF (onde vai a posição), comentário e anexo depois do fim. */
function tagged() {
  const segment = (marker, text) => {
    const data = Buffer.from(text, 'latin1');
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(data.length + 2, 2);
    return Buffer.concat([head, data]);
  };
  return Buffer.concat([
    JPEG.subarray(0, 2), segment(0xe1, 'Exif\0\0POSICAO-SECRETA'), segment(0xfe, 'COMENTARIO-SECRETO'),
    JPEG.subarray(2), Buffer.from('ANEXO-SECRETO'),
  ]);
}

async function call(path, { token, body, bytes } = {}) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body || bytes ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(bytes ? { 'content-type': 'application/octet-stream' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: bytes ?? (body ? JSON.stringify(body) : undefined),
  });
  const type = response.headers.get('content-type') ?? '';
  return type.startsWith('image/')
    ? { status: response.status, type, bytes: Buffer.from(await response.arrayBuffer()) }
    : { status: response.status, type, body: await response.json().catch(() => ({})) };
}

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
  const email = `foto-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     VALUES ($1, $2, $3, $4::text, $4::text, $5)`,
    [id, org, name, email, hashPassword('campo-foto')]);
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
  const response = await call('/auth/dev-login', { body: { email, password: 'campo-foto', web: true } });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return { id, token: response.body.accessToken ?? response.body.data.accessToken };
}

let worker;
let boss;
let driver;
let elsewhere;
let stranger;
let farm;
let id;

async function notice() {
  const { body } = await call('/events/web', {
    token: worker.token,
    body: { eventType: 'FIELD_NOTICE', subjectId: farm, payload: { kind: 'BROKEN_FENCE' } },
  });
  assert.equal(body.status, 'ACCEPTED', JSON.stringify(body));
  return body.eventId;
}

const send = (who, bytes = JPEG, to = id) => call(`/notices/${to}/photo`, { token: who.token, bytes });
const stored = async (to = id) =>
  (await db.query('SELECT content FROM core.notice_photo WHERE notice_id = $1', [to])).rows;

before(async () => {
  const org = await organization('Foto A');
  farm = await property(org, 'Fazenda Um');
  const second = await property(org, 'Fazenda Dois');
  worker = await person(org, 'Peão', ['OPER']);
  boss = await person(org, 'Dona', ['ADMO', 'PROD']);
  driver = await person(org, 'Motorista', ['TRAN']);
  elsewhere = await person(org, 'De outra fazenda', ['PROD'], [second]);
  const other = await organization('Foto B');
  await property(other, 'Fazenda de Fora');
  stranger = await person(other, 'De fora', ['ADMO', 'PROD']);
  id = await notice();
});

after(() => db.end());

test('só quem avisou manda, e o que não é foto fica de fora', async () => {
  assert.equal((await send(boss)).status, 403);
  assert.equal((await send(driver)).status, 403);
  assert.equal((await send(elsewhere)).status, 404);
  assert.equal((await send(stranger)).status, 404);
  assert.equal((await send(worker, Buffer.from('%PDF-1.4 isto não é foto'))).status, 415);
  assert.equal((await send(worker, Buffer.from('ffd8ffe0', 'hex'))).status, 400);
  assert.equal((await send(worker, JPEG.subarray(0, JPEG.length - 2))).status, 400);
  assert.equal((await send(worker, Buffer.concat([JPEG, Buffer.alloc(1536 * 1024)]))).status, 413);
  assert.equal((await send(worker, JPEG, uuidv7())).status, 404);
  assert.equal((await stored()).length, 0);
  assert.equal((await call(`/notices/${id}`, { token: boss.token })).body.data.hasPhoto, false);
  assert.equal((await call(`/notices/${id}/photo`, { token: boss.token })).status, 404);
});

test('a foto sobe uma vez, sem metadados, e o reenvio não duplica', async () => {
  assert.equal((await send(worker, tagged())).status, 200);
  assert.equal((await send(worker, tagged())).status, 200);
  const rows = await stored();
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].content, JPEG);
  assert.equal((await call(`/notices/${id}`, { token: boss.token })).body.data.hasPhoto, true);
});

test('vê só quem pode abrir o aviso', async () => {
  for (const who of [worker, boss]) {
    const got = await call(`/notices/${id}/photo`, { token: who.token });
    assert.equal(got.status, 200);
    assert.equal(got.type, 'image/jpeg');
    assert.deepEqual(got.bytes, JPEG);
  }
  assert.equal((await call(`/notices/${id}/photo`, { token: driver.token })).status, 403);
  assert.equal((await call(`/notices/${id}/photo`, { token: elsewhere.token })).status, 404);
  assert.equal((await call(`/notices/${id}/photo`, { token: stranger.token })).status, 404);
  assert.equal((await call(`/notices/${id}/photo`)).status, 401);
});
