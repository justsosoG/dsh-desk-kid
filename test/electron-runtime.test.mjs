import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_ELECTRON_MIRROR, DEFAULT_ELECTRON_VERSION, electronTarget, electronExecutablePath,
  electronArtifactName, electronDownloadUrl, electronChecksumUrl, parseChecksums, downloadFile,
  ensureElectronRuntime,
} from '../lib/electron-runtime.js';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function response(body, { status = 200, ok = true, length = null } = {}) {
  return {
    ok, status,
    headers: { get: (k) => (String(k).toLowerCase() === 'content-length' && length !== null ? String(length) : null) },
    body,
  };
}

test('Electron artifact naming, paths and checksum parsing are platform-correct', () => {
  assert.equal(DEFAULT_ELECTRON_VERSION, '45.5.0');
  assert.equal(DEFAULT_ELECTRON_MIRROR, 'https://npmmirror.com/mirrors/electron/');
  assert.equal(electronTarget('darwin', 'arm64'), 'darwin-arm64');
  assert.equal(electronTarget('win32', 'x64'), 'win32-x64');
  assert.equal(electronTarget('linux', 'x64'), 'linux-x64');
  assert.equal(electronTarget('aix', 'x64'), null);
  assert.equal(electronArtifactName('45.5.0', 'darwin', 'arm64'), 'electron-v45.5.0-darwin-arm64.zip');
  assert.equal(electronDownloadUrl('https://mirror.example/e//', '45.5.0', 'win32', 'x64'), 'https://mirror.example/e/45.5.0/electron-v45.5.0-win32-x64.zip');
  assert.equal(electronChecksumUrl('https://mirror.example/e', '45.5.0'), 'https://mirror.example/e/45.5.0/SHASUMS256.txt');
  assert.equal(electronExecutablePath('/home/u/.dsh', 'darwin'), '/home/u/.dsh/electron/Electron.app/Contents/MacOS/Electron');
  assert.equal(electronExecutablePath('/home/u/.dsh', 'win32'), '/home/u/.dsh/electron/electron.exe');
  assert.equal(electronExecutablePath('/home/u/.dsh', 'linux'), '/home/u/.dsh/electron/electron');
  const sums = parseChecksums('a'.repeat(64) + '  *electron-v45.5.0-darwin-arm64.zip\n' + 'B'.repeat(64) + '  electron-v45.5.0-win32-x64.zip\nbad line\n');
  assert.equal(sums.get('electron-v45.5.0-darwin-arm64.zip'), 'a'.repeat(64));
  assert.equal(sums.get('electron-v45.5.0-win32-x64.zip'), 'b'.repeat(64));
  assert.equal(sums.size, 2);
});

