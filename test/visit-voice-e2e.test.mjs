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

function spawnHost(home, name, version, config) {
  const child = fork(runner, [], {
    env: {
      ...process.env,
      DSH_HOME: home,
      DSH_DESK_KID_DESKTOP: '0',
      DSH_DESK_KID_DEVICE_NAME: `Mac-${name}`,
      DSH_DESK_KID_VERSION: version,
      DSH_DESK_KID_VOICE_GRACE_MS: '1500',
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

function sendBeacon(port, state, httpPort, deviceName, appVersion) {
  return new Promise((resolve, reject) => {
    const s = createSocket('udp4');
    const msg = {
      t: 'beacon', v: 2, plugin: 'dsh-desk-kid',
      instanceId: state.instanceId, deviceName, platform: state.platform,
      httpPort, addresses: [`127.0.0.1:${httpPort}`], kxPub: state.kxPub,
      allowIncoming: true, allowOutgoing: true, pets: 1, appVersion, ts: Date.now(),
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

test('parent chat shapes what the kid says at the neighbour\'s house, and version gaps are flagged', { timeout: 60000 }, async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-voice-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-voice-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, autoReply: true, minReplyIntervalMs: 0, tailnetImport: false, discoveryIntervalMs: 60000, chatEnabled: false };
  // A is the older household (0.9.0), B is newer (0.9.1).
  const a = spawnHost(homeA, 'A', '0.9.0', { ...base, pairingPort: portA });
  const b = spawnHost(homeB, 'B', '0.9.1', { ...base, pairingPort: portB });
  try {
    const [ra, rb] = await Promise.all([a.ready, b.ready]);
    const oA = ra.origin; const oB = rb.origin;
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const nbA0 = await call(oA, 'GET', '/dsh-desk-kid/neighbors');
    const nbB0 = await call(oB, 'GET', '/dsh-desk-kid/neighbors');
    await sendBeacon(portA, stateB, nbB0.self.httpPort, 'Mac-B', '0.9.1');
    await sendBeacon(portB, stateA, nbA0.self.httpPort, 'Mac-A', '0.9.0');
    const discovered = await waitFor(async () => {
      const [na, nb] = await Promise.all([call(oA, 'GET', '/dsh-desk-kid/neighbors'), call(oB, 'GET', '/dsh-desk-kid/neighbors')]);
      const okA = na.total === 1 && na.onlineCount === 1 && na.neighbors[0].version === '0.9.1';
      const okB = nb.total === 1 && nb.onlineCount === 1 && nb.neighbors[0].version === '0.9.0';
      return okA && okB ? { na, nb } : null;
    });
    assert.ok(discovered, 'both households discover each other and learn the other app version');

    const inspect = (origin) => call(origin, 'GET', '/test/inspect');
    const chat = (origin, text) => call(origin, 'POST', '/dsh-desk-kid/kid/chat', { text });
    const mem = (origin) => call(origin, 'GET', '/dsh-desk-kid/kid/memory');
    const titleA = await call(oA, 'POST', '/dsh-desk-kid/parent/title', { title: '爸爸' });
    assert.equal(titleA.ok, true);

    // ---- 1) Older kid A visits newer household B ----------------------------
    const go = await chat(oA, '出去玩吧');
    assert.equal(go.action, 'visit');
    assert.equal(go.ok, true, JSON.stringify(go));
    const away = await waitFor(async () => { const i = await inspect(oA); return Object.keys(i.outgoingVisits).length === 1 ? i : null; });
    assert.ok(away, 'A\'s kid is away at B');
    // B's newer kid notices A's older version and tells the visiting kid to ask her parent to upgrade.
    const hostTip = await waitFor(async () => {
      const i = await inspect(oB);
      const guest = i.guests[0];
      if (!guest) return null;
      const bubble = i.bubbles.find((bl) => bl.petId === guest.id && /0\.9\.1/.test(bl.text) && /0\.9\.0/.test(bl.text) && /升级/.test(bl.text));
      return bubble ? { bubble, guest } : null;
    });
    assert.ok(hostTip, 'newer host kid tells the visiting kid about the version gap');
    assert.match(hostTip.bubble.text, /让你家长也帮你升级/);
    // The visiting household got the notice and remembers to remind its parent later.
    const pending = await waitFor(async () => {
      const i = await inspect(oA);
      return i.pendingUpgrade && i.pendingUpgrade.hostVersion === '0.9.1' && i.pendingUpgrade.guestVersion === '0.9.0' ? i.pendingUpgrade : null;
    });
    assert.ok(pending, 'A remembers the version gap so the kid can remind the parent at home');

    // Parent says: ask the neighbour parent if they are free tomorrow.
    const ask = await chat(oA, '问下他家长明天有没有空');
    assert.equal(ask.action, 'relay');
    assert.equal(ask.ok, true);
    assert.match(ask.text, /好呀，我问问/);
    assert.match(ask.text, /家长/);
    assert.match(ask.spoken, /爸爸让我问一下：明天有没有空/);
    const heardAsk = await waitFor(async () => {
      const i = await inspect(oB);
      const guest = i.guests[0];
      return i.bubbles.find((bl) => bl.petId === guest.id && /明天有没有空/.test(bl.text) && /爸爸让我问一下/.test(bl.text)) || null;
    });
    assert.ok(heardAsk, 'the neighbour screen shows the visiting kid asking the neighbour parent');
    // Parent says: tell the neighbour parent I won't pick her up tomorrow.
    const tell = await chat(oA, '跟他家长说一下明天不用来接我了');
    assert.equal(tell.action, 'relay');
    assert.match(tell.text, /好呀，我跟/);
    assert.match(tell.spoken, /明天不用来接我了/);
    const heardTell = await waitFor(async () => {
      const i = await inspect(oB);
      const guest = i.guests[0];
      return i.bubbles.find((bl) => bl.petId === guest.id && /明天不用来接我了/.test(bl.text)) || null;
    });
    assert.ok(heardTell, 'the message to the neighbour parent is said at the neighbour\'s house');

    // Parent calls her home: at B's house she first says she is going home because 爸爸 called.
    // The recall waits a short grace period after she says goodbye at the host's house,
    // so start the request and watch B's screen while she is still saying it.
    const recallPromise = chat(oA, '快点回来');
    const heardRecall = await waitFor(async () => {
      const i = await inspect(oB);
      const guest = i.guests[0];
      return guest ? i.bubbles.find((bl) => bl.petId === guest.id && /爸爸叫我回来/.test(bl.text)) || null : null;
    }, 4000);
    assert.ok(heardRecall, 'the host family hears her say goodbye because her parent called');
    assert.match(heardRecall.text, /爸爸叫我回来，我得回去了/);
    const recallA = await recallPromise;
    assert.equal(recallA.action, 'recall');
    assert.equal(recallA.recalled, true, JSON.stringify(recallA));
    assert.match(recallA.spoken, /爸爸叫我回来，我得回去了/);
    // Back home she reminds her parent that B has a newer version.
    const back = await waitFor(async () => {
      const i = await inspect(oA);
      return Object.keys(i.outgoingVisits).length === 0 && i.localPets.length === 1 ? i : null;
    });
    assert.ok(back, 'A\'s kid is home again');
    const reminder = await waitFor(async () => {
      const i = await inspect(oA);
      return i.bubbles.find((bl) => /0\.9\.1/.test(bl.text) && /0\.9\.0/.test(bl.text) && /升级/.test(bl.text)) || null;
    }, 9000);
    assert.ok(reminder, 'once home she asks her parent to upgrade too');
    assert.match(reminder.text, /对了爸爸/);
    assert.equal((await inspect(oA)).pendingUpgrade, null, 'the reminder is consumed');
    const memA = await mem(oA);
    assert.ok(memA.memory.some((m) => m.role === 'kid' && /爸爸叫我回来/.test(m.text)), 'the goodbye line is in her memory');
    assert.ok(memA.memory.some((m) => m.role === 'kid' && /明天有没有空/.test(m.text)), 'the relayed question is in her memory');
    assert.ok(memA.memory.some((m) => m.role === 'kid' && /0\.9\.1/.test(m.text) && /升级/.test(m.text)), 'the upgrade reminder is in her memory');

    // ---- 2) Newer kid B visits older household A -----------------------------
    const goB = await chat(oB, '出去玩吧');
    assert.equal(goB.action, 'visit');
    assert.equal(goB.ok, true, JSON.stringify(goB));
    const awayB = await waitFor(async () => { const i = await inspect(oB); return Object.keys(i.outgoingVisits).length === 1 ? i : null; });
    assert.ok(awayB, 'B\'s kid is away at A');
    // Newer guest B tells the older host kid about the version gap.
    const guestTip = await waitFor(async () => {
      const i = await inspect(oA);
      const guest = i.guests[0];
      if (!guest) return null;
      return i.bubbles.find((bl) => bl.petId === guest.id && /0\.9\.1/.test(bl.text) && /0\.9\.0/.test(bl.text) && /升级/.test(bl.text)) || null;
    }, 9000);
    assert.ok(guestTip, 'newer visiting kid tells the host kid to ask their parent to upgrade');
    // The older host kid also tells its own parent, so the parent actually knows to upgrade.
    const hostKidReminder = await waitFor(async () => {
      const i = await inspect(oA);
      const mine = i.localPets[0] && i.localPets[0].id;
      return i.bubbles.find((bl) => bl.petId === mine && /0\.9\.1/.test(bl.text) && /0\.9\.0/.test(bl.text) && /升级/.test(bl.text)) || null;
    }, 10000);
    assert.ok(hostKidReminder, 'the older host kid reminds their own parent to upgrade too');
    assert.match(hostKidReminder.text, /对了/);
    const memHost = await mem(oA);
    assert.ok(memHost.memory.some((m) => m.role === 'kid' && /0\.9\.1/.test(m.text) && /升级/.test(m.text)), 'the host kid remembers to tell the parent');
    // Parent of B asks the neighbour parent about dinner.
    const askB = await chat(oB, '问下他家长晚上吃什么');
    assert.equal(askB.action, 'relay');
    assert.match(askB.spoken, /家长让我问一下：晚上吃什么/);
    const heardB = await waitFor(async () => {
      const i = await inspect(oA);
      const guest = i.guests[0];
      return guest ? i.bubbles.find((bl) => bl.petId === guest.id && /晚上吃什么/.test(bl.text)) || null : null;
    });
    assert.ok(heardB, 'the neighbour hears B\'s question while B is visiting');
    // B is the newer one, so B has no upgrade reminder pending.
    assert.equal((await inspect(oB)).pendingUpgrade, null);
    const recallB = await chat(oB, '快点回来');
    assert.equal(recallB.recalled, true, JSON.stringify(recallB));
    const backB = await waitFor(async () => {
      const i = await inspect(oB);
      return Object.keys(i.outgoingVisits).length === 0 && i.localPets.length === 1 ? i : null;
    });
    assert.ok(backB, 'B\'s kid is home again');
    await new Promise((r) => setTimeout(r, 3200));
    const iB = await inspect(oB);
    assert.equal(iB.bubbles.some((bl) => /0\.9\.1/.test(bl.text) && /0\.9\.0/.test(bl.text) && /升级/.test(bl.text)), false, 'a newer kid does not ask her parent to "upgrade" to an older version');
  } finally {
    a.child.kill(); b.child.kill();
    rmSync(homeA, { recursive: true, force: true }); rmSync(homeB, { recursive: true, force: true });
  }
});
