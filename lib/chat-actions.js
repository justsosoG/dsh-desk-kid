/**
 * Turn a parent's chat message into one concrete child action, or null for ordinary
 * conversation. Deterministic on purpose: the action must run even without an LLM, and
 * "快点回来" must never wait for generation. Only one primary action per message.
 *
 * Covered child actions: come home, go visiting (named neighbour or a random eligible
 * one), feed (8 foods), send a neighbour a gift (5 gifts), rock-paper-scissors, start a
 * neighbour chat, rest, rename, coat colour, size, send guests home, play one of the
 * original action clips (随机来一个 / 跳个舞 / 写代码 …), and status queries ("你在哪" /
 * "你会什么"). Account / cloud / personality / policy settings stay in Settings.
 */
import { readFileSync } from 'node:fs';
import { isComeHomeIntent } from './parent-intent.js';

// Original action clips (same manifest the right-click 「随机来一个」 menu uses) so the kid
// can be asked in chat to perform one by name or by a simple verb like 「跳个舞」.
let PLAY_LABELS = [];
try {
  const manifest = JSON.parse(readFileSync(new URL('../assets/actions/index.json', import.meta.url), 'utf8'));
  // Click-reaction clips are stored as 「点击回应-开心跃动.webm」 but the menu calls it 「开心跃动」.
  const clicks = (manifest.clicks || []).map((f) => String(f).replace(/^点击回应-/, ''));
  const files = [...clicks, ...(manifest.categories || []).flatMap((c) => c.actions || [])];
  PLAY_LABELS = [...new Set(files)].map((f) => String(f).replace(/\.webm$/i, ''));
} catch { PLAY_LABELS = []; }

export const FOOD_WORDS = [
  ['candied', ['糖葫芦']], ['icecream', ['冰淇淋', '冰激凌', '雪糕']], ['watermelon', ['西瓜']],
  ['noodles', ['长寿面', '面条']], ['hotpot', ['火锅']], ['crab', ['大闸蟹', '螃蟹']],
  ['rice', ['白米饭', '米饭']], ['fish', ['小鱼干', '鱼干', '鱼']],
];
export const GIFT_WORDS = [
  ['flower', ['小红花', '红花', '花']], ['grill', ['烤鱼']], ['tea', ['奶茶']],
  ['cheer', ['夸夸', '夸奖', '表扬']], ['fish', ['小鱼干']],
];
export const SKIN_WORDS = [
  ['azure', ['蓝鲸', '蓝色', '蓝']], ['matcha', ['抹茶', '绿色', '绿']], ['peach', ['蜜桃', '粉色', '粉']],
  ['maple', ['枫糖', '橘色', '橙色', '橘', '橙']], ['butter', ['奶黄', '黄色', '黄']],
  ['grape', ['葡萄', '紫色', '紫']], ['ink', ['墨玉', '黑色', '黑', '灰色', '灰']],
];
const GAME_NAMES = '猜拳|石头剪刀布|石头剪子布|划拳';
const GIFT_NAMES = '小红花|红花|奶茶|小鱼干|烤鱼|夸夸|夸奖|表扬|花';

function strip(s) { return String(s ?? '').replace(/[\s\u3000]+/g, ''); }
function isQuestion(raw) {
  return /[?？]$/.test(raw) || /(吗|么|呢)[?？]?$/.test(raw) || /(好不好|行不行|可不可以|要不要)[?？]?$/.test(raw);
}
function pickWord(text, table) {
  for (const [key, words] of table) for (const w of words) if (text.includes(w)) return key;
  return '';
}
function trimTail(text) { return text.replace(/(?:吧|呀|啊|哦|啦|嘛|呗)+$/g, '').replace(/[!！。.~～]+$/g, '').trim(); }
function cleanName(text) {
  const t = trimTail(String(text || '')).replace(/^[「『"“]|[」』"”]$/g, '').trim();
  if (!t || t.length > 24 || /^(?:什么|啥|谁|哪个|这个|那个|起床|吃饭)$/.test(t)) return '';
  return t;
}

function parseVisit(raw) {
  // Negated outings are not commands (but "别老待在家里，出去玩吧" still is: the
  // negation is about staying home, not about going out).
  if (/(?:别|不要|不许|不准|先别|不能|不用).{0,3}(?:出去玩|出门玩|出去串门|去串门|出去逛)/.test(raw)) return null;
  let m = raw.match(/(?:去|到|找)([^，,。.!！?？]{1,12}?)(?:家|那里|那儿|一起)?(?:玩|串门)/) || raw.match(/(?:去|到|找)([^，,。.!！?？]{1,12}?)家/);
  if (m) {
    const target = trimTail(m[1]).replace(/^(?:找|去|到)/, '').trim();
    if (target && !/^(?:外面|外边|哪|哪里|哪儿|玩|串门|一起|外面玩)$/.test(target)) return { type: 'visit', target };
    if (target && /^(?:外面|外边)$/.test(target)) return { type: 'visit' };
  }
  if (/(?:出去玩|出门玩|出去串门|去串门|出去逛逛|出门逛逛|出去溜达|别老待在家里)/.test(raw)) return { type: 'visit' };
  if (/^(?:你)?(?:快|赶紧|现在)?去玩(?:吧)?$/.test(raw)) return { type: 'visit' };
  return null;
}

