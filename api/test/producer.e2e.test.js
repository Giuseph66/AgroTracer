const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { v7: uuidv7 } = require('uuid');

/** Leituras para o produtor: comprovante da brucelose, rodízio de pasto e folha do frigorífico. */
const BASE = process.env.TRACEAGRO_API ?? 'http://localhost:3999';
let session;

async function call(path, { token = session?.accessToken, body } = {}) {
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

async function record(eventType, fields) {
  const { body } = await call('/events/web', { body: { eventType, ...fields } });
  assert.equal(body.status, 'ACCEPTED', `${eventType} ${JSON.stringify(body)}`);
  return body;
}

const run = String(Date.now()).slice(-6);

async function newAnimal(tag, birthDate) {
  const animalId = uuidv7();
  await record('REGISTER_ANIMAL', {
    animalId,
    payload: {
      speciesCode: 'BOVINE', sex: 'F', birthType: 'PURCHASED', ...(birthDate && { birthDate }),
      initialIdentifiers: [{ type: 'VISUAL', visualTagNumber: tag }],
    },
  });
  return animalId;
}

const table = async (path) => {
  const { status, body } = await call(path);
  assert.equal(status, 200, JSON.stringify(body));
  return body.data;
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const ago = (days) => new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10);

before(async () => {
  session = (await call('/auth/dev-login', {
    body: { email: 'joao@santarita.example', password: 'campo-joao', web: true },
  })).body;
});

test('o comprovante da brucelose lista o semestre e não inventa veterinário nem lote', async () => {
  const products = (await call('/catalog/vet-products')).body.data;
  let product = products.find((item) => item.target === 'BRUCELLOSIS' && item.active);
  if (!product) {
    product = (await call('/catalog/vet-products', { body: {
      name: `B19 de teste ${run}`, kind: 'VACCINE', target: 'BRUCELLOSIS', withdrawalSlaughterDays: 0, withdrawalMilkDays: 0,
    } })).body.data;
  }
  const calf = await newAnimal(`BR${run}`, ago(150));
  const day = ago(0);
  await record('VACCINATION', { animalId: calf, payload: { productRef: product.code, dosage: '2 ml', batchNumber: `L${run}` } });
  const half = day.slice(5) <= '06-30' ? 1 : 2;
  const found = await table(`/reports/tables/brucellosis?semester=${day.slice(0, 4)}-${half}`);
  const row = found.rows.find((cells) => cells[0] === `BR${run}`);
  assert.ok(row, 'a bezerra vacinada aparece');
  assert.equal(row[3], '4 meses');
  assert.equal(row[6], `L${run}`);
  // João não é veterinário: registrar não faz dele um.
  assert.equal(row[7], '');
  assert.ok(row[8]);
  const other = await table(`/reports/tables/brucellosis?semester=${day.slice(0, 4)}-${half === 1 ? 2 : 1}`);
  assert.ok(!other.rows.some((cells) => cells[0] === `BR${run}`), 'fora do semestre não entra');
  assert.equal((await call('/reports/tables/brucellosis?semester=2026-3')).status, 400);

  // O aviso só existe nos 30 dias antes de 10/07 e de 10/01.
  const monthDay = day.slice(5);
  const inWindow = (monthDay >= '06-10' && monthDay <= '07-10') || monthDay >= '12-11' || monthDay <= '01-10';
  const vaccinatedInSemester = monthDay >= '12-11' || (monthDay >= '06-10' && monthDay <= '06-30');
  const alert = (await call('/alerts')).body.data.some((item) => item.key.startsWith('brucellosis-proof'));
  if (!inWindow) assert.equal(alert, false);
  else if (vaccinatedInSemester) assert.equal(alert, true);
});

test('a folha do frigorífico traz idade, carência e GTA, do lote e do embarque que já saiu', async () => {
  const lot = `Folha ${run}`;
  const animalId = await newAnimal(`FL${run}`, ago(400));
  await record('LOT_CHANGE', { animalId, payload: { toLot: lot } });
  const sheet = await table(`/reports/tables/packer?lot=${encodeURIComponent(lot)}`);
  assert.equal(sheet.rows.length, 1);
  assert.equal(sheet.rows[0][5], '13');
  assert.equal(sheet.rows[0][6], 'Sem carência');
  assert.ok(sheet.attached.items.length);
  assert.ok(!sheet.columns.some((column) => /registrou/i.test(column.label)));

  const shipmentId = uuidv7();
  const partners = (await call('/registry/partners')).body.data;
  await record('SHIPMENT_DISPATCHED', {
    subjectId: shipmentId,
    payload: { animalIds: [animalId], destinationPartnerId: partners[0].id, purpose: 'VENDA' },
  });
  const gone = await table(`/reports/tables/packer?shipment=${shipmentId}`);
  assert.deepEqual(gone.rows.map((row) => row[0]), [`FL${run}`]);
  assert.ok(gone.summary.some((item) => item.label.startsWith('Em carência na saída')));
  assert.equal((await call('/reports/tables/packer')).status, 400);
  assert.equal((await call(`/reports/tables/packer?shipment=${uuidv7()}`)).status, 404);
});

test('o rodízio conta ocupação e descanso, e o embarque esvazia o pasto', async () => {
  const { propertyId } = session.principal;
  const base = `/properties/${propertyId}/paddocks`;
  const x = -51 - Number(run) / 1e7;
  const created = await call(base, { body: {
    name: `Rodízio ${run}`, points: [{ x, y: -17.9 }, { x: x + 0.001, y: -17.9 }, { x, y: -17.901 }],
  } });
  assert.ok(created.status < 300, JSON.stringify(created.body));
  const paddockId = created.body.id;
  const turn = async () => (await table(`${base}/rotation`)).find((item) => item.paddockId === paddockId);
  assert.deepEqual(await turn(), { paddockId, occupied: false, since: null });

  const animalId = await newAnimal(`RD${run}`);
  const noon = (days) => `${ago(days)}T15:00:00.000Z`;
  await record('PADDOCK_CHANGE', { animalId, occurredAt: noon(5), payload: { paddockId } });
  assert.deepEqual(await turn(), { paddockId, occupied: true, since: ago(5) });

  const partners = (await call('/registry/partners')).body.data;
  await record('SHIPMENT_DISPATCHED', {
    subjectId: uuidv7(), occurredAt: noon(2),
    payload: { animalIds: [animalId], destinationPartnerId: partners[0].id, purpose: 'VENDA' },
  });
  assert.deepEqual(await turn(), { paddockId, occupied: false, since: ago(2) });
});
