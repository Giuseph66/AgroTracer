import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Animal } from '../src/lib/types.ts';
import { toWean } from '../src/lib/weaning.ts';

const calf = (animalId: string, birthDate: string | null, extra: Partial<Animal> = {}) => ({
  animalId, birthDate, damId: null, birthType: 'BORN_ON_PROPERTY', weanedAt: null, lifecycleStatus: 'ACTIVE', ...extra,
}) as Animal;

test('só cobra bezerro daqui, na idade, sem desmame', () => {
  const herd = [
    calf('novo', '2026-06-01'),
    calf('passou', '2026-04-01'),
    calf('mais velho', '2026-01-10'),
    calf('adulto', '2020-01-01'),
    calf('desmamado', '2026-01-10', { weanedAt: '2026-10-01T12:00:00Z' }),
    calf('comprado', '2026-01-10', { birthType: 'PURCHASED' }),
    calf('comprado com mãe', '2026-02-10', { birthType: 'PURCHASED', damId: 'vaca' }),
    calf('vendido', '2026-01-10', { lifecycleStatus: 'CLOSED' }),
    calf('sem data', null),
  ];
  const found = toWean(herd, 8, '2026-12-23');
  assert.deepEqual(found.due.map((animal) => animal.animalId), ['mais velho', 'comprado com mãe', 'passou']);
  assert.equal(found.undated, 1);
  assert.deepEqual(toWean(herd, 11, '2026-12-23').due.map((animal) => animal.animalId), ['mais velho']);
});
