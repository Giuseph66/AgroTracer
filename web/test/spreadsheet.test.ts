import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';

import { column, inflate, isDateFormat, matchSeller, MAX_OPENED, numberText, parseCsv, readBook, serialDay, table, zipEntries } from '../src/lib/spreadsheet.ts';

/** Um zip de um arquivo só, montado byte a byte. */
function zip(name: string, content: Buffer, lie: { crc?: number } = {}) {
  const data = deflateRawSync(content);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(lie.crc ?? crc32(content), 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(name.length, 28);
  const head = Buffer.concat([local, Buffer.from(name), data]);
  const directory = Buffer.concat([central, Buffer.from(name)]);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(head.length, 16);
  return new Uint8Array(Buffer.concat([head, directory, end]));
}

test('zip: abre o que está inteiro e recusa o estragado ou grande demais', async () => {
  const bytes = zip('a.xml', Buffer.from('<a/>'));
  assert.equal(new TextDecoder().decode(await inflate(bytes, zipEntries(bytes).get('a.xml')!, MAX_OPENED)), '<a/>');
  assert.throws(() => zipEntries(bytes.subarray(0, bytes.length - 10)), /estragado/);
  const wrong = zip('a.xml', Buffer.from('<a/>'), { crc: 1 });
  await assert.rejects(inflate(wrong, zipEntries(wrong).get('a.xml')!, MAX_OPENED), /estragado/);
  // Comprimido fica minúsculo; o limite é do que sai.
  const bomb = zip('a.xml', Buffer.alloc(100_000));
  await assert.rejects(inflate(bomb, zipEntries(bomb).get('a.xml')!, 1000), /grande demais/);
});

test('datas em número de série, nos dois calendários do Excel', () => {
  assert.equal(serialDay(45292, false), '01/01/2024');
  assert.equal(serialDay(45292.75, false), '01/01/2024');
  assert.equal(serialDay(43830, true), '01/01/2024');
  assert.equal(serialDay(10, false), '');
  assert.ok(isDateFormat('dd/mm/yyyy'));
  assert.ok(isDateFormat('[$-416]d "de" mmmm'));
  assert.ok(!isDateFormat('#,##0.00'));
  assert.ok(!isDateFormat('0 "dias"'));
  assert.ok(!isDateFormat('[Red]0.00'));
});

test('número como a pessoa vê: zeros só quando o formato manda', () => {
  const plain = { id: 0, code: '' };
  assert.equal(numberText('9.82000000000001E+14', plain, false), '982000000000001');
  assert.equal(numberText('350.50000000000006', plain, false), '350.5');
  assert.equal(numberText('76000000000123', plain, false), '76000000000123');
  assert.equal(numberText('76000000000123', { id: 164, code: '000000000000000' }, false), '076000000000123');
  assert.equal(numberText('42', { id: 164, code: '00000' }, false), '00042');
  assert.equal(numberText('45292', { id: 14, code: '' }, false), '01/01/2024');
  assert.equal(column('A1'), 0);
  assert.equal(column('BC12'), 54);
});

test('CSV: separador, número da linha do Excel e aspas que não fecham', async () => {
  const book = await readBook(new Blob(['Brinco;Sexo\r\n\r\n"00 7";F\r\n;\r\n8;M\r\n']));
  assert.equal(book.excel, false);
  assert.deepEqual(book.tables[0]!.header, ['Brinco', 'Sexo']);
  assert.deepEqual(book.tables[0]!.lines, [{ line: 3, cells: ['00 7', 'F'] }, { line: 5, cells: ['8', 'M'] }]);
  assert.throws(() => parseCsv('Brinco\n"1\n2'), /não fechadas na linha 2/);
  assert.deepEqual(table('x', [{ line: 2, cells: ['Brinco', '', ''] }]).header, ['Brinco']);
});

test('recusa com mensagem clara', async () => {
  await assert.rejects(readBook(new Blob([])), /vazio/);
  await assert.rejects(readBook(new Blob([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])])), /antigo do Excel/);
  await assert.rejects(readBook(new Blob(['%PDF-1.4'])), /\.xlsx e CSV/);
  await assert.rejects(readBook(new Blob([new Uint8Array(9 * 1024 * 1024)])), /grande demais/);
  await assert.rejects(readBook(new Blob(['PK'])), /estragado/);
  await assert.rejects(readBook(new Blob(['Brinco;Sexo\n'])), /não tem linhas/);
});

test('vendedor: só grava quando o nome bate com um parceiro só', () => {
  const partners = [
    { id: 'a', name: 'Fazenda São João' },
    { id: 'b', name: 'Pecuária Boa Vista' },
    { id: 'c', name: 'Pecuaria  boa vista' },
  ];
  assert.deepEqual(matchSeller(' fazenda sao  joao ', partners), { id: 'a' });
  assert.match((matchSeller('Fazenda São', partners) as { problem: string }).problem, /não está nos parceiros/);
  assert.match((matchSeller('Pecuária Boa Vista', partners) as { problem: string }).problem, /mais de um parceiro/);
  assert.ok('problem' in matchSeller('Qualquer', []));
});
