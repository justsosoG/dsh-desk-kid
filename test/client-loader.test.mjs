import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';

test('client module registers the pet overlay and 谁家小孩 settings section', async () => {
  const loaded = [];
  globalThis.window = { __ModuleLoader__: { load(def) { loaded.push(def); } } };
  await import('../client.js?standalone-test=1');
  assert.deepEqual(loaded.map((l) => l.id), ['dsh-desk-kid'], 'single standalone factory, no embedded dsh-pet');
  const loadedDef = loaded[0];
  assert.equal(typeof loadedDef.factory, 'function');
  const reactStub = {
    createElement() { return null; },
    Fragment: Symbol('Fragment'),
    useState() { return [null, () => {}]; },
    useEffect() {},
    useRef() { return { current: null }; },
    useCallback(fn) { return fn; },
  };
  const mod = loadedDef.factory((name) => {
    if (name === 'react') return reactStub;
    if (name === 'react/jsx-runtime') return { jsx() { return null; } };
    throw new Error('unexpected require ' + name);
  });
  assert.equal(mod.name, 'dsh-desk-kid');
  assert.deepEqual(mod.inject, ['slots', 'layout']);
  const registered = [];
  const ctx = {
    slots: {
      inject(slotName, gen) {
        let count = 0;
        for (const _value of gen()) count += 1;
        assert.ok(count > 0, `slot ${slotName} must register something`);
        return () => {};
      },
      register(options, component) {
        registered.push({ options, component });
        return () => {};
      },
    },
  };
  mod.apply(ctx);
  const overlay = registered.find((r) => r.options.name === 'shell.overlay');
  const settings = registered.find((r) => r.options.name === 'settings.section');
  assert.ok(overlay, 'floating pet overlay must be registered');
  assert.equal(overlay.options.id, 'desk-kid');
  assert.equal(typeof overlay.component, 'function');
  assert.ok(settings, 'settings section must be registered');
  assert.equal(settings.options.id, 'desk-kid');
  assert.equal(settings.options.label(), '谁家小孩');
  assert.equal(typeof settings.component, 'function');
  const journal = registered.find((r) => r.options.name === 'settings.section' && r.options.id === 'desk-kid-journal');
  assert.ok(journal, '成长手账 settings section must be registered');
  assert.equal(journal.options.label(), '成长手账');
  assert.equal(typeof journal.component, 'function');
  // Kid chat is a central panel (opened like a session), with a sidebar tile.
  const main = registered.find((r) => r.options.name === 'main');
  assert.ok(main, 'kid chat must register a central main panel');
  assert.equal(main.options.key, 'desk-kid-chat');
  assert.equal(typeof main.component, 'function');
  const tile = registered.find((r) => r.options.name === 'sidebar.panellist');
  assert.ok(tile, 'kid chat must add a sidebar panel-list tile');
  assert.equal(tile.options.id, 'desk-kid-chat');
  assert.equal(tile.options.label(), '跟孩子聊天');
  const home = registered.find((r) => r.options.name === 'sidebar.session.action');
  assert.ok(home, 'sidebar action row must be registered');
});

