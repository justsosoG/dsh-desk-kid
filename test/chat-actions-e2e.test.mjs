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

function spawnHost(home, config, name = 'chat') {
  const child = fork(runner, [], {
    env: { ...process.env, DSH_HOME: home, DSH_DESK_KID_DESKTOP: '0', DSH_DESK_KID_DEVICE_NAME: `Mac-${name}`, DSH_DESK_KID_VOICE_GRACE_MS: '0', ROAM_TEST_CONFIG_JSON: JSON.stringify(config) },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let out = ''; let err = '';
  let resolveReady; let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const timer = setTimeout(() => rejectReady(new Error(`runner timeout; stdout=${out} stderr=${err}`)), 8000);
  child.stdout.on('data', (d) => {
    out += d.toString();
    for (const line of out.split('\n')) if (line.startsWith('RUNNER_READY ')) { clearTimeout(timer); resolveReady(JSON.parse(line.slice('RUNNER_READY '.length))); }
  });
  child.stderr.on('data', (d) => { err += d.toString(); });
  child.on('exit', (code) => { if (code) rejectReady(new Error(`runner exited ${code}: ${err}`)); });
  return { child, ready, errors: () => err };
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

async function waitFor(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 60));
  }
  return last;
}

async function call(origin, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(origin + path, init);
  const text = await res.text();
  try { return JSON.parse(text); } catch { return text; }
}

