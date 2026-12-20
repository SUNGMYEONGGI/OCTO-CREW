import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

test('package locally without credentials and keep Developer ID signing when configured', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo signing '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'electron-builder'), [
    '#!/bin/sh', 'echo "$*"',
    'echo "${CSC_LINK-unset} ${APPLE_ID-unset} ${CSC_IDENTITY_AUTO_DISCOVERY-unset} ${CSC_NAME-unset} ${CSC_KEYCHAIN-unset}"',
  ].join('\n'), { mode: 0o700 });
  const run = (env: NodeJS.ProcessEnv) => execFileSync('/bin/sh', ['build/package-mac.sh'], {
    env: { PATH: root, CSC_LINK: '', APPLE_ID: '', ...env }, encoding: 'utf8',
  }).trim();
  const signed = '--mac --arm64 --publish never -c.mac.forceCodeSigning=true';
  const args = signed + ' -c.mac.updateManifest=false';
  assert.equal(run({ CSC_NAME: 'Demo-Name', CSC_KEYCHAIN: 'personal' }),
    args + ' -c.mac.sign=build/adhoc-sign.mjs -c.mac.notarize=false\nunset unset false unset unset');
  assert.equal(run({ CSC_LINK: 'cert' }), args + ' -c.mac.notarize=false\ncert unset true unset unset');
  assert.equal(run({ CSC_LINK: 'cert', APPLE_ID: 'id' }), args + '\ncert id true unset unset');
  for (const key of ['APPLE_API_KEY', 'APPLE_KEYCHAIN_PROFILE']) {
    assert.equal(run({ CSC_LINK: 'cert', [key]: 'test' }), args + '\ncert unset true unset unset');
  }
  for (const key of ['ELECTRON_BUILDER_UPDATE_SIGN_KEY', 'ELECTRON_BUILDER_UPDATE_SIGN_KEY_FILE']) {
    assert.equal(run({ CSC_LINK: 'cert', APPLE_ID: 'id', [key]: 'test' }), signed + '\ncert id true unset unset');
  }
});

test('only the main macOS app asks for Mail automation permission', () => {
  const { mac } = JSON.parse(fs.readFileSync('package.json', 'utf8')).build;
  const permission = 'com.apple.security.automation.apple-events';
  assert.match(mac.extendInfo.NSAppleEventsUsageDescription, /Mail/);
  assert.ok(fs.readFileSync(mac.sign.entitlements, 'utf8').includes(permission));
  assert.ok(!fs.readFileSync(mac.sign.entitlementsInherit, 'utf8').includes(permission));
});

function repo(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'octo release '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, 'app');
  const env = { HOME: root, PATH: root + ':/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture', '--allow-empty');
  const sha = git('rev-parse', 'HEAD');
  git('clone', '-q', '--no-tags', '.', 'app');
  const write = (file: string, data: string) => fs.writeFileSync(path.join(cwd, file), data);
  const manifest = (version: string, lock = version) => {
    write('package.json', JSON.stringify({ version }));
    write('package-lock.json', JSON.stringify({ version: lock, packages: { '': { version: lock } } }));
  };
  manifest('0.4.10');
  // Do not inherit GitHub credentials or execute the real CLI, even on a release runner.
  fs.writeFileSync(path.join(root, 'gh'), `#!/bin/sh
echo "$*" >> "$HOME/commands"
if [ "$1" = api ] && [ -e "$HOME/conflict" ]; then exit 1; fi
`, { mode: 0o700 });
  const commands = () => fs.existsSync(path.join(root, 'commands')) ? fs.readFileSync(path.join(root, 'commands'), 'utf8') : '';
  const run = (mode: 'check' | 'publish' = 'check') => spawnSync(process.execPath,
    ['-r', require.resolve('tsx/cjs'), path.resolve('scripts/release.ts'), mode], {
      cwd, encoding: 'utf8', env: { ...env, GITHUB_SHA: sha, GITHUB_REPOSITORY: 'owner/demo', VERSION: '0.4.10' },
    });
  return { git, manifest, run, sha, commands, write, cwd };
}

test('use the package version regardless of gaps, and reject remote tags even on rerun (#112)', (t) => {
  const { git, run, commands } = repo(t);
  git('tag', 'v0.4.9');
  git('tag', 'v0.4.10-rc.1');
  const check = run();
  assert.equal(check.status, 0, check.stderr);
  assert.equal(check.stdout.trim(), 'version=0.4.10');
  git('tag', 'v0.4.10');
  for (const result of [run(), run('publish')]) {
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /v0\.4\.10 already exists/);
  }
  assert.equal(commands(), '');
});

test('bad manifests, missing remotes and stale runs cannot become the latest release (#112)', (t) => {
  const { git, manifest, run, commands, cwd } = repo(t);
  manifest('0.4.10\nextra=oops');
  assert.match(run().stderr, /Invalid release version/);
  manifest('0.4.10', '0.4.9');
  assert.match(run().stderr, /package-lock.json/);
  manifest('0.4.10');
  git('tag', 'v0.4.11');
  assert.match(run().stderr, /newer tag v0\.4\.11/);
  git('-C', cwd, 'remote', 'set-url', 'origin', './missing');
  const offline = run();
  assert.notEqual(offline.status, 0);
  assert.equal(offline.stdout, '');
  assert.equal(commands(), '');
});

test('publish reserves the exact commit once, after checking assets and before uploading (#112)', (t) => {
  const { run, commands, sha, write, cwd } = repo(t);
  fs.mkdirSync(path.join(cwd, 'dist'));
  const zip = 'OCTO-CREW-0.4.10-arm64-mac.zip', dmg = 'OCTO-CREW-arm64.dmg';
  for (const file of [zip, dmg, zip + '.blockmap', dmg + '.blockmap']) write('dist/' + file, 'test');
  write('dist/latest-mac.yml', 'version: 0.4.9\n');
  assert.notEqual(run('publish').status, 0);
  assert.equal(commands(), '');
  write('dist/latest-mac.yml', 'version: 0.4.10\n');
  write('../conflict', 'tag created concurrently');
  assert.notEqual(run('publish').status, 0);
  assert.match(commands(), /^api .*POST .*owner\/demo\/git\/refs .*ref=refs\/tags\/v0\.4\.10 .*sha=/);
  assert.ok(commands().includes('sha=' + sha));
  assert.ok(!commands().includes('release create'));
  fs.unlinkSync(path.join(cwd, '../conflict'));
  const publish = run('publish');
  assert.equal(publish.status, 0, publish.stderr);
  assert.match(commands(), /release create v0\.4\.10 .*--verify-tag/);
  for (const asset of [zip, dmg, 'PixelBot-arm64.dmg', 'latest-mac.yml']) assert.ok(commands().includes(asset));
  for (const name of [dmg, 'PixelBot-arm64.dmg']) {
    assert.equal(fs.readFileSync(path.join(cwd, 'dist', name), 'utf8'), 'test');
    assert.match(fs.readFileSync(path.join(cwd, 'dist', name + '.sha256'), 'utf8'), /^[a-f0-9]{64}  /);
  }
});
