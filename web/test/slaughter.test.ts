import assert from 'node:assert/strict';
import { test } from 'node:test';

import { byMonth, groupBy, previous, rangeOf, summarize, within, type Kill } from '../src/pages/slaughter.data.ts';

const kill = (over: Partial<Kill>): Kill => ({
  slaughterDate: '2026-03-10', lastWeightKg: null, carcassWeightKg: null, condemnedKg: null,
  plantName: null, herdLot: null, ...over,
});

test('rendimento só usa quem tem os dois pesos', () => {
  const s = summarize([
    kill({ lastWeightKg: 500, carcassWeightKg: 270 }),
    kill({ lastWeightKg: 500 }),
    kill({ carcassWeightKg: 300 }),
  ]);
  assert.equal(s.yield, 54);
  assert.equal(s.yieldHead, 1);
  assert.equal(s.live, 1000);
  assert.equal(s.carcass, 570);
  assert.equal(s.arrobas, 38);
});

test('sem registro é vazio, nunca zero', () => {
  const s = summarize([kill({})]);
  assert.deepEqual([s.live, s.carcass, s.yield, s.arrobas, s.condemned], [null, null, null, null, null]);
});

test('período anterior tem o mesmo tamanho e encosta no escolhido', () => {
  const range = rangeOf('30', '', '', '2026-03-30');
  assert.deepEqual(range, { from: '2026-03-01', to: '2026-03-30' });
  assert.deepEqual(previous(range), { from: '2026-01-30', to: '2026-02-28' });
  assert.equal(previous(rangeOf('tudo', '', '', '2026-03-30')), null);
  assert.equal(within('2026-03-01', range), true);
  assert.equal(within('2026-02-28', range), false);
});

test('mês sem abate aparece vazio e grupos somam', () => {
  const rows = [kill({ slaughterDate: '2025-12-02', plantName: 'A' }), kill({ plantName: 'A' }), kill({ plantName: 'B' })];
  assert.deepEqual(byMonth(rows).map((m) => [m.month, m.head]), [['2025-12', 1], ['2026-01', 0], ['2026-02', 0], ['2026-03', 2]]);
  assert.deepEqual(groupBy(rows, (row) => row.plantName!).map((g) => [g.name, g.head]), [['A', 2], ['B', 1]]);
});