test('client UI ships draggable pets and the two consent switches instead of pairing', () => {
  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  // drag implementation
  assert.match(source, /onPointerDown: startDrag/);
  assert.match(source, /onPointerMove: moveDrag/);
  assert.match(source, /setPointerCapture/);
  assert.match(source, /localStorage\.setItem\(POSITIONS_KEY/);
  assert.match(source, /touchAction: 'none'/);
  assert.match(source, /clampPosition/);
  // original dsh-pet visual: transparent WebM animations at the original 462px width
  assert.match(source, /const PET_BASE_W = 300;/);
  assert.match(source, /pet-idle\.webm/);
  assert.match(source, /pet-wave\.webm/);
  assert.match(source, /pet-happy\.webm/);
  assert.match(source, /pet-drag\.webm/);
  assert.match(source, /video.play()/);
  assert.equal(source.includes('PetIcon'), false, 'simplified SVG mascot is gone');
  // two switches
  assert.match(source, /允许到别人家串门/);
  assert.match(source, /允许别人来我们家串门/);
  assert.match(source, /role: 'switch'/);
  assert.match(source, /api\('\/policy'/);
  // no pairing UI anymore
  assert.equal(source.includes('开启配对'), false);
  assert.equal(source.includes('我的配对码'), false);
  assert.equal(source.includes('TA 的配对码'), false);
  assert.equal(source.includes('/pair/'), false);
  // self rename
  assert.match(source, /api\('\/self\/rename'/);
  // In-page overlay is only the fallback when the native helper is not running.
  assert.match(source, /if \(data\.desktopActive\) return null/);
});

test('native desktop helper renders original animations in transparent always-on-top draggable windows', () => {
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../desktop/index.html', import.meta.url), 'utf8');
  assert.match(main, /transparent: true/);
  assert.match(main, /alwaysOnTop: true/);
  assert.match(main, /frame: false/);
  assert.match(main, /setVisibleOnAllWorkspaces/);
  assert.match(main, /setIgnoreMouseEvents/);
  assert.match(main, /getCursorScreenPoint/);
  assert.match(main, /setPosition\(next\.x, next\.y\)/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.match(main, /const W = 462;/);
  assert.match(main, /local\/display/);
  assert.match(main, /x-dsh-desk-kid-token/);
  assert.match(main, /POSITION_FILE/);
  assert.match(main, /label: '出去玩'/);
  assert.match(main, /local\/roam/);
  assert.match(main, /local\/feed/);
  assert.match(main, /local\/gift/);
  assert.match(main, /local\/game/);
  assert.match(main, /label: '投喂'/);
  assert.match(main, /label: '送个小礼物'/);
  assert.match(main, /label: '玩游戏'/);
  assert.match(main, /label: '休息一下'/);
  assert.match(main, /pet:forced-action/);
  assert.match(main, /entry\.pet && !entry\.pet\.guest/);
  assert.match(main, /附近还没有发现邻居/);
  assert.match(main, /暂不接待/);
  assert.match(main, /pet:notice/);
  assert.match(renderer, /onNotice/);
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(index, /desktop-window\.json/);
  assert.match(index, /startDesktopHelper\(\)/);
  assert.match(index, /helperProc\.kill\('SIGTERM'\)/);
  assert.match(index, /localVisit/);
  assert.match(index, /localFeed/);
  assert.match(index, /localGift/);
  assert.match(index, /localGame/);
  assert.match(index, /registerWorkListeners/);
  assert.match(index, /autoRoamTick/);
  assert.match(index, /journalPayload/);
  assert.match(index, /canGoOut/);
  assert.match(index, /neighbors: Object\.values\(identity\.state\.peers\)/);
  assert.match(renderer, /被鼠标拖拽悬空反馈\.webm/);
  assert.match(renderer, /dragStart\(\{ dx: dragging\.clientX, dy: dragging\.clientY \}\)/);
  assert.match(renderer, /dragMove\(\{ screenX: ev\.screenX, screenY: ev\.screenY \}\)/);
  assert.match(renderer, /bridge\.dragEnd\(\)/);
  assert.match(renderer, /setHits\(rects\)/);
  // Click stability: no animation switch on pointerdown; drag only after the move threshold; cross-faded double-buffered video.
  assert.match(renderer, /if \(dragging && dragging\.moved\) anim = ANIM\.drag/);
  assert.match(renderer, /if \(Math\.abs\(dx\) \+ Math\.abs\(dy\) <= 4\) return;/);
  assert.match(renderer, /videoEls = \[document\.getElementById\('videoA'\), document\.getElementById\('videoB'\)\]/);
  assert.match(renderer, /classList\.add\('is-active'\)/);
  assert.match(renderer, /if \(!wasClick\) bridge\.dragEnd\(\)/);
  assert.match(html, /width: 462px/);
  assert.match(html, /height: 560px/); // 380 + 180: the top strip is reserved for the bubble
  assert.match(html, /background: transparent/);
  assert.match(html, /\.dpr-film\.is-active/);
  assert.match(html, /transition: opacity \.18s ease/);
  assert.match(html, /id="videoA" class="dpr-film"/);
  assert.match(html, /id="videoB" class="dpr-film"/);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('desktop'));
  assert.ok(pkg.files.includes('assets'));
});

test('original dsh-pet action library is bundled with manifest, random actions and right-click picker', () => {
  const manifest = JSON.parse(readFileSync(new URL('../assets/actions/index.json', import.meta.url), 'utf8'));
  const act = (name) => readFileSync(new URL('../assets/actions/' + name, import.meta.url));
  assert.equal(manifest.idle, '待机呼吸休闲.webm');
  assert.equal(manifest.drag, '被鼠标拖拽悬空反馈.webm');
  assert.equal(manifest.clicks.length, 5);
  const catIds = manifest.categories.map((c) => c.id);
  assert.deepEqual(catIds, ['小动作', '玩耍', '吃什么', '时节', '文字']);
  const all = manifest.categories.flatMap((c) => c.actions);
  assert.equal(all.length, 80);
  assert.ok(all.includes('吃白饭.webm'));
  assert.ok(all.includes('悠闲哼歌.webm'));
  assert.ok(all.includes('小提琴演奏.webm'));
  assert.ok(all.includes('优雅女仆舞.webm'));
  assert.ok(all.includes('原地专心玩魔方.webm'));
  // Every advertised action is really present and is a WebM file.
  for (const name of [manifest.idle, manifest.drag, ...manifest.clicks, ...all]) {
    const bytes = act(name);
    assert.ok(bytes.length > 50000, name + ' should be a real animation');
    assert.deepEqual([...bytes.subarray(0, 4)], [0x1a, 0x45, 0xdf, 0xa3], name + ' webm header');
  }
  const files = readdirSync(new URL('../assets/actions/', import.meta.url)).filter((f) => f.endsWith('.webm'));
  assert.ok(files.length >= 115, 'all original webm files are bundled');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  assert.match(renderer, /weightedPickAction/);
  assert.match(renderer, /scheduleRandom/);
  assert.match(renderer, /playAction\('__random__', \{ force: false \}\)/);
  assert.match(renderer, /onPlayAction/);
  assert.match(renderer, /openActionMenu/);
  assert.match(renderer, /pickClickResponse/);
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(main, /Menu\.buildFromTemplate/);
  assert.match(main, /pet:menu/);
  assert.match(main, /pet:play-action/);
  assert.match(main, /__random__/);
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(index, /ASSET_MAP/);
  assert.match(index, /manifest\.categories/);
});

test('settings expose auto-roam, DND, work linkage, journal and friendship badges', () => {
  const settings = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(settings, /允许到别人家串门/);
  assert.match(settings, /允许别人来我们家串门/);
  assert.match(settings, /自动放风/);
  assert.match(settings, /勿扰 \/ 专注模式/);
  assert.match(settings, /跟随 DSH 工作状态做动作/);
  assert.match(settings, /成长手账/);
  assert.match(settings, /好感/);
  assert.match(settings, /api\('\/journal'\)/);
  assert.match(settings, /petName/);
  assert.match(settings, /api\('\/pet\/rename'/);
  assert.match(settings, /PetCanvas/);
  assert.match(settings, /willReadFrequently/);
  assert.match(settings, /data\[i \+ 3\] = 0/);
  assert.match(settings, /const PET_BASE_W = 300;/);
  assert.match(settings, /desk-kid-journal/);
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  assert.match(renderer, /WORK_ANIMS/);
  assert.match(renderer, /睡觉-循环\.webm/);
  assert.match(renderer, /setupBreakReminder/);
  assert.match(renderer, /checkDayNight/);
  assert.match(renderer, /onForcedAction/);
  assert.match(renderer, /game-win/);
});

test('conversation uses configured DSH model and exposes 聊两句 entry points', () => {
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const settings = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(main, /label: '聊两句'/);
  assert.match(main, /local\/chat/);
  assert.match(index, /localChat/);
  assert.match(index, /ctx\.get\?\.\('llm'\)/);
  assert.match(index, /ctx\.get\?\.\('agentDefaultModel'\)/);
  assert.match(index, /path === '\/chat'/);
  assert.match(settings, /chatWith/);
  assert.match(settings, /api\('\/chat'/);
});

test('personality, model selection and owner portrait settings are wired end to end', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(client, /崽的设定/);
  assert.match(client, /家长画像/);
  assert.match(client, /保存人格与模型/);
  assert.match(client, /立即总结/);
  assert.match(client, /api\('\/persona'/);
  assert.match(client, /portrait\/summarize/);
  assert.match(index, /path === '\/persona'/);
  assert.match(index, /path === '\/portrait\/summarize'/);
  assert.match(index, /collectOwnerMessages/);
  assert.match(index, /setFavoriteModel/);
  assert.match(index, /personaSettings/);
  assert.match(index, /availableModels/);
  assert.match(index, /portraitTick/);
});

test('visit auto-chat and token stats UI are wired end to end', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../lib/chat.js', import.meta.url), 'utf8');
  assert.match(index, /scheduleVisitChat/);
  assert.match(index, /onVisitAccepted/);
  assert.match(server, /onVisitAccepted/);
  assert.match(index, /mode: 'visit'/);
  assert.match(chat, /自己挑一个/);
  assert.match(chat, /guestForSource/);
  assert.match(client, /Token 消耗/);
  assert.match(client, /按邻居/);
  assert.match(client, /上一次/);
  assert.match(client, /data\.tokenStats/);
  assert.match(client, /tokenByPeer/);
  assert.match(client, /data\.tokens/);
  assert.match(client, /statCard\('Token 消耗'/);
  assert.doesNotMatch(client, /const tokenCard =/);
  assert.match(index, /tokens: tokenStatsPayload\(\)/);
  assert.match(index, /tokenStats: tokenStatsPayload\(\)/);
  assert.match(chat, /recordTokenUsage/);
  assert.match(index, /recordTokenUsage\(res\.usage/);
  assert.match(index, /task-specific/);
  assert.match(index, /extraInstruction/);
});

test('conversation turn-limit setting is wired through UI, policy, heartbeat and chat', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const identity = readFileSync(new URL('../lib/identity.js', import.meta.url), 'utf8');
  const discovery = readFileSync(new URL('../lib/discovery.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../lib/chat.js', import.meta.url), 'utf8');
  assert.match(client, /每次对话最多几轮/);
  assert.match(client, /chatMaxRounds/);
  assert.match(index, /chatMaxRounds: body\.chatMaxRounds/);
  assert.match(identity, /chatMaxRounds: 6/);
  assert.match(discovery, /chatMaxRounds: Number\(identity\.state\.chatMaxRounds\) \|\| 6/);
  assert.match(server, /chatMaxRounds: Number\(identity\.state\.chatMaxRounds\) \|\| 6/);
  assert.match(chat, /function effectiveMaxTurns/);
  assert.match(chat, /Math\.min\(localLimit, peerLimit\)/);
  assert.match(chat, /这将是这次对话的最后一句话/);
  assert.match(chat, /\[\[END\]\]/);
  assert.match(chat, /function sendChatTurn/);
  assert.match(chat, /queueOnFailure: true/);
  assert.doesNotMatch(chat, /Number\(options\.turns\) \|\| 4/);
});

test('sidebar button under 新会话 is state-driven (回家吃饭 / 别老待在家里)', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  assert.match(client, /sidebar\.session\.action/);
  assert.match(client, /function PetHomeAction/);
  assert.match(client, /叫孩子回家吃饭/);
  assert.match(client, /别老待在家里/);
  assert.match(client, /data\.away/);
  assert.match(client, /api\('\/recall', 'POST'/);
  assert.match(client, /api\('\/roam', 'POST'/);
  assert.match(client, /PetHomeAction/);
  assert.match(index, /peerInstanceId: v\.peerInstanceId \|\| ''/);
  assert.match(index, /migrationId,\n\s+peerInstanceId/);
});

test('host-away gating is wired through offer/transfer, neighbor view, sidebar and tick', () => {
  const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(server, /reason: 'host-away'/);
  assert.match(server, /getLocalPetIds\(\)\.length === 0/);
  assert.match(server, /roam\/transfer[\s\S]{0,400}host-away/);
  assert.match(index, /if \(peer\.away === true\)/);
  assert.match(index, /away: peer\.away === true/);
  assert.match(index, /p\.away !== true/);
  assert.match(index, /hostGone[\s\S]{0,80}addReturnNote/);
  assert.match(client, /孩子不在家/);
  assert.match(client, /host-away/);
  assert.match(main, /host-away/);
  assert.match(main, /n\.away === true/);
});

test('parent title setting + half-width chat button + kid memory are wired', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../lib/chat.js', import.meta.url), 'utf8');
  const portrait = readFileSync(new URL('../lib/portrait.js', import.meta.url), 'utf8');
  const identity = readFileSync(new URL('../lib/identity.js', import.meta.url), 'utf8');
  // settings: parent title control + quick picks, saved through /persona.
  assert.match(client, /孩子怎么称呼你/);
  assert.match(client, /setParentTitleDraft/);
  assert.match(client, /parentTitle: parentTitleDraft/);
  // sidebar: two half buttons (go/recall + 跟孩子聊天) + memory chat modal.
  assert.match(client, /dpr-home-row/);
  assert.match(client, /dpr-home-half/);
  assert.match(client, /跟孩子聊天/);
  assert.match(client, /api\('\/kid\/memory'\)/);
  assert.match(client, /api\('\/kid\/chat', 'POST'/);
  assert.match(client, /kid\/memory\/clear/);
  assert.match(client, /写进.*记忆/);
  assert.match(client, /selectPanel\(PANEL_ID\)/);
  assert.match(client, /function KidChatPanel/);
  assert.match(client, /dpr-panel-back/);
  assert.match(client, /dsw-alias-button-info-fill/);
  assert.match(client, /dsw-alias-label-on-color/);
  assert.doesNotMatch(client, /\.dpr-panel-send\{[^}]*dsw-alias-brand-primary/);
  assert.match(client, /selectPanel\('conversation'\)/);
  assert.doesNotMatch(client, /dpr-chat-mask/);
  assert.doesNotMatch(client, /setChatOpen/);
  // host endpoints + memory/persona plumbing.
  assert.match(index, /path === '\/kid\/chat'/);
  assert.match(index, /path === '\/kid\/memory'/);
  assert.match(index, /kid\/memory\/clear/);
  assert.match(index, /path === '\/parent\/title'/);
  assert.match(index, /memory: identity\.kidMemoryDigest\(20\)/);
  assert.match(index, /parentTitle: identity\.state\.parentTitle \|\| '家长'/);
  // chat: parent scene + memory injection, parent token bucket.
  assert.match(chat, /scene === 'parent'/);
  assert.match(chat, /async function kidChat/);
  assert.match(chat, /悄悄话记忆/);
  assert.match(chat, /kidChat,/);
  assert.match(portrait, /export function portraitSystemPrompt/);
  assert.match(portrait, /parentTitle = '家长'/);
  assert.match(identity, /parentTitle: '家长'/);
  assert.match(identity, /kidMemory: \[\]/);
  assert.match(identity, /setParentTitle\(title\)/);
  assert.match(identity, /addKidMemory\(role, text\)/);
});

test('departure ritual: walk to center + say bye before leaving', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  const chat = readFileSync(new URL('../lib/chat.js', import.meta.url), 'utf8');
  assert.match(chat, /async function farewellLine/);
  assert.match(chat, /farewellLine,/);
  assert.match(index, /chat\.farewellLine\(/);
  assert.match(index, /kind: 'farewell'/);
  assert.match(index, /departing = \{ petId: leavingId/);
  assert.match(index, /departing: departing && Date\.now\(\) < departing\.until/);
  assert.match(main, /function walkToCenter/);
  assert.match(main, /state\.departing/);
  assert.match(main, /latestState\.departing\) continue/);
  assert.match(client, /data\.departing/);
  assert.match(client, /shownBubble\.kind === 'farewell'/);
});

test('farewell announces the neighbor kid name', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const discovery = readFileSync(new URL('../lib/discovery.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');
  assert.ok(index.includes("(peer.hasKid === false ? '' : peer.kidName) || peer.alias || peer.deviceName"),
    'farewell prefers the neighbour kid name, then alias, then machine name');
  assert.match(index, /if \(peer\.hasKid === false\) \{[\s\S]{0,200}reason: 'no-kid'/);
  assert.match(index, /kidName: peer\.hasKid === false \? '' : \(peer\.kidName \|\| ''\)/);
  assert.match(discovery, /kidName: String\(identity\.state\.localPets/);
  assert.match(discovery, /kidName: msg\.kidName/);
  assert.match(discovery, /kidName: String\(answered\.kidName/);
  assert.match(server, /kidName: String\(identity\.state\.localPets/);
});

test('adoption is offered in sidebar + settings, and bubbles render larger', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../desktop/index.html', import.meta.url), 'utf8');
  const renderer = readFileSync(new URL('../desktop/renderer.js', import.meta.url), 'utf8');
  const identity = readFileSync(new URL('../lib/identity.js', import.meta.url), 'utf8');
  const discovery = readFileSync(new URL('../lib/discovery.js', import.meta.url), 'utf8');
  // host: install path gates the kid behind adoption, and says so to the UI + neighbours
  assert.match(index, /new IdentityStore\(stateFilePath\(\), legacyStateFilePath\(\), \{ adoptGate: true \}\)/);
  assert.match(index, /path === '\/adopt'/);
  assert.match(index, /adopted: identity\.isAdopted\(\)/);
  assert.match(index, /return \{ ok: false, reason: 'not-adopted' \}/);
  assert.match(identity, /isAdopted\(\) \{/);
  assert.match(identity, /adopt\(name, skin\) \{/);
  assert.match(discovery, /hasKid: identity\.state\.adopted !== false/);
  // sidebar: before adoption the row collapses to a single 领养孩子 button
  assert.match(client, /data\.adopted === false/);
  assert.match(client, /'🍼 领养孩子'/);
  assert.match(client, /api\('\/adopt', 'POST'/);
  assert.match(client, /className: 'dpr-adopt'/);
  assert.match(client, /aria-label': '领养孩子'/);
  // settings: an adoption card replaces the kid settings until there is a kid
  assert.match(client, /data\.self\.adopted === false/);
  assert.match(client, /领养一个孩子/);
  // readable bubbles: overlay 16px, native 17px with a counter-scale so small pets
  // do not shrink the words
  assert.match(client, /fontSize: '16px'/);
  assert.match(html, /font-size: 17px/);
  assert.match(html, /max-width: 320px/);
  assert.match(html, /--bs: 1/);
  assert.match(html, /transform: translateX\(-50%\) scale\(var\(--bs\)\)/);
  assert.match(renderer, /function bubbleScale/);
  assert.match(renderer, /setProperty\('--bs'/);
});

test('the sidebar explains "greyed out" when a neighbour kid is visiting us', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(index, /const visitingFrom = new Set\(\(identity\.state\.guests \|\| \[\]\)\.map\(\(g\) => g\.fromInstanceId\)\)/);
  assert.match(index, /hosting: visitingFrom\.has\(p\.instanceId\)/);
  assert.match(index, /hostingName: \(identity\.state\.guests \|\| \[\]\)\.find/);
  assert.match(client, /正在你家做客——你出门的话两家都空了/);
  assert.match(client, /正在你家做客'\)/);
});

test('the go-out button renames itself while a friend is visiting', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(client, /const title = isAway \? '叫孩子回家吃饭' : hostingWho \? '有朋友在家做客' : invite \? '去邀请邻居' : '别老待在家里';/);
  assert.match(client, /isAway \? '🏠' : hostingWho \? '🧒' : invite \? '📨' : '🚶'/);
  // hostingWho must be computed before it is used in the label
  const src = client.slice(client.indexOf('const canGoOut = Boolean'));
  assert.ok(src.indexOf('const hostingWho =') < src.indexOf('const title ='), 'declaration order');
});

test('sending a guest home is reachable from settings, the sidebar tooltip and the guest context menu', () => {
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const server = readFileSync(new URL('../lib/server.js', import.meta.url), 'utf8');
  const main = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  // host protocol: host asks, visitor fetches its own kid back through the normal recall
  assert.match(server, /path === '\/roam\/send-home'/);
  assert.match(index, /onSendHome: async \(\{ migrationId \}\) => \{/);
  assert.match(index, /async function sendGuestHome\(migrationId\)/);
  assert.match(index, /path === '\/guests\/send-home'/);
  assert.match(server, /'\/local\/send-home': localSendHome/);
  assert.match(index, /localSendHome: async \(payload\) => \{/);
  // settings card: a button per visitor
  assert.match(client, /'🏠 送 TA 回家'/);
  assert.match(client, /api\('\/guests\/send-home', 'POST'/);
  assert.match(client, /有客人在家/);
  // guest context menu in the native helper
  assert.match(main, /if \(entry\.pet && entry\.pet\.guest\) \{/);
  assert.match(main, /label: `🏠 送 \$\{guestName\} 回家`/);
  assert.match(main, /localAction\('\/local\/send-home'/);
});

test('with no neighbour online the go-out button invites one and copies the install guide', () => {
  const client = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  // host still reports how many neighbours are known (useful for other UI / diagnostics)
  assert.match(index, /knownNeighbors: Object\.keys\(identity\.state\.peers \|\| \{\}\)\.length/);
  // state machine: invite whenever nobody is online — never discovered OR merely offline
  assert.match(client, /const invite = !isAway && !hostingWho && neighbors\.length === 0;/);
  assert.doesNotMatch(client, /neighbors\.length === 0 && knownNeighbors === 0/);
  assert.match(client, /: invite \? '去邀请邻居' : '别老待在家里';/);
  assert.match(client, /const disabled = Boolean\(busy \|\| !data \|\| \(!isAway && !invite && !canGoOut\)\);/);
  // a visiting kid whose neighbour already went offline still counts as 有朋友在家做客
  assert.match(client, /const guestsHere = data && Array\.isArray\(data\.guests\) \? data\.guests : \[\];/);
  assert.match(client, /: guestsHere\.length\s*\n\s*\? \(guestsHere\[0\]\.originalName \|\| guestsHere\[0\]\.name \|\| '小客人'\)/);
  // online-but-unavailable neighbours keep the grey state with their own reasons
  assert.match(client, /neighbors\.some\(\(n\) => n && n\.away\) \? '邻居家的孩子不在家，等 TA 回来再去' : '邻居暂时不接待（没开「允许别人来串门」，或还没领养孩子）'/);
  // the invite text is a complete install guide, ready to paste
  assert.match(client, /const INVITE_URL = 'https:\/\/github\.com\/justsosoG\/dsh-desk-kid';/);
  assert.match(client, /const INVITE_TEXT = \[/);
  assert.match(client, /「谁家小孩」——在 DeepSeek Harness 里养一个会串门的小孩。/);
  assert.match(client, /'2\. 点「添加插件」，包名或地址填：' \+ INVITE_URL/);
  assert.match(client, /'3\. 确认安装并启用，刷新页面\/重开会话'/);
  // click handling: copy (with a DOM fallback), then the confirmation message
  assert.match(client, /const copyToClipboard = async \(text\) => \{/);
  assert.match(client, /navigator\.clipboard\.writeText\(text\)/);
  assert.match(client, /document\.execCommand\('copy'\)/);
  assert.match(client, /if \(invite\) \{\s*\n\s*const ok = await copyToClipboard\(INVITE_TEXT\);/);
  assert.match(client, /ok \? '已复制到剪贴板，去发送给邻居吧' : '复制失败/);
});
