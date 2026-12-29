import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IdentityStore } from '../lib/identity.js';
import { createChat } from '../lib/chat.js';
import { normalizeConfig } from '../lib/config.js';
import { createDiscovery } from '../lib/discovery.js';
import { isNewerVersion } from '../lib/updates.js';
import {
  recallClause, visitVoiceFallback, visitVoicePartner, buildVisitVoiceInstruction, visitVoiceKeepsFacts,
} from '../lib/visit-voice.js';
import { parseParentCommand } from '../lib/chat-actions.js';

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

test('spoken lines keep the parent\'s facts in every mode', () => {
  assert.equal(recallClause('快点回来'), '回来');
  assert.equal(recallClause('回来吃饭了'), '回来吃饭');
  assert.equal(recallClause('该回家了！'), '回家');
  assert.equal(visitVoiceFallback({ mode: 'recall', parentTitle: '爸爸', parentMessage: '快点回来' }), '爸爸叫我回来，我得回去了～');
  assert.equal(visitVoiceFallback({ mode: 'recall', parentTitle: '妈妈', parentMessage: '回来吃饭了' }), '妈妈叫我回来吃饭，我得回去了～');
  assert.equal(visitVoiceFallback({ mode: 'relay-ask', parentTitle: '爸爸', content: '明天有没有空' }), '叔叔阿姨，爸爸让我问一下：明天有没有空～');
  assert.equal(visitVoiceFallback({ mode: 'relay-tell', parentTitle: '家长', content: '明天不用来接我了' }), '叔叔阿姨，家长让我跟你们说一下：明天不用来接我了～');
  assert.equal(
    visitVoiceFallback({ mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0', otherName: '大肥鱼' }),
    '我这边已经是 v0.9.1 啦，你那边还是 v0.9.0。大肥鱼，让你家长也帮你升级一下吧～',
  );
  assert.equal(
    visitVoiceFallback({ mode: 'upgrade-return', selfVersion: '0.9.0', otherVersion: '0.9.1', otherName: '大肥鱼', parentTitle: '爸爸' }),
    '对了爸爸，大肥鱼已经是 v0.9.1 啦，我还是 v0.9.0，也帮我升级一下吧～',
  );
  assert.equal(visitVoiceFallback({ mode: 'unknown' }), '');
});

test('voice instructions and fact checks are faithful', () => {
  const recall = buildVisitVoiceInstruction({ mode: 'recall', parentMessage: '快点回来', parentTitle: '爸爸' });
  assert.match(recall, /爸爸/); assert.match(recall, /快点回来/); assert.match(recall, /回家/);
  const ask = buildVisitVoiceInstruction({ mode: 'relay-ask', content: '明天有没有空', parentTitle: '爸爸' });
  assert.match(ask, /明天有没有空/); assert.match(ask, /问/); assert.match(ask, /叔叔\/阿姨/);
  const tell = buildVisitVoiceInstruction({ mode: 'relay-tell', content: '明天不用来接我了', parentTitle: '爸爸' });
  assert.match(tell, /明天不用来接我了/); assert.match(tell, /原原本本说清楚/);
  const newer = buildVisitVoiceInstruction({ mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0', otherName: '大肥鱼' });
  assert.match(newer, /v0\.9\.1/); assert.match(newer, /v0\.9\.0/); assert.match(newer, /大肥鱼/); assert.match(newer, /升级/);
  const ret = buildVisitVoiceInstruction({ mode: 'upgrade-return', selfVersion: '0.9.0', otherVersion: '0.9.1', otherName: '大肥鱼', parentTitle: '爸爸' });
  assert.match(ret, /0\.9\.1/); assert.match(ret, /0\.9\.0/); assert.match(ret, /爸爸/); assert.match(ret, /升级/);
  assert.match(visitVoicePartner({ mode: 'relay-ask' }, '大肥鱼'), /大肥鱼.*家长/);
  assert.match(visitVoicePartner({ mode: 'upgrade-return' }, '大肥鱼'), /回到自己家/);

  assert.equal(visitVoiceKeepsFacts('爸爸叫我回家吃饭啦，我得回去了～', { mode: 'recall', parentMessage: '快点回来' }), true);
  assert.equal(visitVoiceKeepsFacts('哈哈，我没事呀', { mode: 'recall', parentMessage: '快点回来' }), false);
  assert.equal(visitVoiceKeepsFacts('阿姨好，爸爸让我问问您明天有没有空～', { mode: 'relay-ask', content: '明天有没有空' }), true);
  assert.equal(visitVoiceKeepsFacts('阿姨好，我爸爸今天做了饭～', { mode: 'relay-ask', content: '明天有没有空' }), false);
  assert.equal(visitVoiceKeepsFacts('我这边已经 v0.9.1 了，你那边 v0.9.0，让你家长帮你升级一下吧', { mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0' }), true);
  assert.equal(visitVoiceKeepsFacts('我这边很新，你那边比较旧', { mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0' }), false);
  assert.equal(visitVoiceKeepsFacts('好像有新版本可以升级', { mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0' }), false);
});

test('parents can ask the visiting kid to relay a question or message to the neighbour parent', () => {
  assert.deepEqual(parseParentCommand('问下他家长明天有没有空'), { type: 'relay', mode: 'ask', content: '明天有没有空' });
  assert.deepEqual(parseParentCommand('帮我问一下他家长明天来不来'), { type: 'relay', mode: 'ask', content: '明天来不来' });
  assert.deepEqual(parseParentCommand('问问他妈妈晚上吃什么'), { type: 'relay', mode: 'ask', content: '晚上吃什么' });
  assert.deepEqual(parseParentCommand('跟小蓝的家长说一下明天不用来接我了'), { type: 'relay', mode: 'tell', content: '明天不用来接我了' });
  assert.deepEqual(parseParentCommand('跟他家长说一下，我们今晚不回去吃饭'), { type: 'relay', mode: 'tell', content: '我们今晚不回去吃饭' });
  assert.deepEqual(parseParentCommand('告诉他家长明天早点来'), { type: 'relay', mode: 'tell', content: '明天早点来' });
  for (const t of ['不要问他家长', '别跟家长说了', '问他家长', '跟家长说一下', '我跟他家长说一下', '他家长是谁']) {
    assert.equal(parseParentCommand(t), null, t);
  }
  // Unrelated chat still parses as before.
  assert.deepEqual(parseParentCommand('跟小蓝聊两句'), { type: 'neighborChat', target: '小蓝' });
  assert.deepEqual(parseParentCommand('快点回来'), { type: 'recall' });
});

test('model voice lines use personality, portrait, memory and the parent title; drift falls back', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-voice-'));
  try {
    const id = new IdentityStore(join(home, 'state.json'));
    id.state.localPets = [{ id: 'main', name: '团子', skin: 'azure', species: 'whale' }];
    id.state.adopted = true;
    id.state.parentTitle = '爸爸';
    id.state.personality = '你是个爱笑又有点小傲娇的小女孩，喜欢草莓和讲故事';
    id.state.portrait = { text: '我的爸爸是个每天写代码的工程师，晚上会给我讲故事', updatedAt: 1, summarizedThrough: 0, summarizeEveryDays: 7, enabled: true };
    id.addKidMemory('parent', '爸爸今天给我买了草莓');
    const seen = [];
    const cfg = normalizeConfig({});
    const services = {
      llm: fakeLlm(seen, [
        '爸爸喊我回家啦，我得赶紧回去吃饭了～',
        '叔叔阿姨好，我爸爸让我问问你们，明天有没有空来我家玩呀？',
        '啊，今天天气真好呀',
        '对了爸爸，大肥鱼那边已经是 v0.9.1 啦，我还是 v0.9.0，也帮我升级一下吧～',
      ]),
      agentDefaultModel: { currentSelection: () => ({ provider: 'a6', model: 'm1' }) },
    };
    const chat = createChat({
      identity: id, config: cfg, ctx: { get: (k) => services[k] },
      persona: () => ({
        personality: id.state.personality,
        portrait: id.state.portrait.text,
        parentTitle: id.state.parentTitle,
        memory: id.kidMemoryDigest(20),
      }),
      localVersion: '0.9.0',
    });

    const recall = await chat.visitVoice({ mode: 'recall', parentMessage: '快点回来', peerName: '大肥鱼' });
    assert.equal(recall, '爸爸喊我回家啦，我得赶紧回去吃饭了～');
    assert.equal(seen.length, 1);
    assert.match(seen[0].system, /爱笑又有点小傲娇的小女孩/);
    assert.match(seen[0].system, /每天写代码的工程师/);
    assert.match(seen[0].system, /爸爸今天给我买了草莓/);
    assert.match(seen[0].system, /称呼用户为「爸爸」/);
    assert.match(seen[0].system, /你的爸爸刚刚在聊天里对你说：「快点回来」/);
    assert.match(seen[0].system, /要让人听出来是爸爸叫你回去的/);
    assert.doesNotMatch(seen[0].system, /\[\[END\]\]/);

    const ask = await chat.visitVoice({ mode: 'relay-ask', content: '明天有没有空', peerName: '大肥鱼' });
    assert.match(ask, /明天有没有空/);
    assert.match(seen[1].system, /明天有没有空/);
    assert.match(seen[1].system, /性格设定/);

    // A model reply that loses the message is replaced by the faithful template.
    const drifted = await chat.visitVoice({ mode: 'relay-tell', content: '明天不用来接我了', peerName: '大肥鱼' });
    assert.equal(drifted, '叔叔阿姨，爸爸让我跟你们说一下：明天不用来接我了～');
    assert.match(seen[2].system, /明天不用来接我了/);

    const upgrade = await chat.visitVoice({ mode: 'upgrade-return', selfVersion: '0.9.0', otherVersion: '0.9.1', otherName: '大肥鱼' });
    assert.equal(upgrade, '对了爸爸，大肥鱼那边已经是 v0.9.1 啦，我还是 v0.9.0，也帮我升级一下吧～');
    assert.match(seen[3].system, /0\.9\.1/); assert.match(seen[3].system, /0\.9\.0/);

    // No model configured: template still carries the facts.
    const bare = createChat({ identity: id, config: cfg, ctx: { get: () => undefined }, persona: () => ({ parentTitle: '爸爸' }), localVersion: '0.9.0' });
    assert.equal(await bare.visitVoice({ mode: 'recall', parentMessage: '该回家了' }), '爸爸叫我回家，我得回去了～');
    assert.equal(await bare.visitVoice({ mode: 'relay-ask', content: '明天有没有空' }), '叔叔阿姨，爸爸让我问一下：明天有没有空～');
    assert.equal(
      await bare.visitVoice({ mode: 'upgrade-newer', selfVersion: '0.9.1', otherVersion: '0.9.0', otherName: '团子' }),
      '我这边已经是 v0.9.1 啦，你那边还是 v0.9.0。团子，让你家长也帮你升级一下吧～',
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('version is advertised and stored on peers; comparison picks the newer side', () => {
  assert.equal(isNewerVersion('0.9.1', '0.9.0'), true);
  assert.equal(isNewerVersion('0.9.0', '0.9.1'), false);
  assert.equal(isNewerVersion('0.9.1', ''), false, 'unknown peer version never triggers a reminder');
  const home = mkdtempSync(join(tmpdir(), 'roam-ver-'));
  try {
    const id = new IdentityStore(join(home, 'state.json'));
    const disc = createDiscovery({ identity: id, config: normalizeConfig({ discoveryEnabled: false }), getHttpPort: () => 12345, localVersion: '0.9.1' });
    assert.equal(disc.makeBeacon().appVersion, '0.9.1');
    assert.equal(disc.signedBase().appVersion, '0.9.1');
    assert.equal(disc.signedBase().pluginVersion, '0.9.1');
    const peer = id.upsertPeer({ instanceId: 'peer-1', deviceName: 'Mac-B' }, 'k', Date.now(), { kxPub: 'x', version: '0.9.0' });
    assert.equal(peer.version, '0.9.0');
    id.touchPeer('peer-1', { version: '0.9.2' });
    assert.equal(id.state.peers['peer-1'].version, '0.9.2');
    // Missing version in a later message keeps the previously advertised one.
    id.upsertPeer({ instanceId: 'peer-1', deviceName: 'Mac-B' }, 'k', Date.now(), { kxPub: 'x' });
    assert.equal(id.state.peers['peer-1'].version, '0.9.2');
    // Moving the kid away clears the reminder.
    id.state.pendingUpgrade = { hostVersion: '0.9.2', guestVersion: '0.9.0', hostKidName: '团子', at: Date.now() };
    id.clearKidForMove();
    assert.equal(id.state.pendingUpgrade, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('arrival welcome: the host family greets the guest at the door', () => {
  assert.equal(visitVoiceFallback({ mode: 'arrival-welcome', otherName: '小蓝' }), '「小蓝」来啦！快进来快进来～我正等着你一起玩呢！');
  assert.match(visitVoicePartner({ mode: 'arrival-welcome' }, '小蓝'), /自己家.*门口/);
  const prompt = buildVisitVoiceInstruction({ mode: 'arrival-welcome', otherName: '小蓝' });
  assert.match(prompt, /小蓝/); assert.match(prompt, /欢迎/); assert.match(prompt, /快进来/);
  assert.equal(visitVoiceKeepsFacts('小蓝来啦！快进来～', { mode: 'arrival-welcome', otherName: '小蓝' }), true);
  assert.equal(visitVoiceKeepsFacts('今天天气真好呀，我们去公园吧', { mode: 'arrival-welcome', otherName: '小蓝' }), false);
});
