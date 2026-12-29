import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat, VISIT_TOPIC_SEEDS, pickVisitTopicSeed, buildVisitOpeningPrompt } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { derivePeerKey } from '../lib/kx.js';
import { kidProjection } from '../lib/cloud.js';

test('visit topic seeds are a broad, unique set of concrete directions', () => {
  assert.ok(VISIT_TOPIC_SEEDS.length >= 24, 'at least two dozen different directions');
  const ids = new Set(VISIT_TOPIC_SEEDS.map((s) => s.id));
  assert.equal(ids.size, VISIT_TOPIC_SEEDS.length, 'seed ids are unique');
  for (const seed of VISIT_TOPIC_SEEDS) {
    assert.equal(typeof seed.id, 'string');
    assert.ok(seed.prompt.length >= 12 && seed.prompt.length <= 90, `${seed.id} prompt length is usable`);
  }
  // They must really be different sorts of topics, not rewordings of one prompt.
  for (const id of ['snack', 'game', 'dream', 'superpower', 'riddle', 'roleplay', 'bedtime']) {
    assert.ok(ids.has(id), `expected a ${id} style topic`);
  }
});

test('the seed picker avoids the last six directions and falls back cleanly', () => {
  const recent = VISIT_TOPIC_SEEDS.slice(0, 6).map((s) => s.id);
  assert.equal(pickVisitTopicSeed(recent, () => 0).id, VISIT_TOPIC_SEEDS[6].id);
  assert.equal(pickVisitTopicSeed(recent, () => 0.999999).id, VISIT_TOPIC_SEEDS[VISIT_TOPIC_SEEDS.length - 1].id);
  // Only the last six are excluded: older directions may come back.
  const used = VISIT_TOPIC_SEEDS.slice(1).map((s) => s.id); // recent window = last 6 (indices 22..27)
  const picked = pickVisitTopicSeed(used, () => 0);
  assert.equal(picked.id, VISIT_TOPIC_SEEDS[0].id);
  // If every seed is in the window, the whole pool is allowed again (never undefined).
  assert.ok(VISIT_TOPIC_SEEDS.includes(pickVisitTopicSeed(VISIT_TOPIC_SEEDS.map((s) => s.id), () => 0.5)));
  assert.ok(VISIT_TOPIC_SEEDS.includes(pickVisitTopicSeed([], () => 0.5)));
});

