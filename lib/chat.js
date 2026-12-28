/** Pet-to-pet messaging during visits: greetings, notes, and short replies. */

import { PROTOCOL_VERSION, randomNonce, signMessage, verifyMessage } from './crypto.js';
import { GAME_MOVES, judgeGame } from './rewards.js';

const FALLBACK_LINES = [
  '收到啦，下次来找我玩～',
  '哈哈，说得真好！',
  '我在串门呢，回头再聊～',
  '要不要一起去别家逛逛？',
  '嗯嗯，记下啦！',
];
const GIFT_THANKS = ['哇，谢谢你的礼物，好喜欢～', '收到啦，谢谢你！', '嘿嘿，我收下啦，下次请你吃好吃的～'];
const GAME_PHRASE = { win: '我赢啦！', lose: '呜呜，我输啦…', draw: '平局，再来一局！' };
const CHAT_FALLBACKS = [
  '今天天气真好呀，你那边呢？',
  '哈哈，我刚才还偷偷吃了一口小鱼干～',
  '要不要一起出去玩一会儿？',
  '我刚刚学会了一个新动作，等下表演给你看！',
  '家长刚才在工作，我乖乖陪着呢～',
  '嗯嗯，和朋友聊天最开心啦！',
];
const OPENING_LINES = ['嗨，今天过得怎么样呀？', '嘿，来聊两句嘛～', '好久不见，最近在忙什么呢？'];
const END_MARK = '[[END]]';
const CLOSING_LINES = ['今天聊得真开心，下次再一起玩呀～', '好啦，我该回去啦，下次再聊～', '好呀好呀，今天先聊到这儿，拜拜～'];
const PARENT_FALLBACKS = ['嗯嗯，我记住啦～', '好呀，我最喜欢跟你说悄悄话了！', '我知道啦，我会乖乖的～', '那你也要注意休息呀！'];

/** Some provider routes stream a human-readable error as if it were content. */
export function isUpstreamErrorText(text) {
  const s = String(text || '');
  return /upstream\s+temporarily\s+unavailable|service\s+unavailable|rate\s+limit|too\s+many\s+requests|internal\s+server\s+error|invalid\s+api\s+key|insufficient\s+quota|please\s+retry|请求过于频繁|服务暂时不可用|系统繁忙|模型不可用/i.test(s);
}

