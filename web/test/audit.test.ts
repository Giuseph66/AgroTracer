import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT } from '../src/lib/labels.ts';

test('a tentativa em aparelho bloqueado tem frase própria em "Quem mexeu"', () => {
  assert.equal(AUDIT.DEVICE_REFUSED, 'tentou entrar no aparelho bloqueado');
});
