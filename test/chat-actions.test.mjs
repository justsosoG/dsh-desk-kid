import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseParentCommand } from '../lib/chat-actions.js';

const typeOf = (text) => { const a = parseParentCommand(text); return a ? a.type : null; };

test('natural parent chat maps to child actions (and plain chat stays plain)', () => {
  // Come home — the original request, including natural variants.
  for (const t of ['快点回来', '快回来吧', '赶紧回来', '回来吃饭了', '该回家了', '别玩了，快回来', '玩够了吧，回来', '快回来！', '回来']) {
    assert.equal(typeOf(t), 'recall', t);
  }
  for (const t of ['你什么时候回来？', '几点回来呀', '别回来了', '不要回来', '晚点回来', '我回来了', '我先回家啦', '回来的时候带瓶水', '如果回来晚了', '你回来吃饭了吗', '明天回来']) {
    assert.notEqual(typeOf(t), 'recall', t);
  }
  // Visit — random or a named neighbour.
  assert.deepEqual(parseParentCommand('去小蓝家玩'), { type: 'visit', target: '小蓝' });
  assert.deepEqual(parseParentCommand('去找小蓝玩'), { type: 'visit', target: '小蓝' });
  assert.deepEqual(parseParentCommand('去小蓝家'), { type: 'visit', target: '小蓝' });
  assert.deepEqual(parseParentCommand('去外面玩'), { type: 'visit' });
  for (const t of ['出去玩吧', '别老待在家里', '出去串门吧', '出门逛逛']) assert.equal(typeOf(t), 'visit', t);
  for (const t of ['不要出去玩', '你去小蓝家玩吗？', '你出去玩得开心吗', '别出去玩了']) assert.notEqual(typeOf(t), 'visit', t);
  // Feed — only when the parent is offering food to the kid.
  assert.deepEqual(parseParentCommand('吃小鱼干'), { type: 'feed', food: 'fish' });
  assert.deepEqual(parseParentCommand('奖励你冰淇淋'), { type: 'feed', food: 'icecream' });
  assert.deepEqual(parseParentCommand('我请你吃火锅'), { type: 'feed', food: 'hotpot' });
  for (const t of ['今天我想吃火锅', '我想吃鱼', '吃鱼吗？', '不要吃冰淇淋', '我刚吃过火锅了']) assert.notEqual(typeOf(t), 'feed', t);
  // Gift, game, neighbour chat.
  assert.deepEqual(parseParentCommand('给小蓝送奶茶'), { type: 'gift', target: '小蓝', gift: 'tea' });
  assert.deepEqual(parseParentCommand('送给小蓝一杯奶茶'), { type: 'gift', target: '小蓝', gift: 'tea' });
  assert.deepEqual(parseParentCommand('送小蓝小红花'), { type: 'gift', target: '小蓝', gift: 'flower' });
  assert.deepEqual(parseParentCommand('把奶茶送给小蓝'), { type: 'gift', target: '小蓝', gift: 'tea' });
  assert.deepEqual(parseParentCommand('夸夸小蓝'), { type: 'gift', target: '小蓝', gift: 'cheer' });
  assert.deepEqual(parseParentCommand('和小蓝玩猜拳'), { type: 'game', target: '小蓝', move: '' });
  assert.deepEqual(parseParentCommand('和小蓝玩猜拳我出剪刀'), { type: 'game', target: '小蓝', move: 'scissors' });
  assert.deepEqual(parseParentCommand('跟小蓝玩石头'), { type: 'game', target: '小蓝', move: 'rock' });
  assert.deepEqual(parseParentCommand('猜拳'), { type: 'game', target: '', move: '' });
  assert.deepEqual(parseParentCommand('跟小蓝聊两句'), { type: 'neighborChat', target: '小蓝' });
  assert.deepEqual(parseParentCommand('跟小蓝聊天'), { type: 'neighborChat', target: '小蓝' });
  for (const t of ['我不想和小蓝猜拳', '别跟小蓝聊了', '我喜欢奶茶', '给你买了小鱼干']) assert.equal(typeOf(t) !== 'gift' && typeOf(t) !== 'game' && typeOf(t) !== 'neighborChat', true, t);
  // Original-clip playback: random / by name / by natural short verb.
  assert.deepEqual(parseParentCommand('随机来一个'), { type: 'play', query: '' });
  assert.deepEqual(parseParentCommand('来一个动作'), { type: 'play', query: '' });
  assert.deepEqual(parseParentCommand('表演个节目'), { type: 'play', query: '' });
  assert.deepEqual(parseParentCommand('来点才艺'), { type: 'play', query: '' });
  assert.deepEqual(parseParentCommand('写代码'), { type: 'play', query: '写代码' });
  assert.deepEqual(parseParentCommand('跳个舞吧'), { type: 'play', query: '跳个舞' });
  assert.deepEqual(parseParentCommand('给我唱首歌'), { type: 'play', query: '给我唱首歌' });
  assert.deepEqual(parseParentCommand('来一个开心跃动'), { type: 'play', query: '开心跃动' });
  assert.deepEqual(parseParentCommand('开心跃动'), { type: 'play', query: '开心跃动' });
  assert.deepEqual(parseParentCommand('吃汤圆'), { type: 'play', query: '吃汤圆' });
  assert.deepEqual(parseParentCommand('刷牙'), { type: 'play', query: '刷牙' });
  for (const t of ['今天放烟花啦', '我喜欢唱歌', '我写代码去了', '别跳舞了', '唱首歌好吗', '别玩魔方了', '我不想去跳舞']) assert.notEqual(typeOf(t), 'play', t);

  // Rest, rename, skin, size, guest home, status queries.
  for (const t of ['休息一下', '去休息一下吧', '伸个懒腰']) assert.equal(typeOf(t), 'rest', t);
  assert.equal(typeOf('我休息一下'), null);
  assert.deepEqual(parseParentCommand('改名叫豆豆'), { type: 'rename', name: '豆豆' });
  assert.deepEqual(parseParentCommand('以后叫你团子吧'), { type: 'rename', name: '团子' });
  assert.equal(typeOf('我叫小明'), null);
  assert.deepEqual(parseParentCommand('换抹茶色'), { type: 'skin', skin: 'matcha' });
  assert.deepEqual(parseParentCommand('换成蓝色吧'), { type: 'skin', skin: 'azure' });
  assert.equal(typeOf('我喜欢蓝色'), null);
  assert.deepEqual(parseParentCommand('大一点'), { type: 'size', delta: 60 });
  assert.deepEqual(parseParentCommand('缩小一点'), { type: 'size', delta: -60 });
  assert.deepEqual(parseParentCommand('调到500'), { type: 'size', size: 500 });
  assert.deepEqual(parseParentCommand('最小'), { type: 'size', size: 260 });
  assert.equal(typeOf('声音大一点'), null);
  assert.deepEqual(parseParentCommand('送客人回家'), { type: 'guestHome' });
  assert.deepEqual(parseParentCommand('你在哪？'), { type: 'where' });
  assert.deepEqual(parseParentCommand('你会什么？'), { type: 'help' });
  // Plain conversation never turns into an action.
  for (const t of ['今天天气真好', '你真可爱', '我今天好累', '过来', '你吃饭了吗？', '我好想你呀', '给我讲个笑话吧']) assert.equal(parseParentCommand(t), null, t);
});

