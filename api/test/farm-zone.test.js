const assert = require('node:assert/strict');
const test = require('node:test');

const { farmZone } = require('../dist/auth/farm-zone.js');
const { moment } = require('../dist/reports/labels.js');

test('o relógio segue a UF da fazenda', () => {
  assert.equal(farmZone('mt'), 'America/Cuiaba');
  assert.equal(farmZone('GO'), 'America/Sao_Paulo');
  assert.equal(farmZone(null), 'America/Sao_Paulo');
  const lateNight = '2026-12-22T03:05:00.000Z';
  assert.match(moment(lateNight, farmZone('MT')), /^21\/12\/2026.*23:05$/);
  assert.match(moment(lateNight, farmZone('GO')), /^22\/12\/2026.*00:05$/);
});
