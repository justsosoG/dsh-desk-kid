import assert from 'node:assert/strict';
import test from 'node:test';
import { fork } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./fixtures/host-runner.mjs', import.meta.url));

function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const s = createSocket('udp4');
    s.once('error', reject);
    s.bind(0, '127.0.0.1', () => { const port = s.address().port; s.close(() => resolve(port)); });
  });
}

function spawnHost(home, name, config) {
  const child = fork(runner, [], {
    env: {
      ...process.env, DSH_HOME: home, DSH_DESK_KID_DESKTOP: '0', DSH_DESK_KID_DEVICE_NAME: `Mac-${name}`,
      DSH_DESK_KID_VOICE_GRACE_MS: '0', ROAM_TEST_CONFIG_JSON: JSON.stringify(config),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let out = ''; let err = '';
  let resolveReady; let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const timer = setTimeout(() => rejectReady(new Error(`runner ${name} timeout; stdout=${out} stderr=${err}`)), 8000);
  child.stdout.on('data', (d) => {
    out += d.toString();
    for (const line of out.split('\n')) if (line.startsWith('RUNNER_READY ')) { clearTimeout(timer); resolveReady(JSON.parse(line.slice('RUNNER_READY '.length))); }
  });
  child.stderr.on('data', (d) => { err += d.toString(); });
  child.on('exit', (code) => { if (code) rejectReady(new Error(`runner ${name} exited ${code}: ${err}`)); });
  return { child, ready };
}

async function call(origin, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(origin + path, init);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

function sendBeacon(port, state, httpPort, deviceName) {
  return new Promise((resolve, reject) => {
    const s = createSocket('udp4');
    const msg = {
      t: 'beacon', v: 2, plugin: 'dsh-desk-kid',
      instanceId: state.instanceId, deviceName, platform: state.platform,
      httpPort, addresses: [`127.0.0.1:${httpPort}`], kxPub: state.kxPub,
      allowIncoming: true, allowOutgoing: true, pets: 1, ts: Date.now(),
    };
    s.send(Buffer.from(JSON.stringify(msg)), port, '127.0.0.1', (err) => { s.close(); if (err) reject(err); else resolve(); });
  });
}

async function waitFor(fn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 80));
  }
  return last;
}

test('web fallback control routes: actions, feed, rest, size, gift, game, chat and targeted send-home', { timeout: 60000 }, async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-web-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-web-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, autoReply: true, minReplyIntervalMs: 0, tailnetImport: false, discoveryIntervalMs: 60000, chatEnabled: true };
  const a = spawnHost(homeA, 'A', { ...base, pairingPort: portA });
  const b = spawnHost(homeB, 'B', { ...base, pairingPort: portB });
  try {
    const [ra, rb] = await Promise.all([a.ready, b.ready]);
    const oA = ra.origin; const oB = rb.origin;
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const nbA0 = await call(oA, 'GET', '/dsh-desk-kid/neighbors');
    const nbB0 = await call(oB, 'GET', '/dsh-desk-kid/neighbors');
    await sendBeacon(portA, stateB, nbB0.self.httpPort, 'Mac-B');
    await sendBeacon(portB, stateA, nbA0.self.httpPort, 'Mac-A');
    const discovered = await waitFor(async () => {
      const nb = await call(oA, 'GET', '/dsh-desk-kid/neighbors');
      return nb.total === 1 && nb.onlineCount === 1 ? nb : null;
    });
    assert.ok(discovered, 'neighbors discovered');

    // Action catalogue for the web menu.
    const actions = await call(oA, 'GET', '/dsh-desk-kid/actions');
    assert.equal(actions.ok, true);
    assert.equal(actions.clicks.length, 5);
    assert.ok(actions.categories.length >= 5);
    assert.ok(actions.categories.some((c) => c.id === '小动作' && c.actions.includes('悠闲哼歌.webm')));

    // Web menu: feed plays/returns the clip and really feeds the kid.
    const fed = await call(oA, 'POST', '/dsh-desk-kid/feed', { food: 'fish' });
    assert.equal(fed.ok, true);
    assert.equal(fed.anim, '大口吃零食.webm');
    assert.match(fed.text, /小鱼干/);
    let nbA = await call(oA, 'GET', '/dsh-desk-kid/neighbors');
    assert.equal(nbA.self.stats.feedCount, 1);
    assert.equal(nbA.self.stats.lastFood, 'fish');
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/feed', { food: 'nope' })).ok, false);
    // Rest + size preset.
    const rest = await call(oA, 'POST', '/dsh-desk-kid/rest', {});
    assert.equal(rest.ok, true);
    assert.equal(rest.anim, '超大伸懒腰.webm');
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/appearance', { petSize: 320 })).ok, true);
    assert.equal((await call(oA, 'GET', '/dsh-desk-kid/display')).petSize, 320);
    // Display exposes runtime download progress fields (empty/false when idle).
    const d0 = await call(oA, 'GET', '/dsh-desk-kid/display');
    assert.equal(typeof d0.desktopRuntime, 'object');
    assert.equal(d0.desktopRuntime.downloading, false);
    assert.equal(d0.desktopRuntime.error, '');
    assert.equal(d0.desktopActive, false);
    // Bad inputs are rejected cleanly.
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/gift', { instanceId: 'nope', gift: 'tea' })).ok, false);
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/gift', { instanceId: stateB.instanceId, gift: 'nope' })).ok, false);
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/game', { instanceId: stateB.instanceId, move: 'nope' })).ok, false);
    assert.equal((await call(oA, 'POST', '/dsh-desk-kid/guests/send-home', { fromInstanceId: 'nope' })).ok, false);

    // Web menu: gift to the online neighbour.
    const gift = await call(oA, 'POST', '/dsh-desk-kid/gift', { instanceId: stateB.instanceId, gift: 'tea' });
    assert.equal(gift.ok, true, JSON.stringify(gift));
    const giftSeen = await waitFor(async () => {
      const i = await call(oB, 'GET', '/test/inspect');
      return (i.bubbles || []).some((bl) => /奶茶|请你喝/.test(String(bl.text))) || (i.travelLog || []).some((c) => c.kind === 'gift') ? i : null;
    });
    assert.ok(giftSeen, 'gift arrives at the neighbour');
    const memA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8')).friendMemories[stateB.instanceId];
    assert.ok(memA && memA.facts.some((f) => /我送了奶茶给/.test(f.text)), 'gift is remembered for the friend');

    // Web menu: rock-paper-scissors.
    const game = await call(oA, 'POST', '/dsh-desk-kid/game', { instanceId: stateB.instanceId, move: 'rock' });
    assert.equal(game.ok, true, JSON.stringify(game));
    const gameSeen = await waitFor(async () => {
      const i = await call(oA, 'GET', '/test/inspect');
      // The initiator receives the opponent's answer line as a normal inbox postcard
      // (kind 'chat') containing our move/outcome; the responder records kind 'game'.
      return (i.travelLog || []).some((c) => /我出.*(石头|剪刀|布).*(赢啦|输啦|平局)/.test(String(c.text || ''))) ? i : null;
    });
    assert.ok(gameSeen, 'game result comes back to A');

    // Web menu: start a neighbour chat.
    const chat = await call(oA, 'POST', '/dsh-desk-kid/chat', { instanceId: stateB.instanceId });
    assert.equal(chat.ok, true, JSON.stringify(chat));
    assert.ok(chat.opening && chat.opening.length > 0);
    const chatSeen = await waitFor(async () => {
      const i = await call(oB, 'GET', '/test/inspect');
      return (i.travelLog || []).some((c) => c.kind === 'chat' && String(c.text || '').includes(chat.opening)) ? i : null;
    });
    assert.ok(chatSeen, 'chat opening reaches B');

    // A visits B, then B sends that specific guest home by fromInstanceId.
    const visit = await call(oA, 'POST', '/dsh-desk-kid/roam', { instanceId: stateB.instanceId });
    assert.equal(visit.ok, true, JSON.stringify(visit));
    const hosted = await waitFor(async () => {
      const i = await call(oB, 'GET', '/test/inspect');
      return (i.guests || []).length === 1 ? i : null;
    });
    assert.ok(hosted, 'B hosts A kid');
    const sent = await call(oB, 'POST', '/dsh-desk-kid/guests/send-home', { fromInstanceId: stateA.instanceId });
    assert.equal(sent.ok, true, JSON.stringify(sent));
    const home = await waitFor(async () => {
      const i = await call(oA, 'GET', '/test/inspect');
      const d = await call(oA, 'GET', '/dsh-desk-kid/display');
      return Object.keys(i.outgoingVisits || {}).length === 0 && (d.localPets || []).length === 1 ? i : null;
    });
    assert.ok(home, 'A kid comes home from targeted send-home');
    const guestsAfter = await waitFor(async () => {
      const i = await call(oB, 'GET', '/test/inspect');
      return (i.guests || []).length === 0 ? i : null;
    });
    assert.ok(guestsAfter, 'B no longer hosts the guest');
  } finally {
    a.child.kill(); b.child.kill();
    rmSync(homeA, { recursive: true, force: true }); rmSync(homeB, { recursive: true, force: true });
  }
});