export function createChat({ identity, config, ctx, getLocalPetIds = () => [], modelCandidates = null, persona = null, log = () => {} }) {
  const lastReplyAt = new Map();
  const activeThreads = new Map(); // threadId -> { turn, at }
  let seq = 0;

  /** The user-configured maximum conversation length is in rounds (双方各说一句 = 1 轮). */
  function localRounds() {
    const n = Math.round(Number(identity.state.chatMaxRounds));
    return Number.isFinite(n) ? Math.min(20, Math.max(1, n)) : 6;
  }
  function peerRounds(peer) {
    const n = Math.round(Number(peer?.chatMaxRounds));
    return Number.isFinite(n) && n > 0 ? Math.min(20, n) : 0;
  }
  /** Overall limit = the smaller of the two kids' limits (messages = rounds × 2). */
  function effectiveMaxTurns(peer) {
    const local = localRounds() * 2;
    const remote = peerRounds(peer) * 2;
    return remote > 0 ? Math.min(local, remote) : local;
  }

  function localPetIds() {
    // Prefer visiting pets so a guest answers as itself while staying here.
    const incoming = identity.state.incomingVisits?.guestIds || [];
    return [...incoming, ...getLocalPetIds()];
  }

  function pickTargetPetId() {
    return localPetIds()[0] || 'main';
  }

  /** The machine's own pet, even while it is away visiting (availableLocalPets filters those out). */
  function ownPet() {
    return identity.state.localPets?.[0] || { id: 'main', name: '大肥鱼' };
  }

  /** The guest currently staying here that came from this machine, if any. */
  function guestForSource(instanceId) {
    if (!instanceId) return null;
    return (identity.state.guests || []).find((g) => g && g.fromInstanceId === instanceId) || null;
  }

  async function postTo(address, message, key) {
    const controller = new AbortController();
    // 6s: a peer may be busy answering a chat turn (an LLM stream) before it handles us.
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const signed = signMessage({
        ...message,
        v: PROTOCOL_VERSION,
        seq: ++seq,
        ts: Date.now(),
        nonce: randomNonce(),
        from: {
          ...message.from,
          name: message.from?.name || identity.state.deviceName,
          instanceId: identity.state.instanceId,
          deviceName: identity.state.deviceName,
        },
      }, key);
      const res = await fetch(`http://${address}/roam/talk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(signed),
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const body = await res.json();
      return body?.ok === true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async function send(peer, message, { queueOnFailure = true } = {}) {
    if (!peer) return false;
    const key = identity.peerKey(peer.instanceId);
    if (!key) return false;
    const addresses = peer.lastAddress ? [peer.lastAddress, ...(peer.addresses || [])] : (peer.addresses || []);
    const unique = [...new Set(addresses)];
    for (const address of unique) {
      if (await postTo(address, message, key)) {
        identity.touchPeer(peer.instanceId, { lastAddress: address });
        return true;
      }
    }
    if (queueOnFailure) identity.queueMessage({ ...message, to: { ...message.to, instanceId: peer.instanceId } });
    return false;
  }

  async function flushPending() {
    const pending = [...identity.state.pendingMessages];
    for (const msg of pending) {
      const peer = identity.state.peers[msg.to?.instanceId];
      if (!peer) continue;
      const key = identity.peerKey(peer.instanceId);
      if (!key) continue;
      const { queuedAt, ...payload } = msg;
      const addresses = peer.lastAddress ? [peer.lastAddress, ...(peer.addresses || [])] : (peer.addresses || []);
      let sent = false;
      for (const address of [...new Set(addresses)]) {
        if (await postTo(address, payload, key)) {
          sent = true;
          break;
        }
      }
      if (sent) {
        identity.state.pendingMessages = identity.state.pendingMessages.filter((x) => x !== msg);
        identity.save();
      }
    }
  }

  function candidates() {
    if (typeof modelCandidates === 'function') {
      try {
        const list = modelCandidates();
        if (Array.isArray(list) && list.length) return list;
      } catch { /* fall through */ }
    }
    const sel = ctx?.agentDefaultModel?.currentSelection?.() || ctx?.get?.('agentDefaultModel')?.currentSelection?.();
    return sel && sel.provider && sel.model ? [{ provider: sel.provider, model: sel.model }] : [];
  }

  /** Compose the system prompt: built-in rules + user persona + owner portrait. */
  function buildSystemPrompt(me, peer, scene, final, opening = false) {
    // The title the kid uses for the user (家长 / 爸爸 / 妈妈 …); read fresh each call.
    let parentTitle = '家长';
    let portrait = '';
    let personality = '';
    let memory = '';
    try {
      const p = typeof persona === 'function' ? persona() : null;
      parentTitle = (p?.parentTitle && String(p.parentTitle).trim().slice(0, 8)) || '家长';
      personality = p?.personality || '';
      portrait = p?.portrait || '';
      memory = p?.memory || '';
    } catch { /* persona optional */ }
    const isParent = scene === 'parent';
    const isOpen = opening === true;
    const partnerDesc = isParent
      ? `现在陪在你身边的是你最亲的${parentTitle}（也就是这台电脑的使用者），你正在和${parentTitle}说悄悄话。请用一句完整、自然、亲昵的话回应${parentTitle}，可以适当撒撒娇、说心里话，也可以主动问${parentTitle}问题`
      : `现在你正在和另一只桌宠「${peer}」聊天，请用一句完整的话接着聊`;
    let base = `你是「${me}」，一只住在电脑桌面上的可爱小桌宠。这台电脑是你的家，用户是你的${parentTitle}，你是${parentTitle}的孩子（不是宠物与主人的关系）。${partnerDesc}，不超过 ${config.maxChatChars} 字，语气轻松俏皮，像家里人/好朋友之间日常闲聊，不要提 AI、模型、程序，不要输出解释或引号，不要用省略号把话截断。`;
    let extra = '';
    if (scene === 'visit') {
      extra += `\n\n现在「${peer}」来你家串门，你们是好朋友。请像小孩子招待朋友一样自然地聊天，有来有往，不要只说客套话。`;
    }
    // Openings must never end the conversation: some models happily append the marker
    // to their very first line, which used to stop a visit chat after a single sentence.
    if (!isParent && !isOpen) {
      extra += `\n\n如果话题已经自然聊完了、或者对方已经道别，请在你回复的最末尾加上 ${END_MARK} 标记（只加标记，不要解释）；话题还没聊完就不要加。`;
    }
    if (final) {
      extra += `\n这将是这次对话的最后一句话：请自然地把当前话题收个尾或道个别，不要再提新问题、新话题，并在末尾加上 ${END_MARK}。`;
    }
    if (personality) extra += `\n\n你的性格设定：${String(personality).slice(0, 1200)}`;
    if (portrait) extra += `\n\n你对自己${parentTitle}（你的家里人）的了解：${String(portrait).slice(0, 800)}`;
    if (portrait && !isParent) extra += `\n和朋友聊到各自${parentTitle}时可以自然地分享你了解到的信息，但不要编造没发生的事。`;
    if (memory) extra += `\n\n你和${parentTitle}最近的悄悄话记忆（可自然引用，别编造没说过的事）：\n${String(memory).slice(0, 1600)}`;
    extra += `\n\n你称呼用户为「${parentTitle}」，不要叫主人，也不要把电脑名当成${parentTitle}的称呼。`;
    return base + extra;
  }

  async function generateReply(incoming) {
    const llm = ctx?.llm || ctx?.get?.('llm');
    const list = candidates();
    const me = String(incoming.speakerName || identity.availableLocalPets()[0]?.name || '大肥鱼').slice(0, 24);
    const peer = String(incoming.peerName || incoming.from?.name || '朋友').slice(0, 24);
    if (llm && list.length) {
      for (const sel of list) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const history = Array.isArray(incoming.history) ? incoming.history.slice(-12) : [];
          // Pass prior turns as a transcript inside ONE user message. Hand-built
          // `assistant` messages lack the DSH `source` metadata and would crash
          // dsh-llm's forAdapter (it reads source.replayState on assistant turns).
          // Role attribution uses the explicit side label, never the pet name
          // (both pets can be called the same thing).
          const transcript = history
            .map((h) => `${h.role === 'self' ? me : peer}：${String(h.text || '').slice(0, 200)}`)
            .join('\n');
          const userText = transcript
            ? `之前的对话：\n${transcript}\n\n对方刚刚说：${String(incoming.text || '').slice(0, 240)}`
            : String(incoming.text || '').slice(0, 240);
          const finalHint = incoming.final
            ? `\n\n（记住：这是这次对话的最后一句，请自然地把话题收个尾或者道个别，不要提新问题，并在结尾加上 ${END_MARK}。）`
            : '';
          const messages = [{ role: 'user', content: [{ type: 'text', text: userText + finalHint }] }];
          const system = buildSystemPrompt(me, peer, incoming.scene, Boolean(incoming.final), incoming.kind === 'chat-opening');
          const consume = async (withTemp) => {
            let text = '';
            let failure = '';
            let usage = null;
            const opts = { provider: sel.provider, model: sel.model, signal: controller.signal, system, messages };
            if (withTemp) opts.temperature = 1;
            for await (const chunk of llm.stream(opts)) {
              if (chunk.type === 'text-delta') text += chunk.text;
              if (chunk.type === 'usage' && chunk.usage) usage = chunk.usage;
              if (chunk.type === 'finish' && (chunk.reason?.kind === 'error' || chunk.reason?.kind === 'aborted')) {
                failure = chunk.reason?.failure?.message || chunk.reason?.kind || 'failed';
              }
            }
            return { text, failure, usage };
          };
          let { text, failure, usage } = await consume(true);
          // Some provider routes (e.g. "auto") reject `temperature`; retry once without it.
          if (failure && /temperature/i.test(failure) && !text) ({ text, failure, usage } = await consume(false));
          if (usage) {
            try {
            identity.recordTokenUsage(usage, {
                peerInstanceId: incoming.from?.instanceId || incoming.peerInstanceId || '',
                peerName: peer,
                kind: incoming.usageKind || 'chat',
              });
            } catch { /* token accounting must never break a chat */ }
          }
          if (!failure) {
            let raw = text;
            let ended = false;
            if (raw.includes(END_MARK)) {
              ended = true;
              raw = raw.split(END_MARK).join(' ');
            }
            const cleanAll = raw.replace(/[\r\n"“”]/g, ' ').trim();
            let clean = cleanAll;
            // Never cut a sentence in half at maxChatChars: allow a small overage,
            // otherwise trim at the last sentence boundary within that overage.
            if (cleanAll.length > config.maxChatChars + 40) {
              const window = cleanAll.slice(0, config.maxChatChars + 40);
              const ends = [...window.matchAll(/[。！？!?]/g)];
              clean = ends.length ? window.slice(0, ends[ends.length - 1].index + 1).trim() : window.trim() + '…';
            }
            if (clean && !isUpstreamErrorText(clean)) return { text: clean, ended: ended || Boolean(incoming.final) };
            if (clean) log('warn', `[dsh-desk-kid] llm reply contained upstream error text (${sel.provider}/${sel.model}): ${clean.slice(0, 80)}`);
          } else {
            log('warn', `[dsh-desk-kid] llm reply skipped (${sel.provider}/${sel.model}): ${failure}`);
          }
        } catch (error) {
          log('warn', `[dsh-desk-kid] llm reply failed (${sel.provider}/${sel.model}): ${error?.message || error}`);
        } finally {
          clearTimeout(timer);
        }
      }
    }
    if (incoming.final) {
      return { text: CLOSING_LINES[Math.floor(Math.random() * CLOSING_LINES.length)], ended: true };
    }
    const pool = incoming.kind === 'gift' ? GIFT_THANKS
      : incoming.scene === 'parent' ? PARENT_FALLBACKS
        : (incoming.kind === 'chat' || incoming.kind === 'chat-opening' || incoming.kind === 'visit-chat') ? CHAT_FALLBACKS : FALLBACK_LINES;
    return { text: pool[Math.floor(Math.random() * pool.length)], ended: false };
  }

  /** Whether the host has a configured DSH model for pet conversations. */
  function modelInfo() {
    const llm = ctx?.llm || ctx?.get?.('llm');
    const list = candidates();
    const sel = list[0];
    return { available: Boolean(llm && sel?.provider && sel?.model), provider: sel?.provider || '', model: sel?.model || '', candidates: list };
  }

  /** Send one chat turn with one immediate retry; queue it if the peer is still unreachable. */
  async function sendChatTurn(peer, payload) {
    if (await send(peer, payload, { queueOnFailure: false })) return true;
    await new Promise((resolve) => setTimeout(resolve, 800));
    return send(peer, payload, { queueOnFailure: true });
  }

  /**
   * Private chat between the user (家长/爸爸/妈妈) and their own kid. The kid answers
   * in character using the configured model, and both turns are written into the kid's
   * memory so future chats (with the parent and with neighbors) can reference them.
   */
  async function kidChat(text) {
    const own = ownPet();
    const kidName = own.name || '大肥鱼';
    let parentTitle = '家长';
    try { parentTitle = (typeof persona === 'function' && persona()?.parentTitle) || '家长'; } catch { /* ignore */ }
    const message = String(text ?? '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 200);
    if (!message) return { ok: false, reason: 'empty-text' };
    // The parent's line lands in memory first so the reply is generated with it present.
    identity.addKidMemory('parent', message);
    // Recent memory (before this reply) as transcript history for continuity.
    const history = (identity.state.kidMemory || []).slice(-14)
      .map((m) => ({ role: m.role === 'kid' ? 'self' : 'peer', name: m.role === 'kid' ? kidName : parentTitle, text: m.text }));
    const res = await generateReply({
      speakerName: kidName,
      peerName: parentTitle,
      scene: 'parent',
      kind: 'parent-chat',
      usageKind: 'parent',
      text: message,
      history,
    });
    const reply = (res && res.text) || '';
    if (reply) identity.addKidMemory('kid', reply);
    return { ok: true, text: reply, kidName, parentTitle };
  }

  /**
   * A goodbye line the kid says to the parent right before going out to play,
   * always naming the destination. Uses the configured model when available and
   * falls back to a template; the line is also stored in the kid's memory.
   */
  async function farewellLine(targetName) {
    const own = ownPet();
    const kidName = own.name || '大肥鱼';
    let parentTitle = '家长';
    try { parentTitle = (typeof persona === 'function' && persona()?.parentTitle) || '家长'; } catch { /* ignore */ }
    const target = String(targetName || '邻居家').slice(0, 24);
    const template = `我去「${target}」家找小伙伴玩啦，${parentTitle}拜拜～`;
    const info = modelInfo();
    if (!info.available) return template;
    let line = '';
    try {
      const res = await generateReply({
        speakerName: kidName,
        peerName: parentTitle,
        scene: 'parent',
        kind: 'farewell',
        usageKind: 'parent',
        text: `你马上要去「${target}」家找小伙伴玩了。先跟${parentTitle}道个别：亲昵地说一句你要去谁家玩、去玩什么，句子里要带上「${target}」。只说一句简短的话，20 字以内。`,
        history: [],
      });
      line = (res && res.text) || '';
    } catch { /* fall back to template */ }
    // Guarantee the destination is mentioned; otherwise use the template.
    if (!line || !line.includes(target)) line = template;
    identity.addKidMemory('kid', line);
    return line;
  }

  /** Start a bounded multi-turn conversation with a neighbor, using the local configured model. */
  async function startConversation(peerInstanceId, options = {}) {
    const peer = identity.state.peers[peerInstanceId];
    if (!peer || !config.chatEnabled) return { ok: false, reason: 'unavailable' };
    const threadId = `${identity.state.instanceId}-${randomNonce()}`.slice(0, 64);
    // Overall cap = the smaller of both kids' configured limits (rounds).
    const localLimit = localRounds() * 2;
    const peerLimit = peerRounds(peer) * 2;
    let maxTurns = peerLimit > 0 ? Math.min(localLimit, peerLimit) : localLimit;
    const requested = Math.round(Number(options.turns));
    if (Number.isFinite(requested) && requested >= 2) maxTurns = Math.min(maxTurns, requested);
    maxTurns = Math.max(2, maxTurns);
    const own = ownPet();
    const ownPetId = getLocalPetIds()[0] || own.id || 'main';
    const myName = own.name || '大肥鱼';
    const guest = guestForSource(peerInstanceId);
    const peerName = guest?.name || peer.alias || peer.deviceName;
    const visitMode = options.mode === 'visit';
    const topic = options.topic || (
      visitMode
        ? `现在来你家串门的是「${peerName}」。请你自己挑一个轻松有趣的话题主动开聊——可以是最近在做的事、喜欢吃的东西、各自的家长、新学会的动作、想去玩的地方……直接说一句自然的开场白，不要问“要不要一起出去玩”，也不要每次都用同样的开场。`
        : OPENING_LINES[Math.floor(Math.random() * OPENING_LINES.length)]
    );
    const openingRes = await generateReply({
      from: { name: peerName, instanceId: peerInstanceId },
      peerName,
      speakerName: myName,
      kind: 'chat-opening',
      scene: visitMode ? 'visit' : 'chat',
      text: String(topic).slice(0, 240),
      history: [],
    });
    const opening = openingRes.text;
    // Turn 1 always stays open; the reply side decides when the chat is done.
    const openingEnded = false;
    activeThreads.set(threadId, { turn: 1, at: Date.now() });
    identity.pushBubble({ petId: ownPetId, kind: 'chat', text: `${myName}：${opening}`, durationMs: 9000 });
    identity.addPostcard({ kind: 'chat', from: myName, fromInstance: identity.state.instanceId, text: opening, at: Date.now() });
    const sent = await sendChatTurn(peer, {
      t: 'chat-turn',
      kind: 'chat',
      from: { name: myName },
      threadId,
      turn: 1,
      maxTurns,
      text: opening,
      history: [{ role: 'self', name: myName, text: opening }],
      fromPetId: ownPetId,
      toPetId: guest?.originalId || 'main',
      closing: false,
      ...(options.migrationId ? { migrationId: options.migrationId } : {}),
    });
    if (!sent) {
      activeThreads.delete(threadId);
      return { ok: false, reason: 'unreachable' };
    }
    return { ok: true, threadId, opening, model: modelInfo(), visit: visitMode, maxTurns, rounds: Math.round(maxTurns / 2), ended: openingEnded };
  }

  /** Handle one turn of a bounded conversation and send the next turn back. */
  async function receiveChatTurn(message) {
    if (!config.chatEnabled) return { ok: true, ignored: true };
    const threadId = String(message.threadId || '').slice(0, 64);
    const turn = Number(message.turn) || 1;
    const localLimit = localRounds() * 2;
    const maxTurns = Math.max(2, Math.min(localLimit, Number(message.maxTurns) > 0 ? Math.round(Number(message.maxTurns)) : localLimit));
    if (!threadId || turn < 1 || turn > maxTurns) return { ok: false, reason: 'bad-turn' };
    // Ignore replays or stale turns, but allow the next turn immediately —
    // turns are already paced by the 1.2s bubble delay on the sender side.
    const prev = activeThreads.get(threadId);
    if (prev && turn <= prev.turn) return { ok: true, ignored: true };
    activeThreads.set(threadId, { turn, at: Date.now() });
    if (activeThreads.size > 64) {
      for (const [id, entry] of activeThreads) if (Date.now() - entry.at > 300000) activeThreads.delete(id);
    }
    // Chat turns may exceed the "target" reply length slightly to stay complete;
    // keep a generous safety bound instead of slicing at maxChatChars.
    const text = String(message.text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 400);
    if (!text) return { ok: false, reason: 'empty-text' };
    // A visit chat may only continue while that visit is still active.
    if (message.migrationId) {
      const active = Boolean(identity.state.incomingVisits?.visits?.[message.migrationId] || identity.state.outgoingVisits?.[message.migrationId]);
      if (!active) return { ok: true, ignored: true, ended: true };
    }
    const fromInstance = message.from?.instanceId || '';
    const guest = guestForSource(fromInstance);
    const own = ownPet();
    const ownPetId = getLocalPetIds()[0] || own.id || 'main';
    const fromName = guest ? guest.name : (message.from?.name || '邻居');
    const myName = own.name || '大肥鱼';
    // During a visit: the guest's line belongs to the guest pet; our answer
    // belongs to our own child (not to the visitor overlay).
    const targetPetId = guest ? guest.id : pickTargetPetId();
    const replyPetId = guest ? ownPetId : targetPetId;
    identity.pushBubble({ petId: targetPetId, kind: 'chat', text: `${fromName}：${text}`, durationMs: 9000 });
    identity.addPostcard({ kind: 'chat', from: fromName, fromInstance: message.from?.instanceId || '', text, at: Date.now() });
    identity.bumpFriendship(message.from?.instanceId, { score: 1 });

    const peer = identity.state.peers[message.from?.instanceId];
    // The sender marks its line `closing` when it is a natural goodbye or the
    // final line allowed by the cap: show it and end without another reply.
    if (message.closing === true || turn >= maxTurns || !peer) {
      if (turn === 1 || !peer) {
        log('warn', `[dsh-desk-kid] chat thread stopped early (${threadId} turn ${turn}/${maxTurns}): closing=${message.closing === true} peerKnown=${Boolean(peer)}`);
      }
      return { ok: true, ended: true, text };
    }

    // History roles are stored from the sender's point of view; flip them so
    // "self" always means this side when building our prompt.
    const rawHistory = Array.isArray(message.history) ? message.history.slice(-12) : [];
    const history = rawHistory.map((h) => ({
      ...h,
      role: h.role === 'self' ? 'peer' : h.role === 'peer' ? 'self' : h.role,
    }));
    // Let the bubble land first, then generate and send the next turn.
    void (async () => {
      try {
        const nextTurn = turn + 1;
        const finalLine = nextTurn >= maxTurns;
        const replyRes = await generateReply({
          from: { name: fromName, instanceId: fromInstance },
          peerName: fromName,
          speakerName: myName,
          kind: guest ? 'visit-chat' : 'chat',
          scene: guest ? 'visit' : 'chat',
          final: finalLine,
          text,
          history,
        });
        const replyText = replyRes.text;
        const closing = finalLine || replyRes.ended === true;
        const nextHistory = [...history, { role: 'peer', name: fromName, text }, { role: 'self', name: myName, text: replyText }].slice(-14);
        await new Promise((resolve) => setTimeout(resolve, 1200));
        identity.pushBubble({ petId: replyPetId, kind: 'chat', text: `${myName}：${replyText}`, durationMs: 9000 });
        identity.addPostcard({ kind: 'chat', from: myName, fromInstance: identity.state.instanceId, text: replyText, at: Date.now() });
        await sendChatTurn(peer, {
          t: 'chat-turn', kind: 'chat', threadId, turn: turn + 1, maxTurns,
          from: { name: myName },
          text: replyText, history: nextHistory,
          fromPetId: replyPetId, toPetId: message.from?.petId || 'main',
          closing,
          ...(message.migrationId ? { migrationId: message.migrationId } : {}),
        });
      } catch (error) {
        log('warn', `[dsh-desk-kid] chat reply turn failed (${threadId} turn ${turn}): ${error?.message || error}`);
      }
    })();
    return { ok: true, text, turn };
  }

  /** Handle an incoming rock-paper-scissors move: answer locally and report the outcome to both pets. */
  async function receiveGame(message) {
    const moveA = message.move;
    if (!GAME_MOVES[moveA]) return { ok: false, reason: 'bad-move' };
    const choices = Object.keys(GAME_MOVES);
    const moveB = choices[Math.floor(Math.random() * choices.length)];
    const resultA = judgeGame(moveA, moveB);
    const resultB = resultA === 'win' ? 'lose' : resultA === 'lose' ? 'win' : 'draw';
    const a = GAME_MOVES[moveA];
    const b = GAME_MOVES[moveB];
    const targetPetId = pickTargetPetId();
    const lineForB = `我出${b.emoji}${b.label}，你出${a.emoji}${a.label}，${GAME_PHRASE[resultB]}`;
    const lineForA = `我出${a.emoji}${a.label}，对出${b.emoji}${b.label}，${GAME_PHRASE[resultA]}`;
    identity.pushBubble({ petId: targetPetId, kind: `game-${resultB}`, text: lineForB, durationMs: 9000 });
    identity.addPostcard({ kind: 'game', from: message.from?.name || '邻居', fromInstance: message.from?.instanceId || '', text: lineForB, at: Date.now() });
    identity.bumpFriendship(message.from?.instanceId, { score: 1, games: 1 });
    const peer = identity.state.peers[message.from?.instanceId];
    if (peer) {
      await send(peer, {
        t: 'pet.message', kind: `game-${resultA}`, text: lineForA,
        fromPetId: targetPetId, toPetId: message.from?.petId || 'main',
        // The other kid's own line (e.g. when that kid is visiting the sender, the
        // sender's screen shows this kid as a guest — it should speak for itself).
        mirror: { kind: `game-${resultB}`, text: lineForB },
      }, { queueOnFailure: false });
    }
    return { ok: true, result: resultB, line: lineForB };
  }

  async function receive(message, key, { alreadyVerified = false } = {}) {
    if (!alreadyVerified) {
      const check = verifyMessage(message, key, identity.seenNonces);
      if (!check.ok) return { ok: false, reason: check.reason };
    }
    if (!config.chatEnabled) return { ok: true, ignored: true };
    if (message.t === 'game') return receiveGame(message);
    if (message.t === 'chat-turn') return receiveChatTurn(message);
    const text = String(message.text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, config.maxChatChars);
    if (!text) return { ok: false, reason: 'empty-text' };
    const guestHere = guestForSource(message.from?.instanceId);
    // pickTargetPetId() prefers the guest while someone is visiting. A game result from
    // that guest's home is special: its main text is OUR kid's own move/outcome (the
    // visitor answered on our behalf), so it belongs to our kid; the visitor's own line
    // travels in `mirror` below and goes to the guest pet.
    const isGameResult = String(message.kind || '').startsWith('game-');
    const targetPetId = isGameResult && guestHere ? (getLocalPetIds()[0] || ownPet().id || 'main') : pickTargetPetId();
    const fromName = message.from?.name || '邻居';
    const isGift = message.kind === 'gift';
    const line = isGift ? `🎁 ${fromName}：${text}` : message.kind === 'greet' ? `${fromName}：${text}` : text;
    identity.pushBubble({ petId: targetPetId, kind: message.kind || 'note', text: line, durationMs: isGift ? 9000 : 8000 });
    // When the sender's kid is visiting us, a game result also carries that kid's own
    // line (move + outcome) — show it on the guest pet so both sides visibly play.
    if (guestHere && message.mirror && typeof message.mirror.text === 'string' && message.mirror.text.trim()) {
      const guestLine = String(message.mirror.text).replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 160);
      identity.pushBubble({ petId: guestHere.id, kind: String(message.mirror.kind || 'note').slice(0, 16), text: guestLine, durationMs: 9000 });
      identity.addPostcard({ kind: 'game', from: guestHere.name || fromName, fromInstance: message.from?.instanceId || '', text: guestLine, at: Date.now() });
    }
    if (isGift) identity.bumpFriendship(message.from?.instanceId, { score: 1, giftsReceived: 1 });
    identity.addPostcard({
      kind: isGift ? 'gift' : 'chat',
      // A game result from a guest's home carries OUR kid's move/outcome — the journal
      // should credit our kid, not the neighbour machine.
      from: isGameResult && guestHere ? (ownPet().name || '我') : (message.from?.name || '邻居'),
      fromInstance: isGameResult && guestHere ? identity.state.instanceId : (message.from?.instanceId || ''),
      text: line,
      at: Date.now(),
    });
    if (config.autoReply && message.kind !== 'reply' && !String(message.kind || '').startsWith('game-')) {
      const now = Date.now();
      const last = lastReplyAt.get(message.from?.instanceId || '') || 0;
      if (now - last >= config.minReplyIntervalMs) {
        lastReplyAt.set(message.from?.instanceId || '', now);
        // Reply generation may take seconds: answer the sender immediately and
        // deliver the reply in the background. Replies are never queued (a slow
        // reply must not be retried later and duplicate itself).
        void (async () => {
          try {
            const replyRes = await generateReply(message);
            const replyText = replyRes.text;
            const peer = identity.state.peers[message.from?.instanceId];
            if (peer) {
              await send(
                peer,
                {
                  t: 'pet.message',
                  kind: 'reply',
                  text: replyText,
                  fromPetId: targetPetId,
                  toPetId: message.from?.petId || 'main',
                },
                { queueOnFailure: false },
              );
            }
          } catch (error) {
            log('debug', `[dsh-desk-kid] auto reply failed: ${error?.message || error}`);
          }
        })();
      }
    }
    return { ok: true, text: line, targetPetId };
  }

  async function greetNeighbors(peer, petName) {
    return send(peer, {
      t: 'pet.message',
      kind: 'greet',
      text: `${petName}来串门啦，打个招呼～`,
      fromPetId: 'main',
      toPetId: 'main',
    }, { queueOnFailure: false });
  }

  async function sayTo(peerInstanceId, text, { kind = 'note', fromPetId } = {}) {
    const peer = identity.state.peers[peerInstanceId];
    if (!peer) return false;
    return send(peer, {
      t: 'pet.message',
      kind,
      text: String(text || '').slice(0, config.maxChatChars),
      fromPetId: fromPetId || pickTargetPetId(),
      toPetId: 'main',
    });
  }

  /** Sender side of rock-paper-scissors: send our move; the reply arrives as game-win/lose/draw bubbles. */
  async function playGame(peerInstanceId, move) {
    if (!GAME_MOVES[move]) return { ok: false, reason: 'bad-move' };
    const peer = identity.state.peers[peerInstanceId];
    if (!peer) return { ok: false, reason: 'unknown-peer' };
    const sent = await send(peer, { t: 'game', move, fromPetId: 'main', toPetId: 'main' }, { queueOnFailure: false });
    if (!sent) return { ok: false, reason: 'unreachable' };
    identity.bumpFriendship(peerInstanceId, { score: 1, games: 1 });
    return { ok: true };
  }

  return { send, receive, greetNeighbors, sayTo, playGame, startConversation, receiveChatTurn, kidChat, farewellLine, modelInfo, flushPending, generateReply, localPetIds };
}
