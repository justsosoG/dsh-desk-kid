/**
 * Short spoken lines a kid says while visiting (or right after coming home), driven by
 * what the parent said in chat or by the two households' plugin versions. Pure helpers:
 * the host builds a prompt, calls the model, checks the answer kept the facts, and falls
 * back to these natural templates whenever no model is configured or the model drifted.
 */

function clean(value, max = 240) {
  return String(value ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function stripEnd(value) {
  return String(value ?? '').replace(/[。.!！?？~～…]+$/g, '').trim();
}

/** The part of a come-home message a child would naturally repeat: 「快点回来」→「回来」. */
export function recallClause(parentMessage) {
  let s = stripEnd(clean(parentMessage, 60));
  s = s.replace(/^(?:你)?(?:快点|赶紧|赶快|马上|立刻|立即|现在就|现在|抓紧|麻溜|给我|可以|记得|该|要|先|快)+/, '');
  s = s.replace(/(?:吧|呀|啊|哦|啦|嘛|呗|了)+$/g, '');
  if (!s || s.length > 18) return '回家';
  return s;
}

/**
 * @param {{mode:'recall'|'relay-ask'|'relay-tell'|'upgrade-newer'|'upgrade-return', parentTitle?:string,
 *   parentMessage?:string, content?:string, selfVersion?:string, otherVersion?:string, otherName?:string}} voice
 */
export function visitVoiceFallback(voice = {}) {
  const title = clean(voice.parentTitle, 8) || '家长';
  const mode = voice.mode;
  if (mode === 'recall') return `${title}叫我${recallClause(voice.parentMessage)}，我得回去了～`;
  if (mode === 'arrival-welcome') {
    const guest = clean(voice.otherName || voice.guestName, 16) || '小朋友';
    return `「${guest}」来啦！快进来快进来～我正等着你一起玩呢！`;
  }
  if (mode === 'relay-ask') {
    const content = stripEnd(clean(voice.content, 70));
    return content ? `叔叔阿姨，${title}让我问一下：${content}～` : `${title}让我问一下叔叔阿姨一件事～`;
  }
  if (mode === 'relay-tell') {
    const content = stripEnd(clean(voice.content, 70));
    return content ? `叔叔阿姨，${title}让我跟你们说一下：${content}～` : `${title}让我跟叔叔阿姨说一件事～`;
  }
  if (mode === 'upgrade-newer') {
    const other = clean(voice.otherName, 16) || '小朋友';
    return `我这边已经是 v${clean(voice.selfVersion, 24)} 啦，你那边还是 v${clean(voice.otherVersion, 24)}。${other}，让你家长也帮你升级一下吧～`;
  }
  if (mode === 'upgrade-return') {
    const other = clean(voice.otherName, 16) || '邻居家';
    return `对了${title}，${other}已经是 v${clean(voice.otherVersion, 24)} 啦，我还是 v${clean(voice.selfVersion, 24)}，也帮我升级一下吧～`;
  }
  return '';
}

/** System-prompt description of who the kid is speaking to in this voice line. */
export function visitVoicePartner(voice = {}, peer = '朋友') {
  const title = clean(voice.parentTitle, 8) || '家长';
  if (voice.mode === 'upgrade-return') return `你刚回到自己家，正陪在你最亲的${title}身边，你要跟${title}说一件刚才串门时发现的事`;
  if (voice.mode === 'arrival-welcome') return `你现在在自己家，好朋友「${peer}」刚到你家门口，你在门口迎接他/她`;
  if (voice.mode === 'recall') return `你现在正在好朋友「${peer}」家串门，马上要回家了，正在跟好朋友或好朋友的家长当面说话`;
  if (voice.mode === 'relay-ask' || voice.mode === 'relay-tell') return `你现在正在好朋友「${peer}」家串门，正在跟好朋友的家长当面说话（可以称呼「叔叔/阿姨」，不要乱猜对方性别）`;
  return `你现在正在好朋友「${peer}」家串门，正在跟好朋友当面说话`;
}

/** Model instruction for a voice line. Keeps the parent's facts and the two versions intact. */
export function buildVisitVoiceInstruction(voice = {}, parentTitle = '家长', maxChars = 80) {
  const title = clean(voice.parentTitle || parentTitle, 8) || '家长';
  const max = Math.max(30, Number(maxChars) || 80);
  const content = clean(voice.content, 160);
  const fallback = visitVoiceFallback({ ...voice, parentTitle: title });
  if (voice.mode === 'arrival-welcome') {
    const guest = clean(voice.otherName || voice.guestName, 16) || '小朋友';
    return [
      `现在好朋友「${guest}」刚到你家门口来串门。请用一句自然、热情、口语化的话欢迎他/她进屋，可以带上他/她的名字，也可以说说你们接下来想一起玩什么（不要编造夸张的事）。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，不超过 ${max} 字，不要解释，不要加引号，不要提 AI 或程序。`,
    ].join('\n');
  }
  if (voice.mode === 'recall') {
    return [
      `你的${title}刚刚在聊天里对你说：「${clean(voice.parentMessage, 200)}」`,
      `你现在要马上回家了。请用一句自然、口语化的话，告诉好朋友或好朋友的家长你要回家了；要让人听出来是${title}叫你回去的，并自然带上${title}说的内容。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，20～40 字以内，不要解释，不要加引号，不要提 AI 或程序。`,
    ].join('\n');
  }
  if (voice.mode === 'relay-ask') {
    return [
      `你的${title}刚刚在聊天里让你问好朋友的家长一件事：「${content}」`,
      `请用一句自然、口语化的话，当面跟好朋友的家长问这件事（可以称呼叔叔/阿姨，不要猜性别）。必须把要问的内容「${content}」说清楚，不要自己编造答案。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，不超过 ${max} 字，不要解释，不要加引号。`,
    ].join('\n');
  }
  if (voice.mode === 'relay-tell') {
    return [
      `你的${title}刚刚在聊天里让你跟好朋友的家长说一下：「${content}」`,
      `请用一句自然、口语化的话，当面把这件事告诉好朋友的家长（可以称呼叔叔/阿姨，不要猜性别）。必须把要说的内容「${content}」原原本本说清楚，不要漏掉关键信息。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，不超过 ${max} 字，不要解释，不要加引号。`,
    ].join('\n');
  }
  if (voice.mode === 'upgrade-newer') {
    const other = clean(voice.otherName, 16) || '小朋友';
    return [
      `你刚发现：你这边的插件已经是 v${clean(voice.selfVersion, 24)}，而好朋友「${other}」那边还是 v${clean(voice.otherVersion, 24)}，你的版本比对方新。`,
      `请用一句自然、口语化的话告诉「${other}」这件事，并提醒他/她请自己的家长帮忙升级一下。要把两边的版本号都说出来，语气是小朋友之间分享新发现，不要挖苦、不要命令、不要像系统通知。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，不超过 ${max} 字，不要解释，不要加引号。`,
    ].join('\n');
  }
  if (voice.mode === 'upgrade-return') {
    const other = clean(voice.otherName, 16) || '邻居家';
    return [
      `你刚串门回来，发现「${other}」那边已经是 v${clean(voice.otherVersion, 24)} 了，而我们家还是 v${clean(voice.selfVersion, 24)}。`,
      `请用一句自然、亲昵的话告诉${title}这件事，并请${title}也帮你升级一下。要把两边的版本号都说出来，可以带一点羡慕或撒娇，但不要抱怨。`,
      `参考说法（不要照抄）：「${fallback}」`,
      `只输出这一句话，不超过 ${max} 字，不要解释，不要加引号。`,
    ].join('\n');
  }
  return '';
}

/**
 * Did the model keep the facts the parent / version comparison requires? If not, the
 * caller uses the deterministic fallback instead, so a mush reply never loses the message.
 */
export function visitVoiceKeepsFacts(line, voice = {}) {
  const text = clean(line, 400);
  if (!text) return false;
  const compact = (value) => clean(value, 400).replace(/[\s，,。.!！?？~～…：:；;、"“”'‘’（）()]/g, '');
  if (voice.mode === 'arrival-welcome') return /来|进|欢迎|快/.test(text) && text.length <= 90;
  if (voice.mode === 'recall') return /回|走|家/.test(text);
  if (voice.mode === 'relay-ask' || voice.mode === 'relay-tell') {
    const key = compact(voice.content);
    if (!key) return false;
    const got = compact(text);
    const head = key.slice(0, Math.min(4, key.length));
    const tail = key.length > 6 ? key.slice(-4) : head;
    return got.includes(head) || got.includes(tail);
  }
  if (voice.mode === 'upgrade-newer' || voice.mode === 'upgrade-return') {
    // Version strings contain dots, so compare them verbatim (whitespace folded only).
    const self = String(voice.selfVersion || '').replace(/\s+/g, '');
    const other = String(voice.otherVersion || '').replace(/\s+/g, '');
    if (!self || !other) return false;
    const got = text.replace(/\s+/g, '');
    return got.includes(self) && got.includes(other) && /升级|更新|新版|版本/.test(text);
  }
  return false;
}
