import assert from 'node:assert/strict';
import { test } from 'node:test';

import { byResolution, byUrgency, unknownSubject } from '../src/lib/notices.ts';
import type { FieldNotice } from '../src/lib/types.ts';

const notice = (id: string, kind: string, occurredAt: string, resolvedAt: string | null = null) =>
  ({ id, kind, occurredAt, resolvedAt }) as FieldNotice;

test('avisos em aberto: bicho e água primeiro, depois o mais novo', () => {
  const list = [
    notice('cerca-nova', 'BROKEN_FENCE', '2026-12-22T12:00:00Z'),
    notice('doente-velho', 'SICK', '2026-12-18T12:00:00Z'),
    notice('brinco', 'LOST_TAG', '2026-12-20T12:00:00Z'),
    notice('agua', 'NO_WATER', '2026-12-21T12:00:00Z'),
    notice('sumiu', 'MISSING', '2026-12-19T12:00:00Z'),
  ];
  assert.deepEqual(list.sort(byUrgency).map((item) => item.id), ['agua', 'sumiu', 'doente-velho', 'cerca-nova', 'brinco']);
});

test('resolvidos: o último resolvido primeiro', () => {
  const list = [
    notice('a', 'SICK', '2026-12-22T10:00:00Z', '2026-12-22T11:00:00Z'),
    notice('b', 'OTHER', '2026-12-01T10:00:00Z', '2026-12-22T12:00:00Z'),
  ];
  assert.deepEqual(list.sort(byResolution).map((item) => item.id), ['b', 'a']);
});

test('aviso sem animal nem pasto diz o que faltou', () => {
  assert.equal(unknownSubject('SICK'), 'Não soube dizer qual animal');
  assert.equal(unknownSubject('NO_WATER'), 'Não soube dizer qual pasto');
  assert.equal(unknownSubject('OTHER'), 'Não soube dizer qual');
});
