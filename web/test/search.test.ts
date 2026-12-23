import assert from 'node:assert/strict';
import { test } from 'node:test';

import { dueState, examIn, findHits, hasWords, inPeriod, plate, shipmentIn, stockingOf, words, nextPaddock } from '../src/lib/find.ts';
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

test('a busca do alto acha pasto, lote, embarque, pessoa e parceiro', () => {
  const from = {
    paddocks: [{ id: 'p1', name: 'Pasto da Represa' }],
    lots: ['Engorda 03'],
    shipments: [
      { shipmentId: 's1', status: 'DRAFT', dispatchedAt: null, originName: 'Santa Rita', destinationName: 'Frigorífico Vale', gtaNumber: null, vehiclePlate: 'ABC1D23', driverName: null },
      { shipmentId: 's2', status: 'CANCELLED', dispatchedAt: null, originName: 'Santa Rita', destinationName: 'Frigorífico Vale', gtaNumber: null, vehiclePlate: null, driverName: null },
    ],
    people: [{ id: 'u1', name: 'José Antônio' }],
    partners: [{ id: 'c1', name: 'Leilão Boa Vista', municipality: 'Jataí' }],
  };
  assert.deepEqual(findHits('pasto represa', from).map((hit) => hit.path), ['/pastos?pasto=p1']);
  assert.deepEqual(findHits('engorda', from).map((hit) => hit.path), ['/lotes?lote=Engorda%2003']);
  // Pasta cancelada sem ter saído não aparece na lista, então também não aqui.
  assert.deepEqual(findHits('frigorifico', from).map((hit) => hit.key), ['embarque-s1']);
  assert.deepEqual(findHits('abc-1d23', from).map((hit) => hit.path), ['/embarques?pasta=s1']);
  assert.deepEqual(findHits('jose', from).map((hit) => [hit.path, hit.busca]), [['/pessoas', 'José Antônio']]);
  assert.deepEqual(findHits('jatai', from).map((hit) => hit.path), ['/parceiros/c1']);
  assert.deepEqual(findHits('  ', from), []);
  const sent = { shipmentId: 's3', status: 'DISPATCHED', dispatchedAt: '2026-12-20T12:00:00Z', originName: 'Santa Rita', destinationName: 'Boa Vista', gtaNumber: '900118', vehiclePlate: null, driverName: null };
  const went = (status: string) => findHits('boa vista', { shipments: [{ ...sent, status }] }).map((hit) => [hit.path, hit.busca]);
  assert.deepEqual(went('DISPATCHED'), [['/embarques?aba=viagem', '900118']]);
  assert.deepEqual(went('RECEIVED'), [['/embarques?aba=encerrados', '900118']]);
});

test('próximo pasto: o vazio que descansa há mais tempo, e nada sem a data', () => {
  const paddock = (name: string, animals: number, since: string | null, areaHa: number | null = 10) =>
    ({ id: name, name, animals, areaHa, turn: { occupied: animals > 0, since } });
  const today = '2026-12-23';
  const best = nextPaddock([
    paddock('Cheio', 8, '2026-01-01'),
    paddock('Novo', 0, '2026-12-13'),
    paddock('Antigo', 0, '2026-11-23'),
    paddock('Sem data', 0, null),
  ], today)!;
  assert.deepEqual([best.name, best.days, best.others, best.unknown], ['Antigo', 30, 1, 1]);
  // Empate: o maior.
  const tie = nextPaddock([paddock('A', 0, '2026-12-01', 5), paddock('B', 0, '2026-12-01', 9)], today)!;
  assert.deepEqual([tie.name, tie.tied, tie.largest], ['B', ['A'], true]);
  assert.equal(nextPaddock([paddock('A', 0, '2026-12-01'), paddock('B', 0, '2026-12-01')], today)!.largest, false);
  assert.equal(nextPaddock([paddock('Sem data', 0, null), paddock('Cheio', 3, '2026-01-01')], today), null);
  assert.equal(nextPaddock([paddock('Saiu hoje', 0, today)], today), null);
  assert.equal(nextPaddock([{ id: 'x', name: 'Sem rodízio', animals: 0, areaHa: 1 }], today), null);
});