function parseGift(raw) {
  const giftKey = pickWord(raw, GIFT_WORDS);
  if (!giftKey) return null;
  if (/(?:别|不要|不想|不用|不准|不许).{0,3}(?:送|给|夸|表扬)/.test(raw)) return null;
  // 「夸夸小蓝」「表扬一下小蓝」
  let m = raw.match(/^(?:快|去)?(?:夸夸|夸奖|表扬)(?:一下)?([^\s，,。.!！?？]{1,12})$/);
  if (m) { const target = cleanName(m[1]); return target ? { type: 'gift', target, gift: 'cheer' } : null; }
  // 「给小蓝送奶茶」「送给小蓝一杯奶茶」「送小蓝小红花」「奖励小蓝小鱼干」
  m = raw.match(new RegExp(`^(?:你)?(?:快|去)?(?:给|送给|送|请|奖励|夸夸?)([^，,。.!！?？]{1,12}?)(?:一杯|一个|一朵|一份|个|杯|朵|份)?(?:${GIFT_NAMES})(?:吧|呀|啊|呗)?$`));
  if (!m) {
    m = raw.match(new RegExp(`^(?:你)?(?:把|拿)?(?:${GIFT_NAMES})(?:送给|给)([^，,。.!！?？]{1,12})(?:吧|呀|啊|呗)?$`));
  }
  if (!m) return null;
  const target = cleanName(String(m[1] || '').replace(/(?:送|买|请|带|拿|的)+$/g, ''));
  if (!target || /[你我孩子宝宝]/.test(target)) return null;
  return { type: 'gift', target, gift: giftKey };
}

function parseGame(raw) {
  if (/(?:别|不要|不想|不准|不许|不跟|不和|不找).{0,3}(?:玩|猜|石头|剪刀|布)/.test(raw)) return null;
  const hasGameWord = new RegExp(GAME_NAMES).test(raw);
  let m = raw.match(new RegExp(`(?:跟|和|找)([^，,。.!！?？]{1,12}?)(?:玩|来|猜|一起|玩一局|来一局)?(?:${GAME_NAMES})`));
  if (!m && !hasGameWord) m = raw.match(/(?:跟|和|找)([^，,。.!！?？]{1,12}?)玩(?:石头|剪刀|布)/); // 「跟小蓝玩石头」
  if (!hasGameWord && !m) return null;
  let target = '';
  if (m) target = cleanName(trimTail(m[1]));
  else if (/(?:跟|和|找)/.test(raw)) return null; // named someone but couldn't read it
  const forMove = raw.replace(/石头剪刀布|石头剪子布|划拳/g, '');
  let move = '';
  if (/石头/.test(forMove)) move = 'rock';
  else if (/剪刀/.test(forMove)) move = 'scissors';
  else if (/布/.test(forMove)) move = 'paper';
  return { type: 'game', target, move };
}

function parseNeighborChat(raw) {
  let m = raw.match(/(?:跟|和|找)([^，,。.!！?？]{1,12}?)(?:聊|说)(?:两句|聊天|说话|几句|会儿|会儿天)?/);
  if (!m) return null;
  if (/(?:别|不要|不想|不准|不许|不跟|不和|不找).{0,3}(?:聊|说)/.test(raw)) return null;
  const target = cleanName(trimTail(m[1]));
  if (!target) return null;
  if (/^(?:你|我|孩子|宝宝|大家)$/.test(target)) return null;
  // 「跟家长说一下」 without a message is a half-finished relay, never neighbour-kid chat.
  if (/家长|爸爸|妈妈|叔叔|阿姨|爸妈|父母/.test(target)) return null;
  return { type: 'neighborChat', target };
}

function parseFeed(raw) {
  const food = pickWord(raw, FOOD_WORDS);
  if (!food) return null;
  if (/我/.test(raw) && !/[你您]|孩子|宝宝/.test(raw)) return null; // parent is talking about their own meal
  if (/(?:别|不要|不想|不能|不许|不准).{0,3}(?:吃|喂|尝)/.test(raw)) return null;
  if (!/(?:吃|喂|尝尝|来点|来份|奖励|赏|给你|请你)/.test(raw)) return null;
  if (raw.length > 30) return null;
  return { type: 'feed', food };
}

