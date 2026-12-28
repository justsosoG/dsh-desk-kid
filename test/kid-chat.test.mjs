import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { portraitSystemPrompt, summarizeOwnerPortrait } from '../lib/portrait.js';

test('identity stores parent title and bounded kid memory', () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-kidmem-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    assert.equal(store.state.parentTitle, '家长');
    assert.equal(store.setParentTitle(' 妈妈 '), '妈妈');
    assert.equal(store.setParentTitle('   '), '家长', 'blank resets to default');
    assert.equal(store.setParentTitle('非常非常长的称呼名字'), '非常非常长的称呼', 'capped to 8 chars');
    for (let i = 0; i < 100; i++) store.addKidMemory(i % 2 ? 'kid' : 'parent', 'line' + i);
    assert.equal(store.state.kidMemory.length, 80, 'memory bounded to 80');
    assert.equal(store.kidMemoryDigest(2).split('\n').length, 2);
    assert.match(store.kidMemoryDigest(2), /妈妈|line/);
    store.clearKidMemory();
    assert.deepEqual(store.state.kidMemory, []);
    store.setParentTitle('妈妈');
    const reloaded = new IdentityStore(join(home, 'state.json'));
    assert.equal(reloaded.state.parentTitle, '妈妈');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('kidChat answers as the child, records both turns into memory, and bills the parent bucket', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-kidchat-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    store.state.localPets[0].name = '大肥鱼';
    store.setParentTitle('妈妈');
    const seen = [];
    const services = {
      llm: { async *stream(o) { seen.push(o); yield { type: 'text-delta', index: 0, text: '我今天超开心，妈妈陪我玩！' }; yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 4, totalTokens: 11 } }; yield { type: 'finish', reason: { kind: 'stop' } }; } },
      agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm' }) },
    };
    const chat = createChat({
      identity: store, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => services[k] },
      persona: () => ({ parentTitle: store.state.parentTitle, portrait: '', memory: store.kidMemoryDigest(20) }),
      getLocalPetIds: () => store.availableLocalPets().map((p) => p.id),
    });
    const first = await chat.kidChat('今天开心吗');
    assert.equal(first.ok, true);
    assert.equal(first.text, '我今天超开心，妈妈陪我玩！');
    assert.equal(first.parentTitle, '妈妈');
    // parent message recorded first, then kid reply.
    assert.deepEqual(store.state.kidMemory.map((m) => m.role), ['parent', 'kid']);
    assert.equal(store.state.kidMemory[0].text, '今天开心吗');
    // Prompt uses the child persona addressing 妈妈, not 主人.
    assert.match(seen[0].system, /你最亲的妈妈/);
    assert.match(seen[0].system, /你称呼用户为「妈妈」/);
    assert.doesNotMatch(seen[0].system, /你称呼用户为「家长」/);
    // Parent chat is NOT bound by the round cap / END marker machinery.
    assert.doesNotMatch(seen[0].system, /END/);
    assert.equal(store.state.tokenStats.parent.calls, 1);
    assert.equal(store.state.tokenStats.parent.totalTokens, 11);
    assert.equal(store.state.tokenStats.peers.__unknown, undefined, 'parent chat not billed to a neighbor');

    // Second turn now has memory injected.
    const second = await chat.kidChat('那就好');
    assert.equal(second.ok, true);
    assert.equal(seen.length, 2);
    assert.match(seen[1].system, /悄悄话记忆/);
    assert.match(seen[1].messages[0].content[0].text, /今天开心吗/);
    assert.equal(store.state.tokenStats.parent.calls, 2);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('portrait prompt is written around the parent title, never 主人', async () => {
  assert.match(portraitSystemPrompt('爸爸'), /我的爸爸……/);
  assert.match(portraitSystemPrompt('妈妈'), /你的妈妈/);
  assert.match(portraitSystemPrompt(), /我的家长……/, 'defaults to 家长');
  const seen = [];
  const llm = { async *stream(o) { seen.push(o); yield { type: 'text-delta', index: 0, text: '我的爸爸是个温柔的人。' }; yield { type: 'finish', reason: { kind: 'stop' } }; } };
  const r = await summarizeOwnerPortrait({ llm, provider: 'a6', model: 'm', messages: [{ time: 1, text: '早' }], parentTitle: '妈妈', memory: '妈妈：今天累不累\n大肥鱼：不累' });
  assert.equal(r.ok, true);
  assert.match(seen[0].system, /我的妈妈……/);
  assert.match(seen[0].messages[0].content[0].text, /我的妈妈最近说过这些话/);
  assert.match(seen[0].messages[0].content[0].text, /我和妈妈最近的悄悄话/);
  assert.match(seen[0].messages[0].content[0].text, /今天累不累/);
});

test('farewellLine names the destination and is remembered', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-farewell-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    store.state.localPets[0].name = '大肥鱼';
    store.setParentTitle('妈妈');
    const seen = [];
    const services = {
      llm: { async *stream(o) { seen.push(o); yield { type: 'text-delta', index: 0, text: '妈妈我去邻居家玩啦，很快回来～' }; yield { type: 'finish', reason: { kind: 'stop' } }; } },
      agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm' }) },
    };
    const chat = createChat({ identity: store, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => services[k] }, persona: () => ({ parentTitle: store.state.parentTitle }) });
    const line = await chat.farewellLine('pet-roam-test');
    assert.ok(line.includes('pet-roam-test'), 'farewell mentions the destination');
    assert.equal(store.state.kidMemory.some((m) => m.role === 'kid' && m.text.includes('pet-roam-test')), true, 'farewell stored in memory');
    // Model got a parent-scene prompt that names the target.
    assert.equal(seen.length, 1);
    assert.match(seen[0].system, /你称呼用户为「妈妈」/);
    assert.match(seen[0].messages[0].content[0].text, /pet-roam-test/);

    // No model → template still names the destination.
    const store2 = new IdentityStore(join(home, 'f2.json'));
    const chat2 = createChat({ identity: store2, config: normalizeConfig({}), ctx: { get: () => undefined } });
    const line2 = await chat2.farewellLine('小美家');
    assert.ok(line2.includes('小美家'), 'template fallback names destination');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('LLM calls retry without temperature when the provider rejects it', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-notemp-'));
  try {
    const store = new IdentityStore(join(home, 'state.json'));
    const calls = [];
    // First call (with temperature) errors; retry (without) succeeds.
    const llm = {
      async *stream(o) {
        calls.push(o);
        if ('temperature' in o) {
          yield { type: 'finish', reason: { kind: 'error', failure: { message: 'auto does not support parameter(s): temperature' } } };
          return;
        }
        yield { type: 'text-delta', index: 0, text: '好呀我去玩啦～' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    };
    const chat = createChat({
      identity: store, config: normalizeConfig({ chatEnabled: true }),
      ctx: { get: (k) => (k === 'llm' ? llm : k === 'agentDefaultModel' ? { currentSelection: () => ({ provider: 'ali', model: 'auto' }) } : undefined) },
      persona: () => ({ parentTitle: '妈妈' }),
    });
    const r = await chat.kidChat('去玩了哦');
    assert.equal(r.ok, true);
    assert.equal(r.text, '好呀我去玩啦～');
    assert.equal(calls.length, 2, 'retried once without temperature');
    assert.ok('temperature' in calls[0] && !('temperature' in calls[1]));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
