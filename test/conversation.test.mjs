import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat, isUpstreamErrorText } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { derivePeerKey } from '../lib/kx.js';

function fakeLlm(optionsSeen, lines) {
  let i = 0;
  return {
    async *stream(options) {
      optionsSeen.push(options);
      const text = lines[Math.min(i++, lines.length - 1)];
      yield { type: 'text-delta', index: 0, text };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

test('two pets hold a bounded multi-turn conversation using the configured DSH model', async () => {
  const homeA = mkdtempSync(join(tmpdir(), 'roam-conv-a-'));
  const homeB = mkdtempSync(join(tmpdir(), 'roam-conv-b-'));
  const seenA = [];
  const seenB = [];
  const idA = new IdentityStore(join(homeA, 'state.json'));
  const idB = new IdentityStore(join(homeB, 'state.json'));
  idA.state.deviceName = 'Mac-A';
  idB.state.deviceName = 'Mac-B';
  const key = derivePeerKey(idA.state.kxPriv, idB.state.kxPub);
  const cfg = normalizeConfig({ autoReply: true, minReplyIntervalMs: 0, chatEnabled: true });

  const servicesA = { llm: fakeLlm(seenA, ['今天在写代码呢，你呢？', '那我也来一条小鱼干！']), agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm1' }) } };
  const servicesB = { llm: fakeLlm(seenB, ['我在吃小鱼干～', '好呀，下次一起出门！']), agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'm2' }) } };
  const ctxA = { get: (k) => servicesA[k] };
  const ctxB = { get: (k) => servicesB[k] };
  const chatA = createChat({ identity: idA, config: cfg, ctx: ctxA });
  const chatB = createChat({ identity: idB, config: cfg, ctx: ctxB });

  const serverFor = (chat) => createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      await chat.receive(msg, key, { alreadyVerified: true });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });
  const aServer = serverFor(chatA);
  const bServer = serverFor(chatB);
  await new Promise((resolve) => aServer.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => bServer.listen(0, '127.0.0.1', resolve));
  const addrA = `127.0.0.1:${aServer.address().port}`;
  const addrB = `127.0.0.1:${bServer.address().port}`;
  idA.upsertPeer({ instanceId: idB.state.instanceId, deviceName: 'Mac-B', addresses: [addrB], allowIncoming: true }, key, Date.now(), { kxPub: idB.state.kxPub });
  idB.upsertPeer({ instanceId: idA.state.instanceId, deviceName: 'Mac-A', addresses: [addrA], allowIncoming: true }, key, Date.now(), { kxPub: idA.state.kxPub });

  try {
    assert.equal(chatA.modelInfo().available, true);
    assert.equal(chatA.modelInfo().provider, 'a6');
    assert.equal(chatB.modelInfo().available, true);

    const started = await chatA.startConversation(idB.state.instanceId, { turns: 4, topic: '今天过得怎么样？' });
    assert.equal(started.ok, true);
    assert.equal(started.opening, '今天在写代码呢，你呢？');
    assert.equal(started.model.provider, 'a6');
    assert.equal(seenA.length, 1);
    assert.equal(seenA[0].provider, 'a6');
    assert.equal(seenA[0].model, 'm1');
    assert.match(seenA[0].system, /大肥鱼/);
    assert.match(seenA[0].system, /Mac-B/);
    assert.equal(idA.state.bubbles.length, 1);
    assert.match(idA.state.bubbles[0].text, /大肥鱼：今天在写代码呢/);

    // Wait for B's first reply → A's second turn → B's second reply → A's farewell.
    const deadline = Date.now() + 10000;
    while (!(seenB.length >= 2 && seenA.length >= 2 && idA.state.bubbles.some((b) => b.text.includes('那我也来一条小鱼干'))) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(seenB.length >= 2, `B should generate two replies, got ${seenB.length}`);
    assert.ok(seenA.length >= 2, `A should generate a second turn, got ${seenA.length}`);
    assert.equal(seenB[0].provider, 'deepseek');
    assert.equal(seenB[0].model, 'm2');
    assert.ok(seenB[0].messages[0].content[0].text.length > 20, 'B receives conversation history');
    // Regression: hand-built assistant messages (no `source.replayState`) crash
    // dsh-llm's forAdapter in 0.3.x — history must travel inside a user message.
    for (const call of [...seenA, ...seenB]) {
      for (const message of call.messages) {
        assert.equal(message.role, 'user', 'pet chat must never send hand-built assistant messages');
        assert.ok(message.source === undefined || message.source?.kind === 'model');
      }
    }
    assert.match(seenB[0].messages[0].content[0].text, /之前的对话/);
    assert.match(seenB[0].messages[0].content[0].text, /大肥鱼：今天在写代码呢/);
    assert.match(seenB[0].system, /大肥鱼/);
    assert.match(seenB[0].system, /大肥鱼/);
    assert.ok(idB.state.bubbles.some((b) => b.text.includes('我在吃小鱼干')), 'B bubble shows its model reply');
    assert.ok(idA.state.bubbles.some((b) => b.text.includes('那我也来一条小鱼干')), 'A bubble shows its second model turn');
    assert.ok(idB.state.travelLog.some((e) => e.kind === 'chat' && e.text.includes('今天在写代码呢')), 'dialogue recorded in journal');
    assert.ok(idB.state.friendships[idA.state.instanceId].score > 0, 'conversation bumps friendship');
    // No endless loop: A's final reply ends the thread.
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(seenA.length, 2);
    assert.equal(seenB.length, 2);
  } finally {
    await new Promise((r) => aServer.close(r));
    await new Promise((r) => bServer.close(r));
    rmSync(homeA, { recursive: true, force: true });
    rmSync(homeB, { recursive: true, force: true });
  }
});

