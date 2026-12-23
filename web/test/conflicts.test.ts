import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PROBLEMS } from '../src/lib/labels.ts';
import { outcomeOf } from '../src/pages/conflicts.data.ts';

const dir = new URL('../../api/src/events/', import.meta.url);
const source = readdirSync(dir).map((file) => readFileSync(new URL(file, dir), 'utf8')).join('\n');

test('toda pendência que a API abre tem texto para quem resolve', () => {
  const codes = new Set([...source.matchAll(/(?:conflict\(|status: 'CONFLICT',\s*code: )'([A-Z][A-Z0-9_-]+)'/g)].map((m) => m[1]!));
  assert.ok(codes.size >= 15, 'a busca pelos códigos deixou de funcionar');
  assert.deepEqual([...codes].filter((code) => !PROBLEMS[code]), []);
});

test('o caminho para resolver aponta o animal quando ele é conhecido', () => {
  assert.equal(outcomeOf('WEIGHING', 'abc').way?.to, '/rebanho/abc');
  assert.equal(outcomeOf('REGISTER_ANIMAL', 'abc').way?.to, '/rebanho');
  assert.equal(outcomeOf('ALGO_NOVO').way, null);
});
