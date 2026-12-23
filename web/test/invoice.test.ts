import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  amount, emptyInvoice, emptyItem, fillFrom, keyProblem, money, shownKey, summaryXml, totals, validKey,
} from '../src/lib/invoice.ts';

const item = (quantity: string, price: string) => ({ ...emptyItem(), description: 'Gado', quantity, price });

test('número do jeito que se escreve; o que não dá para ler fica sem valor', () => {
  assert.equal(amount('1.234,56'), 1234.56);
  assert.equal(amount('1.200'), 1200);
  assert.equal(amount('12.5'), 12.5);
  assert.equal(amount('R$ 3.000,00'), 3000);
  assert.equal(amount(''), null);
  assert.equal(amount('a combinar'), null);
});

test('total só aparece quando todo item tem quantidade e preço; nunca zero', () => {
  const draft = { ...emptyInvoice(), items: [item('3', '0,10'), item('1', '')] };
  assert.deepEqual(totals(draft), { products: null, invoice: null });
  assert.deepEqual(totals(emptyInvoice()), { products: null, invoice: null });
  draft.items = [item('3', '0,10'), item('2', '2.500,00')];
  draft.totals = { ...draft.totals, freight: '100', discount: '0,30' };
  assert.deepEqual(totals(draft), { products: 500030, invoice: 510000 });
  assert.equal(money(510000), '5.100,00');
});

const KEY = '35260112345678000195550010000001231000001236';

test('chave só a digitada, com o dígito conferido', () => {
  const good = `${KEY.slice(0, 43)}${[...'0123456789'].find((d) => validKey(KEY.slice(0, 43) + d))}`;
  assert.equal(keyProblem(''), '');
  assert.equal(keyProblem(good.replace(/(.{4})/g, '$1 ')), '');
  assert.match(keyProblem('123'), /44 posições/);
  const wrong = good.slice(0, 43) + ((Number(good[43]) + 1) % 10);
  assert.match(keyProblem(wrong), /não confere/);
  assert.equal(shownKey({ ...emptyInvoice(), accessKey: wrong }), '');
  assert.equal(shownKey({ ...emptyInvoice(), accessKey: good }), good);
});

test('o XML avisa, é de homologação, escapa o texto e não se passa por NF-e', () => {
  const draft = emptyInvoice();
  draft.recipient.name = 'Boi & <Cia>';
  draft.items = [item('2', '')];
  const xml = summaryXml(draft);
  assert.match(xml, /SEM VALIDADE FISCAL/);
  assert.match(xml, /<tpAmb>2<\/tpAmb>/);
  assert.match(xml, /Boi &#38; &#60;Cia&#62;/);
  assert.doesNotMatch(xml, /<NFe|<infNFe|<nfeProc|Signature|protNFe|nProt|vNF|<nNF>/);
});

test('preencher pelo embarque não apaga o que foi escrito', () => {
  const first = emptyInvoice();
  first.recipient.name = 'Frigorífico A';
  first.items = [item('2', '')];
  const second = emptyInvoice();
  second.recipient.name = 'Frigorífico B';
  second.items = [item('5', '')];

  const started = fillFrom(emptyInvoice(), first);
  assert.equal(started.recipient.name, 'Frigorífico A');
  // Trocar de embarque troca o que veio dele.
  const swapped = fillFrom(started, second, first);
  assert.equal(swapped.recipient.name, 'Frigorífico B');
  assert.equal(swapped.items[0]!.quantity, '5');

  started.recipient.name = 'Escrito à mão';
  started.items = [item('2', '100')];
  const kept = fillFrom(started, second, first);
  assert.equal(kept.recipient.name, 'Escrito à mão');
  assert.equal(kept.items[0]!.price, '100');
});
