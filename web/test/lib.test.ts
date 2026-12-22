import assert from 'node:assert/strict';
import { test } from 'node:test';

import { age, date, dateTime, NONE, number, occurredAt, setFarmClock } from '../src/lib/format.ts';
import { uuidv7 } from '../src/lib/uuid.ts';

test('eventId é UUIDv7: a API recusa v4', () => {
  const id = uuidv7();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  const time = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  assert.ok(Math.abs(Date.now() - time) < 1000);
});

test('sem valor é travessão, nunca zero', () => {
  assert.equal(number(null), NONE);
  assert.equal(number(''), NONE);
  assert.equal(number(0), '0');
  assert.equal(number('1234.5', 1), '1.234,5');
});

test('dia puro não volta um dia pelo fuso', () => {
  assert.equal(date('2026-05-20'), '20/05/2026');
  assert.equal(date('2026-05-20T00:00:00.000Z'), '20/05/2026');
  assert.equal(occurredAt('2026-05-20'), '2026-05-20T15:00:00.000Z');
});

test('o relógio é o da fazenda em foco', () => {
  const lateNight = '2026-12-22T03:05:00.000Z';
  assert.equal(date(lateNight), '22/12/2026');
  setFarmClock('America/Cuiaba');
  assert.equal(date(lateNight), '21/12/2026');
  assert.match(dateTime(lateNight), /23:05/);
  setFarmClock('America/Sao_Paulo');
});

test('idade em meses até dois anos', () => {
  const monthsAgo = (months: number) => new Date(Date.now() - months * 30.44 * 86_400_000 - 1000).toISOString();
  assert.equal(age(monthsAgo(1)), '1 mês');
  assert.equal(age(monthsAgo(23)), '23 meses');
  assert.equal(age(monthsAgo(36)), '3 anos');
});