test('persona, owner portrait and favorite model shape the pet prompt', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-persona-'));
  const seen = [];
  const { createServer: mkServer } = await import('node:http');
  let port = 0;
  const id = new IdentityStore(join(home, 'state.json'));
  const peerIds = new IdentityStore(join(home, 'peer.json'));
  peerIds.state.deviceName = 'Mac-B';
  peerIds.upsertPeer({ instanceId: id.state.instanceId, deviceName: 'Mac-A', addresses: ['127.0.0.1:1'] }, 'k', Date.now(), { kxPub: id.state.kxPub });
  id.upsertPeer({ instanceId: peerIds.state.instanceId, deviceName: 'Mac-B', addresses: ['127.0.0.1:1'] }, 'k', Date.now(), { kxPub: peerIds.state.kxPub });
  const services = { llm: fakeLlm(seen, ['你好呀']), agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'default-m' }) } };
  const ctx = { get: (k) => services[k] };
  const chat = createChat({
    identity: id, config: normalizeConfig({}), ctx,
    persona: () => ({ personality: '你是一只爱吐槽的猫猫，喜欢喝奶茶', portrait: '我的家长是个熬夜写代码的工程师', ownerName: '小明' }),
    modelCandidates: () => [{ provider: 'fav-p', model: 'fav-m' }, { provider: 'a6', model: 'default-m' }],
  });
  id.setPersonality('你是一只爱吐槽的猫猫，喜欢喝奶茶');
  id.setFavoriteModel('fav-p', 'fav-m');
  id.setPortraitResult('我的家长是个熬夜写代码的工程师', Date.now());
  assert.equal(id.state.personality, '你是一只爱吐槽的猫猫，喜欢喝奶茶');
  assert.deepEqual(id.state.favoriteModel, { provider: 'fav-p', model: 'fav-m' });
  assert.match(id.state.portrait.text, /熬夜写代码/);
  assert.equal(chat.modelInfo().provider, 'fav-p');
  assert.equal(chat.modelInfo().model, 'fav-m');
  const sl = mkServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); });
  await new Promise((r) => sl.listen(0, '127.0.0.1', r));
  const a = new IdentityStore(join(home, 'a.json'));
  a.state.deviceName = 'Mac-A';
  a.upsertPeer({ instanceId: id.state.instanceId, deviceName: 'Mac-B', addresses: [`127.0.0.1:${sl.address().port}`] }, 'k', Date.now(), { kxPub: id.state.kxPub });
  id.upsertPeer({ instanceId: a.state.instanceId, deviceName: 'Mac-A', addresses: [`127.0.0.1:${sl.address().port}`] }, 'k', Date.now(), { kxPub: a.state.kxPub });
  const res = await chat.startConversation(id.state.peers[a.state.instanceId].instanceId, { turns: 2 });
  assert.equal(res.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'fav-p', 'favorite model is used first');
  assert.equal(seen[0].model, 'fav-m');
  assert.match(seen[0].system, /爱吐槽的猫猫/);
  assert.match(seen[0].system, /熬夜写代码的工程师/);
  assert.match(seen[0].system, /称呼用户为「家长」/);
  assert.match(seen[0].system, /不要叫主人/);
  sl.closeAllConnections?.();
  await new Promise((r) => sl.close(r));
  rmSync(home, { recursive: true, force: true });
});


test('upstream provider error text is never spoken as a pet line', () => {
  assert.equal(isUpstreamErrorText('Upstream temporarily unavailable, please retry'), true);
  assert.equal(isUpstreamErrorText('Rate limit exceeded'), true);
  assert.equal(isUpstreamErrorText('请求过于频繁'), true);
  assert.equal(isUpstreamErrorText('哈哈，我刚才还偷偷吃了一口小鱼干～'), false);
  assert.equal(isUpstreamErrorText('我家长最近在写代码呢'), false);
});
