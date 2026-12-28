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

function fakeLlm(optionsSeen, lines) {
  let i = 0;
  return {
    async *stream(options) {
      optionsSeen.push(options);
      const text = lines[Math.min(i++, lines.length - 1)];
      yield { type: 'text-delta', index: 0, text };
      yield { type: 'usage', usage: { inputTokens: 12, outputTokens: 8, totalTokens: 20 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

test('a visit auto-starts a free-topic chat and attributes bubbles to the right kid', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-visit-chat-'));
  const host = new IdentityStore(join(home, 'host.json'));
  const src = new IdentityStore(join(home, 'src.json'));
  host.state.deviceName = 'Mac-B'; // 接待方
  src.state.deviceName = 'Mac-A'; // 访客方
  host.state.localPets[0].name = '大肥鱼';
  src.state.localPets[0].name = '小蓝';
  const key = derivePeerKey(host.state.kxPriv, src.state.kxPub);
  const seenHost = [];
  const seenSrc = [];
  const servicesHost = {
    llm: fakeLlm(seenHost, ['欢迎来我家玩！我刚在桌角发现一块亮晶晶的玻璃珠，你见过吗？', '那我们一起去找找看吧！']),
    agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-host' }) },
  };
  const servicesSrc = {
    llm: fakeLlm(seenSrc, ['哇我没见过，不过我家键盘缝里好像藏了颗糖～', '好呀好呀，我最喜欢探险了！']),
    agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-src' }) },
  };
  const chatHost = createChat({ identity: host, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => servicesHost[k] } });
  const chatSrc = createChat({ identity: src, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => servicesSrc[k] } });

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
  const hostServer = serverFor(chatHost);
  const srcServer = serverFor(chatSrc);
  await new Promise((r) => hostServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => srcServer.listen(0, '127.0.0.1', r));
  const hostAddr = `127.0.0.1:${hostServer.address().port}`;
  const srcAddr = `127.0.0.1:${srcServer.address().port}`;
  host.upsertPeer({ instanceId: src.state.instanceId, deviceName: 'Mac-A', addresses: [srcAddr] }, key, Date.now(), { kxPub: src.state.kxPub });
  src.upsertPeer({ instanceId: host.state.instanceId, deviceName: 'Mac-B', addresses: [hostAddr] }, key, Date.now(), { kxPub: host.state.kxPub });

  // Simulate the transferred visit: Mac-A's kid is a guest in Mac-B's home.
  const guestId = 'guest-src-main';
  host.state.guests = [{ id: guestId, name: 'Mac-A的小蓝', originalName: '小蓝', originalId: 'main', kind: 'whale', color: '#5bb8e6', fromInstanceId: src.state.instanceId, fromName: 'Mac-A' }];
  host.state.incomingVisits = {
    active: true,
    visits: { m1: { migrationId: 'm1', sourceInstanceId: src.state.instanceId, sourceName: 'Mac-A', guestIds: [guestId], petIds: ['main'], startedAt: Date.now() } },
    guestIds: [guestId], petIds: ['main'], count: 1, sourceName: 'Mac-A',
  };
  src.state.outgoingVisits = { m1: { peerInstanceId: host.state.instanceId, peerName: 'Mac-B', petIds: ['main'], guestIds: [guestId], startedAt: Date.now() } };

  try {
    const started = await chatHost.startConversation(src.state.instanceId, { mode: 'visit', turns: 4, migrationId: 'm1' });
    assert.equal(started.ok, true);
    assert.equal(started.visit, true);
    assert.equal(started.opening, '欢迎来我家玩！我刚在桌角发现一块亮晶晶的玻璃珠，你见过吗？');
    assert.equal(seenHost.length, 1);
    assert.match(seenHost[0].system, /来你家串门/);
    assert.match(seenHost[0].messages[0].content[0].text, /自己挑一个/);
    assert.match(seenHost[0].messages[0].content[0].text, /串门/);
    // Opening belongs to the host's own kid, not to the guest overlay.
    assert.equal(host.state.bubbles[0].petId, 'main');
    assert.match(host.state.bubbles[0].text, /^大肥鱼：欢迎来我家玩/);

    const deadline = Date.now() + 10000;
    while (!(seenHost.length >= 2 && seenSrc.length >= 2 && host.state.bubbles.some((b) => b.petId === guestId)) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(seenSrc.length >= 2, 'visitor kid gets a turn');
    assert.ok(seenHost.length >= 2, 'host kid replies again');
    assert.ok(host.state.bubbles.some((b) => b.petId === guestId && b.text.startsWith('Mac-A的小蓝：')), 'visitor line shown on the visitor pet');
    assert.ok(host.state.bubbles.some((b) => b.petId === 'main' && b.text.startsWith('大肥鱼：那我们一起去找找看吧')), 'host reply shown on its own pet');
    assert.ok(host.state.bubbles.every((b) => b.petId === 'main' || b.petId === guestId), 'no bubble lands on the wrong pet');
    // Token usage is tracked per neighbor and in total, including the last call.
    assert.equal(host.state.tokenStats.peers[src.state.instanceId].totalTokens, 40, 'host spent 2 × 20 tokens on this neighbor');
    assert.equal(host.state.tokenStats.peers[src.state.instanceId].calls, 2);
    assert.equal(host.state.tokenStats.totalTokens, 40);
    assert.equal(host.state.tokenStats.last.peerInstanceId, src.state.instanceId);
    assert.equal(host.state.tokenStats.last.totalTokens, 20);
    assert.equal(host.state.tokenStats.last.kind, 'chat');
    assert.equal(src.state.tokenStats.peers[host.state.instanceId].totalTokens, 40);
    assert.match(seenSrc[0].system, /另一只桌宠「大肥鱼」/);
    assert.match(seenSrc[0].messages[0].content[0].text, /之前的对话/);
    assert.match(seenSrc[0].messages[0].content[0].text, /大肥鱼：欢迎来我家玩/);
    assert.ok(src.state.bubbles.some((b) => b.petId === 'main' && b.text.startsWith('小蓝：哇我没见过')), 'visitor own line uses its own name');
    assert.ok(seenHost[1].messages[0].content[0].text.includes('Mac-A的小蓝：哇我没见过'));

    // Once the visit is over, late turns are ignored.
    delete host.state.incomingVisits.visits.m1;
    delete src.state.outgoingVisits.m1;
    const late = await chatHost.receiveChatTurn({
      threadId: 'late-thread', turn: 1, maxTurns: 4, text: '还在吗', migrationId: 'm1',
      from: { instanceId: src.state.instanceId, name: 'Mac-A' }, history: [],
    });
    assert.equal(late.ignored, true, 'late visit-chat turns are dropped after recall');
  } finally {
    hostServer.closeAllConnections?.();
    srcServer.closeAllConnections?.();
    await new Promise((r) => hostServer.close(r));
    await new Promise((r) => srcServer.close(r));
    rmSync(home, { recursive: true, force: true });
  }
});

test('an opening line that carries [[END]] must not kill the conversation', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-end-opening-'));
  const host = new IdentityStore(join(home, 'host.json'));
  const src = new IdentityStore(join(home, 'src.json'));
  host.state.deviceName = 'Mac-B';
  src.state.deviceName = 'Mac-A';
  host.state.localPets[0].name = '大肥鱼';
  src.state.localPets[0].name = '小蓝';
  const key = derivePeerKey(host.state.kxPriv, src.state.kxPub);
  const seenHost = [];
  const seenSrc = [];
  // The host's model "ends" its opening line, like a weak model sometimes does.
  const servicesHost = {
    llm: fakeLlm(seenHost, ['欢迎来我家玩！[[END]]', '那我们继续聊呀～']),
    agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-host' }) },
  };
  const servicesSrc = {
    llm: fakeLlm(seenSrc, ['哇我没见过，不过我家键盘缝里好像藏了颗糖～']),
    agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-src' }) },
  };
  const chatHost = createChat({ identity: host, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => servicesHost[k] } });
  const chatSrc = createChat({ identity: src, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => servicesSrc[k] } });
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
  const hostServer = serverFor(chatHost);
  const srcServer = serverFor(chatSrc);
  await new Promise((r) => hostServer.listen(0, '127.0.0.1', r));
  await new Promise((r) => srcServer.listen(0, '127.0.0.1', r));
  const hostAddr = `127.0.0.1:${hostServer.address().port}`;
  const srcAddr = `127.0.0.1:${srcServer.address().port}`;
  host.upsertPeer({ instanceId: src.state.instanceId, deviceName: 'Mac-A', addresses: [srcAddr] }, key, Date.now(), { kxPub: src.state.kxPub });
  src.upsertPeer({ instanceId: host.state.instanceId, deviceName: 'Mac-B', addresses: [hostAddr] }, key, Date.now(), { kxPub: host.state.kxPub });
  const guestId = 'guest-src-main';
  host.state.guests = [{ id: guestId, name: 'Mac-A的小蓝', originalName: '小蓝', originalId: 'main', kind: 'whale', color: '#5bb8e6', fromInstanceId: src.state.instanceId, fromName: 'Mac-A' }];
  host.state.incomingVisits = { active: true, visits: { m1: { migrationId: 'm1', sourceInstanceId: src.state.instanceId, sourceName: 'Mac-A', guestIds: [guestId], petIds: ['main'], startedAt: Date.now() } }, guestIds: [guestId], petIds: ['main'], count: 1, sourceName: 'Mac-A' };
  src.state.outgoingVisits = { m1: { peerInstanceId: host.state.instanceId, peerName: 'Mac-B', petIds: ['main'], guestIds: [guestId], startedAt: Date.now() } };
  try {
    const started = await chatHost.startConversation(src.state.instanceId, { mode: 'visit', turns: 4, migrationId: 'm1' });
    assert.equal(started.ok, true);
    // The marker is stripped from the bubble and the thread is reported open.
    assert.equal(started.opening, '欢迎来我家玩！');
    assert.equal(started.ended, false, 'the opening never ends the conversation');
    // The opening prompt must not teach the model the end marker at all.
    assert.doesNotMatch(seenHost[0].system, /\[\[END\]\]/);
    // Later turns still get the marker instruction so chats can end naturally.
    const deadline = Date.now() + 10000;
    while (seenSrc.length < 1 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    assert.ok(seenSrc.length >= 1, 'the visitor still answers an "ended" opening');
    const deadline2 = Date.now() + 10000;
    while (seenHost.length < 2 && Date.now() < deadline2) await new Promise((r) => setTimeout(r, 50));
    assert.equal(seenHost.length, 2, 'the conversation continues past turn 1');
    assert.match(seenSrc[0].system, /\[\[END\]\]/, 'replies may still end the chat naturally');
  } finally {
    hostServer.closeAllConnections?.();
    srcServer.closeAllConnections?.();
    await new Promise((r) => hostServer.close(r));
    await new Promise((r) => srcServer.close(r));
    rmSync(home, { recursive: true, force: true });
  }
});
