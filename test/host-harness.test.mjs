import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apply, makeLogger } from '../index.js';

/** Cordis LoggerService-like object: methods require `this` as the receiver. */
function receiverDependentLogger(calls) {
  const real = {
    info(msg) { calls.push(['info', msg]); },
    warn(msg) { calls.push(['warn', msg]); },
    error(msg) { calls.push(['error', msg]); },
    debug(msg) { calls.push(['debug', msg]); },
  };
  const proxy = {};
  for (const level of ['info', 'warn', 'error', 'debug']) {
    proxy[level] = function (msg) { return this._real[level](msg); };
  }
  proxy._real = real;
  return proxy;
}

test('makeLogger keeps receiver binding and never throws', () => {
  const calls = [];
  const log = makeLogger({ logger: receiverDependentLogger(calls) });
  log('info', 'hello');
  log('warn', 'careful');
  assert.deepEqual(calls, [['info', 'hello'], ['warn', 'careful']]);

  const originalWarn = console.warn;
  const warnings = [];
  console.warn = (m) => warnings.push(m);
  try {
    const broken = { logger: { warn() { throw new Error('logger exploded'); } } };
    assert.doesNotThrow(() => makeLogger(broken)('warn', 'fallback line'));
    assert.deepEqual(warnings, ['fallback line']);
    assert.doesNotThrow(() => makeLogger({})('info', 'no logger at all'));
  } finally {
    console.warn = originalWarn;
  }
});

