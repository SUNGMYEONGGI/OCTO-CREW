import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { addDocument, readDocument, excerpt } from '../src/main/knowledge';
import { defaultState } from '../src/main/store';
import { sheetRows } from '../src/main/xlsx';

function fixtures(t: TestContext) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-doc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return (name: string, data?: string | Buffer) => {
    const file = path.join(dir, name);
    if (data !== undefined) fs.writeFileSync(file, data);
    return file;
  };
}

test('knowledge extracts text, limits excerpts and rejects invalid files without storing their paths', async t => {
  const file = fixtures(t);
  const text = '🐙'.repeat(5000) + 'Needle' + '한'.repeat(8000);
  const doc = await readDocument(file('scope.MD', text));
  assert.equal(doc.name, 'scope.MD');
  assert.equal(doc.bytes, Buffer.byteLength(text));
  assert.equal(doc.text, text);
  assert.doesNotMatch(JSON.stringify(doc), /octo-doc-/);
  assert.equal(excerpt(text), text.slice(0, 4000));
  const found = excerpt(text, ' nEEdle ');
  assert.match(found, /Needle/);
  assert.ok(found.length <= 4000 && !/[\ud800-\udfff]/u.test(found));
  assert.throws(() => excerpt(text, 'missing'), /찾/);
  assert.equal((await readDocument(file('plain.txt', '\ufeffhello\r\n'))).text, 'hello');
  fs.symlinkSync(file('plain.txt'), file('pointer.txt'));
  for (const item of [file('pointer.txt'), file('blank.txt', '  '), file('binary.txt', Buffer.from([0, 255])),
    file('unknown.js', 'hi'), file('bad.pdf', 'bad'), file('bad.xlsx', 'bad')]) await assert.rejects(readDocument(item));
  await assert.rejects(readDocument(file('huge.txt', Buffer.alloc(8 * 1024 * 1024 + 1))), /8/);
  await assert.rejects(readDocument(file('limit.txt', 'x'.repeat(2 * 1024 * 1024 + 1))), /2/);
});

test('knowledge rejects duplicate names, excess document count and combined UTF-8 bytes atomically', async t => {
  const file = fixtures(t);
  const bot = defaultState().bots[0];
  addDocument(bot, await readDocument(file('Hello.txt', 'abc')));
  assert.throws(() => addDocument(bot, { name: 'hello.TXT', text: 'changed', bytes: 7 }), /이름/);
  const text = '가'.repeat(699050);
  assert.throws(() => addDocument(bot, { name: 'large.txt', text, bytes: Buffer.byteLength(text) }), /2/);
  for (let i = 1; i < 20; i++) addDocument(bot, { name: i + '.txt', text: 'x', bytes: 1 });
  assert.throws(() => addDocument(bot, { name: 'extra.txt', text: 'x', bytes: 1 }), /20/);
  assert.equal(bot.knowledge?.length, 20);
  assert.equal(bot.knowledge[0].text, 'abc');
});

test('knowledge reads a local DOCX, text PDF and XLSX, refusing oversized spreadsheet expansion', { skip: process.platform !== 'darwin' }, async t => {
  const file = fixtures(t);
  const input = file('input.txt', '지식 점검');
  execFileSync('/usr/bin/textutil', ['-convert', 'docx', input]);
  assert.match((await readDocument(file('input.docx'))).text, /지식 점검/);

  const stream = 'BT /F1 14 Tf 15 25 Td (Reference sheet) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream'];
  let pdf = '%PDF-1.4\n';
  let xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((body, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
  });
  pdf += xref + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
  assert.match((await readDocument(file('reference.pdf', pdf))).text, /Reference sheet/);

  fs.mkdirSync(file('xl/_rels'), { recursive: true });
  file('xl/workbook.xml', '<sheet name="Table" r:id="r1"/>');
  file('xl/_rels/workbook.xml.rels', '<Relationship Id="r1" Target="data.xml"/>');
  file('xl/data.xml', '<row><c t="inlineStr"><is><t>Octo</t></is></c><c><v>13</v></c></row>');
  execFileSync('/usr/bin/zip', ['-qr', 'test.xlsx', 'xl'], { cwd: path.dirname(input) });
  assert.match((await readDocument(file('test.xlsx'))).text, /Table[\s\S]*Octo\t13/);
  assert.throws(() => sheetRows('<row><c r="XFE1"><v>1</v></c></row>', []), /열/);
  assert.throws(() => sheetRows('<row>' + '<c t="s"><v>0</v></c>'.repeat(30) + '</row>', ['x'.repeat(1_000_000)]), /크/);
});

test('knowledge rejects incomplete spreadsheets instead of dropping a header or a declared sheet', { skip: process.platform !== 'darwin' }, async t => {
  const file = fixtures(t);
  fs.mkdirSync(file('xl/_rels'), { recursive: true });
  file('xl/_rels/workbook.xml.rels', '<Relationship Id="r1" Target="data.xml"/>');
  for (const missing of ['shared string', 'sheet mapping']) {
    file('xl/workbook.xml', '<sheet name="Table" r:id="r1"/>' + (missing === 'sheet mapping' ? '<sheet name="Lost" r:id="r2"/>' : ''));
    file('xl/data.xml', '<row>' + (missing === 'shared string' ? '<c t="s"><v>4</v></c>' : '') + '<c><v>13</v></c></row>');
    const book = missing + '.xlsx';
    execFileSync('/usr/bin/zip', ['-qr', book, 'xl'], { cwd: path.dirname(file(book)) });
    await assert.rejects(readDocument(file(book)), /본문/, missing);
  }
});
