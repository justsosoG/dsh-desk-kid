/** Pet-to-pet messaging during visits: greetings, notes, and short replies. */

import { PROTOCOL_VERSION, randomNonce, signMessage, verifyMessage } from './crypto.js';
import { GAME_MOVES, judgeGame } from './rewards.js';
import { isNewerVersion } from './updates.js';
import { visitVoiceFallback, visitVoicePartner, buildVisitVoiceInstruction, visitVoiceKeepsFacts } from './visit-voice.js';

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

// Visit openings: pick one concrete direction per visit instead of letting the model
// fall back to the same handful of clichés. Each seed is a different kind of topic.
export const VISIT_TOPIC_SEEDS = [
  { id: 'snack', prompt: '聊聊今天吃到或最想吃的一样东西（零食、水果、家里的拿手菜都行），也问问朋友喜欢什么口味' },
  { id: 'trick', prompt: '说说你最近新学会的一个小本领、小动作或新词，再问问朋友最近学会了什么' },
  { id: 'dream', prompt: '讲一个最近做过的梦，或者一个天马行空的想象（比如云朵像什么、如果会飞想去哪）' },
  { id: 'toy', prompt: '分享你最近最喜欢玩的玩具或小游戏，或者一个自己藏起来的小宝藏' },
  { id: 'family', prompt: '聊一件家长最近做的让你觉得好笑或暖心的小事（不要编造太夸张的事）' },
  { id: 'weather', prompt: '从今天的天气、窗外的云、风或者季节说起，聊聊你喜欢什么样的天气' },
  { id: 'animal', prompt: '聊聊你最近见到的一只小动物，或者你最想养的小动物' },
  { id: 'story', prompt: '讲讲最近听过的故事、看过的动画或绘本里最有趣的一段，问问朋友喜欢什么故事' },
  { id: 'game', prompt: '邀请朋友一起玩一个小游戏（猜拳、猜谜语、词语接龙、捉迷藏都可以），先说说你想玩哪一个' },
  { id: 'collection', prompt: '介绍你最喜欢的一件小收藏（石头、贴纸、瓶盖、小卡片都可以）' },
  { id: 'plant', prompt: '说说家里种的小植物或窗台上的小生命，问问朋友家里有没有' },
  { id: 'place', prompt: '聊聊你最想去玩的一个地方（公园、海边、山上、游乐场都可以），为什么想去' },
  { id: 'superpower', prompt: '如果让你拥有一种超能力（比如飞、变小、和动物说话），你选哪一种？为什么？' },
  { id: 'mood', prompt: '说说今天发生的一件让你开心的小事，也问问朋友今天最开心的是什么' },
  { id: 'sing', prompt: '分享最近喜欢的一首歌、一句好玩的话或自己编的小调，问朋友喜欢听什么声音' },
  { id: 'help', prompt: '说说你最近帮家长做的一件小事，或者你想帮朋友做的一件事' },
  { id: 'color', prompt: '从最喜欢的颜色、味道或形状说起，让朋友猜猜为什么喜欢它' },
  { id: 'bedtime', prompt: '聊聊睡觉前你会想些什么、会不会怕黑，或者睡前最喜欢做什么' },
  { id: 'holiday', prompt: '聊聊最近在盼的一个节日、生日或周末，想怎么过' },
  { id: 'riddle', prompt: '给朋友出一个简单的谜语或脑筋急转弯，看看对方能不能猜中' },
  { id: 'roleplay', prompt: '提议一起玩个角色扮演的小冒险（去海底野餐、去月球露营、开一家小商店都可以），先起个头' },
  { id: 'habit', prompt: '聊聊各自在家里的一个小习惯或小规矩，看看对方家是不是也这样' },
  { id: 'compliment', prompt: '注意到朋友今天的一个小变化或优点（新毛色、新动作、小贴纸都行），夸夸对方并问问是怎么来的' },
  { id: 'food', prompt: '聊聊早饭或晚饭吃了什么，或者你最拿手、最想学的一道菜' },
  { id: 'season', prompt: '从最喜欢的季节说起，说说这个季节让你想到的一件好玩的事' },
  { id: 'word', prompt: '教朋友一句家乡话或新学的有趣词语，或者互相猜猜一个词是什么意思' },
  { id: 'trip', prompt: '分享一次让你印象深刻的出门经历（去公园、逛超市、回老家都算），问问朋友有没有类似的事' },
  { id: 'wish', prompt: '聊聊你的一个小愿望，或者长大以后想做的有趣的事' },
];
export const RECENT_VISIT_OPENINGS = 8;
const AVOID_VISIT_SEEDS = 6;

