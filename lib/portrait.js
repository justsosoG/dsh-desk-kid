/**
 * Owner portrait: periodically summarize "what kind of person is my owner"
 * from real DSH user messages, using the configured model. The portrait is
 * later shared when two pets chat about their owners.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveDshHome } from './identity.js';
import { isUpstreamErrorText } from './chat.js';

const execFileAsync = promisify(execFile);
const zstdAsync = typeof zlib.zstdDecompress === 'function' ? promisify(zlib.zstdDecompress) : null;

const SKIP_TEXT = /^(<system-reminder>|Agent lead sent|The following information|Current working directory|A skill is a reusable)/;

/** Strip reminder/system blocks that DSH appends to user turns. */
export function cleanUserText(text) {
  let s = String(text ?? '');
  s = s.replace(/<(system|system-reminder|skill)[a-z-]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/^Agent lead sent a message:\s*/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s || SKIP_TEXT.test(s)) return '';
  return s.slice(0, 400);
}

/** Extract user-authored text from one DSH session event. */
export function userTextFromEvent(event) {
  if (!event || event.type !== 'user/message') return '';
  const content = event.data?.content;
  if (!Array.isArray(content)) return '';
  const parts = [];
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text);
  }
  return cleanUserText(parts.join('\n'));
}

/**
 * Collect recent owner messages from on-disk DSH session logs (.jsonl.zstd).
 * Best-effort: corrupt files are skipped; returns newest-first limited list.
 */
export async function collectOwnerMessages({ dshHome = resolveDshHome(), since = 0, limit = 80 } = {}) {
  const out = [];
  const root = join(dshHome, 'sessions');
  let dirs = [];
  try {
    dirs = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => join(root, d.name));
  } catch {
    return out;
  }
  // Collect candidates with their mtimes first so a summary update can skip
  // sessions that predate the last summary and are guaranteed unchanged.
  const candidates = [];
  for (const dir of dirs) {
    let sessions = [];
    try {
      sessions = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory()).slice(0, 60);
    } catch {
      continue;
    }
    for (const session of sessions) {
      const file = join(dir, session.name, 'session.v4.jsonl.zstd');
      try {
        const info = await stat(file);
        if (Date.now() - info.mtimeMs > 30 * 86400000) continue;
        if (since > 0 && info.mtimeMs < since) continue;
        candidates.push({ file, mtime: info.mtimeMs });
      } catch {
        /* skip unreadable session file */
      }
    }
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  for (const { file } of candidates) {
    let text;
    try {
      text = zstdAsync
        ? (await zstdAsync(await readFile(file))).toString('utf8')
        : (await execFileAsync('zstd', ['-dc', file], { timeout: 3000, maxBuffer: 8 * 1024 * 1024 })).stdout;
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.startsWith('{')) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type !== 'user/message') continue;
      if (Number(event.time) < since) continue;
      const msg = userTextFromEvent(event);
      if (!msg) continue;
      out.push({ time: Number(event.time) || 0, text: msg });
    }
    if (out.length > 4000) break;
  }
  out.sort((a, b) => b.time - a.time);
  return out.slice(0, limit);
}

/** Build the portrait system prompt; `title` is what the kid calls the user (家长/爸爸/妈妈). */
export function portraitSystemPrompt(title = '家长') {
  const t = String(title || '家长').trim().slice(0, 8) || '家长';
  return `你是一只住在电脑桌面上的小桌宠。这台电脑是你的家，用户是你的${t}，你是${t}的孩子（不是宠物与主人的关系）。请根据${t}最近发给你的真实消息，用第一人称“我的${t}……”写一段 80–160 字的画像。只概括${t}稳定的性格、兴趣偏好、说话风格、生活习惯，以及平时怎么和你相处。严禁写任何具体任务、项目、功能、产品、工具或技术——例如不要出现“旅行手帐”“串门”“桌宠”“插件”“token”“虚拟机”“代码”“开发”“模型”“接口”“设置”“版本”这类词，把具体的事情抽象成性格（比如“爱折腾新东西”“做事有条理”）。只写你从消息里能看出来的，不要编造；用可爱、自然的语气，不要使用“主人”这个词。直接输出画像文本。`;
}

/** Concrete product/feature/tool/task words that must never appear in a portrait. */
const TASK_WORD_RE = /旅行手[账帐]|串门|插件|桌宠|DSH|DeepSeek|token|Token|虚拟机|PVE|代码|编程|开发|项目|功能|模型|接口|API|bug|报错|部署|服务器|数据库|前端|后端|设置页|设置里|界面|提示词|画像|人格|调试|版本/;

export function isTaskSpecificPortrait(text) {
  return TASK_WORD_RE.test(String(text || ''));
}

/**
 * Ask the configured LLM to summarize the owner portrait from recent messages.
 * Returns { ok, text } or { ok:false, reason }.
 */
export async function summarizeOwnerPortrait({ llm, provider, model, messages, signal, extraInstruction = '', parentTitle = '家长', memory = '' }) {
  if (!llm || !provider || !model) return { ok: false, reason: 'no-model' };
  if (!Array.isArray(messages) || messages.length === 0) return { ok: false, reason: 'no-messages' };
  const t = String(parentTitle || '家长').trim().slice(0, 8) || '家长';
  const sample = messages.slice(0, 40).map((m) => `- ${String(m.text || '').slice(0, 140)}`).join('\n');
  const memoryBlock = String(memory || '').trim() ? `\n\n我和${t}最近的悄悄话（也可作为了解${t}的依据）：\n${String(memory).trim().slice(0, 1200)}` : '';
  const userText = `我的${t}最近说过这些话：\n${sample}${memoryBlock}\n\n请写一段我的${t}是什么样的人的画像（只写性格、偏好和相处方式，不要提具体任务、项目或工具）。${extraInstruction ? '\n\n' + extraInstruction : ''}`;
  try {
    const system = portraitSystemPrompt(t);
    const consume = async (withTemp) => {
      let text = '';
      let usage = null;
      let failure = '';
      const opts = { provider, model, ...(signal ? { signal } : {}), system, messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }] };
      if (withTemp) opts.temperature = 0.7;
      for await (const chunk of llm.stream(opts)) {
        if (chunk.type === 'text-delta') text += chunk.text;
        if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage;
        if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
          failure = chunk.reason?.failure?.message || chunk.reason?.kind || 'failed';
        }
      }
      return { text, usage, failure };
    };
    let { text, usage, failure } = await consume(true);
    // Providers like "auto" reject `temperature`; retry once without it.
    if (failure && /temperature/i.test(failure) && !text) ({ text, usage, failure } = await consume(false));
    if (failure) return { ok: false, reason: failure, usage };
    const clean = text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return { ok: false, reason: 'empty-reply', usage };
    if (isUpstreamErrorText(clean)) return { ok: false, reason: 'upstream-error', usage };
    if (isTaskSpecificPortrait(clean)) return { ok: false, reason: 'task-specific', text: clean.slice(0, 1200), usage };
    return { ok: true, text: clean.slice(0, 1200), usage };
  } catch (error) {
    return { ok: false, reason: String(error?.message || error) };
  }
}
