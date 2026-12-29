import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { derivePeerKey } from '../lib/kx.js';
import { kidProjection } from '../lib/cloud.js';
import { buildVisitOpeningPrompt, VISIT_TOPIC_SEEDS } from '../lib/chat.js';

function fakeLlm(seen, lines) {
  let i = 0;
  return {
    async *stream(options) {
      seen.push(options);
      const text = lines[Math.min(i++, lines.length - 1)];
      yield { type: 'text-delta', index: 0, text };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

test('friend memories are bounded, deduped, counted and stay local', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-fmem-'));
  try {
    const id = new IdentityStore(join(home, 'state.json'));
    id.state.localPets = [{ id: 'main', name: 'yoyo', skin: 'azure', species: 'whale' }];
    id.state.adopted = true;
    id.upsertPeer({ instanceId: 'peer-1', deviceName: 'Mac-B', kidName: 'zhang', addresses: ['127.0.0.1:1'] }, 'k', Date.now(), { kxPub: 'x' });
    id.rememberFriend('peer-1', { kind: 'welcome', text: '到zhang家玩，zhang来迎接我：「yoyo来啦！」' });
    id.rememberFriend('peer-1', { kind: 'welcome', text: '到zhang家玩，zhang来迎接我：「yoyo来啦！」' }); // identical → no duplicate
    assert.equal(id.state.friendMemories['peer-1'].facts.length, 1);
    assert.equal(id.state.friendMemories['peer-1'].name, 'Mac-B');
    assert.equal(id.state.friendMemories['peer-1'].kidName, 'zhang');
    for (let i = 0; i < 25; i++) id.rememberFriend('peer-1', { kind: 'game', text: '和zhang玩猜拳：第' + i + '局' });
    assert.equal(id.state.friendMemories['peer-1'].facts.length, 16, 'facts capped at 16');
    assert.equal(id.state.friendMemories['peer-1'].facts[0].text, '和zhang玩猜拳：第9局');
    const digest = id.friendMemoryDigest('peer-1', 3);
    assert.match(digest, /第22局/); assert.match(digest, /第24局/);
    assert.doesNotMatch(digest, /第18局/);
    id.rememberFriendVisitEnd('peer-1');
    id.rememberFriendVisitEnd('peer-1');
    assert.equal(id.state.friendMemories['peer-1'].visitCount, 2);
    assert.ok(id.state.friendMemories['peer-1'].lastVisitAt > 0);
    // Cloud projection (encrypted blob) carries friend memories but never the live visit feed.
    id.state.visitActivity = { migrationId: 'm1', peerInstanceId: 'peer-1', peerName: 'Mac-B', lines: [{ role: 'friend', text: '秘密' }] };
    const proj = kidProjection(id.state);
    assert.equal('friendMemories' in proj, true);
    assert.equal(proj.friendMemories['peer-1'].facts.length, 16);
    assert.equal(proj.friendMemories['peer-1'].facts[15].text, '和zhang玩猜拳：第24局');
    assert.equal('visitActivity' in proj, false);
    assert.equal(JSON.stringify(proj).includes('秘密'), false);
    // Moving the kid away clears local personalization.
    id.clearKidForMove();
    assert.deepEqual(id.state.friendMemories, {});
    assert.equal(id.state.visitActivity, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('live visit activity keeps the latest lines and current status, and clears on return', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-vact-'));
  try {
    const id = new IdentityStore(join(home, 'state.json'));
    const a = id.startVisitActivity({ migrationId: 'm-1', peerInstanceId: 'peer-1', peerName: 'Mac-B', kidName: 'yoyo', hostKidName: 'zhang' });
    assert.equal(a.current.kind, 'arriving');
    id.recordVisitActivity({ role: 'friend', name: 'zhang', text: 'yoyo来啦！快进来～', kind: 'welcome', currentKind: 'welcome', currentText: 'zhang正在迎接' });
    assert.equal(id.state.visitActivity.current.kind, 'welcome');
    assert.equal(id.state.visitActivity.current.text, 'zhang正在迎接');
    for (let i = 0; i < 12; i++) id.recordVisitActivity({ role: i % 2 ? 'kid' : 'friend', name: i % 2 ? 'yoyo' : 'zhang', text: '第' + i + '句', kind: 'chat', currentKind: 'chatting', currentText: '正在和zhang聊天' });
    assert.equal(id.state.visitActivity.lines.length, 8, 'only the last 8 lines are kept');
    assert.equal(id.state.visitActivity.lines[0].text, '第4句');
    assert.equal(id.state.visitActivity.lines[7].text, '第11句');
    assert.equal(id.state.visitActivity.current.text, '正在和zhang聊天');
    id.setVisitActivityCurrent('game', '正在和zhang玩猜拳');
    assert.equal(id.state.visitActivity.current.kind, 'game');
    id.clearVisitActivity();
    assert.equal(id.state.visitActivity, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('friend memories and arrival welcome shape the next conversation prompts', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-fmem-prompt-'));
  const id = new IdentityStore(join(home, 'state.json'));
  const peer = new IdentityStore(join(home, 'peer.json'));
  id.state.localPets = [{ id: 'main', name: '团子', skin: 'azure', species: 'whale' }];
  id.state.adopted = true;
  id.state.personality = '爱笑的小女孩';
  id.state.parentTitle = '爸爸';
  peer.state.deviceName = 'Mac-B';
  const key = derivePeerKey(id.state.kxPriv, peer.state.kxPub);
  id.upsertPeer({ instanceId: peer.state.instanceId, deviceName: 'Mac-B', kidName: 'zhang', addresses: ['127.0.0.1:1'] }, key, Date.now(), { kxPub: peer.state.kxPub });
  id.rememberFriend(peer.state.instanceId, { kind: 'game', text: '和zhang玩猜拳：我出✌️剪刀，你出✊石头，我赢啦！' });
  id.rememberFriend(peer.state.instanceId, { kind: 'chat', text: '和zhang聊了：你最喜欢什么小动物呀' });
  const seen = [];
  const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  id.upsertPeer({ instanceId: peer.state.instanceId, deviceName: 'Mac-B', kidName: 'zhang', addresses: [`127.0.0.1:${server.address().port}`] }, key, Date.now(), { kxPub: peer.state.kxPub });
  try {
    const services = { llm: fakeLlm(seen, ['欢迎来我家玩，上次猜拳你赢了，今天再来一局？']), agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm1' }) } };
    const chat = createChat({
      identity: id, config: normalizeConfig({}), ctx: { get: (k) => services[k] },
      persona: () => ({ personality: id.state.personality, portrait: '', parentTitle: id.state.parentTitle, memory: '' }),
    });
    // The opening prompt offers the shared memories as natural inspiration.
    const openingPrompt = buildVisitOpeningPrompt('zhang', VISIT_TOPIC_SEEDS[0], [], 80, id.friendMemoryDigest(peer.state.instanceId, 4));
    assert.match(openingPrompt, /共同回忆/);
    assert.match(openingPrompt, /上次猜拳你赢了|和zhang玩猜拳/);
    assert.match(openingPrompt, /和zhang聊了/);
    assert.ok(openingPrompt.length < 1400, 'prompt stays bounded');
    const res = await chat.startConversation(peer.state.instanceId, { mode: 'visit', migrationId: 'm-1' });
    assert.equal(res.ok, true);
    assert.equal(seen.length, 1);
    assert.match(seen[0].system, /你和「Mac-B」以前的共同回忆/);
    assert.match(seen[0].system, /和zhang玩猜拳/);
    assert.match(seen[0].system, /爱笑的小女孩/);
    assert.match(seen[0].system, /称呼用户为「爸爸」/);
    // Host side also records what they chatted about with this friend.
    const hostFacts = id.state.friendMemories[peer.state.instanceId].facts.map((f) => f.text);
    assert.ok(hostFacts.some((t) => t.startsWith('和zhang聊了：')), 'visit opening is remembered');
    // Arrival welcome arriving at the guest home feeds the live card and the memory.
    id.state.outgoingVisits = { 'm-1': { peerInstanceId: peer.state.instanceId, peerName: 'Mac-B', petIds: ['main'], startedAt: Date.now() } };
    id.startVisitActivity({ migrationId: 'm-1', peerInstanceId: peer.state.instanceId, peerName: 'Mac-B', kidName: '团子', hostKidName: 'zhang' });
    const received = await chat.receive({ t: 'pet.message', kind: 'arrival-welcome', text: '团子来啦！快进来快进来～', hostKidName: 'zhang', from: { instanceId: peer.state.instanceId, name: 'Mac-B' } }, key, { alreadyVerified: true });
    assert.equal(received.ok, true);
    assert.equal(id.state.visitActivity.current.kind, 'welcome');
    assert.equal(id.state.visitActivity.current.text, 'zhang正在迎接');
    assert.equal(id.state.visitActivity.lines[0].text, '团子来啦！快进来快进来～');
    assert.equal(id.state.visitActivity.lines[0].name, 'zhang');
    assert.ok(id.state.friendMemories[peer.state.instanceId].facts.some((f) => /zhang来迎接我/.test(f.text)), 'welcome is remembered as a shared memory');
  } finally {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    rmSync(home, { recursive: true, force: true });
  }
});
