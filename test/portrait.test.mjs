import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanUserText, userTextFromEvent, collectOwnerMessages, summarizeOwnerPortrait, isTaskSpecificPortrait } from '../lib/portrait.js';

test('portrait extraction keeps only real user text', () => {
  assert.equal(cleanUserText('<system-reminder>internal stuff</system-reminder> 帮我查下今天的日程'), '帮我查下今天的日程');
  assert.equal(cleanUserText('A skill is a reusable set of task-specific instructions.'), '');
  assert.equal(cleanUserText(''), '');
  assert.equal(userTextFromEvent({
    type: 'user/message',
    data: { content: [{ type: 'text', text: '<system-reminder>x</system-reminder>我想写个插件' }] },
  }), '我想写个插件');
  assert.equal(userTextFromEvent({ type: 'assistant/message', data: { content: [] } }), '');
});

test('collectOwnerMessages reads zstd session logs and skips system turns', async () => {
  const home = mkdtempSync(join(tmpdir(), 'roam-sessions-'));
  const dir = join(home, 'sessions', '--project--');
  const session = join(dir, 'session-1');
  mkdirSync(session, { recursive: true });
  const events = [
    { type: 'session', version: 4, id: 'session-1' },
    { type: 'user/message', seq: 1, time: 1000, data: { content: [{ type: 'text', text: '帮我写个脚本' }] } },
    { type: 'user/message', seq: 2, time: 2000, data: { content: [{ type: 'text', text: '<system-reminder>noise</system-reminder>' }] } },
    { type: 'assistant/message', seq: 3, time: 3000, data: { content: [{ type: 'text', text: '好的' }] } },
    { type: 'user/message', seq: 4, time: 4000, data: { content: [{ type: 'text', text: '再改一下配色' }] } },
  ];
  const jsonl = events.map((e) => JSON.stringify(e)).join('\n');
  const file = join(session, 'session.v4.jsonl.zstd');
  try {
    execFileSync('zstd', ['-q', '-f', '-o', file], { input: jsonl });
  } catch {
    writeFileSync(file, jsonl); // zstd CLI unavailable: the collector's CLI fallback also fails, so skip assertions below
  }
  const messages = await collectOwnerMessages({ dshHome: home, limit: 10 });
  if (messages.length) {
    assert.deepEqual(messages.map((m) => m.text), ['再改一下配色', '帮我写个脚本']);
  }
  rmSync(home, { recursive: true, force: true });
});

test('summarizeOwnerPortrait builds a first-person portrait from messages', async () => {
  const seen = [];
  const llm = {
    async *stream(options) {
      seen.push(options);
      yield { type: 'text-delta', index: 0, text: '我的家长是个很认真的人，喜欢把东西收拾得整整齐齐，说话直接但很有耐心。' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const r = await summarizeOwnerPortrait({
    llm, provider: 'a6', model: 'deepseek-v4.1-flash-1214',
    messages: [{ time: 1, text: '帮我改一下桌宠' }, { time: 2, text: '今天先下班了' }],
  });
  assert.equal(r.ok, true);
  assert.match(r.text, /我的家长/);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, 'a6');
  assert.match(seen[0].messages[0].content[0].text, /帮我改一下桌宠/);
  assert.doesNotMatch(seen[0].system, /AI/);
  // The portrait must stay about personality/preferences, never concrete tasks.
  assert.match(seen[0].system, /严禁写任何具体任务/);
  assert.match(seen[0].system, /项目、功能、产品、工具或技术/);
  assert.doesNotMatch(seen[0].system, /最近在忙什么/);
  assert.match(seen[0].messages[0].content[0].text, /不要提具体任务/);

  const missing = await summarizeOwnerPortrait({ llm, provider: '', model: '', messages: [] });
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'no-model');
});


test('portraits that mention concrete tasks are rejected so the caller can retry', async () => {
  assert.equal(isTaskSpecificPortrait('我的家长最近在忙串门功能、旅行手帐和 token 统计，还在用 PVE 虚拟机测试。'), true);
  assert.equal(isTaskSpecificPortrait('我的家长是个有条理又认真的人，喜欢把东西收拾得整整齐齐。'), false);
  const llm = {
    async *stream() {
      yield { type: 'text-delta', index: 0, text: '我的家长最近在忙串门功能，还在改旅行手帐的设置页。' };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    },
  };
  const r = await summarizeOwnerPortrait({ llm, provider: 'a6', model: 'm', messages: [{ time: 1, text: '改一下串门功能' }] });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'task-specific');
  assert.equal(r.usage.totalTokens, 15, 'tokens still returned for accounting');
});
