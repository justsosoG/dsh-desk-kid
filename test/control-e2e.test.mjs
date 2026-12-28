import assert from 'node:assert/strict';
import test from 'node:test';
import { fork } from 'node:child_process';
import { createServer } from 'node:http';
import { createSocket } from 'node:dgram';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { systemDeviceName } from '../lib/identity.js';

const runner = fileURLToPath(new URL('./fixtures/host-runner.mjs', import.meta.url));

function freeUdpPort() {
  return new Promise((resolve, reject) => {
    const s = createSocket('udp4');
    s.once('error', reject);
    s.bind(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
  });
}

function spawnNode(home, name, config, extraEnv = {}) {
  const child = fork(runner, [], {
    env: { ...process.env, DSH_HOME: home, DSH_DESK_KID_DESKTOP: '0', DSH_DESK_KID_DEVICE_NAME: `Mac-${name}`, ROAM_TEST_CONFIG_JSON: JSON.stringify(config), ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let out = '';
  let err = '';
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  const timer = setTimeout(() => rejectReady(new Error(`runner ${name} timeout; stdout=${out} stderr=${err}`)), 8000);
  child.stdout.on('data', (d) => {
    out += d.toString();
    for (const line of out.split('\n')) {
      if (line.startsWith('RUNNER_READY ')) {
        clearTimeout(timer);
        resolveReady(JSON.parse(line.slice('RUNNER_READY '.length)));
      }
    }
  });
  child.stderr.on('data', (d) => { err += d.toString(); });
  child.on('exit', (code) => { if (code) rejectReady(new Error(`runner ${name} exited ${code}: ${err}`)); });
  return { child, ready, errors: () => err };
}

async function call(origin, method, path, body) {
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(origin + path, init);
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

async function waitFor(fn, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 50));
  }
  return last;
}

/** Deliver a discovery beacon directly to a node's UDP discovery port (unicast stand-in for LAN broadcast). */
function sendBeacon(port, state, httpPort, deviceName, policy = {}) {
  return new Promise((resolve, reject) => {
    const s = createSocket('udp4');
    const msg = {
      t: 'beacon', v: 2, plugin: 'dsh-desk-kid',
      instanceId: state.instanceId, deviceName, platform: state.platform,
      httpPort, addresses: [`127.0.0.1:${httpPort}`], kxPub: state.kxPub,
      allowIncoming: policy.allowIncoming !== false, allowOutgoing: policy.allowOutgoing !== false,
      pets: 1, ts: Date.now(),
    };
    s.send(Buffer.from(JSON.stringify(msg)), port, '127.0.0.1', (err) => {
      s.close();
      if (err) reject(err); else resolve();
    });
  });
}

test('two standalone hosts: auto discovery, self name, two consent switches, rename, visit, greet/note/reply, recall', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-e2e-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-e2e-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, autoReply: true, minReplyIntervalMs: 0, tailnetImport: false, discoveryIntervalMs: 60000 };
  const a = spawnNode(homeA, 'A', { ...base, pairingPort: portA });
  const b = spawnNode(homeB, 'B', { ...base, pairingPort: portB });
  try {
    const [readyA, readyB] = await Promise.all([a.ready, b.ready]);
    assert.equal(readyA.ready, true, `A not ready: ${JSON.stringify(readyA.calls)}`);
    assert.equal(readyB.ready, true, `B not ready: ${JSON.stringify(readyB.calls)}`);
    const stateAFile = join(homeA, 'dsh-desk-kid', 'state.json');
    const stateBFile = join(homeB, 'dsh-desk-kid', 'state.json');
    const stateA = JSON.parse(readFileSync(stateAFile, 'utf8'));
    const stateB = JSON.parse(readFileSync(stateBFile, 'utf8'));
    assert.match(stateA.kxPub, /^[A-Za-z0-9+/=]{20,}$/, 'node generates an X25519 public key');
    assert.ok(stateA.kxPriv && stateA.kxPriv !== stateA.kxPub);
    assert.equal(stateA.allowOutgoing, true);
    assert.equal(stateA.allowIncoming, true);
    assert.notEqual(stateA.instanceId, stateB.instanceId);

    const statusA0 = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.deepEqual(statusA0.localPetIds, ['main']);
    assert.equal(statusA0.localPets[0].name, '大肥鱼');
    assert.ok(statusA0.httpPort > 0);
    const statusB0 = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.deepEqual(statusB0.localPetIds, ['main']);
    const displayB0 = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal(displayB0.localPets.length, 1);
    assert.deepEqual(displayB0.guests, []);

    // Before any discovery: no neighbors, and old pairing endpoints are gone.
    const nbEmpty = (await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
    assert.equal(nbEmpty.total, 0);
    assert.equal(nbEmpty.policy.allowOutgoing, true);
    assert.equal(nbEmpty.policy.allowIncoming, true);
    assert.equal((await call(readyB.origin, 'POST', '/dsh-desk-kid/pair/start', {})).status, 400);
    assert.equal((await call(readyB.origin, 'POST', '/dsh-desk-kid/pair/code', { code: '123456' })).status, 400);

    // Automatic discovery: each side receives the other's beacon and the ECDH-signed hello confirms online.
    await sendBeacon(portA, stateB, statusB0.httpPort, 'Mac-B');
    await sendBeacon(portB, stateA, statusA0.httpPort, 'Mac-A');
    const nbB = await waitFor(async () => {
      const r = (await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
      return r.total === 1 && r.onlineCount === 1 ? r : null;
    });
    assert.ok(nbB, 'B should automatically discover A without any pairing code');
    assert.equal(nbB.neighbors[0].deviceName, 'Mac-A');
    assert.equal(nbB.neighbors[0].name, 'Mac-A');
    assert.equal(nbB.neighbors[0].customName, false);
    assert.equal(nbB.neighbors[0].accepting, true);
    const displayBInfo = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal(displayBInfo.canGoOut, true, 'right-click 出去玩 is enabled when outgoing is allowed');
    assert.ok(displayBInfo.neighbors.some((n) => n.instanceId === stateA.instanceId && n.name === 'Mac-A' && n.accepting === true), 'desktop menu gets online accepting neighbors');
    const nbAOnline = await waitFor(async () => {
      const r = (await call(readyA.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
      return r.total === 1 && r.onlineCount === 1 ? r : null;
    });
    assert.ok(nbAOnline, 'A should automatically discover B too');
    const persisted = JSON.parse(readFileSync(stateBFile, 'utf8'));
    assert.equal(persisted.peers[stateA.instanceId].kxPub, stateA.kxPub, 'peer key is pinned to X25519 public key');
    // A forged beacon with the same instanceId but another key is ignored.
    const impostor = { ...stateA, kxPub: stateB.kxPub };
    await sendBeacon(portB, impostor, statusA0.httpPort, 'Evil');
    await new Promise((r) => setTimeout(r, 150));
    const nbAfterImpostor = (await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
    assert.equal(nbAfterImpostor.neighbors[0].name, 'Mac-A');

    // Self name is editable; blank resets to the real computer name.
    const selfRenamed = await call(readyB.origin, 'POST', '/dsh-desk-kid/self/rename', { name: '  小蓝家  ' });
    assert.equal(selfRenamed.body.ok, true);
    assert.equal(selfRenamed.body.self.deviceName, '小蓝家');
    assert.equal(selfRenamed.body.self.customName, true);
    const selfReset = await call(readyB.origin, 'POST', '/dsh-desk-kid/self/rename', { name: '   ' });
    assert.equal(selfReset.body.self.deviceName, systemDeviceName());
    assert.equal(selfReset.body.self.customName, false);
    assert.notEqual(selfReset.body.self.deviceName, 'bogon');
    // Back to a fixed test name for the remaining assertions.
    await call(readyB.origin, 'POST', '/dsh-desk-kid/self/rename', { name: 'Mac-B' });

    // Neighbor nickname: default machine name, rename persists across heartbeats, blank resets.
    const renamed = await call(readyB.origin, 'POST', '/dsh-desk-kid/neighbors/rename', { instanceId: stateA.instanceId, name: '  阿鲸家  ' });
    assert.equal(renamed.body.renamed.name, '阿鲸家');
    await call(readyB.origin, 'POST', '/dsh-desk-kid/poll', {});
    const nbRenamed = (await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
    assert.equal(nbRenamed.neighbors[0].name, '阿鲸家');
    assert.equal(nbRenamed.neighbors[0].customName, true);
    const reset = await call(readyB.origin, 'POST', '/dsh-desk-kid/neighbors/rename', { instanceId: stateA.instanceId, name: '   ' });
    assert.equal(reset.body.renamed.name, 'Mac-A');
    assert.equal(reset.body.neighbors[0].customName, false);
    assert.equal((await call(readyB.origin, 'POST', '/dsh-desk-kid/neighbors/rename', { instanceId: 'nope', name: 'x' })).body.ok, false);
    await call(readyB.origin, 'POST', '/dsh-desk-kid/neighbors/rename', { instanceId: stateA.instanceId, name: '阿鲸家' });

    const inspectA = async () => (await call(readyA.origin, 'GET', '/test/inspect')).body;

    // Auto-roam / DND / work-link policy fields persist and DND blocks both leaving and receiving.
    const policySet = await call(readyB.origin, 'POST', '/dsh-desk-kid/policy', { autoRoam: true, autoRoamAfterMinutes: 15, autoVisitMinutes: 10, dndEnabled: true, workLinkEnabled: false });
    assert.equal(policySet.body.policy.autoRoam, true);
    assert.equal(policySet.body.policy.autoRoamAfterMinutes, 15);
    assert.equal(policySet.body.policy.autoVisitMinutes, 10);
    assert.equal(policySet.body.policy.dndEnabled, true);
    assert.equal(policySet.body.policy.workLinkEnabled, false);
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body.canGoOut, false, 'DND disables going out');
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body.dndEnabled, true);
    const dndDenied = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(dndDenied.body.ok, false);
    assert.equal(dndDenied.body.reason, 'dnd');
    await call(readyA.origin, 'POST', '/dsh-desk-kid/policy', { dndEnabled: true });
    await call(readyB.origin, 'POST', '/dsh-desk-kid/policy', { dndEnabled: false, workLinkEnabled: true, autoRoam: false });
    await call(readyB.origin, 'POST', '/dsh-desk-kid/poll', {});
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body.neighbors[0].accepting, false, 'neighbor DND shows as not accepting');
    const dndTarget = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(dndTarget.body.reason, 'dnd');
    await call(readyA.origin, 'POST', '/dsh-desk-kid/policy', { dndEnabled: false });
    await call(readyB.origin, 'POST', '/dsh-desk-kid/poll', {});

    // Switch 1: "允许到别人家串门" off -> B's pet cannot leave.
    const offOut = await call(readyB.origin, 'POST', '/dsh-desk-kid/policy', { allowOutgoing: false });
    assert.equal(offOut.body.ok, true);
    assert.equal(offOut.body.policy.allowOutgoing, false);
    assert.equal(offOut.body.policy.allowIncoming, true);
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body.canGoOut, false, '出去玩 entry is disabled when outgoing is off');
    const deniedOut = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(deniedOut.body.ok, false);
    assert.equal(deniedOut.body.reason, 'outgoing-disabled');
    assert.equal((await inspectA()).guests.length, 0);
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body.localPets.length, 1, 'pet stays visible at home when outgoing is off');
    const onOut = await call(readyB.origin, 'POST', '/dsh-desk-kid/policy', { allowOutgoing: true });
    assert.equal(onOut.body.policy.allowOutgoing, true);

    // Switch 2: "允许别人来我们家串门" off on A -> B is told "暂不接待" after the next heartbeat, and the visit is rejected.
    const offIn = await call(readyA.origin, 'POST', '/dsh-desk-kid/policy', { allowIncoming: false });
    assert.equal(offIn.body.policy.allowIncoming, false);
    assert.equal(offIn.body.policy.allowOutgoing, true);
    await call(readyB.origin, 'POST', '/dsh-desk-kid/poll', {});
    const nbClosed = (await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
    assert.equal(nbClosed.neighbors[0].accepting, false, 'neighbor card should reflect that A is not accepting visitors');
    const displayBClosed = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal(displayBClosed.neighbors.find((n) => n.instanceId === stateA.instanceId).accepting, false, 'desktop 出去玩 submenu marks A as 暂不接待');
    const deniedIn = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(deniedIn.body.ok, false);
    assert.equal(deniedIn.body.reason, 'incoming-disabled');
    assert.equal((await inspectA()).guests.length, 0);
    await call(readyA.origin, 'POST', '/dsh-desk-kid/policy', { allowIncoming: true });
    await call(readyB.origin, 'POST', '/dsh-desk-kid/poll', {});
    assert.equal((await call(readyB.origin, 'GET', '/dsh-desk-kid/neighbors')).body.neighbors[0].accepting, true);

    // B sends its pet to A (choose the renamed neighbor).
    const visit = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(visit.body.ok, true, `visit failed: ${JSON.stringify(visit.body)}`);
    assert.equal(visit.body.guestIds.length, 1);
    const afterVisit = await inspectA();
    assert.equal(afterVisit.localPets.length, 1, 'A keeps its own pet');
    assert.equal(afterVisit.guests.length, 1, 'A hosts one guest');
    assert.equal(afterVisit.guests[0].id, visit.body.guestIds[0]);
    assert.equal(afterVisit.guests[0].fromName, 'Mac-B');
    assert.equal(afterVisit.incomingVisits.active, true);

    // Source: pet is physically away -> hidden from source display.
    const displayB = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.deepEqual(displayB.localPets, [], 'away pet should not remain visible at home');
    assert.equal(displayB.away.length, 1);
    assert.equal(displayB.away[0].peerName, '阿鲸家');
    const statusBVisit = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.ok(statusBVisit.travelLog.some((c) => c.kind === 'departure'));
    assert.equal(Object.keys(statusBVisit.outgoingVisits).length, 1);

    // Target display: local pet + guest pet with arrival bubble.
    const displayA = await waitFor(async () => {
      const d = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
      return d.bubbles && d.bubbles.length ? d : null;
    });
    assert.ok(displayA, 'guest arrival should produce a bubble for the overlay');
    assert.equal(displayA.localPets.length, 1);
    assert.equal(displayA.guests.length, 1);
    assert.ok(displayA.bubbles.some((b) => b.petId === visit.body.guestIds[0] && String(b.text).includes('来啦')));

    // Automatic pet-to-pet greeting/reply: A's guest answers, B receives the reply (logged in travelLog).
    const statusB2 = await waitFor(async () => {
      const s = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
      return s.travelLog.some((c) => c.kind === 'chat');
    }) && (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.ok(statusB2, 'A auto-reply should reach B and be logged there');

    // B leaves a note on A: visible as a bubble on A's overlay.
    const said = await call(readyB.origin, 'POST', '/dsh-desk-kid/say', { instanceId: stateA.instanceId, text: '今晚吃什么呀', kind: 'note' });
    assert.equal(said.body.ok, true);
    const noted = await waitFor(async () => {
      const d = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
      return d.bubbles.some((b) => String(b.text).includes('今晚吃什么呀'));
    });
    assert.ok(noted, 'A overlay should display the note from B');

    // B recalls its pet: guest disappears from A, pet reappears at B with a welcome-home bubble.
    const recall = await call(readyB.origin, 'POST', '/dsh-desk-kid/recall', { instanceId: stateA.instanceId });
    assert.equal(recall.body.ok, true, `recall failed: ${JSON.stringify(recall.body)}`);
    const afterRecall = await inspectA();
    assert.equal(afterRecall.guests.length, 0);
    assert.equal(afterRecall.localPets.length, 1);
    assert.equal(afterRecall.incomingVisits.active, undefined);
    const displayBBack = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal(displayBBack.localPets.length, 1);
    assert.ok(displayBBack.bubbles.some((b) => b.text.includes('回来啦')), 'pet greets on returning home');
    const statusB3 = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.deepEqual(statusB3.outgoingVisits, {});

    // Travel journal: stats + timeline were built from real trips/postcards.
    const journal = (await call(readyB.origin, 'GET', '/dsh-desk-kid/journal')).body;
    assert.equal(journal.ok, true);
    assert.equal(journal.stats.totalTrips, 1);
    assert.equal(journal.stats.uniqueNeighbors, 1);
    assert.equal(journal.stats.mostVisited.name, '阿鲸家');
    assert.equal(journal.stats.mostVisited.count, 1);
    assert.ok(journal.stats.firstTripAt > 0);
    assert.ok(journal.entries.some((e) => e.kind === 'departure'), 'journal lists the departure postcard');
    // Feeding metadata is persisted on the host through the same store used by the desktop helper.
    const stateAAfter = JSON.parse(readFileSync(stateAFile, 'utf8'));
    assert.equal(typeof stateAAfter.petStats.affection, 'number');
    assert.ok(stateAAfter.friendships[stateB.instanceId], 'host keeps friendship ledger for B');
    assert.ok(stateAAfter.friendships[stateB.instanceId].visits >= 1);

    assert.match(a.errors() + b.errors(), /^$/);
  } finally {
    for (const node of [a, b]) {
      try { node.child.send('stop'); } catch { /* ignore */ }
    }
    await Promise.all([a, b].map((n) => new Promise((resolve) => {
      if (n.child.exitCode !== null) return resolve();
      const t = setTimeout(() => { try { n.child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
      n.child.once('exit', () => { clearTimeout(t); resolve(); });
    })));
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  }
});

test('a fresh install stays childless until POST /adopt', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-e2e-adopt-'));
  const port = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, tailnetImport: false, discoveryIntervalMs: 60000 };
  // DSH_DESK_KID_ADOPT=0 → do not pre-adopt: exercise the untouched first-run state.
  const node = spawnNode(home, 'Adopt', { ...base, pairingPort: port }, { DSH_DESK_KID_ADOPT: '0' });
  try {
    const ready = await node.ready;
    assert.ok(ready, 'plugin booted');
    const origin = ready.origin;

    const before = await call(origin, 'GET', '/dsh-desk-kid/display');
    assert.equal(before.body.adopted, false, 'install reports not adopted');
    assert.deepEqual(before.body.localPets, [], 'nothing on screen before adopting');
    assert.equal(before.body.canGoOut, false);

    // Kid actions are refused before adoption.
    const roam = await call(origin, 'POST', '/dsh-desk-kid/roam', { instanceId: 'whoever' });
    assert.equal(roam.body.reason, 'not-adopted');
    const renamed = await call(origin, 'POST', '/dsh-desk-kid/pet/rename', { name: '小豆' });
    assert.equal(renamed.body.reason, 'not-adopted');
    const chat = await call(origin, 'POST', '/dsh-desk-kid/kid/chat', { text: 'hello' });
    assert.equal(chat.body.reason, 'not-adopted');

    const adopted = await call(origin, 'POST', '/dsh-desk-kid/adopt', { name: '小豆' });
    assert.equal(adopted.body.ok, true);
    assert.equal(adopted.body.kidName, '小豆');

    const after = await call(origin, 'GET', '/dsh-desk-kid/display');
    assert.equal(after.body.adopted, true);
    assert.deepEqual(after.body.localPets.map((p) => p.name), ['小豆']);
    assert.equal(after.body.kidName, '小豆');
    // The greeting bubble is length-aware, never a 2.6s flash.
    const greet = (after.body.bubbles || []).find((b) => b.kind === 'greet');
    assert.ok(greet, 'adopt greets the parent');
    assert.ok(greet.expiresAt - greet.createdAt >= 4500, 'greeting stays long enough to read');

    // A neighbour sees this household's kid name and that there is a kid to visit.
    const status = await call(origin, 'GET', '/dsh-desk-kid/status');
    assert.equal(status.body.localPets[0].name, '小豆');

    const again = await call(origin, 'POST', '/dsh-desk-kid/adopt', {});
    assert.equal(again.body.reason, 'already-adopted');

  } finally {
    node.child.kill('SIGTERM');
    rmSync(home, { recursive: true, force: true });
  }
});

test('the host can send a visiting kid back to its own machine', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-e2e-host-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-e2e-host-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, tailnetImport: false, discoveryIntervalMs: 60000 };
  const a = spawnNode(homeA, 'HostA', { ...base, pairingPort: portA });
  const b = spawnNode(homeB, 'GuestB', { ...base, pairingPort: portB });
  try {
    const [readyA, readyB] = await Promise.all([a.ready, b.ready]);
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const statusA = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    const statusB = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    await sendBeacon(portA, stateB, statusB.httpPort, 'Mac-B');
    await sendBeacon(portB, stateA, statusA.httpPort, 'Mac-A');
    const seen = await waitFor(async () => {
      const r = (await call(readyA.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
      return (r.neighbors || []).some((n) => n.online) ? r : null;
    });
    assert.ok(seen, 'A should discover B');

    // B sends its kid to A.
    const visit = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(visit.body.ok, true, JSON.stringify(visit.body));
    const hosted = await waitFor(async () => {
      const d = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
      return d.guests.length ? d : null;
    });
    assert.ok(hosted, 'A should be hosting the guest');
    assert.equal(hosted.adopted, true);
    // The neighbour is marked as the one whose kid is on our sofa.
    const hostingPeer = (hosted.neighbors || []).find((n) => n.instanceId === stateB.instanceId);
    assert.equal(hostingPeer.hosting, true, 'display marks the visiting household');
    assert.equal(hostingPeer.accepting, false, 'going out is pointless while their kid is here');
    // The decision comes from our own guest list, not from the neighbour's heartbeat:
    // this test never exchanges a second hello, so the broadcast `away` is still false.
    assert.match(hostingPeer.hostingName, /^Mac-GuestB的.+$/, 'the guest is labelled as belonging to them');

    // Nothing to send home from B's side; A asks B to fetch its kid.
    const empty = await call(readyA.origin, 'POST', '/dsh-desk-kid/guests/send-home', { migrationId: 'nope' });
    assert.equal(empty.body.reason, 'unknown-visit');
    const sent = await call(readyA.origin, 'POST', '/dsh-desk-kid/guests/send-home', {});
    assert.equal(sent.body.ok, true, JSON.stringify(sent.body));

    const backHome = await waitFor(async () => {
      const d = (await call(readyB.origin, 'GET', '/dsh-desk-kid/display')).body;
      return d.localPets.length && !d.away.length ? d : null;
    });
    assert.ok(backHome, 'B should have its kid back home');
    const cleared = await call(readyA.origin, 'GET', '/dsh-desk-kid/display');
    assert.deepEqual(cleared.body.guests, [], 'A no longer hosts anyone');
    const journal = (await call(readyA.origin, 'GET', '/dsh-desk-kid/journal')).body;
    assert.ok(JSON.stringify(journal).includes('被送回家'), 'the send-home is written into the journal');
    // And now A's kid may go out.
    const after = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal((after.neighbors || []).find((n) => n.instanceId === stateB.instanceId).hosting, false);
    assert.equal((after.neighbors || []).find((n) => n.instanceId === stateB.instanceId).accepting, true);
  } finally {
    a.child.kill('SIGTERM');
    b.child.kill('SIGTERM');
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  }
});


test('at boot the plugin checks for a newer version and the kid announces it', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-e2e-update-'));
  const port = await freeUdpPort();
  // Fake "raw package.json" feed; the real one is raw.githubusercontent.com/.../main/package.json.
  const feedHit = [];
  const feed = createServer((req, res) => {
    feedHit.push(req.url);
    const body = JSON.stringify({ name: 'dsh-desk-kid', version: '9.9.9' });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  });
  await new Promise((r) => feed.listen(0, '127.0.0.1', r));
  const feedUrl = `http://127.0.0.1:${feed.address().port}/package.json`;
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, tailnetImport: false, discoveryIntervalMs: 60000 };
  const node = spawnNode(home, 'Update', { ...base, pairingPort: port }, {
    DSH_DESK_KID_UPDATE_FEED: feedUrl,
    DSH_DESK_KID_UPDATE_DELAY_MS: '100',
  });
  try {
    const ready = await node.ready;
    assert.equal(ready.ready, true, JSON.stringify(ready.calls));
    const next = await waitFor(async () => {
      const r = await call(ready.origin, 'GET', '/dsh-desk-kid/neighbors');
      return r.body && r.body.update && r.body.update.checkedAt ? r.body : null;
    }, 5000);
    assert.ok(next, 'the boot check should have run');
    assert.equal(feedHit.length, 1, 'exactly one startup request');
    assert.equal(next.update.latest, '9.9.9');
    assert.equal(next.update.hasUpdate, true);
    assert.equal(next.update.error, '');
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(next.update.current, pkg.version, 'compares against this installed package.json version');
    assert.equal(next.version, pkg.version);
    // The kid tells the parent via a bubble (fixtures are adopted with a pet at home).
    const disp = await call(ready.origin, 'GET', '/dsh-desk-kid/display');
    assert.ok((disp.body.bubbles || []).some((b) => String(b.text).includes('新版本 v9.9.9')), 'bubble announces the update');
  } finally {
    node.child.kill('SIGTERM');
    await new Promise((r) => feed.close(r)).catch(() => {});
    rmSync(home, { recursive: true, force: true });
  }
});

test('a visit auto-starts a chat on the host, and a host with a guest cannot go out', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-e2e-hostchat-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-e2e-hostchat-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, tailnetImport: false, discoveryIntervalMs: 60000, autoReply: true };
  const a = spawnNode(homeA, 'HostA', { ...base, pairingPort: portA });
  const b = spawnNode(homeB, 'GuestB', { ...base, pairingPort: portB });
  try {
    const [readyA, readyB] = await Promise.all([a.ready, b.ready]);
    assert.equal(readyA.ready && readyB.ready, true);
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const statusA = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    const statusB = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    await sendBeacon(portA, stateB, statusB.httpPort, 'Mac-B');
    await sendBeacon(portB, stateA, statusA.httpPort, 'Mac-A');
    const seen = await waitFor(async () => {
      const r = (await call(readyA.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
      return (r.neighbors || []).some((n) => n.online) ? r : null;
    });
    assert.ok(seen, 'A discovers B');

    // B's kid visits A: A is the host.
    const visit = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(visit.body.ok, true, JSON.stringify(visit.body));

    // 1) The host's own kid starts a conversation on its own (not just the canned greeting).
    const chat = await waitFor(async () => {
      const d = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
      return (d.travelLog || []).some((e) => e.kind === 'chat' && e.from !== 'Mac-B' && !String(e.text || '').includes('来串门啦')) ? d : null;
    }, 15000);
    assert.ok(chat, 'A should auto-start a chat when the guest arrives');
    const chatLines = chat.travelLog.filter((e) => e.kind === 'chat' && !String(e.text || '').includes('来串门啦'));
    assert.ok(chatLines.some((e) => e.from === '大肥鱼'), `host kid speaks first: ${JSON.stringify(chatLines.slice(0, 3))}`);

    // 2) While hosting, A cannot send its own kid out, and reports it in the payload.
    const disp = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
    assert.equal(disp.canGoOut, false, 'canGoOut is false while a guest is home');
    const refused = await call(readyA.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateB.instanceId });
    assert.equal(refused.body.ok, false);
    assert.equal(refused.body.reason, 'guests-home');
    assert.equal((await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body.localPets.length, 1, 'A kid stayed home');
  } finally {
    a.child.kill('SIGTERM');
    b.child.kill('SIGTERM');
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  }
});

test('a long visit keeps having interactions: every visitPlayMinutes the kids play a game', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-e2e-play-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-e2e-play-b-'));
  const portA = await freeUdpPort();
  const portB = await freeUdpPort();
  const base = { probeIntervalMs: 60000, peerTtlMs: 60000, tailnetImport: false, discoveryIntervalMs: 60000, autoReply: true };
  // Speed up the periodic game for the test (the real setting is in minutes).
  const a = spawnNode(homeA, 'PlayA', { ...base, pairingPort: portA }, { DSH_DESK_KID_VISIT_PLAY_MS: '2500' });
  const b = spawnNode(homeB, 'PlayB', { ...base, pairingPort: portB });
  try {
    const [readyA, readyB] = await Promise.all([a.ready, b.ready]);
    assert.equal(readyA.ready && readyB.ready, true);
    const stateA = JSON.parse(readFileSync(join(homeA, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const stateB = JSON.parse(readFileSync(join(homeB, 'dsh-desk-kid', 'state.json'), 'utf8'));
    const statusA = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    const statusB = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
    await sendBeacon(portA, stateB, statusB.httpPort, 'Mac-B');
    await sendBeacon(portB, stateA, statusA.httpPort, 'Mac-A');
    const seen = await waitFor(async () => {
      const r = (await call(readyA.origin, 'GET', '/dsh-desk-kid/neighbors')).body;
      return (r.neighbors || []).some((n) => n.online) ? r : null;
    });
    assert.ok(seen, 'A discovers B');

    // The policy exposes the interval and accepts it.
    const pol = (await call(readyA.origin, 'POST', '/dsh-desk-kid/policy', { visitPlayMinutes: 5 })).body;
    assert.equal(pol.policy.visitPlayMinutes, 5);
    assert.equal(pol.ok, true);

    // B's kid visits A (A hosts). The periodic game timer runs on A.
    const visit = await call(readyB.origin, 'POST', '/dsh-desk-kid/roam', { instanceId: stateA.instanceId });
    assert.equal(visit.body.ok, true, JSON.stringify(visit.body));

    // After the opening round, the host's kid challenges the guest to rock-paper-scissors.
    const played = await waitFor(async () => {
      const s = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
      return (s.travelLog || []).some((e) => e.kind === 'game') ? s : null;
    }, 20000);
    assert.ok(played, 'a game should be played during the visit');
    const gameLines = played.travelLog.filter((e) => e.kind === 'game');
    assert.ok(gameLines.some((e) => /我出/.test(String(e.text || ''))), `game lines recorded: ${JSON.stringify(gameLines.slice(0, 4))}`);

    // Both kids speak on the host's screen: the guest pet shows the visitor's move, our
    // own pet shows our move. (Bubbles may expire quickly; check the recent ones.)
    const disp = (await call(readyA.origin, 'GET', '/dsh-desk-kid/display')).body;
    const guestId = visit.body.guestIds[0];
    const gameBubbles = (disp.bubbles || []).filter((b) => String(b.kind || '').startsWith('game-'));
    if (gameBubbles.length) {
      assert.ok(gameBubbles.some((b) => b.petId === guestId), `guest pet says its move: ${JSON.stringify(gameBubbles.map((b) => [b.petId, b.kind, b.text]))}`);
      assert.ok(gameBubbles.some((b) => b.petId === 'main'), `host kid says its move: ${JSON.stringify(gameBubbles.map((b) => [b.petId, b.kind, b.text]))} / all=${JSON.stringify((disp.bubbles || []).map((b) => [b.petId, b.kind]))}`);
    }

    // It repeats: wait for a second game round to be recorded on the visitor's machine too.
    const visitedLog = await waitFor(async () => {
      const s = (await call(readyB.origin, 'GET', '/dsh-desk-kid/status')).body;
      return (s.travelLog || []).filter((e) => e.kind === 'game').length >= 2 ? s : null;
    }, 15000);
    assert.ok(visitedLog, 'the visitor machine also records the games (and they repeat)');
    // No pending/duplicate crash: a recalled visit stops the mini-games.
    const sent = await call(readyA.origin, 'POST', '/dsh-desk-kid/guests/send-home', {});
    assert.equal(sent.body.ok, true, JSON.stringify(sent.body));
    await waitFor(async () => {
      const s = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
      return !s.incomingVisits?.visits || Object.keys(s.incomingVisits.visits).length === 0;
    }, 8000);
    const afterRecall = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    const gamesAtRecall = (afterRecall.travelLog || []).filter((e) => e.kind === 'game').length;
    await new Promise((r) => setTimeout(r, 4000));
    const later = (await call(readyA.origin, 'GET', '/dsh-desk-kid/status')).body;
    assert.equal((later.travelLog || []).filter((e) => e.kind === 'game').length, gamesAtRecall, 'no games after the visit ended');
  } finally {
    const stop = (n) => new Promise((r) => { const t = setTimeout(r, 1500); n.child.once('exit', () => { clearTimeout(t); r(); }); n.child.kill('SIGTERM'); });
    await Promise.all([stop(a), stop(b)]);
    await new Promise((r) => setTimeout(r, 200));
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  }
});
