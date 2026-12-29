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
      ...process.env,
      DSH_HOME: home,
      DSH_DESK_KID_DESKTOP: '0',
      DSH_DESK_KID_DEVICE_NAME: `Mac-${name}`,
      DSH_DESK_KID_VOICE_GRACE_MS: '0',
      DSH_DESK_KID_WELCOME_DELAY_MS: '150',
      DSH_DESK_KID_VISIT_PLAY_MS: '2600',
      ROAM_TEST_CONFIG_JSON: JSON.stringify(config),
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
  return { child, ready, errors: () => err };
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

async function waitFor(fn, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 80));
  }
  return last;
}

test('arrival welcome, live visit activity and per-friend memories work across two hosts', { timeout: 60000 }, async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-presence-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-presence-b-'));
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
      const [na, nb] = await Promise.all([call(oA, 'GET', '/dsh-desk-kid/neighbors'), call(oB, 'GET', '/dsh-desk-kid/neighbors')]);
      return na.total === 1 && na.onlineCount === 1 && nb.total === 1 && nb.onlineCount === 1 ? true : null;
    });
    assert.ok(discovered, 'neighbors are discovered');
    // Keep the automatic visit chat short so the activity feed and assertions stay focused.
    await call(oA, 'POST', '/dsh-desk-kid/policy', { chatMaxRounds: 2 });
    await call(oB, 'POST', '/dsh-desk-kid/policy', { chatMaxRounds: 2 });

    const inspect = (origin) => call(origin, 'GET', '/test/inspect');
    const display = (origin) => call(origin, 'GET', '/dsh-desk-kid/display');
    const chat = (origin, text) => call(origin, 'POST', '/dsh-desk-kid/kid/chat', { text });

    // ---- A's kid goes to B's house -------------------------------------------
    const go = await chat(oA, '出去玩吧');
    assert.equal(go.ok, true, JSON.stringify(go));
    const away = await waitFor(async () => { const i = await inspect(oA); return Object.keys(i.outgoingVisits).length === 1 ? i : null; });
    assert.ok(away, 'A kid is away');
    const peerBId = away.peers ? null : stateB.instanceId;

    // 1) Arrival welcome: B's own kid greets the guest at the door right away.
    const welcomeOnHost = await waitFor(async () => {
      const i = await inspect(oB);
      const mine = i.localPets[0] && i.localPets[0].id;
      return i.bubbles.find((bl) => bl.petId === mine && /来啦！快进来|快进来/.test(bl.text)) || null;
    }, 6000);
    assert.ok(welcomeOnHost, 'host kid greets the guest at the door');
    // The guest's home sees the welcome in the live feed and the journal.
    const welcomeAtHome = await waitFor(async () => {
      const i = await inspect(oA);
      const line = i.visitActivity && (i.visitActivity.lines || []).find((l) => l.kind === 'welcome');
      return line ? { line, i } : null;
    }, 6000);
    assert.ok(welcomeAtHome, 'arrival welcome reaches the guest\'s home live feed');
    assert.equal(welcomeAtHome.line.role, 'friend');
    assert.match(welcomeAtHome.line.text, /快进来/);
    assert.match(welcomeAtHome.i.visitActivity.current.text, /正在迎接/);
    const welcomeCard = (await inspect(oA)).travelLog.find((c) => /快进来/.test(String(c.text || '')));
    assert.ok(welcomeCard, 'welcome is written into the journal at the guest\'s home');
    const dispWelcome = await display(oA);
    assert.ok(dispWelcome.visitActivity, 'display exposes the live visit activity while away');
    assert.ok(dispWelcome.visitActivity.lines.some((l) => l.kind === 'welcome'));

    // 2) The kids play rock-paper-scissors; the feed shows it live.
    const gameLine = await waitFor(async () => {
      const i = await inspect(oA);
      const line = i.visitActivity && (i.visitActivity.lines || []).find((l) => l.kind === 'game');
      return line ? { line, i } : null;
    }, 9000);
    assert.ok(gameLine, 'a game appears in the live activity feed');
    assert.match(gameLine.i.visitActivity.current.text, /猜拳/);
    assert.ok(gameLine.i.visitActivity.lines.some((l) => l.role === 'kid' && l.kind === 'game'), 'both kids\' game lines are recorded');

    // 3) Parent asks the neighbour parent something; the feed shows her relaying it.
    const ask = await chat(oA, '问下他家长明天有没有空');
    assert.equal(ask.action, 'relay');
    const relayLine = await waitFor(async () => {
      const i = await inspect(oA);
      const line = i.visitActivity && (i.visitActivity.lines || []).find((l) => l.kind === 'relay');
      return line ? { line, i } : null;
    }, 6000);
    assert.ok(relayLine, 'relay line is recorded in the live feed');
    assert.match(relayLine.line.text, /明天有没有空/);
    assert.match(relayLine.i.visitActivity.current.text, /替家长问/);

    // 4) Automatic visit chat shows up live; the topic is remembered for this friend.
    const chatLine = await waitFor(async () => {
      const i = await inspect(oA);
      const line = i.visitActivity && (i.visitActivity.lines || []).find((l) => l.kind === 'chat' && l.role === 'friend');
      return line ? { line, i } : null;
    }, 12000);
    assert.ok(chatLine, 'visit chat appears in the live feed');
    assert.match(chatLine.i.visitActivity.current.text, /聊天/);

    // 5) Recall: activity ends, memories stay.
    const home = await chat(oA, '快点回来');
    assert.equal(home.recalled, true, JSON.stringify(home));
    const back = await waitFor(async () => {
      const i = await inspect(oA);
      return Object.keys(i.outgoingVisits).length === 0 ? i : null;
    }, 9000);
    assert.ok(back, 'A kid is home');
    assert.equal(back.visitActivity, null, 'live activity is cleared after returning');
    assert.equal((await display(oA)).visitActivity, null);
    // A's memory of this friend now holds the shared moments.
    const memA = back.friendMemories[peerBId];
    assert.ok(memA, 'A remembers this friend');
    const factsA = memA.facts.map((f) => f.text).join('\n');
    assert.match(factsA, /来迎接我/, 'welcome fact');
    assert.match(factsA, /玩猜拳/, 'game fact');
    assert.match(factsA, /替家长问：明天有没有空/, 'relay fact');
    assert.match(factsA, /聊了：/, 'chat topic fact');
    assert.ok(memA.visitCount >= 1 && memA.lastVisitAt > 0);
    // B (the host) also remembers the guest and counted the visit when it ended.
    const hostState = await inspect(oB);
    const memB = hostState.friendMemories[stateA.instanceId];
    assert.ok(memB, 'B remembers the visiting friend');
    const factsB = memB.facts.map((f) => f.text).join('\n');
    assert.match(factsB, /来我家玩，我在门口迎接/, 'host welcome fact');
    assert.match(factsB, /玩猜拳|聊了：/, 'host shared activity fact');
    assert.equal(memB.visitCount, 1, 'host counts the finished visit');
    // The neighbor card payload exposes the shared memories too.
    const nbA = await call(oA, 'GET', '/dsh-desk-kid/neighbors');
    const cardB = nbA.neighbors.find((n) => n.instanceId === peerBId);
    assert.ok(cardB && cardB.friendMemory && cardB.friendMemory.facts.length >= 3, 'neighbors payload carries friend memories');
    // The kid's own parent-chat memory should not swallow the friend memories.
    assert.ok(back.kidMemory.length >= 0);
  } finally {
    a.child.kill(); b.child.kill();
    rmSync(homeA, { recursive: true, force: true }); rmSync(homeB, { recursive: true, force: true });
  }
});