function parseRename(raw) {
  if (/^(?:我|我们)/.test(raw)) return null;
  let m = raw.match(/(?:改名叫|改叫|名字(?:改成|改为|叫)|取名(?:叫)?|取名叫|以后(?:就)?叫(?!你)|从今以后叫|从今天起叫)([^\s，,。.!！?？]{1,24}?)(?:吧|呀|啊|哦|啦|嘛)?$/);
  if (!m) m = raw.match(/^以后(?:就)?叫你([^\s，,。.!！?？]{1,24}?)(?:吧|呀|啊|哦|啦|嘛)?$/);
  if (!m) return null;
  const name = cleanName(m[1]);
  return name ? { type: 'rename', name } : null;
}

function parseSkin(raw) {
  for (const [skin, words] of SKIN_WORDS) {
    for (const w of words) {
      const idx = raw.indexOf(w);
      if (idx < 0) continue;
      const before = raw.slice(Math.max(0, idx - 6), idx);
      if (/(?:换|改|变|调|染|涂|要)/.test(before)) return { type: 'skin', skin };
    }
  }
  return null;
}

function parseSize(raw) {
  if (!/^(?:你|再|可以|请|把|给我|孩子|宝宝)/.test(raw) && !/^(?:大|小|最|缩|放|调|变)/.test(raw)) return null;
  let m = raw.match(/(?:调到|改成|变成|设为|调整到)\s*(\d{2,3})\s*(?:px)?/);
  if (m) { const n = Number(m[1]); if (n >= 100 && n <= 1000) return { type: 'size', size: n }; }
  if (/(?:调到|变成|变|调|弄)?(?:最大)(?:吧|呀|啊)?[!！。~～]*$/.test(raw)) return { type: 'size', size: 720 };
  if (/(?:调到|变成|变|调|弄)?(?:最小)(?:吧|呀|啊)?[!！。~～]*$/.test(raw)) return { type: 'size', size: 260 };
  if (/(?:大)(?:一?点|一些|点儿?)(?:吧|呀|啊|啦)?[!！。~～]*$/.test(raw) || /(?:放大|变大|调大|弄大)(?:一?点|一些|点儿?)?(?:吧|呀|啊)?[!！。~～]*$/.test(raw)) return { type: 'size', delta: 60 };
  if (/(?:小)(?:一?点|一些|点儿?)(?:吧|呀|啊|啦)?[!！。~～]*$/.test(raw) || /(?:缩小|变小|调小|弄小)(?:一?点|一些|点儿?)?(?:吧|呀|啊)?[!！。~～]*$/.test(raw)) return { type: 'size', delta: -60 };
  return null;
}

function parsePlay(raw) {
  if (/^(?:我|我们)/.test(raw)) return null;
  if (/(?:别|不要|不想|不准|不许|不用)(?:再)?(?:跳|唱|玩|放|写|吃|来|做|表演|整|随机)/.test(raw)) return null;
  if (raw.length > 30) return null;
  // 「随机来一个」「来个动作」「表演个节目」「来点才艺」
  if (/^(?:你)?(?:快|先|再)?(?:随机|随便|任意)(?:来|做|表演|整)(?:一?个|点)?(?:动作|才艺|节目)?$/.test(raw)
    || /^(?:你)?(?:快|先|再)?(?:来|做|表演|整)(?:一?个|点)?(?:动作|才艺|节目)$/.test(raw)
    || /^(?:你)?(?:来|做|表演|整)(?:一?个|点)?(?:随机|随便|任意)(?:的)?(?:动作|才艺|节目)?$/.test(raw)) {
    return { type: 'play', query: '' };
  }
  const cleaned = trimTail(raw);
  // By the clip's own name, optionally prefixed: 「来一个开心跃动」「表演写代码」「悠闲哼歌」.
  for (const name of PLAY_LABELS) {
    if (!name) continue;
    if (cleaned === name) return { type: 'play', query: name };
    for (const prefix of ['来一个', '做一个', '表演一个', '整一个', '来个', '做个', '表演', '来段', '整段']) {
      if (cleaned === prefix + name) return { type: 'play', query: name };
    }
  }
  // Short imperative verbs that map naturally onto an existing clip: 「跳个舞」「唱首歌」
  // 「转个圈」「写代码」「放烟花」「吃汤圆」「刷牙」… ("今天放烟花啦" / "我喜欢唱歌" stay chat).
  const verb = /^(?:你)?(?:快|先|再|去|来|请|给我|给大家)?(?:给(?:我|大家|爸爸|妈妈|家长))?(?:跳(?:一?[支段个]|会儿)?舞|唱(?:一?[首个]|会儿)?歌|哼(?:一?[首个])?歌|转(?:一?个)?圈|写(?:点|段|会儿)?代码|玩(?:一?会)?魔方|放(?:个)?烟花|撸(?:一?会)?猫|骑木马|荡秋千|踢毽子|玩水枪|下(?:一盘|一局)?五子棋|吹气球|吹笛子|拉小提琴|变鸽子|变魔术|舞狮(?:头)?|抽陀螺|堆雪人|照镜子|刷牙|摇扇子|打哈欠|收红包|拆礼物|吃(?:汤圆|饺子|月饼|粽子|年糕|青团|腊八粥|重阳糕|早餐|午餐|晚餐|白饭)|偷吃零食)/;
  if (!verb.test(cleaned)) return null;
  return { type: 'play', query: cleaned };
}

