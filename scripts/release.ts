import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { newer } from '../src/main/update';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const stable = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/;
if (typeof version !== 'string' || !stable.test(version)) throw new Error('Invalid release version in package.json');
if (lock.version !== version || lock.packages?.['']?.version !== version) {
  throw new Error('Update package-lock.json to match package.json before releasing');
}

// The checkout can be shallow. Query the remote and let lookup errors stop the run.
const tag = 'v' + version;
const refs = execFileSync('git', ['ls-remote', '--refs', '--tags', 'origin', 'refs/tags/v*'], { encoding: 'utf8' });
const tags = refs.split('\n').map((line) => line.split('\trefs/tags/')[1]).filter(Boolean);
if (tags.includes(tag)) throw new Error(`${tag} already exists. Check the existing release before retrying.`);
const later = tags.find((t) => stable.test(t.slice(1)) && newer(t, version));
if (later) throw new Error(`Refusing to mark ${tag} latest after newer tag ${later}`);

if (process.argv[2] === 'check') {
  console.log('version=' + version);
} else if (process.argv[2] === 'publish') {
  const { GITHUB_SHA, GITHUB_REPOSITORY, VERSION } = process.env;
  if (!GITHUB_REPOSITORY || !GITHUB_SHA || GITHUB_SHA !== execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()) {
    throw new Error('Release must target the checked-out workflow commit');
  }
  if (VERSION !== version) throw new Error('Package version changed during the build');

  process.chdir('dist');
  const dmg = 'OCTO-CREW-arm64.dmg', alias = 'PixelBot-arm64.dmg';
  const zip = `OCTO-CREW-${version}-arm64-mac.zip`;
  const assets = [dmg, zip, dmg + '.blockmap', zip + '.blockmap', 'latest-mac.yml'];
  for (const file of assets) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size) throw new Error('Invalid release asset: ' + file);
  }
  if (!fs.readFileSync('latest-mac.yml', 'utf8').split(/\r?\n/).includes('version: ' + version)) {
    throw new Error('latest-mac.yml does not match package.json');
  }
  // Preserve the download name used by installers from before the rename.
  fs.copyFileSync(dmg, alias);
  const digest = execFileSync('shasum', ['-a', '256', dmg], { encoding: 'utf8' }).split(' ')[0];
  for (const file of [dmg, alias]) fs.writeFileSync(file + '.sha256', `${digest}  ${file}\n`);

  // Create, never update. A tag created after our check must also stop publication.
  execFileSync('gh', ['api', '--method', 'POST', `repos/${GITHUB_REPOSITORY}/git/refs`, '--silent',
    '-f', 'ref=refs/tags/' + tag, '-f', 'sha=' + GITHUB_SHA], { stdio: 'inherit' });
  execFileSync('gh', ['release', 'create', tag, ...assets, alias, dmg + '.sha256', alias + '.sha256',
    '--repo', GITHUB_REPOSITORY, '--verify-tag', '--title', 'OCTO CREW ' + version, '--generate-notes', '--latest'], { stdio: 'inherit' });
} else {
  throw new Error('Expected check or publish');
}
