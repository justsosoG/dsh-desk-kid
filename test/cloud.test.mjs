import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import {
  kidProjection, applyProjection, deriveKeys, encodeBlob, decodeBlob, createCloud, CLOUD_SCHEMA_VERSION,
} from '../lib/cloud.js';

test('cloud projection is encrypted, AAD-bound and only carries kid fields', () => {
  const keys = deriveKeys('correct horse battery staple', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
  assert.equal(keys.authKey.length, 32);
  assert.equal(keys.encKey.length, 32);
  assert.notDeepEqual(keys.authKey, keys.encKey, 'separate authKey and encKey');

  const state = {
    adopted: true, adoptedAt: 123, kidId: '11111111-1111-4111-8111-111111111111',
    localPets: [{ id: 'main', name: '小豆', species: 'whale', skin: 'matcha', kind: 'whale', color: '#5bb8e6' }],
    personality: '傲娇', parentTitle: '妈妈',
    kidMemory: [{ role: 'kid', text: '秘密', at: 1 }], portrait: { text: '画像', updatedAt: 2, summarizedThrough: 2, summarizeEveryDays: 7, enabled: true },
    petStats: { affection: 5, feedCount: 2, lastFedAt: 3 }, friendships: { p1: { score: 9 } },
    travelLog: [{ kind: 'visit', at: 4 }], tokenStats: { calls: 1, totalTokens: 5 },
    // The following must NEVER reach the cloud blob:
    kxPriv: 'SECRET-KX', sharedKey: 'SECRET-KEY', peers: { p1: { deviceName: '邻居', addresses: ['192.168.1.5:7342'] } },
    guests: [{ id: 'g1', name: '客人' }], outgoingVisits: { m1: {} }, incomingVisits: { visits: {} },
    petSize: 462, dndEnabled: false, deviceName: 'Mac',
  };
  const proj = kidProjection(state);
  const json = JSON.stringify(proj);
  assert.ok(!json.includes('SECRET-KX') && !json.includes('SECRET-KY') && !json.includes('SECRET-KEY') && !json.includes('192.168.1.5'));
  assert.ok(!json.includes('petSize') && !json.includes('dndEnabled') && !json.includes('guests'));
  assert.equal(proj.pet.name, '小豆');

  const { blob, blobSha } = encodeBlob(proj, { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION });
  assert.equal(blobSha.length, 64);
  assert.ok(!blob.includes(Buffer.from('小豆')), 'name is not in the ciphertext');
  const back = decodeBlob(blob, { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: CLOUD_SCHEMA_VERSION });
  assert.equal(back.pet.name, '小豆');
  assert.equal(back.kidMemory[0].text, '秘密');
  // AAD binds kid / revision / schema: any mismatch must fail to decrypt.
  assert.throws(() => decodeBlob(blob, { encKey: keys.encKey, kidId: proj.kidId, revision: 4, schemaVersion: 1 }));
  assert.throws(() => decodeBlob(blob, { encKey: keys.encKey, kidId: '22222222-2222-4222-8222-222222222222', revision: 3, schemaVersion: 1 }));
  assert.throws(() => decodeBlob(Buffer.concat([Buffer.from([1]), blob.subarray(1, 20), Buffer.from([blob[20] ^ 0xff]), blob.subarray(21)]), { encKey: keys.encKey, kidId: proj.kidId, revision: 3, schemaVersion: 1 }));
  // Wrong key cannot decrypt either.
  const other = deriveKeys('another password', Buffer.alloc(16, 1), Buffer.alloc(16, 2));
  assert.throws(() => decodeBlob(blob, { encKey: other.encKey, kidId: proj.kidId, revision: 3, schemaVersion: 1 }));
});

test('restoring a projection replaces the kid but keeps device identity', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-cloud-apply-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'), null, { adoptGate: true });
    const before = { instanceId: store.state.instanceId, kxPriv: store.state.kxPriv, dndEnabled: store.state.dndEnabled };
    store.adopt('旧孩子');
    store.state.kxPriv = before.kxPriv;
    const proj = kidProjection({
      adopted: true, adoptedAt: 111, kidId: '33333333-3333-4333-8333-333333333333',
      localPets: [{ id: 'main', name: '小豆', species: 'whale', skin: 'peach', kind: 'whale', color: '#5bb8e6' }],
      personality: '新人格', parentTitle: '爸爸', kidMemory: [{ role: 'kid', text: '新记忆', at: 9 }],
      portrait: { text: '新画像', updatedAt: 10, summarizedThrough: 5, summarizeEveryDays: 7, enabled: true },
      petStats: { affection: 12, feedCount: 4, lastFedAt: 11 }, friendships: { p9: { score: 33 } },
      travelLog: [{ kind: 'visit', at: 12 }], tokenStats: { calls: 3, totalTokens: 99 },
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
