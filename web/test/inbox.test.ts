import { test } from 'node:test';
import assert from 'node:assert/strict';

import { arrivals, forBell, matches, newCount, type Filters, type Notification } from '../src/lib/inbox.ts';

const item = (key: string, extra: Partial<Notification> = {}): Notification => ({
  key, farmId: 'a', farmName: 'Um', tone: 'warn', title: key, detail: '', count: 1, days: ['2026-12-20'],
  examples: [], to: '/', status: 'NEW', snoozeUntil: null, ...extra,
});
const all: Filters = { view: 'todos', subject: '', farm: '', from: '', to: '' };

test('o número é de novidade que pede ação: lembrete, visto e desligado não contam', () => {
  const list = [
    item('quarantine'), item('no-chip', { tone: 'info' }), item('documents', { status: 'SEEN' }),
    item('conflicts'), item('late-shipment', { tone: 'urgent' }),
  ];
  assert.equal(newCount(list, ['conflicts', 'late-shipment']), 2);
});

test('no sino, o novo vem antes; feito e adiado saem', () => {
  const list = [
    item('a', { status: 'SEEN', tone: 'urgent' }), item('b'), item('c', { status: 'DONE' }),
    item('d', { status: 'SNOOZED' }),
  ];
  assert.deepEqual(forBell(list).map((one) => one.key), ['b', 'a']);
});

test('filtros por situação, assunto, fazenda e dia', () => {
  const one = item('positive-exam', { days: ['2026-12-02', '2026-12-10'] });
  assert.equal(matches(one, { ...all, subject: 'saude', farm: 'a', from: '2026-12-09', to: '2026-12-11' }), true);
  assert.equal(matches(one, { ...all, from: '2026-12-03', to: '2026-12-09' }), false);
  assert.equal(matches(one, { ...all, farm: 'b' }), false);
  assert.equal(matches(one, { ...all, subject: 'viagem' }), false);
  assert.equal(matches(item('documents', { farmId: null }), { ...all, farm: 'b' }), true);
  assert.equal(matches(item('x', { status: 'DONE' }), { ...all, view: 'abertos' }), false);
});

test('avisa no computador só o que apareceu depois de abrir', () => {
  const first = arrivals(null, [item('quarantine')]);
  assert.deepEqual(first.fresh, []);
  const same = arrivals(first.now, [item('quarantine')]);
  assert.deepEqual(same.fresh, []);
  const more = arrivals(same.now, [item('quarantine', { count: 2 }), item('conflicts'), item('no-chip', { tone: 'info' })]);
  assert.deepEqual(more.fresh.map((one) => one.key), ['quarantine', 'conflicts']);
});
