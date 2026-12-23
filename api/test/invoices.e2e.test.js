const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const { v7: uuidv7 } = require('uuid');

const { nfe, key } = require('./helpers/nfe.js');

/** Nota fiscal: rascunho sem validade, preenchimento e notas guardadas. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
const ORG = '22222222-2222-4222-8222-222222222222';

const db = new Pool({
  host: process.env.PGHOST ?? 'localhost',
  port: Number(process.env.PGPORT ?? 5433),
  database: process.env.PGDATABASE ?? 'traceagro',
  user: process.env.TEST_DB_OWNER ?? 'traceagro',
  password: process.env.TEST_DB_OWNER_PASSWORD ?? 'traceagro_dev',
});

let farm;
let outsider;
let operator;
let auditor;
const partner = uuidv7();
const otherOrg = uuidv7();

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
  return { status: response.status, body: json };
}

const login = async (email) =>
  (await call('/auth/dev-login', null, { email, password: 'campo-joao', web: true })).body.accessToken;
const record = async (token, eventType, fields) =>
  (await call('/events/web', token, { eventType, ...fields })).body;
async function ok(token, eventType, fields) {
  const verdict = await record(token, eventType, fields);
  assert.equal(verdict.status, 'ACCEPTED', `${eventType}: ${JSON.stringify(verdict)}`);
}
async function upload(token, bytes, params = {}) {
  const query = new URLSearchParams({ documentClass: 'INVOICE', title: 'Nota', ...params });
  const response = await fetch(`${BASE}/v1/documents?${query}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' },
    body: bytes,
  });
  return { status: response.status, body: await response.json() };
}

async function person(org, roles) {
  const id = randomUUID();
  const email = `nota-${id}@teste.example`;
  await db.query(
    `INSERT INTO core.app_user (id, organization_id, name, email, oidc_subject, password_hash)
     SELECT $1::uuid, $2, 'Teste de nota', $3::text, $3::text, password_hash
       FROM core.app_user WHERE email = 'joao@santarita.example'`, [id, org, email]);
  for (const role of roles) {
    await db.query(
      `INSERT INTO core.user_role_binding (id, user_id, organization_id, role_code, valid_from)
       VALUES (gen_random_uuid(), $1, $2, $3, now() - interval '1 day')`, [id, org, role]);
  }
  return login(email);
}

/** Pasta em preparo com gado, para parceiro. */
async function folder(sexes) {
  const animalIds = [];
  for (const sex of sexes) {
    const animalId = uuidv7();
    await ok(farm, 'REGISTER_ANIMAL', { animalId, payload: { speciesCode: 'BOVINE', sex, birthType: 'PURCHASED' } });
    animalIds.push(animalId);
  }
  const shipmentId = uuidv7();
  const made = await call('/shipments/drafts', farm,
    { id: shipmentId, animalIds, destinationPartnerId: partner, purpose: 'VENDA' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { shipmentId, animalIds };
}

const draft = (token, data, shipmentId, id) =>
  call(`/invoices/drafts${id ? `/${id}` : ''}`, token, { shipmentId, data }, id ? 'PATCH' : 'POST');

before(async () => {
  await db.query(
    `INSERT INTO core.partner (id, organization_id, kind, name, cnpj, municipality, uf)
     VALUES ($1, $2, 'SLAUGHTERHOUSE', 'Frigorífico da nota', '11222333000181', 'Jataí', 'GO')`, [partner, ORG]);
  await db.query(
    `INSERT INTO core.organization (id, legal_name, org_type) VALUES ($1, 'Outra organização de notas', 'PRODUCER')`,
    [otherOrg]);
  await db.query(
    `INSERT INTO core.property (id, organization_id, name, municipality, uf)
     VALUES ($1, $2, 'Fazenda de fora', 'Jataí', 'GO')`, [uuidv7(), otherOrg]);
  farm = await login('joao@santarita.example');
  outsider = await person(otherOrg, ['PROD', 'OPER']);
  operator = await person(ORG, ['OPER']);
  auditor = await person(ORG, ['AUDI']);
});

after(() => db.end());

test('o embarque preenche o que se sabe e deixa o resto vazio', async () => {
  const { shipmentId } = await folder(['M', 'M', 'F']);
  const { status, body } = await call(`/invoices/prefill?shipmentId=${shipmentId}`, farm);
  assert.equal(status, 200, JSON.stringify(body));
  const data = body.data;
  assert.equal(data.operation, 'Venda de gado');
  assert.equal(data.recipient.name, 'Frigorífico da nota');
  assert.equal(data.recipient.cnpj, '11222333000181');
  assert.deepEqual(data.items.map((item) => [item.description, item.quantity, item.price, item.ncm]),
    [['Gado bovino macho', '2', '', ''], ['Gado bovino fêmea', '1', '', '']]);
  for (const empty of [data.number, data.series, data.issuedOn, data.accessKey, data.recipient.address,
    data.transport.netKg, data.totals.freight]) assert.equal(empty, '');
});

test('rascunho não é a nota do embarque: a saída continua travada', async () => {
  const settings = (value) => call('/settings', farm, { values: { 'shipment.requireInvoice': value } }, 'PATCH');
  const before = (await call('/settings', farm)).body.data.values['shipment.requireInvoice'];
  assert.equal((await settings('BLOCK')).status, 200);
  try {
    const { shipmentId, animalIds } = await folder(['F']);
    const data = (await call(`/invoices/prefill?shipmentId=${shipmentId}`, farm)).body.data;
    data.number = '77';
    data.accessKey = key({ number: 77, series: 1 });
    assert.equal((await draft(farm, data, shipmentId)).status, 201);
    const detail = (await call(`/shipments/${shipmentId}`, farm)).body;
    assert.equal(detail.steps.find((step) => step.key === 'INVOICE').done, false);
    const out = await record(farm, 'SHIPMENT_DISPATCHED', {
      subjectId: shipmentId,
      payload: { shipmentId, animalIds, destinationPartnerId: partner, purpose: 'VENDA' },
    });
    assert.equal(out.code, 'ERR-MOV-009', JSON.stringify(out));
  } finally {
    await settings(before);
  }
});

test('o XML do rascunho não entra como nota, nem com chave digitada', async () => {
  // A mesma forma que web/src/lib/invoice.ts escreve (lá há o teste da raiz).
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<!-- SEM VALIDADE FISCAL -->\n<rascunhoSemValidadeFiscal><ide><tpAmb>2</tpAmb><chaveDigitada>${key({ number: 5, series: 1 })}</chaveDigitada></ide></rascunhoSemValidadeFiscal>`;
  assert.equal((await upload(farm, xml)).status, 400);
});

test('chave, CNPJ e campos conferidos; o que é errado é 400', async () => {
  const good = key({ number: 9, series: 1 });
  const wrong = good.slice(0, 43) + ((Number(good[43]) + 1) % 10);
  for (const data of [
    { accessKey: wrong },
    { accessKey: key({ number: 9, series: 1, cnpj: '00012345678909' }) },
    { issuer: { cnpj: '123.456.789-09' } },
    { protocol: '1' },
    { items: Array.from({ length: 101 }, () => ({})) },
    { number: '1234567890' },
    { notes: 5 },
  ]) {
    assert.equal((await draft(farm, data)).status, 400, JSON.stringify(data).slice(0, 80));
  }
  // Como se cola da nota: em grupos de quatro.
  const grouped = good.replace(/(.{4})/g, '$1 ').trim();
  const saved = await draft(farm, { number: ' 1\u00002\ud800 ', issuer: { cnpj: '11.222.333/0001-81' }, accessKey: grouped });
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  assert.equal(saved.body.data.data.number, '12');
  assert.equal(saved.body.data.data.issuer.cnpj, '11222333000181');
  assert.equal(saved.body.data.data.accessKey, good);
});

test('só quem responde pela conta, na própria organização; auditoria sem valor', async () => {
  const { shipmentId } = await folder(['F']);
  const data = { number: '321', recipient: { name: 'Nome que não vai na auditoria' }, items: [{ price: '9999,99', quantity: '1' }] };
  const made = (await draft(farm, data, shipmentId)).body.data;
  const audit = await db.query('SELECT detail FROM core.audit_log WHERE target_id = $1', [made.id]);
  assert.deepEqual(audit.rows.map((row) => row.detail), [{ name: 'nota 321' }]);

  assert.equal((await call(`/invoices/drafts/${made.id}`, auditor)).status, 200);
  assert.equal((await draft(auditor, data, shipmentId, made.id)).status, 403);
  for (const path of ['/invoices', '/invoices/drafts', `/invoices/drafts/${made.id}`, `/invoices/prefill?shipmentId=${shipmentId}`]) {
    assert.equal((await call(path, operator)).status, 403, path);
  }
  assert.equal((await call(`/invoices/drafts/${made.id}`, outsider)).status, 404);
  assert.equal((await draft(outsider, data, null, made.id)).status, 404);
  assert.equal((await draft(outsider, data, shipmentId)).status, 404);
  assert.equal((await call(`/invoices/prefill?shipmentId=${shipmentId}`, outsider)).status, 404);
  assert.equal((await call(`/invoices/drafts/${made.id}`, outsider, undefined, 'DELETE')).status, 404);
  assert.ok(!(await call('/invoices/drafts', outsider)).body.data.some((row) => row.id === made.id));

  assert.equal((await draft(farm, { ...data, number: '322' }, shipmentId, made.id)).body.data.data.number, '322');
  assert.equal((await call(`/invoices/drafts/${made.id}`, farm, undefined, 'DELETE')).status, 200);
  assert.equal((await call(`/invoices/drafts/${made.id}`, farm)).status, 404);
});

test('notas guardadas: só a versão mais nova, ligada ao embarque da anterior', async () => {
  const { shipmentId } = await folder(['F', 'F']);
  const first = (await upload(farm, nfe({ number: 4001 }))).body.data;
  await ok(farm, 'DOCUMENT_ATTACHED', {
    subjectId: shipmentId,
    payload: { documentId: first.id, subjectType: 'SHIPMENT', subjectId: shipmentId, documentClass: 'INVOICE', sha256: first.sha256 },
  });
  const second = (await upload(farm, nfe({ number: 4002 }), { previousVersionId: first.id })).body.data;
  const list = (await call('/invoices', farm)).body.data;
  assert.ok(!list.some((row) => row.id === first.id));
  const row = list.find((item) => item.id === second.id);
  assert.equal(row.number, '4002');
  assert.equal(row.recipientName, 'Frigorífico & Cia');
  assert.equal(row.issuedOn, '2026-12-20');
  assert.deepEqual(row.shipments, [{ shipmentId, destinationName: 'Frigorífico da nota' }]);
  assert.ok(!(await call('/invoices', outsider)).body.data.some((item) => item.id === second.id));
});

test('pasta descartada não trava o rascunho; cadastro torto não derruba o preenchimento', async () => {
  const { shipmentId } = await folder(['F']);
  await db.query(`UPDATE core.partner SET cnpj = '123', phone = $2 WHERE id = $1`, [partner, '9'.repeat(60)]);
  try {
    const filled = await call(`/invoices/prefill?shipmentId=${shipmentId}`, farm);
    assert.equal(filled.status, 200, JSON.stringify(filled.body));
    assert.deepEqual([filled.body.data.recipient.cnpj, filled.body.data.recipient.phone.length], ['', 20]);
    const made = (await draft(farm, filled.body.data, shipmentId)).body.data;
    assert.equal((await call(`/shipments/drafts/${shipmentId}`, farm, undefined, 'DELETE')).status, 200);
    const again = await draft(farm, { ...made.data, number: '8' }, shipmentId, made.id);
    assert.equal(again.status, 200, JSON.stringify(again.body));
  } finally {
    await db.query(`UPDATE core.partner SET cnpj = '11222333000181', phone = NULL WHERE id = $1`, [partner]);
  }
});