test('standalone apply boots without dsh-pet and serves /status and /display', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-host-'));
  const previousHome = process.env.DSH_HOME;
  const previousDesktop = process.env.DSH_DESK_KID_DESKTOP;
  const legacyDesktop = process.env.DSH_PET_ROAM_DESKTOP;
  const previousAutoDownload = process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD;
  process.env.DSH_HOME = home;
  // The current env var is DSH_DESK_KID_DESKTOP; the legacy DSH_PET_ROAM_DESKTOP name is kept
  // for old callers but no longer read. This test must not launch (or auto-download) Electron:
  // another real desktop helper may already hold the single-instance lock.
  process.env.DSH_DESK_KID_DESKTOP = '0';
  process.env.DSH_PET_ROAM_DESKTOP = '0';
  process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD = '0';
  // Pre-adopt: this test covers the booted-with-a-kid path (fresh installs start empty).
  mkdirSync(join(home, 'dsh-desk-kid'), { recursive: true });
  writeFileSync(join(home, 'dsh-desk-kid', 'state.json'), JSON.stringify({ adopted: true }));
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on('unhandledRejection', onUnhandled);

  const calls = [];
  const routes = [];
  const disposers = [];
  const handlers = new Map();
  let disposed = false;
  const ctx = {
    logger: receiverDependentLogger(calls),
    webServer: {
      register(route) {
        routes.push(route);
        return () => { disposed = true; };
      },
    },
    effect(fn) {
      const disposer = fn();
      if (typeof disposer === 'function') disposers.push(disposer);
      return disposer;
    },
    on(event, listener) {
      handlers.set(event, listener);
      return () => handlers.delete(event);
    },
  };

  try {
    apply(ctx, { pairingPort: 57341, tailnetImport: false, probeIntervalMs: 60000 });
    const deadline = Date.now() + 3000;
    while (!calls.some(([lvl, m]) => lvl === 'info' && m.includes('[dsh-desk-kid] ready')) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const ready = calls.find(([lvl, m]) => lvl === 'info' && m.includes('[dsh-desk-kid] ready'));
    assert.ok(ready, `expected ready log, got: ${JSON.stringify(calls)}`);
    assert.match(ready[1], /pets=main/);
    assert.equal(routes.length, 1);
    assert.equal(routes[0].path, '/dsh-desk-kid');

    const boot = JSON.parse(readFileSync(join(home, 'dsh-desk-kid', 'boot.json'), 'utf8'));
    assert.equal(boot.ok, true);
    assert.deepEqual(boot.pets, ['main']);
    assert.ok(boot.httpPort > 0);
    assert.equal('menuOk' in boot, false, 'no dsh-pet menu registration anymore');

    const callRoute = async (path) => {
      const res = {
        headersSent: false,
        writeHead(status) { this.status = status; this.headersSent = true; },
        end(text) { this.text = text; },
      };
      routes[0].handler({ url: '/dsh-desk-kid' + path, method: 'GET' }, res);
      const until = Date.now() + 1000;
      while (res.text === undefined && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
      return { status: res.status, body: JSON.parse(res.text) };
    };

    const status = await callRoute('/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.ok, true);
    assert.deepEqual(status.body.localPetIds, ['main']);
    assert.deepEqual(status.body.localPets.map((p) => p.id), ['main']);
    assert.deepEqual(status.body.guests, []);

    const display = await callRoute('/display');
    assert.equal(display.status, 200);
    assert.equal(display.body.localPets.length, 1);
    assert.equal(display.body.localPets[0].name, '大肥鱼');
    assert.equal(display.body.localPets[0].kind, 'whale');
    assert.deepEqual(display.body.guests, []);
    assert.deepEqual(display.body.bubbles, []);
    assert.deepEqual(display.body.away, []);
    assert.equal(display.body.desktopActive, false, 'without the native helper the in-page overlay is the fallback');

    // Original dsh-pet animations are bundled and served with Range support for <video>.
    const assetReq = async (name, range) => {
      const res = {
        headersSent: false,
        writeHead(status, headers) { this.status = status; this.headers = headers || {}; this.headersSent = true; },
        end(data) { this.data = data; },
      };
      routes[0].handler({ url: '/dsh-desk-kid/asset/' + name, method: 'GET', headers: range ? { range } : {} }, res);
      const until = Date.now() + 1000;
      while (res.status === undefined && Date.now() < until) await new Promise((r) => setTimeout(r, 10));
      return res;
    };
    const idle = await assetReq('pet-idle.webm');
    assert.equal(idle.status, 200);
    assert.equal(idle.headers['content-type'], 'video/webm');
    assert.equal(idle.headers['accept-ranges'], 'bytes');
    assert.ok(idle.data.length > 400000, 'original idle animation is bundled');
    assert.deepEqual([...idle.data.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], 'EBML/WebM header');
    const sing = await assetReq('悠闲哼歌.webm');
    assert.equal(sing.status, 200, 'any original action animation is served by its original filename');
    assert.equal(sing.headers['content-type'], 'video/webm');
    assert.ok(sing.data.length > 100000);
    const eat = await assetReq('吃白饭.webm');
    assert.equal(eat.status, 200);
    const partial = await assetReq('pet-wave.webm', 'bytes=0-99');
    assert.equal(partial.status, 206);
    assert.match(partial.headers['content-range'], /^bytes 0-99\/\d+$/);
    assert.equal(partial.data.length, 100);
    assert.equal((await assetReq('does-not-exist.webm')).status, 404);
    assert.equal((await assetReq('%2e%2e%2fpackage.json')).status, 404);

    // Work-status link: DSH session events drive workState (pure observer; request waterfall still forwards).
    const session = { id: 'session-1', header: {} };
    handlers.get('session/event')(session, { type: 'tool/call', data: {} });
    assert.equal((await callRoute('/status')).body.workState, 'working');
    const approvalResult = handlers.get('approval/request')({}, () => 'next-called');
    assert.equal(approvalResult, 'next-called', 'approval waterfall must pass through unchanged');
    assert.equal((await callRoute('/status')).body.workState, 'waiting');
    handlers.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } });
    assert.equal((await callRoute('/status')).body.workState, 'success');
    handlers.get('session/disposed')(session);
    assert.equal((await callRoute('/status')).body.workState, 'idle');
    handlers.get('session/event')({ id: 'sub', header: { origin: 'subagent' } }, { type: 'tool/call', data: {} });
    assert.equal((await callRoute('/status')).body.workState, 'idle', 'subagent sessions do not drive the pet');
  } finally {
    for (const d of disposers) d();
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(disposed, true, 'route disposer must run');
    process.off('unhandledRejection', onUnhandled);
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    if (previousDesktop === undefined) delete process.env.DSH_DESK_KID_DESKTOP;
    else process.env.DSH_DESK_KID_DESKTOP = previousDesktop;
    if (legacyDesktop === undefined) delete process.env.DSH_PET_ROAM_DESKTOP;
    else process.env.DSH_PET_ROAM_DESKTOP = legacyDesktop;
    if (previousAutoDownload === undefined) delete process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD;
    else process.env.DSH_DESK_KID_ELECTRON_AUTO_DOWNLOAD = previousAutoDownload;
    rmSync(home, { recursive: true, force: true });
  }
  assert.deepEqual(unhandled.map(String), []);
});