test('chatting with the kid drives real actions in the host, not only replies', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-chat-e2e-'));
  const port = await freeUdpPort();
  const host = spawnHost(home, { pairingPort: port, tailnetImport: false, discoveryIntervalMs: 60000, probeIntervalMs: 60000, peerTtlMs: 60000, chatEnabled: false });
  try {
    const ready = await host.ready;
    const origin = ready.origin;
    const chat = async (text) => call(origin, 'POST', '/dsh-desk-kid/kid/chat', { text });
    const status = async () => call(origin, 'GET', '/dsh-desk-kid/neighbors');
    const display = async () => call(origin, 'GET', '/dsh-desk-kid/display');

    const d0 = await display();
    assert.equal(d0.kidName, '大肥鱼');
    assert.equal(d0.petSize, 462);

    // Feed really feeds: stats move, the reply names the food, and a one-shot animation is queued for the helper.
    const fed = await chat('吃小鱼干');
    assert.equal(fed.ok, true); assert.equal(fed.action, 'feed'); assert.match(fed.text, /小鱼干/);
    let st = await status();
    assert.equal(st.self.stats.feedCount, 1); assert.equal(st.self.stats.lastFood, 'fish');
    let d = await display();
    assert.equal(d.forcedAction && d.forcedAction.file, '大口吃零食.webm', 'feed animation reaches the desktop helper channel');
    const feedActionId = d.forcedAction.id;
    assert.ok(feedActionId);

    // Rest queues a different one-shot animation.
    const rested = await chat('休息一下');
    assert.equal(rested.action, 'rest'); assert.match(rested.text, /休息|懒腰/);
    d = await display();
    assert.equal(d.forcedAction && d.forcedAction.file, '超大伸懒腰.webm');
    assert.notEqual(d.forcedAction.id, feedActionId);

    // Original action clips: 「随机来一个」 plays some clip; 「写代码」/「跳个舞」 pick real clips.
    const randomPlay = await chat('随机来一个');
    assert.equal(randomPlay.action, 'play');
    assert.match(randomPlay.text, /「.+」/, randomPlay.text);
    let dp = await display();
    assert.match(dp.forcedAction && dp.forcedAction.file, /^[^/]+\.webm$/, 'a real clip file is queued for the helper');
    const randomId = dp.forcedAction.id;
    const code = await chat('写代码');
    assert.equal(code.action, 'play'); assert.match(code.text, /写代码/);
    dp = await display(); assert.equal(dp.forcedAction && dp.forcedAction.file, '写代码.webm');
    assert.notEqual(dp.forcedAction.id, randomId, 'each playback gets its own one-shot id');
    const dance = await chat('跳个舞吧');
    assert.equal(dance.action, 'play');
    dp = await display(); assert.match(dp.forcedAction && dp.forcedAction.file, /舞\.webm$/);
    const cheer = await chat('来一个开心跃动');
    assert.equal(cheer.action, 'play');
    dp = await display(); assert.equal(dp.forcedAction && dp.forcedAction.file, '点击回应-开心跃动.webm');
    // Plain mention of an action is not a command, and ordinary chat still works.
    const mention = await chat('今天放烟花啦');
    assert.equal(mention.action, undefined);

    // Rename, coat colour and size all persist.
    const renamed = await chat('改名叫团子');
    assert.equal(renamed.action, 'rename'); assert.match(renamed.text, /团子/);
    d = await display(); assert.equal(d.kidName, '团子'); assert.equal(d.localPets[0].name, '团子');

    const skinned = await chat('换成抹茶色');
    assert.equal(skinned.action, 'skin'); assert.match(skinned.text, /抹茶/);
    d = await display(); assert.equal(d.localPets[0].skin, 'matcha');
    st = await status(); assert.equal(st.self.skin, 'matcha');

    assert.equal((await chat('大一点')).action, 'size');
    assert.equal((await display()).petSize, 522);
    assert.equal((await chat('小一点')).action, 'size');
    assert.equal((await display()).petSize, 462);
    assert.equal((await chat('调到500')).action, 'size');
    assert.equal((await display()).petSize, 500);
    assert.equal((await chat('最小')).action, 'size');
    assert.equal((await display()).petSize, 260);

    // Status queries and being home.
    const where = await chat('你在哪？');
    assert.equal(where.action, 'where'); assert.match(where.text, /在家/);
    const help = await chat('你会什么？');
    assert.equal(help.action, 'help'); assert.match(help.text, /出去玩/); assert.match(help.text, /回来/); assert.match(help.text, /小鱼干/);
    const homeRecall = await chat('快点回来');
    assert.equal(homeRecall.action, 'recall'); assert.match(homeRecall.text, /在家|没出门/); assert.equal(homeRecall.recalled, undefined);

    // Neighbour actions degrade gracefully with a spoken reason when nobody is around.
    const visit = await chat('出去玩吧');
    assert.equal(visit.action, 'visit'); assert.match(visit.text, /没有可以去串门|邻居/);
    const gift = await chat('给小蓝送奶茶');
    assert.equal(gift.action, 'gift'); assert.match(gift.text, /没有叫「小蓝」|不叫|邻居/);
    const game = await chat('跟小蓝猜拳');
    assert.equal(game.action, 'game'); assert.match(game.text, /没有叫「小蓝」|邻居/);
    const nchat = await chat('跟小蓝聊两句');
    assert.equal(nchat.action, 'neighborChat'); assert.match(nchat.text, /没有叫「小蓝」|邻居/);
    const guests = await chat('送客人回家');
    assert.equal(guests.action, 'guestHome'); assert.match(guests.text, /没有客人/);

    // Plain chat still goes through the normal kid chat (fallback here, no model configured); no action tag.
    const plain = await chat('今天天气真好');
    assert.equal(plain.ok, true); assert.equal(plain.action, undefined); assert.ok(plain.text && plain.text.length > 0, 'plain chat still replies');

    // Both the parent line and the kid's replies are kept in the kid's memory.
    const mem = await call(origin, 'GET', '/dsh-desk-kid/kid/memory');
    assert.ok(mem.memory.some((m) => m.role === 'parent' && m.text === '吃小鱼干'));
    assert.ok(mem.memory.some((m) => m.role === 'parent' && m.text === '改名叫团子'));
    assert.ok(mem.memory.some((m) => m.role === 'kid' && /团子/.test(m.text)));
    assert.ok(mem.memory.some((m) => m.role === 'parent' && m.text === '今天天气真好'));
  } finally {
    host.child.kill();
    rmSync(home, { recursive: true, force: true });
  }
});

