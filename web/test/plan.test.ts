import assert from 'node:assert/strict';
import { test } from 'node:test';

import { daysLeft, offSummary, overLimit, pageResource, requestText, stateOf, type FarmRequest } from '../src/lib/plan.ts';

const limits = { people: 3, phones: null, farms: 1, heads: 200 };

test('sem plano tudo é "usa"; a página some só quando a parte não aparece', () => {
  assert.equal(stateOf(undefined, 'HEALTH'), 'USE');
  assert.equal(pageResource('/rebanho'), undefined, 'o básico do rebanho nunca some');
  assert.equal(pageResource('/cocho'), 'TROUGH');
  // Os rascunhos são do embarque; a lista de notas guardadas confere Documentos sozinha.
  assert.equal(pageResource('/nota-fiscal'), 'SHIPMENTS');
});

test('aviso de limite e de validade', () => {
  assert.deepEqual(overLimit(limits, { people: 4, phones: 99, farms: 1, heads: 201 }), ['people', 'heads']);
  assert.equal(daysLeft('2026-03-01', '2026-02-27'), 2);
  assert.equal(daysLeft(null, '2026-02-27'), null);
});

test('pedido e resumo do plano em palavras', () => {
  const request = { kind: 'CHANGE', propertyName: 'Sede', data: { uf: 'MT', active: true } } as FarmRequest;
  assert.equal(requestText(request), 'Sede: voltar a usar, UF para MT');
  assert.equal(offSummary({}, []), 'Usa tudo');
  assert.equal(offSummary({ HEALTH: 'HIDE' }, [{ key: 'HEALTH', label: 'Sanidade', hint: '' }]), 'Não aparece: Sanidade');
});
