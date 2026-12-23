const { test } = require('node:test');
const assert = require('node:assert/strict');

const { setupOf } = require('../dist/platform/setup.js');

const nothing = { type: 'PRODUCER', properties: 0, people: 1, animals: 0, phones: 0, weighed: false, received: false, slaughtered: false };
const missing = (facts) => setupOf({ ...nothing, ...facts }).filter((step) => !step.done).map((step) => step.key);

test('conta nova: falta tudo, e quem abriu a conta não conta como equipe', () => {
  assert.deepEqual(missing({}), ['farm', 'people', 'herd', 'phone', 'weighing']);
  assert.deepEqual(missing({ properties: 1, people: 2, animals: 3, phones: 1, weighed: true }), []);
});

test('frigorífico não precisa de rebanho nem pesagem, precisa receber e abater', () => {
  assert.deepEqual(missing({ type: 'SLAUGHTERHOUSE', properties: 1, people: 2, phones: 1 }), ['receive', 'slaughter']);
});
