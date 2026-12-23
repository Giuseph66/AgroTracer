import assert from 'node:assert/strict';
import { test } from 'node:test';

import { similarName } from '../src/lib/similar.ts';

test('sugere a mesma pessoa só quando o nome parece mesmo', () => {
  assert.ok(similarName('João Pereira', 'joao p.'));
  assert.ok(similarName('Valdir Nogueira', 'Valdir'));
  assert.ok(similarName('Ana de Souza', 'Ana Souza'));
  assert.ok(!similarName('João Pereira', 'João Silva'));
  assert.ok(!similarName('Neide Barcelos', 'Sebastião Prado'));
  assert.ok(!similarName('', 'Ana'));
});
