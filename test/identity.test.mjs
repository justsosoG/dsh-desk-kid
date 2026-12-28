import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore, derivePairKey, systemDeviceName } from '../lib/identity.js';

test('pairing code is single-use and derives matching keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-id-'));
  try {
    const a = new IdentityStore(join(dir, 'a.json'));
    const code = a.startPairing(Date.now(), 600000);
    assert.match(code, /^\d{6}$/);
    assert.equal(a.checkPairingCode(code), true);
    assert.equal(a.checkPairingCode('000000' === code ? '111111' : '000000'), false);
    const keyA = derivePairKey(code, 'nonceA', 'nonceB');
    const keyB = derivePairKey(code, 'nonceA', 'nonceB');
    assert.equal(keyA, keyB);
    assert.notEqual(derivePairKey(code, 'nonceB', 'nonceA'), keyA);
    a.consumePairingCode();
    assert.equal(a.checkPairingCode(code), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('peer upsert deduplicates addresses and persists travel log', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-id-'));
  try {
    const file = join(dir, 'state.json');
    const a = new IdentityStore(file);
    const peer = a.upsertPeer({
      instanceId: 'peer-b',
      deviceName: 'MacBook-B',
      addresses: ['192.168.1.10:57341'],
    }, 'key-1');
    assert.equal(peer.deviceName, 'MacBook-B');
    a.upsertPeer({ instanceId: 'peer-b', addresses: ['100.1.2.3:57341', '192.168.1.10:57341'] }, 'key-1');
    assert.equal(a.state.peers['peer-b'].addresses.length, 2);
    assert.equal(a.setPeerAlias('peer-b', ' 阿鲸家 ').alias, '阿鲸家');
    // Heartbeats / re-upserts must keep the user's nickname.
    a.upsertPeer({ instanceId: 'peer-b', deviceName: 'MacBook-B', addresses: ['100.1.2.3:57341'] }, 'key-1');
    assert.equal(a.state.peers['peer-b'].alias, '阿鲸家');
    a.addPostcard({ kind: 'visit', from: 'MacBook-B' });
    const reloaded = new IdentityStore(file);
    assert.equal(reloaded.state.peers['peer-b'].deviceName, 'MacBook-B');
    assert.equal(reloaded.state.peers['peer-b'].alias, '阿鲸家');
    assert.equal(reloaded.setPeerAlias('peer-b', '   ').alias, '');
    assert.equal(reloaded.setPeerAlias('missing', 'x'), null);
    assert.equal(reloaded.state.travelLog.length, 1);
    assert.equal(reloaded.state.instanceId, a.state.instanceId);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('legacy companion state is migrated once: device identity and paired neighbors survive, default pet is seeded', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-id-'));
  try {
    const legacy = join(dir, 'legacy.json');
    writeFileSync(legacy, JSON.stringify({
      instanceId: 'old-instance-id',
      deviceName: 'Old-Mac',
      sharedKey: 'old-shared-key',
      peers: { 'peer-1': { instanceId: 'peer-1', deviceName: 'Mac-B', alias: '阿鲸家', addresses: ['192.168.1.9:1234'], lastSeen: 1 } },
      travelLog: [],
    }));
    const freshFile = join(dir, 'new', 'state.json');
    const store = new IdentityStore(freshFile, legacy);
    assert.equal(store.state.instanceId, 'old-instance-id');
    assert.equal(store.state.deviceName, 'Old-Mac');
    assert.equal(store.state.peers['peer-1'].alias, '阿鲸家');
    assert.deepEqual(store.state.localPets.map((p) => p.id), ['main']);
    assert.deepEqual(store.state.guests, []);
    assert.deepEqual(store.state.bubbles, []);
    assert.equal(existsSync(freshFile), true, 'migrated state is written to the new plugin data directory');
    assert.equal(JSON.parse(readFileSync(freshFile, 'utf8')).instanceId, 'old-instance-id');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hostname placeholder bogon is replaced by the real computer name; keys and switches persist', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-kid-id-'));
  try {
    const file = join(dir, 'state.json');
    // Old state: only the reverse-DNS placeholder as device name, no X25519 keys, no switches.
    writeFileSync(file, JSON.stringify({ instanceId: 'legacy-id', deviceName: 'bogon', sharedKey: 'legacy-shared-key', peers: {} }));
    const store = new IdentityStore(file);
    assert.equal(store.state.deviceName, systemDeviceName());
    assert.notEqual(store.state.deviceName, 'bogon');
    assert.equal(store.state.deviceNameCustom, false);
    assert.match(store.state.kxPub, /^[A-Za-z0-9+/=]{20,}$/);
    assert.ok(store.state.kxPriv);
    assert.equal(store.state.allowOutgoing, true);
    assert.equal(store.state.allowIncoming, true);

    const reloaded = new IdentityStore(file);
    assert.equal(reloaded.state.kxPub, store.state.kxPub, 'generated identity key is persisted');
    assert.equal(reloaded.state.kxPriv, store.state.kxPriv);

    const offOut = reloaded.setPolicy({ allowOutgoing: false });
    assert.equal(offOut.allowOutgoing, false);
    assert.equal(offOut.allowIncoming, true);
    const offBoth = reloaded.setPolicy({ allowIncoming: false });
    assert.equal(offBoth.allowOutgoing, false);
    assert.equal(offBoth.allowIncoming, false);
    assert.equal(offBoth.autoRoam, false);
    assert.equal(offBoth.dndEnabled, false);
    assert.equal(reloaded.setPolicy({ allowOutgoing: 'yes' }).allowOutgoing, false, 'non-boolean is ignored');
    const reloaded2 = new IdentityStore(file);
    assert.equal(reloaded2.state.allowOutgoing, false);
    assert.equal(reloaded2.state.allowIncoming, false);

    // Custom local name persists; blank resets to the system computer name.
    assert.deepEqual(reloaded2.setDeviceName(' 小蓝家 '), { deviceName: '小蓝家', custom: true });
    const reloaded3 = new IdentityStore(file);
    assert.equal(reloaded3.state.deviceName, '小蓝家');
    assert.equal(reloaded3.state.deviceNameCustom, true);
    assert.deepEqual(reloaded3.setDeviceName('   '), { deviceName: systemDeviceName(), custom: false });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('peer records keep the neighbor kid name', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-kidname-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    store.upsertPeer({ instanceId: 'p1', deviceName: 'pet-roam-test', addresses: ['10.0.0.2:7342'] }, 'k', Date.now(), { kidName: '小蓝' });
    assert.equal(store.state.peers.p1.kidName, '小蓝');
    // A later heartbeat without kidName keeps the last known one.
    store.upsertPeer({ instanceId: 'p1', deviceName: 'pet-roam-test', addresses: ['10.0.0.2:7342'] }, 'k', Date.now(), {});
    assert.equal(store.state.peers.p1.kidName, '小蓝');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a fresh install has no kid until the parent adopts one', () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-adopt-'));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    const first = new IdentityStore(undefined, undefined, { adoptGate: true });
    assert.equal(first.isAdopted(), false);
    assert.deepEqual(first.state.localPets, []);
    assert.deepEqual(first.availableLocalPets(), []);
    assert.equal(first.setLocalPetName('小豆'), null, 'nothing to rename before adopting');
    assert.equal(first.adopt('  '.repeat(20) + 'a'.repeat(25)).ok, false, 'name too long');

    assert.equal(first.adopt('  ').kidName, '大肥鱼', 'empty name keeps the default');
    assert.equal(first.isAdopted(), true);
    assert.deepEqual(first.availableLocalPets().map((p) => p.name), ['大肥鱼']);

    const second = new IdentityStore(undefined, undefined, { adoptGate: true });
    assert.equal(second.isAdopted(), true, 'adoption survives a restart');
    assert.equal(second.state.localPets[0].name, '大肥鱼');
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
});

test('an existing install keeps the kid it already had (upgrade is not a reset)', () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-legacy-'));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  try {
    mkdirSync(join(home, 'dsh-desk-kid'), { recursive: true });
    // A pre-adoption state file: has a pet, has no `adopted` field.
    writeFileSync(join(home, 'dsh-desk-kid', 'state.json'), JSON.stringify({
      instanceId: 'legacy-1',
      localPets: [{ id: 'main', name: '老名', kind: 'whale', color: '#5bb8e6' }],
    }));
    const store = new IdentityStore(undefined, undefined, { adoptGate: true });
    assert.equal(store.isAdopted(), true);
    assert.equal(store.state.localPets[0].name, '老名');
    assert.match(readFileSync(join(home, 'dsh-desk-kid', 'state.json'), 'utf8'), /"adopted":\s*true/, 'adoption is persisted');
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
});
