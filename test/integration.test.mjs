import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { derivePeerKey } from '../lib/kx.js';
import { createRoamServer } from '../lib/server.js';
import { createDiscovery } from '../lib/discovery.js';
import { createTransfer } from '../lib/transfer.js';
import { createChat } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { randomNonce, signMessage } from '../lib/crypto.js';

function makeNode(home, name, extraPet) {
  const identity = new IdentityStore(join(home, `${name}.json`));
  identity.state.deviceName = name;
  if (extraPet) identity.state.localPets.push(extraPet);
  const config = normalizeConfig({ autoAcceptPaired: true, autoReply: false });
  let server;
  const getLocalPetIds = () => identity.availableLocalPets().map((p) => p.id);
  const discovery = createDiscovery({ identity, config, getHttpPort: () => server?.getPort() || 0 });
  const transfer = createTransfer({ identity, config });
  const chat = createChat({ identity, config, ctx: {}, getLocalPetIds });
  server = createRoamServer({
    identity, config, discovery, transfer, chat, getLocalPetIds,
    localToken: 'helper-secret',
    localDisplay: () => ({ ok: true, localPets: identity.availableLocalPets(), guests: identity.guestPets(), bubbles: identity.activeBubbles(), desktopActive: true }),
    localVisit: async (payload) => ({ ok: true, reason: 'test-stub', visited: payload?.instanceId }),
  });
  return { identity, config, discovery, transfer, chat, server };
}

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
}

test('a visit is refused when the host has nobody home, and the guest returns', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-roam-hostaway-'));
  const a = makeNode(home, 'Mac-A');
  const b = makeNode(home, 'Mac-B');
  try {
    await a.server.start();
    await b.server.start();
    const addrB = `127.0.0.1:${b.server.getPort()}`;
    const shared = derivePeerKey(a.identity.state.kxPriv, b.identity.state.kxPub);
    // Pair first: a hello registers A in B's peer table (offer needs a known peer).
    const hello = await post(`http://${addrB}/roam/hello`, a.discovery.signedBase({ t: 'hello' }, shared));
    assert.equal(hello.ok, true);

    // Baseline: host home, offer accepted.
    const bundleHome = await a.transfer.snapshot(['main']);
    const offerHome = await post(`http://${addrB}/roam/offer`, a.discovery.signedBase({ t: 'offer', migrationId: bundleHome.migrationId, petIds: bundleHome.petIds }, shared));
    assert.equal(offerHome.accepted, true);
    const transferHome = await post(`http://${addrB}/roam/transfer`, a.discovery.signedBase({ t: 'transfer', migrationId: bundleHome.migrationId, bundle: bundleHome }, shared));
    assert.equal(transferHome.ok, true);

    // Now the host sends its own kid out (it becomes a guest elsewhere) and asks a new visitor in.
    // A fresh visitor C offers + transfers; the host now has no local pet home.
    b.identity.state.outgoingVisits['b-away'] = { peerInstanceId: 'whoever', peerName: 'elsewhere', petIds: ['main'], guestIds: [], startedAt: Date.now(), auto: false, autoReturnAt: 0 };
    b.identity.save();
    assert.deepEqual(b.identity.availableLocalPets(), [], 'host has nobody home');
    const guestsBefore = (b.identity.state.guests || []).length;
    const bundleAway = await a.transfer.snapshot(['main']);
    const offerAway = await post(`http://${addrB}/roam/offer`, a.discovery.signedBase({ t: 'offer', migrationId: bundleAway.migrationId, petIds: bundleAway.petIds }, shared));
    assert.equal(offerAway.accepted, undefined);
    assert.equal(offerAway.ok, false);
    assert.equal(offerAway.reason, 'host-away');
    // Even if a client ignores the offer result and pushes a transfer, arrival is refused too.
    const transferAway = await post(`http://${addrB}/roam/transfer`, a.discovery.signedBase({ t: 'transfer', migrationId: bundleAway.migrationId, bundle: bundleAway }, shared));
    assert.equal(transferAway.ok, false);
    assert.equal(transferAway.reason, 'host-away');
    assert.equal((b.identity.state.guests || []).length, guestsBefore, 'no new stranded guest is created');

    // addReturnNote records a 'return' journal entry.
    a.identity.addReturnNote('Mac-B', '到了才发现 TA 家的孩子不在家');
    assert.equal(a.identity.state.travelLog[0].kind, 'return');
    assert.equal(a.identity.state.travelLog[0].to, 'Mac-B');
  } finally {
    await a.server.stop();
    await b.server.stop();
    rmSync(home, { recursive: true, force: true });
  }
});