test('a chat message really calls the kid home from a neighbour visit, and chat can send her out', { timeout: 30000 }, async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-chat-visit-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-chat-visit-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, autoReply: true, minReplyIntervalMs: 0, tailnetImport: false, discoveryIntervalMs: 60000, chatEnabled: false };
  const a = spawnHost(homeA, { ...base, pairingPort: portA }, 'A');
  const b = spawnHost(homeB, { ...base, pairingPort: portB }, 'B');
  try {
    const [ra, rb] = await Promise.all([a.ready, b.ready]);
    const originA = ra.origin; const originB = rb.origin;
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const nbA0 = await call(originA, 'GET', '/dsh-desk-kid/neighbors');
    const nbB0 = await call(originB, 'GET', '/dsh-desk-kid/neighbors');
    const httpPortA = nbA0.self.httpPort; const httpPortB = nbB0.self.httpPort;
    await sendBeacon(portA, stateB, httpPortB, 'Mac-B');
    await sendBeacon(portB, stateA, httpPortA, 'Mac-A');
    const found = await waitFor(async () => {
      const nb = await call(originA, 'GET', '/dsh-desk-kid/neighbors');
      return nb.total === 1 && nb.onlineCount === 1 ? nb : null;
    });
    assert.ok(found, 'A discovers B');
    const chatA = (text) => call(originA, 'POST', '/dsh-desk-kid/kid/chat', { text });
    const inspect = (origin) => call(origin, 'GET', '/test/inspect');
    const displayA = () => call(originA, 'GET', '/dsh-desk-kid/display');

    // 1) Chat sends the kid out to the (only) online neighbour.
    const go = await chatA('出去玩吧');
    assert.equal(go.action, 'visit');
    assert.equal(go.ok, true);
    assert.match(go.text, /好呀|去「/, `visit failed: ${JSON.stringify(go)}`);
    const away = await waitFor(async () => { const i = await inspect(originA); return Object.keys(i.outgoingVisits).length === 1 ? i : null; });
    assert.ok(away, 'A now has an outgoing visit');
    assert.deepEqual((await displayA()).localPets, [], 'the kid is hidden at home while visiting');
    const hosted = await waitFor(async () => { const i = await inspect(originB); return i.guests.length === 1 ? i : null; });
    assert.ok(hosted, 'B is hosting the kid');
    const dAway = await displayA();
    assert.equal(dAway.away.length, 1);
    assert.ok(dAway.away[0].startedAt > 0, 'display exposes when she left');

    // 2) Ask where she is — she answers from the neighbour's house.
    const where = await chatA('你在哪？');
    assert.equal(where.action, 'where');
    assert.match(where.text, /「.+」家/, where.text);

    // 3) Feeding is refused (with a reason) while she is out; it must not feed her remotely.
    const statsBefore = (await call(originA, 'GET', '/dsh-desk-kid/neighbors')).self.stats.feedCount;
    const feedAway = await chatA('吃小鱼干');
    assert.equal(feedAway.action, 'feed');
    assert.match(feedAway.text, /等我回去|还在「.+」家/, feedAway.text);
    assert.equal((await call(originA, 'GET', '/dsh-desk-kid/neighbors')).self.stats.feedCount, statsBefore, 'no remote feeding while away');

    // 4) 「快点回来」 recalls her through the normal recall flow and she is actually back home.
    const home = await chatA('快点回来');
    assert.equal(home.action, 'recall');
    assert.equal(home.recalled, true, `recall failed: ${JSON.stringify(home)}`);
    assert.match(home.text, /回来|往家走/, home.text);
    const backHome = await waitFor(async () => {
      const i = await inspect(originA);
      const dNow = await displayA();
      return Object.keys(i.outgoingVisits).length === 0 && dNow.localPets.length === 1 ? i : null;
    });
    assert.ok(backHome, 'A kid is back home and the outgoing visit is cleared');
    const hostAfter = await waitFor(async () => { const i = await inspect(originB); return i.guests.length === 0 ? i : null; });
    assert.ok(hostAfter, 'B no longer hosts the guest');
    const dHome = await displayA();
    assert.deepEqual(dHome.away || [], []);
    assert.equal(dHome.kidName, '大肥鱼');
    assert.ok((await inspect(originA)).bubbles.some((bl) => bl.text && /回来/.test(bl.text)), 'a welcome-home bubble is queued');

    // 5) Now calling her home again gets an in-home reply (no recall attempt).
    const already = await chatA('回来');
    assert.equal(already.action, 'recall');
    assert.equal(already.recalled, undefined);
    assert.match(already.text, /在家|没出门/);

    // 6) A named neighbour visit via chat goes to that specific peer.
    const named = await chatA('去找Mac-B玩');
    assert.equal(named.action, 'visit');
    assert.equal(named.ok, true);
    assert.match(named.text, /Mac-B|大肥鱼/, named.text);
    const away2 = await waitFor(async () => { const i = await inspect(originA); return Object.keys(i.outgoingVisits).length === 1 ? i : null; });
    assert.ok(away2, 'named chat visit also sends the kid out');
    // Clean up by recalling through chat once more.
    const home2 = await chatA('快回来吧');
    assert.equal(home2.recalled, true, JSON.stringify(home2));
    const back2 = await waitFor(async () => { const i = await inspect(originA); const dNow = await displayA(); return Object.keys(i.outgoingVisits).length === 0 && dNow.localPets.length === 1 ? i : null; });
    assert.ok(back2, 'second recall returns home');
  } finally {
    a.child.kill(); b.child.kill();
    rmSync(homeA, { recursive: true, force: true }); rmSync(homeB, { recursive: true, force: true });
  }
});
