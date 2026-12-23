const { test } = require('node:test');
const assert = require('node:assert/strict');
const { crc32, deflateSync } = require('node:zlib');

const { Canvas, encode, Pdf, widthOf, wrap } = require('../dist/shipments/pdf/writer.js');
const { addPdf } = require('../dist/shipments/pdf/merge.js');
const { addImage } = require('../dist/shipments/pdf/images.js');

/** PDF à mão: `objects` numerados a partir do 1, o primeiro é o catálogo. */
function handmade(objects, { trailer = '', extra = '' } = {}) {
  let text = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = text.length;
    text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')}`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${xref}\n%%EOF\n${extra}`;
  return Buffer.from(text, 'latin1');
}
const stream = (text, length = text.length) => `<< /Length ${length} >>\nstream\n${text}\nendstream`;
const simple = (page = '', catalog = '', options) => handmade([
  `<< /Type /Catalog /Pages 2 0 R ${catalog} >>`,
  '<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 200 300] /Resources << /Font << /F1 5 0 R >> >> >>',
  `<< /Type /Page /Parent 2 0 R /Contents 4 0 R ${page} >>`,
  stream('BT /F1 12 Tf 20 200 Td (Guia \\(1\\)) Tj ET'),
  '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
], options);

const joined = (...sources) => {
  const pdf = new Pdf();
  for (const source of sources) addPdf(pdf, source);
  return { pages: pdf.pageCount, text: pdf.build('teste').toString('latin1') };
};

/** Toda referência aponta para um objeto que existe, e a tabela aponta para o lugar certo. */
function sound(text) {
  const ids = new Set([...text.matchAll(/^(\d+) 0 obj$/gm)].map((found) => found[1]));
  for (const [, id] of text.matchAll(/(\d+) 0 R/g)) assert.ok(ids.has(id), `objeto ${id} não existe`);
  const at = Number(/startxref\n(\d+)/.exec(text)[1]);
  assert.ok(text.startsWith('xref', at));
  text.slice(at).split('\n').slice(3, 3 + ids.size).forEach((line, i) => {
    assert.ok(text.startsWith(`${i + 1} 0 obj`, Number(line.slice(0, 10))), `posição do objeto ${i + 1}`);
  });
}

test('junta páginas de vários PDFs, com o que a página herda da pasta de cima', () => {
  const { pages, text } = joined(simple(), simple());
  assert.equal(pages, 2);
  assert.equal(text.match(/\/BaseFont \/Courier/g).length, 2);
  assert.equal(text.match(/\/MediaBox \[0 0 200 300\]/g).length, 2);
  assert.ok(text.includes('(Guia \\(1\\)) Tj'));
  sound(text);
});

test('PDF alterado depois de pronto: vale o objeto mais novo', () => {
  const first = simple().toString('latin1');
  const old = Number(/startxref\n(\d+)/.exec(first)[1]);
  const at = first.length;
  const body = `4 0 obj\n${stream('BT (Nova) Tj ET')}\nendobj\n`;
  const text = `${first}${body}xref\n4 1\n${String(at).padStart(10, '0')} 00000 n \ntrailer\n<< /Size 6 /Root 1 0 R /Prev ${old} >>\nstartxref\n${at + body.length}\n%%EOF`;
  const result = joined(Buffer.from(text, 'latin1'));
  assert.ok(result.text.includes('(Nova)'));
  assert.ok(!result.text.includes('Guia'));
});

test('na dúvida recusa, com o motivo', () => {
  const refuses = (bytes, pattern) => assert.throws(() => joined(bytes), pattern);
  refuses(simple('', '', { trailer: '/Encrypt 9 0 R' }), /senha/);
  refuses(simple('/Annots [<< /Type /Annot /Subtype /Widget >>]'), /assinatura/);
  refuses(simple('', '/OCProperties << >>'), /formato/);
  refuses(simple('/Contents 9 0 R'), /formato/);
  refuses(Buffer.from('%PDF-1.5\nnada'), /formato/);
  const cut = simple().toString('latin1');
  refuses(Buffer.from(cut.replace(/\/Length \d+/, '/Length 5'), 'latin1'), /formato/);
  refuses(Buffer.from(cut.replace(/^4 0 obj/m, '7 0 obj'), 'latin1'), /formato/);
  // laço na árvore de páginas
  refuses(handmade(['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [2 0 R] /Count 1 >>']), /formato/);
  refuses(Buffer.from(`%PDF-1.4\n1 0 obj\n${'['.repeat(500)}\nendobj\nxref\n0 2\n0000000000 65535 f \n0000000009 00000 n \ntrailer\n<< /Root 1 0 R >>\nstartxref\n${9 + 8 + 501 + 7}\n`), /formato/);
  assert.equal(joined(simple('/Annots [<< /Type /Annot /Subtype /Link >>]')).pages, 1, 'endereço de site não impede');
});