test('two standalone nodes: pair, send two pets, greet via bubble, chat and recall', async () => {
  const home = mkdtempSync(join(tmpdir(), 'pet-roam-e2e-'));
  const a = makeNode(home, 'Mac-A', { id: 'second', name: '小肥鱼', kind: 'cat', color: '#ffb4c8' });
  const b = makeNode(home, 'Mac-B');
  try {
    await a.server.start();
    await b.server.start();
    const addrA = `127.0.0.1:${a.server.getPort()}`;
    const addrB = `127.0.0.1:${b.server.getPort()}`;

    // Loopback helper endpoint is token-protected and read-only.
    const noToken = await fetch(`http://${addrA}/local/display`);
    assert.equal(noToken.status, 401);
    const badMethod = await fetch(`http://${addrA}/local/display`, { headers: { 'x-dsh-pet-roam-token': 'helper-secret' } });
    assert.equal(badMethod.status, 200);
    const helperView = await badMethod.json();
    assert.equal(helperView.ok, true);
    assert.equal(helperView.localPets.length, 2);
    assert.equal(helperView.desktopActive, true);
    const visitNoToken = await post(`http://${addrA}/local/roam`, { instanceId: 'nobody' });
    assert.equal(visitNoToken.ok, false);
    const visit = await fetch(`http://${addrA}/local/roam`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-dsh-pet-roam-token': 'helper-secret' },
      body: JSON.stringify({ instanceId: 'peer-1' }),
    });
    assert.equal(visit.status, 200);
    assert.deepEqual(await visit.json(), { ok: true, reason: 'test-stub', visited: 'peer-1' });

    // No pairing codes: X25519 keys derive the same pairwise HMAC key on both sides.
    const shared = derivePeerKey(a.identity.state.kxPriv, b.identity.state.kxPub);
    assert.equal(shared, derivePeerKey(b.identity.state.kxPriv, a.identity.state.kxPub));
    // Cross-segment first contact: A has never met B, but a static peer address is enough to
    // exchange X25519 keys over signed unicast hello and pin the peer.
    b.identity.state.peers = {};
    const staticA = createDiscovery({
      identity: a.identity, config: normalizeConfig({ staticPeers: [addrB] }),
      getHttpPort: () => a.server.getPort(),
    });
    await staticA.probePeers();
    const learned = a.identity.state.peers[b.identity.state.instanceId];
    assert.ok(learned, 'static peer discovered via unicast hello');
    assert.equal(learned.kxPub, b.identity.state.kxPub);
    assert.equal(a.identity.peerKey(b.identity.state.instanceId), shared);
    staticA.stop();
    const hello = await post(`http://${addrB}/roam/hello`, a.discovery.signedBase({ pets: ['main', 'second'] }, shared));
    assert.equal(hello.ok, true);
    assert.equal(hello.instanceId, b.identity.state.instanceId);
    assert.equal(b.identity.state.peers[a.identity.state.instanceId].kxPub, a.identity.state.kxPub, 'B learned A from hello and pinned its key');
    assert.equal(hello.allowIncoming, true);
    a.identity.upsertPeer({ instanceId: b.identity.state.instanceId, deviceName: b.identity.state.deviceName, addresses: [addrB] }, shared, Date.now(), { kxPub: b.identity.state.kxPub });
    // Legacy pairing endpoint is gone.
    assert.equal((await post(`http://${addrA}/roam/pair/begin`, {})).ok, false);

    const bundle = await a.transfer.snapshot(['main', 'second']);
    const offer = await post(`http://${addrB}/roam/offer`, a.discovery.signedBase({ t: 'offer', migrationId: bundle.migrationId, petIds: bundle.petIds }, shared));
    assert.equal(offer.accepted, true);
    const moved = await post(`http://${addrB}/roam/transfer`, a.discovery.signedBase({ t: 'transfer', migrationId: bundle.migrationId, bundle }, shared));
    assert.equal(moved.ok, true);
    assert.equal(moved.guestIds.length, 2);
    assert.equal(b.identity.guestPets().length, 2);
    assert.equal(b.identity.state.guests[1].kind, 'cat');
    assert.equal(b.identity.activeBubbles().length, 2);
    assert.equal(a.identity.availableLocalPets().length, 2, 'source keeps its pets until it records the visit');

    const talk = await post(`http://${addrB}/roam/talk`, signMessage({
      t: 'pet.message', v: 1, instanceId: a.identity.state.instanceId,
      from: { instanceId: a.identity.state.instanceId, name: '大肥鱼', petId: 'main' },
      to: { instanceId: b.identity.state.instanceId, petId: 'main' },
      kind: 'note', text: '我来串门啦', seq: 1, ts: Date.now(), nonce: randomNonce(),
    }, shared));
    assert.equal(talk.ok, true);
    const bubble = b.identity.activeBubbles().find((x) => x.text.includes('我来串门啦'));
    assert.ok(bubble, 'chat message must appear as an overlay bubble');
    assert.ok(moved.guestIds.includes(bubble.petId), 'a visiting guest answers the note');

    // Gift: arrives as a gift bubble and bumps the host's received-gift ledger.
    const beforeGifts = b.identity.state.friendships[a.identity.state.instanceId]?.giftsReceived || 0;
    const giftSent = await a.chat.sayTo(b.identity.state.instanceId, '🧋 请你喝奶茶', { kind: 'gift' });
    assert.equal(giftSent, true);
    const giftBubble = b.identity.activeBubbles().find((x) => x.kind === 'gift');
    assert.ok(giftBubble && giftBubble.text.includes('🎁') && giftBubble.text.includes('奶茶'));
    assert.equal(b.identity.state.friendships[a.identity.state.instanceId].giftsReceived, beforeGifts + 1);
    assert.ok(b.identity.state.travelLog.some((e) => e.kind === 'gift'));

    // Rock-paper-scissors: B answers with a random move and both pets get result bubbles.
    const gameSent = await a.chat.playGame(b.identity.state.instanceId, 'rock');
    assert.equal(gameSent.ok, true);
    const gameB = () => b.identity.activeBubbles().find((x) => String(x.kind).startsWith('game-'));
    const gameA = () => a.identity.activeBubbles().find((x) => String(x.kind).startsWith('game-'));
    const deadline = Date.now() + 2000;
    while ((!gameB() || !gameA()) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
    assert.ok(gameB(), 'host pet shows game result');
    assert.ok(gameA(), 'sender pet gets the result reply');
    assert.match(gameA().text, /石头|剪刀|布/);
    assert.equal(b.identity.state.friendships[a.identity.state.instanceId].games, 1);
    assert.equal(a.identity.state.friendships[b.identity.state.instanceId].games, 1);

    const recalled = await post(`http://${addrB}/roam/recall`, a.discovery.signedBase({ t: 'recall' }, shared));
    assert.equal(recalled.ok, true);
    assert.equal(b.identity.guestPets().length, 0);
  } finally {
    await a.server.stop();
    await b.server.stop();
    rmSync(home, { recursive: true, force: true });
  }
});
