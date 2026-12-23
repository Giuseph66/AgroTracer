import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dueState, examIn, hasWords, inPeriod, plate, shipmentIn, stockingOf, words } from '../src/lib/find.ts';
import { dayOf, setFarmClock } from '../src/lib/format.ts';

test('cada palavra precisa aparecer, sem ligar para acento nem maiúscula', () => {
  const text = words('Pasto São João', null, false, 112, 'Lote engorda');
  assert.equal(hasWords(text, 'sao joao'), true);
  assert.equal(hasWords(text, 'engorda 112'), true);
  assert.equal(hasWords(text, 'engorda 113'), false);
  assert.equal(hasWords(text, '   '), true);
  assert.equal(hasWords(text, 'null'), false);
});

test('a placa acha com traço e sem traço, do jeito que estiver guardada', () => {
  for (const saved of ['ABC1D23', 'ABC-1D23']) {
    assert.equal(hasWords(plate(saved), 'abc1d23'), true);
    assert.equal(hasWords(plate(saved), 'abc-1d23'), true);
  }
  assert.equal(plate(null), '');
});

test('período: sem filtro entra tudo; com filtro, quem não tem dia sai', () => {
  assert.equal(inPeriod(null, '', ''), true);
  assert.equal(inPeriod(null, '2026-12-01', ''), false);
  assert.equal(inPeriod('2026-12-01', '2026-12-01', '2026-12-01'), true);
  assert.equal(inPeriod('2026-11-30', '2026-12-01', ''), false);
  assert.equal(inPeriod('2026-12-02', '', '2026-12-01'), false);
});

test('o dia do período é o da fazenda', () => {
  setFarmClock('America/Cuiaba');
  assert.equal(dayOf('2026-12-22T03:05:00.000Z'), '2026-12-21');
  assert.equal(dayOf(null), null);
  setFarmClock('America/Sao_Paulo');
});

test('lotação: vazio é vazio mesmo sem tamanho; sem tamanho não se inventa faixa', () => {
  assert.equal(stockingOf(0, null), 'vazio');
  assert.equal(stockingOf(5, null), null);
  assert.equal(stockingOf(10, 10), 'ate1');
  assert.equal(stockingOf(20, 10), 'de1a2');
  assert.equal(stockingOf(21, 10), 'mais2');
});

test('calendário separa atrasado, na janela, por vir e em dia', () => {
  assert.equal(dueState({ status: 'LATE', dueOn: '2026-12-01' }), 'atrasado');
  assert.equal(dueState({ status: 'SOON', dueOn: '2026-12-30' }), 'janela');
  assert.equal(dueState({ status: 'OK', dueOn: '2027-05-01' }), 'porvir');
  assert.equal(dueState({ status: 'OK', dueOn: null }), 'emdia');
  assert.equal(dueState({ status: 'UNKNOWN', dueOn: null }), 'semdata');
});

test('exame demorando continua contando como esperando', () => {
  assert.equal(examIn('esperando', 20, 15), true);
  assert.equal(examIn('demorando', 20, 15), true);
  assert.equal(examIn('demorando', 0, 15), false);
  assert.equal(examIn('respondido', null, 15), true);
  assert.equal(examIn('respondido', 0, 15), false);
});

test('situação do embarque', () => {
  const row = { status: 'DISPATCHED', late: true, gtaNumber: null, discrepancyCount: 0, missingCount: 0 };
  assert.equal(shipmentIn('', row), true);
  assert.equal(shipmentIn('atrasado', row), true);
  assert.equal(shipmentIn('no-prazo', row), false);
  assert.equal(shipmentIn('sem-gta', row), true);
  assert.equal(shipmentIn('divergencia', { ...row, status: 'RECEIVED', missingCount: 1 }), true);
  assert.equal(shipmentIn('recebido', row), false);
});
