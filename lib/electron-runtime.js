/**
 * Download + unpack the Electron runtime used by the native desktop helper.
 *
 * The plugin ships no Electron binary (its npm tarball would grow by ~100 MB and
 * break platform-agnostic installs). When no runtime is present at
 * `$DSH_HOME/electron` the host calls ensureElectronRuntime() in the background,
 * mirroring dsh-pet: download the official zip from the npmmirror mirror (or a
 * custom mirror), verify SHASUMS256.txt when available, extract with the system's
 * unzip/tar tool, and verify the platform executable exists. Failure only leaves
 * the in-page pet in place.
 *
 * Environment overrides (read by index.js, passed in as options):
 *   DSH_DESK_KID_ELECTRON_VERSION  (default 45.5.0)
 *   DSH_DESK_KID_ELECTRON_MIRROR   (default https://npmmirror.com/mirrors/electron/)
 *   DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD=0  (disable downloading)
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { once } from 'node:events';

export const DEFAULT_ELECTRON_VERSION = '45.5.0';
export const DEFAULT_ELECTRON_MIRROR = 'https://npmmirror.com/mirrors/electron/';
export const ELECTRON_ARCHES = {
  darwin: ['arm64', 'x64'],
  win32: ['x64', 'arm64', 'ia32'],
  linux: ['x64', 'arm64', 'armv7l'],
};

/** Where the executable for this platform lives under the Electron landing dir. */
export function electronRelativeExe(platform = process.platform) {
  if (platform === 'darwin') return join('Electron.app', 'Contents', 'MacOS', 'Electron');
  if (platform === 'win32') return 'electron.exe';
  return 'electron';
}

/** Absolute executable path inside `$DSH_HOME/electron`. */
export function electronExecutablePath(dshHome, platform = process.platform) {
  return join(dshHome, 'electron', electronRelativeExe(platform));
}

/** Electron artifact target (e.g. `darwin-arm64`) or null for unsupported platforms. */
export function electronTarget(platform = process.platform, arch = process.arch) {
  const list = ELECTRON_ARCHES[platform];
  return Array.isArray(list) && list.includes(arch) ? `${platform}-${arch}` : null;
}

/** Artifact filename, e.g. `electron-v45.5.0-darwin-arm64.zip`. */
export function electronArtifactName(version, platform = process.platform, arch = process.arch) {
  return `electron-v${String(version || DEFAULT_ELECTRON_VERSION).trim()}-${platform}-${arch}.zip`;
}

export function electronMirrorBase(mirror) {
  const m = String(mirror || DEFAULT_ELECTRON_MIRROR).trim() || DEFAULT_ELECTRON_MIRROR;
  return m.replace(/\/+$/, '');
}

export function electronDownloadUrl(mirror, version, platform = process.platform, arch = process.arch) {
  return `${electronMirrorBase(mirror)}/${String(version || DEFAULT_ELECTRON_VERSION).trim()}/${electronArtifactName(version, platform, arch)}`;
}

export function electronChecksumUrl(mirror, version) {
  return `${electronMirrorBase(mirror)}/${String(version || DEFAULT_ELECTRON_VERSION).trim()}/SHASUMS256.txt`;
}

/** Parse SHASUMS256.txt (`<sha256>  *<filename>` or `<sha256>  <filename>`). */
export function parseChecksums(text) {
  const map = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (m) map.set(m[2].trim(), m[1].toLowerCase());
  }
  return map;
}

export function isNonEmptyFile(path) {
  try {
    const st = statSync(path);
    return st.isFile() && st.size > 0;
  } catch {
    return false;
  }
}

function sha256File(path) {
  const hash = createHash('sha256');
  hash.update(readFileSync(path));
  return hash.digest('hex');
}

/**
 * Stream a URL into `dest`. Handles redirects (fetch default), web ReadableStream
 * (real fetch) and Node async iterables (tests), logging progress at 25% steps.
 */
export async function downloadFile(url, dest, { fetchImpl = fetch, log = () => {} } = {}) {
  let res;
  try {
    res = await fetchImpl(url, { redirect: 'follow' });
  } catch (error) {
    throw new Error(`request failed: ${error?.message || error}`);
  }
  if (!res || res.ok !== true) throw new Error(`HTTP ${res && res.status ? res.status : 'no response'}`);
  const totalHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : '';
  const total = Number(totalHeader) || 0;
  const body = res.body;
  const out = createWriteStream(dest);
  let received = 0;
  let nextLog = 0.25;
  const report = () => {
    if (!total) return;
    const pct = received / total;
    if (pct >= nextLog) {
      log(`downloading ${(received / 1048576).toFixed(1)}MB / ${(total / 1048576).toFixed(1)}MB`);
      nextLog = Math.min(1.01, nextLog + 0.25);
    }
  };
  try {
    let iterable = null;
    if (body && typeof body.getReader === 'function') iterable = Readable.fromWeb(body);
    else if (body && typeof body[Symbol.asyncIterator] === 'function') iterable = body;
    if (iterable) {
      for await (const chunk of iterable) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += buf.length;
        report();
        if (!out.write(buf)) await once(out, 'drain');
      }
      await new Promise((resolve, reject) => out.end((error) => (error ? reject(error) : resolve())));
    } else {
      const buf = Buffer.from(await res.arrayBuffer());
      received = buf.length;
      out.end(buf);
      await once(out, 'finish');
    }
  } catch (error) {
    try { out.destroy(); } catch { /* ignore */ }
    throw error;
  }
  return { bytes: received, total };
}