test('recusa no meio não deixa sobra no arquivo', async () => {
  const pdf = new Pdf();
  const bad = simple('/Resources << /Font << /F1 8 0 R >> >>');
  const before = pdf.build('a').length;
  await assert.rejects(pdf.attempt(() => addPdf(new Pdf(), bad)));
  await assert.rejects(pdf.attempt(() => addPdf(pdf, bad)));
  assert.equal(pdf.pageCount, 0);
  assert.ok(pdf.build('a').length <= before + 100);
});

function png({ width = 2, height = 2, color = 2, interlace = 0, rows }) {
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, color, 0, 0, interlace], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

test('foto e imagem viram página; formato estranho é recusado', async () => {
  const pdf = new Pdf();
  await addImage(pdf, 'image/png', png({ rows: [0, 1, 2, 3, 4, 5, 6, 0, 1, 2, 3, 4, 5, 6] }));
  await addImage(pdf, 'image/png', png({ color: 6, rows: [1, 255, 0, 0, 0, 0, 0, 0, 255, 2, 0, 0, 0, 0, 0, 0, 0, 0] }));
  // SOF0 de 100x50 com três cores, foto tirada deitada (EXIF 6)
  const jpeg = Buffer.from('ffd8ffe10022457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000'
    + 'ffc00011080032006403012200021101031101' + 'ffd9', 'hex');
  await addImage(pdf, 'image/jpeg', jpeg);
  assert.equal(pdf.pageCount, 3);
  const text = pdf.build('fotos').toString('latin1');
  assert.ok(text.includes('/Width 100 /Height 50'));
  assert.ok(text.includes('0 -1 1 0 0 1 cm'), 'foto deitada é posta em pé');
  sound(text);
  await assert.rejects(addImage(pdf, 'image/png', png({ interlace: 1, rows: [0] })), /camadas/);
  await assert.rejects(addImage(pdf, 'image/png', png({ width: 60000, height: 60000, rows: [0] })), /grande/);
  await assert.rejects(addImage(pdf, 'image/webp', Buffer.from('RIFF')), /não entra/);
  await assert.rejects(addImage(pdf, 'image/jpeg', Buffer.from('ffd8ff00', 'hex')), /estragada/);
});

test('texto: acento fica, parêntese não quebra e linha comprida desce', () => {
  assert.equal(encode('ação → “ok” 🐂'), 'ação > \x93ok\x94 ?');
  const lines = wrap('Fazenda Santa Rita do Araguaia', 80, 12);
  assert.ok(lines.length > 1 && lines.every((line) => widthOf(line, 12) <= 80));
  assert.equal(wrap('a'.repeat(100), 50, 12).join(''), 'a'.repeat(100));
  const page = new Canvas();
  page.text(10, 10, 'Lote (A)');
  assert.ok(page.toString().includes('(Lote \\(A\\))'));
});

test('logotipo: só PNG ou JPG que o PDF aceita, e vai na capa da pasta', async () => {
  require('reflect-metadata');
  const { logoType } = require('../dist/organization/logo.js');
  const { buildFolder } = require('../dist/shipments/folder-pdf.js');
  const { png } = require('./helpers/png.js');

  assert.equal(await logoType(png()), 'image/png');
  await assert.rejects(logoType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')), /PNG ou JPG/);
  await assert.rejects(logoType(png(4, 4, 1)), /entrelaçado/);
  await assert.rejects(logoType(png(2000, 1)), /1600/);
  await assert.rejects(logoType(png().subarray(0, 12)), /estragada|não deu/);

  const shipment = { originName: 'Fazenda A', destinationName: 'Fazenda B', animals: [], steps: [], purpose: null };
  const brand = { name: 'Agro Boa Vista', mime: 'image/png', content: png() };
  const { pdf } = await buildFolder(shipment, { timeZone: 'America/Sao_Paulo' }, [], brand);
  const text = pdf.toString('latin1');
  assert.match(text, /\/XObject << \/Logo \d+ 0 R >>/);
  assert.ok(text.includes('stream') && text.includes('Agro Boa Vista'));
});