test('the opening prompt lets the model write the opening and lists recent openers to avoid', () => {
  const seed = VISIT_TOPIC_SEEDS.find((s) => s.id === 'dream');
  const prompt = buildVisitOpeningPrompt('小蓝', seed, [{ text: '欢迎来我家玩！' }, { text: '你最近学会什么新动作啦？' }], 80);
  assert.match(prompt, /小蓝/);
  assert.match(prompt, /不强制的小灵感/);
  assert.match(prompt, /自己挑一个/);
  assert.match(prompt, /由你自己想/);
  assert.match(prompt, new RegExp(seed.prompt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(prompt, /最近几次串门你用过的开场白/);
  assert.match(prompt, /欢迎来我家玩！/);
  assert.match(prompt, /你最近学会什么新动作啦？/);
  assert.match(prompt, /不超过 80 字/);
  // Long recent lines are trimmed and only the last four are shown.
  const long = buildVisitOpeningPrompt('A', seed, [{ text: '一'.repeat(200) }, { text: '二' }, { text: '三' }, { text: '四' }, { text: '五' }], 60);
  assert.ok(long.includes('- 二'));
  assert.ok(!long.includes('- 一'));
  assert.ok(long.includes('- 五'));
  assert.ok(long.length < 900, 'the whole opening instruction fits the raised 900 char limit');
  assert.match(long, /不超过 60 字/);
  assert.ok(!buildVisitOpeningPrompt('A', seed, []).includes('最近几次串门你用过的开场白'));
});

test('two consecutive visits get different seeds, recent openings ride along in the prompt, and history is local only', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-visit-topics-'));
  const host = new IdentityStore(join(home, 'host.json'));
  const guest = new IdentityStore(join(home, 'guest.json'));
  host.state.deviceName = 'Mac-Host';
  guest.state.deviceName = 'Mac-Guest';
  host.state.localPets[0].name = '大肥鱼';
  const key = derivePeerKey(host.state.kxPriv, guest.state.kxPub);
  const sink = createServer((req, res) => {
    req.resume();
    req.on('end', () => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true })); });
  });
  await new Promise((r) => sink.listen(0, '127.0.0.1', r));
  const addr = `127.0.0.1:${sink.address().port}`;
  host.upsertPeer({ instanceId: guest.state.instanceId, deviceName: 'Mac-Guest', addresses: [addr] }, key, Date.now(), { kxPub: guest.state.kxPub });

  const seen = [];
  const lines = ['欢迎来我家！我刚在窗台发现一颗像小灯泡的露珠。', '这次我想考考你：什么东西越洗越脏？'];
  let i = 0;
  const services = {
    llm: {
      async *stream(options) {
        seen.push(options);
        const text = lines[Math.min(i++, lines.length - 1)];
        yield { type: 'text-delta', index: 0, text };
        yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 8, totalTokens: 18 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      },
    },
    agentDefaultModel: { currentSelection: () => ({ provider: 'p', model: 'm' }) },
  };
  const chat = createChat({ identity: host, config: normalizeConfig({ chatEnabled: true }), ctx: { get: (k) => services[k] } });

  try {
    const first = await chat.startConversation(guest.state.instanceId, { mode: 'visit', migrationId: 'm1', turns: 2 });
    assert.equal(first.ok, true);
    assert.equal(first.opening, lines[0]);
    assert.equal(seen.length, 1);
    assert.match(seen[0].messages[0].content[0].text, /不强制的小灵感/);
    assert.match(seen[0].messages[0].content[0].text, /自己挑一个/);
    assert.doesNotMatch(seen[0].messages[0].content[0].text, /最近几次串门你用过的开场白/);
    assert.equal(host.state.visitOpenings.length, 1);
    assert.equal(host.state.visitOpenings[0].text, lines[0]);
    const firstSeed = host.state.visitOpenings[0].seed;
    assert.ok(VISIT_TOPIC_SEEDS.some((s) => s.id === firstSeed), 'a seed id is recorded');

    const second = await chat.startConversation(guest.state.instanceId, { mode: 'visit', migrationId: 'm2', turns: 2 });
    assert.equal(second.ok, true);
    assert.equal(second.opening, lines[1]);
    assert.equal(host.state.visitOpenings.length, 2);
    const secondSeed = host.state.visitOpenings[1].seed;
    assert.notEqual(secondSeed, firstSeed, 'consecutive visits use different directions');
    const secondPrompt = seen[1].messages[0].content[0].text;
    assert.match(secondPrompt, /最近几次串门你用过的开场白/);
    assert.ok(secondPrompt.includes(lines[0]), 'the previous opening is listed for the model to avoid');
    assert.ok(secondPrompt.includes(host.state.visitOpenings[0].text));
    assert.ok(secondPrompt.length < 900, 'prompt is not truncated by the per-message limit');

    // Non-visit chats don't touch the visit-opening history.
    const manual = await chat.startConversation(guest.state.instanceId, { turns: 2, topic: '今天过得怎么样？' });
    assert.equal(manual.visit, false);
    assert.equal(host.state.visitOpenings.length, 2);

    // The list is capped at the 8 most recent openings.
    for (let n = 0; n < 8; n++) await chat.startConversation(guest.state.instanceId, { mode: 'visit', migrationId: `mx${n}`, turns: 2 });
    assert.equal(host.state.visitOpenings.length, 8);
    // Since cloud schema v2 the recent opening history travels (encrypted) with the kid so a
    // moved kid does not repeat the same openings; it is still capped at 8.
    const proj = kidProjection(host.state);
    assert.equal(Array.isArray(proj.visitOpenings), true);
    assert.equal(proj.visitOpenings.length, 8);
    assert.equal(proj.visitOpenings[0].text, host.state.visitOpenings[0].text);

    // Moving away / clearing the kid clears the local opener history too.
    host.clearKidForMove();
    assert.equal(host.state.visitOpenings.length, 0);
  } finally {
    sink.closeAllConnections?.();
    await new Promise((r) => sink.close(r));
    rmSync(home, { recursive: true, force: true });
  }
});