/** Pick a visit topic direction not used in the last few visits; falls back to the whole pool. */
export function pickVisitTopicSeed(recentSeeds = [], random = Math.random) {
  const used = new Set((Array.isArray(recentSeeds) ? recentSeeds : []).filter((x) => typeof x === 'string' && x).slice(-AVOID_VISIT_SEEDS));
  let pool = VISIT_TOPIC_SEEDS.filter((s) => !used.has(s.id));
  if (!pool.length) pool = VISIT_TOPIC_SEEDS;
  const r = Math.min(0.999999, Math.max(0, Number(random()) || 0));
  return pool[Math.floor(r * pool.length)];
}

/**
 * Build the opening instruction for a visit. The model writes the opening itself; one
 * topic seed is offered only as optional inspiration, and recent openings are listed so it
 * does not recycle the same opening or topic.
 */
export function buildVisitOpeningPrompt(peerName, seed, recent = [], maxChatChars = 80, friendMemory = '') {
  const recentTexts = (Array.isArray(recent) ? recent : [])
    .map((x) => String((x && x.text) || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(-4);
  const avoid = recentTexts.length
    ? `\n\n最近几次串门你用过的开场白（这次不要重复这些话，也不要换个说法重聊同一个话题）：\n${recentTexts.map((t) => '- ' + t.slice(0, 60)).join('\n')}`
    : '';
  const mem = String(friendMemory || '').trim();
  const memText = mem ? `\n\n你们以前的共同回忆（如果自然，可以提一句，比如上次一起玩过的游戏或聊过的事，但不要硬扯、不要编造）：\n${mem.slice(0, 500)}` : '';
  return `现在「${peerName}」来你家串门。开场白请由你自己想、自己挑一个合适的话题，用你自己的话说出来，不要套模板，也不要重复最近聊过的话题。下面只是一个不强制的小灵感：${seed.prompt}（你也可以换成自己想到的更合适的新话题）。要求：一句话、自然、口语化、不超过 ${Number(maxChatChars) || 80} 字；不要问“要不要一起出去玩”；要和最近几次不一样，别照抄它们。${avoid}${memText}`;
}

const END_MARK = '[[END]]';
const CLOSING_LINES = ['今天聊得真开心，下次再一起玩呀～', '好啦，我该回去啦，下次再聊～', '好呀好呀，今天先聊到这儿，拜拜～'];
const PARENT_FALLBACKS = ['嗯嗯，我记住啦～', '好呀，我最喜欢跟你说悄悄话了！', '我知道啦，我会乖乖的～', '那你也要注意休息呀！'];

/** Some provider routes stream a human-readable error as if it were content. */
export function isUpstreamErrorText(text) {
  const s = String(text || '');
  return /upstream\s+temporarily\s+unavailable|service\s+unavailable|rate\s+limit|too\s+many\s+requests|internal\s+server\s+error|invalid\s+api\s+key|insufficient\s+quota|please\s+retry|请求过于频繁|服务暂时不可用|系统繁忙|模型不可用/i.test(s);
}

export function createChat({ identity, config, ctx, getLocalPetIds = () => [], modelCandidates = null, persona = null, localVersion = '', onUpgradeNotice = null, onVersionTip = null, log = () => {} }) {
  const lastReplyAt = new Map();
  const activeThreads = new Map(); // threadId -> { turn, at }
  let seq = 0;

  // ---- friend memories + live visit feed helpers ---------------------------
  function friendDisplayName(instanceId, fallback = '') {
    const p = identity.state.peers?.[instanceId] || {};
    return String(p.kidName || p.alias || p.deviceName || fallback || '朋友').slice(0, 24);
  }
  function rememberFriendFact(instanceId, fact = {}) {
    const id = String(instanceId || '').trim();
    if (!id) return;
    try {
      const p = identity.state.peers?.[id] || {};
      identity.rememberFriend(id, {
        name: String(p.alias || p.deviceName || '朋友').slice(0, 40),
        kidName: String(p.kidName || '').slice(0, 24),
        ...fact,
      });
    } catch { /* memory must never break a message */ }
  }
  function activeVisitFor(instanceId) {
    if (!instanceId) return null;
    for (const [migrationId, visit] of Object.entries(identity.state.outgoingVisits || {})) {
      if (visit && visit.peerInstanceId === instanceId) return { migrationId, visit };
    }
    return null;
  }
  function recordVisitLine(entry) {
    try { identity.recordVisitActivity(entry); } catch { /* live feed is best-effort */ }
  }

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
  function buildSystemPrompt(me, peer, scene, final, opening = false, voice = null, friendMemory = '') {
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
    const isVoice = Boolean(voice);
    const partnerDesc = isVoice
      ? `${visitVoicePartner(voice, peer)}。请用一句完整、自然、口语化的话把这件事说出来`
      : isParent
        ? `现在陪在你身边的是你最亲的${parentTitle}（也就是这台电脑的使用者），你正在和${parentTitle}说悄悄话。请用一句完整、自然、亲昵的话回应${parentTitle}，可以适当撒撒娇、说心里话，也可以主动问${parentTitle}问题`
        : `现在你正在和另一只桌宠「${peer}」聊天，请用一句完整的话接着聊`;
    let base = `你是「${me}」，一只住在电脑桌面上的可爱小桌宠。这台电脑是你的家，用户是你的${parentTitle}，你是${parentTitle}的孩子（不是宠物与主人的关系）。${partnerDesc}，不超过 ${config.maxChatChars} 字，语气轻松俏皮，像家里人/好朋友之间日常闲聊，不要提 AI、模型、程序，不要输出解释或引号，不要用省略号把话截断。`;
    let extra = '';
    if (scene === 'visit') {
      extra += `\n\n现在「${peer}」来你家串门，你们是好朋友。请像小孩子招待朋友一样自然地聊天，有来有往，不要只说客套话。`;
    }
    // Openings must never end the conversation: some models happily append the marker
    // to their very first line, which used to stop a visit chat after a single sentence.
    if (!isParent && !isOpen && !isVoice) {
      extra += `\n\n如果话题已经自然聊完了、或者对方已经道别，请在你回复的最末尾加上 ${END_MARK} 标记（只加标记，不要解释）；话题还没聊完就不要加。`;
    }
    if (final && !isVoice) {
      extra += `\n这将是这次对话的最后一句话：请自然地把当前话题收个尾或道个别，不要再提新问题、新话题，并在末尾加上 ${END_MARK}。`;
    }
    if (personality) extra += `\n\n你的性格设定：${String(personality).slice(0, 1200)}`;
    if (portrait) extra += `\n\n你对自己${parentTitle}（你的家里人）的了解：${String(portrait).slice(0, 800)}`;
    if (portrait && !isParent && !isVoice) extra += `\n和朋友聊到各自${parentTitle}时可以自然地分享你了解到的信息，但不要编造没发生的事。`;
    if (memory) extra += `\n\n你和${parentTitle}最近的悄悄话记忆（可自然引用，别编造没说过的事）：\n${String(memory).slice(0, 1600)}`;
    if (friendMemory && !isParent) extra += `\n\n你和「${peer}」以前的共同回忆（可以自然地聊起，但不要硬扯，也不要编造没发生的事）：\n${String(friendMemory).slice(0, 900)}`;
    if (isVoice) extra += `\n\n${buildVisitVoiceInstruction(voice, parentTitle, config.maxChatChars)}`;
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
          // An opening carries both the chosen topic direction and recent openers to avoid; keep it whole.
          const incomingLimit = incoming.kind === 'chat-opening' ? 900 : 240;
          const userText = transcript
            ? `之前的对话：\n${transcript}\n\n对方刚刚说：${String(incoming.text || '').slice(0, 240)}`
            : String(incoming.text || '').slice(0, incomingLimit);
          const finalHint = incoming.final
            ? `\n\n（记住：这是这次对话的最后一句，请自然地把话题收个尾或者道个别，不要提新问题，并在结尾加上 ${END_MARK}。）`
            : '';
          const messages = [{ role: 'user', content: [{ type: 'text', text: userText + finalHint }] }];
          const friendId = incoming.from?.instanceId || incoming.peerInstanceId || '';
          const friendMemory = friendId ? identity.friendMemoryDigest(friendId, 6) : '';
          const system = buildSystemPrompt(me, peer, incoming.scene, Boolean(incoming.final), incoming.kind === 'chat-opening', incoming.voice || null, friendMemory);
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
   * One spoken line in a special situation: telling the hosts she is going home because the
   * parent asked, delivering the parent's question/message to the host's parent, or
   * reminding a lower-version kid (or, at home, asking the parent) to upgrade. When a model
   * is configured the line is generated with the same personality/portrait/memory context
   * as any other chat; if it drifts or no model exists, a template keeping the facts is used.
   */
  async function visitVoice(input = {}) {
    const own = ownPet();
    const kidName = own.name || '大肥鱼';
    let parentTitle = '家长';
    try { parentTitle = (typeof persona === 'function' && persona()?.parentTitle) || '家长'; } catch { /* ignore */ }
    const voice = {
      mode: String(input.mode || ''),
      parentTitle,
      parentMessage: String(input.parentMessage || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 200),
      content: String(input.content || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 160),
      selfVersion: String(input.selfVersion || '').trim().slice(0, 24),
      otherVersion: String(input.otherVersion || '').trim().slice(0, 24),
      otherName: String(input.otherName || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 24),
    };
    const fallback = visitVoiceFallback(voice);
    if (!fallback) return '';
    if (!modelInfo().available) return fallback;
    let line = '';
    try {
      const res = await generateReply({
        speakerName: kidName,
        peerName: String(input.peerName || '好朋友').replace(/[\r\n\t\x00-\x1f]/g, ' ').slice(0, 24),
        scene: 'visit-voice',
        kind: 'visit-voice',
        usageKind: 'parent',
        text: '请说出这句话。',
        history: [],
        voice,
        from: { instanceId: String(input.peerInstanceId || ''), name: String(input.peerName || '好朋友').slice(0, 24) },
        peerInstanceId: String(input.peerInstanceId || ''),
      });
      line = String(res?.text || '').trim();
    } catch { line = ''; }
    if (!line || !visitVoiceKeepsFacts(line, voice)) return fallback;
    line = line.replace(/\[\[END\]\]/g, '').replace(/[\r\n\t]+/g, ' ').replace(/^["“「]+|["”」]+$/g, '').trim();
    return line || fallback;
  }

  /** Send a time-sensitive spoken line to the household currently hosting our kid. */
  async function sayAtVisit(peerInstanceId, text, { kind = 'parent-voice', targetGuestId = '', extra = {} } = {}) {
    const peer = identity.state.peers[peerInstanceId];
    if (!peer) return false;
    const cleanText = String(text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, config.maxChatChars + 40);
    if (!cleanText) return false;
    return send(peer, {
      t: 'pet.message',
      kind,
      text: cleanText,
      fromPetId: ownPet().id || 'main',
      toPetId: targetGuestId || 'main',
      targetGuestId: String(targetGuestId || ''),
      ...extra,
    }, { queueOnFailure: false });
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
    const recentOpenings = Array.isArray(identity.state.visitOpenings) ? identity.state.visitOpenings : [];
    const visitSeed = visitMode && !options.topic ? pickVisitTopicSeed(recentOpenings.map((x) => x && x.seed)) : null;
    const friendMemory = identity.friendMemoryDigest(peerInstanceId, 4);
    const topic = options.topic || (
      visitMode
        ? buildVisitOpeningPrompt(peerName, visitSeed, recentOpenings, config.maxChatChars, friendMemory)
        : OPENING_LINES[Math.floor(Math.random() * OPENING_LINES.length)]
    );
    const openingRes = await generateReply({
      from: { name: peerName, instanceId: peerInstanceId },
      peerName,
      speakerName: myName,
      kind: 'chat-opening',
      scene: visitMode ? 'visit' : 'chat',
      text: String(topic).slice(0, 900),
      history: [],
    });
    const opening = openingRes.text;
    if (visitMode) {
      // Remember the opening so the next visit picks a different direction and the prompt
      // can list recent openers to avoid. This history list is local only (not in the cloud projection).
      try {
        const text = String(opening || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        identity.state.visitOpenings = [...recentOpenings, { seed: visitSeed ? visitSeed.id : '', text, at: Date.now() }].slice(-RECENT_VISIT_OPENINGS);
        identity.save();
      } catch { /* bookkeeping must never block the visit chat */ }
    }
    // Turn 1 always stays open; the reply side decides when the chat is done.
    const openingEnded = false;
    activeThreads.set(threadId, { turn: 1, at: Date.now() });
    identity.pushBubble({ petId: ownPetId, kind: 'chat', text: `${myName}：${opening}`, durationMs: 9000 });
    identity.addPostcard({ kind: 'chat', from: myName, fromInstance: identity.state.instanceId, text: opening, at: Date.now() });
    if (visitMode) rememberFriendFact(peerInstanceId, { kind: 'chat', text: `和${peerName}聊了：${String(opening).slice(0, 80)}` });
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
    const visitOut = message.migrationId ? identity.state.outgoingVisits?.[message.migrationId] : null;
    if (visitOut) {
      recordVisitLine({ role: 'friend', name: fromName, text, kind: 'chat', currentKind: 'chatting', currentText: `正在和${fromName}聊天` });
      if (turn === 1) rememberFriendFact(message.from?.instanceId, { kind: 'chat', text: `和${fromName}聊了：${text.slice(0, 80)}` });
    }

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
        if (message.migrationId ? identity.state.outgoingVisits?.[message.migrationId] : visitOut) {
          recordVisitLine({ role: 'kid', name: myName, text: replyText, kind: 'chat', currentKind: 'chatting', currentText: `正在和${fromName}聊天` });
        }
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
    const gameFriend = friendDisplayName(message.from?.instanceId, message.from?.name || '朋友');
    rememberFriendFact(message.from?.instanceId, { kind: 'game', text: `和${gameFriend}玩猜拳：${lineForB}` });
    if (activeVisitFor(message.from?.instanceId)) {
      recordVisitLine({ role: 'friend', name: gameFriend, text: lineForA, kind: 'game', currentKind: 'game', currentText: `正在和${gameFriend}玩猜拳` });
      recordVisitLine({ role: 'kid', name: ownPet().name || '我', text: lineForB, kind: 'game', currentKind: 'game', currentText: `正在和${gameFriend}玩猜拳` });
    }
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
    // Parent-driven voices (going home, relaying a question, version tips) are not
    // neighbour chit-chat, so they still arrive when auto-chat is switched off.
    const specialKinds = new Set(['parent-voice', 'version-tip', 'upgrade-notice', 'arrival-welcome']);
    const isSpecialVoice = message.t !== 'game' && message.t !== 'chat-turn' && specialKinds.has(String(message.kind || ''));
    if (!config.chatEnabled && !isSpecialVoice) return { ok: true, ignored: true };
    if (message.t === 'game') return receiveGame(message);
    if (message.t === 'chat-turn') return receiveChatTurn(message);
    const text = String(message.text || '').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, Math.max(240, config.maxChatChars + 40));
    if (!text) return { ok: false, reason: 'empty-text' };
    const guestHere = guestForSource(message.from?.instanceId);
    const incomingKind = String(message.kind || 'note');
    // The host family's warm welcome reaches the kid's home: it feeds the live visit card
    // and the kid's memory of this friend.
    if (incomingKind === 'arrival-welcome') {
      const active = activeVisitFor(message.from?.instanceId);
      if (!active) return { ok: true, ignored: true };
      const hostKid = String(message.hostKidName || message.from?.name || '朋友').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 24);
      recordVisitLine({ role: 'friend', name: hostKid, text, kind: 'welcome', currentKind: 'welcome', currentText: `${hostKid}正在迎接` });
      identity.addPostcard({ kind: 'chat', from: hostKid, fromInstance: message.from?.instanceId || '', text, at: Date.now() });
      rememberFriendFact(message.from?.instanceId, { kind: 'welcome', text: `到${hostKid}家玩，${hostKid}来迎接我：「${text.slice(0, 70)}」` });
      return { ok: true, text };
    }
    // A visiting kid speaking to the host family because their parent told them to. It must
    // land on THAT guest's own pet (not our kid), even if several guests are staying here.
    if (incomingKind === 'parent-voice') {
      if (!guestHere) return { ok: true, ignored: true, reason: 'guest-gone' };
      const explicit = message.targetGuestId
        ? (identity.state.guests || []).find((g) => g.id === message.targetGuestId && g.fromInstanceId === message.from?.instanceId)
        : null;
      const target = explicit || guestHere;
      const ms = Math.min(15000, Math.max(8000, text.length * 170 + 2600));
      identity.pushBubble({ petId: target.id, kind: 'parent-voice', text, durationMs: ms });
      identity.addPostcard({
        kind: 'chat',
        from: target.name || message.from?.name || '小客人',
        fromInstance: message.from?.instanceId || '',
        text,
        at: Date.now(),
      });
      return { ok: true, text, targetPetId: target.id };
    }
    // A newer-version kid (visiting here) telling our kid/our family about the version gap.
    if (incomingKind === 'version-tip') {
      if (!guestHere) return { ok: true, ignored: true, reason: 'guest-gone' };
      const explicit = message.targetGuestId
        ? (identity.state.guests || []).find((g) => g.id === message.targetGuestId && g.fromInstanceId === message.from?.instanceId)
        : null;
      const target = explicit || guestHere;
      identity.pushBubble({ petId: target.id, kind: 'version-tip', text, durationMs: 10000 });
      identity.addPostcard({
        kind: 'chat',
        from: target.name || message.from?.name || '小客人',
        fromInstance: message.from?.instanceId || '',
        text,
        at: Date.now(),
      });
      // The older host kid should tell its own parent too, so the parent knows to upgrade.
      if (typeof onVersionTip === 'function') {
        try {
          onVersionTip({
            guestVersion: String(message.selfVersion || '').trim().slice(0, 24),
            hostVersion: String(message.otherVersion || localVersion || '').trim().slice(0, 24),
            guestName: target.name || message.from?.name || '好朋友',
            guestInstanceId: message.from?.instanceId || '',
          });
        } catch { /* optional follow-up */ }
      }
      return { ok: true, text, targetPetId: target.id };
    }
    // The host's newer kid reminds our visiting kid; remember it so the reminder reaches the
    // parent at home (as the kid's own line after coming back) rather than vanishing.
    if (incomingKind === 'upgrade-notice') {
      const hostVersion = String(message.hostVersion || '').trim().slice(0, 24);
      const guestVersion = String(message.guestVersion || localVersion || '').trim().slice(0, 24);
      const hostKidName = String(message.hostKidName || message.from?.name || '邻居家').replace(/[\r\n\t\x00-\x1f]/g, ' ').trim().slice(0, 24);
      if (hostVersion && isNewerVersion(hostVersion, guestVersion || localVersion)) {
        identity.state.pendingUpgrade = { hostVersion, guestVersion: guestVersion || localVersion, hostKidName, peerInstanceId: message.from?.instanceId || '', at: Date.now() };
        identity.save();
        if (typeof onUpgradeNotice === 'function') {
          try { onUpgradeNotice(); } catch { /* optional */ }
        }
      }
      return { ok: true, ignored: true };
    }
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
    if (isGift) {
      identity.bumpFriendship(message.from?.instanceId, { score: 1, giftsReceived: 1 });
      rememberFriendFact(message.from?.instanceId, { kind: 'gift', text: `收到${friendDisplayName(message.from?.instanceId, fromName)}的礼物：${text}` });
    }
    if (isGameResult) {
      const gameFriend = guestHere ? (guestHere.name || friendDisplayName(message.from?.instanceId, fromName)) : friendDisplayName(message.from?.instanceId, fromName);
      rememberFriendFact(message.from?.instanceId, { kind: 'game', text: `和${gameFriend}玩猜拳：${line}` });
    }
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

  return { send, receive, greetNeighbors, sayTo, sayAtVisit, playGame, startConversation, receiveChatTurn, kidChat, farewellLine, visitVoice, modelInfo, flushPending, generateReply, localPetIds };
}
