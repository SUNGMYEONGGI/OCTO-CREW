import assert from 'node:assert/strict';
import { once } from 'node:events';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { app, BrowserWindow, ipcMain } from 'electron';
import * as store from '../src/main/store';
import type { Broadcast, State } from '../src/shared/types';

function snapshot(state: State): Broadcast {
  return {
    ...state, routineInfo: {}, mcpStatus: {}, models: [], appUpdate: null,
    runtime: { pending: [], running: [], active: {}, started: {}, history: [] },
    secretNames: [], legacySecrets: null, oauthConnected: [], hasGoogleClient: false,
    providerKeys: [], claude: null, chatgpt: null, oauthRedirect: '', oauthRelay: '',
  };
}

async function smoke() {
  const out = path.resolve(__dirname, '../out');
  assert.equal(app.getPath('userData'), process.env.HOME, 'Expected an isolated Electron profile');
  const file = path.join(app.getPath('userData'), 'smoke-state.json');
  const initial = store.defaultState();
  initial.settings.onboarded = true;
  initial.bots[0].name = 'Demo';
  store.save(file, initial);

  const win = new BrowserWindow({
    show: false, width: 1440, height: 960,
    webPreferences: { preload: path.join(out, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  const page = win.webContents;
  const errors: string[] = [];
  page.on('console-message', (e) => { if (e.level === 'error') errors.push(e.message); });
  page.session.webRequest.onBeforeRequest(({ url }, done) => {
    const cancel = !/^(file|data|blob):/.test(url);
    if (cancel) errors.push(`Blocked external request: ${url}`);
    done({ cancel });
  });

  // The production main process probes local provider accounts on launch.
  ipcMain.handle('init', () => {
    page.send('state', snapshot(store.load(file)));
    return true;
  });
  ipcMain.handle('act', (_event, name, id, patch) => {
    if (name === 'getUsage') return { available: false, chatgpt: null };
    assert.equal(name, 'updateBot');
    assert.equal(id, initial.bots[0].id);
    assert.deepEqual(patch, { name: 'Orbit' });
    const state = store.load(file);
    state.bots[0].name = patch.name;
    store.save(file, state);
    page.send('state', snapshot(state));
  });

  async function expectBot(name: string) {
    const deadline = Date.now() + 5_000;
    let actual;
    do {
      actual = await page.executeJavaScript(`(() => {
        const row = document.querySelector('#sidebar .conv.active .name');
        const input = document.querySelector('#panel .name-input');
        return [row?.checkVisibility() && row.innerText, input?.checkVisibility() && input.value];
      })()`);
      assert.deepEqual(errors, []);
      if (actual[0] === name && actual[1] === name) return;
      await delay(25);
    } while (Date.now() < deadline);
    assert.deepEqual(actual, [name, name], 'Expected the bot name in the sidebar and detail panel');
  }

  await win.loadFile(path.join(out, 'renderer/index.html'));
  await expectBot('Demo');
  await page.executeJavaScript(`(() => {
    const input = document.querySelector('#panel .name-input');
    input.focus();
    input.value = '  Orbit  ';
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.blur();
  })()`);
  await expectBot('Orbit');
  const loaded = once(page, 'did-finish-load');
  win.reload();
  await loaded;
  await expectBot('Orbit');
  console.log('Electron passed: initial render, bot rename and reload');
}

app.whenReady().then(smoke).then(() => app.exit(0), (err) => {
  console.error(err);
  app.exit(1);
});