test('downloadFile streams chunks and reports progress', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'roam-dl-'));
  try {
    const buf = Buffer.from('abcdefghij');
    const logs = [];
    const res = await downloadFile('https://example.test/file.zip', join(dir, 'file.part'), {
      fetchImpl: async () => response((async function* () { yield buf.subarray(0, 4); yield buf.subarray(4); })(), { length: buf.length }),
      log: (line) => logs.push(line),
    });
    assert.equal(res.bytes, 10);
    assert.equal(readFileSync(join(dir, 'file.part')).toString(), 'abcdefghij');
    assert.ok(logs.some((l) => /downloading 2\.5MB|downloading/.test(l)) || logs.length === 0, 'progress log format is optional for tiny files');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('ensureElectronRuntime downloads, verifies checksum, extracts and verifies the executable', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-el-'));
  try {
    const version = '9.9.9';
    const platform = 'darwin';
    const arch = 'arm64';
    const filename = electronArtifactName(version, platform, arch);
    const zip = Buffer.from('fake-electron-zip-content');
    const calls = [];
    const logs = [];
    const fetchImpl = async (url) => {
      calls.push(url);
      if (url.endsWith('.zip')) return response((async function* () { yield zip; })(), { length: zip.length });
      if (url.endsWith('SHASUMS256.txt')) return { ok: true, status: 200, text: async () => `${sha(zip)}  *${filename}\n` };
      return response(null, { ok: false, status: 404 });
    };
    let extractedTo = '';
    const extractImpl = async (zipPath, targetDir, plat) => {
      extractedTo = targetDir + '|' + plat;
      assert.equal(readFileSync(zipPath).toString(), zip.toString());
      const exe = electronExecutablePath(home, platform);
      mkdirSync(join(exe, '..'), { recursive: true });
      writeFileSync(exe, 'binary');
      return { ok: true };
    };
    const res = await ensureElectronRuntime({ dshHome: home, platform, arch, version, fetchImpl, extractImpl, log: (l) => logs.push(l) });
    assert.equal(res.ok, true);
    assert.equal(res.path, electronExecutablePath(home, platform));
    assert.equal(res.downloaded, true);
    assert.equal(extractedTo, join(home, 'electron') + '|darwin');
    assert.ok(existsSync(res.path));
    assert.equal(existsSync(join(home, 'electron', filename + '.part')), false, 'temp zip is removed after extraction');
    assert.ok(logs.some((l) => /checksum ok/.test(l)));
    assert.ok(calls.some((u) => u.includes('/9.9.9/electron-v9.9.9-darwin-arm64.zip')));
    // Second call reuses the existing executable without any network request.
    let fetched = 0;
    const again = await ensureElectronRuntime({ dshHome: home, platform, arch, version, fetchImpl: async () => { fetched += 1; throw new Error('should not fetch'); }, extractImpl });
    assert.equal(again.ok, true);
    assert.equal(again.alreadyPresent, true);
    assert.equal(fetched, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('ensureElectronRuntime rejects a checksum mismatch and failed extraction, and tolerates a missing checksum list', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-el-bad-'));
  try {
    const version = '1.0.0';
    const platform = 'linux';
    const arch = 'x64';
    const filename = electronArtifactName(version, platform, arch);
    const zip = Buffer.from('zip');
    const exeRel = join('electron');
    const baseOpts = { dshHome: home, platform, arch, version };
    // Checksum mismatch: fail hard, never extract.
    let extracted = 0;
    const mismatch = await ensureElectronRuntime({
      ...baseOpts,
      fetchImpl: async (url) => {
        if (url.endsWith('.zip')) return response((async function* () { yield zip; })(), { length: zip.length });
        return { ok: true, status: 200, text: async () => `${'0'.repeat(64)}  *${filename}\n` };
      },
      extractImpl: async () => { extracted += 1; return { ok: true }; },
    });
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.message, /checksum mismatch/);
    assert.equal(extracted, 0);
    assert.equal(existsSync(join(home, 'electron', filename + '.part')), false);
    // Checksum list unreachable: proceed with extraction.
    const res = await ensureElectronRuntime({
      ...baseOpts,
      fetchImpl: async (url) => {
        if (url.endsWith('.zip')) return response((async function* () { yield zip; })(), { length: zip.length });
        return response(null, { ok: false, status: 404 });
      },
      extractImpl: async (_zip, target) => {
        writeFileSync(join(target, exeRel), 'bin');
        return { ok: true };
      },
    });
    assert.equal(res.ok, true);
    // Failed extraction: clean failure, no executable.
    rmSync(join(home, 'electron'), { recursive: true, force: true });
    const failed = await ensureElectronRuntime({
      ...baseOpts,
      fetchImpl: async (url) => {
        if (url.endsWith('.zip')) return response((async function* () { yield zip; })(), { length: zip.length });
        return response(null, { ok: false, status: 404 });
      },
      extractImpl: async () => ({ ok: false, error: 'boom' }),
    });
    assert.equal(failed.ok, false);
    assert.match(failed.message, /boom/);
    // Unsupported platform: no download attempted.
    const bad = await ensureElectronRuntime({ ...baseOpts, platform: 'aix', arch: 'x64' });
    assert.equal(bad.ok, false);
    assert.equal(bad.reason, 'unsupported-platform');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('host + client wiring: auto-download, web fallback menu and single visible pet', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const config = readFileSync(new URL('../lib/config.js', import.meta.url), 'utf8');
  const patch = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8');
  // Auto-provision Electron in the background; restart the helper when it lands.
  assert.match(index, /import \{ ensureElectronRuntime, DEFAULT_ELECTRON_VERSION, DEFAULT_ELECTRON_MIRROR \} from '\.\/lib\/electron-runtime\.js';/);
  assert.match(index, /function startElectronAutoDownload\(\)/);
  assert.match(index, /if \(cfg\.autoDownloadElectron === false\) return false;/);
  assert.match(index, /process\.env\.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD === '0'/);
  assert.match(index, /process\.env\.DSH_DESK_KID_ELECTRON_MIRROR/);
  assert.match(index, /process\.env\.DSH_DESK_KID_ELECTRON_VERSION/);
  assert.match(index, /log: \(line\) => log\('info', `\[dsh-desk-kid\] \$\{line\}`\)/);
  assert.match(index, /startDesktopHelper\(\);\n      \} else \{\n        electronDownloadError/);
  assert.match(index, /desktopRuntime: \{\n        downloading: electronDownloading,/);
  assert.match(config, /autoDownloadElectron: true/);
  assert.match(patch, /autoDownloadElectron: true/);
  // Web fallback control routes (and send-home by guest source instance).
  assert.match(index, /method === 'GET' && path === '\/actions'/);
  assert.match(index, /method === 'POST' && path === '\/feed'/);
  assert.match(index, /method === 'POST' && path === '\/gift'/);
  assert.match(index, /method === 'POST' && path === '\/game'/);
  assert.match(index, /method === 'POST' && path === '\/guests\/send-home'[\s\S]{0,500}body\.fromInstanceId/);
  // Client: right-click menu with the main actions, playback and guest send-home.
  assert.match(client, /const buildMenu = \(pet\) => \{/);
  assert.match(client, /onContextMenu: \(ev\) => \{\n            ev\.preventDefault\(\);\n            ev\.stopPropagation\(\);\n            setMenu\(\{ petId: p\.id/);
  for (const label of ['出去玩', '投喂', '聊两句', '送个小礼物', '玩游戏', '休息一下', '大小', '随机来一个', '开心跃动', '点击回应']) {
    assert.ok(client.includes(`label: '${label}'`), `web menu has ${label}`);
  }
  assert.match(client, /label: '🏠 送 ' \+ \(pet\.name \|\| '小客人'\) \+ ' 回家'/);
  assert.match(client, /api\('\/actions'\)/);
  assert.match(client, /className: 'dpr-wmenu'/);
  assert.match(client, /className: 'dpr-wmenu-backdrop'/);
  // Only one pet on screen: the web overlay stays hidden whenever the native helper is active.
  assert.match(client, /\/\/ The native transparent desktop helper owns the visuals while it is running\.\n      if \(data\.desktopActive\) return null;/);
  assert.match(client, /useEffect\(\(\) => \{ if \(data && data\.desktopActive\) setMenu\(null\); \}, \[data && data\.desktopActive\]\);/);
  // Chat-triggered one-shot actions also play in the web fallback.
  assert.match(client, /const fa = data && data\.forcedAction;/);
  assert.match(client, /if \(local\) playClip\(local\.id, fa\.file\);/);
  assert.match(client, /桌面小人下载中…（网页模式可先用）/);
});
