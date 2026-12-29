import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseVersion, isNewerVersion, createUpdater, DEFAULT_UPDATE_FEED } from '../lib/updates.js';

test('semver ordering: only a strictly newer version counts', () => {
  assert.equal(parseVersion('v1.2.3-rc.1').prerelease, 'rc.1');
  assert.equal(parseVersion('nope'), null);
  assert.equal(isNewerVersion('0.4.0', '0.3.0'), true);
  assert.equal(isNewerVersion('0.4.0', '0.4.0'), false);
  assert.equal(isNewerVersion('0.3.9', '0.3.0'), true);
  assert.equal(isNewerVersion('1.0.0', '0.9.9'), true);
  assert.equal(isNewerVersion('0.4.0', '0.4.0-rc.1'), true, 'release outranks its prerelease');
  assert.equal(isNewerVersion('0.4.0-rc.1', '0.4.0'), false);
  assert.equal(isNewerVersion('0.4.0-rc.10', '0.4.0-rc.9'), true, 'numeric prerelease parts compare numerically');
  assert.equal(isNewerVersion('garbage', '0.3.0'), false);
  assert.equal(isNewerVersion('9.9.9', 'garbage'), false);
});

test('the updater reports a newer remote version and survives failures', async () => {
  const calls = [];
  const fetchOk = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ name: 'dsh-desk-kid', version: '9.9.9' }) };
  };
  const u = createUpdater({ currentVersion: '0.4.0', fetchImpl: fetchOk });
  assert.deepEqual(u.info(), { current: '0.4.0', latest: '', hasUpdate: false, checkedAt: 0, error: '' });
  const info = await u.check();
  assert.equal(info.latest, '9.9.9');
  assert.equal(info.hasUpdate, true);
  assert.equal(info.current, '0.4.0');
  assert.ok(info.checkedAt > 0);
  assert.equal(info.error, '');
  assert.equal(calls[0].url, DEFAULT_UPDATE_FEED);
  assert.equal(calls[0].init.headers['user-agent'], 'dsh-desk-kid-updater');

  const same = createUpdater({ currentVersion: '9.9.9', fetchImpl: fetchOk });
  assert.equal((await same.check()).hasUpdate, false);

  // network failure is captured, never thrown, and logs one warning
  const logged = [];
  const fail = createUpdater({ currentVersion: '0.4.0', fetchImpl: async () => { throw new Error('ENOTFOUND'); }, log: (...a) => logged.push(a.join(' ')) });
  const bad = await fail.check();
  assert.equal(bad.hasUpdate, false);
  assert.match(bad.error, /ENOTFOUND/);
  assert.equal(logged.length, 1);

  // non-200 / malformed body
  const http500 = createUpdater({ currentVersion: '0.4.0', fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.match((await http500.check()).error, /http-500/);
  const junk = createUpdater({ currentVersion: '0.4.0', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ version: 'not-a-version' }) }) });
  assert.match((await junk.check()).error, /bad-version/);

  // disabled → never touches the network
  let hit = 0;
  const off = createUpdater({ currentVersion: '0.4.0', enabled: false, fetchImpl: async () => { hit++; return { ok: true, status: 200, json: async () => ({ version: '99.0.0' }) }; } });
  await off.check();
  assert.equal(hit, 0);
  assert.equal(off.info().hasUpdate, false);
});

test('the host wires the boot check and the settings notice', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../lib/config.js', import.meta.url), 'utf8');
  assert.match(index, /import \{[^}]*createUpdater[^}]*\} from '\.\/lib\/updates\.js';/);
  assert.match(index, /const updater = createUpdater\(\{/);
  assert.match(index, /currentVersion: packageVersion/);
  assert.match(index, /feedUrl: process\.env\.DSH_DESK_KID_UPDATE_FEED \|\| undefined/);
  assert.match(index, /async function checkForUpdates\(\)/);
  assert.match(index, /setTimeout\(\(\) => \{ void checkForUpdates\(\); \}, delay\)\.unref\?\.\(\);/);
  assert.match(index, /update: updater\.info\(\)/);
  assert.match(index, /version: packageVersion/);
  assert.match(index, /有新版本 v\$\{info\.latest\} 啦/);
  assert.match(config, /updateCheckEnabled: true/);
  assert.match(client, /data\.update && typeof data\.update === 'object'/);
  assert.match(client, /updateInfo\.hasUpdate/);
  assert.match(client, /发现新版本/);
  assert.match(client, /updateCard/);
});
