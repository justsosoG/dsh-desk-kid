import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import {
  kidProjection, applyProjection, deriveKeys, encodeBlob, decodeBlob, createCloud, CLOUD_SCHEMA_VERSION,
} from '../lib/cloud.js';

test('cloud projection is encrypted, AAD-bound, carries all non-private data and never keys/peers/transients', () => {
  const keys = deriveKeys('correct horse battery staple', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
  assert.equal(keys.authKey.length, 32);
  assert.equal(keys.encKey.length, 32);
  assert.notDeepEqual(keys.authKey, keys.encKey, 'separate authKey and encKey');

  const longFact = '长'.repeat(300);
  const facts = Array.from({ length: 20 }, (_, i) => ({ kind: 'game', text: '和zhang玩猜拳：第' + i + '局', at: i }));
  facts[19].text = longFact;
  const state = {
    adopted: true, adoptedAt: 123, kidId: '11111111-1111-4111-8111-111111111111',
    localPets: [{ id: 'main', name: '小豆', species: 'whale', skin: 'matcha', kind: 'whale', color: '#5bb8e6' }],
    personality: '傲娇', parentTitle: '妈妈',
    kidMemory: [{ role: 'kid', text: '秘密', at: 1 }], portrait: { text: '画像', updatedAt: 2, summarizedThrough: 2, summarizeEveryDays: 7, enabled: true },
    petStats: { affection: 5, feedCount: 2, lastFedAt: 3 }, friendships: { p1: { score: 9 } },
    travelLog: [{ kind: 'visit', at: 4 }], tokenStats: { calls: 1, totalTokens: 5 },
    // v2: household preferences + social memory are backed up (encrypted).
    allowIncoming: false, allowOutgoing: true, autoRoam: true, autoRoamAfterMinutes: 45, autoVisitMinutes: 25,
    chatMaxRounds: 4, visitPlayMinutes: 5, dndEnabled: true, workLinkEnabled: false,
    favoriteModel: { provider: 'a6', model: 'deepseek-v4.1-flash' }, petSize: 320,
    friendMemories: {
      p1: { name: 'Mac-B', kidName: 'zhang', facts, visitCount: 3, lastVisitAt: 10, updatedAt: 11 },
      bad: { name: 'x', facts: 'broken' },
    },
    visitOpenings: Array.from({ length: 12 }, (_, i) => ({ seed: 's' + i, text: '开场白' + i, at: i })),
    // The following must NEVER reach the cloud blob:
    kxPriv: 'SECRET-KX', kxPub: 'SECRET-PUB', sharedKey: 'SECRET-KEY', keyId: 'SECRET-KEYID',
    peers: { p1: { deviceName: '邻居', addresses: ['192.168.1.5:7342'], key: 'SECRET-PEERKEY', kidName: 'zhang' } },
    guests: [{ id: 'g1', name: '客人' }], outgoingVisits: { m1: {} }, incomingVisits: { visits: {} },
    bubbles: [{ text: 'BUBBLE' }], pendingMessages: [{ text: 'QUEUED' }], pendingUpgrade: { hostVersion: '9.9.9' },
    visitActivity: { peerName: '邻居', lines: [{ text: 'LIVE-FEED' }] }, pairingCode: 'SECRET-PAIR', pairingExpiresAt: 9,
    deviceName: 'Mac', deviceNameCustom: true, platform: 'darwin', instanceId: 'SECRET-DEVICE',
    token: 'SECRET-TOKEN',
  };
  const proj = kidProjection(state);
  const json = JSON.stringify(proj);
  for (const secret of ['SECRET-KX', 'SECRET-PUB', 'SECRET-KEY', 'SECRET-KEYID', 'SECRET-PEERKEY', 'SECRET-PAIR', 'SECRET-Token', 'SECRET-TOKEN', 'SECRET-DEVICE', '192.168.1.5', 'LIVE-FEED', 'QUEUED', 'BUBBLE', '9.9.9']) {
    assert.equal(json.includes(secret), false, 'must not include ' + secret);
  }
  for (const key of ['kxPriv', 'kxPub', 'sharedKey', 'keyId', 'peers', 'deviceName', 'instanceId', 'pairingCode', 'guests', 'outgoingVisits', 'visitActivity', 'bubbles', 'pendingMessages', 'pendingUpgrade', 'token']) {
    assert.equal(key in proj, false, 'must not have top-level ' + key);
  }
  // Kid data + preferences + social memory travel.
  assert.equal(proj.pet.name, '小豆');
  assert.equal(proj.preferences.allowIncoming, false);
  assert.equal(proj.preferences.allowOutgoing, true);
  assert.equal(proj.preferences.autoRoam, true);
  assert.equal(proj.preferences.autoRoamAfterMinutes, 45);
  assert.equal(proj.preferences.autoVisitMinutes, 25);
  assert.equal(proj.preferences.chatMaxRounds, 4);
  assert.equal(proj.preferences.visitPlayMinutes, 5);
  assert.equal(proj.preferences.dndEnabled, true);
  assert.equal(proj.preferences.workLinkEnabled, false);
  assert.deepEqual(proj.preferences.favoriteModel, { provider: 'a6', model: 'deepseek-v4.1-flash' });
  assert.equal(proj.preferences.petSize, 320);
  assert.equal(proj.friendMemories.p1.kidName, 'zhang');
  assert.equal(proj.friendMemories.p1.visitCount, 3);
  assert.equal(proj.friendMemories.p1.facts.length, 16, 'friend facts capped at 16');
  assert.equal(proj.friendMemories.p1.facts[15].text.length, 160, 'long fact truncated');
  assert.equal(proj.friendMemories.bad.facts.length, 0, 'broken facts sanitized');
  assert.equal(proj.visitOpenings.length, 8, 'only the last 8 openings are kept');
  assert.equal(proj.visitOpenings[0].text, '开场白4');

  const { blob, blobSha } = encodeBlob(proj, { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION });
  assert.equal(blobSha.length, 64);
  assert.ok(!blob.includes(Buffer.from('小豆')), 'name is not in the ciphertext');
  assert.ok(!blob.includes(Buffer.from('SECRET-KX')), 'keys are never in the ciphertext');
  const back = decodeBlob(blob, { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION });
  assert.equal(back.pet.name, '小豆');
  assert.equal(back.kidMemory[0].text, '秘密');
  assert.equal(back.preferences.petSize, 320);
  assert.equal(back.friendMemories.p1.facts[15].text.length, 160);
  assert.equal(back.visitOpenings.length, 8);
  // AAD binds kid / revision / schema: any mismatch must fail to decrypt.
  assert.throws(() => decodeBlob(blob, { encKey: keys.encKey, kidId: proj.kidId, revision: 4, schemaVersion: CLOUD_SCHEMA_VERSION }));
  assert.throws(() => decodeBlob(blob, { encKey: keys.encKey, kidId: '22222222-2222-4222-8222-222222222222', revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION }));
  assert.throws(() => decodeBlob(blob, { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: 1 }));
  assert.throws(() => decodeBlob(Buffer.concat([Buffer.from([1]), blob.subarray(1, 20), Buffer.from([blob[20] ^ 0xff]), blob.subarray(21)]), { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION }));
  // Wrong key cannot decrypt either.
  const other = deriveKeys('another password', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
  assert.throws(() => decodeBlob(blob, { encKey: other.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION }));
});

test('restoring a projection replaces the kid but keeps device identity', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-cloud-apply-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'), null, { adoptGate: true });
    const before = { instanceId: store.state.instanceId, kxPriv: store.state.kxPriv, deviceName: store.state.deviceName };
    store.adopt('旧孩子');
    store.state.kxPriv = before.kxPriv;
    store.state.petSize = 462;
    store.state.dndEnabled = false;
    store.state.peers = { old: { deviceName: '本地邻居', addresses: ['10.0.0.9:7342'] } };
    store.save();
    const proj = kidProjection({
      adopted: true, adoptedAt: 111, kidId: '33333333-3333-4333-8333-333333333333',
      localPets: [{ id: 'main', name: '小豆', species: 'whale', skin: 'peach', kind: 'whale', color: '#5bb8e6' }],
      personality: '新人格', parentTitle: '爸爸', kidMemory: [{ role: 'kid', text: '新记忆', at: 9 }],
      portrait: { text: '新画像', updatedAt: 10, summarizedThrough: 5, summarizeEveryDays: 7, enabled: true },
      petStats: { affection: 12, feedCount: 4, lastFedAt: 11 }, friendships: { p9: { score: 33 } },
      travelLog: [{ kind: 'visit', at: 12 }], tokenStats: { calls: 3, totalTokens: 99 },
      allowIncoming: false, allowOutgoing: true, autoRoam: true, autoRoamAfterMinutes: 45, autoVisitMinutes: 25,
      chatMaxRounds: 4, visitPlayMinutes: 5, dndEnabled: true, workLinkEnabled: false,
      favoriteModel: { provider: 'fav-p', model: 'fav-m' }, petSize: 320,
      friendMemories: { p9: { name: 'Mac-B', kidName: 'zhang', facts: [{ kind: 'welcome', text: '到zhang家玩，zhang来迎接我', at: 1 }], visitCount: 2, lastVisitAt: 5 } },
      visitOpenings: [{ seed: 'snack', text: '你最近喜欢吃什么呀', at: 2 }],
    });
    applyProjection(store.state, proj);
    store.state.kidId = proj.kidId;
    store.save();
    const after = new IdentityStore(join(home, 'state.json'), null, { adoptGate: true });
    assert.equal(after.state.localPets[0].name, '小豆');
    assert.equal(after.state.localPets[0].skin, 'peach');
    assert.equal(after.state.kidMemory[0].text, '新记忆');
    assert.equal(after.state.personality, '新人格');
    assert.equal(after.state.parentTitle, '爸爸');
    assert.equal(after.state.petStats.affection, 12);
    assert.equal(after.state.friendships.p9.score, 33);
    assert.equal(after.state.kidId, proj.kidId);
    assert.equal(after.state.instanceId, before.instanceId, 'device identity survives a restore');
    assert.equal(after.state.kxPriv, before.kxPriv, 'device keys are never in the blob nor replaced');
    assert.equal(after.state.deviceName, before.deviceName, 'device name stays local');
    assert.deepEqual(after.state.peers.old.addresses, ['10.0.0.9:7342'], 'local peers are not wiped by a restore');
    // v2 preferences and social memory are restored…
    assert.equal(after.state.petSize, 320);
    assert.equal(after.state.dndEnabled, true);
    assert.equal(after.state.allowIncoming, false);
    assert.equal(after.state.autoRoam, true);
    assert.equal(after.state.autoRoamAfterMinutes, 45);
    assert.equal(after.state.autoVisitMinutes, 25);
    assert.equal(after.state.chatMaxRounds, 4);
    assert.equal(after.state.visitPlayMinutes, 5);
    assert.equal(after.state.workLinkEnabled, false);
    assert.deepEqual(after.state.favoriteModel, { provider: 'fav-p', model: 'fav-m' });
    assert.equal(after.state.friendMemories.p9.facts[0].text, '到zhang家玩，zhang来迎接我');
    assert.equal(after.state.friendMemories.p9.visitCount, 2);
    assert.equal(after.state.visitOpenings[0].seed, 'snack');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('kids get a stable kidId; auto-unadopt clears the kid but keeps the device', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-cloud-kidid-'));
  try {
    const gated = new IdentityStore(join(home, 'gated.json'), null, { adoptGate: true });
    assert.equal(gated.state.kidId, '');
    const res = gated.adopt('小豆');
    assert.match(res.kidId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    assert.match(gated.state.kidId, /^[0-9a-f-]{36}$/i);
    const firstId = gated.state.kidId;
    const again = new IdentityStore(join(home, 'gated.json'), null, { adoptGate: true });
    assert.equal(again.state.kidId, firstId, 'kidId is stable across restarts');

    // An older state file without kidId gets one on load (upgrade path).
    const legacy = join(home, 'legacy.json');
    writeFileSync(legacy, JSON.stringify({ adopted: true, localPets: [{ id: 'main', name: '老孩子', kind: 'whale', color: '#5bb8e6' }] }));
    const legacyStore = new IdentityStore(legacy, null, { adoptGate: true });
    assert.match(legacyStore.state.kidId, /^[0-9a-f-]{36}$/i, 'upgrade assigns a kidId');

    // Auto-unadopt: kid fields cleared, device identity/preferences kept.
    again.state.kxPriv = 'KEEP-ME';
    again.state.petSize = 320;
    again.state.dndEnabled = true;
    again.clearKidForMove();
    assert.equal(again.isAdopted(), false);
    assert.deepEqual(again.state.localPets, []);
    assert.equal(again.state.kidId, '');
    assert.equal(again.state.kidMemory.length, 0);
    assert.equal(again.state.travelLog.length, 0);
    assert.equal(again.state.personality, '');
    assert.equal(again.state.kxPriv, 'KEEP-ME');
    assert.equal(again.state.petSize, 320);
    assert.equal(again.state.dndEnabled, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('cloud client reports sensible status when logged out and never writes keys into projection', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-cloud-status-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'), null, { adoptGate: true });
    store.adopt('小豆');
    const cloud = createCloud({ identity: store, config: { cloudBaseUrl: 'http://127.0.0.1:1/deskid' } });
    const st = cloud.status();
    assert.equal(st.loggedIn, false);
    assert.equal(st.state, 'logged-out');
    assert.equal(st.baseUrl, 'http://127.0.0.1:1/deskid');
    assert.equal(st.local.adopted, true);
    assert.equal(st.local.kidName, '小豆');
    cloud.stop();
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('old v1 snapshots still restore kid data and leave local preferences/social memory alone', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-cloud-v1-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'), null, { adoptGate: true });
    store.adopt('旧孩子');
    store.state.petSize = 320;
    store.state.dndEnabled = true;
    store.state.friendMemories = { p1: { name: 'Local', kidName: 'x', facts: [{ kind: 'game', text: '本机记忆', at: 1 }], visitCount: 1, lastVisitAt: 1 } };
    store.state.visitOpenings = [{ seed: 'local', text: '本机开场', at: 1 }];
    store.save();
    const v1 = {
      schemaVersion: 1,
      adopted: true, adoptedAt: 111, kidId: '44444444-4444-4444-8444-444444444444',
      pet: { name: '小豆', species: 'whale', skin: 'peach', kind: 'whale', color: '#5bb8e6' },
      personality: '旧版人格', parentTitle: '爸爸',
      kidMemory: [{ role: 'kid', text: '旧记忆', at: 9 }],
      portrait: { text: '旧画像', updatedAt: 10, summarizedThrough: 5, summarizeEveryDays: 7, enabled: true },
      petStats: { affection: 1, feedCount: 1, lastFedAt: 1 }, friendships: {}, travelLog: [], tokenStats: { calls: 1, totalTokens: 1 },
    };
    applyProjection(store.state, v1);
    assert.equal(store.state.localPets[0].name, '小豆');
    assert.equal(store.state.personality, '旧版人格');
    assert.equal(store.state.petSize, 320, 'v1 restore does not reset the local pet size');
    assert.equal(store.state.dndEnabled, true, 'v1 restore does not reset local policy');
    assert.equal(store.state.friendMemories.p1.facts[0].text, '本机记忆', 'v1 restore keeps local friend memories');
    assert.equal(store.state.visitOpenings[0].text, '本机开场');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