function runTool(cmd, args) {
  try {
    const res = spawnSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    if (res && res.status === 0) return { ok: true };
    const detail = res?.error?.message || String(res?.stderr || '').trim().slice(0, 300) || `exit ${res?.status}`;
    return { ok: false, error: detail };
  } catch (error) {
    return { ok: false, error: String(error?.message || error) };
  }
}

/** Extract a zip with the OS tools that are reliably present on each platform. */
export function extractZip(zipPath, targetDir, platform = process.platform) {
  mkdirSync(targetDir, { recursive: true });
  if (platform === 'win32') {
    // Windows 10 1803+ ships bsdtar, which handles zip including long paths.
    const tar = runTool('tar', ['-xf', zipPath, '-C', targetDir]);
    if (tar.ok) return tar;
    const q = (p) => String(p).replace(/'/g, "''");
    const ps = runTool('powershell', [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Expand-Archive -LiteralPath '${q(zipPath)}' -DestinationPath '${q(targetDir)}' -Force`,
    ]);
    if (ps.ok) return ps;
    return { ok: false, error: `tar: ${tar.error}; powershell: ${ps.error}` };
  }
  // macOS always has unzip; most Linux images do too. bsdtar (macOS tar) handles zip as fallback.
  const unzip = runTool('unzip', ['-q', '-o', zipPath, '-d', targetDir]);
  if (unzip.ok) return unzip;
  const tar = runTool('tar', ['-xf', zipPath, '-C', targetDir]);
  if (tar.ok) return tar;
  return { ok: false, error: `unzip: ${unzip.error}; tar: ${tar.error}` };
}

/**
 * Ensure `$DSH_HOME/electron/<exe>` exists, downloading and extracting it when missing.
 * Never throws; returns `{ok:true, path}` or `{ok:false, reason, message}`.
 */
export async function ensureElectronRuntime(options = {}) {
  const dshHome = options.dshHome || process.env.DSH_HOME || join(homedir(), '.dsh');
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const version = String(options.version || DEFAULT_ELECTRON_VERSION).trim();
  const mirror = options.mirror || DEFAULT_ELECTRON_MIRROR;
  const log = typeof options.log === 'function' ? options.log : () => {};
  const fetchImpl = options.fetchImpl || fetch;
  const extractImpl = options.extractImpl || extractZip;
  const exePath = electronExecutablePath(dshHome, platform);
  if (isNonEmptyFile(exePath)) return { ok: true, path: exePath, alreadyPresent: true };
  const target = electronTarget(platform, arch);
  if (!target) return { ok: false, reason: 'unsupported-platform', message: `${platform}-${arch}` };
  const filename = electronArtifactName(version, platform, arch);
  const url = electronDownloadUrl(mirror, version, platform, arch);
  const targetDir = join(dshHome, 'electron');
  const partPath = join(targetDir, `${filename}.part`);
  let bytes = 0;
  try {
    mkdirSync(targetDir, { recursive: true });
    log(`Electron not found, downloading v${version} (${target}) ...`);
    const dl = await downloadFile(url, partPath, { fetchImpl, log });
    bytes = dl.bytes || 0;
    // Verify against SHASUMS256.txt when the mirror provides it (best effort on fetch failure,
    // hard failure on an actual mismatch).
    try {
      const sumRes = await fetchImpl(electronChecksumUrl(mirror, version), { redirect: 'follow' });
      if (sumRes && sumRes.ok === true && typeof sumRes.text === 'function') {
        const sums = parseChecksums(await sumRes.text());
        const expected = sums.get(filename);
        if (!expected) {
          log(`no checksum entry for ${filename}; skipping verification`);
        } else {
          const actual = sha256File(partPath);
          if (actual !== expected) throw new Error(`checksum mismatch (expected ${expected.slice(0, 12)}…, got ${actual.slice(0, 12)}…)`);
          log('checksum ok');
        }
      } else {
        log(`checksum list unavailable (HTTP ${sumRes && sumRes.status ? sumRes.status : '?'}); skipping verification`);
      }
    } catch (error) {
      if (/checksum mismatch/i.test(String(error?.message || error))) throw error;
      log(`checksum check failed (${error?.message || error}); skipping verification`);
    }
    log(`download complete (${(bytes / 1048576).toFixed(1)}MB), extracting to ${targetDir} ...`);
    const extracted = await extractImpl(partPath, targetDir, platform);
    if (!extracted || extracted.ok !== true) throw new Error(extracted?.error || 'extract failed');
    if (platform !== 'win32') {
      try { spawnSync('chmod', ['+x', exePath], { stdio: 'ignore' }); } catch { /* ignore */ }
    }
    if (!isNonEmptyFile(exePath)) throw new Error(`extracted zip, but ${exePath} is missing`);
    try { rmSync(partPath, { force: true }); } catch { /* ignore */ }
    log(`Electron ready: ${exePath}`);
    return { ok: true, path: exePath, downloaded: true, bytes };
  } catch (error) {
    try { rmSync(partPath, { force: true }); } catch { /* ignore */ }
    const message = String(error?.message || error);
    log(`Electron download failed: ${message}`);
    return { ok: false, reason: 'download-failed', message };
  }
}
