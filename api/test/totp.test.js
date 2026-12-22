const { test } = require('node:test');
const assert = require('node:assert/strict');

const { assertProductionSecret, seal, unseal } = require('../dist/auth/secret.js');
const { totpCode, totpStep } = require('../dist/auth/totp.js');

// Vetores da RFC 6238 (SHA-1), com os 6 últimos algarismos.
const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

test('código bate com a RFC 6238', () => {
  for (const [seconds, code] of [
    [59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130'],
  ]) assert.equal(totpCode(SECRET, Math.floor(seconds / 30)), code);
});

test('aceita um passo de atraso e nunca o mesmo código duas vezes', () => {
  const now = 1_700_000_000_000;
  const step = Math.floor(now / 30_000);
  assert.equal(totpStep(SECRET, totpCode(SECRET, step - 1), null, now), step - 1);
  assert.equal(totpStep(SECRET, totpCode(SECRET, step - 3), null, now), undefined);
  assert.equal(totpStep(SECRET, totpCode(SECRET, step), step, now), undefined);
  assert.equal(totpStep(SECRET, '12', null, now), undefined);
});

test('segredo cifrado volta igual e mexido não abre', () => {
  const sealed = seal('segredo');
  assert.notEqual(sealed, seal('segredo'));
  assert.equal(unseal(sealed), 'segredo');
  const [iv, tag, body] = sealed.split('.');
  assert.throws(() => unseal([iv, tag, `A${body.slice(1)}` === body ? `B${body.slice(1)}` : `A${body.slice(1)}`].join('.')));
});

test('publicado com o segredo do repositório, a API não sobe', () => {
  const before = { ...process.env };
  process.env.NODE_ENV = 'production';
  delete process.env.AUTH_JWT_SECRET;
  assert.throws(assertProductionSecret, /AUTH_JWT_SECRET/);
  process.env.AUTH_JWT_SECRET = 'x'.repeat(32);
  assertProductionSecret();
  process.env = before;
});

test('DATA_SECRET vazio vale como ausente; curto não publica', () => {
  const { DATA_SECRET, AUTH_JWT_SECRET, NODE_ENV } = process.env;
  try {
    process.env.AUTH_JWT_SECRET = 'a'.repeat(40);
    delete process.env.DATA_SECRET;
    const sealed = seal('segredo');
    process.env.DATA_SECRET = '';
    assert.equal(unseal(sealed), 'segredo', 'a mesma chave, e não a chave vazia');
    process.env.NODE_ENV = 'production';
    assertProductionSecret();
    process.env.DATA_SECRET = 'curta';
    assert.throws(assertProductionSecret);
    process.env.DATA_SECRET = 'b'.repeat(40);
    assertProductionSecret();
    assert.throws(() => unseal(sealed), 'outra chave não abre');
  } finally {
    for (const [key, value] of Object.entries({ DATA_SECRET, AUTH_JWT_SECRET, NODE_ENV })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
