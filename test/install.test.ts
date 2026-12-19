import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

test('a failed copy, cancelled quit or failed swap leaves both installed apps intact (#91)', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo install '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // Exercise only the local swap. Never download, quit or launch an app in this test.
  const swap = fs.readFileSync('site/install.sh', 'utf8').match(/^install_app\(\) \(\n[\s\S]*?^\)$/m)?.[0];
  assert.ok(swap && !swap.includes('/Applications'));
  for (const app of ['Applications/PixelBot.app', 'Applications/OCTO CREW.app', 'OCTO CREW.app']) {
    fs.mkdirSync(path.join(root, app), { recursive: true });
    fs.writeFileSync(path.join(root, app, 'version'), app.includes('/') ? 'old' : 'new');
  }
  for (const fail of ['copy', 'cancel', 'running', 'replace', 'none']) {
    const result: SpawnSyncReturns<string> = spawnSync('/bin/sh', ['-c', `
      set -eu
      sleep() { :; }
      pgrep() { [ "$2" = "OCTO CREW" ] && { [ "$FAIL" = cancel ] || [ "$FAIL" = running ]; }; }
      osascript() { [ "$FAIL" != cancel ]; }
      xattr() { :; }
      ditto() { [ "$FAIL" != copy ] && cp -R "$1" "$2"; }
      mv() {
        if [ "$FAIL" = replace ] && [ -f "$1/version" ] && [ "$(cat "$1/version")" = new ]; then return 1; fi
        command mv "$@"
      }
      ${swap}
      install_app "OCTO CREW.app" Applications
    `], { cwd: root, env: { PATH: '/usr/bin:/bin', FAIL: fail }, encoding: 'utf8' });
    const ok = fail === 'none';
    assert.equal(result.status === 0, ok, result.stderr);
    assert.equal(fs.readFileSync(path.join(root, 'Applications/OCTO CREW.app/version'), 'utf8'), ok ? 'new' : 'old');
    assert.deepEqual(fs.readdirSync(path.join(root, 'Applications')).sort(), ok ? ['OCTO CREW.app'] : ['OCTO CREW.app', 'PixelBot.app']);
  }
});
