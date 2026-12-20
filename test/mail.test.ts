import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readBounded } from '../src/main/files';
import { prepare, fields, open, script } from '../src/main/mail';

const draft = { to: 'recipient@example.org', subject: '보고서', body: 'first\n"quotes" & $(literal)\n한글' };

function folder(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo-mail-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const ws = path.join(root, 'bot');
  fs.mkdirSync(ws);
  return ws;
}

test('a reviewed attachment cannot be opened through a linked directory even with a matching file identity', { skip: process.platform !== 'darwin' }, async t => {
  const ws = fs.realpathSync.native(folder(t));
  const file = path.join(ws, 'report.txt');
  fs.writeFileSync(file, 'report');
  const expected = fs.statSync(file);
  fs.symlinkSync(ws, path.join(ws, 'alias'));
  assert.equal((await readBounded(file, 32, expected)).toString(), 'report');
  await assert.rejects(readBounded(path.join(ws, 'alias', 'report.txt'), 32, expected), { code: 'ELOOP' });
});

test('Mail validates headers, edited fields and workspace files before handing off', async t => {
  const ws = folder(t);
  const outside = path.join(ws, '..', 'private.txt');
  fs.writeFileSync(outside, 'other');
  fs.symlinkSync(outside, path.join(ws, 'link'));
  fs.symlinkSync('..', path.join(ws, 'out'));
  fs.linkSync(outside, path.join(ws, 'hard'));
  fs.writeFileSync(path.join(ws, 'large'), '1');
  fs.truncateSync(path.join(ws, 'large'), 20 * 1024 * 1024);
  fs.writeFileSync(path.join(ws, 'small'), '2');
  for (const change of [{ to: 'a@example.org,b@example.org' }, { subject: 'X\r\nBcc: other' }, { body: '\0' }, { bcc: 'another@example.org' }]) {
    assert.equal(fields.safeParse({ ...draft, ...change }).success, false);
    await assert.rejects(prepare(ws, { ...draft, ...change }));
  }
  for (const attachments of [['../private.txt'], ['link'], ['out/private.txt'], ['hard'], ['.'], ['missing'], ['small', 'small'],
    ['small', 'large'], ['a', 'b', 'c', 'd', 'e', 'f']]) {
    await assert.rejects(prepare(ws, { ...draft, attachments }));
  }
});

test('Mail receives only reviewed bytes and literal input. Staging is private and cleaned on success and failure', async t => {
  const ws = folder(t);
  const name = '한글 space "파일".txt';
  const file = path.join(ws, name);
  fs.writeFileSync(file, 'approved');
  const prepared = await prepare(ws, { ...draft, attachments: [name] });
  fs.writeFileSync(file, 'changed');
  let staged = '';
  const edited = { ...draft, to: 'edited@example.org' };
  const approved = { ...prepared, edited, signal: new AbortController().signal };
  const check = () => {};
  const message = { toRecipients: [] as unknown[], attachments: [] as string[], visible: false, subject: '', content: '' };
  const fake = async (input: string) => {
    const app = {
      OutgoingMessage: (init: { content: string; subject: string }) => ({ make: () => {
        Object.assign(message, init);
        return { content: { attachments: message.attachments }, toRecipients: message.toRecipients,
          set visible(v: boolean) { message.visible = v; } };
      } }),
      ToRecipient: (r: { address: string }) => r.address,
      Attachment: ({ fileName }: { fileName: string }) => fileName,
      activate() {},
    };
    runInNewContext(script, {
      $: { NSFileHandle: { fileHandleWithStandardInput: { readDataToEndOfFile: input } },
        NSString: { alloc: { initWithDataEncoding: (x: string) => x } } },
      ObjC: { import() {}, unwrap: (x: string) => x },
      Application: (id: string) => { assert.equal(id, 'com.apple.mail'); return app; }, Path: (x: string) => x,
    });
    staged = message.attachments[0];
    assert.equal(path.basename(staged), name);
    assert.equal(fs.statSync(staged).mode & 0o777, 0o600);
    assert.equal(fs.readFileSync(staged, 'utf8'), 'approved');
  };
  assert.doesNotMatch(script, /\bsend\b/);
  await open(approved, check, fake);
  assert.equal(message.visible, true);
  assert.deepEqual(message.toRecipients, [edited.to]);
  assert.equal(message.subject, draft.subject);
  assert.equal(message.content, draft.body);
  assert.ok(!fs.existsSync(path.dirname(staged)));
  await assert.rejects(open(approved, check, async input => {
    staged = JSON.parse(input).attachments[0];
    throw new Error('failure');
  }));
  assert.ok(!fs.existsSync(path.dirname(staged)));
  await assert.rejects(open(approved, () => { throw new Error('revoked'); }, assert.fail), /revoked/);
});
