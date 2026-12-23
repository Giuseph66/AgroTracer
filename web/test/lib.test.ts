import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pnibGroup } from '../src/lib/pnib.ts';
import { describe, loadedCount } from '../src/lib/describe.ts';
import { age, completedMonths, date, dateTime, inBrucellosisAge, NONE, number, occurredAt, setFarmClock } from '../src/lib/format.ts';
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

test('brucelose: dos 3 meses até a véspera de completar 8', () => {
  const born = '2026-04-15';
  assert.equal(inBrucellosisAge(born, '2026-07-14'), false);
  assert.equal(inBrucellosisAge(born, '2026-07-15'), true);
  assert.equal(inBrucellosisAge(born, '2026-12-14'), true);
  assert.equal(inBrucellosisAge(born, '2026-12-15'), false);
});

test('meses completos de quem nasceu no fim do mês', () => {
  assert.equal(completedMonths('2026-05-31', '2027-01-30'), 7);
  assert.equal(completedMonths('2026-05-31', '2027-01-31'), 8);
  assert.equal(completedMonths('2026-06-30T03:00:00.000Z', '2027-02-28'), 7);
  assert.equal(completedMonths('2026-06-30', '2027-03-01'), 8);
});

test('um animal só não vira "1 animais"', () => {
  assert.equal(describe('SHIPMENT_DISPATCHED', { animalIds: ['a'], purpose: 'VENDA' }), '1 animal para venda');
  assert.equal(describe('SHIPMENT_RECEIVED', { readAnimalIds: ['a'] }), '1 animal na conferência');
  assert.equal(describe('SHIPMENT_RECEIVED', { readAnimalIds: ['a', 'b'] }), '2 animais na conferência');
  assert.equal(loadedCount({ loadedCount: 1, expectedCount: 1 }), '1 de 1 animal');
});

test('PNIB: vacinado contra brucelose tem o prazo de 2029, os demais o de 2032', () => {
  assert.equal(pnibGroup({ brucellosisVaccinatedAt: '2026-11-10T12:00:00Z' }).deadline, '2029-12-31');
  assert.equal(pnibGroup({ brucellosisVaccinatedAt: null }).deadline, '2032-12-31');
});
