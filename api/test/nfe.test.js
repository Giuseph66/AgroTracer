const { test } = require('node:test');
const assert = require('node:assert/strict');

const { isXml, readInvoice } = require('../dist/documents/nfe.js');
const { nfe, key } = require('./helpers/nfe.js');

const read = (text) => readInvoice(Buffer.from(text));

test('lê a nota e não guarda documento de ninguém', () => {
  const invoice = read(nfe());
  assert.deepEqual(invoice, {
    kind: 'NFE', number: '1234', series: '1', accessKey: key({ number: 1234, series: 1 }), issuedOn: '2026-12-20',
    totalValue: 15000, headCount: 2, recipientName: 'Frigorífico & Cia', authorized: true,
  });
  assert.ok(!JSON.stringify(invoice).includes('98765432100'));
  assert.deepEqual(read(nfe({ prefix: 'n' })), invoice, 'prefixo no nome das partes');
  assert.deepEqual(read(`\uFEFF${nfe()}`), invoice, 'marca de texto no começo');
});

test('emitida por pessoa física: a chave tem o CPF dentro e fica de fora', () => {
  const invoice = read(nfe({ person: true, series: 920 }));
  assert.equal(invoice.accessKey, null);
  assert.ok(!JSON.stringify(invoice).includes('12345678909'));
});

test('cabeças: soma os itens, só de gado, e por peso não inventa', () => {
  const heads = (...items) => read(nfe({ items })).headCount;
  assert.equal(heads({ unit: 'CAB', count: '10.0000' }, { unit: 'cabeças', count: '5' }), 15);
  assert.equal(heads({ unit: 'UN', count: '3' }, { unit: 'SC', count: '2', ncm: '23099010' }), 3);
  assert.equal(heads({ unit: 'KG', count: '4500.5' }), null);
  assert.equal(heads({ unit: 'CAB', count: '3' }, { unit: '@', count: '20' }), null);
});

test('nota sem protocolo ou de teste não vale como autorizada', () => {
  assert.equal(read(nfe({ protocol: false })).authorized, false);
  assert.equal(read(nfe({ environment: '2' })).authorized, false);
});

test('XML malicioso, estragado ou de outra coisa é recusado', () => {
  const refuses = (text, pattern) => assert.throws(() => read(text), (error) => {
    assert.equal(error.getStatus(), 400);
    assert.match(error.message, pattern);
    return true;
  });
  refuses(`<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]>${nfe().slice(38)}`, /não é de nota/);
  refuses('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;">]><NFe>&b;</NFe>', /não é de nota/);
  refuses('<cteProc><CTe/></cteProc>', /não é de nota/);
  refuses('<html><body>oi</body></html>', /não é de nota/);
  refuses(nfe().slice(0, -30), /incompleto/);
  refuses(nfe().replace('</ide>', '</idx>'), /incompleto/);
  refuses('<a>'.repeat(5000), /incompleto/);
  refuses(nfe().replace('<nNF>1234<', '<nNF>1235<'), /não conferem/);
  refuses(nfe({ chave: `${key({ number: 1234, series: 1 }).slice(0, 43)}x` }), /não é de nota/);
  refuses(nfe().replace('UTF-8', 'UTF-16'), /formato/);
  assert.throws(() => readInvoice(Buffer.concat([Buffer.from('<NFe>'), Buffer.alloc(3 * 1024 * 1024, 32)])), /grande demais/);
});

test('texto acentuado em ISO-8859-1 sai certo', () => {
  const text = nfe({ recipient: 'São João' }).replace('UTF-8', 'ISO-8859-1');
  assert.equal(readInvoice(Buffer.from(text, 'latin1')).recipientName, 'São João');
});

test('só o que começa como XML é tratado como XML', () => {
  assert.ok(isXml(Buffer.from('\n <?xml version="1.0"?>')));
  assert.ok(!isXml(Buffer.from('%PDF-1.4')));
  assert.ok(!isXml(Buffer.from('< nada')));
});
