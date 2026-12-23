import assert from 'node:assert/strict';
import { test } from 'node:test';

import { timeline, totals, versions, type History, type Note } from '../src/pages/partner.data.ts';

const shipment = (id: string, over: Partial<History['shipments'][number]>) => ({
  id, status: 'RECEIVED', purpose: 'VENDA', gtaNumber: null, propertyName: 'Sede',
  isDestination: true, isCarrier: false, day: '2026-03-01', heads: 10, ...over,
});
const note = (id: string, over: Partial<Note>): Note => ({
  id, kind: 'LOAN', day: '2026-02-01', note: 'um touro', amount: null, dueOn: null, createdAt: '', createdByName: null,
  correctionOf: null, correctedBy: null, closedAt: null, closedByName: null, closingNote: null, ...over,
});

test('rascunho e cancelado aparecem mas não somam', () => {
  const items = timeline({
    shipments: [shipment('a', {}), shipment('b', { status: 'DRAFT' }), shipment('c', { status: 'CANCELLED' }),
      shipment('d', { purpose: 'ABATE', heads: 4 }), shipment('e', { isDestination: false, isCarrier: true })],
    returns: [], slaughters: [{ day: '2026-03-05', heads: 4, carcassHeads: 0, carcassKg: null }], documents: [], notes: [],
    purchases: [{ day: '2026-02-20', propertyName: 'Sede', heads: 7 }],
  });
  const sum = totals(items);
  assert.deepEqual([sum.sold, sum.sentToSlaughter, sum.slaughtered, sum.carried, sum.shipments, sum.bought], [10, 4, 4, 1, 3, 7]);
  assert.equal(items.length, 7);
});

test('combinado corrigido mostra só o novo e guarda o antigo', () => {
  const all = [note('novo', { correctionOf: 'velho' }), note('velho', { correctedBy: 'novo' })];
  const items = timeline({ shipments: [], returns: [], slaughters: [], purchases: [], documents: [], notes: all });
  assert.deepEqual(items.map((item) => item.id), ['novo']);
  assert.deepEqual(versions(all[0]!, all).map((item) => item.id), ['novo', 'velho']);
  assert.equal(totals(items).open, 1);
});
