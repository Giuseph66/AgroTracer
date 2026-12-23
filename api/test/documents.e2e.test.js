const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const http = require('node:http');
const zlib = require('node:zlib');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

/** Documentos: guardar, baixar, prender e não vazar para outra organização. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const ORG = '22222222-2222-4222-8222-222222222222';
const PROPERTY = '66666666-6666-4666-8666-666666666666';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

// Um PDF de uma página e um PNG 2x2, montados byte a byte.
function pdf(text = 'Atestado') {
  const stream = `BT /F1 18 Tf 20 100 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

function png() {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  const rows = Buffer.from([0, 200, 40, 40, 40, 200, 40, 0, 40, 40, 200, 200, 200, 40]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function call(path, token, body) {
  const response = await fetch(`${BASE}/v1${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

async function send(token, params, bytes, type = 'application/octet-stream') {
  const query = new URLSearchParams({ documentClass: 'HEALTH_CERTIFICATE', title: 'Atestado', ...params });
  const response = await fetch(`${BASE}/v1/documents?${query}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': type },
    body: bytes,
  });
  return { status: response.status, body: await response.json() };
}
async function store(token, params = {}, bytes = pdf()) {
  const result = await send(token, params, bytes);
  assert.equal(result.status, 201, JSON.stringify(result.body));
  return result.body.data;
}

const content = (token, id) => fetch(`${BASE}/v1/documents/${id}/content`, {
  headers: { authorization: `Bearer ${token}` },
});

const login = async (email, password) =>
  (await call('/auth/dev-login', null, { email, password, web: true })).body.accessToken;
const record = async (token, eventType, fields) =>
  (await call('/events/web', token, { eventType, ...fields })).body;
const attach = (token, document, subjectType, subjectId, sha256 = document.sha256) =>
  record(token, 'DOCUMENT_ATTACHED', {
    ...(subjectType === 'ANIMAL' ? { animalId: subjectId } : { subjectId }),
    payload: {
      documentId: document.id, subjectType, subjectId,
      documentClass: document.documentClass, sha256,
    },
  });

let farm;
let outsider;
let auditor;
let publicOnly;
const otherOrg = uuidv7();

async function person(org, roles) {
  const id = randomUUID();
  const email = `doc-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Teste de documento', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
  return login(email, 'campo-joao');
}

before(async () => {
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type)
     VALUES ($1, 'Outra organização de documentos', 'PRODUCER')`, [otherOrg]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda de fora', 'Jataí', 'GO')`, [uuidv7(), otherOrg]);
  farm = await login('joao@santarita.example', 'campo-joao');
  outsider = await person(otherOrg, ['PROD', 'OPER']);
  auditor = await person(ORG, ['AUDI']);
  publicOnly = await person(ORG, ['PUBL']);
});

after(() => db.end());

test('PDF e foto voltam byte a byte, com cabeçalhos seguros', async () => {
  for (const [bytes, mime, sent, saved] of [
    [pdf(), 'application/pdf', '..\\pasta/Atestado da vacinação (1).pdf', 'Atestado da vacinação (1).pdf'],
    [png(), 'image/png', '牛の写真.exe', '牛の写真.exe.png'],
  ]) {
    const document = await store(farm, { fileName: sent, number: ' 12 ', issuedOn: '2026-01-10', validUntil: '2027-01-10' }, bytes);
    assert.equal(document.mimeType, mime);
    assert.equal(document.fileName, saved);
    assert.equal(document.sha256, sha(bytes));
    assert.equal(document.sizeBytes, bytes.length);
    assert.equal(document.number, '12');
    assert.equal(document.issuedOn, '2026-01-10');
    assert.equal(document.validUntil, '2027-01-10');
    assert.equal(document.replaced, false);
    assert.deepEqual(document.links, []);
    const response = await content(farm, document.id);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), mime);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('cache-control'), 'private, no-store');
    assert.match(response.headers.get('content-disposition'), /^attachment; filename="[^"]+"; filename\*=UTF-8''[^ ()]+$/);
    assert.ok(Buffer.from(await response.arrayBuffer()).equals(bytes));
    // A auditoria diz o que foi guardado, nunca o conteúdo.
    const audit = await db.query(
      `SELECT detail FROM core.audit_log WHERE target_id = $1 AND action = 'DOCUMENT_STORED'`, [document.id]);
    assert.deepEqual(audit.rows[0].detail, { name: 'Atestado', documentClass: 'HEALTH_CERTIFICATE' });
  }
});

test('entrada ruim é 4xx em português, nunca 500', async () => {
  const bad = [
    [{}, Buffer.alloc(0), 400],
    [{}, Buffer.from('MZ isto não é foto'), 415],
    [{ documentClass: 'XYZ' }, pdf(), 400],
    [{ title: ' a ' }, pdf(), 400],
    [{ title: 'com\u0000nulo' }, pdf(), 400],
    [{ number: 'x\u0000' }, pdf(), 400],
    [{ issuedOn: '2026-02-31' }, pdf(), 400],
    [{ validUntil: 'amanhã' }, pdf(), 400],
    [{ issuedOn: '2026-05-01', validUntil: '2026-04-01' }, pdf(), 400],
    [{ previousVersionId: 'abc' }, pdf(), 400],
    [{ previousVersionId: uuidv7() }, pdf(), 404],
    [{ outro: 'campo' }, pdf(), 400],
  ];
  for (const [params, bytes, status] of bad) {
    const result = await send(farm, params, bytes);
    assert.equal(result.status, status, `${JSON.stringify(params)} ${JSON.stringify(result.body)}`);
  }
  assert.equal((await send(farm, {}, JSON.stringify({ a: 1 }), 'application/json')).status, 400);
  assert.equal((await call('/documents?subjectType=ANIMAL', farm)).status, 400);
  assert.equal((await call('/documents?subjectType=X&subjectId=1', farm)).status, 400);
  assert.equal((await content(farm, 'abc')).status, 400);
  assert.equal((await content(farm, uuidv7())).status, 404);
});

test('mais de 8 MB é recusado em português', async () => {
  // Pelo cabeçalho basta: o servidor recusa sem ler o resto.
  const { status, text } = await new Promise((resolve, reject) => {
    const request = http.request(`${BASE}/v1/documents?documentClass=OTHER&title=grande`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${farm}`,
        'content-type': 'application/octet-stream',
        'content-length': 8 * 1024 * 1024 + 1,
      },
    }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => { request.destroy(); resolve({ status: response.statusCode, text }); });
    });
    request.on('error', reject);
    request.write('%PDF-');
  });
  assert.equal(status, 413);
  assert.match(text, /passa de 8 MB/);
});

test('versão nova: uma por documento, mesmo ao mesmo tempo', async () => {
  const first = await store(farm);
  const results = await Promise.all([1, 2, 3].map((n) =>
    send(farm, { previousVersionId: first.id }, pdf(`v${n}`))));
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409], JSON.stringify(results));
  assert.equal((await send(farm, { previousVersionId: first.id }, pdf())).status, 409);
  const list = (await call('/documents', farm)).body.data;
  assert.equal(list.find((d) => d.id === first.id).replaced, true);
  // A anterior continua guardada (R19).
  assert.equal((await content(farm, first.id)).status, 200);
});

test('prende em animal, embarque e fazenda, com nome de gente', async () => {
  const animalId = uuidv7();
  const registered = await record(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  assert.equal(registered.status, 'ACCEPTED', JSON.stringify(registered));
  const tag = String(Date.now()).slice(-8);
  assert.equal((await record(farm, 'LINK_IDENTIFIER', {
    animalId, payload: { visualTagNumber: tag },
  })).status, 'ACCEPTED');
  const shipmentId = uuidv7();
  const other = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Sítio do destino', 'Jataí', 'GO')`, [other, ORG]);
  assert.equal((await record(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [animalId], destinationPropertyId: other, purpose: 'MANEJO' },
  })).status, 'ACCEPTED');

  const document = await store(farm, { title: 'Preso em tudo' });
  const wrong = await attach(farm, document, 'ANIMAL', animalId, '0'.repeat(64));
  assert.equal(wrong.code, 'ERR-DOC-001');
  for (const [type, id] of [['ANIMAL', animalId], ['SHIPMENT', shipmentId], ['PROPERTY', PROPERTY]]) {
    const verdict = await attach(farm, document, type, id);
    assert.equal(verdict.status, 'ACCEPTED', `${type}: ${JSON.stringify(verdict)}`);
    const found = (await call(`/documents?subjectType=${type}&subjectId=${id}`, farm)).body.data;
    assert.ok(found.some((d) => d.id === document.id), type);
    // O filtro escolhe o documento, mas os vínculos vêm todos.
    assert.ok(found.find((d) => d.id === document.id).links.length >= 1);
  }
  const labels = Object.fromEntries((await call('/documents', farm)).body.data
    .find((d) => d.id === document.id).links.map((l) => [l.subjectType, l.label]));
  assert.equal(labels.ANIMAL, `Brinco ${tag}`);
  assert.equal(labels.SHIPMENT, 'Embarque para Sítio do destino');
  assert.ok(labels.PROPERTY.length > 2 && labels.PROPERTY !== 'Fazenda');
});

test('papel: auditor lê e não envia; público não lê', async () => {
  const document = await store(farm);
  assert.equal((await send(auditor, {}, pdf())).status, 403);
  assert.equal((await call('/documents', auditor)).status, 200);
  assert.equal((await content(auditor, document.id)).status, 200);
  assert.equal((await call('/documents', publicOnly)).status, 403);
  assert.equal((await content(publicOnly, document.id)).status, 403);
  assert.equal((await fetch(`${BASE}/v1/documents/${document.id}/content`)).status, 401);
});

test('outra organização não vê, não baixa, não troca nem prende', async () => {
  const document = await store(farm, { title: 'Só nosso' });
  assert.equal((await content(outsider, document.id)).status, 404);
  assert.ok(!(await call('/documents', outsider)).body.data.some((d) => d.id === document.id));
  assert.equal((await send(outsider, { previousVersionId: document.id }, pdf())).status, 404);
  const mine = await store(outsider, {}, pdf('de fora'));
  assert.ok(!(await call('/documents', farm)).body.data.some((d) => d.id === mine.id));
  const animalId = uuidv7();
  await record(outsider, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  assert.equal((await attach(outsider, document, 'ANIMAL', animalId)).code, 'ERR-DOC-001');
  // Nem o meu documento numa fazenda que não é minha.
  assert.notEqual((await attach(outsider, mine, 'PROPERTY', PROPERTY)).status, 'ACCEPTED');
});

test('versão nova herda os vínculos, também para quem só alcança uma fazenda', async () => {
  const [mineFarm, otherFarm] = [uuidv7(), uuidv7()];
  for (const id of [mineFarm, otherFarm]) {
    await db.query(
      `INSERT INTO core.property (id, organization_id, name, municipality, uf)
       VALUES ($1, $2, 'Retiro da versão', 'Jataí', 'GO')`, [id, ORG]);
  }
  const limited = async (property) => {
    const token = await person(ORG, ['PROD']);
    const { rows } = await db.query(
      `SELECT id FROM core.app_user WHERE name = 'Teste de documento' ORDER BY created_at DESC LIMIT 1`);
    await db.query(
      'INSERT INTO core.user_property_binding (user_id, organization_id, property_id) VALUES ($1, $2, $3)',
      [rows[0].id, ORG, property]);
    return token;
  };
  const here = await limited(mineFarm);
  const away = await limited(otherFarm);

  const first = await store(farm, { title: 'Licença do retiro' });
  assert.equal((await attach(farm, first, 'PROPERTY', mineFarm)).status, 'ACCEPTED');
  // Quem envia a versão nova é outra pessoa: criar o arquivo não pode ser o que abre.
  const second = await store(farm, { title: 'Licença renovada', previousVersionId: first.id }, pdf('v2'));
  const third = await store(farm, { title: 'Licença de novo', previousVersionId: second.id }, pdf('v3'));

  const seen = (await call('/documents', here)).body.data;
  for (const document of [first, second, third]) {
    const found = seen.find((d) => d.id === document.id);
    assert.ok(found, document.title);
    assert.deepEqual(found.links.map((l) => l.subjectId), [mineFarm], document.title);
    assert.equal((await content(here, document.id)).status, 200, document.title);
  }
  const filtered = (await call(`/documents?subjectType=PROPERTY&subjectId=${mineFarm}`, here)).body.data;
  assert.deepEqual(filtered.map((d) => d.id).sort(), [first.id, second.id, third.id].sort());

  // O mesmo vínculo anexado de novo na versão nova aparece uma vez só.
  assert.equal((await attach(farm, third, 'PROPERTY', mineFarm)).status, 'ACCEPTED');
  assert.equal((await call('/documents', farm)).body.data.find((d) => d.id === third.id).links.length, 1);
  // Do novo para o antigo não passa.
  assert.equal((await attach(farm, third, 'PROPERTY', otherFarm)).status, 'ACCEPTED');
  const older = (await call('/documents', farm)).body.data.find((d) => d.id === first.id);
  assert.deepEqual(older.links.map((l) => l.subjectId), [mineFarm]);

  const elsewhere = (await call('/documents', away)).body.data.map((d) => d.id);
  assert.ok(elsewhere.includes(third.id));
  assert.ok(!elsewhere.includes(first.id) && !elsewhere.includes(second.id));
  assert.equal((await content(away, second.id)).status, 404);
});

test('o motorista abre a versão mais nova da guia que está levando', async () => {
  const lastPerson = async () => (await db.query(
    `SELECT id FROM core.app_user WHERE name = 'Teste de documento' ORDER BY created_at DESC LIMIT 1`)).rows[0].id;
  const driving = async () => {
    const token = await person(ORG, ['TRAN']);
    const id = uuidv7();
    await db.query(
      `INSERT INTO core.driver (id, organization_id, name, user_id) VALUES ($1, $2, 'Motorista da guia', $3)`,
      [id, ORG, await lastPerson()]);
    return { token, id };
  };
  const driver = await driving();
  const other = await driving();
  const destination = uuidv7();
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Destino da guia', 'Jataí', 'GO')`, [destination, ORG]);
  const animalId = uuidv7();
  await record(farm, 'REGISTER_ANIMAL', {
    animalId, payload: { speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED' },
  });
  const shipmentId = uuidv7();
  assert.equal((await record(farm, 'SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [animalId], destinationPropertyId: destination, purpose: 'MANEJO', driverId: driver.id },
  })).status, 'ACCEPTED');

  const first = await store(farm, { documentClass: 'GTA', title: 'Guia' }, pdf('primeira'));
  const gtaNumber = String(Date.now()).slice(-9);
  const guide = await record(farm, 'GTA_REGISTERED', {
    subjectId: shipmentId, payload: { shipmentId, gtaNumber, gtaUf: 'GO', documentId: first.id },
  });
  assert.equal(guide.status, 'ACCEPTED', JSON.stringify(guide));
  const newer = pdf('segunda');
  const second = await store(farm, { documentClass: 'GTA', title: 'Guia corrigida', previousVersionId: first.id }, newer);

  const listed = (await call('/gta', driver.token)).body.data.guides.find((row) => row.number === gtaNumber);
  assert.equal(listed.documentId, second.id);
  // Pelo endereço novo ou pelo antigo, que a tela dele pode ter guardado.
  for (const id of [second.id, first.id]) {
    const file = await content(driver.token, id);
    assert.equal(file.status, 200);
    assert.equal(sha(Buffer.from(await file.arrayBuffer())), sha(newer));
    assert.equal((await content(other.token, id)).status, 404);
  }
  // O embarque aponta a que vale: é a que abre na tela e a que sai no papel.
  assert.equal((await call(`/shipments/${shipmentId}`, farm)).body.gta.documentId, second.id);
  // Quem é da fazenda continua abrindo a anterior.
  assert.equal(sha(Buffer.from(await (await content(farm, first.id)).arrayBuffer())), first.sha256);

  // Guia trocada deixa de valer: nem a versão nova dela o motorista abre.
  const replacement = await record(farm, 'GTA_REGISTERED', {
    subjectId: shipmentId, payload: { shipmentId, gtaNumber: `${gtaNumber}1`.slice(-9), gtaUf: 'GO' },
  });
  assert.equal(replacement.status, 'ACCEPTED', JSON.stringify(replacement));
  for (const id of [first.id, second.id]) assert.equal((await content(driver.token, id)).status, 404);
});