// Words for the neighbour's parent. Names like 「小蓝」 or a device name are accepted
// before 家长/爸爸/妈妈; a bare 「家长/叔叔/阿姨」 also refers to the host's parent.
const RELAY_TARGET = '(?:他|她|对方|人家|邻居家?|小朋友家?|小[\u4e00-\u9fa5]{1,2}|[A-Za-z0-9]{1,12})?的?(?:家长|爸妈|父母|爸爸|妈妈|爸|妈|叔叔|阿姨)';

/**
 * 「问下他家长明天有没有空」「跟他家长说一下明天不用来接了」 — the kid should say this
 * to the neighbour's parent while visiting. Only explicit ask/tell phrasings match;
 * ordinary chat about parents stays ordinary chat.
 */
function parseRelay(raw) {
  if (!/(?:家长|爸妈|父母|爸爸|妈妈|爸|妈|叔叔|阿姨)/.test(raw)) return null;
  if (/^(?:别|不要|不用|不想|不准|不许|先别|暂时别).{0,3}(?:去)?(?:问|跟|和|对|告诉|通知|转告)/.test(raw)) return null;
  let mode = '';
  let m = raw.match(new RegExp('(?:问问|问一问|问一下|问下|打听一下|打听下|问)\\s*' + RELAY_TARGET + '\\s*(?:一下|一声)?\\s*[，,：:]?\\s*(.*)$'));
  if (m && m[1] !== undefined) mode = 'ask';
  if (!mode) {
    m = raw.match(new RegExp('(?:跟|和|对|给|向|同|告诉|通知|转告)\\s*' + RELAY_TARGET + '\\s*(?:再说|说|讲|提|转告|告诉)?(?:一下|一声|下)?\\s*[，,：:]?\\s*(.*)$'));
    if (m && m[1] !== undefined) mode = 'tell';
  }
  if (!mode) return null;
  let content = strip(String(m[1] || '')).replace(/^[，,：:]+/, '').trim();
  if (!content || /^(?:一下|一声|下|吧|呀|啊|哦|啦|嘛|呗)$/.test(content)) return null;
  content = content.slice(0, 160);
  return { type: 'relay', mode, content };
}

function parseGuestHome(raw) {
  if (/(?:送|让|叫|请)(?:客人|客人们|小朋友|访客|他们)(?:们)?(?:回家|回去)/.test(raw)) return { type: 'guestHome' };
  return null;
}

function parseRest(raw) {
  if (/^(?:我|我们)/.test(raw)) return null;
  if (/(?:休息一下|休息一会儿|休息会儿|歇一会儿|歇一歇|歇会|伸个懒腰|喘口气)/.test(raw) && raw.length <= 16) return { type: 'rest' };
  return null;
}

/**
 * @returns {null | {type:string, ...}} one primary action, or null to fall through to normal chat.
 */
export function parseParentCommand(input) {
  const raw = strip(input);
  if (!raw) return null;
  // Explicit 「问/告诉对方家长…」 comes first: the content may itself look like a
  // question or contain words like 「会做什么」 that must not be parsed as our own action.
  const relay = parseRelay(raw);
  if (relay) return relay;
  // Status / help queries may end with a question mark.
  if (/(?:你在哪|在哪儿|在哪里|在哪呢|在哪家|现在在哪|人在哪)/.test(raw)) return { type: 'where' };
  if (/^(?:你)?(?:会|能)(?:做)?(?:些)?什么/.test(raw) || /(?:能|会)(?:干|做)(?:些)?什么/.test(raw) || /(?:有|会)(?:哪些|什么)(?:功能|本事)/.test(raw)) return { type: 'help' };
  const guests = parseGuestHome(raw);
  if (guests) return guests;
  if (isComeHomeIntent(raw)) return { type: 'recall' };
  if (isQuestion(raw)) return null;
  return parseVisit(raw) || parseGift(raw) || parseGame(raw) || parseNeighborChat(raw) || parseFeed(raw)
    || parseRename(raw) || parseSkin(raw) || parseSize(raw) || parseRest(raw) || parsePlay(raw) || parseGuestHome(raw) || null;
}
