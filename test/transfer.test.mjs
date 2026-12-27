import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createTransfer, guestIdOf } from '../lib/transfer.js';
import { normalizeConfig } from '../lib/config.js';

test('one built-in pet: snapshot carries only the pet profile, host shows it as a guest and greets', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-home-'));
  try {
    const src = new IdentityStore(join(home, 'src.json'));
    const dst = new IdentityStore(join(home, 'dst.json'));
    const cfg = normalizeConfig({});
    const tA = createTransfer({ identity: src, config: cfg });
    const tB = createTransfer({ identity: dst, config: cfg });

    assert.deepEqual(src.availableLocalPets().map((p) => p.id), ['main']);
    const bundle = await tA.snapshot(['main']);
    assert.equal(bundle.pets.length, 1);
    assert.equal(bundle.pets[0].name, '大肥鱼');
    assert.equal('notes' in bundle, false, 'no notes/todos/whisper features anymore');

    const result = await tB.commitBundle(bundle);
    assert.equal(result.ok, true);
    const expectedId = guestIdOf(src.state.instanceId, 'main');
    assert.deepEqual(result.guestIds, [expectedId]);
    assert.equal(dst.state.guests.length, 1);
    assert.equal(dst.state.guests[0].name, `${src.state.deviceName}的大肥鱼`, 'guest pet name includes the source machine name');
    assert.equal(dst.state.guests[0].originalName, '大肥鱼');
    const aliasStore = new IdentityStore(join(home, 'dst2.json'));
    aliasStore.upsertPeer({ instanceId: src.state.instanceId, deviceName: 'bogon', addresses: ['192.168.1.2:1234'] }, 'key');
    aliasStore.setPeerAlias(src.state.instanceId, '阿鲸家');
    await createTransfer({ identity: aliasStore, config: cfg }).commitBundle(bundle);
    assert.equal(aliasStore.state.guests[0].name, '阿鲸家', 'custom neighbor nickname is used verbatim as the guest name');
    assert.equal(dst.state.guests[0].fromName, src.state.deviceName);
    assert.equal(dst.state.guests[0].kind, 'whale');
    assert.equal(dst.state.guests[0].fromInstanceId, src.state.instanceId);
    assert.deepEqual(dst.guestPets().map((p) => p.id), [expectedId]);
    assert.equal(dst.state.incomingVisits.active, true);
    assert.ok(dst.activeBubbles().some((b) => b.petId === expectedId && b.text.includes('来啦')));
    assert.ok(dst.state.travelLog.some((c) => c.kind === 'visit'));

    // A second visit while one is active is rejected without partial state.
    await assert.rejects(tB.commitBundle(bundle), /guest id conflict/);
    assert.equal(dst.state.guests.length, 1);

    const ended = await tB.endVisit({ sourceInstanceId: src.state.instanceId });
    assert.equal(ended.ok, true);
    assert.equal(dst.state.guests.length, 0);
    assert.equal(dst.state.incomingVisits.active, undefined);
    assert.equal(dst.state.bubbles.some((b) => b.petId === expectedId), false, 'guest bubbles are cleared with the guest');
    assert.equal(dst.availableLocalPets().length, 1, 'local pet is untouched by guests');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('invalid or oversized bundles are rejected atomically', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-home-'));
  try {
    const dst = new IdentityStore(join(home, 'dst.json'));
    const cfg = normalizeConfig({ maxBundleBytes: 65536 });
    const tB = createTransfer({ identity: dst, config: cfg });
    const base = {
      migrationId: 'm1', petIds: ['main'], from: { instanceId: '12345678-abcd', deviceName: 'Mac-A' },
      pets: [{ id: 'main', name: 'A', kind: 'whale', color: '#5bb8e6' }, { id: 'bad/id', name: 'B' }],
    };
    await assert.rejects(tB.commitBundle(base), /invalid pet/);
    assert.equal(dst.state.guests.length, 0);
    await assert.rejects(tB.commitBundle({ ...base, pets: [], migrationId: 'm2' }), /empty migration bundle/);
    assert.equal(dst.state.guests.length, 0);
    const big = { ...base, pets: [base.pets[0]], padding: 'x'.repeat(70000) };
    await assert.rejects(tB.commitBundle(big), /too large/);
    assert.equal(dst.state.guests.length, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('pet held away at source is hidden until recall; default pet fields are sanitized', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-home-'));
  try {
    const src = new IdentityStore(join(home, 'src.json'));
    src.state.outgoingVisits.m1 = { peerInstanceId: 'p', peerName: '阿鲸家', petIds: ['main'], guestIds: ['g'], startedAt: Date.now() };
    assert.deepEqual(src.availableLocalPets(), []);
    assert.deepEqual(src.awayPetIds(), new Set(['main']));
    delete src.state.outgoingVisits.m1;
    assert.equal(src.availableLocalPets().length, 1);
    const dst = new IdentityStore(join(home, 'dst.json'));
    const t = createTransfer({ identity: dst, config: normalizeConfig({}) });
    const r = await t.commitBundle({
      migrationId: 'm9', petIds: ['evil'], from: { instanceId: 'source-1', deviceName: 'X' },
      pets: [{ id: 'evil', name: '小坏', kind: 'dragon', color: 'red', notes: 'secret', balance: 123 }],
    });
    assert.equal(r.ok, true);
    const guest = dst.state.guests[0];
    assert.equal(guest.kind, 'whale');
    assert.equal(guest.color, '#5bb8e6');
    assert.equal('notes' in guest, false);
    assert.equal('balance' in guest, false);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('living room: multiple neighbors can stay at once; recall one keeps the others', async () => {
  const home = mkdtempSync(join(tmpdir(), 'desk-kid-home-'));
  try {
    const dst = new IdentityStore(join(home, 'dst.json'));
    const cfg = normalizeConfig({});
    const t = createTransfer({ identity: dst, config: cfg });
    const visitA = await t.commitBundle({ migrationId: 'mA', petIds: ['main'], from: { instanceId: 'source-A', deviceName: '阿鲸家' }, pets: [{ id: 'main', name: '大肥鱼' }] });
    const visitC = await t.commitBundle({ migrationId: 'mC', petIds: ['main'], from: { instanceId: 'source-C', deviceName: '小熊家' }, pets: [{ id: 'main', name: '大肥鱼' }] });
    assert.equal(visitA.guestIds.length, 1);
    assert.equal(visitC.guestIds.length, 1);
    assert.equal(dst.guestPets().length, 2, 'two guests coexist');
    assert.equal(dst.state.incomingVisits.active, true);
    assert.equal(dst.state.incomingVisits.count, 2);
    assert.equal(dst.state.incomingVisits.guestIds.length, 2);
    assert.equal(dst.state.incomingVisits.sourceName, '阿鲸家、小熊家');
    assert.equal(dst.state.friendships['source-A'].visits, 1, 'host friendship ledger counts the visit');
    assert.ok(dst.state.friendships['source-A'].score >= 2);

    const backA = await t.endVisit({ sourceInstanceId: 'source-A', migrationId: 'mA' });
    assert.equal(backA.ok, true);
    assert.equal(dst.guestPets().length, 1);
    assert.equal(dst.guestPets()[0].fromName, '小熊家');
    assert.equal(dst.state.incomingVisits.active, true);
    assert.equal(dst.state.incomingVisits.count, 1);
    // Wrong source cannot recall C's guest.
    const wrong = await t.endVisit({ sourceInstanceId: 'source-A', migrationId: 'mC' });
    assert.equal(wrong.ok, false);
    assert.equal(dst.guestPets().length, 1);
    const backC = await t.endVisit({ sourceInstanceId: 'source-C', migrationId: 'mC' });
    assert.equal(backC.ok, true);
    assert.equal(dst.guestPets().length, 0);
    assert.equal(dst.state.incomingVisits.active, undefined);
    assert.equal(dst.state.travelLog.filter((e) => e.kind === 'farewell').length, 2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
