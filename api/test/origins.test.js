const test = require('node:test');
const assert = require('node:assert/strict');
const { allowedOrigins } = require('../dist/auth/origins.js');

test('publicada, só os sites da lista chamam a API pelo navegador', () => {
  assert.deepEqual(
    allowedOrigins({ NODE_ENV: 'production', CORS_ORIGINS: 'https://a.example/, https://b.example' }),
    ['https://a.example', 'https://b.example'],
  );
  assert.equal(allowedOrigins({ NODE_ENV: 'production' }), false);
  assert.equal(allowedOrigins({}), true);
  assert.throws(() => allowedOrigins({ CORS_ORIGINS: '*' }), /não aceita/);
});
