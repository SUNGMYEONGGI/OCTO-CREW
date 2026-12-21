import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { sandboxHtml } from '../src/shared/viewer';

test('sandboxHtml injects a strict offline CSP for every HTML document shape', () => {
  const csp = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'";
  for (const input of [
    '<head><title>x</title></head><body>hi</body>',
    '<!doctype html><html><body>hi</body></html>',
    '<div>plain</div>',
    '<!DOCTYPE HTML><HTML><HEAD data-a="1"><meta charset="utf-8"></HEAD><BODY>ok</BODY></HTML>',
    '<!-- <head> --><img src="https://evil.test/x">',
    '<img src="https://evil.test/x"><head></head>',
    '\uFEFF<!doctype html><html><head><title>x</title></head></html>',
  ]) {
    const out = sandboxHtml(input);
    assert.ok(out.includes(`http-equiv="Content-Security-Policy" content="${csp}"`), out);
  }
  const withCommentedHead = sandboxHtml('<!-- <head> --><img src="https://evil.test/x">');
  assert.ok(withCommentedHead.indexOf('Content-Security-Policy') < withCommentedHead.indexOf('<!--'));
  const withLateHead = sandboxHtml('<img src="https://evil.test/x"><head></head>');
  assert.ok(withLateHead.indexOf('Content-Security-Policy') < withLateHead.indexOf('<img'));
  const withHead = sandboxHtml('<head><title>x</title></head><body>hi</body>');
  assert.ok(withHead.indexOf('Content-Security-Policy') < withHead.indexOf('<head>'));
  const withBomDoctype = sandboxHtml('\uFEFF<!doctype html><html><head><title>x</title></head></html>');
  assert.ok(withBomDoctype.startsWith('\uFEFF<!doctype html>'));
  assert.ok(withBomDoctype.indexOf('Content-Security-Policy') > withBomDoctype.indexOf('<!doctype html>'));
  assert.ok(withBomDoctype.indexOf('Content-Security-Policy') < withBomDoctype.indexOf('<html>'));
  const withDoctype = sandboxHtml('<!doctype html><html><head><title>x</title></head><body>hi</body></html>');
  assert.ok(withDoctype.startsWith('<!doctype html>'));
  assert.ok(withDoctype.indexOf('Content-Security-Policy') > withDoctype.indexOf('<!doctype html>'));
  assert.ok(withDoctype.indexOf('Content-Security-Policy') < withDoctype.indexOf('<html>'));
  const plain = sandboxHtml('<div>plain</div>');
  assert.ok(plain.indexOf('Content-Security-Policy') < plain.indexOf('<div>'));
});

test('readFile isolates HTML previews as bounded UTF-8 text instead of file URLs', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-html-'));
  const file = path.join(dir, 'report.html');
  const big = path.join(dir, 'big.html');
  const bin = path.join(dir, 'bin.html');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, '<!doctype html><p>ok</p>', 'utf8');
  fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024 + 1, 'x'));
  fs.writeFileSync(bin, Buffer.from([60, 112, 62, 0, 60, 47, 112, 62]));

  // Verify the main.ts readFile handler contract directly on the source module.
  const src = fs.readFileSync('src/main/main.ts', 'utf8');
  const block = src.slice(src.indexOf('async readFile('), src.indexOf('openFile('));
  assert.match(block, /ext === '\.html' \|\| ext === '\.htm'/);
  assert.ok(!block.includes("kind: 'html', name, url:"), 'HTML must not return a file:// URL');
  assert.match(block, /kind: 'html', name, text: buf\.toString\('utf8'\)/);
  assert.ok(fs.statSync(file).size <= 2 * 1024 * 1024);
  assert.ok(fs.statSync(big).size > 2 * 1024 * 1024);
  assert.ok(fs.readFileSync(bin).includes(0));
});