test('the host runs parsed actions before falling back to model chat, and the panel hints how to call her home', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(index, /import \{ parseParentCommand \} from '\.\/lib\/chat-actions\.js';/);
  assert.match(index, /const action = parseParentCommand\(parentText\);/);
  assert.match(index, /if \(!res\) res = await chat\.kidChat\(body\.text\);/);
  assert.match(index, /identity\.addKidMemory\('parent', parentText\);/);
  assert.match(index, /if \(out\.spoken\) identity\.addKidMemory\('kid', String\(out\.spoken\)\.slice\(0, 240\)\);/);
  assert.match(index, /if \(reply\) identity\.addKidMemory\('kid', reply\);/);
  for (const type of ['recall', 'where', 'help']) assert.match(index, new RegExp(`if \\(action\\.type === '${type}'\\) \\{`), `executor handles ${type}`);
  for (const type of ['visit', 'feed', 'gift', 'game', 'neighborChat', 'play', 'rest', 'rename', 'skin', 'size', 'guestHome']) {
    assert.match(index, new RegExp(`case '${type}': \\{`), `executor handles ${type}`);
  }
  assert.match(index, /async function runParentCommand\(action, parentText = ''\)/);
  assert.match(index, /forcedAction: forcedAction && Date\.now\(\) - forcedAction\.at < 15000/);
  assert.match(index, /queueForcedAction\(food\.anim, ''\)/);
  assert.match(index, /queueForcedAction\('超大伸懒腰\.webm', ''\)/);
  assert.match(index, /const PLAY_ACTIONS = loadPlayActions\(\);/);
  assert.match(index, /function resolvePlayAction\(query\)/);
  assert.match(index, /queueForcedAction\(picked\.file, ''\)/);
  // Helper forwards the one-shot animation once per id to the local kid (not to guests).
  assert.match(main, /const fa = state\.forcedAction;/);
  assert.match(main, /if \(!entry\.pet \|\| entry\.pet\.guest \|\| entry\.win\.isDestroyed\(\)\) continue;/);
  assert.match(main, /entry\.win\.webContents\.send\('pet:forced-action', \{ file: String\(fa\.file \|\| ''\), text: String\(fa\.text \|\| ''\) \}\);/);
  // Chat panel shows where she is visiting and how to call her back.
  assert.match(client, /meta\.away \? h\('div', \{ className: 'dpr-panel-away' \},/);
  assert.match(client, /' 现在在「' \+ meta\.away \+ '」家串门' \+ awayMeta/);
  assert.match(client, /对她说声「快点回来」她就回来（她会在那边先道别）；也可以让她「问下他家长…」或「跟他家长说一下…」。/);
  assert.match(client, /const metaTimer = setInterval\(async \(\) => \{/);
  assert.match(client, /const metaFromDisplay = \(disp, prev\) => \{/);
  // No settings/account command is in the parser.
  const actions = readFileSync(new URL('../lib/chat-actions.js', import.meta.url), 'utf8');
  for (const forbidden of ["type: 'cloud", "type: 'adopt", "type: 'policy", "type: 'persona"]) assert.equal(actions.includes(forbidden), false, forbidden);
});
