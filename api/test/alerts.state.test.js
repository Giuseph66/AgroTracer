const { test } = require('node:test');
const assert = require('node:assert/strict');

const { judge } = require('../dist/alerts/alerts.state.js');

const now = new Date('2026-12-23T12:00:00Z');
const saved = (status, items, snoozeUntil = null) => ({ status, items, snoozeUntil });

test('nunca visto é novo', () => {
  assert.equal(judge(undefined, ['a'], false, now).status, 'NEW');
});

test('o mesmo de ontem não volta a ser novo', () => {
  for (const status of ['SEEN', 'DONE']) {
    assert.deepEqual(judge(saved(status, ['a', 'b']), ['b', 'a'], false, now), { status, keep: undefined });
  }
});

test('coisa nova acorda o que foi visto ou feito', () => {
  assert.equal(judge(saved('DONE', ['a']), ['a', 'b'], false, now).status, 'NEW');
});

test('o que saiu é esquecido, para voltar como novo', () => {
  const gone = judge(saved('DONE', ['a', 'b']), ['b'], false, now);
  assert.deepEqual(gone, { status: 'DONE', keep: ['b'] });
  assert.equal(judge(saved('DONE', gone.keep), ['a', 'b'], false, now).status, 'NEW');
});

test('adiado espera o prazo, menos urgente com coisa nova', () => {
  const later = new Date('2026-12-30T00:00:00Z');
  assert.equal(judge(saved('SNOOZED', ['a'], later), ['a', 'b'], false, now).status, 'SNOOZED');
  assert.equal(judge(saved('SNOOZED', ['a'], later), ['a', 'b'], true, now).status, 'NEW');
  assert.equal(judge(saved('SNOOZED', ['a'], new Date('2026-12-22T00:00:00Z')), ['a'], false, now).status, 'NEW');
});
