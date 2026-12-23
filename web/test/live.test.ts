import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readMessages, retryDelay } from '../src/lib/sse.ts';

test('mensagem partida no meio espera o resto', () => {
  const first = readMessages('event: ready\ndata: {}\n\n:\n\ndata: {"t":"av');
  assert.deepEqual(first.messages, [{ event: 'ready', data: '{}' }]);
  const second = readMessages(first.rest + 'isos"}\n\n');
  assert.deepEqual(second.messages, [{ event: 'message', data: '{"t":"avisos"}' }]);
  assert.equal(second.rest, '');
});

test('a espera para voltar cresce e tem teto', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => retryDelay(n, 0.5)), [1000, 2000, 4000, 8000, 30000]);
});
