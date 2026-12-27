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
      yield { type: 'text-delta', index: 0, text: lines[Math.min(i++, lines.length - 1)] };
      yield { type: 'usage', usage: { inputTokens: 5, outputTokens: 3, totalTokens: 8 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
}

/**
 * Two machines with two kids. `hostRounds` / `srcRounds` are the settings on
 * each side; host learns src's limit via the heartbeat-advertised peer field.
 */
async function twoKids({ hostRounds = 6, srcRounds = 6, hostLines = ['你好呀！', '好呀～', '嗯嗯～'], srcLines = ['我也好！', '那就这样吧～', '拜拜～'] } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'roam-limit-'));
  const host = new IdentityStore(join(home, 'host.json'));
  const src = new IdentityStore(join(home, 'src.json'));
  host.state.deviceName = 'Mac-B';
  src.state.deviceName = 'Mac-A';
  host.state.localPets[0].name = '大肥鱼';
  src.state.localPets[0].name = '小蓝';
  host.state.chatMaxRounds = hostRounds;
  src.state.chatMaxRounds = srcRounds;
  const key = derivePeerKey(host.state.kxPriv, src.state.kxPub);
  const seenHost = [];
  const seenSrc = [];
  const servicesHost = { llm: fakeLlm(seenHost, hostLines), agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-host' }) } };
  const servicesSrc = { llm: fakeLlm(seenSrc, srcLines), agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm-src' }) } };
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
  host.upsertPeer({ instanceId: src.state.instanceId, deviceName: 'Mac-A', addresses: [srcAddr], chatMaxRounds: srcRounds }, key, Date.now(), { kxPub: src.state.kxPub, chatMaxRounds: srcRounds });
  src.upsertPeer({ instanceId: host.state.instanceId, deviceName: 'Mac-B', addresses: [hostAddr] }, key, Date.now(), { kxPub: host.state.kxPub, chatMaxRounds: hostRounds });
  assert.equal(host.state.peers[src.state.instanceId].chatMaxRounds, srcRounds, 'peer heartbeat carries chatMaxRounds');
  const cleanup = async () => {
    hostServer.closeAllConnections?.();
    srcServer.closeAllConnections?.();
    await new Promise((r) => hostServer.close(r));
    await new Promise((r) => srcServer.close(r));
    rmSync(home, { recursive: true, force: true });
  };
  return { host, src, chatHost, chatSrc, seenHost, seenSrc, cleanup };
}

test('overall limit = smaller of both kids\' settings, and the last line is a deliberate wrap-up', async () => {
  const k = await twoKids({ hostRounds: 8, srcRounds: 2 });
  try {
    const started = await k.chatHost.startConversation(k.src.state.instanceId);
    assert.equal(started.ok, true);
    assert.equal(started.maxTurns, 4, '2 rounds (the smaller side) × 2 messages');
    assert.equal(started.rounds, 2);
    // Turn 1 = host opening. Let the chain run to completion.
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline && !(k.seenSrc.length >= 2 && k.seenHost.length >= 2)) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(k.seenHost.length, 2, 'host must not reply past the cap');
    assert.equal(k.seenSrc.length, 2, 'visitor stops at the cap');
    // The last generated line (src's final message) is explicitly told to wrap up.
    assert.match(k.seenSrc[1].system, /这将是这次对话的最后一句话/);
    assert.match(k.seenSrc[1].system, /收个尾/);
    assert.match(k.seenSrc[1].system, /\[\[END\]\]/);
    assert.ok(k.host.state.bubbles.every((b) => !b.text.includes('[[END]]')), 'marker never reaches a bubble');
    // Final line's message carried closing=true; host ended there with no extra call.
    assert.equal(k.seenHost.length, 2);
  } finally {
    await k.cleanup();
  }
});

test('a natural goodbye ([[END]]) ends early without exceeding the cap', async () => {
  const k = await twoKids({
    hostRounds: 6, srcRounds: 6,
    hostLines: ['你好呀，我们一起玩吧！', '嗯～'],
    srcLines: ['好呀好呀，那我们去看看花吧！[[END]]', '不该再说的话'],
  });
  try {
    const started = await k.chatHost.startConversation(k.src.state.instanceId);
    assert.equal(started.ok, true);
    assert.equal(started.maxTurns, 12);
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline && !k.host.state.bubbles.some((b) => b.text.includes('看看花'))) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(k.seenHost.length, 1, 'host stops after the closing line');
    assert.equal(k.seenSrc.length, 1);
    const texts = k.host.state.bubbles.map((b) => b.text).join(' | ');
    assert.ok(texts.includes('看看花'), 'closing line still displayed');
    assert.ok(!texts.includes('[[END]]'), 'marker stripped from display');
    assert.ok(k.host.state.travelLog.every((e) => !(e.text || '').includes('[[END]]')));
    assert.equal(k.seenSrc[0].system.includes('这将是这次对话的最后一句话'), false, 'not a cap-forced wrap-up');
  } finally {
    await k.cleanup();
  }
});

test('a closing message never triggers another reply', async () => {
  const k = await twoKids();
  try {
    const res = await k.chatHost.receiveChatTurn({
      threadId: 't-closing', turn: 1, maxTurns: 12, text: '再见啦～', closing: true,
      from: { instanceId: k.src.state.instanceId, name: '小蓝' }, history: [],
    });
    assert.equal(res.ended, true);
    assert.equal(k.seenHost.length, 0, 'closing message ends the thread immediately');
    assert.ok(k.host.state.bubbles.some((b) => b.text.includes('再见啦')));
  } finally {
    await k.cleanup();
  }
});

test('replies longer than the target size are kept whole instead of sliced mid-sentence', async () => {
  const long = '我家家长今天把桌面收拾得可干净啦，还给我留了一个晒太阳的小角落，我正打算把最喜欢的蓝色小毯子搬过去，等会儿你来了就能一起坐在窗边看风景，我还能给你介绍我藏起来的小宝贝们，你肯定也会喜欢这儿呀。';
  assert.ok(long.length > 80, 'test text must exceed maxChatChars');
  const k = await twoKids({ hostRounds: 1, srcRounds: 1, hostLines: [long], srcLines: ['好呀，那我马上来！'] });
  try {
    const started = await k.chatHost.startConversation(k.src.state.instanceId);
    assert.equal(started.ok, true);
    assert.equal(started.opening, long, 'long reply is not truncated at 80 chars');
    assert.equal(started.maxTurns, 2);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && !k.host.state.bubbles.some((b) => b.text.includes('马上来'))) await new Promise((r) => setTimeout(r, 50));
    await new Promise((r) => setTimeout(r, 300));
    assert.ok(k.host.state.bubbles.some((b) => b.text.includes('马上来')), 'final reply arrives');
    assert.equal(k.seenHost.length, 1, 'no further host reply past the 1-round cap');
  } finally {
    await k.cleanup();
  }
});
