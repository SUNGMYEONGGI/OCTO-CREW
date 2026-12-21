const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.versions.electron) {
  require('tsx/cjs');
  require('./electron.ts');
} else {
  // Keep profile cleanup outside Electron, even if the window fails to load or hangs.
  const profile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'octocrew-electron-')));
  try {
    const run = spawnSync(require('electron'), [
      `--user-data-dir=${profile}`, '--use-mock-keychain', '--disable-background-networking', __filename,
    ], { env: { HOME: profile, PATH: '/usr/bin:/bin', TMPDIR: profile }, stdio: 'inherit', timeout: 30_000, killSignal: 'SIGKILL' });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 1;
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
